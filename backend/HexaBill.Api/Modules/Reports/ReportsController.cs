using System.Security.Claims;
using System.Text.Json;
using System.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using HexaBill.Api.Modules.Reports;
using HexaBill.Api.Models;
using HexaBill.Api.Data;
using Microsoft.Extensions.DependencyInjection;
using HexaBill.Api.Modules.Payments;
using HexaBill.Api.Modules.Branches;
using HexaBill.Api.Core.Tenancy;
using Npgsql;
using OfficeOpenXml;

namespace HexaBill.Api.Modules.Reports
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class ReportsController : TenantScopedController // MULTI-TENANT: Owner-scoped reports
    {
        private readonly IReportService _reportService;
        private readonly IVatReturnReportService _vatReturnReportService;
        private readonly IVatReturnValidationService _vatValidation;
        private readonly AppDbContext _context;
        private readonly ITimeZoneService _timeZoneService;
        private readonly IBranchService _branchService;
        private readonly IAuditService _auditService;
        private readonly ILogger<ReportsController> _logger;

        public ReportsController(IReportService reportService, IVatReturnReportService vatReturnReportService, IVatReturnValidationService vatValidation, AppDbContext context, ITimeZoneService timeZoneService, IBranchService branchService, IAuditService auditService, ILogger<ReportsController> logger)
        {
            _reportService = reportService;
            _vatReturnReportService = vatReturnReportService;
            _vatValidation = vatValidation;
            _context = context;
            _timeZoneService = timeZoneService;
            _branchService = branchService;
            _auditService = auditService;
            _logger = logger;
        }

        // Staff can view reports but cannot export sensitive data
        private bool IsStaffOnly()
        {
            return User.IsInRole("Staff") && !User.IsInRole("Admin");
        }

        [HttpGet("vat-return")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<VatReturn201Dto>>> GetVatReturn(
            [FromQuery] DateTime? from,
            [FromQuery] DateTime? to,
            [FromQuery] int? quarter,
            [FromQuery] int? year)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                DateTime fromDate;
                DateTime toDate;
                if (from.HasValue && to.HasValue)
                {
                    // Enforce VAT period shape: either exact quarter or full calendar year.
                    if (!IsSupportedVatPeriod(from.Value.Date, to.Value.Date, out var periodError))
                    {
                        return BadRequest(new ApiResponse<object>
                        {
                            Success = false,
                            Message = periodError
                        });
                    }
                    // Align with Sales Ledger: same date-only + ToUtcKind so VAT Return and Ledger use identical range
                    fromDate = new DateTime(from.Value.Year, from.Value.Month, from.Value.Day, 0, 0, 0, DateTimeKind.Unspecified).ToUtcKind();
                    toDate = new DateTime(to.Value.Year, to.Value.Month, to.Value.Day, 0, 0, 0, DateTimeKind.Unspecified).AddDays(1).ToUtcKind();
                    if (fromDate > toDate)
                        return BadRequest(new ApiResponse<object> { Success = false, Message = "From date must be before to date." });
                }
                else if (quarter.HasValue && year.HasValue && quarter >= 1 && quarter <= 4)
                {
                    var (f, t) = VatReturnReportService.QuarterToDateRangeFta(quarter.Value, year.Value);
                    fromDate = new DateTime(f.Year, f.Month, f.Day, 0, 0, 0, DateTimeKind.Unspecified).ToUtcKind();
                    toDate = new DateTime(t.Year, t.Month, t.Day, 0, 0, 0, DateTimeKind.Unspecified).AddDays(1).ToUtcKind();
                }
                else
                {
                    // Fallback: last 3 months including today. CRITICAL: toDate must be exclusive end (start of next day) so today's sales are included
                    var gst = _timeZoneService.GetCurrentDate();
                    fromDate = new DateTime(gst.Year, gst.Month, gst.Day, 0, 0, 0, DateTimeKind.Unspecified).AddMonths(-3).ToUtcKind();
                    toDate = new DateTime(gst.Year, gst.Month, gst.Day, 0, 0, 0, DateTimeKind.Unspecified).AddDays(1).ToUtcKind();
                }
                DateTime calendarFrom;
                DateTime calendarTo;
                if (from.HasValue && to.HasValue)
                {
                    calendarFrom = from.Value.Date;
                    calendarTo = to.Value.Date;
                }
                else if (quarter.HasValue && year.HasValue && quarter >= 1 && quarter <= 4)
                {
                    var (f, t) = VatReturnReportService.QuarterToDateRangeFta(quarter.Value, year.Value);
                    calendarFrom = f;
                    calendarTo = t;
                }
                else
                {
                    calendarFrom = fromDate.Date;
                    calendarTo = toDate.AddDays(-1).Date;
                }
                var result = await _vatReturnReportService.GetVatReturn201Async(tenantId, fromDate, toDate, calendarFrom, calendarTo);
                var periodStartDate = fromDate.Date.ToUtcKind();
                var periodEndInclusive = toDate.AddDays(-1).Date.ToUtcKind();
                var (periodLabel, dueDate) = VatReturnReportService.GetPeriodLabelAndDue(calendarFrom, calendarTo);
                result.PeriodLabel = periodLabel;
                result.DueDate = dueDate;
                var period = await _context.VatReturnPeriods
                    .FirstOrDefaultAsync(p => p.TenantId == tenantId && p.PeriodStart == periodStartDate && p.PeriodEnd == periodEndInclusive);
                var isFrozenSnapshot = false;
                if (period != null)
                {
                    result.PeriodId = period.Id;
                    result.Status = period.Status ?? result.Status;
                    if (period.Status is "Locked" or "Submitted")
                    {
                        result = ReadSnapshot(period);
                        isFrozenSnapshot = true;
                    }
                }
                var issues = isFrozenSnapshot
                    ? result.ValidationIssues
                    : await _vatValidation.ValidatePeriodAsync(tenantId, fromDate, toDate, result);
                result.ValidationIssues = issues;
                _logger.LogInformation("VAT return: TenantId={TenantId} Period={From}-{To} OutputLines={Out} InputLines={In} Box1a={Box1a} Box12={Box12}",
                    tenantId, fromDate.ToString("yyyy-MM-dd"), toDate.AddDays(-1).ToString("yyyy-MM-dd"),
                    result.OutputLines?.Count ?? 0, result.InputLines?.Count ?? 0, result.Box1a, result.Box12);
                return Ok(new ApiResponse<VatReturn201Dto>
                {
                    Success = true,
                    Message = "VAT return retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "VAT return failed: {Message}. StackTrace: {StackTrace}", ex.Message, ex.StackTrace);
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "VAT management report calculation failed. Retry or contact support with correlation id " +
                        (ex is VatCalculationException vatError ? vatError.CorrelationId : HttpContext.TraceIdentifier),
                    Errors = new List<string> { ex is VatCalculationException calculationError ? calculationError.CorrelationId : HttpContext.TraceIdentifier }
                });
            }
        }

        [HttpGet("vat-return/period-config")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<object>>> GetVatPeriodConfig()
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            var cfg = await VatTaxPeriodConfig.LoadAsync(_context, tenantId);
            var (start, end) = cfg.PeriodContaining(DateTime.UtcNow);
            return Ok(new ApiResponse<object>
            {
                Success = true,
                Data = new { cfg.Configured, cfg.Frequency, cfg.AnchorMonth, currentPeriodStart = start, currentPeriodEnd = end,
                    note = cfg.Configured ? "Filing periods follow this tenant's configuration." : "Not configured: legacy default shown; calendar ranges are analysis only." }
            });
        }

        [HttpPut("vat-return/period-config")]
        [Authorize(Roles = "Owner,Admin")]
        public async Task<ActionResult<ApiResponse<object>>> SetVatPeriodConfig([FromBody] VatPeriodConfigRequest request)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            if (!VatTaxPeriodConfig.TryValidate(request?.Frequency, request?.AnchorMonth?.ToString(), out var cfg, out var error))
                return BadRequest(new ApiResponse<object> { Success = false, Message = error });
            await VatReturnWriteGuard.AcquireTenantWriteLockAsync(_context, tenantId);
            if (await _context.VatReturnPeriods.AnyAsync(p => p.TenantId == tenantId && (p.Status == "Locked" || p.Status == "Submitted")))
                return Conflict(new ApiResponse<object> { Success = false, Message = "Frozen periods exist. Amend them before changing the VAT period schedule." });
            foreach (var (key, value) in new[] { (VatTaxPeriodConfig.FrequencyKey, cfg.Frequency), (VatTaxPeriodConfig.AnchorMonthKey, cfg.AnchorMonth.ToString()) })
            {
                var row = await _context.Settings.FirstOrDefaultAsync(x => x.TenantId == tenantId && x.Key == key);
                if (row == null)
                    _context.Settings.Add(new Setting { Key = key, TenantId = tenantId, OwnerId = tenantId, Value = value, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow });
                else { row.Value = value; row.UpdatedAt = DateTime.UtcNow; }
            }
            await _context.SaveChangesAsync();
            return Ok(new ApiResponse<object> { Success = true, Message = "VAT period schedule saved." });
        }

        [HttpGet("vat-return/suggest-period")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<object>>> GetVatReturnSuggestPeriod()
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var (from, to, label) = await _vatReturnReportService.GetSuggestedPeriodAsync(tenantId);
                var periodCfg = await VatTaxPeriodConfig.LoadAsync(_context, tenantId);
                if (periodCfg.Configured)
                {
                    var (cs, ce) = periodCfg.PeriodContaining(DateTime.UtcNow.AddMonths(periodCfg.Frequency == "Monthly" ? -1 : -3));
                    from = cs.ToString("yyyy-MM-dd"); to = ce.ToString("yyyy-MM-dd"); label = periodCfg.Frequency == "Monthly" ? cs.ToString("MMM-yyyy") : $"{cs:MMM}-{ce:MMM yyyy}";
                }
                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Data = new { from, to, label, periodConfigured = periodCfg.Configured }
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Suggest period failed");
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = ex.Message });
            }
        }

        /// <summary>Track VAT workflow events (tab views, button clicks, zero-value states) for analytics and support.</summary>
        [HttpPost("vat-tracking")]
        [Authorize(Roles = "Admin,Owner,Manager,Staff")]
        public async Task<ActionResult<ApiResponse<object>>> TrackVatEvent([FromBody] VatTrackingRequest? request)
        {
            try
            {
                if (request == null || string.IsNullOrWhiteSpace(request.EventType))
                {
                    return Ok(new ApiResponse<object> { Success = true, Message = "Event logged" });
                }
                var details = JsonSerializer.Serialize(new
                {
                    request.Page,
                    request.Tab,
                    request.PeriodFrom,
                    request.PeriodTo,
                    request.HasZeros,
                    request.Box12,
                    request.PurchaseCount,
                    request.ExpenseCount,
                    request.Extra
                }, new JsonSerializerOptions { WriteIndented = false, PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
                // UIX-008: UI telemetry belongs in the application log, not the business audit trail.
                _logger.LogInformation("VAT UI event {EventType}: {Details}", request.EventType, details);
                return Ok(new ApiResponse<object> { Success = true, Message = "Event logged" });
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "VAT tracking failed (non-blocking)");
                return Ok(new ApiResponse<object> { Success = true, Message = "Event logged" });
            }
        }

        [HttpGet("vat-return/periods")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<List<VatReturnPeriodDto>>>> GetVatReturnPeriods()
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            var list = await _context.VatReturnPeriods
                .Where(p => p.TenantId == tenantId)
                .OrderByDescending(p => p.PeriodEnd)
                .Take(50)
                .Select(p => new VatReturnPeriodDto
                {
                    Id = p.Id,
                    PeriodLabel = p.PeriodLabel,
                    PeriodStart = p.PeriodStart,
                    PeriodEnd = p.PeriodEnd,
                    DueDate = p.DueDate,
                    Status = p.Status,
                    Box13a = p.Box13a,
                    Box13b = p.Box13b,
                    CalculatedAt = p.CalculatedAt,
                    LockedAt = p.LockedAt
                })
                .ToListAsync();
            return Ok(new ApiResponse<List<VatReturnPeriodDto>>
            {
                Success = true,
                Data = list
            });
        }

        [HttpPost("vat-return/calculate")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<VatReturn201Dto>>> CalculateVatReturn([FromBody] VatReturnCalculateRequest request)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                if (request?.From == null || request.To == null)
                    return BadRequest(new ApiResponse<VatReturn201Dto> { Success = false, Message = "From and To dates are required." });
                // Enforce VAT period shape for custom ranges as well.
                var calcCfg = await VatTaxPeriodConfig.LoadAsync(_context, tenantId);
                if (!calcCfg.IsFilingPeriod(request.From.Value.Date, request.To.Value.Date)
                    && !IsSupportedVatPeriod(request.From.Value.Date, request.To.Value.Date, out var periodError))
                    return BadRequest(new ApiResponse<VatReturn201Dto> { Success = false, Message = periodError });
                var fromLocal = new DateTime(request.From.Value.Year, request.From.Value.Month, request.From.Value.Day, 0, 0, 0, DateTimeKind.Unspecified);
                var toEndLocal = new DateTime(request.To.Value.Year, request.To.Value.Month, request.To.Value.Day, 0, 0, 0, DateTimeKind.Unspecified).AddDays(1);
                var from = _timeZoneService.ConvertToUtc(fromLocal).ToUtcKind();
                var to = _timeZoneService.ConvertToUtc(toEndLocal).ToUtcKind();
                if (from >= to)
                    return BadRequest(new ApiResponse<VatReturn201Dto> { Success = false, Message = "From must be before To." });
                // Period identity is a calendar-date key. Keep it aligned with GET and do not truncate
                // the GST-to-UTC converted timestamp (which can land on the previous UTC date).
                var periodStartKey = request.From.Value.Date.ToUtcKind();
                var periodEndKey = request.To.Value.Date.ToUtcKind();
                return await InVatPeriodTransactionAsync(tx =>
                    CalculateVatReturnCoreAsync(request, tenantId, from, to, periodStartKey, periodEndKey, tx));
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "VAT return calculate failed: {Message}. TenantId={TenantId}, From={From}, To={To}", ex.Message, CurrentTenantId, request?.From, request?.To);
                return StatusCode(500, new ApiResponse<VatReturn201Dto>
                {
                    Success = false,
                    Message = "VAT management report calculation failed. Retry or contact support with correlation id " +
                        (ex is VatCalculationException vatError ? vatError.CorrelationId : HttpContext.TraceIdentifier)
                });
            }
        }

        private async Task<ActionResult<ApiResponse<VatReturn201Dto>>> CalculateVatReturnCoreAsync(
            VatReturnCalculateRequest request, int tenantId, DateTime from, DateTime to,
            DateTime periodStartKey, DateTime periodEndKey, IDbContextTransaction? periodTransaction)
        {
            {
                await VatReturnWriteGuard.AcquireTenantWriteLockAsync(_context, tenantId);
                var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p =>
                    p.TenantId == tenantId && p.PeriodStart == periodStartKey && p.PeriodEnd == periodEndKey);
                var overlaps = await _context.VatReturnPeriods.AnyAsync(p => p.TenantId == tenantId
                    && p.PeriodStart <= periodEndKey && p.PeriodEnd >= periodStartKey
                    && (period == null || p.Id != period.Id));
                if (overlaps)
                    return Conflict(new ApiResponse<VatReturn201Dto> { Success = false, Message = "This period overlaps an existing VAT management period." });
                if (period != null && (period.Status == "Locked" || period.Status == "Submitted"))
                    return Conflict(new ApiResponse<VatReturn201Dto>
                    {
                        Success = false,
                        Message = "This period is frozen. Amend it with a reason before recalculating.",
                        Data = ReadSnapshot(period)
                    });
                var dto = await _vatReturnReportService.GetVatReturn201Async(tenantId, from, to);
                var periodEndInclusive = to.AddDays(-1).Date;
                var (periodLabel, dueDate) = GetPeriodLabelAndDue(from, periodEndInclusive);
                var fromDateOnly = periodStartKey;
                var toDateOnly = periodEndKey;
                if (period == null)
                {
                    period = new VatReturnPeriod
                    {
                        TenantId = tenantId,
                        PeriodStart = fromDateOnly.ToUtcKind(),
                        PeriodEnd = toDateOnly.ToUtcKind(),
                        PeriodLabel = periodLabel,
                        DueDate = dueDate.ToUtcKind(),
                        Status = "Calculated",
                        Box1a = dto.Box1a,
                        Box1b = dto.Box1b,
                        Box2 = dto.Box2,
                        Box3 = dto.Box3,
                        Box4 = dto.Box4,
                        Box9b = dto.Box9b,
                        Box10 = dto.Box10,
                        Box11 = dto.Box11,
                        Box12 = dto.Box12,
                        Box13a = dto.Box13a,
                        Box13b = dto.Box13b,
                        PetroleumExcluded = dto.PetroleumExcluded,
                        CalculatedAt = DateTime.UtcNow,
                        CalculationVersion = 1,
                        SourceFingerprint = VatReturnWorkflow.Fingerprint(dto)
                    };
                    _context.VatReturnPeriods.Add(period);
                }
                else
                {
                    period.Box1a = dto.Box1a;
                    period.Box1b = dto.Box1b;
                    period.Box2 = dto.Box2;
                    period.Box3 = dto.Box3;
                    period.Box4 = dto.Box4;
                    period.Box9b = dto.Box9b;
                    period.Box10 = dto.Box10;
                    period.Box11 = dto.Box11;
                    period.Box12 = dto.Box12;
                    period.Box13a = dto.Box13a;
                    period.Box13b = dto.Box13b;
                    period.PetroleumExcluded = dto.PetroleumExcluded;
                    period.CalculatedAt = DateTime.UtcNow;
                    if (!VatReturnWorkflow.CanTransition(period.Status, "Calculated"))
                        return Conflict(new ApiResponse<VatReturn201Dto> { Success = false, Message = $"A {period.Status} period cannot be recalculated." });
                    VatReturnWorkflow.InvalidateReview(period, "Period recalculated; a new review is required.");
                    period.CalculationVersion += 1;
                    period.SourceFingerprint = VatReturnWorkflow.Fingerprint(dto);
                    period.Status = "Calculated";
                }
                await _context.SaveChangesAsync();
                if (periodTransaction != null) await periodTransaction.CommitAsync();
                dto.PeriodId = period.Id;
                dto.Status = period.Status;
                dto.CalculatedAt = period.CalculatedAt;
                dto.ValidationIssues = await _vatValidation.ValidatePeriodAsync(tenantId, from, to, dto);

                if (request.Diagnostics)
                {
                    _logger.LogInformation(
                        "VAT diagnostics for tenant {TenantId}, period {From} to {To}: OutputLines={OutputCount}, InputLines={InputCount}, CreditNotes={CreditCount}, ReverseCharges={ReverseCount}, Box1b(OutputVat)={OutputVat}, Box12(InputVat)={InputVat}, NetPayable(13a)={Box13a}, NetRefundable(13b)={Box13b}.",
                        tenantId,
                        from.ToString("yyyy-MM-dd"),
                        to.ToString("yyyy-MM-dd"),
                        dto.OutputLines?.Count ?? 0,
                        dto.InputLines?.Count ?? 0,
                        dto.CreditNoteLines?.Count ?? 0,
                        dto.ReverseChargeLines?.Count ?? 0,
                        dto.Box1b,
                        dto.Box12,
                        dto.Box13a,
                        dto.Box13b);
                }
                return Ok(new ApiResponse<VatReturn201Dto> { Success = true, Data = dto });
            }
        }

        /// <summary>
        /// Valid VAT periods: FTA quarters (Feb-Apr, May-Jul, Aug-Oct, Nov-Jan), standard quarters (Jan-Mar, etc.), or full calendar year.
        /// </summary>
        private static bool IsSupportedVatPeriod(DateTime from, DateTime to, out string error)
        {
            error = string.Empty;
            var start = from.Date;
            var end = to.Date;
            if (start > end)
            {
                error = "From date must be before To date.";
                return false;
            }

            // Full calendar year (e.g. 2025-01-01 to 2025-12-31)
            if (start.Day == 1 && start.Month == 1 && end.Month == 12 && end.Day == DateTime.DaysInMonth(end.Year, 12) && start.Year == end.Year)
            {
                return true;
            }

            // FTA quarters: Feb-Apr, May-Jul, Aug-Oct, Nov-Jan (cross-year)
            if (start.Day == 1 && end.Day == DateTime.DaysInMonth(end.Year, end.Month))
            {
                if (start.Month == 2 && end.Month == 4 && start.Year == end.Year)
                    return true;
                if (start.Month == 5 && end.Month == 7 && start.Year == end.Year)
                    return true;
                if (start.Month == 8 && end.Month == 10 && start.Year == end.Year)
                    return true;
                if (start.Month == 11 && end.Month == 1 && end.Year == start.Year + 1)
                    return true;
            }

            // Standard quarters: Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec (same year)
            if (start.Day == 1 && end.Day == DateTime.DaysInMonth(end.Year, end.Month) && start.Year == end.Year)
            {
                var monthsInclusive = (end.Year - start.Year) * 12 + (end.Month - start.Month) + 1;
                if (monthsInclusive == 3 && (start.Month == 1 || start.Month == 4 || start.Month == 7 || start.Month == 10))
                {
                    return true;
                }
            }

            error = "VAT period must be a full quarter (Q1–Q4: Feb-Apr, May-Jul, Aug-Oct, Nov-Jan) or a full calendar year (01-Jan to 31-Dec).";
            return false;
        }

        /// <summary>Same tenant-local day boundaries as CalculateVatReturn, so fingerprints are comparable.</summary>
        private (DateTime From, DateTime ToExclusive) CalculationBounds(VatReturnPeriod period)
        {
            var startLocal = new DateTime(period.PeriodStart.Year, period.PeriodStart.Month, period.PeriodStart.Day, 0, 0, 0, DateTimeKind.Unspecified);
            var endLocal = new DateTime(period.PeriodEnd.Year, period.PeriodEnd.Month, period.PeriodEnd.Day, 0, 0, 0, DateTimeKind.Unspecified).AddDays(1);
            return (_timeZoneService.ConvertToUtc(startLocal).ToUtcKind(), _timeZoneService.ConvertToUtc(endLocal).ToUtcKind());
        }

        /// <summary>
        /// Runs a VAT period write as one retriable unit. Production uses Npgsql's retrying execution strategy,
        /// which refuses a transaction opened outside <c>CreateExecutionStrategy().ExecuteAsync</c>.
        /// </summary>
        private async Task<T> InVatPeriodTransactionAsync<T>(Func<IDbContextTransaction?, Task<T>> work)
        {
            if (!_context.Database.IsRelational()) return await work(null);
            var strategy = _context.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                _context.ChangeTracker.Clear(); // a retry must not see entities from the failed attempt
                await using var transaction = await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable);
                return await work(transaction);
            });
        }

        [HttpPost("vat-return/periods/{id:int}/review")]
        [Authorize(Roles = "Owner,Admin")]
        public async Task<ActionResult<ApiResponse<object>>> ReviewVatReturnPeriod(int id)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            return await InVatPeriodTransactionAsync(tx => ReviewVatReturnPeriodCoreAsync(id, tenantId, tx));
        }

        private async Task<ActionResult<ApiResponse<object>>> ReviewVatReturnPeriodCoreAsync(int id, int tenantId, IDbContextTransaction? periodTransaction)
        {
            await VatReturnWriteGuard.AcquireTenantWriteLockAsync(_context, tenantId);
            var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p => p.Id == id && p.TenantId == tenantId);
            if (period == null) return NotFound(new ApiResponse<object> { Success = false, Message = "Period not found." });
            if (!VatReturnWorkflow.CanTransition(period.Status, "Reviewed"))
                return Conflict(new ApiResponse<object> { Success = false, Message = $"A {period.Status} period cannot be reviewed. Calculate it first." });
            var (calcFrom, calcTo) = CalculationBounds(period);
            var dto = await _vatReturnReportService.GetVatReturn201Async(tenantId, calcFrom, calcTo);
            if (period.SourceFingerprint != VatReturnWorkflow.Fingerprint(dto))
                return Conflict(new ApiResponse<object> { Success = false, Message = "Source transactions changed since the last calculation. Recalculate before reviewing." });
            period.Status = "Reviewed";
            period.ReviewedAt = DateTime.UtcNow;
            period.ReviewedByUserId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;
            period.ReviewedCalculationVersion = period.CalculationVersion;
            period.ReviewInvalidatedAt = null;
            period.ReviewInvalidatedReason = null;
            await _context.SaveChangesAsync();
            if (periodTransaction != null) await periodTransaction.CommitAsync();
            return Ok(new ApiResponse<object> { Success = true, Message = "Period reviewed. Source changes will invalidate this review." });
        }

        [HttpPost("vat-return/periods/{id:int}/lock")]
        [Authorize(Roles = "Owner,Admin")]
        public async Task<ActionResult<ApiResponse<object>>> LockVatReturnPeriod(int id)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            return await InVatPeriodTransactionAsync(tx => LockVatReturnPeriodCoreAsync(id, tenantId, tx));
        }

        private async Task<ActionResult<ApiResponse<object>>> LockVatReturnPeriodCoreAsync(int id, int tenantId, IDbContextTransaction? periodTransaction)
        {
            await VatReturnWriteGuard.AcquireTenantWriteLockAsync(_context, tenantId);
            var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p => p.Id == id && p.TenantId == tenantId);
            if (period == null) return NotFound(new ApiResponse<object> { Success = false, Message = "Period not found." });
            if (period.Status is "Locked" or "Submitted")
                return Conflict(new ApiResponse<object> { Success = false, Message = "Period is already frozen." });
            var lockCfg = await VatTaxPeriodConfig.LoadAsync(_context, tenantId);
            if (lockCfg.Configured && !lockCfg.IsFilingPeriod(period.PeriodStart, period.PeriodEnd))
                return Conflict(new ApiResponse<object> { Success = false, Message = "This range is an analysis range, not one of the company's configured VAT filing periods, so it cannot be frozen." });
            if (!VatReturnWorkflow.CanTransition(period.Status, "Locked"))
                return Conflict(new ApiResponse<object> { Success = false, Message = $"A {period.Status} period must be calculated and reviewed before it can be frozen." });
            if (!await HasAcceptableVatTrnFormatAsync(tenantId))
                return UnprocessableEntity(new ApiResponse<object> { Success = false, Message = "A valid 15-digit non-sample VAT TRN is required to freeze this management report." });
            var (from, toExclusive) = CalculationBounds(period);
            var dto = await _vatReturnReportService.GetVatReturn201Async(tenantId, from, toExclusive);
            if (period.ReviewedCalculationVersion != period.CalculationVersion
                || period.SourceFingerprint != VatReturnWorkflow.Fingerprint(dto))
            {
                period.Status = "Calculated";
                VatReturnWorkflow.InvalidateReview(period, "Source transactions changed after the review.");
                await _context.SaveChangesAsync();
                if (periodTransaction != null) await periodTransaction.CommitAsync();
                return Conflict(new ApiResponse<object> { Success = false, Message = "The reviewed calculation is stale. Recalculate and review again before freezing." });
            }
            var issues = await _vatValidation.ValidatePeriodAsync(tenantId, from, toExclusive, dto);
            if (dto.HasDerivedValues || dto.ReverseChargeLines.Count > 0)
                return StatusCode(422, new ApiResponse<object> { Success = false, Message = "Resolve derived VAT values and reverse-charge activity before freezing this management report." });
            var blocking = issues.Where(i => string.Equals(i.Severity, "Blocking", StringComparison.OrdinalIgnoreCase)).ToList();
            if (blocking.Any())
                return StatusCode(422, new ApiResponse<object> { Success = false, Message = "Cannot lock: resolve blocking validation issues first.", Errors = blocking.Select(i => i.Message).ToList() });
            var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;
            period.Status = "Locked";
            period.SnapshotVersion = Math.Max(1, period.SnapshotVersion + 1);
            period.SnapshotAt = DateTime.UtcNow;
            dto.Status = "Locked";
            dto.PeriodId = period.Id;
            dto.SnapshotAt = period.SnapshotAt;
            dto.SnapshotVersion = period.SnapshotVersion;
            dto.ValidationIssues = issues;
            period.SnapshotJson = JsonSerializer.Serialize(dto);
            period.SnapshotHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                System.Text.Encoding.UTF8.GetBytes(period.SnapshotJson)));
            period.LockedAt = DateTime.UtcNow;
            period.LockedByUserId = userId;
            await _context.SaveChangesAsync();
            if (periodTransaction != null) await periodTransaction.CommitAsync();
            return Ok(new ApiResponse<object> { Success = true, Message = "Period locked." });
        }

        [HttpPost("vat-return/periods/{id:int}/submit")]
        [Authorize(Roles = "Owner,Admin")]
        public async Task<ActionResult<ApiResponse<object>>> SubmitVatReturnPeriod(int id)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            return await InVatPeriodTransactionAsync(tx => SubmitVatReturnPeriodCoreAsync(id, tenantId, tx));
        }

        private async Task<ActionResult<ApiResponse<object>>> SubmitVatReturnPeriodCoreAsync(int id, int tenantId, IDbContextTransaction? periodTransaction)
        {
            await VatReturnWriteGuard.AcquireTenantWriteLockAsync(_context, tenantId);
            var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p => p.Id == id && p.TenantId == tenantId);
            if (period == null) return NotFound(new ApiResponse<object> { Success = false, Message = "Period not found." });
            if (string.Equals(period.Status, "Submitted", StringComparison.OrdinalIgnoreCase))
                return Conflict(new ApiResponse<object> { Success = false, Message = "This report is already marked as filed locally." });
            if (!string.Equals(period.Status, "Locked", StringComparison.OrdinalIgnoreCase))
                return Conflict(new ApiResponse<object> { Success = false, Message = "Mark as filed is allowed only after the report is frozen." });
            if (!await HasAcceptableVatTrnFormatAsync(tenantId))
                return UnprocessableEntity(new ApiResponse<object> { Success = false, Message = "A valid 15-digit non-sample VAT TRN is required to mark this report as filed locally." });
            var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;
            period.SubmittedAt = DateTime.UtcNow;
            period.SubmittedByUserId = userId;
            period.Status = "Submitted";
            await _context.SaveChangesAsync();
            if (periodTransaction != null) await periodTransaction.CommitAsync();
            return Ok(new ApiResponse<object> { Success = true, Message = "Marked as filed locally. This action does not file with the FTA." });
        }

        [HttpPost("vat-return/periods/{id:int}/amend")]
        [Authorize(Roles = "Owner")]
        public async Task<ActionResult<ApiResponse<object>>> AmendVatReturnPeriod(int id, [FromBody] VatReturnAmendRequest request)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            if (request == null || string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 5)
                return BadRequest(new ApiResponse<object> { Success = false, Message = "An amendment reason of at least 5 characters is required." });

            return await InVatPeriodTransactionAsync(tx => AmendVatReturnPeriodCoreAsync(id, tenantId, request, tx));
        }

        private async Task<ActionResult<ApiResponse<object>>> AmendVatReturnPeriodCoreAsync(int id, int tenantId, VatReturnAmendRequest request, IDbContextTransaction? periodTransaction)
        {
            await VatReturnWriteGuard.AcquireTenantWriteLockAsync(_context, tenantId);
            var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p => p.Id == id && p.TenantId == tenantId);
            if (period == null) return NotFound(new ApiResponse<object> { Success = false, Message = "Period not found." });
            if (period.Status is not ("Locked" or "Submitted"))
                return Conflict(new ApiResponse<object> { Success = false, Message = "Only a frozen or locally filed period can be amended." });

            var previousSnapshot = period.SnapshotJson ?? JsonSerializer.Serialize(ReadSnapshot(period));
            var previousHash = period.SnapshotHash ?? Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                System.Text.Encoding.UTF8.GetBytes(previousSnapshot)));
            var history = string.IsNullOrWhiteSpace(period.SnapshotHistoryJson)
                ? new List<VatReturnSnapshotHistoryEntry>()
                : JsonSerializer.Deserialize<List<VatReturnSnapshotHistoryEntry>>(period.SnapshotHistoryJson) ?? new();
            history.Add(new VatReturnSnapshotHistoryEntry(period.SnapshotVersion, period.Status,
                DateTime.UtcNow, request.Reason.Trim(), previousSnapshot, previousHash));

            var from = period.PeriodStart;
            var toExclusive = period.PeriodEnd.Date.AddDays(1).ToUtcKind();
            var amendedReport = await _vatReturnReportService.GetVatReturn201Async(tenantId, from, toExclusive);
            var issues = await _vatValidation.ValidatePeriodAsync(tenantId, from, toExclusive, amendedReport);
            amendedReport.Status = "Calculated";
            amendedReport.PeriodId = period.Id;
            amendedReport.SnapshotVersion = period.SnapshotVersion + 1;
            amendedReport.SnapshotAt = DateTime.UtcNow;
            amendedReport.ValidationIssues = issues;

            period.Status = "Calculated";
            VatReturnWorkflow.InvalidateReview(period, "Period amended; a new review is required.");
            period.CalculationVersion += 1;
            period.SourceFingerprint = VatReturnWorkflow.Fingerprint(amendedReport);
            period.SnapshotVersion = amendedReport.SnapshotVersion;
            period.SnapshotAt = amendedReport.SnapshotAt;
            period.SnapshotHistoryJson = JsonSerializer.Serialize(history);
            period.SnapshotJson = JsonSerializer.Serialize(amendedReport);
            period.SnapshotHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                System.Text.Encoding.UTF8.GetBytes(period.SnapshotJson)));
            period.LockedAt = null;
            period.LockedByUserId = null;
            period.SubmittedAt = null;
            period.SubmittedByUserId = null;
            period.Notes = request.Reason.Trim();
            period.Box1a = amendedReport.Box1a; period.Box1b = amendedReport.Box1b;
            period.Box2 = amendedReport.Box2; period.Box3 = amendedReport.Box3;
            period.Box4 = amendedReport.Box4; period.Box9b = amendedReport.Box9b;
            period.Box10 = amendedReport.Box10; period.Box11 = amendedReport.Box11;
            period.Box12 = amendedReport.Box12; period.Box13a = amendedReport.Box13a;
            period.Box13b = amendedReport.Box13b; period.PetroleumExcluded = amendedReport.PetroleumExcluded;
            await _context.SaveChangesAsync();
            if (periodTransaction != null) await periodTransaction.CommitAsync();
            return Ok(new ApiResponse<object>
            {
                Success = true,
                Message = $"Period amended as version {period.SnapshotVersion}; prior version retained.",
                Data = amendedReport
            });
        }

        private sealed record VatReturnSnapshotHistoryEntry(
            int Version, string Status, DateTime ArchivedAtUtc, string Reason, string SnapshotJson, string SnapshotHash);

        [HttpGet("vat-return/validation")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<List<ValidationIssueDto>>>> GetVatReturnValidation(
            [FromQuery] DateTime? from,
            [FromQuery] DateTime? to,
            [FromQuery] int? periodId)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            DateTime fromDate, toDate;
            if (periodId.HasValue)
            {
                var p = await _context.VatReturnPeriods.FirstOrDefaultAsync(x => x.Id == periodId && x.TenantId == tenantId);
                if (p == null) return NotFound(new ApiResponse<List<ValidationIssueDto>> { Success = false });
                if (p.Status is "Locked" or "Submitted")
                    return Ok(new ApiResponse<List<ValidationIssueDto>> { Success = true, Data = ReadSnapshot(p).ValidationIssues });
                fromDate = p.PeriodStart;
                toDate = p.PeriodEnd.Date.AddDays(1).ToUtcKind();
            }
            else if (from.HasValue && to.HasValue)
            {
                fromDate = from.Value.ToUtcKind();
                toDate = to.Value.Date.AddDays(1).ToUtcKind();
            }
            else
                return BadRequest(new ApiResponse<List<ValidationIssueDto>> { Success = false, Message = "Provide from/to or periodId." });
            var dto = await _vatReturnReportService.GetVatReturn201Async(tenantId, fromDate, toDate);
            var issues = await _vatValidation.ValidatePeriodAsync(tenantId, fromDate, toDate, dto);
            return Ok(new ApiResponse<List<ValidationIssueDto>> { Success = true, Data = issues });
        }

        /// <summary>Backfill VatScenario = 'Standard' for sales that have null or empty VatScenario (fixes "Sale must have VatScenario set" validation errors).</summary>
        [HttpPost("vat-return/backfill-vat-scenario")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult<ApiResponse<object>>> BackfillVatScenario()
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            int updated;
            if (_context.Database.IsNpgsql())
            {
                updated = await _context.Database.ExecuteSqlRawAsync(
                    @"UPDATE ""Sales"" SET ""VatScenario"" = 'Standard' WHERE ""TenantId"" = {0} AND (""VatScenario"" IS NULL OR TRIM(""VatScenario"") = '')",
                    tenantId);
            }
            else
            {
                updated = await _context.Database.ExecuteSqlRawAsync(
                    "UPDATE Sales SET VatScenario = 'Standard' WHERE TenantId = {0} AND (VatScenario IS NULL OR TRIM(VatScenario) = '')",
                    tenantId);
            }
            _logger.LogInformation("VatScenario backfill: tenant {TenantId}, {Count} sales updated.", tenantId, updated);
            return Ok(new ApiResponse<object> { Success = true, Data = new { updated }, Message = $"Set VatScenario to Standard for {updated} sale(s). Recalculate VAT return to clear validation." });
        }

        private static VatReturn201Dto ReadSnapshot(VatReturnPeriod period)
        {
            if (!string.IsNullOrWhiteSpace(period.SnapshotJson))
            {
                try
                {
                    var snapshot = JsonSerializer.Deserialize<VatReturn201Dto>(period.SnapshotJson);
                    if (snapshot == null) throw new InvalidDataException("VAT snapshot payload is empty.");
                    var actualHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                        System.Text.Encoding.UTF8.GetBytes(period.SnapshotJson)));
                    if (string.IsNullOrWhiteSpace(period.SnapshotHash)
                        || !string.Equals(actualHash, period.SnapshotHash, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("VAT snapshot integrity validation failed.");
                    snapshot.Status = period.Status;
                    snapshot.PeriodId = period.Id;
                    snapshot.SnapshotAt = period.SnapshotAt;
                    snapshot.SnapshotVersion = period.SnapshotVersion;
                    return snapshot;
                }
                catch (JsonException ex) { throw new InvalidDataException("VAT snapshot payload is invalid.", ex); }
            }

            return new VatReturn201Dto
            {
                PeriodId = period.Id,
                PeriodLabel = period.PeriodLabel,
                PeriodStart = period.PeriodStart,
                PeriodEnd = period.PeriodEnd,
                DueDate = period.DueDate,
                Status = period.Status,
                Box1a = period.Box1a,
                Box1b = period.Box1b,
                Box2 = period.Box2,
                Box3 = period.Box3,
                Box4 = period.Box4,
                Box9b = period.Box9b,
                Box10 = period.Box10,
                Box11 = period.Box11,
                Box12 = period.Box12,
                Box13a = period.Box13a,
                Box13b = period.Box13b,
                StandardOutputVat = period.Box1b,
                RecoverableInputVat = period.Box12,
                NetVatPayable = period.Box1b - period.Box12,
                SnapshotAt = period.SnapshotAt,
                SnapshotVersion = period.SnapshotVersion,
                Warnings = { "This legacy frozen period has summary values only; transaction details were never captured." }
            };
        }

        private static string CsvField(string? value)
        {
            var text = value ?? string.Empty;
            if (text.Length > 0 && text[0] is '=' or '+' or '-' or '@') text = "'" + text;
            if (text.Contains(',') || text.Contains('"') || text.Contains('\r') || text.Contains('\n'))
                text = "\"" + text.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"";
            return text;
        }

        private static string CsvNumber(decimal value) => value.ToString(System.Globalization.CultureInfo.InvariantCulture);

        private async Task<VatReturn201Dto> GetVatExportDataAsync(int tenantId, DateTime fromDate, DateTime toDate)
        {
            var start = fromDate.Date.ToUtcKind();
            var end = toDate.AddDays(-1).Date.ToUtcKind();
            var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p => p.TenantId == tenantId
                && p.PeriodStart == start && p.PeriodEnd == end);
            if (period?.Status is "Locked" or "Submitted")
                return ReadSnapshot(period);
            return await _vatReturnReportService.GetVatReturn201Async(tenantId, fromDate, toDate);
        }

        [HttpGet("vat-management/export/pdf")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> ExportVatManagementPdf(
            [FromQuery] DateTime? from,
            [FromQuery] DateTime? to,
            [FromQuery] int? periodId)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            DateTime fromDate;
            DateTime toDate;
            if (periodId.HasValue)
            {
                var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p =>
                    p.Id == periodId.Value && p.TenantId == tenantId);
                if (period == null) return NotFound();
                fromDate = period.PeriodStart;
                toDate = period.PeriodEnd.Date.AddDays(1).ToUtcKind();
            }
            else if (from.HasValue && to.HasValue && from.Value.Date <= to.Value.Date)
            {
                fromDate = from.Value.Date.ToUtcKind();
                toDate = to.Value.Date.AddDays(1).ToUtcKind();
            }
            else return BadRequest("Provide a valid from/to range or periodId.");

            try
            {
                var report = await GetVatExportDataAsync(tenantId, fromDate, toDate);
                var pdf = HttpContext.RequestServices.GetRequiredService<HexaBill.Api.Modules.Sales.IPdfService>();
                var bytes = await pdf.GenerateVatManagementReportPdfAsync(report, tenantId);
                var fileName = $"VAT-Management-{report.PeriodLabel.Replace(' ', '-')}.pdf";
                return File(bytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                var correlationId = ex is VatCalculationException vatError
                    ? vatError.CorrelationId : HttpContext.TraceIdentifier;
                _logger.LogError(ex, "VAT management PDF export failed. CorrelationId={CorrelationId}", correlationId);
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = $"VAT management PDF could not be generated. Retry with correlation id {correlationId}.",
                    Errors = new List<string> { correlationId }
                });
            }
        }

        [HttpGet("vat-management/export/excel")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> ExportVatManagementExcel(
            [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? periodId)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            DateTime fromDate, toDate;
            if (periodId.HasValue)
            {
                var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p => p.Id == periodId && p.TenantId == tenantId);
                if (period == null) return NotFound();
                fromDate = period.PeriodStart;
                toDate = period.PeriodEnd.Date.AddDays(1).ToUtcKind();
            }
            else if (from.HasValue && to.HasValue && from.Value.Date <= to.Value.Date)
            {
                fromDate = from.Value.Date.ToUtcKind();
                toDate = to.Value.Date.AddDays(1).ToUtcKind();
            }
            else return BadRequest("Provide a valid from/to range or periodId.");

            var data = await GetVatExportDataAsync(tenantId, fromDate, toDate);
            ExcelPackage.LicenseContext = LicenseContext.NonCommercial;
            using var package = new ExcelPackage();
            var summary = package.Workbook.Worksheets.Add("Management Summary");
            summary.Cells[1, 1].Value = "VAT Management Report — Not an FTA filing";
            summary.Cells[2, 1].Value = "Company"; summary.Cells[2, 2].Value = data.CompanyName;
            summary.Cells[3, 1].Value = "VAT TRN"; summary.Cells[3, 2].Value = data.VatTrn ?? "Not provided";
            summary.Cells[4, 1].Value = "Period"; summary.Cells[4, 2].Value = $"{data.PeriodStart:yyyy-MM-dd} to {data.PeriodEnd:yyyy-MM-dd}";
            summary.Cells[5, 1].Value = "Standard output VAT"; summary.Cells[5, 2].Value = data.StandardOutputVat;
            summary.Cells[6, 1].Value = "Recoverable input VAT"; summary.Cells[6, 2].Value = data.RecoverableInputVat;
            summary.Cells[7, 1].Value = "Net VAT payable"; summary.Cells[7, 2].Value = data.NetVatPayable;
            summary.Cells[8, 1].Value = "Status"; summary.Cells[8, 2].Value = data.Status;
            summary.Cells[9, 1].Value = "Address"; summary.Cells[9, 2].Value = data.Address;
            summary.Cells[10, 1].Value = "Phone"; summary.Cells[10, 2].Value = data.Phone;
            summary.Cells[11, 1].Value = "TRN status"; summary.Cells[11, 2].Value = data.TrnStatus ?? "TRN not verified";
            summary.Cells[1, 1, 1, 2].Merge = true;
            summary.Cells[1, 1, 1, 2].Style.Font.Bold = true;
            summary.Cells[5, 2, 7, 2].Style.Numberformat.Format = "#,##0.00;[Red]-#,##0.00";
            summary.Cells["A1:B11"].AutoFitColumns();

            void AddDetailSheet(string name, IEnumerable<(string Reference, DateTime Date, string Party, decimal Taxable, decimal Vat, decimal Recoverable, decimal Total, string ScenarioOrType)> rows)
            {
                var sheet = package.Workbook.Worksheets.Add(name);
                sheet.Cells[1, 1].LoadFromArrays(new object?[][] { ["Reference", "Date", "Party", "Taxable", "VAT", "Recoverable VAT", "Total", "Scenario / type"] });
                var rowIndex = 2;
                decimal taxableTotal = 0m, vatTotal = 0m, recoverableTotal = 0m, grossTotal = 0m;
                foreach (var line in rows)
                {
                    sheet.Cells[rowIndex, 1].Value = line.Reference;
                    sheet.Cells[rowIndex, 2].Value = line.Date;
                    sheet.Cells[rowIndex, 3].Value = line.Party;
                    sheet.Cells[rowIndex, 4].Value = line.Taxable;
                    sheet.Cells[rowIndex, 5].Value = line.Vat;
                    sheet.Cells[rowIndex, 6].Value = line.Recoverable;
                    sheet.Cells[rowIndex, 7].Value = line.Total;
                    sheet.Cells[rowIndex, 8].Value = line.ScenarioOrType;
                    taxableTotal += line.Taxable; vatTotal += line.Vat;
                    recoverableTotal += line.Recoverable; grossTotal += line.Total;
                    rowIndex++;
                }
                sheet.Cells[rowIndex, 1].Value = "TOTAL";
                sheet.Cells[rowIndex, 4].Value = taxableTotal;
                sheet.Cells[rowIndex, 5].Value = vatTotal;
                sheet.Cells[rowIndex, 6].Value = recoverableTotal;
                sheet.Cells[rowIndex, 7].Value = grossTotal;
                sheet.Cells[rowIndex, 1, rowIndex, 8].Style.Font.Bold = true;
                if (sheet.Dimension != null)
                {
                    sheet.Cells[2, 2, rowIndex, 2].Style.Numberformat.Format = "yyyy-mm-dd";
                    sheet.Cells[2, 4, rowIndex, 7].Style.Numberformat.Format = "#,##0.00;[Red]-#,##0.00";
                    sheet.Cells[sheet.Dimension.Address].AutoFitColumns();
                }
            }

            AddDetailSheet("Sales", data.OutputLines.Select(line =>
                (line.Reference, line.Date, line.CustomerName, line.NetAmount, line.VatAmount, 0m,
                    line.NetAmount + line.VatAmount, line.VatScenario ?? "")));
            AddDetailSheet("Purchases", data.InputLines.Where(line => !string.Equals(line.Type, "Expense", StringComparison.OrdinalIgnoreCase)).Select(line =>
                (line.Reference, line.Date, line.SupplierName, line.NetAmount, line.VatAmount, line.ClaimableVat,
                    line.NetAmount + line.VatAmount, line.TaxType ?? "Purchase")));
            AddDetailSheet("Expenses", data.InputLines.Where(line => string.Equals(line.Type, "Expense", StringComparison.OrdinalIgnoreCase)).Select(line =>
                (line.Reference, line.Date, line.CategoryName, line.NetAmount, line.VatAmount, line.ClaimableVat,
                    line.NetAmount + line.VatAmount, line.TaxType ?? "Expense")));
            AddDetailSheet("Credit Notes", data.CreditNoteLines.Select(line =>
                (line.Reference, line.Date, line.Side, -line.NetAmount, -line.VatAmount,
                    string.Equals(line.Side, "Input", StringComparison.OrdinalIgnoreCase) ? -line.VatAmount : 0m,
                    -(line.NetAmount + line.VatAmount), "Credit note")));
            return File(package.GetAsByteArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                $"VAT-Management-{data.PeriodLabel.Replace(' ', '-')}.xlsx");
        }

        [HttpGet("vat-management/export/csv")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> ExportVatManagementCsv(
            [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? periodId)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            DateTime fromDate, toDate;
            if (periodId.HasValue)
            {
                var period = await _context.VatReturnPeriods.FirstOrDefaultAsync(p => p.Id == periodId && p.TenantId == tenantId);
                if (period == null) return NotFound();
                fromDate = period.PeriodStart;
                toDate = period.PeriodEnd.Date.AddDays(1).ToUtcKind();
            }
            else if (from.HasValue && to.HasValue && from.Value.Date <= to.Value.Date)
            {
                fromDate = from.Value.Date.ToUtcKind();
                toDate = to.Value.Date.AddDays(1).ToUtcKind();
            }
            else return BadRequest("Provide a valid from/to range or periodId.");

            var data = await GetVatExportDataAsync(tenantId, fromDate, toDate);
            var lines = new List<string>
            {
                "ReportKind,Management report. Not an FTA filing",
                $"Company,{CsvField(data.CompanyName)}",
                $"VAT TRN,{CsvField(data.VatTrn ?? "Not provided")}",
                $"TRN status,{CsvField(data.TrnStatus ?? "TRN not verified")}",
                $"Address,{CsvField(data.Address)}",
                $"Phone,{CsvField(data.Phone)}",
                $"Period,{CsvField($"{data.PeriodStart:yyyy-MM-dd} to {data.PeriodEnd:yyyy-MM-dd}")}",
                $"StandardOutputVat,{CsvNumber(data.StandardOutputVat)}",
                $"RecoverableInputVat,{CsvNumber(data.RecoverableInputVat)}",
                $"NetVatPayable,{CsvNumber(data.NetVatPayable)}",
                "Type,Reference,Date,Party,Taxable,VAT,RecoverableVat,Total,ScenarioOrType"
            };
            foreach (var line in data.OutputLines)
                lines.Add(string.Join(',', CsvField("Sale"), CsvField(line.Reference), CsvField(line.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)), CsvField(line.CustomerName), CsvNumber(line.NetAmount), CsvNumber(line.VatAmount), "", CsvNumber(line.NetAmount + line.VatAmount), CsvField(line.VatScenario)));
            foreach (var line in data.InputLines)
                lines.Add(string.Join(',', CsvField(line.Type), CsvField(line.Reference), CsvField(line.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)), CsvField(string.Equals(line.Type, "Expense", StringComparison.OrdinalIgnoreCase) ? line.CategoryName : line.SupplierName), CsvNumber(line.NetAmount), CsvNumber(line.VatAmount), CsvNumber(line.ClaimableVat), CsvNumber(line.NetAmount + line.VatAmount), CsvField(line.TaxType)));
            foreach (var line in data.CreditNoteLines)
                lines.Add(string.Join(',', CsvField($"{line.Side}CreditNote"), CsvField(line.Reference), CsvField(line.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)), CsvField(line.Side), CsvNumber(-line.NetAmount), CsvNumber(-line.VatAmount), CsvNumber(string.Equals(line.Side, "Input", StringComparison.OrdinalIgnoreCase) ? -line.VatAmount : 0m), CsvNumber(-(line.NetAmount + line.VatAmount)), CsvField("Credit note")));
            var csv = string.Join("\r\n", lines);
            var bytes = System.Text.Encoding.UTF8.GetPreamble().Concat(System.Text.Encoding.UTF8.GetBytes(csv)).ToArray();
            return File(bytes, "text/csv", $"VAT-Management-{data.PeriodLabel.Replace(' ', '-')}.csv");
        }

        private async Task<bool> HasAcceptableVatTrnFormatAsync(int tenantId)
        {
            var vatTrn = await _context.Settings.AsNoTracking()
                .Where(setting => setting.TenantId == tenantId && setting.Key == "COMPANY_TRN")
                .Select(setting => setting.Value)
                .FirstOrDefaultAsync();
            if (string.IsNullOrWhiteSpace(vatTrn))
                vatTrn = await _context.Tenants.AsNoTracking().Where(tenant => tenant.Id == tenantId)
                    .Select(tenant => tenant.VatNumber).FirstOrDefaultAsync();
            return VatTrnReportPolicy.CanFreeze(vatTrn,
                Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"),
                Environment.GetEnvironmentVariable("HEXABILL_ALLOW_SAMPLE_VAT_TRN"));
        }

        private static (string label, DateTime due) GetPeriodLabelAndDue(DateTime from, DateTime to)
        {
            var months = (to.Year - from.Year) * 12 + (to.Month - from.Month);
            if (months <= 1)
            {
                var label = from.ToString("MMM-yyyy", System.Globalization.CultureInfo.InvariantCulture);
                var due = to.AddDays(28);
                return (label, due);
            }
            if (months <= 3)
            {
                var q = (from.Month - 1) / 3 + 1;
                var label = $"Q{q}-{from.Year}";
                var endMonth = from.Month + 2;
                var y = from.Year;
                if (endMonth > 12) { endMonth -= 12; y++; }
                return (label, new DateTime(y, endMonth, DateTime.DaysInMonth(y, endMonth)).AddDays(28));
            }
            return (from.Year.ToString(), to.AddMonths(1));
        }

        [HttpGet("vat-return/export/excel")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> ExportVatReturnExcelFta201(
            [FromQuery] DateTime? from,
            [FromQuery] DateTime? to,
            [FromQuery] int? periodId)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            DateTime fromDate, toDate;
            string label;
            if (periodId.HasValue)
            {
                var p = await _context.VatReturnPeriods.FirstOrDefaultAsync(x => x.Id == periodId && x.TenantId == tenantId);
                if (p == null) return NotFound();
                fromDate = p.PeriodStart;
                toDate = p.PeriodEnd.Date.AddDays(1).ToUtcKind();
                label = p.PeriodLabel;
            }
            else if (from.HasValue && to.HasValue)
            {
                fromDate = from.Value.ToUtcKind();
                toDate = to.Value.Date.AddDays(1).ToUtcKind();
                label = $"{fromDate:yyyy-MM-dd}_{toDate.AddDays(-1):yyyy-MM-dd}";
            }
            else
                return BadRequest("Provide from/to or periodId.");
            var data = await GetVatExportDataAsync(tenantId, fromDate, toDate);
            ExcelPackage.LicenseContext = LicenseContext.NonCommercial;
            using var package = new ExcelPackage();
            // Frozen compatibility export. New management-only exports use a separate route.
            var sheet = package.Workbook.Worksheets.Add("FTA 201 Summary");
            sheet.Cells[1, 1].Value = "FTA Form 201 VAT Return";
            sheet.Cells[2, 1].Value = "Period"; sheet.Cells[2, 2].Value = $"{fromDate:dd-MMM-yyyy} to {toDate.AddDays(-1):dd-MMM-yyyy}";
            int row = 3;
            sheet.Cells[row, 1].Value = "1a Value of taxable supplies"; sheet.Cells[row, 2].Value = data.Box1a; row++;
            sheet.Cells[row, 1].Value = "1b VAT on taxable supplies"; sheet.Cells[row, 2].Value = data.Box1b; row++;
            sheet.Cells[row, 1].Value = "2 Zero-rated"; sheet.Cells[row, 2].Value = data.Box2; row++;
            sheet.Cells[row, 1].Value = "3 Exempt"; sheet.Cells[row, 2].Value = data.Box3; row++;
            sheet.Cells[row, 1].Value = "4 Reverse charge"; sheet.Cells[row, 2].Value = data.Box4; row++;
            sheet.Cells[row, 1].Value = "9b Recoverable input VAT"; sheet.Cells[row, 2].Value = data.Box9b; row++;
            sheet.Cells[row, 1].Value = "10 Reverse charge VAT"; sheet.Cells[row, 2].Value = data.Box10; row++;
            sheet.Cells[row, 1].Value = "11 Input adjustments"; sheet.Cells[row, 2].Value = data.Box11; row++;
            sheet.Cells[row, 1].Value = "12 Total recoverable"; sheet.Cells[row, 2].Value = data.Box12; row++;
            sheet.Cells[row, 1].Value = "13a Payable"; sheet.Cells[row, 2].Value = data.Box13a; row++;
            sheet.Cells[row, 1].Value = "13b Refundable"; sheet.Cells[row, 2].Value = data.Box13b; row++;
            sheet.Cells[row, 1].Value = "Petroleum excluded"; sheet.Cells[row, 2].Value = data.PetroleumExcluded;
            sheet.Cells["A1:B20"].AutoFitColumns();
            var bytes = package.GetAsByteArray();
            return File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"VAT-Return-{label}.xlsx");
        }

        [HttpGet("vat-return/export/csv")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> ExportVatReturnCsv(
            [FromQuery] DateTime? from,
            [FromQuery] DateTime? to,
            [FromQuery] int? periodId)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            DateTime fromDate, toDate;
            string label;
            if (periodId.HasValue)
            {
                var p = await _context.VatReturnPeriods.FirstOrDefaultAsync(x => x.Id == periodId && x.TenantId == tenantId);
                if (p == null) return NotFound();
                fromDate = p.PeriodStart;
                toDate = p.PeriodEnd.Date.AddDays(1).ToUtcKind();
                label = p.PeriodLabel;
            }
            else if (from.HasValue && to.HasValue)
            {
                fromDate = from.Value.ToUtcKind();
                toDate = to.Value.Date.AddDays(1).ToUtcKind();
                label = $"{fromDate:yyyy-MM-dd}_{toDate.AddDays(-1):yyyy-MM-dd}";
            }
            else
                return BadRequest("Provide from/to or periodId.");
            var data = await GetVatExportDataAsync(tenantId, fromDate, toDate);
            var lines = new List<string> { "Type,Reference,Date,NetAmount,VatAmount,ClaimableVat,VatScenario" };
            foreach (var line in data.OutputLines)
                lines.Add(string.Join(',', CsvField("Output"), CsvField(line.Reference), CsvField(line.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)), CsvNumber(line.NetAmount), CsvNumber(line.VatAmount), "", CsvField(line.VatScenario)));
            foreach (var line in data.InputLines)
                lines.Add(string.Join(',', CsvField("Input"), CsvField(line.Reference), CsvField(line.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)), CsvNumber(line.NetAmount), CsvNumber(line.VatAmount), CsvNumber(line.ClaimableVat), CsvField(line.TaxType)));
            foreach (var line in data.CreditNoteLines)
                lines.Add(string.Join(',', CsvField("CreditNote"), CsvField(line.Reference), CsvField(line.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)), CsvNumber(line.NetAmount), CsvNumber(line.VatAmount), CsvField(line.Side), ""));
            foreach (var line in data.ReverseChargeLines)
                lines.Add(string.Join(',', CsvField("ReverseCharge"), CsvField(line.Reference), CsvField(line.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)), CsvNumber(line.NetAmount), CsvNumber(line.ReverseChargeVat), "", ""));
            var csv = string.Join("\r\n", lines);
            var bytes = System.Text.Encoding.UTF8.GetPreamble().Concat(System.Text.Encoding.UTF8.GetBytes(csv)).ToArray();
            return File(bytes, "text/csv", $"VAT-Return-{label}.csv");
        }

        [HttpGet("vat-return/export")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<IActionResult> ExportVatReturnExcel(
            [FromQuery] int quarter = 1,
            [FromQuery] int year = 2026,
            [FromQuery] string format = "xlsx")
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                if (quarter < 1 || quarter > 4 || year < 2020 || year > 2030)
                    return BadRequest("Invalid quarter (1-4) or year");
                var data = await _vatReturnReportService.GetVatReturnAsync(tenantId, quarter, year);

                ExcelPackage.LicenseContext = LicenseContext.NonCommercial;
                using var package = new ExcelPackage();
                var sheet = package.Workbook.Worksheets.Add("VAT Return");
                sheet.Cells[1, 1].Value = $"FTA VAT 201 Return - Q{quarter} {year}";
                sheet.Cells[1, 1, 1, 2].Merge = true;
                sheet.Cells[2, 1].Value = "Period"; sheet.Cells[2, 2].Value = $"{data.FromDate:dd-MMM-yyyy} to {data.ToDate:dd-MMM-yyyy}";
                sheet.Cells[3, 1].Value = "Box"; sheet.Cells[3, 2].Value = "Amount (AED)";
                int row = 4;
                sheet.Cells[row, 1].Value = "Box 1: Taxable supplies"; sheet.Cells[row, 2].Value = data.Box1_TaxableSupplies; row++;
                sheet.Cells[row, 1].Value = "Box 2: Zero-rated supplies"; sheet.Cells[row, 2].Value = data.Box2_ZeroRatedSupplies; row++;
                sheet.Cells[row, 1].Value = "Box 3: Exempt supplies"; sheet.Cells[row, 2].Value = data.Box3_ExemptSupplies; row++;
                sheet.Cells[row, 1].Value = "Box 4: Tax on taxable supplies"; sheet.Cells[row, 2].Value = data.Box4_TaxOnTaxableSupplies; row++;
                sheet.Cells[row, 1].Value = "Box 5: Reverse charge"; sheet.Cells[row, 2].Value = data.Box5_ReverseCharge; row++;
                sheet.Cells[row, 1].Value = "Box 6: Total due"; sheet.Cells[row, 2].Value = data.Box6_TotalDue; row++;
                sheet.Cells[row, 1].Value = "Box 7: Tax not creditable"; sheet.Cells[row, 2].Value = data.Box7_TaxNotCreditable; row++;
                sheet.Cells[row, 1].Value = "Box 8: Recoverable tax"; sheet.Cells[row, 2].Value = data.Box8_RecoverableTax; row++;
                sheet.Cells[row, 1].Value = "Box 9: Net VAT due"; sheet.Cells[row, 2].Value = data.Box9_NetVatDue;
                sheet.Cells["A1:B13"].AutoFitColumns();
                var bytes = package.GetAsByteArray();
                return File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    $"VAT-Return-Q{quarter}-{year}.xlsx");
            }
            catch (Exception ex)
            {
                return StatusCode(500, ex.Message);
            }
        }

        /// <summary>
        /// P1-02: per-user app activity for Dubai business dates [from, to] (default: last 7 days).
        /// Owner and Admin only. App activity, not attendance.
        /// </summary>
        [HttpGet("staff-activity")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult<ApiResponse<StaffActivityReportDto>>> GetStaffActivity(
            [FromQuery] DateTime? from = null, [FromQuery] DateTime? to = null, CancellationToken ct = default)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0) return Forbid();
            var today = HexaBill.Api.Core.Infrastructure.BusinessDateRange.BusinessDateOf(DateTime.UtcNow);
            var toDate = (to ?? today).Date;
            var fromDate = (from ?? toDate.AddDays(-6)).Date;
            if (fromDate > toDate)
                return BadRequest(new ApiResponse<StaffActivityReportDto> { Success = false, Message = "The start date must be on or before the end date." });
            if ((toDate - fromDate).TotalDays >= StaffActivityReport.MaxRangeDays)
                return BadRequest(new ApiResponse<StaffActivityReportDto> { Success = false, Message = $"Choose a range of at most {StaffActivityReport.MaxRangeDays} days." });

            var report = await StaffActivityReport.BuildAsync(_context, tenantId, fromDate, toDate, ct);
            return Ok(new ApiResponse<StaffActivityReportDto> { Success = true, Message = "Staff activity", Data = report });
        }

        [HttpGet("staff-performance")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult<ApiResponse<List<StaffPerformanceDto>>>> GetStaffPerformance(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? routeId = null) // FIX: Add route filter parameter
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = fromDate ?? DateTime.UtcNow.Date.AddDays(-30);
                var to = toDate ?? DateTime.UtcNow.Date;
                // FIX: Pass routeId filter to service (if provided, filter by route)
                var result = await _reportService.GetStaffPerformanceAsync(tenantId, from, to, routeId);
                return Ok(new ApiResponse<List<StaffPerformanceDto>>
                {
                    Success = true,
                    Message = "Staff performance report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<StaffPerformanceDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("branch-comparison")]
        public async Task<ActionResult<ApiResponse<List<BranchComparisonItemDto>>>> GetBranchComparison(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();

                var gstNow = _timeZoneService.GetCurrentDate();
                var to = (toDate ?? gstNow).ToUtcKind();
                var from = (fromDate ?? gstNow.AddDays(-30)).ToUtcKind();
                var periodDays = (int)(to - from).TotalDays;
                if (periodDays <= 0) periodDays = 30;

                var branches = await _branchService.GetBranchesAsync(tenantId);
                if (branches == null || branches.Count == 0)
                {
                    return Ok(new ApiResponse<List<BranchComparisonItemDto>>
                    {
                        Success = true,
                        Message = "No branches found",
                        Data = new List<BranchComparisonItemDto>()
                    });
                }

                var result = new List<BranchComparisonItemDto>();
                foreach (var branch in branches)
                {
                    var current = await _branchService.GetBranchSummaryAsync(branch.Id, tenantId, from, to.AddDays(1));
                    if (current == null) continue;

                    var prevTo = from.AddDays(-1);
                    var prevFrom = prevTo.AddDays(-periodDays);
                    var prev = await _branchService.GetBranchSummaryAsync(branch.Id, tenantId, prevFrom, prevTo.AddDays(1));

                    decimal? growth = null;
                    if (prev != null && prev.TotalSales > 0)
                    {
                        growth = (decimal)((current.TotalSales - prev.TotalSales) / prev.TotalSales * 100);
                    }
                    else if (prev != null && current.TotalSales > 0)
                    {
                        growth = 100;
                    }

                    result.Add(new BranchComparisonItemDto
                    {
                        BranchId = current.BranchId,
                        BranchName = current.BranchName,
                        TotalSales = current.TotalSales,
                        TotalExpenses = current.TotalExpenses,
                        Profit = current.Profit,
                        Routes = current.Routes,
                        GrowthPercent = growth
                    });
                }

                // Include "Unassigned" row for sales with BranchId==null and RouteId==null (legacy data)
                try
                {
                    var unassigned = await _branchService.GetUnassignedSalesSummaryAsync(tenantId, from, to.AddDays(1));
                    if (unassigned != null && unassigned.TotalSales > 0)
                    {
                        result.Add(new BranchComparisonItemDto
                        {
                            BranchId = unassigned.BranchId,
                            BranchName = unassigned.BranchName,
                            TotalSales = unassigned.TotalSales,
                            TotalExpenses = unassigned.TotalExpenses,
                            Profit = unassigned.Profit,
                            Routes = unassigned.Routes,
                            GrowthPercent = null
                        });
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning($"Warning: Could not load unassigned sales for branch report: {ex.Message}");
                }

                result = result.OrderByDescending(x => x.TotalSales).ToList();

                return Ok(new ApiResponse<List<BranchComparisonItemDto>>
                {
                    Success = true,
                    Message = "Branch comparison retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"Error in GetBranchComparison: {ex.Message}");
                return Ok(new ApiResponse<List<BranchComparisonItemDto>> { Success = true, Data = new List<BranchComparisonItemDto>() });
            }
        }

        [HttpGet("summary")]
        public async Task<ActionResult<ApiResponse<SummaryReportDto>>> GetSummaryReport(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? branchId = null,
            [FromQuery] int? routeId = null,
            [FromQuery] bool refresh = false)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : (int?)null;
                var role = User.FindFirst(ClaimTypes.Role)?.Value;
                var result = await _reportService.GetSummaryReportAsync(tenantId, fromDate, toDate, branchId, routeId, userId, role, skipCache: refresh);
                
                // SECURITY: Hide profit from Staff
                if (IsStaffOnly())
                {
                    result.ProfitToday = null;
                }

                _logger.LogWarning($"? GetSummaryReport returning data: Sales={result.SalesToday}, Expenses={result.ExpensesToday}, PendingBills={result.PendingBills}");
                return Ok(new ApiResponse<SummaryReportDto>
                {
                    Success = true,
                    Message = "Summary report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Unable to calculate the summary report");
                return StatusCode(500, new ApiResponse<SummaryReportDto>
                {
                    Success = false,
                    Message = "The summary could not be calculated. Please retry or contact support."
                });
            }
        }

        /// <summary>Owner-only worksheet summary: Total Sales, Purchases, Expenses, Total Received (payments in period), Pending Amount.</summary>
        [HttpGet("worksheet")]
        [Authorize(Roles = "Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<WorksheetReportDto>>> GetWorksheetReport(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var gst = _timeZoneService.GetCurrentDate();
                var from = (fromDate ?? gst).ToUtcKind();
                var to = (toDate ?? gst).ToUtcKind();
                var result = await _reportService.GetWorksheetReportAsync(tenantId, from, to);
                return Ok(new ApiResponse<WorksheetReportDto>
                {
                    Success = true,
                    Message = "Worksheet report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<WorksheetReportDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        /// <summary>Owner-only: export worksheet as PDF.</summary>
        [HttpGet("worksheet/export/pdf")]
        [Authorize(Roles = "Owner,SystemAdmin")]
        public async Task<ActionResult> ExportWorksheetPdf(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var gst = _timeZoneService.GetCurrentDate();
                var from = (fromDate ?? gst).ToUtcKind();
                var to = (toDate ?? gst).ToUtcKind();
                var dto = await _reportService.GetWorksheetReportAsync(tenantId, from, to);
                var pdfService = HttpContext.RequestServices.GetRequiredService<IPdfService>();
                var pdfBytes = await pdfService.GenerateWorksheetPdfAsync(dto, from, to, tenantId);
                var fileName = $"worksheet_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.pdf";
                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "An error occurred while exporting the worksheet",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("sales")]
        public async Task<ActionResult<ApiResponse<PagedResponse<SaleDto>>>> GetSalesReport(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? customerId = null,
            [FromQuery] string? status = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] int? branchId = null,
            [FromQuery] int? routeId = null,
            [FromQuery] string? search = null,
            [FromQuery] bool includeLegacy = true) // BUG #2.5 FIX: Add search parameter; includeLegacy=false returns operating rows only
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var gstNow = _timeZoneService.GetCurrentDate();
                var from = (fromDate ?? gstNow.AddDays(-30)).ToUtcKind();
                var to = ((toDate ?? gstNow).AddDays(1)).ToUtcKind();
                var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : (int?)null;
                var role = User.FindFirst(ClaimTypes.Role)?.Value;
                var result = await _reportService.GetSalesReportAsync(tenantId, from, to, customerId, status, page, pageSize, branchId, routeId, userId, role, search, includeLegacy);
                return Ok(new ApiResponse<PagedResponse<SaleDto>>
                {
                    Success = true,
                    Message = "Sales report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                // Log the full exception details for debugging
                _logger.LogWarning($"Error in GetSalesReport: {ex.Message}");
                _logger.LogWarning($"Stack trace: {ex.StackTrace}");
                if (ex.InnerException != null)
                {
                    _logger.LogWarning($"Inner exception: {ex.InnerException.Message}");
                }
                
                return StatusCode(500, new ApiResponse<PagedResponse<SaleDto>>
                {
                    Success = false,
                    Message = "An error occurred while generating the sales report",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("product-sales")]
        public async Task<ActionResult<ApiResponse<List<ProductSalesDto>>>> GetProductSalesReport(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int top = 20)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                // CRITICAL FIX: Always add 1 day to toDate for inclusive range
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = ((toDate ?? _timeZoneService.GetCurrentDate()).AddDays(1)).ToUtcKind();
                var result = await _reportService.GetProductSalesReportAsync(tenantId, from, to, top);

                // SECURITY: Hide profit from Staff
                if (IsStaffOnly())
                {
                    foreach (var p in result)
                    {
                        p.CostValue = null;
                        p.GrossProfit = null;
                        p.MarginPercent = null;
                    }
                }

                return Ok(new ApiResponse<List<ProductSalesDto>>
                {
                    Success = true,
                    Message = "Product sales report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                // Log the full exception details for debugging
                _logger.LogWarning($"Error in GetProductSalesReport: {ex.Message}");
                _logger.LogWarning($"Stack trace: {ex.StackTrace}");
                if (ex.InnerException != null)
                {
                    _logger.LogWarning($"Inner exception: {ex.InnerException.Message}");
                }
                
                return StatusCode(500, new ApiResponse<List<ProductSalesDto>>
                {
                    Success = false,
                    Message = "An error occurred while generating the product sales report",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("outstanding")]
        public async Task<ActionResult<ApiResponse<PagedResponse<CustomerDto>>>> GetOutstandingCustomers(
            [FromQuery] int days = 30,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 100)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                // AUDIT-6 FIX: Add pagination support
                var result = await _reportService.GetOutstandingCustomersAsync(tenantId, page, pageSize, days);
                return Ok(new ApiResponse<PagedResponse<CustomerDto>>
                {
                    Success = true,
                    Message = days == 0
                        ? "All customers with an unpaid balance were retrieved successfully"
                        : "Customers with unpaid balance and at least one unpaid invoice dated on or before the cutoff (UTC) were retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<PagedResponse<CustomerDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("cheque")]
        public async Task<ActionResult<ApiResponse<PagedResponse<PaymentDto>>>> GetChequeReport(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 100)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                // AUDIT-6 FIX: Add pagination support
                var result = await _reportService.GetChequeReportAsync(tenantId, page, pageSize);
                return Ok(new ApiResponse<PagedResponse<PaymentDto>>
                {
                    Success = true,
                    Message = "Cheque report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<PagedResponse<PaymentDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("ai-suggestions")]
        public async Task<ActionResult<ApiResponse<AISuggestionsDto>>> GetAISuggestions(
            [FromQuery] int periodDays = 30)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var result = await _reportService.GetAISuggestionsAsync(tenantId, periodDays);

                // SECURITY: Hide profit-sensitive suggestions from Staff
                if (IsStaffOnly())
                {
                    result.LowMarginProducts = new List<ProductDto>();
                    result.PromotionCandidates = new List<ProductDto>();
                }

                return Ok(new ApiResponse<AISuggestionsDto>
                {
                    Success = true,
                    Message = "AI suggestions retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<AISuggestionsDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("pending")]
        [HttpGet("pending-bills")] // Alternative route name per spec
        public async Task<ActionResult<ApiResponse<PagedResponse<PendingBillDto>>>> GetPendingBills(
            [FromQuery] DateTime? from = null,
            [FromQuery] DateTime? to = null,
            [FromQuery] int? customerId = null,
            [FromQuery] int days = 30, // Legacy parameter for backward compatibility
            [FromQuery] string? search = null,
            [FromQuery] string? status = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 100)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                // CRITICAL: Only apply date filter when BOTH from and to are explicitly provided.
                // When omitted, show ALL pending/overdue bills (no date filter) so overdue is visible.
                DateTime? fromDate = (from.HasValue && to.HasValue) ? from.Value.ToUtcKind() : null;
                DateTime? toDate = (from.HasValue && to.HasValue) ? to.Value.ToUtcKind() : null;
                
                // AUDIT-6 FIX: Add pagination support
                var result = await _reportService.GetPendingBillsAsync(
                    tenantId,
                    fromDate,
                    toDate,
                    customerId,
                    search,
                    status,
                    page,
                    pageSize);
                return Ok(new ApiResponse<PagedResponse<PendingBillDto>>
                {
                    Success = true,
                    Message = "Pending bills retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<PagedResponse<PendingBillDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("expenses")]
        [Authorize]
        public async Task<ActionResult<ApiResponse<List<ExpenseByCategoryDto>>>> GetExpensesByCategory(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? branchId = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var result = await _reportService.GetExpensesByCategoryAsync(tenantId, from, to, branchId);
                return Ok(new ApiResponse<List<ExpenseByCategoryDto>>
                {
                    Success = true,
                    Message = "Expense breakdown retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<ExpenseByCategoryDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("sales-vs-expenses")]
        [Authorize]
        public async Task<ActionResult<ApiResponse<List<SalesVsExpensesDto>>>> GetSalesVsExpenses(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] string groupBy = "day")
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var result = await _reportService.GetSalesVsExpensesAsync(tenantId, from, to, groupBy);

                // SECURITY: Hide profit from Staff
                if (IsStaffOnly())
                {
                    foreach (var item in result)
                    {
                        item.Profit = null;
                    }
                }

                return Ok(new ApiResponse<List<SalesVsExpensesDto>>
                {
                    Success = true,
                    Message = "Sales vs Expenses data retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<SalesVsExpensesDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("export/pdf")]
        [Authorize(Roles = "Admin,Owner")] // MULTI-TENANT: Both Admin and Owner can export
        public async Task<ActionResult> ExportReportPdf(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var summary = await _reportService.GetSummaryReportAsync(tenantId, from, to);
                var pdfService = HttpContext.RequestServices.GetRequiredService<IPdfService>();
                var pdfBytes = await pdfService.GenerateSummaryReportPdfAsync(summary, from, to, tenantId);
                return File(pdfBytes, "application/pdf", $"report-summary_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Report summary PDF export failed");
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "Report PDF could not be generated.",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("export/excel")]
        [Authorize(Roles = "Admin,Owner")] // MULTI-TENANT: Both Admin and Owner can export
        public Task<ActionResult> ExportReportExcel(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
            var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();

            // Excel export would use EPPlus or ClosedXML
            // For now, return a response indicating endpoint is ready
            return Task.FromResult<ActionResult>(Ok(new ApiResponse<object>
            {
                Success = true,
                Message = "Excel export endpoint ready. Implementation requires EPPlus library.",
                Data = new { fromDate = from, toDate = to, message = "Use GET /api/reports/summary for data" }
            }));
        }

        [HttpGet("export/csv")]
        [Authorize(Roles = "Admin,Owner")] // MULTI-TENANT: Both Admin and Owner can export
        public async Task<ActionResult> ExportReportCsv(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();

                // Get sales data
                var salesData = await _reportService.GetSalesReportAsync(tenantId, from, to, null, null, 1, 1000);
                var csvContent = "InvoiceNo,InvoiceDate,CustomerName,GrandTotal,PaymentStatus\n";
                
                foreach (var sale in salesData.Items)
                {
                    csvContent += $"{sale.InvoiceNo},{sale.InvoiceDate:yyyy-MM-dd},{sale.CustomerName ?? ""},{sale.GrandTotal},{sale.PaymentStatus}\n";
                }

                var bytes = System.Text.Encoding.UTF8.GetBytes(csvContent);
                return File(bytes, "text/csv", $"reports_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.csv");
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("sales-enhanced")]
        public async Task<ActionResult<ApiResponse<EnhancedSalesReportDto>>> GetEnhancedSalesReport(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] string granularity = "day",
            [FromQuery] int? productId = null,
            [FromQuery] int? customerId = null,
            [FromQuery] string? status = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 50)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var result = await _reportService.GetEnhancedSalesReportAsync(tenantId, from, to, granularity, productId, customerId, status, page, pageSize);
                return Ok(new ApiResponse<EnhancedSalesReportDto>
                {
                    Success = true,
                    Message = "Enhanced sales report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<EnhancedSalesReportDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("products-enhanced")]
        public async Task<ActionResult<ApiResponse<List<ProductSalesDto>>>> GetEnhancedProductSalesReport(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? productId = null,
            [FromQuery] string? unitType = null,
            [FromQuery] bool lowStockOnly = false)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var result = await _reportService.GetEnhancedProductSalesReportAsync(tenantId, from, to, productId, unitType, lowStockOnly);
                return Ok(new ApiResponse<List<ProductSalesDto>>
                {
                    Success = true,
                    Message = "Enhanced product sales report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<ProductSalesDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("customers-enhanced")]
        public async Task<ActionResult<ApiResponse<CustomerReportDto>>> GetCustomerReport(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] decimal? minOutstanding = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var result = await _reportService.GetCustomerReportAsync(tenantId, from, to, minOutstanding);
                return Ok(new ApiResponse<CustomerReportDto>
                {
                    Success = true,
                    Message = "Customer report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<CustomerReportDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("aging")]
        public async Task<ActionResult<ApiResponse<AgingReportDto>>> GetAgingReport(
            [FromQuery] DateTime? asOfDate = null,
            [FromQuery] int? customerId = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var asOf = (asOfDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var result = await _reportService.GetAgingReportAsync(tenantId, asOf, customerId);
                return Ok(new ApiResponse<AgingReportDto>
                {
                    Success = true,
                    Message = "Aging report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<AgingReportDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("ap-aging")]
        public async Task<ActionResult<ApiResponse<ApAgingReportDto>>> GetApAgingReport(
            [FromQuery] DateTime? asOfDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var asOf = (asOfDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var result = await _reportService.GetApAgingReportAsync(tenantId, asOf);
                return Ok(new ApiResponse<ApAgingReportDto>
                {
                    Success = true,
                    Message = "AP aging report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<ApAgingReportDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("stock")]
        public async Task<ActionResult<ApiResponse<StockReportDto>>> GetStockReport(
            [FromQuery] bool lowOnly = false)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var result = await _reportService.GetStockReportAsync(tenantId, lowOnly);
                return Ok(new ApiResponse<StockReportDto>
                {
                    Success = true,
                    Message = "Stock report retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<StockReportDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("sales-ledger")]
        public async Task<ActionResult<ApiResponse<SalesLedgerReportDto>>> GetComprehensiveSalesLedger(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? branchId = null,
            [FromQuery] int? routeId = null,
            [FromQuery] int? staffId = null,
            [FromQuery] string? entryType = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : (int?)null;
                var role = User.FindFirst(ClaimTypes.Role)?.Value;
                var result = await _reportService.GetComprehensiveSalesLedgerAsync(tenantId, fromDate, toDate, branchId, routeId, staffId, userId, role, entryType);
                return Ok(new ApiResponse<SalesLedgerReportDto>
                {
                    Success = true,
                    Message = "Comprehensive sales ledger retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                // Keep database values and stack details out of production responses/logs.
                _logger.LogError("Sales ledger failed for tenant {TenantId} ({ErrorType})", CurrentTenantId, ex.GetType().Name);
                const string safeMessage = "Sales ledger could not be loaded. Please try again.";
                return StatusCode(500, new ApiResponse<SalesLedgerReportDto>
                {
                    Success = false,
                    Message = safeMessage,
                    Data = new SalesLedgerReportDto { Entries = new List<SalesLedgerEntryDto>(), Summary = new SalesLedgerSummary() },
                    Errors = new List<string> { safeMessage }
                });
            }
        }

        [HttpGet("sales-ledger/export/pdf")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult> ExportSalesLedgerPdf(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] string? type = null,
            [FromQuery] string? entryType = null,
            [FromQuery] string? status = null,
            [FromQuery] string? name = null,
            [FromQuery] string? invoiceNo = null,
            [FromQuery] int? branchId = null,
            [FromQuery] int? routeId = null,
            [FromQuery] int? staffId = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] string? overdue = null,
            [FromQuery] decimal? realPendingMin = null,
            [FromQuery] decimal? realPendingMax = null,
            [FromQuery] decimal? realGotPaymentMin = null,
            [FromQuery] decimal? realGotPaymentMax = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();

                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                var typeFilter = !string.IsNullOrWhiteSpace(entryType) ? entryType : type;
                var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : (int?)null;
                var role = User.FindFirst(ClaimTypes.Role)?.Value;

                var ledgerReport = await _reportService.GetComprehensiveSalesLedgerAsync(
                    tenantId, from, to, branchId, routeId, staffId, userId, role, typeFilter);

                var entries = ApplySalesLedgerClientParityFilters(
                    ledgerReport.Entries ?? new List<SalesLedgerEntryDto>(),
                    status, name, invoiceNo, overdue,
                    realPendingMin, realPendingMax, realGotPaymentMin, realGotPaymentMax);

                var order = string.Equals(sortOrder, "oldest", StringComparison.OrdinalIgnoreCase) ? "oldest" : "newest";
                entries = SortSalesLedgerForPdf(entries, order, typeFilter);

                var totalSales = entries.Where(e => e.Type.Equals("Sale", StringComparison.OrdinalIgnoreCase)).Sum(e => e.GrandTotal);
                var totalPayments = entries.Where(e => e.Type.Equals("Payment", StringComparison.OrdinalIgnoreCase)).Sum(e => e.RealGotPayment);
                var totalReturns = entries.Where(e => e.Type.Equals("Return", StringComparison.OrdinalIgnoreCase)).Sum(e => e.GrandTotal);
                var totalRealPending = entries.Where(e => e.Type.Equals("Sale", StringComparison.OrdinalIgnoreCase)).Sum(e => e.RealPending);
                var totalRealGotPayment = entries.Sum(e => e.RealGotPayment);
                var totalSalesVat = entries.Where(e => e.Type.Equals("Sale", StringComparison.OrdinalIgnoreCase)).Sum(e => e.VatTotal);
                var totalReturnsVat = entries.Where(e => e.Type.Equals("Return", StringComparison.OrdinalIgnoreCase)).Sum(e => e.VatTotal);

                ledgerReport = new SalesLedgerReportDto
                {
                    Entries = entries,
                    Summary = new SalesLedgerSummary
                    {
                        TotalDebit = totalRealPending,
                        TotalCredit = totalRealGotPayment,
                        OutstandingBalance = 0,
                        TotalSales = totalSales,
                        TotalPayments = totalPayments,
                        TotalReturns = totalReturns,
                        NetSales = totalSales - totalReturns,
                        TotalSalesVat = totalSalesVat,
                        TotalReturnsVat = totalReturnsVat,
                        TotalVat = totalSalesVat - totalReturnsVat
                    }
                };

                var noteParts = new List<string>();
                if (!string.IsNullOrWhiteSpace(typeFilter)) noteParts.Add($"Type: {typeFilter}");
                if (!string.IsNullOrWhiteSpace(status)) noteParts.Add($"Status: {status}");
                if (string.Equals(overdue, "1", StringComparison.OrdinalIgnoreCase) || string.Equals(overdue, "true", StringComparison.OrdinalIgnoreCase))
                    noteParts.Add("Overdue");
                noteParts.Add($"Sort: {(order == "oldest" ? "Oldest" : "Newest")}");
                var filterNote = string.Join(" | ", noteParts);

                var pdfService = HttpContext.RequestServices.GetRequiredService<IPdfService>();
                var pdfBytes = await pdfService.GenerateSalesLedgerPdfAsync(ledgerReport, from, to, tenantId, filterNote);

                var fileName = !string.IsNullOrWhiteSpace(typeFilter)
                    ? $"sales_ledger_{typeFilter.ToLowerInvariant()}_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.pdf"
                    : $"sales_ledger_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.pdf";

                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Error exporting sales ledger PDF: {Message}", ex.Message);
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "An error occurred while exporting the sales ledger",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        /// <summary>Normalize status labels to match Sales Ledger UI filters.</summary>
        private static string NormalizeSalesLedgerStatus(string? status, string? entryType)
        {
            if (string.IsNullOrWhiteSpace(status) || status == "-") return "Unpaid";
            var u = status.Trim().ToUpperInvariant();
            if (u is "PAID" or "CLEARED") return "Paid";
            if (u == "PARTIAL") return "Partial";
            if (string.Equals(entryType, "Payment", StringComparison.OrdinalIgnoreCase) && u == "PENDING") return "Pending";
            if (u is "UNPAID" or "PENDING" or "DUE") return "Unpaid";
            return status.Trim();
        }

        private static List<SalesLedgerEntryDto> ApplySalesLedgerClientParityFilters(
            List<SalesLedgerEntryDto> entries,
            string? status,
            string? name,
            string? invoiceNo,
            string? overdue,
            decimal? realPendingMin,
            decimal? realPendingMax,
            decimal? realGotPaymentMin,
            decimal? realGotPaymentMax)
        {
            IEnumerable<SalesLedgerEntryDto> q = entries;

            if (!string.IsNullOrWhiteSpace(name))
            {
                var n = name.Trim();
                q = q.Where(e => (e.CustomerName ?? "").Contains(n, StringComparison.OrdinalIgnoreCase));
            }
            if (!string.IsNullOrWhiteSpace(invoiceNo))
            {
                var inv = invoiceNo.Trim();
                q = q.Where(e => (e.InvoiceNo ?? "").Contains(inv, StringComparison.OrdinalIgnoreCase));
            }
            if (!string.IsNullOrWhiteSpace(status))
            {
                var want = NormalizeSalesLedgerStatus(status, null);
                q = q.Where(e => NormalizeSalesLedgerStatus(e.Status, e.Type) == want);
            }
            if (realPendingMin.HasValue)
                q = q.Where(e => e.RealPending >= realPendingMin.Value);
            if (realPendingMax.HasValue)
                q = q.Where(e => e.RealPending <= realPendingMax.Value);
            if (realGotPaymentMin.HasValue)
                q = q.Where(e => e.RealGotPayment >= realGotPaymentMin.Value);
            if (realGotPaymentMax.HasValue)
                q = q.Where(e => e.RealGotPayment <= realGotPaymentMax.Value);

            var overdueOn = string.Equals(overdue, "1", StringComparison.OrdinalIgnoreCase)
                || string.Equals(overdue, "true", StringComparison.OrdinalIgnoreCase);
            if (overdueOn)
            {
                var today = DateTime.UtcNow.Date;
                q = q.Where(e =>
                {
                    if (!e.Type.Equals("Sale", StringComparison.OrdinalIgnoreCase)) return false;
                    if (e.RealPending <= 0.05m) return false;
                    var days = (today - e.Date.Date).Days;
                    return days >= 1;
                });
            }

            return q.ToList();
        }

        private static int PrimarySortId(SalesLedgerEntryDto e)
        {
            if (e.Type.Equals("Sale", StringComparison.OrdinalIgnoreCase)) return e.SaleId ?? 0;
            if (e.Type.Equals("Payment", StringComparison.OrdinalIgnoreCase)) return e.PaymentId ?? 0;
            if (e.Type.Equals("Return", StringComparison.OrdinalIgnoreCase)) return e.ReturnId ?? 0;
            return Math.Max(e.SaleId ?? 0, Math.Max(e.PaymentId ?? 0, e.ReturnId ?? 0));
        }

        private static int TypeRank(string? type)
        {
            if (string.Equals(type, "Sale", StringComparison.OrdinalIgnoreCase)) return 0;
            if (string.Equals(type, "Return", StringComparison.OrdinalIgnoreCase)) return 1;
            return 2;
        }

        /// <summary>
        /// Match Sales Ledger UI: Type=Sale → flat global timeline; otherwise group by customer (latest activity first).
        /// </summary>
        private static List<SalesLedgerEntryDto> SortSalesLedgerForPdf(
            List<SalesLedgerEntryDto> entries,
            string order,
            string? typeFilter)
        {
            if (entries.Count == 0) return entries;
            var newest = !string.Equals(order, "oldest", StringComparison.OrdinalIgnoreCase);
            var mult = newest ? -1 : 1;

            if (string.Equals(typeFilter, "Sale", StringComparison.OrdinalIgnoreCase))
            {
                return entries
                    .OrderBy(e => mult * e.Date.Ticks)
                    .ThenBy(e => mult * (e.SaleId ?? 0))
                    .ThenBy(e => mult * string.Compare(e.InvoiceNo ?? "", "", StringComparison.OrdinalIgnoreCase))
                    .ThenBy(e => mult * string.Compare(e.CustomerName ?? "", "", StringComparison.OrdinalIgnoreCase))
                    .ToList();
            }

            // Group by customer; order blocks by max/min date; lines newest/oldest within block
            var byCustomer = entries
                .GroupBy(e => string.IsNullOrWhiteSpace(e.CustomerName) ? "Cash Customer" : e.CustomerName!)
                .ToList();

            int CompareLines(SalesLedgerEntryDto a, SalesLedgerEntryDto b)
            {
                var dateCmp = a.Date.CompareTo(b.Date);
                if (dateCmp != 0) return mult * dateCmp;
                var tr = TypeRank(a.Type).CompareTo(TypeRank(b.Type));
                if (tr != 0) return mult * tr;
                var inv = string.Compare(a.InvoiceNo ?? "", b.InvoiceNo ?? "", StringComparison.OrdinalIgnoreCase);
                if (inv != 0) return mult * inv;
                return mult * PrimarySortId(a).CompareTo(PrimarySortId(b));
            }

            IOrderedEnumerable<IGrouping<string, SalesLedgerEntryDto>> orderedGroups;
            if (newest)
            {
                orderedGroups = byCustomer
                    .OrderByDescending(g => g.Max(e => e.Date))
                    .ThenByDescending(g => g.Max(PrimarySortId))
                    .ThenBy(g => g.Key, StringComparer.OrdinalIgnoreCase);
            }
            else
            {
                orderedGroups = byCustomer
                    .OrderBy(g => g.Min(e => e.Date))
                    .ThenBy(g => g.Min(PrimarySortId))
                    .ThenBy(g => g.Key, StringComparer.OrdinalIgnoreCase);
            }

            var flat = new List<SalesLedgerEntryDto>(entries.Count);
            foreach (var g in orderedGroups)
            {
                flat.AddRange(g.OrderBy(e => e, Comparer<SalesLedgerEntryDto>.Create(CompareLines)));
            }
            return flat;
        }

        [HttpGet("pending-bills/export/pdf")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult> ExportPendingBillsPdf(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] int? customerId = null,
            [FromQuery] string? status = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = (fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30)).ToUtcKind();
                var to = (toDate ?? _timeZoneService.GetCurrentDate()).ToUtcKind();
                
                // AUDIT-6 FIX: Add pagination support (use default page/pageSize for PDF export)
                var pendingBillsResult = await _reportService.GetPendingBillsAsync(tenantId, from, to, customerId, null, status, 1, 1000);
                var pendingBills = pendingBillsResult?.Items ?? new List<PendingBillDto>();
                
                if (pendingBills == null || !pendingBills.Any())
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "No pending bills found for the specified period"
                    });
                }
                
                var pdfService = HttpContext.RequestServices.GetRequiredService<IPdfService>();
                var pdfBytes = await pdfService.GeneratePendingBillsPdfAsync(pendingBills, from, to, tenantId);
                
                var fileName = $"pending_bills_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.pdf";
                
                return File(pdfBytes, "application/pdf", fileName);
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"Error exporting pending bills PDF: {ex.Message}");
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "An error occurred while exporting the pending bills report",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("sales/export/html")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult> ExportSalesReportHtml(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var from = fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30);
                var to = toDate ?? _timeZoneService.GetCurrentDate();
                
                var salesData = await _reportService.GetSalesReportAsync(tenantId, from, to, null, null, 1, 10000);
                var settings = await GetCompanySettingsAsync(tenantId);
                
                var html = await GenerateSalesReportHtmlAsync(salesData, settings, from, to);
                var bytes = System.Text.Encoding.UTF8.GetBytes(html);
                
                return File(bytes, "text/html", $"sales_report_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.html");
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("cash/export/html")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult> ExportCashReportHtml(
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var from = fromDate ?? _timeZoneService.GetCurrentDate().AddDays(-30);
                var to = toDate ?? _timeZoneService.GetCurrentDate();
                
                var payments = await _context.Payments
                    .Include(p => p.Customer)
                    .Where(p => p.TenantId == CurrentTenantId && p.PaymentDate >= from && p.PaymentDate <= to) // MULTI-TENANT
                    .OrderBy(p => p.PaymentDate)
                    .ToListAsync();
                
                var expenses = await _context.Expenses
                    .Where(e => e.TenantId == CurrentTenantId && e.Date >= from && e.Date <= to) // MULTI-TENANT
                    .OrderBy(e => e.Date)
                    .ToListAsync();
                
                var settings = await GetCompanySettingsAsync(CurrentTenantId);
                var html = await GenerateCashReportHtmlAsync(payments, expenses, settings, from, to);
                var bytes = System.Text.Encoding.UTF8.GetBytes(html);
                
                return File(bytes, "text/html", $"cash_report_{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.html");
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        private async Task<InvoiceTemplateService.CompanySettings> GetCompanySettingsAsync(int tenantId)
        {
            Dictionary<string, string> settings;
            try
            {
                settings = await _context.Settings
                    .Where(s => s.TenantId == tenantId)  // CRITICAL: Filter by owner
                    .ToDictionaryAsync(s => s.Key, s => s.Value ?? "");
            }
            catch (Exception ex)
            {
                var pgEx = ex as Npgsql.PostgresException ?? ex.InnerException as Npgsql.PostgresException;
                if (pgEx != null && pgEx.SqlState == "42703" && pgEx.MessageText.Contains("Value"))
                {
                    // Settings.Value column doesn't exist - use SettingsService which handles this
                    var settingsService = HttpContext.RequestServices.GetRequiredService<HexaBill.Api.Modules.SuperAdmin.ISettingsService>();
                    settings = await settingsService.GetOwnerSettingsAsync(tenantId);
                }
                else
                {
                    // Return empty settings if error
                    settings = new Dictionary<string, string>();
                }
            }
            return new InvoiceTemplateService.CompanySettings
            {
                CompanyNameEn = settings.GetValueOrDefault("COMPANY_NAME_EN", ""),
                CompanyNameAr = settings.GetValueOrDefault("COMPANY_NAME_AR", ""),
                CompanyAddress = settings.GetValueOrDefault("COMPANY_ADDRESS", ""),
                CompanyPhone = settings.GetValueOrDefault("COMPANY_PHONE", ""),
                CompanyTrn = settings.GetValueOrDefault("COMPANY_TRN", ""),
                Currency = settings.GetValueOrDefault("CURRENCY", "AED")
            };
        }

        private async Task<string> GenerateSalesReportHtmlAsync(PagedResponse<SaleDto> salesData, InvoiceTemplateService.CompanySettings settings, DateTime from, DateTime to)
        {
            var templatePath = Path.Combine(Directory.GetCurrentDirectory(), "Templates", "sales-report-template.html");
            var template = await System.IO.File.ReadAllTextAsync(templatePath);
            
            var salesRows = new System.Text.StringBuilder();
            foreach (var sale in salesData.Items)
            {
                var itemsCount = sale.Items?.Count ?? 0;
                salesRows.AppendLine($@"
                <tr>
                    <td>{sale.InvoiceDate:dd-MM-yyyy}</td>
                    <td>{sale.InvoiceNo}</td>
                    <td>{System.Net.WebUtility.HtmlEncode(sale.CustomerName ?? "Cash")}</td>
                    <td class=""text-center"">{itemsCount}</td>
                    <td class=""text-right"">{sale.Subtotal:N2}</td>
                    <td class=""text-right"">{sale.VatTotal:N2}</td>
                    <td class=""text-right"">{sale.Discount:N2}</td>
                    <td class=""text-right"">{sale.GrandTotal:N2}</td>
                    <td class=""text-center"">{sale.PaymentStatus}</td>
                </tr>");
            }
            
            var totalSubtotal = salesData.Items.Sum(s => s.Subtotal);
            var totalVat = salesData.Items.Sum(s => s.VatTotal);
            var totalDiscount = salesData.Items.Sum(s => s.Discount);
            var totalGrandTotal = salesData.Items.Sum(s => s.GrandTotal);
            
            return template
                .Replace("{{company_name_en}}", settings.CompanyNameEn)
                .Replace("{{company_name_ar}}", settings.CompanyNameAr)
                .Replace("{{company_address}}", settings.CompanyAddress)
                .Replace("{{company_phone}}", settings.CompanyPhone)
                .Replace("{{company_trn}}", settings.CompanyTrn)
                .Replace("{{from_date}}", from.ToString("dd-MM-yyyy"))
                .Replace("{{to_date}}", to.ToString("dd-MM-yyyy"))
                .Replace("{{generated_date}}", DateTime.UtcNow.ToString("dd-MM-yyyy HH:mm"))
                .Replace("{{sales_rows}}", salesRows.ToString())
                .Replace("{{total_subtotal}}", totalSubtotal.ToString("N2"))
                .Replace("{{total_vat}}", totalVat.ToString("N2"))
                .Replace("{{total_discount}}", totalDiscount.ToString("N2"))
                .Replace("{{total_grand_total}}", totalGrandTotal.ToString("N2"))
                .Replace("{{currency}}", settings.Currency);
        }

        private async Task<string> GenerateCashReportHtmlAsync(List<Payment> payments, List<Expense> expenses, InvoiceTemplateService.CompanySettings settings, DateTime from, DateTime to)
        {
            var templatePath = Path.Combine(Directory.GetCurrentDirectory(), "Templates", "cash-report-template.html");
            var template = await System.IO.File.ReadAllTextAsync(templatePath);
            
            var cashRows = new System.Text.StringBuilder();
            decimal runningBalance = 0;
            
            // Add payments (cash in)
            foreach (var payment in payments.Where(p => p.Mode == PaymentMode.CASH))
            {
                runningBalance += payment.Amount;
                cashRows.AppendLine($@"
                <tr>
                    <td>{payment.PaymentDate:dd-MM-yyyy}</td>
                    <td>Payment</td>
                    <td>{payment.Reference ?? payment.Sale?.InvoiceNo ?? "-"}</td>
                    <td>{System.Net.WebUtility.HtmlEncode(payment.Customer?.Name ?? "Cash Customer")}</td>
                    <td class=""text-center"">CASH</td>
                    <td class=""text-right"">{payment.Amount:N2}</td>
                    <td class=""text-right"">0.00</td>
                    <td class=""text-right"">{runningBalance:N2}</td>
                </tr>");
            }
            
            // Add expenses (cash out)
            foreach (var expense in expenses)
            {
                runningBalance -= expense.Amount;
                cashRows.AppendLine($@"
                <tr>
                    <td>{expense.Date:dd-MM-yyyy}</td>
                    <td>Expense</td>
                    <td>{expense.Note ?? "-"}</td>
                    <td>{System.Net.WebUtility.HtmlEncode(expense.Category?.Name ?? "General")}</td>
                    <td class=""text-center"">CASH</td>
                    <td class=""text-right"">0.00</td>
                    <td class=""text-right"">{expense.Amount:N2}</td>
                    <td class=""text-right"">{runningBalance:N2}</td>
                </tr>");
            }
            
            var totalCashIn = payments.Where(p => p.Mode == PaymentMode.CASH).Sum(p => p.Amount);
            var totalCashOut = expenses.Sum(e => e.Amount);
            var netCashFlow = totalCashIn - totalCashOut;
            
            return template
                .Replace("{{company_name_en}}", settings.CompanyNameEn)
                .Replace("{{company_name_ar}}", settings.CompanyNameAr)
                .Replace("{{company_address}}", settings.CompanyAddress)
                .Replace("{{company_phone}}", settings.CompanyPhone)
                .Replace("{{company_trn}}", settings.CompanyTrn)
                .Replace("{{from_date}}", from.ToString("dd-MM-yyyy"))
                .Replace("{{to_date}}", to.ToString("dd-MM-yyyy"))
                .Replace("{{generated_date}}", DateTime.UtcNow.ToString("dd-MM-yyyy HH:mm"))
                .Replace("{{cash_rows}}", cashRows.ToString())
                .Replace("{{total_cash_in}}", totalCashIn.ToString("N2"))
                .Replace("{{total_cash_out}}", totalCashOut.ToString("N2"))
                .Replace("{{net_cash_flow}}", netCashFlow.ToString("N2"))
                .Replace("{{closing_balance}}", runningBalance.ToString("N2"))
                .Replace("{{currency}}", settings.Currency);
        }
    }
}

