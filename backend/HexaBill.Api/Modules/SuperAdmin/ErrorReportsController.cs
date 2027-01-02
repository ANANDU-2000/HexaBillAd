using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HexaBill.Api.Core.Authorization;
using HexaBill.Api.Data;

namespace HexaBill.Api.Modules.SuperAdmin;

[ApiController]
[Authorize(Roles = "SystemAdmin")]
[Route("api/superadmin/errors")]
public class ErrorReportsController : TenantScopedController
{
    private readonly AppDbContext _db;
    private readonly IConfiguration _config;
    private readonly IHostEnvironment _env;

    public ErrorReportsController(AppDbContext db, IConfiguration config, IHostEnvironment env)
    {
        _db = db;
        _config = config;
        _env = env;
    }

    public sealed record ResolveRequest(string? Key, int Days);
    public sealed record WebhookRequest(string? Url);

    [HttpGet]
    public async Task<IActionResult> Groups([FromQuery] int days = 7, [FromQuery] bool resolved = false, CancellationToken ct = default)
    {
        if (!IsSystemAdmin) return Forbid();
        var rows = await ErrorReports.LoadAsync(_db, days, resolved, ct);
        var items = ErrorReports.Group(rows).Select(g => new
        {
            g.Key, g.Code, g.Kind, g.Message, g.Page, g.Method, g.Count, g.Companies, g.FirstSeen, g.LastSeen, g.Stack, g.TraceId, g.Resolved
        });
        return Ok(new { success = true, items, truncated = rows.Count >= ErrorReports.MaxRows });
    }

    [HttpPost("resolve")]
    public async Task<IActionResult> Resolve([FromBody] ResolveRequest request, CancellationToken ct)
    {
        if (!IsSystemAdmin) return Forbid();
        var group = ErrorReports.Group(await ErrorReports.LoadAsync(_db, request.Days, false, ct)).FirstOrDefault(g => g.Key == request.Key);
        if (group == null) return NotFound(new { success = false, message = "That problem is already closed." });
        var now = DateTime.UtcNow;
        var ids = group.Ids;
        var entries = await _db.ErrorLogs.Where(e => ids.Contains(e.Id)).ToListAsync(ct);
        foreach (var entry in entries) entry.ResolvedAt = now;
        await _db.SaveChangesAsync(ct);
        return Ok(new { success = true, closed = entries.Count });
    }

    [HttpGet("report")]
    public async Task<IActionResult> Report([FromQuery] int days = 7, CancellationToken ct = default)
    {
        if (!IsSystemAdmin) return Forbid();
        return Ok(new { success = true, text = await BuildAsync(days, ct) });
    }

    [HttpGet("webhook")]
    public async Task<IActionResult> GetWebhook(CancellationToken ct)
    {
        if (!IsSystemAdmin) return Forbid();
        return Ok(new
        {
            success = true,
            url = await ErrorReports.ReadSettingAsync(_db, ErrorReports.WebhookUrlKey, ct) ?? "",
            lastSentAt = await ErrorReports.ReadSettingAsync(_db, ErrorReports.WebhookSentKey, ct)
        });
    }

    [HttpPut("webhook")]
    public async Task<IActionResult> PutWebhook([FromBody] WebhookRequest request, CancellationToken ct)
    {
        if (!IsSystemAdmin) return Forbid();
        var url = request.Url?.Trim() ?? "";
        if (url.Length > 0 && ErrorWebhook.Problem(url, ErrorWebhook.AllowLocal(_config, _env)) is { } problem)
            return BadRequest(new { success = false, message = problem });
        await ErrorReports.WriteSettingAsync(_db, ErrorReports.WebhookUrlKey, url, ct);
        // The first weekly send is a week from now; "Send now" is there for today.
        await ErrorReports.WriteSettingAsync(_db, ErrorReports.WebhookSentKey, DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture), ct);
        return Ok(new { success = true, url });
    }

    [HttpPost("webhook/send")]
    public async Task<IActionResult> SendWebhook(CancellationToken ct)
    {
        if (!IsSystemAdmin) return Forbid();
        var url = await ErrorReports.ReadSettingAsync(_db, ErrorReports.WebhookUrlKey, ct);
        if (string.IsNullOrWhiteSpace(url)) return BadRequest(new { success = false, message = "Save a web address first." });
        var (ok, message) = await ErrorWebhook.SendAsync(url, await BuildAsync(7, ct), ErrorWebhook.AllowLocal(_config, _env), ct);
        return ok ? Ok(new { success = true, message }) : StatusCode(502, new { success = false, message });
    }

    private async Task<string> BuildAsync(int days, CancellationToken ct)
    {
        days = Math.Clamp(days, 1, 90);
        return ErrorReports.Write(ErrorReports.Group(await ErrorReports.LoadAsync(_db, days, false, ct)), days, DateTime.UtcNow);
    }
}
