using HexaBill.Api.Data;
using HexaBill.Api.Modules.SuperAdmin;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace HexaBill.Api.Modules.VoiceBilling;

/// <summary>A refusal with an HTTP status and a fixed code the app turns into plain words.</summary>
public sealed class VoiceBillException : Exception
{
    public int StatusCode { get; }
    public string Code { get; }
    public VoiceBillException(int statusCode, string code, string message) : base(message) { StatusCode = statusCode; Code = code; }
}

public sealed record VoiceCustomerDraft(string? Said, string Status, IReadOnlyList<VoiceChoice> Choices);

public sealed record VoiceLineDraft(string Said, decimal? Qty, string? Unit, string Status, IReadOnlyList<VoiceChoice> Choices, IReadOnlyList<string> Warnings);

public sealed record VoiceBillDraft(string Heard, VoiceCustomerDraft Customer, IReadOnlyList<VoiceLineDraft> Lines, VoiceUsageSnapshot Usage);

public sealed record VoiceBillStatus(bool Enabled, bool Available, bool Blocked, string? Reason, VoiceUsageSnapshot? Usage);

public sealed record VoiceDuplicateLine(int ProductId, decimal Qty, string? UnitType);

public sealed record VoiceDuplicateResult(bool Duplicate, string? InvoiceNo, int? SaleId, int? MinutesAgo, bool SameUser, string? SavedBy);

/// <summary>
/// Voice billing for POS. Reads a short recording into a DRAFT only: nothing is saved here. The driver checks the draft and
/// saves through the normal POS sale path, which keeps VAT, stock rules, credit checks and the submit key.
/// Every lookup is bound to the caller's company from the token.
/// </summary>
public sealed class VoiceBillService
{
    public const int AnyUserWindowMinutes = 60;

    private readonly AppDbContext _db;
    private readonly IVoiceBillReader _reader;
    private readonly VoiceUsageLedger _ledger;
    private readonly VoiceBillingCaps _caps;
    private readonly VoiceBillingOptions _options;
    private readonly Func<DateTime> _clock;

    public VoiceBillService(AppDbContext db, IVoiceBillReader reader, VoiceUsageLedger ledger, VoiceBillingCaps caps, IOptions<VoiceBillingOptions> options)
        : this(db, reader, ledger, caps, options.Value, () => DateTime.UtcNow) { }

    public VoiceBillService(AppDbContext db, IVoiceBillReader reader, VoiceUsageLedger ledger, VoiceBillingCaps caps, VoiceBillingOptions options, Func<DateTime> clock)
    {
        _db = db; _reader = reader; _ledger = ledger; _caps = caps; _options = options; _clock = clock;
    }

    public async Task<bool> IsEnabledForAsync(int tenantId, CancellationToken ct)
    {
        var tenant = await _db.Tenants.IgnoreQueryFilters().AsNoTracking()
            .Where(t => t.Id == tenantId).Select(t => new { t.FeaturesJson }).FirstOrDefaultAsync(ct);
        return tenant != null && TenantFeatureFlags.IsEnabled(tenant.FeaturesJson, TenantFeatureFlags.VoiceBilling);
    }

    public async Task<VoiceBillStatus> StatusAsync(int tenantId, CancellationToken ct)
    {
        if (!await IsEnabledForAsync(tenantId, ct)) return new VoiceBillStatus(false, false, true, "voice_off", null);
        var cap = await _caps.CapForAsync(tenantId, _options.DefaultMonthlyCap, ct);
        var usage = await _ledger.SnapshotAsync(tenantId, cap, _clock(), ct);
        if (!_reader.IsAvailable) return new VoiceBillStatus(true, false, true, "voice_unavailable", usage);
        return new VoiceBillStatus(true, true, usage.Blocked, usage.Blocked ? "monthly_limit" : null, usage);
    }

