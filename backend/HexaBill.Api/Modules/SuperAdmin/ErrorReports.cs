using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using HexaBill.Api.Core.Infrastructure;
using HexaBill.Api.Data;
using HexaBill.Api.Models;

namespace HexaBill.Api.Modules.SuperAdmin;

public sealed record ErrorRow(int Id, string Code, string Message, string? Stack, string? Path, string? Method,
    int? TenantId, string? TenantName, string TraceId, DateTime CreatedAt, DateTime? ResolvedAt);

public sealed record ErrorGroup(string Key, string Code, string Kind, string Message, string? Page, string? Method,
    int Count, IReadOnlyList<int> TenantIds, IReadOnlyList<string> Companies, DateTime FirstSeen, DateTime LastSeen,
    string? Stack, string TraceId, bool Resolved, IReadOnlyList<int> Ids);

/// <summary>The platform owner's view of stored errors: same problem once, with how often and for whom.</summary>
public static class ErrorReports
{
    public const int MaxRows = 5000;
    public const string WebhookUrlKey = "PLATFORM_ERROR_WEBHOOK_URL";
    public const string WebhookSentKey = "PLATFORM_ERROR_WEBHOOK_LAST_SENT";

    private static readonly Regex Noise = new(@"^\[Client\]\s*|\s*\(occurred \d+ times\)|\s*\(Ref:[^)]*\)", RegexOptions.Compiled);
    private static readonly Regex Digits = new(@"\d+", RegexOptions.Compiled);

    public static async Task<List<ErrorRow>> LoadAsync(AppDbContext db, int days, bool resolved, CancellationToken ct = default)
    {
        var since = DateTime.UtcNow.AddDays(-Math.Clamp(days, 1, 90));
        var query = db.ErrorLogs.AsNoTracking().Where(e => e.CreatedAt >= since);
        query = resolved ? query.Where(e => e.ResolvedAt != null) : query.Where(e => e.ResolvedAt == null);
        return await (from e in query
                      join t in db.Tenants.AsNoTracking() on e.TenantId equals t.Id into tj
                      from t in tj.DefaultIfEmpty()
                      orderby e.CreatedAt descending
                      select new ErrorRow(e.Id, e.ErrorCode, e.Message, e.StackTrace, e.Path, e.Method,
                          e.TenantId, t != null ? t.Name : null, e.TraceId, e.CreatedAt, e.ResolvedAt))
            .Take(MaxRows).ToListAsync(ct);
    }

    public static string KindOf(string code) => code switch
    {
        "CLIENT-SCREEN" => "Screen crash",
        "500" => "Server crash",
        "CLIENT-SAVE" => "Save failed",
        "CLIENT-LOAD" => "Did not load",
        "CLIENT-CODE" => "Code error",
        "CLIENT" => "Browser",
        _ => code
    };

    private static int Rank(string code) => code switch { "CLIENT-SCREEN" => 0, "500" => 1, "CLIENT-SAVE" => 2, "CLIENT-CODE" => 3, _ => 4 };

    public static List<ErrorGroup> Group(IEnumerable<ErrorRow> rows) => rows
        .Select(r => (Row: r, Text: Noise.Replace(r.Message, ""), Page: ErrorTextScrubber.Path(r.Path)))
        .GroupBy(x => KeyFor(x.Row.Code, x.Text, x.Page))
        .Select(g =>
        {
            var latest = g.OrderByDescending(x => x.Row.CreatedAt).First();
            var tenants = g.Where(x => x.Row.TenantId.HasValue).Select(x => x.Row.TenantId!.Value).Distinct().OrderBy(id => id).ToList();
            var names = tenants.Select(id => g.Select(x => x.Row).First(r => r.TenantId == id).TenantName ?? $"Company {id}").ToList();
            return new ErrorGroup(g.Key, latest.Row.Code, KindOf(latest.Row.Code), latest.Text, latest.Page, latest.Row.Method,
                g.Count(), tenants, names, g.Min(x => x.Row.CreatedAt), latest.Row.CreatedAt,
                g.Select(x => x.Row.Stack).FirstOrDefault(s => !string.IsNullOrEmpty(s)), latest.Row.TraceId,
                latest.Row.ResolvedAt != null, g.Select(x => x.Row.Id).ToList());
        })
        .OrderBy(g => Rank(g.Code)).ThenByDescending(g => g.Count).ThenByDescending(g => g.LastSeen)
        .ToList();

