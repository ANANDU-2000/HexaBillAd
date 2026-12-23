using System.Text.Json;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace HexaBill.Api.Modules.VoiceBilling;

public enum VoiceReserveResult { Ok, UserDailyLimit, MonthlyLimit }

public sealed record VoiceUsageSnapshot(int Used, int Cap, int ExtraThisMonth, DateOnly ResetsOn)
{
    public int Limit => Cap + ExtraThisMonth;
    public int Remaining => Math.Max(0, Limit - Used);
    public bool Blocked => Used >= Limit;
}

/// <summary>
/// Voice billing counts kept in the database, shared by every API instance. The limit test and the increment are one
/// statement (an upsert whose update only applies while under the limit), so two drivers cannot both take the last try.
/// Months and days are UAE time. Only counts are stored.
/// </summary>
public sealed class VoiceUsageLedger
{
    private readonly AppDbContext _db;

    public VoiceUsageLedger(AppDbContext db) => _db = db;

    public async Task<VoiceReserveResult> TryReserveAsync(int tenantId, int userId, int monthCap, int userDailyCap, DateTime utcNow, CancellationToken ct)
    {
        if (userDailyCap < 1) return VoiceReserveResult.UserDailyLimit;
        var month = VoiceClock.MonthKey(utcNow);
        var day = VoiceClock.Day(utcNow);

        var user = await _db.Database.ExecuteSqlAsync($@"
INSERT INTO ""VoiceUsageUserDaily"" (""TenantId"", ""UserId"", ""Day"", ""Tries"", ""UpdatedAt"")
VALUES ({tenantId}, {userId}, {day}, 1, {utcNow})
ON CONFLICT (""TenantId"", ""UserId"", ""Day"") DO UPDATE
SET ""Tries"" = ""VoiceUsageUserDaily"".""Tries"" + 1, ""UpdatedAt"" = {utcNow}
WHERE ""VoiceUsageUserDaily"".""Tries"" + 1 <= {userDailyCap}", ct);
        if (user == 0) return VoiceReserveResult.UserDailyLimit;

        // The first try of a month inserts without the test below, so a cap of zero (and no raise) is refused here first.
        var extra = await ExtraThisMonthAsync(tenantId, month, ct);
        if (monthCap + extra < 1)
        {
            await UndoUserAsync(tenantId, userId, day, utcNow, ct);
            return VoiceReserveResult.MonthlyLimit;
        }
        var monthly = await _db.Database.ExecuteSqlAsync($@"
INSERT INTO ""VoiceUsageMonthly"" (""TenantId"", ""Month"", ""Tries"", ""ExtraAllowed"", ""UpdatedAt"")
VALUES ({tenantId}, {month}, 1, 0, {utcNow})
ON CONFLICT (""TenantId"", ""Month"") DO UPDATE
SET ""Tries"" = ""VoiceUsageMonthly"".""Tries"" + 1, ""UpdatedAt"" = {utcNow}
WHERE ""VoiceUsageMonthly"".""Tries"" + 1 <= {monthCap} + ""VoiceUsageMonthly"".""ExtraAllowed""", ct);
        if (monthly == 0)
        {
            await UndoUserAsync(tenantId, userId, day, utcNow, ct);
            return VoiceReserveResult.MonthlyLimit;
        }
        return VoiceReserveResult.Ok;
    }

    /// <summary>A try that failed on the provider's side does not count: give it back.</summary>
    public async Task ReleaseAsync(int tenantId, int userId, DateTime utcNow, CancellationToken ct)
    {
        var month = VoiceClock.MonthKey(utcNow);
        var day = VoiceClock.Day(utcNow);
        await UndoUserAsync(tenantId, userId, day, utcNow, ct);
        await _db.Database.ExecuteSqlAsync($@"
UPDATE ""VoiceUsageMonthly"" SET ""Tries"" = CASE WHEN ""Tries"" > 0 THEN ""Tries"" - 1 ELSE 0 END, ""UpdatedAt"" = {utcNow}
WHERE ""TenantId"" = {tenantId} AND ""Month"" = {month}", ct);
    }

    public async Task<VoiceUsageSnapshot> SnapshotAsync(int tenantId, int monthCap, DateTime utcNow, CancellationToken ct)
    {
        var month = VoiceClock.MonthKey(utcNow);
        var row = await _db.VoiceUsageMonthlies.IgnoreQueryFilters().AsNoTracking()
            .FirstOrDefaultAsync(r => r.TenantId == tenantId && r.Month == month, ct);
        return new VoiceUsageSnapshot(row?.Tries ?? 0, monthCap, row?.ExtraAllowed ?? 0, VoiceClock.NextMonthStart(utcNow));
    }

    /// <summary>All companies' counts for one month (platform view). Counts only.</summary>
    public Task<List<VoiceUsageMonthly>> MonthAsync(DateTime utcNow, CancellationToken ct)
    {
        var month = VoiceClock.MonthKey(utcNow);
        return _db.VoiceUsageMonthlies.IgnoreQueryFilters().AsNoTracking().Where(r => r.Month == month).ToListAsync(ct);
    }

    /// <summary>SuperAdmin raise for this month only: sets the extra tries allowed on top of the normal cap.</summary>
    public async Task SetExtraThisMonthAsync(int tenantId, int extra, DateTime utcNow, CancellationToken ct)
    {
        var month = VoiceClock.MonthKey(utcNow);
        var value = Math.Clamp(extra, 0, 1_000_000);
        await _db.Database.ExecuteSqlAsync($@"
INSERT INTO ""VoiceUsageMonthly"" (""TenantId"", ""Month"", ""Tries"", ""ExtraAllowed"", ""UpdatedAt"")
VALUES ({tenantId}, {month}, 0, {value}, {utcNow})
ON CONFLICT (""TenantId"", ""Month"") DO UPDATE
SET ""ExtraAllowed"" = {value}, ""UpdatedAt"" = {utcNow}", ct);
    }

    private async Task<int> ExtraThisMonthAsync(int tenantId, string month, CancellationToken ct) =>
        await _db.VoiceUsageMonthlies.IgnoreQueryFilters().AsNoTracking()
            .Where(r => r.TenantId == tenantId && r.Month == month).Select(r => r.ExtraAllowed).FirstOrDefaultAsync(ct);

    private Task<int> UndoUserAsync(int tenantId, int userId, DateOnly day, DateTime utcNow, CancellationToken ct) =>
        _db.Database.ExecuteSqlAsync($@"
UPDATE ""VoiceUsageUserDaily"" SET ""Tries"" = CASE WHEN ""Tries"" > 0 THEN ""Tries"" - 1 ELSE 0 END, ""UpdatedAt"" = {utcNow}
WHERE ""TenantId"" = {tenantId} AND ""UserId"" = {userId} AND ""Day"" = {day}", ct);
}

/// <summary>
/// Each company's normal monthly cap, set by the platform administrator only. Kept in one platform-only setting row
/// (OwnerId 0), so a company owner cannot raise their own cap through the company settings screen.
/// </summary>
public sealed class VoiceBillingCaps
{
    public const string SettingKey = "voice_billing.caps";
    private readonly AppDbContext _db;

    public VoiceBillingCaps(AppDbContext db) => _db = db;

    public async Task<Dictionary<int, int>> AllAsync(CancellationToken ct)
    {
        var row = await _db.Settings.IgnoreQueryFilters().AsNoTracking().FirstOrDefaultAsync(s => s.Key == SettingKey && s.OwnerId == 0, ct);
        return Parse(row?.Value);
    }

    public async Task<int> CapForAsync(int tenantId, int defaultCap, CancellationToken ct)
    {
        var all = await AllAsync(ct);
        return all.TryGetValue(tenantId, out var cap) ? cap : defaultCap;
    }

    public async Task SetAsync(int tenantId, int cap, CancellationToken ct)
    {
        var row = await _db.Settings.IgnoreQueryFilters().FirstOrDefaultAsync(s => s.Key == SettingKey && s.OwnerId == 0, ct);
        var all = Parse(row?.Value);
        all[tenantId] = Math.Clamp(cap, 0, 1_000_000);
        var json = JsonSerializer.Serialize(all.ToDictionary(k => k.Key.ToString(System.Globalization.CultureInfo.InvariantCulture), v => v.Value));
        if (row == null)
            _db.Settings.Add(new Setting { Key = SettingKey, OwnerId = 0, TenantId = null, Value = json, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow });
        else { row.Value = json; row.UpdatedAt = DateTime.UtcNow; }
        await _db.SaveChangesAsync(ct);
    }

    public static Dictionary<int, int> Parse(string? json)
    {
        var result = new Dictionary<int, int>();
        if (string.IsNullOrWhiteSpace(json)) return result;
        try
        {
            var raw = JsonSerializer.Deserialize<Dictionary<string, int>>(json);
            if (raw == null) return result;
            foreach (var (key, value) in raw)
                if (int.TryParse(key, out var id) && id > 0 && value >= 0) result[id] = Math.Min(value, 1_000_000);
        }
        catch (JsonException) { }
        return result;
    }
}
