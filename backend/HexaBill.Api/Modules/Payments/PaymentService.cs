/*
Purpose: Payment service for payment tracking with atomic transactions
Author: AI Assistant
Date: 2024
Updated: 2025 - Complete rewrite per spec for proper payment/invoice/balance tracking
*/
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using HexaBill.Api.Models.Legacy;
using HexaBill.Api.Modules.Notifications;
using HexaBill.Api.Modules.Customers;
using HexaBill.Api.Modules.Sales;
using HexaBill.Api.Modules.SuperAdmin;
using HexaBill.Api.Modules.DailyClose;
using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace HexaBill.Api.Modules.Payments
{
    public interface IPaymentService
    {
        Task<bool> CheckDuplicatePaymentAsync(int tenantId, int customerId, decimal amount, DateTime paymentDate);
        Task<PagedResponse<PaymentDto>> GetPaymentsAsync(int tenantId, int page = 1, int pageSize = 10, int? saleId = null, int? customerId = null,
            DateTime? fromDate = null, DateTime? toDate = null, string? search = null, string? method = null, string? status = null);
        Task<PaymentDto?> GetPaymentByIdAsync(int id, int tenantId);
        Task<CreatePaymentResponse> CreatePaymentAsync(CreatePaymentRequest request, int userId, int tenantId, string? idempotencyKey = null);
        Task<CreatePaymentResponse?> FindSavedPaymentByIdempotencyKeyAsync(string idempotencyKey, int tenantId);
        Task<bool> UpdatePaymentStatusAsync(int paymentId, PaymentStatus status, int userId, int tenantId);
        Task<PaymentDto?> UpdatePaymentAsync(int paymentId, UpdatePaymentRequest request, int userId, int tenantId, bool allowVoided = false);
        Task<bool> DeletePaymentAsync(int paymentId, int userId, int tenantId);
        Task<PaymentDto?> RestorePaymentAsync(int paymentId, int userId, int tenantId, string? note = null);
        Task<List<Models.OutstandingInvoiceDto>> GetOutstandingInvoicesAsync(int customerId, int tenantId);
        Task<InvoiceAmountDto> GetInvoiceAmountAsync(int invoiceId, int tenantId);
        Task<CreatePaymentResponse> AllocatePaymentAsync(AllocatePaymentRequest request, int userId, int tenantId, string? idempotencyKey = null);
    }

    public class PaymentService : IPaymentService
    {
        private readonly AppDbContext _context;
        private readonly ILogger<PaymentService> _logger;
        private readonly IValidationService _validationService;
        private readonly IBalanceService _balanceService;
        private readonly IAlertService _alertService;

        public PaymentService(
            AppDbContext context, 
            ILogger<PaymentService> logger, 
            IValidationService validationService,
            IBalanceService balanceService,
            IAlertService alertService)
        {
            _context = context;
            _logger = logger;
            _validationService = validationService;
            _balanceService = balanceService;
            _alertService = alertService;
        }

        private async Task<bool> SettlementAdjustmentsEnabledAsync(int tenantId) =>
            TenantFeatureFlags.IsEnabled(
                await _context.Tenants.AsNoTracking().Where(t => t.Id == tenantId).Select(t => t.FeaturesJson).SingleOrDefaultAsync(),
                TenantFeatureFlags.SettlementAdjustments);

        private sealed class PaymentReplaySnapshot
        {
            public int Version { get; set; } = 2;
            public string RequestHash { get; set; } = string.Empty;
            public CreatePaymentResponse Response { get; set; } = null!;
        }

        private sealed class CanonicalPaymentDecimalConverter : System.Text.Json.Serialization.JsonConverter<decimal>
        {
            public override decimal Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => reader.GetDecimal();
            public override void Write(Utf8JsonWriter writer, decimal value, JsonSerializerOptions options) =>
                writer.WriteRawValue(value.ToString("G29", System.Globalization.CultureInfo.InvariantCulture));
        }

        private static readonly JsonSerializerOptions PaymentHashOptions = new()
        {
            Converters = { new CanonicalPaymentDecimalConverter() }
        };

        private static string? ScopedPaymentKey(string? clientKey, int tenantId)
        {
            if (string.IsNullOrEmpty(clientKey)) return null;
            if (string.IsNullOrWhiteSpace(clientKey) || clientKey.Length > 100)
                throw new ArgumentException("Idempotency key must contain between 1 and 100 characters.");
            // Fits the existing 100-character primary key; historical rows are retained.
            return $"payment:v2:{tenantId}:{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(clientKey)))}";
        }

        private static string PaymentRequestHash(string operation, object request) =>
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(operation + ":" + JsonSerializer.Serialize(request, PaymentHashOptions))));

        private async Task<CreatePaymentResponse?> ReplayPaymentAsync(string? storedKey, string? clientKey, string requestHash, int tenantId)
        {
            if (storedKey == null) return null;
            if (_context.Database.IsNpgsql())
            {
                var lockId = BinaryPrimitives.ReadInt64BigEndian(SHA256.HashData(Encoding.UTF8.GetBytes(storedKey)));
                await _context.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({lockId})");
            }

            // Explicit payment ownership also protects legacy rows without TenantId.
            var existing = await _context.PaymentIdempotencies.AsNoTracking()
                .Where(p => p.Payment.TenantId == tenantId && (p.IdempotencyKey == storedKey || p.IdempotencyKey == clientKey))
                .OrderByDescending(p => p.IdempotencyKey == storedKey)
                .Include(p => p.Payment).ThenInclude(p => p.Sale)
                .Include(p => p.Payment).ThenInclude(p => p.Customer)
                .FirstOrDefaultAsync();
            if (existing == null) return null;

            if (existing.IdempotencyKey == storedKey)
            {
                var snapshot = JsonSerializer.Deserialize<PaymentReplaySnapshot>(existing.ResponseSnapshot ?? "null");
                if (snapshot?.Version != 2 || snapshot.Response?.Payment == null || snapshot.Response.Payment.Id != existing.PaymentId)
                    throw new InvalidOperationException("Stored payment response is unavailable. Please refresh before retrying.");
                if (snapshot.RequestHash != requestHash)
                    throw new ArgumentException("This idempotency key was already used for a different payment request.");
                // A retained payment may since have been voided, cleared, or edited.
                // Preserve retry identity without presenting its old posting as active.
                if (existing.Payment.Status.ToString() != snapshot.Response.Payment.Status
                    || existing.Payment.Amount != snapshot.Response.Payment.Amount
                    || (existing.Payment.UpdatedAt.HasValue && existing.Payment.UpdatedAt.Value != existing.Payment.CreatedAt))
                {
                    snapshot.Response.Payment = await GetPaymentByIdAsync(existing.PaymentId, tenantId)
                        ?? throw new InvalidOperationException("Stored payment is unavailable.");
                    var currentSale = existing.Payment.Sale?.TenantId == tenantId ? existing.Payment.Sale : null;
                    var currentCustomer = existing.Payment.Customer?.TenantId == tenantId ? existing.Payment.Customer : null;
                    if (snapshot.Response.Invoice != null)
                        snapshot.Response.Invoice = currentSale == null ? null : new InvoiceSummaryDto
                        {
                            Id = currentSale.Id, InvoiceNo = currentSale.InvoiceNo, TotalAmount = currentSale.GrandTotal,
                            PaidAmount = currentSale.PaidAmount,
                            OutstandingAmount = InvoiceReceivables.Outstanding(currentSale.GrandTotal, currentSale.PaidAmount, await ApprovedReturnsForSaleAsync(currentSale.Id, tenantId)),
                            Status = currentSale.PaymentStatus.ToString()
                        };
                    if (snapshot.Response.Customer != null)
                        snapshot.Response.Customer = currentCustomer == null ? null : new CustomerSummaryDto
                        { Id = currentCustomer.Id, Name = currentCustomer.Name, Balance = currentCustomer.Balance };
                    if (snapshot.Response.SettlementAdjustment != null)
                        snapshot.Response.SettlementAdjustment = await GetPaymentByIdAsync(snapshot.Response.SettlementAdjustment.Id, tenantId);
                }
                return snapshot.Response;
            }

            // Legacy snapshots did not capture a complete response or request hash.
            var payment = await GetPaymentByIdAsync(existing.PaymentId, tenantId);
            if (payment == null) throw new InvalidOperationException("Stored payment is unavailable.");
            var sale = existing.Payment.Sale?.TenantId == tenantId ? existing.Payment.Sale : null;
            var customer = existing.Payment.Customer?.TenantId == tenantId ? existing.Payment.Customer : null;
            var adjustmentId = await _context.Payments.Where(p => p.TenantId == tenantId && p.ParentPaymentId == existing.PaymentId && p.IsSettlementAdjustment)
                .Select(p => (int?)p.Id).FirstOrDefaultAsync();
            return new CreatePaymentResponse
            {
                Payment = payment,
                SettlementAdjustment = adjustmentId.HasValue ? await GetPaymentByIdAsync(adjustmentId.Value, tenantId) : null,
                Invoice = sale == null ? null : new InvoiceSummaryDto
                {
                    Id = sale.Id, InvoiceNo = sale.InvoiceNo, TotalAmount = sale.GrandTotal,
                    PaidAmount = sale.PaidAmount,
                    OutstandingAmount = InvoiceReceivables.Outstanding(sale.GrandTotal, sale.PaidAmount, await ApprovedReturnsForSaleAsync(sale.Id, tenantId)),
                    Status = sale.PaymentStatus.ToString()
                },
                Customer = customer == null ? null : new CustomerSummaryDto { Id = customer.Id, Name = customer.Name, Balance = customer.Balance }
            };
        }

        /// <summary>
        /// Reconciliation for a client that lost its response. Returns the saved response for this key, or null.
        /// Tenant-scoped through the payment's own TenantId, so another tenant's key never resolves.
        /// </summary>
        public async Task<CreatePaymentResponse?> FindSavedPaymentByIdempotencyKeyAsync(string idempotencyKey, int tenantId)
        {
            if (string.IsNullOrWhiteSpace(idempotencyKey) || tenantId <= 0) return null;
            var storedKey = ScopedPaymentKey(idempotencyKey, tenantId);
            var row = await _context.PaymentIdempotencies.AsNoTracking()
                .Where(p => p.Payment.TenantId == tenantId && (p.IdempotencyKey == storedKey || p.IdempotencyKey == idempotencyKey))
                .OrderByDescending(p => p.IdempotencyKey == storedKey)
                .FirstOrDefaultAsync();
            if (row == null) return null;
            var snapshot = JsonSerializer.Deserialize<PaymentReplaySnapshot>(row.ResponseSnapshot ?? "null");
            return snapshot?.Response?.Payment != null && snapshot.Response.Payment.Id == row.PaymentId ? snapshot.Response : null;
        }

        private void RememberPaymentResponse(string? storedKey, string requestHash, CreatePaymentResponse response, int userId)
        {
            if (storedKey == null) return;
            _context.PaymentIdempotencies.Add(new PaymentIdempotency
            {
                IdempotencyKey = storedKey, PaymentId = response.Payment.Id, UserId = userId, CreatedAt = DateTime.UtcNow,
                ResponseSnapshot = JsonSerializer.Serialize(new PaymentReplaySnapshot { RequestHash = requestHash, Response = response })
            });
        }

        private async Task RefreshSalePaymentStateAsync(Sale sale, int tenantId, IEnumerable<Payment>? pending = null, IEnumerable<int>? omitPaymentIds = null)
        {
            var omit = omitPaymentIds?.ToHashSet();
            var lines = await _context.Payments
                .Where(p => p.SaleId == sale.Id && p.TenantId == tenantId && p.Status != PaymentStatus.VOID)
                .Where(p => omit == null || !omit.Contains(p.Id))
                .ToListAsync();
            if (pending != null)
            {
                var pendingLines = pending
                    .Where(p => p.SaleId == sale.Id && p.Status != PaymentStatus.VOID && p.Status != PaymentStatus.RETURNED)
                    .ToList();
                var pendingIds = pendingLines.Select(p => p.Id).ToHashSet();
                lines = lines.Where(l => !pendingIds.Contains(l.Id)).ToList();
                lines.AddRange(pendingLines);
            }
            var clearedCash = lines.Where(p => !p.IsSettlementAdjustment && p.Status == PaymentStatus.CLEARED).Sum(p => p.Amount);
            var clearedAdj = lines.Where(p => p.IsSettlementAdjustment && p.Status == PaymentStatus.CLEARED).Sum(p => p.Amount);
            var last = lines.Where(p => p.Status == PaymentStatus.CLEARED).OrderByDescending(p => p.PaymentDate).Select(p => (DateTime?)p.PaymentDate).FirstOrDefault();
            var (paid, status, lastDate) = SalePaymentHelpers.ComputeSalePaymentStateFromClearedAndAdjustments(clearedCash, clearedAdj, sale.GrandTotal, last);
            sale.PaidAmount = paid;
            sale.PaymentStatus = status;
            sale.LastPaymentDate = lastDate;
        }

        /// <summary>Historical invoice caches count only settled payments (legacy rows also use "Completed").</summary>
        private static bool CountsAsLegacyPaid(PaymentStatus status) =>
            status is PaymentStatus.CLEARED or PaymentStatus.Completed;

        /// <summary>
        /// Recalculates a historical invoice after one of its current payments is created, edited, voided or restored.
        /// Imported Starplus payments plus the other active current payments form the known paid base. When the cached
        /// PaidAmount already includes the changed payment, the cache is rebuilt from those sources, which also repairs
        /// voids that previously left the historical balance untouched. Otherwise only this payment's effect delta is
        /// applied so opening paid amounts that were not imported row-by-row are preserved.
        /// </summary>
        private async Task ReconcileLegacyInvoiceAfterPaymentChangeAsync(
            LegacyInvoice invoice, int tenantId, Payment changed, decimal oldEffect, decimal newEffect)
        {
            var importedPaid = await _context.LegacyPayments
                .Where(lp => lp.TenantId == tenantId && lp.LegacyInvoiceId == invoice.Id &&
                    (lp.Status.ToUpper() == "CLEARED" || lp.Status.ToUpper() == "COMPLETED"))
                .SumAsync(lp => (decimal?)lp.Amount) ?? 0m;
            var otherCurrentPaid = await _context.Payments
                .Where(p => p.TenantId == tenantId && p.LegacyInvoiceId == invoice.Id && p.Id != changed.Id &&
                    (p.Status == PaymentStatus.CLEARED || p.Status == PaymentStatus.Completed))
                .SumAsync(p => (decimal?)p.Amount) ?? 0m;
            var changedOnInvoice = changed.LegacyInvoiceId == invoice.Id;
            var sourcesWithChanged = importedPaid + otherCurrentPaid + (changedOnInvoice ? changed.Amount : 0m);
            var expectedPaid = Math.Abs(invoice.PaidAmount - sourcesWithChanged) <= 0.01m
                ? importedPaid + otherCurrentPaid + (changedOnInvoice ? newEffect : 0m)
                : invoice.PaidAmount - oldEffect + newEffect;

            invoice.PaidAmount = Math.Clamp(
                Math.Round(expectedPaid, 2, MidpointRounding.AwayFromZero), 0m, invoice.GrandTotal);
            invoice.OutstandingCalculated = Math.Max(0m,
                Math.Round(invoice.GrandTotal - invoice.PaidAmount, 2, MidpointRounding.AwayFromZero));
            invoice.Status = invoice.OutstandingCalculated <= SalePaymentHelpers.SettlementToleranceAed
                ? "Paid"
                : invoice.PaidAmount > 0 ? "Partial" : "Pending";
        }

        private async Task<LegacyInvoice?> LegacyInvoiceForPaymentAsync(Payment payment, int tenantId) =>
            payment.LegacyInvoiceId.HasValue
                ? await _context.LegacyInvoices.FirstOrDefaultAsync(i =>
                    i.Id == payment.LegacyInvoiceId.Value && i.TenantId == tenantId && !i.IsDeleted)
                : null;

        public async Task<bool> CheckDuplicatePaymentAsync(int tenantId, int customerId, decimal amount, DateTime paymentDate)
        {
            // PostgreSQL timestamptz columns reject DateTime with Kind=Unspecified. The controller parses
            // the query param with DateTime.TryParse (Unspecified), so normalize to UTC before querying.
            var dayStart = paymentDate.Date.ToUtcKind();
            var dayEnd = dayStart.AddDays(1);
            var exists = await _context.Payments
                .AnyAsync(p =>
                    p.TenantId == tenantId &&
                    p.CustomerId == customerId &&
                    Math.Abs(p.Amount - amount) < 0.01m &&
                    p.PaymentDate >= dayStart &&
                    p.PaymentDate < dayEnd);
            return exists;
        }

        public async Task<PagedResponse<PaymentDto>> GetPaymentsAsync(int tenantId, int page = 1, int pageSize = 10, int? saleId = null, int? customerId = null,
            DateTime? fromDate = null, DateTime? toDate = null, string? search = null, string? method = null, string? status = null)
        {
            if (page < 1 || pageSize < 1 || pageSize > 1000 || customerId < 0)
                throw new ArgumentException("Use a valid page, customer and page size between 1 and 1000.");
            if (fromDate.HasValue && toDate.HasValue && fromDate.Value.Date > toDate.Value.Date)
                throw new ArgumentException("From date must be on or before To date.");
            var query = _context.Payments
                .Where(p => p.TenantId == tenantId) // CRITICAL: Multi-tenant filter
                .Include(p => p.Sale)
                .Include(p => p.Customer)
                .Include(p => p.CreatedByUser)
                .AsQueryable();

            if (saleId.HasValue)
                query = query.Where(p => p.SaleId == saleId.Value);
            if (customerId.HasValue)
                query = customerId.Value == 0 ? query.Where(p => p.CustomerId == null)
                    : query.Where(p => p.CustomerId == customerId.Value);

            // Payment dates use the stored UTC calendar date. Include the entire To day,
            // and apply all filters before counting/paging so older matching rows remain reachable.
            if (fromDate.HasValue)
            {
                var from = DateTime.SpecifyKind(fromDate.Value.Date, DateTimeKind.Utc);
                query = query.Where(p => p.PaymentDate >= from);
            }
            if (toDate.HasValue && toDate.Value.Date < DateTime.MaxValue.Date)
            {
                var until = DateTime.SpecifyKind(toDate.Value.Date.AddDays(1), DateTimeKind.Utc);
                query = query.Where(p => p.PaymentDate < until);
            }
            if (!string.IsNullOrWhiteSpace(search))
            {
                var term = search.Trim().ToLowerInvariant();
                if (term.Length > 120) throw new ArgumentException("Payment search must be 120 characters or fewer.");
                query = query.Where(p =>
                    (p.Sale != null && p.Sale.InvoiceNo.ToLower().Contains(term)) ||
                    (p.Customer != null && p.Customer.Name.ToLower().Contains(term)) ||
                    (p.Reference != null && p.Reference.ToLower().Contains(term)));
            }
            if (!string.IsNullOrWhiteSpace(method))
            {
                if (!Enum.TryParse<PaymentMode>(method.Trim(), true, out var mode) || !Enum.IsDefined(mode))
                    throw new ArgumentException("Choose a valid payment method.");
                query = query.Where(p => p.Mode == mode);
            }
            if (!string.IsNullOrWhiteSpace(status))
            {
                var state = status.Trim().ToUpperInvariant();
                if (state == "CREDIT")
                    query = query.Where(p => p.Mode == PaymentMode.CREDIT && p.Status == PaymentStatus.PENDING);
                else
                {
                    if (state == "COMPLETED") state = "CLEARED";
                    if (!Enum.TryParse<PaymentStatus>(state, true, out var paymentStatus) || !Enum.IsDefined(paymentStatus))
                        throw new ArgumentException("Choose a valid payment status.");
                    query = paymentStatus == PaymentStatus.CLEARED
                        ? query.Where(p => p.Status == PaymentStatus.CLEARED || p.Status == PaymentStatus.Completed)
                        : query.Where(p => p.Status == paymentStatus);
                }
            }

            var totalCount = await query.CountAsync();
            var payments = await query
                // Newest first by the stored UTC calendar date, then by when it was recorded. Date-only entries are
                // stored at midnight, so ordering by the full timestamp would list them below same-day entries.
                .OrderByDescending(p => p.PaymentDate.Date)
                .ThenByDescending(p => p.CreatedAt)
                .ThenByDescending(p => p.Id)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .Select(p => new PaymentDto
                {
                    Id = p.Id,
                    SaleId = p.SaleId,
                    LegacyInvoiceId = p.LegacyInvoiceId,
                    LegacyInvoiceNumber = p.LegacyInvoice != null ? p.LegacyInvoice.LegacyInvoiceNumber : null,
                    SaleReturnId = p.SaleReturnId,
                    InvoiceNo = p.Sale != null ? p.Sale.InvoiceNo : null,
                    CustomerId = p.CustomerId,
                    CustomerName = p.Customer != null ? p.Customer.Name : null,
                    Amount = p.Amount,
                    Mode = p.Mode.ToString(),
                    Reference = p.Reference,
                    Status = p.Status.ToString(),
                    PaymentDate = p.PaymentDate,
                    CreatedBy = p.CreatedBy,
                    CreatedAt = p.CreatedAt,
                    IsSettlementAdjustment = p.IsSettlementAdjustment,
                    ParentPaymentId = p.ParentPaymentId
                })
                .ToListAsync();

            return new PagedResponse<PaymentDto>
            {
                Items = payments,
                TotalCount = totalCount,
                Page = page,
                PageSize = pageSize,
                TotalPages = (int)Math.Ceiling((double)totalCount / pageSize)
            };
        }

        public async Task<PaymentDto?> GetPaymentByIdAsync(int id, int tenantId)
        {
            var payment = await _context.Payments
                .Where(p => p.Id == id && p.TenantId == tenantId) // CRITICAL: Multi-tenant filter
                .Include(p => p.Sale)
                .Include(p => p.Customer)
                .Include(p => p.LegacyInvoice)
                .Include(p => p.CreatedByUser)
                .FirstOrDefaultAsync();

            if (payment == null) return null;

            return new PaymentDto
            {
                Id = payment.Id,
                SaleId = payment.SaleId,
                LegacyInvoiceId = payment.LegacyInvoiceId,
                LegacyInvoiceNumber = payment.LegacyInvoice?.LegacyInvoiceNumber,
                SaleReturnId = payment.SaleReturnId,
                InvoiceNo = payment.Sale?.InvoiceNo,
                CustomerId = payment.CustomerId,
                CustomerName = payment.Customer?.Name,
                Amount = payment.Amount,
                Mode = payment.Mode.ToString(),
                Reference = payment.Reference,
                Status = payment.Status.ToString(),
                PaymentDate = payment.PaymentDate,
                CreatedBy = payment.CreatedBy,
                CreatedAt = payment.CreatedAt,
                IsSettlementAdjustment = payment.IsSettlementAdjustment,
                ParentPaymentId = payment.ParentPaymentId
            };
        }

        public async Task<CreatePaymentResponse> CreatePaymentAsync(CreatePaymentRequest request, int userId, int tenantId, string? idempotencyKey = null)
        {
            var adjustmentAmount = Math.Round(request.SettlementAdjustmentAmount, 2, MidpointRounding.AwayFromZero);
            if (request.Amount <= 0 && adjustmentAmount <= 0)
                throw new ArgumentException("Payment amount must be greater than zero. Please enter a valid amount.");
            if (adjustmentAmount < 0)
                throw new ArgumentException("Settlement adjustment cannot be negative.");
            if (adjustmentAmount > 0)
            {
                if (!await SettlementAdjustmentsEnabledAsync(tenantId))
                    throw new ArgumentException("Settlement adjustments are not enabled for this workspace.");
                if (!request.SaleId.HasValue)
                    throw new ArgumentException("Settlement adjustments apply to invoice payments only.");
                if (string.IsNullOrWhiteSpace(request.SettlementAdjustmentReason) || request.SettlementAdjustmentReason.Trim().Length < 3)
                    throw new ArgumentException("A settlement adjustment requires a short reason (at least 3 characters).");
                if (adjustmentAmount > SalePaymentHelpers.MaxExplicitSettlementAdjustmentAed)
                    throw new ArgumentException($"Settlement adjustment cannot exceed {SalePaymentHelpers.MaxExplicitSettlementAdjustmentAed:F2} AED per payment.");
            }

            // NOTE: CustomerId can be null for CASH sales (walk-in customers)
            // Only require CustomerId for invoice-linked payments
            if (!request.CustomerId.HasValue && !request.SaleId.HasValue)
                throw new ArgumentException("Please select a customer or invoice before recording payment.");

            var storedIdempotencyKey = ScopedPaymentKey(idempotencyKey, tenantId);
            var requestHash = PaymentRequestHash("create", request);

            // Phase 1 Fix: Single transaction + Sale row lock (FOR UPDATE) to prevent overpayment and half-saves.
            var strategy = _context.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    var replay = await ReplayPaymentAsync(storedIdempotencyKey, idempotencyKey, requestHash, tenantId);
                    if (replay != null) return replay;
                    Sale? invoiceSale = null;
                    LegacyInvoice? legacyInvoice = null;
                    var requestedLegacyInvoiceId = request.SaleId.HasValue && request.SaleId.Value < 0
                        ? (int?)-request.SaleId.Value
                        : null;
                    if (requestedLegacyInvoiceId.HasValue)
                    {
                        // HISTORICAL INVOICE CONVENTION: negative SaleId signals a legacy Starplus invoice.
                        // We never treat a legacy history id as an ordinary SaleId (ID collisions are possible).
                        if (!request.CustomerId.HasValue)
                            throw new ArgumentException("Please select a customer before recording a payment against a historical invoice.");

                        legacyInvoice = await _context.LegacyInvoices
                            .FirstOrDefaultAsync(i => i.Id == requestedLegacyInvoiceId.Value && i.TenantId == tenantId && !i.IsDeleted);
                        if (legacyInvoice == null)
                            throw new ArgumentException($"Historical invoice with ID {requestedLegacyInvoiceId.Value} not found.");

                        var legacyCustomerId = legacyInvoice.DestinationCustomerId ?? legacyInvoice.SourceCustomerId;
                        if (legacyCustomerId.HasValue && legacyCustomerId.Value != request.CustomerId.Value)
                            throw new ArgumentException($"Historical invoice {legacyInvoice.LegacyInvoiceNumber} belongs to a different customer. Expected customer ID: {legacyCustomerId.Value}, got: {request.CustomerId.Value}.");

                        var legacyOutstanding = Math.Max(0m, legacyInvoice.OutstandingCalculated);
                        if (legacyOutstanding <= SalePaymentHelpers.SettlementToleranceAed)
                            throw new ArgumentException($"Historical invoice {legacyInvoice.LegacyInvoiceNumber} is already fully paid. No more payments allowed.");

                        var legacyIncoming = request.Amount + adjustmentAmount;
                        if (legacyIncoming > legacyOutstanding + 0.01m)
                            throw new ArgumentException($"Cash plus adjustment ({legacyIncoming:F2} AED) exceeds outstanding balance ({legacyOutstanding:F2} AED).");

                        var recentDuplicatePayment = await _context.Payments
                            .Where(p => p.LegacyInvoiceId == requestedLegacyInvoiceId.Value && p.Amount == request.Amount && p.TenantId == tenantId
                                && p.Status != PaymentStatus.VOID && p.CreatedAt >= DateTime.UtcNow.AddMinutes(-2))
                            .FirstOrDefaultAsync();
                        if (recentDuplicatePayment != null)
                            throw new ArgumentException($"A payment of {request.Amount:F2} AED was already recorded for historical invoice {legacyInvoice.LegacyInvoiceNumber} just now, so nothing new was saved. If this is a second payment, enter it again after two minutes.");

                        // Amount limits only. Passing the customer here would run the live-Sales "no outstanding invoices"
                        // check, which ignores historical balances; the legacy checks above already cover ownership and balance.
                        var validationResult = await _validationService.ValidatePaymentAmountAsync(null, null, request.Amount, tenantId);
                        if (!validationResult.IsValid)
                            throw new ArgumentException(string.Join(" ", validationResult.Errors));
                    }
                    else if (request.SaleId.HasValue)
                    {
                        // Fix 1: Lock Sale row so two concurrent payments cannot both pass outstanding check (FOR UPDATE).
                        if (_context.Database.IsNpgsql())
                        {
                            invoiceSale = await _context.Sales
                                .FromSqlRaw(@"SELECT * FROM ""Sales"" WHERE ""Id"" = {0} AND ""TenantId"" = {1} AND NOT ""IsDeleted"" FOR UPDATE", request.SaleId.Value, tenantId)
                                .FirstOrDefaultAsync();
                        }
                        else
                        {
                            invoiceSale = await _context.Sales
                                .FirstOrDefaultAsync(s => s.Id == request.SaleId.Value && s.TenantId == tenantId && !s.IsDeleted);
                        }

                        if (invoiceSale == null)
                            throw new ArgumentException($"Invoice with ID {request.SaleId.Value} not found.");

                        if (request.CustomerId.HasValue && invoiceSale.CustomerId.HasValue && invoiceSale.CustomerId.Value != request.CustomerId.Value)
                            throw new ArgumentException($"Invoice {invoiceSale.InvoiceNo} belongs to a different customer. Expected customer ID: {invoiceSale.CustomerId.Value}, got: {request.CustomerId.Value}");

                        if (invoiceSale.CustomerId.HasValue && !request.CustomerId.HasValue)
                            request.CustomerId = invoiceSale.CustomerId;

                        var actualPaidAmount = await _context.Payments
                            .Where(p => p.SaleId == request.SaleId.Value && p.TenantId == tenantId && p.Status != PaymentStatus.VOID)
                            .SumAsync(p => p.Amount);
                        var approvedReturns = await ApprovedReturnsForSaleAsync(invoiceSale.Id, tenantId);
                        var realOutstanding = InvoiceReceivables.Outstanding(invoiceSale.GrandTotal, actualPaidAmount, approvedReturns);

                        if (realOutstanding <= 0)
                            throw new ArgumentException(approvedReturns > 0
                                ? $"Invoice {invoiceSale.InvoiceNo} has no balance left after approved returns ({approvedReturns:F2} AED). Paid: {actualPaidAmount:F2} AED."
                                : $"Invoice {invoiceSale.InvoiceNo} is already fully paid. Total: {invoiceSale.GrandTotal:F2} AED, Paid: {actualPaidAmount:F2} AED. No more payments allowed.");

                        var totalIncoming = request.Amount + adjustmentAmount;
                        if (totalIncoming > realOutstanding + 0.01m)
                            throw new ArgumentException($"Cash plus adjustment ({totalIncoming:F2} AED) exceeds outstanding balance ({realOutstanding:F2} AED).");

                        if (adjustmentAmount > 0)
                        {
                            var expectedAdj = Math.Round(realOutstanding - request.Amount, 2, MidpointRounding.AwayFromZero);
                            if (Math.Abs(adjustmentAmount - expectedAdj) > 0.01m)
                                throw new ArgumentException($"Settlement adjustment must equal the remaining shortfall ({expectedAdj:F2} AED) after cash received.");
                        }

                        var recentDuplicatePayment = await _context.Payments
                            .Where(p => p.SaleId == request.SaleId.Value && p.Amount == request.Amount && p.TenantId == tenantId
                                && p.Status != PaymentStatus.VOID && p.CreatedAt >= DateTime.UtcNow.AddMinutes(-2))
                            .FirstOrDefaultAsync();
                        if (recentDuplicatePayment != null)
                            throw new ArgumentException($"A payment of {request.Amount:F2} AED was already recorded for invoice {invoiceSale.InvoiceNo} just now, so nothing new was saved. If this is a second payment, enter it again after two minutes.");

                        var validationResult = await _validationService.ValidatePaymentAmountAsync(request.SaleId, request.CustomerId, request.Amount, tenantId);
                        if (!validationResult.IsValid)
                            throw new ArgumentException(string.Join(" ", validationResult.Errors));
                    }
                    else if (request.CustomerId.HasValue)
                    {
                        var validationResult = await _validationService.ValidatePaymentAmountAsync(null, request.CustomerId, request.Amount, tenantId);
                        if (!validationResult.IsValid)
                            throw new ArgumentException(string.Join(" ", validationResult.Errors));
                    }

                    PaymentStatus paymentStatus = request.Mode == "CHEQUE" || request.Mode == "CREDIT"
                        ? PaymentStatus.PENDING
                        : (request.Mode == "CASH" || request.Mode == "ONLINE" ? PaymentStatus.CLEARED : PaymentStatus.PENDING);
                    var paymentMode = Enum.Parse<PaymentMode>(request.Mode);
                    var paymentDate = (request.PaymentDate ?? DateTime.UtcNow).ToUtcKind();
                    await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, paymentDate, invoiceSale?.BranchId);
                    // PaymentDate is the business date (date-only entries are stored at UTC midnight). CreatedAt records
                    // when the payment was entered, so the duplicate-submission window and same-day ordering work for every entry.
                    var recordedAt = DateTime.UtcNow;

                    var payment = new Payment
                    {
                        OwnerId = tenantId,
                        TenantId = tenantId,
                        SaleId = requestedLegacyInvoiceId.HasValue ? null : request.SaleId,
                        LegacyInvoiceId = requestedLegacyInvoiceId,
                        CustomerId = request.CustomerId,
                        Amount = request.Amount,
                        Mode = paymentMode,
                        Reference = requestedLegacyInvoiceId.HasValue
                            ? (string.IsNullOrWhiteSpace(request.Reference)
                                ? $"Starplus invoice {legacyInvoice!.LegacyInvoiceNumber}"
                                : $"{request.Reference.Trim()} (Starplus invoice {legacyInvoice!.LegacyInvoiceNumber})")
                            : request.Reference,
                        Status = paymentStatus,
                        PaymentDate = paymentDate,
                        CreatedBy = userId,
                        CreatedAt = recordedAt,
                        UpdatedAt = recordedAt
                    };
                    if (payment.Reference?.Length > 200) payment.Reference = payment.Reference[..200];
                    _context.Payments.Add(payment);
                    Payment? adjustmentPayment = null;
                    if (adjustmentAmount > 0 && request.SaleId.HasValue && !requestedLegacyInvoiceId.HasValue)
                    {
                        await _context.SaveChangesAsync();
                        adjustmentPayment = new Payment
                        {
                            OwnerId = tenantId,
                            TenantId = tenantId,
                            SaleId = request.SaleId,
                            CustomerId = request.CustomerId,
                            Amount = adjustmentAmount,
                            Mode = PaymentMode.CASH,
                            Reference = request.SettlementAdjustmentReason!.Trim(),
                            Status = PaymentStatus.CLEARED,
                            IsSettlementAdjustment = true,
                            ParentPaymentId = payment.Id,
                            PaymentDate = paymentDate,
                            CreatedBy = userId,
                            CreatedAt = recordedAt,
                            UpdatedAt = recordedAt
                        };
                        _context.Payments.Add(adjustmentPayment);
                    }

                    if (request.SaleId.HasValue && invoiceSale != null)
                    {
                        var pending = new List<Payment> { payment };
                        if (adjustmentPayment != null) pending.Add(adjustmentPayment);
                        await RefreshSalePaymentStateAsync(invoiceSale, tenantId, pending);
                    }
                    else if (requestedLegacyInvoiceId.HasValue && legacyInvoice != null && paymentStatus == PaymentStatus.CLEARED)
                    {
                        // Historical invoices are read-only history; only their outstanding/paid caches change.
                        legacyInvoice.PaidAmount = Math.Round(legacyInvoice.PaidAmount + request.Amount, 2, MidpointRounding.AwayFromZero);
                        legacyInvoice.OutstandingCalculated = Math.Max(0m, legacyInvoice.GrandTotal - legacyInvoice.PaidAmount);
                        // Keep the stored status in step with the balance (it was left at "Pending" after full payment).
                        legacyInvoice.Status = legacyInvoice.OutstandingCalculated <= SalePaymentHelpers.SettlementToleranceAed ? "Paid" : "Partial";
                    }

                    Customer? updatedCustomer = null;
                    if (paymentStatus == PaymentStatus.CLEARED && request.CustomerId.HasValue && !requestedLegacyInvoiceId.HasValue)
                    {
                        var customer = await _context.Customers
                            .FirstOrDefaultAsync(c => c.Id == request.CustomerId.Value && c.TenantId == tenantId);
                        if (customer != null)
                        {
                            // Balance itself is recalculated from stored rows below; only activity is stamped here.
                            customer.LastActivity = DateTime.UtcNow;
                            customer.UpdatedAt = DateTime.UtcNow;
                            updatedCustomer = customer;
                        }
                    }

                    await _context.SaveChangesAsync();
                    if (updatedCustomer != null)
                    {
                        // One source of truth for Balance Due: same formula as edit/void/restore.
                        var recalcCustomerId = updatedCustomer.Id;
                        await new HexaBill.Api.Modules.Customers.CustomerService(_context)
                            .RecalculateCustomerBalanceAsync(recalcCustomerId, tenantId);
                        updatedCustomer = await _context.Customers
                            .FirstOrDefaultAsync(c => c.Id == recalcCustomerId && c.TenantId == tenantId) ?? updatedCustomer;
                    }

                    var auditLog = new AuditLog
                    {
                        OwnerId = tenantId,
                        TenantId = tenantId,
                        UserId = userId,
                        Action = "Payment Created",
                        Details = System.Text.Json.JsonSerializer.Serialize(new
                        {
                            PaymentId = payment.Id,
                            InvoiceId = requestedLegacyInvoiceId.HasValue ? requestedLegacyInvoiceId.Value : request.SaleId,
                            LegacyInvoiceId = requestedLegacyInvoiceId,
                            CustomerId = request.CustomerId,
                            Amount = request.Amount,
                            SettlementAdjustmentAmount = adjustmentAmount,
                            Mode = request.Mode,
                            Status = paymentStatus.ToString(),
                            Reference = payment.Reference,
                            SettlementAdjustmentReason = adjustmentAmount > 0 ? request.SettlementAdjustmentReason : null
                        }),
                        CreatedAt = DateTime.UtcNow
                    };
                    _context.AuditLogs.Add(auditLog);

                    var paymentId = payment.Id;
                    InvoiceSummaryDto? invoiceSummary = invoiceSale != null ? new InvoiceSummaryDto
                    {
                        Id = invoiceSale.Id,
                        InvoiceNo = invoiceSale.InvoiceNo,
                        TotalAmount = invoiceSale.GrandTotal,
                        PaidAmount = invoiceSale.PaidAmount,
                        OutstandingAmount = InvoiceReceivables.Outstanding(invoiceSale.GrandTotal, invoiceSale.PaidAmount, await ApprovedReturnsForSaleAsync(invoiceSale.Id, tenantId)),
                        Status = invoiceSale.PaymentStatus.ToString()
                    } : (legacyInvoice != null ? new InvoiceSummaryDto
                    {
                        Id = legacyInvoice.Id,
                        InvoiceNo = legacyInvoice.LegacyInvoiceNumber,
                        TotalAmount = legacyInvoice.GrandTotal,
                        PaidAmount = legacyInvoice.PaidAmount,
                        OutstandingAmount = Math.Max(0m, legacyInvoice.OutstandingCalculated),
                        Status = legacyInvoice.OutstandingCalculated <= SalePaymentHelpers.SettlementToleranceAed ? "Paid" : "Partial"
                    } : null);
                    var response = new CreatePaymentResponse
                    {
                        Payment = await GetPaymentByIdAsync(paymentId, tenantId) ?? throw new InvalidOperationException("Failed to retrieve payment"),
                        SettlementAdjustment = adjustmentPayment != null
                            ? await GetPaymentByIdAsync(adjustmentPayment.Id, tenantId)
                            : null,
                        Invoice = invoiceSummary,
                        UpdatedInvoices = invoiceSummary != null ? new List<InvoiceSummaryDto> { invoiceSummary } : new List<InvoiceSummaryDto>(),
                        Customer = updatedCustomer != null ? new CustomerSummaryDto
                        {
                            Id = updatedCustomer.Id,
                            Name = updatedCustomer.Name,
                            Balance = updatedCustomer.Balance
                        } : null
                    };
                    RememberPaymentResponse(storedIdempotencyKey, requestHash, response, userId);
                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    return response;
                }
                catch (DbUpdateConcurrencyException ex)
                {
                    try { await transaction.RollbackAsync(); } catch { }
                    throw new InvalidOperationException("Invoice was modified by another user. Please refresh and try again.", ex);
                }
                catch (DbUpdateException ex)
                {
                    try { await transaction.RollbackAsync(); } catch { }
                    var errorMessage = ex.InnerException?.Message ?? ex.Message;
                    throw new InvalidOperationException($"Database error: {errorMessage}", ex);
                }
                catch
                {
                    try { await transaction.RollbackAsync(); } catch { }
                    throw;
                }
            });
        }

        public async Task<bool> UpdatePaymentStatusAsync(int paymentId, PaymentStatus status, int userId, int tenantId)
        {
            if (status == PaymentStatus.VOID)
                return await DeletePaymentAsync(paymentId, userId, tenantId);
            // NpgsqlRetryingExecutionStrategy requires transactions inside CreateExecutionStrategy
            return await _context.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // Add owner filter to the query
                var payment = await GetPaymentForMutationAsync(paymentId, tenantId);
                
                if (payment == null)
                {
                    await transaction.RollbackAsync();
                    return false;
                }

                var oldStatus = payment.Status;
                if (oldStatus == PaymentStatus.VOID && status != PaymentStatus.VOID)
                    throw new ArgumentException("A voided payment cannot be reactivated. Record a new payment with a new request key.");
                await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, payment.PaymentDate, payment.Sale?.BranchId);
                payment.Status = status;
                payment.UpdatedAt = DateTime.UtcNow;

            if (payment.SaleId.HasValue)
            {
                var sale = await _context.Sales.FirstOrDefaultAsync(s => s.Id == payment.SaleId.Value && s.TenantId == tenantId);
                if (sale != null)
                {
                    IEnumerable<int>? omitIds = status is PaymentStatus.VOID or PaymentStatus.RETURNED ? new[] { paymentId } : null;
                    IEnumerable<Payment>? pending = omitIds == null ? new[] { payment } : null;
                    await RefreshSalePaymentStateAsync(sale, tenantId, pending, omitIds);
                }
            }
            if (payment.LegacyInvoiceId.HasValue)
            {
                var legacyInvoice = await LegacyInvoiceForPaymentAsync(payment, tenantId);
                if (legacyInvoice != null)
                    await ReconcileLegacyInvoiceAfterPaymentChangeAsync(
                        legacyInvoice, tenantId, payment,
                        CountsAsLegacyPaid(oldStatus) ? payment.Amount : 0m,
                        CountsAsLegacyPaid(status) ? payment.Amount : 0m);
            }

            // CRITICAL FIX: Handle status changes correctly
            // Since CreatePaymentAsync updates Sale.PaidAmount for ALL payment types (including PENDING),
            // but only updates Customer.Balance for CLEARED payments, we need to handle transitions carefully:
            // - PENDING → CLEARED: Only update Customer.Balance (PaidAmount already added)
            // - PENDING → VOID: Reverse PaidAmount only (Balance was never affected)
            // - CLEARED → VOID/RETURNED: Reverse both PaidAmount and Balance
            // - CLEARED → PENDING: Reverse Balance only (keep PaidAmount)

            // Persist payment status and sale paid state before balance aggregates query the database.
            await _context.SaveChangesAsync();

            if (oldStatus == PaymentStatus.PENDING && status == PaymentStatus.CLEARED)
            {
                if (payment.CustomerId.HasValue && !payment.LegacyInvoiceId.HasValue)
                    await _balanceService.RecalculateCustomerBalanceAsync(payment.CustomerId.Value, tenantId);
            }
            else if ((status == PaymentStatus.VOID || status == PaymentStatus.RETURNED) && oldStatus != PaymentStatus.VOID)
            {
                _logger.LogInformation("Payment status change {OldStatus} to {NewStatus} for payment {PaymentId}; reversing effects", oldStatus, status, paymentId);
                if (payment.CustomerId.HasValue && !payment.LegacyInvoiceId.HasValue)
                    await _balanceService.RecalculateCustomerBalanceAsync(payment.CustomerId.Value, tenantId);
            }
            else if (oldStatus == PaymentStatus.CLEARED && status == PaymentStatus.PENDING)
            {
                _logger.LogInformation("Payment status change CLEARED to PENDING for payment {PaymentId}", paymentId);
                if (payment.CustomerId.HasValue && !payment.LegacyInvoiceId.HasValue)
                    await _balanceService.RecalculateCustomerBalanceAsync(payment.CustomerId.Value, tenantId);
            }

            // Create audit log
            var auditLog = new AuditLog
            {
                OwnerId = tenantId, // CRITICAL: Set legacy OwnerId
                TenantId = tenantId, // CRITICAL: Set new TenantId
                UserId = userId,
                Action = "Payment Status Updated",
                Details = System.Text.Json.JsonSerializer.Serialize(new
                {
                    PaymentId = paymentId,
                    OldStatus = oldStatus.ToString(),
                    NewStatus = status.ToString(),
                    payment.Amount,
                    payment.SaleId,
                    payment.LegacyInvoiceId
                }),
                CreatedAt = DateTime.UtcNow
            };

                _context.AuditLogs.Add(auditLog);
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return true;
            }
            catch (Exception ex)
            {
                try { await transaction.RollbackAsync(); } catch { }
                _logger.LogError(ex, "Error updating payment status");
                throw;
            }
            });
        }

        public async Task<PaymentDto?> UpdatePaymentAsync(int paymentId, UpdatePaymentRequest request, int userId, int tenantId, bool allowVoided = false)
        {
            // NpgsqlRetryingExecutionStrategy requires transactions inside CreateExecutionStrategy
            return await _context.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // Add owner filter
                var payment = await GetPaymentForMutationAsync(paymentId, tenantId);
                
                if (payment == null)
                {
                    await transaction.RollbackAsync();
                    return null;
                }

            var oldAmount = payment.Amount;
            var oldStatus = payment.Status;
            // Admin recovery may edit a cancelled payment and re-apply it. Managers keep the history lock.
            if (oldStatus == PaymentStatus.VOID && !allowVoided)
                throw new ArgumentException("A cancelled payment cannot be edited. An Admin can restore it from the payments list.");
            var wasCleared = CountsAsLegacyPaid(oldStatus);
            var oldSaleId = payment.SaleId;
            var oldInvoiceNo = payment.Sale?.InvoiceNo;
            var oldLegacyInvoiceId = payment.LegacyInvoiceId;
            var oldMode = payment.Mode;
            var oldPaymentDate = payment.PaymentDate;
            var oldReference = payment.Reference;
            var oldLegacyInvoice = await LegacyInvoiceForPaymentAsync(payment, tenantId);

            // Reverse Customer.Balance only if old status was CLEARED (balance uses CLEARED only).
            // Historical Starplus payments never touch the live customer balance.
            if (wasCleared && !payment.LegacyInvoiceId.HasValue && payment.CustomerId.HasValue)
            {
                var customer = await _context.Customers
                    .FirstOrDefaultAsync(c => c.Id == payment.CustomerId.Value && c.TenantId == tenantId);
                if (customer != null)
                    customer.Balance += oldAmount;
            }

            // Update payment fields
            if (request.Amount.HasValue && request.Amount.Value > 0)
                    payment.Amount = request.Amount.Value;

            if (!string.IsNullOrEmpty(request.Mode))
            {
                if (Enum.TryParse<PaymentMode>(request.Mode, out var mode))
                        payment.Mode = mode;
            }

            if (request.Reference != null)
                    payment.Reference = request.Reference;

            if (request.PaymentDate.HasValue)
                    payment.PaymentDate = request.PaymentDate.Value.ToUtcKind();

            payment.UpdatedAt = DateTime.UtcNow;

            // Determine the new status. Admin recovery may set it explicitly; otherwise it follows the mode.
            if (allowVoided && !string.IsNullOrWhiteSpace(request.Status))
            {
                if (!Enum.TryParse<PaymentStatus>(request.Status.Trim(), true, out var requestedStatus) ||
                    !Enum.IsDefined(requestedStatus) || requestedStatus == PaymentStatus.VOID)
                    throw new ArgumentException("Choose Pending, Cleared, Completed or Returned as the payment status.");
                payment.Status = requestedStatus;
            }
            else if (!string.IsNullOrEmpty(request.Mode) &&
                     !string.Equals(request.Mode, oldMode.ToString(), StringComparison.OrdinalIgnoreCase))
            {
                // Only a mode CHANGE re-derives the status. Re-sending the same mode while
                // correcting an amount must not flip a settled CREDIT row back to PENDING.
                if (request.Mode == "CHEQUE" || request.Mode == "CREDIT")
                        payment.Status = PaymentStatus.PENDING;
                else if (request.Mode == "CASH" || request.Mode == "ONLINE")
                        payment.Status = PaymentStatus.CLEARED;
            }
            else if (oldStatus == PaymentStatus.VOID)
            {
                // Re-applying a cancelled payment without an explicit status restores it as settled.
                payment.Status = PaymentStatus.CLEARED;
            }
            // Otherwise keep the recorded status: editing 530.00 -> 30.00 on a CLEARED row stays CLEARED.

            // Optional invoice reassignment (entire payment moves to new sale or on-account)
            string? newInvoiceNo = oldInvoiceNo;
            if (request.ReassignSale)
            {
                if (request.SaleId.HasValue)
                {
                    var newSale = await _context.Sales
                        .FirstOrDefaultAsync(s => s.Id == request.SaleId.Value && s.TenantId == tenantId);
                    if (newSale == null)
                        throw new ArgumentException("Target invoice not found.");
                    if (payment.CustomerId.HasValue && newSale.CustomerId != payment.CustomerId.Value)
                        throw new ArgumentException("Invoice belongs to a different customer.");
                    payment.SaleId = newSale.Id;
                    newInvoiceNo = newSale.InvoiceNo;
                }
                else
                {
                    payment.SaleId = null;
                    newInvoiceNo = null;
                }
                // A live invoice replaces the historical link instead of keeping both.
                payment.LegacyInvoiceId = null;
            }

            var newLegacyInvoice = await LegacyInvoiceForPaymentAsync(payment, tenantId);
            if (oldLegacyInvoice != null || newLegacyInvoice != null)
            {
                var oldLegacyEffect = oldLegacyInvoice != null && CountsAsLegacyPaid(oldStatus) ? oldAmount : 0m;
                var newLegacyEffect = newLegacyInvoice != null && CountsAsLegacyPaid(payment.Status) ? payment.Amount : 0m;
                if (oldLegacyInvoice != null && oldLegacyInvoice.Id != newLegacyInvoice?.Id)
                    await ReconcileLegacyInvoiceAfterPaymentChangeAsync(oldLegacyInvoice, tenantId, payment, oldLegacyEffect, 0m);
                if (newLegacyInvoice != null)
                    await ReconcileLegacyInvoiceAfterPaymentChangeAsync(
                        newLegacyInvoice, tenantId, payment,
                        oldLegacyInvoice?.Id == newLegacyInvoice.Id ? oldLegacyEffect : 0m,
                        newLegacyEffect);
            }

            // Re-opening a cancelled parent through Edit must also return the settlement adjustment
            // that was voided with it, otherwise the invoice would stay short by that amount.
            var restoredAdjustments = new List<Payment>();
            if (oldStatus == PaymentStatus.VOID && CountsAsLegacyPaid(payment.Status) &&
                !payment.IsSettlementAdjustment && oldSaleId == payment.SaleId)
            {
                restoredAdjustments = await _context.Payments
                    .Where(p => p.TenantId == tenantId && p.IsSettlementAdjustment &&
                        p.ParentPaymentId == paymentId && p.Status == PaymentStatus.VOID)
                    .ToListAsync();
                foreach (var adjustment in restoredAdjustments)
                {
                    adjustment.Status = PaymentStatus.CLEARED;
                    adjustment.UpdatedAt = DateTime.UtcNow;
                }
            }

            var targetSaleForClose = payment.SaleId.HasValue
                ? await _context.Sales.FirstOrDefaultAsync(s => s.Id == payment.SaleId.Value && s.TenantId == tenantId)
                : null;
            await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, new[]
            {
                (payment.PaymentDate, payment.Sale?.BranchId),
                (payment.PaymentDate, targetSaleForClose?.BranchId)
            });

            var newAmount = payment.Amount;
            var newStatus = payment.Status;
            var isNowCleared = CountsAsLegacyPaid(newStatus);
            const decimal overpayEpsilon = 0.05m;

            if (oldSaleId.HasValue && oldSaleId != payment.SaleId)
            {
                var oldSale = await _context.Sales
                    .FirstOrDefaultAsync(s => s.Id == oldSaleId.Value && s.TenantId == tenantId);
                if (oldSale != null)
                {
                    await RefreshSalePaymentStateAsync(oldSale, tenantId, omitPaymentIds: new[] { paymentId });
                    _logger.LogInformation("UpdatePayment: Old sale {InvoiceNo} PaidAmount now {PaidAmount}", oldSale.InvoiceNo, oldSale.PaidAmount);
                }
            }

            if (payment.SaleId.HasValue)
            {
                var sale = await _context.Sales
                    .FirstOrDefaultAsync(s => s.Id == payment.SaleId.Value && s.TenantId == tenantId);
                if (sale != null)
                {
                    if (isNowCleared && !payment.IsSettlementAdjustment)
                    {
                        var otherCash = await _context.Payments
                            .Where(p => p.SaleId == sale.Id && p.TenantId == tenantId && p.Status == PaymentStatus.CLEARED
                                && p.Id != paymentId && !p.IsSettlementAdjustment)
                            .SumAsync(p => p.Amount);
                        var otherAdj = await _context.Payments
                            .Where(p => p.SaleId == sale.Id && p.TenantId == tenantId && p.Status == PaymentStatus.CLEARED
                                && p.Id != paymentId && p.IsSettlementAdjustment)
                            .SumAsync(p => p.Amount);
                        otherAdj += restoredAdjustments.Where(p => p.SaleId == sale.Id).Sum(p => p.Amount);
                        var (proposedPaid, _, _) = SalePaymentHelpers.ComputeSalePaymentStateFromClearedAndAdjustments(
                            otherCash + newAmount, otherAdj, sale.GrandTotal, null);
                        if (proposedPaid > sale.GrandTotal + overpayEpsilon)
                        {
                            throw new ArgumentException(
                                $"Payment would overpay invoice {sale.InvoiceNo}. Invoice total: {sale.GrandTotal:F2}, other cleared cash: {otherCash:F2}, this payment: {newAmount:F2}.");
                        }
                    }

                    var pendingForSale = new List<Payment> { payment };
                    pendingForSale.AddRange(restoredAdjustments.Where(p => p.SaleId == sale.Id));
                    await RefreshSalePaymentStateAsync(sale, tenantId, pending: pendingForSale);
                    _logger.LogInformation("UpdatePayment: Sale {InvoiceNo} PaidAmount now {PaidAmount}", sale.InvoiceNo, sale.PaidAmount);
                }
            }
            if (isNowCleared && !payment.LegacyInvoiceId.HasValue && payment.CustomerId.HasValue)
            {
                var customer = await _context.Customers
                    .FirstOrDefaultAsync(c => c.Id == payment.CustomerId.Value && c.TenantId == tenantId);
                if (customer != null)
                {
                    customer.Balance -= newAmount;
                    customer.LastActivity = DateTime.UtcNow;
                    customer.UpdatedAt = DateTime.UtcNow;
                }
            }

            // Create audit log only when UserId is a valid FK (avoids 500 on save for some admin sessions)
            var userExists = await _context.Users.AsNoTracking().AnyAsync(u => u.Id == userId);
            if (userExists)
            {
                var auditLog = new AuditLog
                {
                    OwnerId = tenantId,
                    TenantId = tenantId,
                    UserId = userId,
                    Action = "Payment Updated",
                    Details = System.Text.Json.JsonSerializer.Serialize(new
                    {
                        PaymentId = paymentId,
                        OldAmount = oldAmount,
                        NewAmount = newAmount,
                        OldStatus = oldStatus.ToString(),
                        NewStatus = newStatus.ToString(),
                        OldMode = oldMode.ToString(),
                        NewMode = payment.Mode.ToString(),
                        OldPaymentDate = oldPaymentDate,
                        NewPaymentDate = payment.PaymentDate,
                        OldReference = oldReference,
                        NewReference = payment.Reference,
                        ReassignSale = request.ReassignSale,
                        OldSaleId = oldSaleId,
                        NewSaleId = payment.SaleId,
                        OldInvoiceNo = oldInvoiceNo,
                        NewInvoiceNo = newInvoiceNo,
                        OldLegacyInvoiceId = oldLegacyInvoiceId,
                        NewLegacyInvoiceId = payment.LegacyInvoiceId,
                        RestoredAdjustmentIds = restoredAdjustments.Select(p => p.Id).ToArray(),
                        Note = request.Note
                    }),
                    CreatedAt = DateTime.UtcNow
                };
                _context.AuditLogs.Add(auditLog);
            }
            else
            {
                _logger.LogWarning("UpdatePayment: skip AuditLog — UserId {UserId} not found", userId);
            }

                // Aggregate queries read stored rows, not tracked edits. Persist the edited
                // payment first; both saves remain inside this transaction.
                await _context.SaveChangesAsync();
                if (payment.CustomerId.HasValue)
                {
                    var customerService = new HexaBill.Api.Modules.Customers.CustomerService(_context);
                    var customer = await _context.Customers
                        .FirstOrDefaultAsync(c => c.Id == payment.CustomerId.Value && c.TenantId == tenantId);
                    if (customer != null)
                    {
                        await customerService.RecalculateCustomerBalanceAsync(payment.CustomerId.Value, tenantId);
                        _logger.LogInformation("Customer balance recalculated after payment update. CustomerId {CustomerId} NewBalance {Balance}", customer.Id, customer.Balance);
                    }
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // PAY-1: the edit is committed. A failing read-back must never turn a saved edit into an error
                // (the browser would show "failed" and the user would re-enter it).
                try
                {
                    return await GetPaymentByIdAsync(paymentId, tenantId);
                }
                catch (Exception readEx)
                {
                    _logger.LogWarning(readEx, "Payment {PaymentId} updated and committed; read-back failed, returning the saved values", paymentId);
                    return new PaymentDto
                    {
                        Id = payment.Id, SaleId = payment.SaleId, CustomerId = payment.CustomerId, Amount = payment.Amount,
                        Mode = payment.Mode.ToString(), Reference = payment.Reference, Status = payment.Status.ToString(),
                        PaymentDate = payment.PaymentDate
                    };
                }
            }
            catch (ArgumentException)
            {
                try { await transaction.RollbackAsync(); } catch { }
                throw;
            }
            catch (Exception ex)
            {
                try { await transaction.RollbackAsync(); } catch { }
                _logger.LogError(ex, "Error updating payment");
                throw;
            }
            });
        }

        // Called inside a transaction. Match creation's sale-first lock order, then reload
        // the payment under its own lock so a waiting edit/void sees the committed status.
        private async Task<Payment?> GetPaymentForMutationAsync(int paymentId, int tenantId)
        {
            IQueryable<Payment> query = _context.Payments;
            if (_context.Database.IsNpgsql())
            {
                var identity = await _context.Payments.AsNoTracking()
                    .Where(p => p.Id == paymentId && p.TenantId == tenantId)
                    .Select(p => new { p.SaleId, p.CustomerId, p.LegacyInvoiceId }).FirstOrDefaultAsync();
                if (identity == null) return null;
                if (identity.SaleId.HasValue)
                    await _context.Sales.FromSqlInterpolated($"SELECT * FROM \"Sales\" WHERE \"Id\" = {identity.SaleId.Value} AND \"TenantId\" = {tenantId} FOR UPDATE")
                        .FirstOrDefaultAsync();
                if (identity.CustomerId.HasValue)
                    await _context.Customers.FromSqlInterpolated($"SELECT * FROM \"Customers\" WHERE \"Id\" = {identity.CustomerId.Value} AND \"TenantId\" = {tenantId} FOR UPDATE")
                        .FirstOrDefaultAsync();
                if (identity.LegacyInvoiceId.HasValue)
                    await _context.LegacyInvoices.FromSqlInterpolated($"SELECT * FROM \"LegacyInvoices\" WHERE \"Id\" = {identity.LegacyInvoiceId.Value} AND \"TenantId\" = {tenantId} FOR UPDATE")
                        .FirstOrDefaultAsync();
                query = _context.Payments.FromSqlInterpolated($"SELECT * FROM \"Payments\" WHERE \"Id\" = {paymentId} AND \"TenantId\" = {tenantId} FOR UPDATE");
            }
            return await query.Where(p => p.Id == paymentId && p.TenantId == tenantId)
                .Include(p => p.Sale).Include(p => p.Customer).FirstOrDefaultAsync();
        }

        /// <summary>Legacy DELETE contract: void the posted payment without erasing its history.</summary>
        public async Task<bool> DeletePaymentAsync(int paymentId, int userId, int tenantId)
        {
            return await _context.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                await using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    var payment = await GetPaymentForMutationAsync(paymentId, tenantId);
                    if (payment == null) return false;
                    if (payment.Status == PaymentStatus.VOID) return true;
                    await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, payment.PaymentDate, payment.Sale?.BranchId);

                    var affected = new List<Payment> { payment };
                    if (!payment.IsSettlementAdjustment)
                    {
                        var paired = await _context.Payments
                            .Where(p => p.TenantId == tenantId && p.IsSettlementAdjustment
                                && p.ParentPaymentId == paymentId && p.Status != PaymentStatus.VOID)
                            .ToListAsync();
                        affected.AddRange(paired);
                        // Timing/amount proximity is not evidence that an adjustment belongs to this payment.
                        // Legacy unlinked adjustments require an explicit, separately reviewed correction.
                    }
                    var oldStatus = payment.Status;
                    var now = DateTime.UtcNow;
                    foreach (var row in affected)
                    {
                        row.Status = PaymentStatus.VOID;
                        row.UpdatedAt = now;
                    }
                    if (payment.SaleId.HasValue)
                    {
                        var sale = await _context.Sales
                            .FirstOrDefaultAsync(s => s.Id == payment.SaleId && s.TenantId == tenantId);
                        if (sale != null)
                            await RefreshSalePaymentStateAsync(sale, tenantId,
                                omitPaymentIds: affected.Select(p => p.Id).ToList());
                    }
                    if (payment.LegacyInvoiceId.HasValue)
                    {
                        var legacyInvoice = await LegacyInvoiceForPaymentAsync(payment, tenantId);
                        if (legacyInvoice != null)
                            await ReconcileLegacyInvoiceAfterPaymentChangeAsync(
                                legacyInvoice, tenantId, payment,
                                CountsAsLegacyPaid(oldStatus) ? payment.Amount : 0m, 0m);
                    }
                    _context.AuditLogs.Add(new AuditLog
                    {
                        OwnerId = tenantId, TenantId = tenantId, UserId = userId,
                        Action = "Payment Voided",
                        Details = System.Text.Json.JsonSerializer.Serialize(new
                        {
                            PaymentId = paymentId, OriginalStatus = oldStatus.ToString(), NewStatus = PaymentStatus.VOID.ToString(),
                            payment.Amount, payment.SaleId, payment.LegacyInvoiceId, payment.CustomerId,
                            LinkedAdjustmentIds = affected.Skip(1).Select(p => p.Id).ToArray()
                        }),
                        CreatedAt = now
                    });
                    // Keep idempotency records and original amounts/references for delayed retries and audit.
                    // Persist VOID before the balance aggregate reads the database in this transaction.
                    await _context.SaveChangesAsync();
                    if (payment.CustomerId.HasValue)
                        await new HexaBill.Api.Modules.Customers.CustomerService(_context)
                            .RecalculateCustomerBalanceAsync(payment.CustomerId.Value, tenantId);
                    await transaction.CommitAsync();
                    return true;
                }
                catch
                {
                    await transaction.RollbackAsync();
                    throw;
                }
            });
        }

        /// <summary>
        /// Admin recovery: re-applies a cancelled (VOID) payment as settled, restores its linked settlement
        /// adjustment, and recalculates the linked invoice and customer balance inside one transaction.
        /// The historical invoice cache is source-aware, so restoring a payment that was already counted
        /// (a void that left PaidAmount untouched) never double-counts it.
        /// </summary>
        public async Task<PaymentDto?> RestorePaymentAsync(int paymentId, int userId, int tenantId, string? note = null)
        {
            if (!string.IsNullOrWhiteSpace(note) && note.Trim().Length > 500)
                throw new ArgumentException("The restore note must be 500 characters or fewer.");
            return await _context.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                await using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    var payment = await GetPaymentForMutationAsync(paymentId, tenantId);
                    if (payment == null) return null;
                    if (payment.Status != PaymentStatus.VOID)
                    {
                        // Already active: return the current row so a double-click cannot post twice.
                        await transaction.RollbackAsync();
                        return await GetPaymentByIdAsync(paymentId, tenantId);
                    }
                    if (payment.IsSettlementAdjustment)
                        throw new ArgumentException("Restore the main payment; its settlement adjustment returns with it.");

                    await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, payment.PaymentDate, payment.Sale?.BranchId);
                    var legacyInvoice = await LegacyInvoiceForPaymentAsync(payment, tenantId);
                    var now = DateTime.UtcNow;

                    var linkedAdjustments = await _context.Payments
                        .Where(p => p.TenantId == tenantId && p.IsSettlementAdjustment &&
                            p.ParentPaymentId == paymentId && p.Status == PaymentStatus.VOID)
                        .ToListAsync();
                    payment.Status = PaymentStatus.CLEARED;
                    payment.UpdatedAt = now;
                    foreach (var adjustment in linkedAdjustments)
                    {
                        adjustment.Status = PaymentStatus.CLEARED;
                        adjustment.UpdatedAt = now;
                    }

                    if (payment.SaleId.HasValue)
                    {
                        var sale = await _context.Sales
                            .FirstOrDefaultAsync(s => s.Id == payment.SaleId && s.TenantId == tenantId);
                        if (sale != null)
                        {
                            var pending = new List<Payment> { payment };
                            pending.AddRange(linkedAdjustments.Where(p => p.SaleId == sale.Id));
                            await RefreshSalePaymentStateAsync(sale, tenantId, pending);
                        }
                    }
                    if (legacyInvoice != null)
                        await ReconcileLegacyInvoiceAfterPaymentChangeAsync(
                            legacyInvoice, tenantId, payment, 0m, CountsAsLegacyPaid(payment.Status) ? payment.Amount : 0m);

                    _context.AuditLogs.Add(new AuditLog
                    {
                        OwnerId = tenantId, TenantId = tenantId, UserId = userId,
                        Action = "Payment Restored",
                        Details = System.Text.Json.JsonSerializer.Serialize(new
                        {
                            PaymentId = paymentId,
                            PreviousStatus = PaymentStatus.VOID.ToString(),
                            NewStatus = PaymentStatus.CLEARED.ToString(),
                            payment.Amount,
                            payment.Mode,
                            payment.PaymentDate,
                            payment.SaleId,
                            payment.LegacyInvoiceId,
                            payment.CustomerId,
                            LinkedAdjustmentIds = linkedAdjustments.Select(p => p.Id).ToArray(),
                            Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim()
                        }),
                        CreatedAt = now
                    });

                    await _context.SaveChangesAsync();
                    if (payment.CustomerId.HasValue && !payment.LegacyInvoiceId.HasValue)
                        await new HexaBill.Api.Modules.Customers.CustomerService(_context)
                            .RecalculateCustomerBalanceAsync(payment.CustomerId.Value, tenantId);
                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    return await GetPaymentByIdAsync(paymentId, tenantId);
                }
                catch
                {
                    try { await transaction.RollbackAsync(); } catch { }
                    throw;
                }
            });
        }

        public async Task<List<Models.OutstandingInvoiceDto>> GetOutstandingInvoicesAsync(int customerId, int tenantId)
        {
            var approved = InvoiceReceivables.ApprovedReturns(_context, tenantId);
            var rows = await _context.Sales
                .Where(s => s.CustomerId == customerId && s.TenantId == tenantId && !s.IsDeleted)
                .Where(s => s.PaymentStatus == SalePaymentStatus.Pending || s.PaymentStatus == SalePaymentStatus.Partial)
                .Select(s => new
                {
                    s.Id,
                    s.InvoiceNo,
                    s.InvoiceDate,
                    s.GrandTotal,
                    s.PaidAmount,
                    s.PaymentStatus,
                    Returned = approved.Where(r => r.SaleId == s.Id).Sum(r => (decimal?)r.GrandTotal) ?? 0m
                })
                .ToListAsync();

            var list = rows
                .Select(s => new Models.OutstandingInvoiceDto
                {
                    Id = s.Id,
                    InvoiceNo = s.InvoiceNo,
                    InvoiceDate = s.InvoiceDate,
                    GrandTotal = s.GrandTotal,
                    PaidAmount = s.PaidAmount,
                    BalanceAmount = InvoiceReceivables.Outstanding(s.GrandTotal, s.PaidAmount, s.Returned),
                    PaymentStatus = s.PaymentStatus.ToString(),
                    DaysOverdue = (int)(DateTime.UtcNow - s.InvoiceDate).TotalDays,
                    IsLegacy = false
                })
                .Where(s => s.BalanceAmount > SalePaymentHelpers.SettlementToleranceAed)
                .ToList();

            // Include pending legacy invoices for mapped customer
            var legacyPending = await _context.LegacyInvoices
                .AsNoTracking()
                .Where(i => i.TenantId == tenantId && !i.IsDeleted &&
                           i.DestinationCustomerId == customerId &&
                           i.OutstandingCalculated > SalePaymentHelpers.SettlementToleranceAed)
                .OrderBy(i => i.InvoiceDate)
                .ToListAsync();

            foreach (var leg in legacyPending)
            {
                var dueDate = leg.DueDate ?? leg.InvoiceDate.AddDays(30);
                var daysOverdue = dueDate < DateTime.Today ? (DateTime.Today - dueDate).Days : 0;
                // IMPORTANT: negative Id signals legacy invoice to callers (avoids Sale/LegacyInvoice ID collision)
                list.Add(new Models.OutstandingInvoiceDto
                {
                    Id = -leg.Id,
                    CustomerId = customerId,
                    InvoiceNo = leg.LegacyInvoiceNumber,
                    InvoiceDate = leg.InvoiceDate,
                    GrandTotal = leg.GrandTotal,
                    PaidAmount = leg.PaidAmount,
                    BalanceAmount = leg.OutstandingCalculated,
                    PaymentStatus = leg.PaidAmount > 0 ? "Partial" : "Pending",
                    DaysOverdue = daysOverdue,
                    IsLegacy = true,
                    LegacyInvoiceId = leg.Id
                });
            }

            return list.OrderBy(s => s.InvoiceDate).ToList();
        }

        public async Task<InvoiceAmountDto> GetInvoiceAmountAsync(int invoiceId, int tenantId)
        {
            var sale = await _context.Sales
                .Where(s => s.Id == invoiceId && s.TenantId == tenantId && !s.IsDeleted)
                .FirstOrDefaultAsync();
            
            if (sale == null)
                throw new ArgumentException("Invoice not found");

            var returned = await ApprovedReturnsForSaleAsync(sale.Id, tenantId);
            return new InvoiceAmountDto
            {
                Id = sale.Id,
                InvoiceNo = sale.InvoiceNo,
                TotalAmount = sale.GrandTotal,
                PaidAmount = sale.PaidAmount,
                OutstandingAmount = InvoiceReceivables.Outstanding(sale.GrandTotal, sale.PaidAmount, returned),
                Status = sale.PaymentStatus.ToString()
            };
        }

        private async Task<decimal> ApprovedReturnsForSaleAsync(int saleId, int tenantId) =>
            await InvoiceReceivables.ApprovedReturns(_context, tenantId)
                .Where(r => r.SaleId == saleId)
                .SumAsync(r => (decimal?)r.GrandTotal) ?? 0m;

        public async Task<CreatePaymentResponse> AllocatePaymentAsync(AllocatePaymentRequest request, int userId, int tenantId, string? idempotencyKey = null)
        {
            if (request.Amount <= 0)
                throw new ArgumentException("Payment amount must be greater than zero");
            if (request.Amount != Math.Round(request.Amount, 2, MidpointRounding.AwayFromZero))
                throw new ArgumentException("Payment amount must have no more than two decimal places.");

            if (!request.CustomerId.HasValue)
                throw new ArgumentException("Customer ID is required");

            if (request.Allocations == null || request.Allocations.Count == 0 || request.Allocations.Count > 500)
                throw new ArgumentException("Select between 1 and 500 invoice allocations.");
            if (request.Allocations.Any(a => a.InvoiceId == 0 || a.Amount <= 0))
                throw new ArgumentException("Every allocation requires an invoice and a positive amount.");
            if (request.Allocations.Any(a => a.Amount != Math.Round(a.Amount, 2, MidpointRounding.AwayFromZero)))
                throw new ArgumentException("Invoice allocation amounts must have no more than two decimal places.");
            if (request.Allocations.Select(a => a.InvoiceId).Distinct().Count() != request.Allocations.Count)
                throw new ArgumentException("Select each invoice once and combine its allocated amount.");

            var storedIdempotencyKey = ScopedPaymentKey(idempotencyKey, tenantId);
            var requestHash = PaymentRequestHash("allocate", request);

            return await _context.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var replay = await ReplayPaymentAsync(storedIdempotencyKey, idempotencyKey, requestHash, tenantId);
                if (replay != null) return replay;
                var customer = await _context.Customers
                    .FirstOrDefaultAsync(c => c.Id == request.CustomerId.Value && c.TenantId == tenantId);
                if (customer == null)
                    throw new ArgumentException("Customer not found");

                // Lock before reading outstanding amounts. Creation/edit/void also take
                // the invoice row lock, so a waiting allocation sees their committed state.
                // Stable ID order prevents two multi-invoice allocations taking opposite locks.
                if (_context.Database.IsNpgsql())
                {
                        // Only lock live Sales rows; legacy invoices (negative IDs) are read-only history.
                foreach (var invoiceId in request.Allocations.Select(a => a.InvoiceId).Where(id => id > 0).OrderBy(id => id))
                    {
                        await _context.Database.ExecuteSqlInterpolatedAsync(
                            $"SELECT \"Id\" FROM \"Sales\" WHERE \"Id\" = {invoiceId} AND \"TenantId\" = {tenantId} AND \"CustomerId\" = {request.CustomerId.Value} AND NOT \"IsDeleted\" FOR UPDATE");
                    }
                }

                // Get outstanding invoices ordered by date (oldest first)
                var outstandingInvoices = await GetOutstandingInvoicesAsync(request.CustomerId.Value, tenantId);
                outstandingInvoices = outstandingInvoices.OrderBy(i => i.InvoiceDate).ToList();
                var paymentDate = (request.PaymentDate ?? DateTime.UtcNow).ToUtcKind();
                var allocationInvoiceIds = (request.Allocations ?? new List<AllocationItem>())
                    .Where(a => a.Amount > 0 && a.InvoiceId > 0 && outstandingInvoices.Any(i => i.Id == a.InvoiceId))
                    .Select(a => a.InvoiceId).Distinct().ToList();
                var allocationSales = allocationInvoiceIds.Count == 0
                    ? new List<Sale>()
                    : await _context.Sales.Where(s => allocationInvoiceIds.Contains(s.Id) && s.TenantId == tenantId).ToListAsync();
                var allocationScopes = allocationSales.Select(s => (paymentDate, s.BranchId)).ToList();
                await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, allocationScopes);

                decimal remainingAmount = request.Amount;
                var allocatedPayments = new List<Payment>();

                // Allocate to invoices
                foreach (var allocation in request.Allocations ?? new List<AllocationItem>())
                {
                    if (remainingAmount <= 0) break;

                    var invoice = outstandingInvoices.FirstOrDefault(i => i.Id == allocation.InvoiceId);
                    if (invoice == null) continue;

                    var allocationAmount = Math.Min(allocation.Amount, Math.Min(remainingAmount, invoice.BalanceAmount));

                    if (allocationAmount <= 0) continue;

                    // Determine payment status
                    PaymentStatus paymentStatus;
                    if (request.Mode == "CHEQUE")
                        paymentStatus = PaymentStatus.PENDING;
                    else if (request.Mode == "CASH" || request.Mode == "ONLINE")
                        paymentStatus = PaymentStatus.CLEARED;
                    else
                        paymentStatus = PaymentStatus.PENDING;

                    // Create payment - use raw SQL to insert both old and new columns during transition
                    var modeValue = request.Mode;
                    var statusValue = paymentStatus.ToString();
                    var methodValue = modeValue; // Sync old Method column
                    var chequeStatusValue = paymentStatus switch
                    {
                        PaymentStatus.PENDING => "Pending",
                        PaymentStatus.CLEARED => "Cleared",
                        PaymentStatus.RETURNED => "Returned",
                        PaymentStatus.VOID => "Cleared",
                        _ => "Pending"
                    };

                    // HISTORICAL INVOICE CONVENTION: negative InvoiceId means legacy Starplus invoice.
                    // For legacy: SaleId = null, LegacyInvoiceId = abs(id). For live: SaleId = id, LegacyInvoiceId = null.
                    var isLegacyInvoice = allocation.InvoiceId < 0;
                    var legacyInvoiceRef = isLegacyInvoice ? (int?)-allocation.InvoiceId : null;
                    var saleInvoiceRef = isLegacyInvoice ? null : (int?)allocation.InvoiceId;
                    var paymentRef = isLegacyInvoice
                        ? (string.IsNullOrWhiteSpace(request.Reference)
                            ? $"Starplus invoice {invoice.InvoiceNo}"
                            : $"{request.Reference.Trim()} (Starplus invoice {invoice.InvoiceNo})")
                        : request.Reference;
                    // Create payment using EF Core (will handle Mode/Status columns)
                    var payment = new Payment
                    {
                        OwnerId = tenantId, // CRITICAL: Set legacy OwnerId
                        TenantId = tenantId, // CRITICAL: Set new TenantId
                        SaleId = saleInvoiceRef,
                        LegacyInvoiceId = legacyInvoiceRef,
                        CustomerId = request.CustomerId.Value,
                        Amount = Math.Round(allocationAmount, 2, MidpointRounding.AwayFromZero),
                        Mode = Enum.Parse<PaymentMode>(modeValue),
                        Reference = paymentRef?.Length > 200 ? paymentRef[..200] : paymentRef,
                        Status = paymentStatus,
                        PaymentDate = paymentDate,
                        CreatedBy = userId,
                        CreatedAt = DateTime.UtcNow
                    };

                    _context.Payments.Add(payment);
                    await _context.SaveChangesAsync(); // Save to get ID
                    
                    allocatedPayments.Add(payment);

                    // Update invoice if payment is cleared (skip for legacy invoices — they are read-only history)
                    if (paymentStatus == PaymentStatus.CLEARED && !isLegacyInvoice)
                    {
                        var sale = await _context.Sales
                            .FirstOrDefaultAsync(s => s.Id == allocation.InvoiceId && s.TenantId == tenantId);
                        if (sale != null)
                        {
                            await RefreshSalePaymentStateAsync(sale, tenantId);
                        }
                    }
                    else if (paymentStatus == PaymentStatus.CLEARED && isLegacyInvoice && legacyInvoiceRef.HasValue)
                    {
                        // Update the legacy invoice's OutstandingCalculated to reflect this payment
                        var legInv = await _context.LegacyInvoices.FirstOrDefaultAsync(i => i.Id == legacyInvoiceRef.Value && i.TenantId == tenantId);
                        if (legInv != null)
                        {
                            legInv.PaidAmount = legInv.PaidAmount + Math.Round(allocationAmount, 2, MidpointRounding.AwayFromZero);
                            legInv.OutstandingCalculated = Math.Max(0, legInv.GrandTotal - legInv.PaidAmount);
                            legInv.Status = legInv.OutstandingCalculated <= SalePaymentHelpers.SettlementToleranceAed ? "Paid" : "Partial";
                        }
                    }

                    remainingAmount -= allocationAmount;
                }

                if (allocatedPayments.Count == 0)
                    throw new InvalidOperationException("No payments were allocated. Please refresh the outstanding invoices and try again.");

                // CRITICAL FIX: Recalculate customer balance INSIDE transaction
                // This ensures balance is correct AND if recalculation fails, the whole transaction fails
                if (request.CustomerId.HasValue)
                {
                    var customerService = new HexaBill.Api.Modules.Customers.CustomerService(_context);
                    await customerService.RecalculateCustomerBalanceAsync(request.CustomerId.Value, tenantId);
                    _logger.LogInformation("Customer balance recalculated after payment allocation for customer {CustomerId}", request.CustomerId);
                }

                // Create audit log
                var auditLog = new AuditLog
                {
                    OwnerId = tenantId, // CRITICAL: Set legacy OwnerId
                    TenantId = tenantId, // CRITICAL: Set new TenantId
                    UserId = userId,
                    Action = "Bulk Payment Allocated",
                    Details = System.Text.Json.JsonSerializer.Serialize(new
                    {
                        CustomerId = request.CustomerId,
                        TotalAmount = request.Amount,
                        Mode = request.Mode,
                        Allocations = request.Allocations
                    }),
                    CreatedAt = DateTime.UtcNow
                };

                _context.AuditLogs.Add(auditLog);

                // The client patches the visible rows before its background reload. Build the same
                // before/after numbers the invoice list will show, for every invoice this request touched.
                var appliedBySale = allocatedPayments
                    .Where(p => p.SaleId.HasValue)
                    .GroupBy(p => p.SaleId!.Value)
                    .ToDictionary(g => g.Key, g => g.Sum(p => p.Amount));
                var appliedByLegacy = allocatedPayments
                    .Where(p => p.LegacyInvoiceId.HasValue)
                    .GroupBy(p => p.LegacyInvoiceId!.Value)
                    .ToDictionary(g => g.Key, g => g.Sum(p => p.Amount));
                var updatedInvoices = new List<InvoiceSummaryDto>();
                foreach (var inv in outstandingInvoices.Where(i => allocationInvoiceIds.Contains(i.Id)))
                {
                    var applied = inv.IsLegacy
                        ? (inv.LegacyInvoiceId.HasValue ? appliedByLegacy.GetValueOrDefault(inv.LegacyInvoiceId.Value) : 0m)
                        : appliedBySale.GetValueOrDefault(inv.Id);
                    if (applied <= 0) continue;
                    var paid = Math.Min(inv.GrandTotal, inv.PaidAmount + applied);
                    var outstanding = Math.Max(0m, inv.BalanceAmount - applied);
                    updatedInvoices.Add(new InvoiceSummaryDto
                    {
                        Id = inv.Id,
                        InvoiceNo = inv.InvoiceNo,
                        TotalAmount = inv.GrandTotal,
                        PaidAmount = paid,
                        OutstandingAmount = outstanding,
                        Status = outstanding <= SalePaymentHelpers.SettlementToleranceAed ? "Paid" : paid > 0 ? "Partial" : "Pending"
                    });
                }

                var response = new CreatePaymentResponse
                {
                    Payment = await GetPaymentByIdAsync(allocatedPayments.First().Id, tenantId) ?? throw new InvalidOperationException("Failed to retrieve payment"),
                    Invoice = updatedInvoices.FirstOrDefault(),
                    UpdatedInvoices = updatedInvoices,
                    Customer = new CustomerSummaryDto
                    {
                        Id = customer.Id,
                        Name = customer.Name,
                        Balance = customer.Balance
                    }
                };

                // Save changes with optimistic concurrency check
                try
                {
                    await _context.SaveChangesAsync();
                    
                    RememberPaymentResponse(storedIdempotencyKey, requestHash, response, userId);
                    await _context.SaveChangesAsync();

                    await transaction.CommitAsync();
                }
                catch (DbUpdateConcurrencyException ex)
                {
                    try { await transaction.RollbackAsync(); } catch { }
                    throw new InvalidOperationException("Invoice was modified by another user. Please refresh and try again.", ex);
                }

                return response;
            }
            catch (Exception ex)
            {
                try { await transaction.RollbackAsync(); } catch { }
                _logger.LogError(ex, "Error allocating payment");
                throw;
            }
            });
        }
    }

    // DTOs
    public class PaymentDto
    {
        public int Id { get; set; }
        public int? SaleId { get; set; }
        public int? LegacyInvoiceId { get; set; }
        public string? LegacyInvoiceNumber { get; set; }
        public int? SaleReturnId { get; set; }
        public string? InvoiceNo { get; set; }
        public int? CustomerId { get; set; }
        public string? CustomerName { get; set; }
        public decimal Amount { get; set; }
        public string Mode { get; set; } = string.Empty;
        public string? Reference { get; set; }
        public string Status { get; set; } = string.Empty;
        public DateTime PaymentDate { get; set; }
        public int CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public bool IsSettlementAdjustment { get; set; }
        public int? ParentPaymentId { get; set; }
    }

    public class CreatePaymentRequest
    {
        public int? SaleId { get; set; }
        public int? CustomerId { get; set; }
        public decimal Amount { get; set; }
        /// <summary>Explicit authorized shortfall (not cash). Requires <see cref="SettlementAdjustmentReason"/> and tenant flag.</summary>
        public decimal SettlementAdjustmentAmount { get; set; }
        public string? SettlementAdjustmentReason { get; set; }
        public string Mode { get; set; } = string.Empty; // CASH, CHEQUE, ONLINE, CREDIT
        public string? Reference { get; set; }
        public DateTime? PaymentDate { get; set; }
    }

    public class UpdatePaymentRequest
    {
        public decimal? Amount { get; set; }
        public string? Mode { get; set; } // CASH, CHEQUE, ONLINE, CREDIT
        public string? Reference { get; set; }
        public DateTime? PaymentDate { get; set; }
        /// <summary>Admin-only status override, used when editing a cancelled payment. VOID is not accepted here.</summary>
        public string? Status { get; set; }
        /// <summary>Admin audit note for the edit.</summary>
        public string? Note { get; set; }
        /// <summary>When true, set payment.SaleId to SaleId (null = on-account). When false, leave SaleId unchanged.</summary>
        public bool ReassignSale { get; set; }
        public int? SaleId { get; set; }
    }

    public class CreatePaymentResponse
    {
        public PaymentDto Payment { get; set; } = null!;
        public PaymentDto? SettlementAdjustment { get; set; }
        public InvoiceSummaryDto? Invoice { get; set; }
        /// <summary>Every invoice touched by this request, so the client can patch rows before refetching.</summary>
        public List<InvoiceSummaryDto> UpdatedInvoices { get; set; } = new();
        public CustomerSummaryDto? Customer { get; set; }
    }

    public class InvoiceSummaryDto
    {
        public int Id { get; set; }
        public string InvoiceNo { get; set; } = string.Empty;
        public decimal TotalAmount { get; set; }
        public decimal PaidAmount { get; set; }
        public decimal OutstandingAmount { get; set; }
        public string Status { get; set; } = string.Empty;
    }

    public class CustomerSummaryDto
    {
        public int Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public decimal Balance { get; set; }
    }

    // OutstandingInvoiceDto moved to HexaBill.Api.Models.DTOs to avoid duplication

    public class InvoiceAmountDto
    {
        public int Id { get; set; }
        public string InvoiceNo { get; set; } = string.Empty;
        public decimal TotalAmount { get; set; }
        public decimal PaidAmount { get; set; }
        public decimal OutstandingAmount { get; set; }
        public string Status { get; set; } = string.Empty;
    }

    public class AllocatePaymentRequest
    {
        public int? CustomerId { get; set; }
        public decimal Amount { get; set; }
        public string Mode { get; set; } = string.Empty;
        public string? Reference { get; set; }
        public DateTime? PaymentDate { get; set; }
        public List<AllocationItem>? Allocations { get; set; }
    }

    public class AllocationItem
    {
        public int InvoiceId { get; set; }
        public decimal Amount { get; set; }
    }
}