    private static string KeyFor(string code, string message, string? page)
    {
        var raw = $"{code}\n{Digits.Replace(message, "#")}\n{page}";
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)))[..16];
    }

    /// <summary>Plain text to paste into an AI coding tool. Companies are letters, never names.</summary>
    public static string Write(IReadOnlyList<ErrorGroup> groups, int days, DateTime now)
    {
        var en = CultureInfo.InvariantCulture;
        var letters = groups.SelectMany(g => g.TenantIds).Distinct().OrderBy(id => id)
            .Select((id, i) => (id, letter: Letter(i))).ToDictionary(x => x.id, x => x.letter);
        var text = new StringBuilder()
            .AppendLine($"HexaBill error report: last {days} days (made {now.ToString("d MMM yyyy HH:mm", en)} UTC)")
            .AppendLine("Please find the cause of each problem in this code and fix it: ASP.NET Core API in backend/HexaBill.Api, React app in frontend/hexabill-ui.")
            .AppendLine("Companies are letters. Names and numbers are removed where they can be recognised; read it once before pasting anywhere public.")
            .AppendLine();
        if (groups.Count == 0) return text.AppendLine("No open problems.").ToString();
        text.AppendLine($"{groups.Count} open problem{(groups.Count == 1 ? "" : "s")}, most serious first.");
        var number = 0;
        foreach (var g in groups.Take(60))
        {
            var who = g.TenantIds.Count == 0 ? "platform" : "company " + string.Join(", ", g.TenantIds.Select(id => letters[id]));
            text.AppendLine().AppendLine($"{++number}. {g.Kind}: {g.Count} time{(g.Count == 1 ? "" : "s")}, {who}, last {g.LastSeen.ToString("d MMM HH:mm", en)} UTC");
            if (!string.IsNullOrEmpty(g.Page)) text.AppendLine($"   Page: {g.Page}");
            text.AppendLine($"   {ErrorTextScrubber.Message(g.Message)}");
            if (g.Code == "500") text.AppendLine($"   Reference in server logs: {g.TraceId}");
            var stack = ErrorTextScrubber.Stack(g.Stack);
            if (stack == null) continue;
            foreach (var line in stack.Split('\n').Where(l => !string.IsNullOrWhiteSpace(l)).Take(8))
                text.AppendLine($"     {line.Trim()}");
        }
        if (groups.Count > 60) text.AppendLine().AppendLine($"{groups.Count - 60} smaller problems are not listed.");
        return text.ToString();
    }

    private static string Letter(int index) => index < 26 ? ((char)('A' + index)).ToString() : Letter(index / 26 - 1) + Letter(index % 26);

    public static async Task<string?> ReadSettingAsync(AppDbContext db, string key, CancellationToken ct = default) =>
        (await db.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.Key == key && s.OwnerId == 0, ct))?.Value;

    public static async Task WriteSettingAsync(AppDbContext db, string key, string value, CancellationToken ct = default)
    {
        var row = await db.Settings.FirstOrDefaultAsync(s => s.Key == key && s.OwnerId == 0, ct);
        if (row == null) db.Settings.Add(new Setting { Key = key, OwnerId = 0, Value = value, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow });
        else { row.Value = value; row.UpdatedAt = DateTime.UtcNow; }
        await db.SaveChangesAsync(ct);
    }
}

/// <summary>
/// Sends the report to an address the platform owner typed. The address is checked again at connect
/// time, so a name that later points inside the server's own network is still refused.
/// </summary>
public static class ErrorWebhook
{
    public static bool AllowLocal(IConfiguration config, IHostEnvironment env) =>
        env.IsDevelopment() && string.Equals(config["ErrorReports:AllowLocalWebhook"], "true", StringComparison.OrdinalIgnoreCase);

    public static string? Problem(string url, bool allowLocal)
    {
        if (url.Length > 500) return "The address is too long.";
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return "Type a full web address, starting with https://";
        if (uri.Scheme != Uri.UriSchemeHttps && !(allowLocal && uri.Scheme == Uri.UriSchemeHttp)) return "The address must start with https://";
        if (!string.IsNullOrEmpty(uri.UserInfo)) return "Do not put a user name or password in the address.";
        if (!allowLocal && (uri.IsLoopback || (IPAddress.TryParse(uri.Host.Trim('[', ']'), out var ip) && !IsPublic(ip))))
            return "The address must be on the public internet.";
        return null;
    }

    public static bool IsPublic(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (IPAddress.IsLoopback(address)) return false;
        var b = address.GetAddressBytes();
        if (address.AddressFamily == AddressFamily.InterNetwork)
            return !(b[0] is 0 or 10 or 127 || b[0] >= 224 || (b[0] == 100 && b[1] is >= 64 and <= 127) ||
                     (b[0] == 169 && b[1] == 254) || (b[0] == 172 && b[1] is >= 16 and <= 31) ||
                     (b[0] == 192 && b[1] == 168) || (b[0] == 192 && b[1] == 0 && b[2] == 0) || (b[0] == 198 && b[1] is 18 or 19));
        // IPv6: only global unicast (2000::/3) is accepted.
        return (b[0] & 0xE0) == 0x20;
    }

    public static async Task<(bool Ok, string Message)> SendAsync(string url, string report, bool allowLocal, CancellationToken ct = default)
    {
        var problem = Problem(url, allowLocal);
        if (problem != null) return (false, problem);
        using var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseProxy = false,
            ConnectCallback = async (context, token) =>
            {
                var addresses = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, token);
                var usable = addresses.Where(a => allowLocal || IsPublic(a)).ToArray();
                if (usable.Length == 0) throw new IOException("The address is not on the public internet.");
                var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                try
                {
                    await socket.ConnectAsync(usable, context.DnsEndPoint.Port, token);
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch { socket.Dispose(); throw; }
            }
        };
        using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(15) };
        try
        {
            using var response = await client.PostAsJsonAsync(url, new { title = "HexaBill error report", text = report }, ct);
            return response.IsSuccessStatusCode
                ? (true, "Sent.")
                : (false, $"The other side answered {(int)response.StatusCode}.");
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or TaskCanceledException or SocketException)
        {
            return (false, "Could not reach that address.");
        }
    }
}
