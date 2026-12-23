using HexaBill.Api.Data;
using HexaBill.Api.Models;
using HexaBill.Api.Modules.VoiceBilling;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace HexaBill.Api.Modules.SuperAdmin;

public sealed class VoiceCapRequest
{
    /// <summary>The new limit for the company.</summary>
    public int Cap { get; set; }
    /// <summary>True: raise for this month only (resets on the 1st). False: the company's normal cap from now on.</summary>
    public bool ThisMonthOnly { get; set; }
    public string? Reason { get; set; }
}

/// <summary>
/// Platform view of voice billing: which companies have it on, how much each used this month, and the cap. Platform
/// administrators only. Counts only; no audio, no words, no customer data.
/// </summary>
[ApiController]
[Route("api/superadmin/voice-billing")]
[Authorize(Roles = "SystemAdmin")]
public class VoiceBillingAdminController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly VoiceUsageLedger _ledger;
    private readonly VoiceBillingCaps _caps;
    private readonly IVoiceBillReader _reader;
    private readonly VoiceBillingOptions _options;

    public VoiceBillingAdminController(AppDbContext db, VoiceUsageLedger ledger, VoiceBillingCaps caps, IVoiceBillReader reader, IOptions<VoiceBillingOptions> options)
    {
        _db = db; _ledger = ledger; _caps = caps; _reader = reader; _options = options.Value;
    }

    [HttpGet]
    public async Task<IActionResult> Overview(CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var usage = (await _ledger.MonthAsync(now, ct)).ToDictionary(r => r.TenantId);
        var caps = await _caps.AllAsync(ct);
        var tenants = await _db.Tenants.IgnoreQueryFilters().AsNoTracking()
            .Select(t => new { t.Id, t.Name, t.FeaturesJson })
            .ToListAsync(ct);
        var rows = tenants
            .Select(t =>
            {
                usage.TryGetValue(t.Id, out var u);
                var cap = caps.TryGetValue(t.Id, out var c) ? c : _options.DefaultMonthlyCap;
                return new
                {
                    tenantId = t.Id,
                    name = t.Name,
                    enabled = TenantFeatureFlags.IsEnabled(t.FeaturesJson, TenantFeatureFlags.VoiceBilling),
                    used = u?.Tries ?? 0,
                    cap,
                    extraThisMonth = u?.ExtraAllowed ?? 0,
                };
            })
            .Where(r => r.enabled || r.used > 0)
            .OrderByDescending(r => r.used)
            .ToList();
        Response.Headers["Cache-Control"] = "no-store";
        return Ok(new ApiResponse<object>
        {
            Success = true,
            Data = new
            {
                month = VoiceClock.MonthKey(now),
                resetsOn = VoiceClock.NextMonthStart(now),
                available = _reader.IsAvailable,
                models = _options.ModelList(),
                defaultCap = _options.DefaultMonthlyCap,
                userDailyCap = _options.UserDailyCap,
                tenants = rows,
            },
        });
    }

    [HttpPut("{tenantId:int}/cap")]
    public async Task<IActionResult> SetCap(int tenantId, [FromBody] VoiceCapRequest request, CancellationToken ct)
    {
        if (request == null || request.Cap < 0 || request.Cap > 1_000_000)
            return BadRequest(new ApiResponse<object> { Success = false, Message = "The cap must be between 0 and 1,000,000." });
        if (!await _db.Tenants.IgnoreQueryFilters().AnyAsync(t => t.Id == tenantId, ct))
            return NotFound(new ApiResponse<object> { Success = false, Message = "Company not found." });

        var now = DateTime.UtcNow;
        var baseCap = await _caps.CapForAsync(tenantId, _options.DefaultMonthlyCap, ct);
        string change;
        if (request.ThisMonthOnly)
        {
            var extra = Math.Max(0, request.Cap - baseCap);
            await _ledger.SetExtraThisMonthAsync(tenantId, extra, now, ct);
            change = $"voice cap this month {baseCap + extra} (normal {baseCap})";
        }
        else
        {
            await _caps.SetAsync(tenantId, request.Cap, ct);
            change = $"voice cap {baseCap} -> {request.Cap}";
        }

        var claim = User.FindFirst("UserId") ?? User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("id");
        if (claim != null && int.TryParse(claim.Value, out var userId) && userId > 0)
        {
            var reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim()[..Math.Min(200, request.Reason.Trim().Length)];
            _db.AuditLogs.Add(new AuditLog
            {
                OwnerId = tenantId,
                TenantId = tenantId,
                UserId = userId,
                Action = "Voice Billing Cap Changed",
                EntityType = "Tenant",
                EntityId = tenantId,
                Details = reason == null ? change : $"{change}; reason: {reason}",
                CreatedAt = now,
            });
            await _db.SaveChangesAsync(ct);
        }
        return Ok(new ApiResponse<object> { Success = true, Message = "Voice billing cap updated." });
    }
}
