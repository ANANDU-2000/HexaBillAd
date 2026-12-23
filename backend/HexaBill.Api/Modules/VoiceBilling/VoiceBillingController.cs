using HexaBill.Api.Core.Tenancy;
using HexaBill.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HexaBill.Api.Modules.VoiceBilling;

public sealed class VoiceDuplicateRequest
{
    public int CustomerId { get; set; }
    public List<VoiceDuplicateLine> Lines { get; set; } = new();
}

/// <summary>
/// Voice billing for company users. Read turns a short recording into a draft and saves nothing. Company and user come from
/// the token only; a platform administrator has no company here.
/// </summary>
[ApiController]
[Route("api/voice-bill")]
[Authorize(Roles = "Admin,Owner,Staff")]
public class VoiceBillingController : TenantScopedController
{
    private readonly VoiceBillService _service;
    private readonly ILogger<VoiceBillingController> _logger;

    public VoiceBillingController(VoiceBillService service, ILogger<VoiceBillingController> logger)
    {
        _service = service;
        _logger = logger;
    }

    private bool TryScope(out int tenantId, out int userId)
    {
        tenantId = CurrentTenantId;
        userId = 0;
        if (tenantId <= 0 || IsSystemAdmin) return false;
        var claim = User.FindFirst("UserId") ?? User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("id");
        return claim != null && int.TryParse(claim.Value, out userId) && userId > 0;
    }

    /// <summary>Is the mic on for this company, and how much of the month is left. Drives the POS mic button.</summary>
    [HttpGet("status")]
    public async Task<IActionResult> Status(CancellationToken ct)
    {
        if (!TryScope(out var tenantId, out _)) return Forbid();
        var status = await _service.StatusAsync(tenantId, ct);
        Response.Headers["Cache-Control"] = "no-store";
        return Ok(new ApiResponse<VoiceBillStatus> { Success = true, Data = status });
    }

    /// <summary>One recording (at most about 20 seconds) in, one draft out. Nothing is saved.</summary>
    [HttpPost("read")]
    [RequestSizeLimit(2_000_000)]
    [RequestFormLimits(MultipartBodyLengthLimit = 2_000_000)]
    public async Task<IActionResult> Read(IFormFile? audio, [FromForm] string? language, CancellationToken ct)
    {
        if (!TryScope(out var tenantId, out var userId)) return Forbid();
        if (audio == null) return Fail(400, "no_audio", "The recording is missing.");
        byte[] bytes;
        await using (var stream = audio.OpenReadStream())
        using (var memory = new MemoryStream())
        {
            await stream.CopyToAsync(memory, ct);
            bytes = memory.ToArray();
        }
        try
        {
            var draft = await _service.ReadAsync(tenantId, userId, bytes, audio.ContentType, audio.FileName, language, ct);
            Response.Headers["Cache-Control"] = "no-store";
            return Ok(new ApiResponse<VoiceBillDraft> { Success = true, Data = draft });
        }
        catch (VoiceBillException ex)
        {
            _logger.LogInformation("Voice bill refused for company {TenantId}: {Code}", tenantId, ex.Code);
            return Fail(ex.StatusCode, ex.Code, ex.Message);
        }
    }

    /// <summary>Warns when the same bill for the same customer was saved in the last hour.</summary>
    [HttpPost("duplicate-check")]
    public async Task<IActionResult> DuplicateCheck([FromBody] VoiceDuplicateRequest request, CancellationToken ct)
    {
        if (!TryScope(out var tenantId, out var userId)) return Forbid();
        var lines = (request?.Lines ?? new List<VoiceDuplicateLine>()).Where(l => l.ProductId > 0 && l.Qty > 0).ToList();
        var result = await _service.DuplicateCheckAsync(tenantId, userId, request?.CustomerId ?? 0, lines, ct);
        return Ok(new ApiResponse<VoiceDuplicateResult> { Success = true, Data = result });
    }

    private ObjectResult Fail(int status, string code, string message) =>
        StatusCode(status, new ApiResponse<object> { Success = false, Message = message, Errors = new List<string> { code } });
}
