/*
Purpose: Sales controller for POS billing
Author: AI Assistant
Date: 2024
*/
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HexaBill.Api.Models;
using HexaBill.Api.Data;
using HexaBill.Api.Modules.SuperAdmin;

namespace HexaBill.Api.Modules.Sales
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class SalesController : TenantScopedController
    {
        private readonly ISaleService _saleService;
        private readonly IRouteScopeService _routeScopeService;
        private readonly AppDbContext _context;
        private readonly IEmailService _emailService;
        private readonly ILogger<SalesController> _logger;

        public SalesController(ISaleService saleService, IRouteScopeService routeScopeService, AppDbContext context, IEmailService emailService, ILogger<SalesController> logger)
        {
            _saleService = saleService;
            _routeScopeService = routeScopeService;
            _context = context;
            _emailService = emailService;
            _logger = logger;
        }

        [HttpGet]
        public async Task<ActionResult<ApiResponse<PagedResponse<SaleDto>>>> GetSales(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string? search = null,
            [FromQuery] int? branchId = null,
            [FromQuery] int? routeId = null,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : (int?)null;
                var role = User.FindFirst(ClaimTypes.Role)?.Value;
                var result = await _saleService.GetSalesAsync(tenantId, page, pageSize, search, branchId, routeId, userId, role, fromDate, toDate);
                return Ok(new ApiResponse<PagedResponse<SaleDto>>
                {
                    Success = true,
                    Message = "Sales retrieved successfully",
                    Data = result
                });
            }
            catch (Microsoft.EntityFrameworkCore.DbUpdateException ex)
            {
                var errorMessage = ex.InnerException?.Message ?? ex.Message;
                _logger.LogWarning($"❌ Database Error in GetSales: {errorMessage}");
                
                return StatusCode(500, new ApiResponse<PagedResponse<SaleDto>>
                {
                    Success = false,
                    Message = "Database error occurred. Please check database schema.",
                    Errors = new List<string> { errorMessage }
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"❌ GetSales Error: {ex.Message}");
                _logger.LogWarning($"❌ Stack Trace: {ex.StackTrace}");
                
                return StatusCode(500, new ApiResponse<PagedResponse<SaleDto>>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message, ex.InnerException?.Message ?? "" }
                });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<ApiResponse<SaleDto>>> GetSale(int id)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0)
                    return Forbid();
                var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;
                var role = User.FindFirst(ClaimTypes.Role)?.Value ?? "";
                HashSet<int>? allowedRouteIds = null;
                if (tenantId > 0 && string.Equals(role, "Staff", StringComparison.OrdinalIgnoreCase))
                {
                    var routeIds = await _routeScopeService.GetRestrictedRouteIdsAsync(userId, tenantId, role);
                    if (routeIds != null)
                        allowedRouteIds = new HashSet<int>(routeIds);
                }
                var result = await _saleService.GetSaleByIdAsync(id, tenantId, allowedRouteIds);
                if (result == null)
                {
                    return NotFound(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = "Sale not found"
                    });
                }

                return Ok(new ApiResponse<SaleDto>
                {
                    Success = true,
                    Message = "Sale retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPost]
        public async Task<ActionResult<ApiResponse<SaleDto>>> CreateSale([FromBody] CreateSaleRequest request)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var role = User.FindFirst(ClaimTypes.Role)?.Value ?? "";

                // RISK-4: Staff route validation — Staff must have at least one route; can only use assigned routes
                if (tenantId > 0 && string.Equals(role, "Staff", StringComparison.OrdinalIgnoreCase))
                {
                    var allowedRouteIds = await _routeScopeService.GetRestrictedRouteIdsAsync(userId, tenantId, role);
                    if (allowedRouteIds == null || allowedRouteIds.Length == 0)
                    {
                        return StatusCode(403, new ApiResponse<SaleDto>
                        {
                            Success = false,
                            Message = "You have no route assigned. Ask your admin to assign you to a route before creating invoices.",
                            Errors = new List<string> { "NO_ROUTE_ASSIGNED" }
                        });
                    }
                    if (request.RouteId.HasValue && !allowedRouteIds.Contains(request.RouteId.Value))
                    {
                        return StatusCode(403, new ApiResponse<SaleDto>
                        {
                            Success = false,
                            Message = "You are not assigned to this route. Invoice creation is restricted to your assigned routes."
                        });
                    }
                }

                var result = await _saleService.CreateSaleAsync(request, userId, tenantId);
                return StatusCode(201, new ApiResponse<SaleDto>
                {
                    Success = true,
                    Message = "Sale created successfully",
                    Data = result
                });
            }
            catch (UnauthorizedAccessException ex)
            {
                return StatusCode(403, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = ex.Message,
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (TaxInvoiceSettingsException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = ex.Message,
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (Microsoft.EntityFrameworkCore.DbUpdateException ex)
            {
                var errorMessage = ex.InnerException?.Message ?? ex.Message;
                _logger.LogError(ex, "CreateSale DbUpdateException: {Inner}. Check for date_trunc/text column or constraint.", errorMessage);
                return StatusCode(500, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = "Database error occurred while creating sale. Please check database schema.",
                    Errors = new List<string> { errorMessage }
                });
            }
            catch (Exception ex)
            {
                // Log full chain so Render logs show real cause (e.g. date_trunc, NpgsqlDataReader GetInfo)
                static string Flatten(Exception e)
                {
                    var s = e.Message;
                    if (e.InnerException != null) s += " | Inner: " + Flatten(e.InnerException);
                    return s;
                }
                _logger.LogError(ex, "CreateSale failed: {Message}. Chain: {Chain}", ex.Message, Flatten(ex));
                
                return StatusCode(500, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message, ex.InnerException?.Message ?? "" }
                });
            }
        }

        [HttpPost("override")]
        [Authorize(Roles = "Admin,Owner")] // CRITICAL: Allow Owner role
        public async Task<ActionResult<ApiResponse<SaleDto>>> CreateSaleWithOverride([FromBody] CreateSaleOverrideRequest request)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var result = await _saleService.CreateSaleWithOverrideAsync(request.SaleRequest, request.Reason, userId, tenantId);
                return StatusCode(201, new ApiResponse<SaleDto>
                {
                    Success = true,
                    Message = "Sale created successfully with admin override",
                    Data = result
                });
            }
            catch (TaxInvoiceSettingsException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = ex.Message,
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPost("combined-pdf")]
        public async Task<ActionResult> GetCombinedInvoicesPdf([FromBody] CombinedInvoiceRequest request)
        {
            try
            {
                if (request.InvoiceIds == null || !request.InvoiceIds.Any())
                {
                    return BadRequest(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "No invoice IDs provided"
                    });
                }

                var sales = new List<SaleDto>();
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                foreach (var id in request.InvoiceIds)
                {
                    var sale = await _saleService.GetSaleByIdAsync(id, tenantId);
                    if (sale != null)
                    {
                        sales.Add(sale);
                    }
                }

                if (!sales.Any())
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "No valid invoices found"
                    });
                }

                var pdfService = HttpContext.RequestServices.GetRequiredService<IPdfService>();
                var pdfBytes = await pdfService.GenerateCombinedInvoicePdfAsync(sales);
                
                if (pdfBytes == null || pdfBytes.Length == 0)
                {
                    return StatusCode(500, new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Failed to generate combined PDF. PDF bytes are empty."
                    });
                }
                
                var filename = $"Combined_Invoices_{DateTime.UtcNow:yyyyMMdd_HHmmss}.pdf";
                
                var isPrint = Request.Query.ContainsKey("print") || Request.Headers["Accept"].ToString().Contains("application/pdf");
                var disposition = isPrint ? "inline" : "attachment";
                
                Response.Headers.Append("Content-Disposition", $"{disposition}; filename=\"{filename}\"");
                Response.ContentType = "application/pdf";
                return File(pdfBytes, "application/pdf", filename);
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"❌ Combined PDF Generation Error: {ex.Message}");
                _logger.LogWarning($"❌ Stack Trace: {ex.StackTrace}");
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = $"Failed to generate combined PDF: {ex.Message}",
                    Errors = new List<string> { ex.Message, ex.InnerException?.Message ?? "" }
                });
            }
        }

        [HttpGet("{id}/pdf")]
        [Authorize(Roles = "Admin,Owner,Staff")]  // CRITICAL: Require auth - unauthenticated users must not download invoices
        public async Task<ActionResult> GetInvoicePdf(int id, [FromQuery] string? format = "A4", [FromQuery] string? layout = null)
        {
            try
            {
                // Normalize format: A4, A5, 80mm, 58mm (default A4)
                var formatNormalized = (format ?? "A4").Trim();
                if (string.IsNullOrEmpty(formatNormalized)) formatNormalized = "A4";
                if (!new[] { "A4", "A5", "80mm", "58mm" }.Contains(formatNormalized, StringComparer.OrdinalIgnoreCase))
                    formatNormalized = "A4";

                // layout=body → print on pre-printed letterhead (when Feature_LetterheadOnlyPrint ON)
                // layout=full → digital download/share with header+footer
                var layoutNormalized = string.IsNullOrWhiteSpace(layout) ? null : layout.Trim().ToLowerInvariant();
                if (layoutNormalized != null && layoutNormalized != "body" && layoutNormalized != "full" && layoutNormalized != "auto")
                    layoutNormalized = null;

                _logger.LogWarning($"\n📄 PDF Request: Getting invoice {id}, format={formatNormalized}, layout={layoutNormalized ?? "(default)"}");
                
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                // Validate sale exists first
                var sale = await _saleService.GetSaleByIdAsync(id, tenantId);
                if (sale == null)
                {
                    _logger.LogWarning($"❌ PDF Request: Invoice {id} not found");
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = $"Invoice with ID {id} not found"
                    });
                }

                _logger.LogWarning($"✅ PDF Request: Invoice {id} found, generating PDF ({formatNormalized}, layout={layoutNormalized ?? "default"})...");
                var pdfBytes = await _saleService.GenerateInvoicePdfAsync(id, tenantId, formatNormalized, layoutNormalized);
                
                if (pdfBytes == null || pdfBytes.Length == 0)
                {
                    _logger.LogWarning($"❌ PDF Request: PDF bytes are empty for invoice {id}");
                    return StatusCode(500, new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Failed to generate PDF. PDF bytes are empty."
                    });
                }
                
                _logger.LogWarning($"✅ PDF Request: Successfully generated {pdfBytes.Length} bytes for invoice {id}");
                
                var filename = sale != null ? $"INV-{sale.InvoiceNo}.pdf" : $"invoice_{id}.pdf";
                
                // Check if it's for printing (inline) or download (attachment)
                var isPrint = Request.Query.ContainsKey("print") || Request.Headers["Accept"].ToString().Contains("application/pdf");
                var disposition = isPrint ? "inline" : "attachment";
                
                Response.Headers.Append("Content-Disposition", $"{disposition}; filename=\"{filename}\"");
                Response.ContentType = "application/pdf";
                return File(pdfBytes, "application/pdf", filename);
            }
            catch (TaxInvoiceSettingsException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                _logger.LogWarning($"❌ PDF Generation Error (InvalidOperation): {ex.Message}");
                _logger.LogWarning($"❌ Stack Trace: {ex.StackTrace}");
                // Return 500 instead of 404 for PDF generation errors
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = $"Failed to generate PDF: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"❌ PDF Generation Error: {ex.GetType().Name}");
                _logger.LogWarning($"❌ Message: {ex.Message}");
                _logger.LogWarning($"❌ Stack Trace: {ex.StackTrace}");
                if (ex.InnerException != null)
                {
                    _logger.LogWarning($"❌ Inner Exception: {ex.InnerException.GetType().Name}");
                    _logger.LogWarning($"❌ Inner Message: {ex.InnerException.Message}");
                    _logger.LogWarning($"❌ Inner Stack: {ex.InnerException.StackTrace}");
                }
                // Return 500 with detailed error info for debugging
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = $"Failed to generate PDF: {ex.Message}",
                    Errors = new List<string> 
                    { 
                        $"Error: {ex.Message}",
                        $"Type: {ex.GetType().Name}",
                        ex.InnerException != null ? $"InnerError: {ex.InnerException.Message}" : "No inner exception"
                    }
                });
            }
        }

        [HttpGet("{id}/delivery-note-pdf")]
        [Authorize(Roles = "Admin,Owner,Staff")]
        public async Task<ActionResult> GetDeliveryNotePdf(int id, [FromQuery] string? format = "A4", [FromQuery] string? layout = null)
        {
            try
            {
                var formatNormalized = (format ?? "A4").Trim();
                if (string.IsNullOrEmpty(formatNormalized)) formatNormalized = "A4";
                if (!new[] { "A4", "A5" }.Contains(formatNormalized, StringComparer.OrdinalIgnoreCase))
                    formatNormalized = "A4";

                var layoutNormalized = string.IsNullOrWhiteSpace(layout) ? "full" : layout.Trim().ToLowerInvariant();
                if (layoutNormalized != "body" && layoutNormalized != "full" && layoutNormalized != "auto")
                    layoutNormalized = "full";

                var tenantId = CurrentTenantId;
                var sale = await _saleService.GetSaleByIdAsync(id, tenantId);
                if (sale == null)
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = $"Invoice with ID {id} not found"
                    });
                }

                var pdfBytes = await _saleService.GenerateDeliveryNotePdfAsync(id, tenantId, formatNormalized, layoutNormalized);
                if (pdfBytes == null || pdfBytes.Length == 0)
                {
                    return StatusCode(500, new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Failed to generate delivery note PDF."
                    });
                }

                var filename = $"DN-{sale.InvoiceNo}.pdf";
                var isPrint = Request.Query.ContainsKey("print") || Request.Headers["Accept"].ToString().Contains("application/pdf");
                var disposition = isPrint ? "inline" : "attachment";
                Response.Headers.Append("Content-Disposition", $"{disposition}; filename=\"{filename}\"");
                Response.ContentType = "application/pdf";
                return File(pdfBytes, "application/pdf", filename);
            }
            catch (TaxInvoiceSettingsException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                _logger.LogWarning("Delivery note PDF error: {Message}", ex.Message);
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = $"Failed to generate delivery note: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning("Delivery note PDF error: {Message}", ex.Message);
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = $"Failed to generate delivery note: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPut("{id}")]
        [Authorize(Roles = "Admin,Owner,Staff")] // CRITICAL: Allow Owner role to edit invoices
        public async Task<ActionResult<ApiResponse<SaleDto>>> UpdateSale(int id, [FromBody] UpdateSaleRequest request)
        {
            try
            {
                // Try multiple claim types to find user ID
                var userIdClaim = User.FindFirst("UserId") ?? 
                                  User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? 
                                  User.FindFirst("id");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId) || userId == 0)
                {
                    return Unauthorized(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = "Invalid user authentication"
                    });
                }
                
                // Convert UpdateSaleRequest to CreateSaleRequest
                var createRequest = new CreateSaleRequest
                {
                    CustomerId = request.CustomerId,
                    BranchId = request.BranchId,
                    RouteId = request.RouteId,
                    Items = request.Items ?? new List<SaleItemRequest>(),
                    Discount = request.Discount,
                    RoundOff = request.RoundOff,
                    Notes = request.Notes,
                    Payments = request.Payments,
                    InvoiceDate = request.InvoiceDate,
                    DueDate = request.DueDate,
                    IsZeroInvoice = request.IsZeroInvoice
                };
                
                byte[]? rowVersion = null;
                if (!string.IsNullOrEmpty(request.RowVersion))
                {
                    try
                    {
                        rowVersion = Convert.FromBase64String(request.RowVersion);
                    }
                    catch
                    {
                        // Invalid base64, ignore
                    }
                }
                
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var result = await _saleService.UpdateSaleAsync(id, createRequest, userId, tenantId, request.EditReason, rowVersion);
                return Ok(new ApiResponse<SaleDto>
                {
                    Success = true,
                    Message = "Sale updated successfully",
                    Data = result
                });
            }
            catch (TaxInvoiceSettingsException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                if (ex.Message.Contains("CONFLICT", StringComparison.OrdinalIgnoreCase))
                {
                    return Conflict(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = ex.Message
                    });
                }
                if (ex.Message.Equals("Sale not found", StringComparison.OrdinalIgnoreCase))
                {
                    return NotFound(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = ex.Message
                    });
                }
                return BadRequest(new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = ex.Message
                });
            }
            catch (Exception ex)
            {
                // Log the exception for debugging
                _logger.LogWarning($"❌ UpdateSale Controller Error: {ex.GetType().Name}");
                _logger.LogWarning($"❌ Message: {ex.Message}");
                _logger.LogWarning($"❌ Stack Trace: {ex.StackTrace}");
                if (ex.InnerException != null)
                {
                    _logger.LogWarning($"❌ Inner Exception: {ex.InnerException.GetType().Name}");
                    _logger.LogWarning($"❌ Inner Message: {ex.InnerException.Message}");
                }
                
                return StatusCode(500, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = ex.Message ?? "An error occurred while updating the invoice",
                    Errors = new List<string> { ex.Message ?? "An error occurred" }
                });
            }
        }

        [HttpGet("{id}/versions")]
        [Authorize(Roles = "Admin")]
        public async Task<ActionResult<ApiResponse<List<InvoiceVersion>>>> GetInvoiceVersions(int id)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var versions = await _saleService.GetInvoiceVersionsAsync(id, tenantId);
                return Ok(new ApiResponse<List<InvoiceVersion>>
                {
                    Success = true,
                    Message = "Invoice versions retrieved successfully",
                    Data = versions
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<InvoiceVersion>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPost("{id}/restore/{versionNumber}")]
        [Authorize(Roles = "Admin")]
        public async Task<ActionResult<ApiResponse<SaleDto>>> RestoreInvoiceVersion(int id, int versionNumber)
        {
            try
            {
                var userIdClaim = User.FindFirst("UserId") ?? 
                                  User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? 
                                  User.FindFirst("id");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId) || userId == 0)
                {
                    return Unauthorized(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = "Invalid user authentication"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var result = await _saleService.RestoreInvoiceVersionAsync(id, versionNumber, userId, tenantId);
                if (result == null)
                {
                    return NotFound(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = "Invoice or version not found"
                    });
                }

                return Ok(new ApiResponse<SaleDto>
                {
                    Success = true,
                    Message = $"Invoice restored to version {versionNumber} successfully",
                    Data = result
                });
            }
            catch (TaxInvoiceSettingsException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = ex.Message
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpDelete("{id}")]
        [Authorize(Roles = "Admin,Owner")] // CRITICAL FIX: Restrict Staff from deleting invoices to align with frontend UI
        public async Task<ActionResult<ApiResponse<bool>>> DeleteSale(int id)
        {
            try
            {
                // Try multiple claim types to find user ID
                var userIdClaim = User.FindFirst("UserId") ?? 
                                  User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? 
                                  User.FindFirst("id");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId) || userId == 0)
                {
                    return Unauthorized(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "Invalid user authentication"
                    });
                }
                
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT

                // SuperAdmin owner-only delete: Admin and Staff cannot delete invoices in a flagged workspace.
                if (!User.IsInRole("Owner") && !User.IsInRole("SystemAdmin"))
                {
                    var tenant = await _context.Tenants.AsNoTracking()
                        .Where(t => t.Id == tenantId)
                        .Select(t => new { t.Subdomain, t.FeaturesJson })
                        .FirstOrDefaultAsync();
                    if (tenant != null && TenantFeatureFlags.IsInvoiceDeleteOwnerOnly(tenant.Subdomain, tenant.FeaturesJson))
                    {
                        return StatusCode(StatusCodes.Status403Forbidden, new ApiResponse<bool>
                        {
                            Success = false,
                            Message = "Only the company Owner can delete invoices. Ask the Owner to delete this invoice."
                        });
                    }
                }

                var result = await _saleService.DeleteSaleAsync(id, userId, tenantId);
                if (!result)
                {
                    return NotFound(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "Sale not found"
                    });
                }

                return Ok(new ApiResponse<bool>
                {
                    Success = true,
                    Message = "Sale deleted successfully",
                    Data = true
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<bool>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPost("{id}/unlock")]
        [Authorize(Roles = "Admin")]
        public async Task<ActionResult<ApiResponse<bool>>> UnlockInvoice(int id, [FromBody] UnlockInvoiceRequest request)
        {
            try
            {
                // Try multiple claim types to find user ID
                var userIdClaim = User.FindFirst("UserId") ?? 
                                  User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? 
                                  User.FindFirst("id");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId) || userId == 0)
                {
                    return Unauthorized(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "Invalid user authentication"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var result = await _saleService.UnlockInvoiceAsync(id, userId, request.Reason, tenantId);
                if (result)
                {
                    return Ok(new ApiResponse<bool>
                    {
                        Success = true,
                        Message = "Invoice unlocked successfully",
                        Data = true
                    });
                }
                else
                {
                    return NotFound(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "Invoice not found"
                    });
                }
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<bool>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        /// <summary>P0-NUM-004: Owner/Admin correction of an issued invoice number. Tenant from JWT only; ?dryRun=true validates without writing.</summary>
        [HttpPut("{id}/invoice-number")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult<ApiResponse<InvoiceNumberChangeResult>>> ChangeInvoiceNumber(
            int id, [FromBody] ChangeInvoiceNumberRequest request, [FromServices] IInvoiceRenumberService renumber, [FromQuery] bool dryRun = false)
        {
            var tenantId = CurrentTenantId;
            var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;
            try
            {
                var (outcome, problem, result) = await renumber.ChangeAsync(id, tenantId, userId, request, dryRun);
                return outcome switch
                {
                    InvoiceNumberChangeOutcome.NotFound => NotFound(new ApiResponse<InvoiceNumberChangeResult> { Success = false, Message = problem ?? "Invoice not found." }),
                    InvoiceNumberChangeOutcome.Invalid => BadRequest(new ApiResponse<InvoiceNumberChangeResult> { Success = false, Message = problem ?? "Invalid invoice number.", Errors = new List<string> { problem ?? "" } }),
                    _ => Ok(new ApiResponse<InvoiceNumberChangeResult>
                    {
                        Success = true,
                        Message = dryRun ? "Dry run: nothing was changed." : (result!.Changed ? "Invoice number changed." : "Invoice already has this number."),
                        Data = result
                    })
                };
            }
            catch (DbUpdateException ex)
            {
                _logger.LogWarning(ex, "ChangeInvoiceNumber conflict for sale {SaleId}", id);
                return Conflict(new ApiResponse<InvoiceNumberChangeResult> { Success = false, Message = "That invoice number was just taken or the invoice changed. Refresh and try again." });
            }
        }

        [HttpGet("next-invoice-number")]
        public async Task<ActionResult<ApiResponse<string>>> GetNextInvoiceNumber()
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var invoiceNumber = await _saleService.GenerateInvoiceNumberAsync(tenantId);
                return Ok(new ApiResponse<string>
                {
                    Success = true,
                    Message = "Invoice number generated successfully",
                    Data = invoiceNumber
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<string>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPost("validate-invoice-number")]
        public async Task<ActionResult<ApiResponse<bool>>> ValidateInvoiceNumber([FromBody] ValidateInvoiceNumberRequest request)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var invoiceNumberService = HttpContext.RequestServices.GetRequiredService<IInvoiceNumberService>();
                var problem = await invoiceNumberService.GetManualInvoiceNumberProblemAsync(request.InvoiceNumber, tenantId, request.ExcludeSaleId);
                return Ok(new ApiResponse<bool>
                {
                    Success = true,
                    Message = problem ?? "Invoice number is valid",
                    Data = problem == null
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<bool>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPost("{id}/email")]
        public async Task<ActionResult<ApiResponse<object>>> SendInvoiceEmail(int id, [FromBody] EmailRequest request)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(request?.Email))
                    return BadRequest(new ApiResponse<object> { Success = false, Message = "Recipient email is required" });

                var tenantId = CurrentTenantId; // CRITICAL: Get from JWT
                var sale = await _saleService.GetSaleByIdAsync(id, tenantId);
                if (sale == null)
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Sale not found"
                    });
                }

                var pdfBytes = await _saleService.GenerateInvoicePdfAsync(id, tenantId, "A4", "full");
                var subject = $"Invoice {sale.InvoiceNo} - HexaBill";
                var body = $@"<html><body>
<p>Dear Customer,</p>
<p>Please find attached your invoice <strong>{sale.InvoiceNo}</strong> dated {sale.InvoiceDate:dd-MMM-yyyy}.</p>
<p>Total amount: AED {sale.GrandTotal:N2}</p>
<p>Best regards,<br/>HexaBill</p>
</body></html>";

                if (!_emailService.IsConfigured)
                {
                    return Ok(new ApiResponse<object>
                    {
                        Success = true,
                        Message = "Invoice PDF generated. Configure SMTP settings (Settings > Email) to send invoices by email."
                    });
                }

                await _emailService.SendAsync(request.Email, subject, body, pdfBytes, $"Invoice-{sale.InvoiceNo}.pdf");

                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Message = $"Invoice {sale.InvoiceNo} sent successfully to {request.Email}"
                });
            }
            catch (TaxInvoiceSettingsException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return NotFound(new ApiResponse<object>
                {
                    Success = false,
                    Message = ex.Message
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

        /// <summary>
        /// CRITICAL: Reconcile all payment statuses with actual payments
        /// This fixes any discrepancies between Sale.PaymentStatus and Payments table
        /// </summary>
        [HttpPost("reconcile-payment-status")]
        [Authorize(Roles = "Admin,Owner")] // Admin and Owner only
        public async Task<ActionResult<ApiResponse<ReconciliationResult>>> ReconcilePaymentStatus()
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<ReconciliationResult>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId;
                var result = await _saleService.ReconcileAllPaymentStatusAsync(tenantId, userId);
                
                var message = $"Reconciliation complete: {result.SalesFixed}/{result.TotalSales} invoices fixed";
                if (result.SalesWithDuplicatePayments.Count > 0)
                {
                    message += $", {result.SalesWithDuplicatePayments.Count} duplicate payments detected";
                }
                if (result.SalesWithOverpayment.Count > 0)
                {
                    message += $", {result.SalesWithOverpayment.Count} overpayments detected";
                }
                
                return Ok(new ApiResponse<ReconciliationResult>
                {
                    Success = true,
                    Message = message,
                    Data = result
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning($"\u274c ReconcilePaymentStatus Error: {ex.Message}");
                return StatusCode(500, new ApiResponse<ReconciliationResult>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        // Held Invoice Endpoints
        [HttpPost("held")]
        public async Task<ActionResult<ApiResponse<HeldInvoiceDto>>> HoldInvoice([FromBody] HoldInvoiceRequest request)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<HeldInvoiceDto>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId;
                var heldInvoice = new HeldInvoice
                {
                    TenantId = tenantId,
                    UserId = userId,
                    Name = request.Name ?? "Held Invoice",
                    InvoiceData = JsonSerializer.Serialize(request.InvoiceData),
                    RoundOff = request.RoundOff,
                    CreatedAt = DateTime.UtcNow
                };

                _context.HeldInvoices.Add(heldInvoice);
                await _context.SaveChangesAsync();

                return Ok(new ApiResponse<HeldInvoiceDto>
                {
                    Success = true,
                    Message = "Invoice held successfully",
                    Data = new HeldInvoiceDto
                    {
                        Id = heldInvoice.Id,
                        Name = heldInvoice.Name,
                        InvoiceData = request.InvoiceData,
                        RoundOff = heldInvoice.RoundOff,
                        CreatedAt = heldInvoice.CreatedAt
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<HeldInvoiceDto>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("held")]
        public async Task<ActionResult<ApiResponse<List<HeldInvoiceDto>>>> GetHeldInvoices()
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<List<HeldInvoiceDto>>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId;
                var heldInvoices = await _context.HeldInvoices
                    .Where(h => h.TenantId == tenantId && h.UserId == userId)
                    .OrderByDescending(h => h.CreatedAt)
                    .ToListAsync();

                var result = heldInvoices.Select(h => new HeldInvoiceDto
                {
                    Id = h.Id,
                    Name = h.Name,
                    InvoiceData = JsonSerializer.Deserialize<object>(h.InvoiceData) ?? new { },
                    RoundOff = h.RoundOff,
                    CreatedAt = h.CreatedAt
                }).ToList();

                return Ok(new ApiResponse<List<HeldInvoiceDto>>
                {
                    Success = true,
                    Message = "Held invoices retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<List<HeldInvoiceDto>>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpDelete("held/{id}")]
        public async Task<ActionResult<ApiResponse<object>>> DeleteHeldInvoice(int id)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId;
                var heldInvoice = await _context.HeldInvoices
                    .FirstOrDefaultAsync(h => h.Id == id && h.TenantId == tenantId && h.UserId == userId);

                if (heldInvoice == null)
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Held invoice not found"
                    });
                }

                _context.HeldInvoices.Remove(heldInvoice);
                await _context.SaveChangesAsync();

                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Message = "Held invoice deleted successfully"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpGet("last")]
        public async Task<ActionResult<ApiResponse<SaleDto>>> GetLastInvoice()
        {
            try
            {
                var tenantId = CurrentTenantId;
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                var userId = userIdClaim != null && int.TryParse(userIdClaim.Value, out var uid) ? uid : (int?)null;
                var role = User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value;

                HashSet<int>? allowedRouteIds = null;
                if (tenantId > 0 && userId.HasValue && string.Equals(role, "Staff", StringComparison.OrdinalIgnoreCase))
                {
                    var routeIds = await _routeScopeService.GetRestrictedRouteIdsAsync(userId.Value, tenantId, role ?? "");
                    if (routeIds != null)
                        allowedRouteIds = new HashSet<int>(routeIds);
                }

                var lastSale = await _context.Sales
                    .Where(s => s.TenantId == tenantId && !s.IsDeleted)
                    .Where(s => allowedRouteIds == null || !s.RouteId.HasValue || allowedRouteIds.Contains(s.RouteId.Value))
                    .OrderByDescending(s => s.CreatedAt)
                    .FirstOrDefaultAsync();

                if (lastSale == null)
                {
                    return NotFound(new ApiResponse<SaleDto>
                    {
                        Success = false,
                        Message = "No previous invoice found"
                    });
                }

                var result = await _saleService.GetSaleByIdAsync(lastSale.Id, tenantId, allowedRouteIds);
                return Ok(new ApiResponse<SaleDto>
                {
                    Success = true,
                    Message = "Last invoice retrieved successfully",
                    Data = result!
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<SaleDto>
                {
                    Success = false,
                    Message = $"An error occurred: {ex.Message}",
                    Errors = new List<string> { ex.Message }
                });
            }
        }
    }

    public class EmailRequest
    {
        public string Email { get; set; } = string.Empty;
    }

    public class CombinedInvoiceRequest
    {
        public List<int> InvoiceIds { get; set; } = new();
    }

    public class CreateSaleOverrideRequest
    {
        public CreateSaleRequest SaleRequest { get; set; } = new();
        public string Reason { get; set; } = string.Empty;
    }
}