    public async Task<VoiceBillDraft> ReadAsync(int tenantId, int userId, byte[] audio, string? contentType, string? fileName, string? languageHint, CancellationToken ct)
    {
        if (tenantId <= 0 || userId <= 0) throw new VoiceBillException(403, "no_scope", "Voice billing needs a company user.");
        if (!await IsEnabledForAsync(tenantId, ct)) throw new VoiceBillException(403, "voice_off", "Voice billing is not switched on for this company.");
        if (!_reader.IsAvailable) throw new VoiceBillException(503, "voice_unavailable", "Voice billing is not available right now.");
        if (audio.Length == 0) throw new VoiceBillException(400, "no_audio", "The recording is empty.");
        if (audio.Length > _options.MaxAudioBytes) throw new VoiceBillException(413, "too_long", "The recording is too long.");
        var format = VoiceAudioFormat.From(contentType, fileName) ?? throw new VoiceBillException(415, "bad_format", "This recording type is not supported.");
        var hint = CleanHint(languageHint);

        var now = _clock();
        var cap = await _caps.CapForAsync(tenantId, _options.DefaultMonthlyCap, ct);
        var reserved = await _ledger.TryReserveAsync(tenantId, userId, cap, _options.UserDailyCap, now, ct);
        if (reserved == VoiceReserveResult.UserDailyLimit) throw new VoiceBillException(429, "user_daily_limit", "Your voice limit for today is reached.");
        if (reserved == VoiceReserveResult.MonthlyLimit) throw new VoiceBillException(429, "monthly_limit", "Voice limit reached for this month.");

        VoiceBillReading reading;
        try
        {
            reading = await _reader.ReadAsync(audio, format, hint, ct);
        }
        catch (VoiceBillReadException ex)
        {
            await _ledger.ReleaseAsync(tenantId, userId, now, CancellationToken.None);
            throw new VoiceBillException(ex.Code == "read_timeout" ? 504 : ex.Code == "not_approved" || ex.Code == "voice_unavailable" ? 503 : 502, ex.Code, ex.Message);
        }

        var draft = await BuildDraftAsync(tenantId, reading, ct);
        var usage = await _ledger.SnapshotAsync(tenantId, cap, now, ct);
        return draft with { Usage = usage };
    }

    /// <summary>Matches a reading against this company's customers and active products. Public for tests.</summary>
    public async Task<VoiceBillDraft> BuildDraftAsync(int tenantId, VoiceBillReading reading, CancellationToken ct)
    {
        VoiceCustomerDraft customer;
        if (string.IsNullOrWhiteSpace(reading.Customer))
        {
            customer = new VoiceCustomerDraft(null, VoiceMatchStatus.NotFound.ToString(), Array.Empty<VoiceChoice>());
        }
        else
        {
            var customers = await _db.Customers.IgnoreQueryFilters().AsNoTracking()
                .Where(c => c.TenantId == tenantId)
                .Select(c => new { c.Id, c.Name })
                .ToListAsync(ct);
            var match = VoiceBillMatcher.Match(reading.Customer, customers.Select(c => new VoiceCandidate(c.Id, c.Name, Array.Empty<string>())));
            customer = new VoiceCustomerDraft(reading.Customer, match.Status.ToString(), match.Choices);
        }

        var lines = new List<VoiceLineDraft>();
        if (reading.Items.Count > 0)
        {
            var products = await _db.Products.IgnoreQueryFilters().AsNoTracking()
                .Where(p => p.TenantId == tenantId && p.IsActive)
                .Select(p => new { p.Id, p.NameEn, p.NameAr, p.Sku, p.UnitType })
                .ToListAsync(ct);
            var candidates = products
                .Select(p => new VoiceCandidate(p.Id, p.NameEn, new[] { p.NameAr ?? string.Empty, p.Sku ?? string.Empty }, VoiceBillText.NormalizeUnit(p.UnitType)))
                .ToList();
            foreach (var item in reading.Items)
            {
                var match = VoiceBillMatcher.Match(item.Text, candidates);
                var unit = VoiceBillText.UnitCode(item.Unit);
                var warnings = new List<string>();
                if (item.Qty == null) warnings.Add("qty_unclear");
                if (match.Status == VoiceMatchStatus.Matched && unit != null && !string.Equals(unit, match.Choices[0].UnitType, StringComparison.Ordinal))
                    warnings.Add("unit_differs");
                lines.Add(new VoiceLineDraft(item.Text, item.Qty, unit, match.Status.ToString(), match.Choices, warnings));
            }
        }

        return new VoiceBillDraft(reading.Heard, customer, lines, new VoiceUsageSnapshot(0, 0, 0, VoiceClock.NextMonthStart(_clock())));
    }

