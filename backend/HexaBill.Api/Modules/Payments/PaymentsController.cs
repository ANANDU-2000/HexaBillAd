/*
Purpose: Payments controller for payment tracking
Author: AI Assistant
Date: 2024
Updated: 2025 - Complete rewrite per spec for proper payment/invoice/balance tracking
*/
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HexaBill.Api.Modules.Payments;
using HexaBill.Api.Models;
using HexaBill.Api.Modules.Customers;
using HexaBill.Api.Modules.Sales;
using HexaBill.Api.Data;
using HexaBill.Api.Core.Tenancy;

namespace HexaBill.Api.Modules.Payments
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class PaymentsController : TenantScopedController // MULTI-TENANT: Owner-scoped payments
    {
        private readonly IPaymentService _paymentService;
        private readonly IPaymentReceiptService _receiptService;
        private readonly ILogger<PaymentsController> _logger;
        private readonly IPdfService _pdfService;
        private readonly AppDbContext _context;

        public PaymentsController(
            IPaymentService paymentService,
            IPaymentReceiptService receiptService,
            ILogger<PaymentsController> logger,
            IPdfService pdfService,
            AppDbContext context)
        {
            _paymentService = paymentService;
            _receiptService = receiptService;
            _logger = logger;
            _pdfService = pdfService;
            _context = context;
        }

        [HttpGet("duplicate-check")]
        public async Task<ActionResult<ApiResponse<object>>> CheckDuplicatePayment(
            [FromQuery] int customerId,
            [FromQuery] decimal amount,
            [FromQuery] string paymentDate)
        {
            try
            {
                if (customerId <= 0 || amount <= 0 || string.IsNullOrWhiteSpace(paymentDate))
                {
                    return Ok(new ApiResponse<object> { Success = true, Data = new { hasDuplicate = false } });
                }
                if (!DateTime.TryParse(paymentDate, out var date))
                {
                    return Ok(new ApiResponse<object> { Success = true, Data = new { hasDuplicate = false } });
                }
                var tenantId = CurrentTenantId;
                var hasDuplicate = await _paymentService.CheckDuplicatePaymentAsync(tenantId, customerId, amount, date);
                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Data = new { hasDuplicate }
                });
            }
            catch (Exception ex)
            {
                // Fail open: return hasDuplicate=false so payment flow can proceed (Render/DB transient errors)
                _logger.LogWarning(ex, "Duplicate-check failed; proceeding");
                return Ok(new ApiResponse<object> { Success = true, Data = new { hasDuplicate = false } });
            }
        }

        [HttpGet]
        public async Task<ActionResult<ApiResponse<PagedResponse<PaymentDto>>>> GetPayments(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] int? saleId = null,
            [FromQuery] int? customerId = null,
            [FromQuery] DateTime? fromDate = null,
            [FromQuery] DateTime? toDate = null,
            [FromQuery] string? search = null,
            [FromQuery] string? method = null,
            [FromQuery] string? status = null)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.GetPaymentsAsync(tenantId, page, pageSize, saleId, customerId,
                    fromDate, toDate, search, method, status);
                return Ok(new ApiResponse<PagedResponse<PaymentDto>>
                {
                    Success = true,
                    Message = "Payments retrieved successfully",
                    Data = result
                });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<PagedResponse<PaymentDto>> { Success = false, Message = ex.Message });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Payment list retrieval failed");
                return StatusCode(500, new ApiResponse<PagedResponse<PaymentDto>>
                {
                    Success = false,
                    Message = "Payments could not be loaded. Please try again."
                });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<ApiResponse<PaymentDto>>> GetPayment(int id)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.GetPaymentByIdAsync(id, tenantId);
                if (result == null)
                {
                    return NotFound(new ApiResponse<PaymentDto>
                    {
                        Success = false,
                        Message = "Payment not found"
                    });
                }

                return Ok(new ApiResponse<PaymentDto>
                {
                    Success = true,
                    Message = "Payment retrieved successfully",
                    Data = result
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<PaymentDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        /// <summary>
        /// Reconciliation: did the payment sent with this Idempotency-Key get saved? Data is the saved response, or null
        /// (message "not_saved"). Tenant-scoped: another tenant's key always reports not_saved.
        /// </summary>
        [HttpGet("idempotency/{key}")]
        public async Task<ActionResult<ApiResponse<CreatePaymentResponse>>> GetPaymentByIdempotencyKey(string key)
        {
            var clientKey = (key ?? string.Empty).Trim();
            if (clientKey.Length == 0 || clientKey.Length > 100)
                return BadRequest(new ApiResponse<CreatePaymentResponse> { Success = false, Message = "Invalid idempotency key." });
            var saved = await _paymentService.FindSavedPaymentByIdempotencyKeyAsync(clientKey, CurrentTenantId);
            return Ok(new ApiResponse<CreatePaymentResponse>
            {
                Success = true,
                Message = saved == null ? "not_saved" : "saved",
                Data = saved
            });
        }

        [HttpPost]
        public async Task<ActionResult<ApiResponse<CreatePaymentResponse>>> CreatePayment(
            [FromBody] CreatePaymentRequest request,
            [FromHeader(Name = "Idempotency-Key")] string? idempotencyKey = null)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) 
                    ?? User.FindFirst("UserId") 
                    ?? User.FindFirst("sub");
                
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<CreatePaymentResponse>
                    {
                        Success = false,
                        Message = "Invalid user authentication"
                    });
                }

                // Generate idempotency key if not provided (for safety)
                if (string.IsNullOrEmpty(idempotencyKey))
                {
                    idempotencyKey = Guid.NewGuid().ToString();
                }

                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.CreatePaymentAsync(request, userId, tenantId, idempotencyKey);
                return CreatedAtAction(nameof(GetPayment), new { id = result.Payment.Id }, new ApiResponse<CreatePaymentResponse>
                {
                    Success = true,
                    Message = "Payment created successfully",
                    Data = result
                });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<CreatePaymentResponse>
                {
                    Success = false,
                    Message = ex.Message
                });
            }
            catch (InvalidOperationException ex)
            {
                // Handle concurrency conflicts and validation errors
                if (ex.Message.Contains("modified by another user") || ex.Message.Contains("CONFLICT"))
                {
                    return StatusCode(409, new ApiResponse<CreatePaymentResponse>
                    {
                        Success = false,
                        Message = ex.Message
                    });
                }
                return BadRequest(new ApiResponse<CreatePaymentResponse>
                {
                    Success = false,
                    Message = ex.Message
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<CreatePaymentResponse>
                {
                    Success = false,
                    Message = "An error occurred while creating payment",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPut("{id}/status")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult<ApiResponse<object>>> UpdatePaymentStatus(int id, [FromBody] PaymentStatusRequest request)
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

                var statusText = request.Status;
                if (string.Equals(statusText, "BOUNCED", StringComparison.OrdinalIgnoreCase))
                    statusText = "RETURNED";

                if (!Enum.TryParse<PaymentStatus>(statusText, ignoreCase: true, out var status))
                {
                    return BadRequest(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Invalid payment status. Must be PENDING, CLEARED, RETURNED, BOUNCED, or VOID"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.UpdatePaymentStatusAsync(id, status, userId, tenantId);
                if (!result)
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Payment not found"
                    });
                }

                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Message = $"Payment status updated to {request.Status}"
                });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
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

        [HttpGet("customers/{customerId}/outstanding-invoices")]
        public async Task<ActionResult<ApiResponse<List<Models.OutstandingInvoiceDto>>>> GetOutstandingInvoices(int customerId)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.GetOutstandingInvoicesAsync(customerId, tenantId);
                return Ok(new ApiResponse<List<Models.OutstandingInvoiceDto>>
                {
                    Success = true,
                    Message = "Outstanding invoices retrieved successfully",
                    Data = result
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

        [HttpGet("invoices/{invoiceId}/amount")]
        public async Task<ActionResult<ApiResponse<InvoiceAmountDto>>> GetInvoiceAmount(int invoiceId)
        {
            try
            {
                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.GetInvoiceAmountAsync(invoiceId, tenantId);
                return Ok(new ApiResponse<InvoiceAmountDto>
                {
                    Success = true,
                    Message = "Invoice amount retrieved successfully",
                    Data = result
                });
            }
            catch (ArgumentException ex)
            {
                return NotFound(new ApiResponse<InvoiceAmountDto>
                {
                    Success = false,
                    Message = ex.Message
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<InvoiceAmountDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPost("allocate")]
        public async Task<ActionResult<ApiResponse<CreatePaymentResponse>>> AllocatePayment(
            [FromBody] AllocatePaymentRequest request,
            [FromHeader(Name = "Idempotency-Key")] string? idempotencyKey = null)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) 
                    ?? User.FindFirst("UserId") 
                    ?? User.FindFirst("sub");
                
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<CreatePaymentResponse>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                // Generate idempotency key if not provided
                if (string.IsNullOrEmpty(idempotencyKey))
                {
                    idempotencyKey = Guid.NewGuid().ToString();
                }

                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.AllocatePaymentAsync(request, userId, tenantId, idempotencyKey);
                return Ok(new ApiResponse<CreatePaymentResponse>
                {
                    Success = true,
                    Message = "Payment allocated successfully",
                    Data = result
                });
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                return BadRequest(new ApiResponse<CreatePaymentResponse>
                {
                    Success = false,
                    Message = ex.Message
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<CreatePaymentResponse>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        [HttpPut("{id}")]
        [Authorize(Roles = "Admin,Owner,Manager,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<PaymentDto>>> UpdatePayment(int id, [FromBody] UpdatePaymentRequest request)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)
                    ?? User.FindFirst("UserId")
                    ?? User.FindFirst("sub");
                
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<PaymentDto>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                // Only Admin/Owner/SystemAdmin may re-open a cancelled payment through Edit.
                var canRecoverVoided = User.IsInRole("Admin") || User.IsInRole("Owner") || User.IsInRole("SystemAdmin");
                var result = await _paymentService.UpdatePaymentAsync(id, request, userId, tenantId, canRecoverVoided);
                if (result == null)
                {
                    return NotFound(new ApiResponse<PaymentDto>
                    {
                        Success = false,
                        Message = "Payment not found"
                    });
                }

                return Ok(new ApiResponse<PaymentDto>
                {
                    Success = true,
                    Message = "Payment updated successfully",
                    Data = result
                });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<PaymentDto>
                {
                    Success = false,
                    Message = ex.Message,
                    Errors = new List<string> { ex.Message }
                });
            }
            catch (Exception ex)
            {
                var detail = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new ApiResponse<PaymentDto>
                {
                    Success = false,
                    Message = string.IsNullOrWhiteSpace(detail) ? "Failed to update payment" : detail,
                    Errors = new List<string> { detail }
                });
            }
        }

        [HttpDelete("{id}")]
        [Authorize(Roles = "Admin,Owner,Manager,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<object>>> DeletePayment(int id)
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

                var tenantId = CurrentTenantId; // CRITICAL: Multi-tenant data isolation
                var result = await _paymentService.DeletePaymentAsync(id, userId, tenantId);
                if (!result)
                {
                    return NotFound(new ApiResponse<object>
                    {
                        Success = false,
                        Message = "Payment not found"
                    });
                }

                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Message = "Payment voided successfully. The original payment remains in history."
                });
            }
            catch (Exception ex)
            {
                var detail = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new ApiResponse<object>
                {
                    Success = false,
                    Message = string.IsNullOrWhiteSpace(detail) ? "Failed to delete payment" : detail,
                    Errors = new List<string> { detail }
                });
            }
        }

        /// <summary>
        /// Admin recovery: un-void a cancelled payment, re-apply it to its invoice, and recalculate the
        /// customer balance in one transaction. The original payment row is retained and audited.
        /// </summary>
        [HttpPost("{id:int}/restore")]
        [HttpPut("{id:int}/restore")]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<PaymentDto>>> RestorePayment(int id, [FromQuery] string? note = null)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)
                    ?? User.FindFirst("UserId")
                    ?? User.FindFirst("sub");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                    return Unauthorized(new ApiResponse<PaymentDto> { Success = false, Message = "Invalid user" });

                var tenantId = CurrentTenantId;
                var result = await _paymentService.RestorePaymentAsync(id, userId, tenantId, note);
                if (result == null)
                    return NotFound(new ApiResponse<PaymentDto> { Success = false, Message = "Payment not found" });

                return Ok(new ApiResponse<PaymentDto>
                {
                    Success = true,
                    Message = "Payment restored and balances recalculated.",
                    Data = result
                });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<PaymentDto> { Success = false, Message = ex.Message });
            }
            catch (Exception ex)
            {
                var detail = ex.InnerException?.Message ?? ex.Message;
                _logger.LogError(ex, "Payment restore failed for payment {PaymentId}", id);
                return StatusCode(500, new ApiResponse<PaymentDto>
                {
                    Success = false,
                    Message = string.IsNullOrWhiteSpace(detail) ? "Failed to restore payment" : detail
                });
            }
        }

        /// <summary>
        // Amount equality does not prove that two independently posted payments are duplicates.
        // Keep the legacy route as a safe refusal so old clients cannot erase financial history.
        [HttpPost("cleanup-duplicates/{invoiceId}")]
        [Authorize(Roles = "Admin,Owner")]
        public async Task<ActionResult<ApiResponse<DuplicateCleanupResult>>> CleanupDuplicatePayments(int invoiceId)
        {
            if (CurrentTenantId <= 0) return Forbid();
            var exists = await _context.Sales.AsNoTracking()
                .AnyAsync(s => s.Id == invoiceId && s.TenantId == CurrentTenantId && !s.IsDeleted);
            if (!exists)
                return NotFound(new ApiResponse<DuplicateCleanupResult> { Success = false, Message = "Invoice not found" });

            return Conflict(new ApiResponse<DuplicateCleanupResult>
            {
                Success = false,
                Message = "Automatic payment cleanup is unavailable. Equal amounts may be separate receipts. Review each payment and use an audited void or reversal."
            });
        }

        [HttpGet("receipt/invoice/{saleId}/payment-ids")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<List<int>>>> GetInvoiceReceiptPayments(int saleId)
        {
            try
            {
                if (CurrentTenantId <= 0) return Forbid();
                var ids = await _receiptService.GetReceiptPaymentIdsForSaleAsync(CurrentTenantId, saleId);
                return Ok(new ApiResponse<List<int>> { Success = true, Data = ids });
            }
            catch (ArgumentException ex) { return BadRequest(new ApiResponse<List<int>> { Success = false, Message = ex.Message }); }
            catch (InvalidOperationException ex) { return BadRequest(new ApiResponse<List<int>> { Success = false, Message = ex.Message }); }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Invoice receipt payment selection failed");
                return StatusCode(500, new ApiResponse<List<int>> { Success = false, Message = "Payments could not be loaded. Please try again." });
            }
        }

        [HttpPost("{paymentId}/receipt")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<object>>> GeneratePaymentReceipt(int paymentId)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("UserId");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId)) return Unauthorized(new ApiResponse<object> { Success = false, Message = "Invalid user" });
                var detail = await _receiptService.GenerateReceiptAsync(tenantId, paymentId, userId);
                var existing = await _receiptService.GetReceiptByPaymentIdAsync(paymentId, tenantId);
                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Data = new { detail, receiptNumber = detail.ReceiptNumber, receiptId = existing?.Id }
                });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Receipt generation failed for payment {PaymentId}: {Message}. Inner: {InnerMessage}", paymentId, ex.Message, ex.InnerException?.Message);
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Receipt could not be loaded. Please try again or contact support." });
            }
        }

        /// <summary>Preview a preserved Starplus receipt (original number, issuer name/TRN, grouped bills).</summary>
        [HttpPost("receipt/legacy/{legacyPaymentId:int}")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<object>>> GenerateLegacyPaymentReceipt(int legacyPaymentId)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("UserId");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                    return Unauthorized(new ApiResponse<object> { Success = false, Message = "Invalid user" });
                var detail = await _receiptService.GenerateLegacyReceiptAsync(tenantId, legacyPaymentId, userId);
                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Data = new { detail, receiptNumber = detail.ReceiptNumber, receiptId = (int?)null, isLegacy = true }
                });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Legacy receipt generation failed for payment {LegacyPaymentId}", legacyPaymentId);
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Starplus receipt could not be loaded. Please try again or contact support." });
            }
        }

        [HttpPost("receipt/legacy/pdf")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> DownloadLegacyReceiptPdf([FromBody] PaymentReceiptPdfRequest request)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var claim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("UserId");
                if (!int.TryParse(claim?.Value, out var userId) || userId <= 0) return Unauthorized();
                if (request?.PaymentIds == null || request.PaymentIds.Count != 1 ||
                    string.IsNullOrWhiteSpace(request.ExpectedDocumentFingerprint))
                    return BadRequest(new ApiResponse<object> { Success = false, Message = "Open one Starplus receipt before downloading it." });
                var detail = await _receiptService.GenerateLegacyReceiptAsync(tenantId, request.PaymentIds[0], userId);
                if (!string.Equals(detail.DocumentFingerprint, request.ExpectedDocumentFingerprint, StringComparison.Ordinal))
                    return Conflict(new ApiResponse<object> { Success = false, Message = "Receipt details changed. Reopen the preview before downloading." });
                var bytes = await _pdfService.GeneratePaymentReceiptPdfAsync(detail);
                Response.Headers.CacheControl = "no-store";
                var safeName = string.Concat((detail.ReceiptNumber ?? "starplus-receipt").Select(c => char.IsLetterOrDigit(c) || c == '-' ? c : '_'));
                return File(bytes, "application/pdf", $"receipt-{safeName}.pdf");
            }
            catch (ArgumentException ex) { return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message }); }
            catch (InvalidOperationException ex) { return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message }); }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Legacy receipt PDF generation failed");
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Starplus receipt PDF could not be generated. Please try again." });
            }
        }

        [HttpPost("receipt/batch")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<object>>> GeneratePaymentReceiptBatch([FromBody] PaymentReceiptBatchRequest request)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("UserId");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId)) return Unauthorized(new ApiResponse<object> { Success = false, Message = "Invalid user" });
                if (request?.PaymentIds == null || !request.PaymentIds.Any()) return BadRequest(new ApiResponse<object> { Success = false, Message = "At least one payment must be selected to generate a receipt." });
                var (detail, receipts) = await _receiptService.GenerateBatchReceiptAsync(tenantId, request.PaymentIds, userId);
                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Data = new { detail, receipts }
                });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Batch receipt generation failed: {Message}. Inner: {InnerMessage}", ex.Message, ex.InnerException?.Message);
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Receipt could not be loaded. Please try again or contact support." });
            }
        }

        [HttpPost("receipt/pdf")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> DownloadReceiptPdf([FromBody] PaymentReceiptPdfRequest request)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var claim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("UserId");
                if (!int.TryParse(claim?.Value, out var userId) || userId <= 0) return Unauthorized();
                if (request?.PaymentIds == null || request.PaymentIds.Count == 0 || request.PaymentIds.Count > 500 ||
                    string.IsNullOrWhiteSpace(request.ExpectedDocumentFingerprint))
                    return BadRequest(new ApiResponse<object> { Success = false, Message = "Preview the receipt before downloading it." });
                foreach (var id in request.PaymentIds.Distinct())
                    if (await _receiptService.GetReceiptByPaymentIdAsync(id, tenantId) == null)
                        return BadRequest(new ApiResponse<object> { Success = false, Message = "Preview the receipt before downloading it." });
                var (detail, _) = await _receiptService.GenerateBatchReceiptAsync(tenantId, request.PaymentIds, userId);
                if (!detail.IsHistoricalSnapshot)
                    return Conflict(new ApiResponse<object> { Success = false, Message = "PDF is available after receipt details have been saved. Use Print for this copy." });
                if (!string.Equals(detail.DocumentFingerprint, request.ExpectedDocumentFingerprint, StringComparison.Ordinal))
                    return Conflict(new ApiResponse<object> { Success = false, Message = "Receipt details changed. Reopen the preview before downloading." });
                var bytes = await _pdfService.GeneratePaymentReceiptPdfAsync(detail);
                Response.Headers.CacheControl = "no-store";
                return File(bytes, "application/pdf", "payment-receipt.pdf");
            }
            catch (ArgumentException ex) { return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message }); }
            catch (InvalidOperationException ex) { return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message }); }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Payment receipt PDF generation failed");
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Receipt PDF could not be generated. Please try again." });
            }
        }

        [HttpGet("receipt/by-payment/{paymentId}")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<PaymentReceiptDto>>> GetReceiptByPayment(int paymentId)
        {
            try
            {
                var tenantId = CurrentTenantId;
                var rec = await _receiptService.GetReceiptByPaymentIdAsync(paymentId, tenantId);
                if (rec == null) return NotFound(new ApiResponse<PaymentReceiptDto> { Success = false, Message = "Receipt not found" });
                return Ok(new ApiResponse<PaymentReceiptDto> { Success = true, Data = rec });
            }
            catch { return StatusCode(500, new ApiResponse<PaymentReceiptDto> { Success = false, Message = "Error" }); }
        }

        [HttpGet("receipt/by-payment/{paymentId}/all")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<List<PaymentReceiptDto>>>> GetReceiptsByPayment(int paymentId)
        {
            try
            {
                var list = await _receiptService.GetReceiptsByPaymentIdAsync(paymentId, CurrentTenantId);
                return Ok(new ApiResponse<List<PaymentReceiptDto>> { Success = true, Data = list });
            }
            catch { return StatusCode(500, new ApiResponse<List<PaymentReceiptDto>> { Success = false, Message = "Error" }); }
        }

        [HttpGet("receipt/{receiptId:int}")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<object>>> GetReceiptById(int receiptId)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("UserId");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId)) return Unauthorized(new ApiResponse<object> { Success = false, Message = "Invalid user" });
                var detail = await _receiptService.GetReceiptDetailByIdAsync(tenantId, receiptId, userId);
                if (detail == null) return NotFound(new ApiResponse<object> { Success = false, Message = "Receipt not found" });
                return Ok(new ApiResponse<object> { Success = true, Data = new { detail, receiptNumber = detail.ReceiptNumber, receiptId } });
            }
            catch (InvalidOperationException ex) { return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message }); }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Receipt load failed for receipt {ReceiptId}", receiptId);
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Receipt could not be loaded. Please try again or contact support." });
            }
        }

        /// <summary>PDF of exactly this saved receipt (its own number and payments). Read-only: never creates a receipt row.</summary>
        [HttpGet("receipt/{receiptId:int}/pdf")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<IActionResult> GetReceiptPdfById(int receiptId)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0) return Forbid();
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier) ?? User.FindFirst("UserId");
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId)) return Unauthorized(new ApiResponse<object> { Success = false, Message = "Invalid user" });
                var detail = await _receiptService.GetReceiptDetailByIdAsync(tenantId, receiptId, userId);
                if (detail == null) return NotFound(new ApiResponse<object> { Success = false, Message = "Receipt not found" });
                var bytes = await _pdfService.GeneratePaymentReceiptPdfAsync(detail);
                var safeName = string.Concat((detail.ReceiptNumber ?? "receipt").Select(c => char.IsLetterOrDigit(c) || c == '-' ? c : '_'));
                return File(bytes, "application/pdf", $"receipt-{safeName}.pdf");
            }
            catch (InvalidOperationException ex) { return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message }); }
            catch (ArgumentException ex) { return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message }); }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Receipt PDF failed for receipt {ReceiptId}", receiptId);
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = "Receipt PDF could not be generated. Please try again or contact support." });
            }
        }

        [HttpGet("customers/{customerId}/receipts")]
        [Authorize(Roles = "Admin,Owner,Manager")]
        public async Task<ActionResult<ApiResponse<List<PaymentReceiptDto>>>> GetCustomerReceipts(int customerId)
        {
            try
            {
                var tenantId = CurrentTenantId;
                if (tenantId <= 0)
                    return Forbid();
                if (!await TenantEntityAccess.CustomerBelongsToTenantAsync(_context, customerId, tenantId))
                    return NotFound(new ApiResponse<List<PaymentReceiptDto>> { Success = false, Message = "Customer not found" });
                var list = await _receiptService.GetReceiptsByCustomerAsync(customerId, tenantId);
                return Ok(new ApiResponse<List<PaymentReceiptDto>> { Success = true, Data = list });
            }
            catch { return StatusCode(500, new ApiResponse<List<PaymentReceiptDto>> { Success = false, Message = "Error" }); }
        }
    }

    public class PaymentStatusRequest
    {
        public string Status { get; set; } = string.Empty; // PENDING, CLEARED, RETURNED, VOID
    }
    
    public class DuplicateCleanupResult
    {
        public string InvoiceNo { get; set; } = "";
        public decimal InvoiceTotal { get; set; }
        public int OriginalPaymentCount { get; set; }
        public int NewPaymentCount { get; set; }
        public decimal NewPaidAmount { get; set; }
        public string NewStatus { get; set; } = "";
        public List<DeletedPaymentInfo> DeletedPayments { get; set; } = new();
    }
    
    public class DeletedPaymentInfo
    {
        public int PaymentId { get; set; }
        public decimal Amount { get; set; }
        public string Mode { get; set; } = "";
        public DateTime CreatedAt { get; set; }
    }
}
