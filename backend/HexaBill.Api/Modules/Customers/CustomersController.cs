using Microsoft.Extensions.DependencyInjection;
/*
Purpose: Customers controller for customer management
Author: AI Assistant
Date: 2024
*/
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HexaBill.Api.Core.Tenancy;
using HexaBill.Api.Data;
using HexaBill.Api.Modules.Customers;
using HexaBill.Api.Modules.Sales;
using HexaBill.Api.Models;
using HexaBill.Api.Modules.SuperAdmin;

namespace HexaBill.Api.Modules.Customers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class CustomersController : TenantScopedController // MULTI-TENANT
    {
        private readonly ICustomerService _customerService;
        private readonly ITimeZoneService _timeZoneService;
        private readonly IRouteScopeService _routeScopeService;
        private readonly AppDbContext _context;
        private readonly ILogger<CustomersController> _logger;

        public CustomersController(ICustomerService customerService, ITimeZoneService timeZoneService, IRouteScopeService routeScopeService, AppDbContext context, ILogger<CustomersController> logger)
        {
            _customerService = customerService;
            _timeZoneService = timeZoneService;
            _routeScopeService = routeScopeService;
            _context = context;
            _logger = logger;
        }

        [HttpGet]
        public async Task<ActionResult<ApiResponse<PagedResponse<CustomerDto>>>> GetCustomers(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string? search = null,
            [FromQuery] int? branchId = null,
            [FromQuery] int? routeId = null,
            [FromQuery] string? sortBy = null,
            [FromQuery] string? filter = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0)
                    return Forbid();

                var (restrictToBranchIds, restrictToRouteIds) = await ResolveStaffRestrictionsAsync(tenantId, branchId, routeId);

                var result = await _customerService.GetCustomersAsync(tenantId, page, pageSize, search, branchId, routeId, restrictToBranchIds, restrictToRouteIds, sortBy, filter);
                return Ok(new ApiResponse<PagedResponse<CustomerDto>>
                {
                    Success = true,
                    Message = "Customers retrieved successfully",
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

        /// <summary>Counts for the customer list tabs over the same tenant/branch/route/staff/search scope as the list.</summary>
        [HttpGet("filter-counts")]
        public async Task<ActionResult<ApiResponse<CustomerFilterCounts>>> GetCustomerFilterCounts(
            [FromQuery] string? search = null,
            [FromQuery] int? branchId = null,
            [FromQuery] int? routeId = null)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0)
                    return Forbid();

                var (restrictToBranchIds, restrictToRouteIds) = await ResolveStaffRestrictionsAsync(tenantId, branchId, routeId);
                var counts = await _customerService.GetCustomerFilterCountsAsync(tenantId, search, branchId, routeId, restrictToBranchIds, restrictToRouteIds);
                return Ok(new ApiResponse<CustomerFilterCounts> { Success = true, Message = "Customer counts retrieved successfully", Data = counts });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<CustomerFilterCounts>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        // Staff with no branch/route filter: restrict to assigned branches and routes (same rule for the list and its counts).
        private async Task<(IReadOnlyList<int>? Branches, IReadOnlyList<int>? Routes)> ResolveStaffRestrictionsAsync(int tenantId, int? branchId, int? routeId)
        {
            IReadOnlyList<int>? restrictToBranchIds = null;
            IReadOnlyList<int>? restrictToRouteIds = null;
            if (tenantId > 0 && !branchId.HasValue && !routeId.HasValue && IsStaff)
            {
                var userIdClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                if (int.TryParse(userIdClaim, out var userId))
                {
                    var role = User.FindFirst(ClaimTypes.Role)?.Value ?? "";
                    var branchIds = await _context.BranchStaff
                        .Where(bs => bs.UserId == userId)
                        .Select(bs => bs.BranchId)
                        .ToListAsync();
                    var routeIds = await _routeScopeService.GetRestrictedRouteIdsAsync(userId, tenantId, role);
                    restrictToBranchIds = branchIds;
                    restrictToRouteIds = routeIds != null && routeIds.Length > 0 ? routeIds : null;
                }
            }
            return (restrictToBranchIds, restrictToRouteIds);
        }

        [HttpGet("search")]
        public async Task<ActionResult<ApiResponse<List<CustomerDto>>>> SearchCustomers(
            [FromQuery] string q,
            [FromQuery] int limit = 20)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(q))
                {
                    return BadRequest(new ApiResponse<List<CustomerDto>>
                    {
                        Success = false,
                        Message = "Search query is required"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var result = await _customerService.SearchCustomersAsync(q, tenantId, limit);
                return Ok(new ApiResponse<List<CustomerDto>>
                {
                    Success = true,
                    Message = "Customers retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<CustomerDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<ApiResponse<CustomerDto>>> GetCustomer(int id)
        {
            try
            {
                var (tenantId, denial) = await ResolveCustomerTenantAsync(id);
                if (denial != null)
                    return denial;

                var result = await _customerService.GetCustomerByIdAsync(id, tenantId);
                if (result == null)
                {
                    return NotFound(new ApiResponse<CustomerDto>
                    {
                        Success = false,
                        Message = "Customer not found"
                    });
                }

                return Ok(new ApiResponse<CustomerDto>
                {
                    Success = true,
                    Message = "Customer retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<CustomerDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        // Service-level business rules (duplicate name/phone, bad route, credit-to-cash with balance) are
        // client-correctable conflicts. Wrapped database failures and timeouts carry no such meaning and stay 500.
        private static bool IsCustomerRuleViolation(InvalidOperationException ex) =>
            ex.InnerException == null && !ex.Message.Contains("timed out", StringComparison.OrdinalIgnoreCase);

        [HttpPost]
        public async Task<ActionResult<ApiResponse<CustomerDto>>> CreateCustomer([FromBody] CreateCustomerRequest request)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var userIdClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                int? actingUserId = int.TryParse(userIdClaim, out var uid) ? uid : null;
                var result = await _customerService.CreateCustomerAsync(request, tenantId, actingUserId);
                return CreatedAtAction(nameof(GetCustomer), new { id = result.Id }, new ApiResponse<CustomerDto>
                {
                    Success = true,
                    Message = "Customer created successfully",
                    Data = result
                });
            }
            catch (InvalidOperationException ex) when (IsCustomerRuleViolation(ex))
            {
                return Conflict(new ApiResponse<CustomerDto>
                {
                    Success = false,
                    Message = ex.Message,
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (Microsoft.EntityFrameworkCore.DbUpdateException ex)
            {
                var errorMessage = ex.InnerException?.Message ?? ex.Message;
                _logger.LogError(ex, "Database error in CreateCustomer: {Message}", errorMessage);
                return StatusCode(500, new ApiResponse<CustomerDto>
                {
                    Success = false,
                    Message = "Database error occurred while creating customer. Please check database schema.",
                    Errors = new List<string> { errorMessage }
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "CreateCustomer error");
                return StatusCode(500, new ApiResponse<CustomerDto>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message, ex.InnerException?.Message ?? "" }
                });
            }
        }

        [HttpPut("{id}")]
        public async Task<ActionResult<ApiResponse<CustomerDto>>> UpdateCustomer(int id, [FromBody] CreateCustomerRequest request)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var userIdClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                int? actingUserId = int.TryParse(userIdClaim, out var uid) ? uid : null;
                var result = await _customerService.UpdateCustomerAsync(id, request, tenantId, actingUserId);
                if (result == null)
                {
                    return NotFound(new ApiResponse<CustomerDto>
                    {
                        Success = false,
                        Message = "Customer not found"
                    });
                }

                return Ok(new ApiResponse<CustomerDto>
                {
                    Success = true,
                    Message = "Customer updated successfully",
                    Data = result
                });
            }
            catch (InvalidOperationException ex) when (IsCustomerRuleViolation(ex))
            {
                return Conflict(new ApiResponse<CustomerDto>
                {
                    Success = false,
                    Message = ex.Message,
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<CustomerDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpDelete("{id}")]
        [Authorize(Roles = "Admin,Owner")] // CRITICAL: Allow Owner role
        public async Task<ActionResult<ApiResponse<object>>> DeleteCustomer(int id, [FromQuery] bool forceDelete = false)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) 
                    ?? User.FindFirst("UserId") 
                    ?? User.FindFirst("sub");
                
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                if (forceDelete)
                {
                    // Force delete customer with all associated data
                    var (success, message, summary) = await _customerService.ForceDeleteCustomerWithAllDataAsync(id, userId, tenantId);
                    if (!success)
                    {
                        return BadRequest(new ApiResponse<object>
                        {
                            Success = false,
                            Message = message
                        });
                    }

                    return Ok(new ApiResponse<object>
                    {
                        Success = true,
                        Message = message,
                        Data = summary
                    });
                }
                else
                {
                    // Regular delete (only if no transactions)
                    var (success, message) = await _customerService.DeleteCustomerAsync(id, tenantId);
                    if (!success)
                    {
                        return BadRequest(new ApiResponse<object>
                        {
                            Success = false,
                            Message = message
                        });
                    }

                    return Ok(new ApiResponse<object>
                    {
                        Success = true,
                        Message = message
                    });
                }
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

        [HttpGet("{id}/ledger")]
        public async Task<ActionResult<ApiResponse<List<CustomerLedgerEntry>>>> GetCustomerLedger(int id, [FromQuery] int? branchId = null, [FromQuery] int? routeId = null, [FromQuery] int? staffId = null, [FromQuery] DateTime? fromDate = null, [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var (tenantId, denial) = await ResolveCustomerTenantAsync(id);
                if (denial != null)
                    return denial;
                // CRITICAL: Normalize dates for PostgreSQL (match ReportsController pattern)
                var fromNorm = fromDate.HasValue ? fromDate.Value.ToUtcKind() : (DateTime?)null;
                var toNorm = toDate.HasValue ? ((toDate.Value.Date.AddDays(1)).ToUtcKind()) : (DateTime?)null;
                var ledgerEntries = await _customerService.GetCustomerLedgerAsync(id, tenantId, branchId, routeId, staffId, fromNorm, toNorm);
                return Ok(new ApiResponse<List<CustomerLedgerEntry>>
                {
                    Success = true,
                    Message = "Customer ledger retrieved successfully",
                    Data = ledgerEntries
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "GetCustomerLedger error for customer {CustomerId}", id);
                // Return 500 with error so we can debug; frontend shows toast
                return StatusCode(500, new ApiResponse<List<CustomerLedgerEntry>>
                {
                    Success = false,
                    Message = "Failed to load ledger. Check Render logs for details.",
                    Errors = new List<string> { ex.Message },
                    Data = new List<CustomerLedgerEntry>()
                });
            }
        }

        /// <summary>
        /// Lightweight totals for the customer ledger. The Reports tab only needs these numbers; it must not
        /// download the full Starplus history (customer 137 has 348 invoices + 375 payments).
        /// </summary>
        [HttpGet("{id}/ledger-summary")]
        public async Task<ActionResult<ApiResponse<CustomerLedgerSummary>>> GetCustomerLedgerSummary(int id, [FromQuery] DateTime? fromDate = null, [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var (tenantId, denial) = await ResolveCustomerTenantAsync(id);
                if (denial != null)
                    return denial;
                var fromNorm = fromDate.HasValue ? fromDate.Value.ToUtcKind() : (DateTime?)null;
                var toNorm = toDate.HasValue ? ((toDate.Value.Date.AddDays(1)).ToUtcKind()) : (DateTime?)null;
                var summary = await _customerService.GetCustomerLedgerSummaryAsync(id, tenantId, fromNorm, toNorm);
                return Ok(new ApiResponse<CustomerLedgerSummary>
                {
                    Success = true,
                    Message = "Customer ledger summary retrieved successfully",
                    Data = summary
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "GetCustomerLedgerSummary error for customer {CustomerId}", id);
                return StatusCode(500, new ApiResponse<CustomerLedgerSummary>
                {
                    Success = false,
                    Message = "Failed to load ledger summary.",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("cash-customer/ledger")]
        [Authorize]
        public async Task<ActionResult<ApiResponse<List<CustomerLedgerEntry>>>> GetCashCustomerLedger()
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var ledgerEntries = await _customerService.GetCashCustomerLedgerAsync(tenantId);
                return Ok(new ApiResponse<List<CustomerLedgerEntry>>
                {
                    Success = true,
                    Message = "Cash customer ledger retrieved successfully",
                    Data = ledgerEntries
                });
            }
            catch (Exception ex)
            {
                // PRODUCTION: Return empty list instead of 500 so Customer Ledger page keeps working
                _logger.LogWarning(ex, "GetCashCustomerLedger returning empty list after error");
                return Ok(new ApiResponse<List<CustomerLedgerEntry>>
                {
                    Success = true,
                    Data = new List<CustomerLedgerEntry>()
                });
            }
        }

        /// <summary>
        /// Special endpoint for cash customer - always returns success since cash customers have no balance to recalculate
        /// This prevents 400 errors when frontend calls recalculate for cash customer
        /// </summary>
        [HttpPost("cash/recalculate-balance")]
        [Authorize]
        public async Task<ActionResult<ApiResponse<object>>> RecalculateCashCustomerBalance()
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                
                // Recalculate cash customer invoice statuses to fix any stale data
                var fixedCount = await _customerService.RecalculateCashCustomerInvoiceStatusesAsync(tenantId);
                
                // Cash customers don't have a balance to recalculate
                // This endpoint exists to prevent 400 errors from frontend calls
                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Message = $"Cash customer balance is always 0 - recalculated {fixedCount} invoice statuses",
                    Data = new { balance = 0, customerId = "cash", customerType = "Cash", fixedInvoices = fixedCount }
                });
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

        [HttpPost("{id}/recalculate-balance")]
        [Authorize(Roles = "Admin,Owner,Staff")] // Allow Staff to recalculate when viewing customer ledger
        public async Task<ActionResult<ApiResponse<CustomerDto>>> RecalculateBalance(int id)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0 || !await TenantEntityAccess.CustomerBelongsToTenantAsync(_context, id, tenantId))
                {
                    return NotFound(new ApiResponse<CustomerDto>
                    {
                        Success = false,
                        Message = "Customer not found"
                    });
                }

                await _customerService.RecalculateCustomerBalanceAsync(id, tenantId);
                
                // CRITICAL: Also recalculate invoice payment statuses to fix stale PaidAmount
                var fixedCount = await _customerService.RecalculateCustomerInvoiceStatusesAsync(id, tenantId);
                
                var customerResult = await _customerService.GetCustomerByIdAsync(id, tenantId);
                
                if (customerResult == null)
                {
                    return NotFound(new ApiResponse<CustomerDto>
                    {
                        Success = false,
                        Message = "Customer not found"
                    });
                }

                return Ok(new ApiResponse<CustomerDto>
                {
                    Success = true,
                    Message = $"Customer balance recalculated successfully. Fixed {fixedCount} invoice(s) payment status.",
                    Data = customerResult
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<CustomerDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        /// <summary>Every customer with open bills (live + historical), largest balance first. Tenant-scoped.</summary>
        [HttpGet("pending-summary")]
        public async Task<ActionResult<ApiResponse<List<PendingCustomerDto>>>> GetPendingSummary()
        {
            try
            {
                var rows = await PendingBillsSummary.BuildAsync(_context, CurrentTenantId, DateTime.UtcNow);
                return Ok(new ApiResponse<List<PendingCustomerDto>> { Success = true, Message = "Pending bills retrieved", Data = rows });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "GetPendingSummary failed");
                return StatusCode(500, new ApiResponse<List<PendingCustomerDto>> { Success = false, Message = "Pending bills could not be loaded. Please retry." });
            }
        }

        [HttpGet("{id}/outstanding-invoices")]
        public async Task<ActionResult<ApiResponse<List<Models.OutstandingInvoiceDto>>>> GetOutstandingInvoices(int id)
        {
            try
            {
                var (tenantId, denial) = await ResolveCustomerTenantAsync(id);
                if (denial != null)
                    return denial;
                var outstandingInvoices = await _customerService.GetOutstandingInvoicesAsync(id, tenantId);
                return Ok(new ApiResponse<List<Models.OutstandingInvoiceDto>>
                {
                    Success = true,
                    Message = "Outstanding invoices retrieved successfully",
                    Data = outstandingInvoices
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<OutstandingInvoiceDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("{id}/statement")]
        public async Task<ActionResult> GetCustomerStatement(int id, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
        {
            try
            {
                if (id <= 0)
                {
                    return BadRequest(new ApiResponse<object> { Success = false, Message = "Invalid customer ID." });
                }
                var from = fromDate ?? DateTime.UtcNow.AddDays(-30);
                var to = toDate ?? DateTime.UtcNow;
                if (from > to)
                {
                    return BadRequest(new ApiResponse<object> { Success = false, Message = "From date must be before or equal to To date." });
                }
                var (tenantId, denial) = await ResolveCustomerTenantAsync(id);
                if (denial != null)
                    return denial;
                var letterhead = await HttpContext.RequestServices.GetRequiredService<IPdfService>().CreateTenantLetterheadAsync(tenantId);
                var pdfBytes = await _customerService.GenerateCustomerStatementAsync(id, from, to, tenantId, letterhead);
                if (pdfBytes == null || pdfBytes.Length == 0)
                {
                    return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Statement PDF generation returned empty data." });
                }
                return File(pdfBytes, "application/pdf", $"customer_statement_{id}_{DateTime.UtcNow:yyyyMMdd}.pdf");
            }
            catch (InvalidOperationException ex)
            {
                return NotFound(new ApiResponse<object>
                {
                    Success = false,
                    Message = ex.Message ?? "Customer not found or unable to generate statement."
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "GetCustomerStatement error for customer {CustomerId}", id);
                var userMessage = ex.Message ?? "Failed to generate statement PDF.";
                if (ex.InnerException != null)
                    userMessage += " " + ex.InnerException.Message;
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = userMessage,
                    Errors = new List<string> { ex.Message ?? "" }
                });
            }
        }

        [HttpGet("{id}/item-prices")]
        public async Task<ActionResult<ApiResponse<List<CustomerItemPriceDto>>>> GetCustomerItemPrices(
            int id,
            [FromQuery] string? productIds = null)
        {
            try
            {
                var (tenantId, denial) = await ResolveCustomerTenantAsync(id);
                if (denial != null)
                    return denial;

                List<int>? ids = null;
                if (!string.IsNullOrWhiteSpace(productIds))
                {
                    ids = productIds.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .Select(s => int.TryParse(s, out var n) ? n : 0)
                        .Where(n => n > 0)
                        .Distinct()
                        .ToList();
                }

                var priceService = HttpContext.RequestServices.GetRequiredService<ICustomerItemPriceService>();
                var data = await priceService.GetPricesAsync(tenantId, id, ids);
                return Ok(new ApiResponse<List<CustomerItemPriceDto>>
                {
                    Success = true,
                    Data = data
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "GetCustomerItemPrices failed for customer {CustomerId}", id);
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "Failed to load customer item prices",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("{id}/pending-bills-pdf")]
        public async Task<ActionResult> GetCustomerPendingBillsPdf(int id, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
        {
            try
            {
                var (tenantId, denial) = await ResolveCustomerTenantAsync(id);
                if (denial != null)
                    return denial;
                var customer = await _customerService.GetCustomerByIdAsync(id, tenantId);
                if (customer == null)
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Customer not found"
                    });
                }

                // Get ALL outstanding invoices first
                var allOutstandingInvoices = await _customerService.GetOutstandingInvoicesAsync(id, tenantId);
                
                // Apply date filter if provided
                var from = fromDate ?? _timeZoneService.GetCurrentDate().AddMonths(-12); // Default: last 12 months
                var to = toDate ?? _timeZoneService.GetCurrentDate();
                
                var filteredInvoices = allOutstandingInvoices
                    .Where(inv => inv.InvoiceDate >= from && inv.InvoiceDate <= to.AddDays(1)) // Include end date
                    .ToList();
                
                if (filteredInvoices == null || !filteredInvoices.Any())
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = $"No pending bills found for this customer in the date range {from:dd-MM-yyyy} to {to:dd-MM-yyyy}"
                    });
                }
                
                var pdfService = HttpContext.RequestServices.GetRequiredService<IPdfService>();
                var pdfBytes = await pdfService.GenerateCustomerPendingBillsPdfAsync(filteredInvoices, customer, DateTime.UtcNow, from, to, tenantId);
                
                return File(pdfBytes, "application/pdf", $"pending_bills_{customer.Name}_{from:yyyy-MM-dd}_to_{to:yyyy-MM-dd}.pdf");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error generating customer pending bills PDF");
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = "An error occurred while generating the pending bills statement",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        private async Task<(int TenantId, ActionResult? Denial)> ResolveCustomerTenantAsync(int customerId)
        {
            var tenantId = CurrentTenantId;
            if (tenantId <= 0)
                return (0, Forbid());
            if (!await TenantEntityAccess.CustomerBelongsToTenantAsync(_context, customerId, tenantId))
                return (0, NotFound(new ApiResponse<object> { Success = false, Message = "Customer not found" }));
            return (tenantId, null);
        }
    }
}