    /// <summary>
    /// Is the same bill already saved? Same customer and the same products, quantities and units, saved in the last 60 minutes
    /// by anyone in the company (the app shows who and how long ago). A warning only: the driver may still save a real repeat order.
    /// </summary>
    public async Task<VoiceDuplicateResult> DuplicateCheckAsync(int tenantId, int userId, int customerId, IReadOnlyList<VoiceDuplicateLine> lines, CancellationToken ct)
    {
        var none = new VoiceDuplicateResult(false, null, null, null, false, null);
        if (tenantId <= 0 || customerId <= 0 || lines.Count == 0 || lines.Count > 100) return none;
        var now = _clock();
        var since = now.AddMinutes(-AnyUserWindowMinutes);
        var wanted = Signature(lines.Select(l => (l.ProductId, l.Qty, l.UnitType)));
        var recent = await _db.Sales.IgnoreQueryFilters().AsNoTracking()
            .Where(s => s.TenantId == tenantId && s.CustomerId == customerId && !s.IsDeleted && s.CreatedAt >= since)
            .OrderByDescending(s => s.CreatedAt)
            .Select(s => new { s.Id, s.InvoiceNo, s.CreatedAt, s.CreatedBy })
            .Take(20)
            .ToListAsync(ct);
        foreach (var sale in recent)
        {
            var items = await _db.SaleItems.IgnoreQueryFilters().AsNoTracking()
                .Where(i => i.SaleId == sale.Id)
                .Select(i => new { i.ProductId, i.Qty, i.UnitType })
                .ToListAsync(ct);
            if (Signature(items.Select(i => (i.ProductId, i.Qty, (string?)i.UnitType))) != wanted) continue;
            var minutes = (int)Math.Max(0, Math.Floor((now - sale.CreatedAt).TotalMinutes));
            var sameUser = sale.CreatedBy == userId;
            var name = await _db.Users.IgnoreQueryFilters().AsNoTracking().Where(u => u.Id == sale.CreatedBy).Select(u => u.Name).FirstOrDefaultAsync(ct);
            return new VoiceDuplicateResult(true, sale.InvoiceNo, sale.Id, minutes, sameUser, name);
        }
        return none;
    }

    /// <summary>Order-free fingerprint of product, unit and quantity per line.</summary>
    public static string Signature(IEnumerable<(int ProductId, decimal Qty, string? UnitType)> lines) =>
        string.Join("|", lines
            .Select(l => $"{l.ProductId}:{VoiceBillText.NormalizeUnit(l.UnitType)}:{Math.Round(l.Qty, 3).ToString("0.###", System.Globalization.CultureInfo.InvariantCulture)}")
            .OrderBy(x => x, StringComparer.Ordinal));

    private static readonly HashSet<string> Languages = new(StringComparer.OrdinalIgnoreCase)
    { "English", "Malayalam", "Hindi", "Urdu", "Arabic", "Tamil", "Bengali", "Nepali", "Tagalog" };

    /// <summary>Only a known language name goes into the prompt; anything else is dropped.</summary>
    public static string? CleanHint(string? hint) => hint != null && Languages.Contains(hint.Trim()) ? hint.Trim() : null;
}
