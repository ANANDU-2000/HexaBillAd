/*
Purpose: Return service for sales and purchase returns
Author: AI Assistant
Date: 2025
*/
using Microsoft.EntityFrameworkCore;
using System.Globalization;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using HexaBill.Api.Modules.Customers;
using HexaBill.Api.Modules.Purchases;
using HexaBill.Api.Modules.SuperAdmin;
using HexaBill.Api.Modules.DailyClose;
using HexaBill.Api.Modules.Reports;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace HexaBill.Api.Modules.Returns
{
    /// <summary>Minimal sale data for return creation when Sales.BranchId/RouteId may not exist in DB.</summary>
    internal class SaleInfoForReturn
    {
        public int Id { get; set; }
        public int TenantId { get; set; }
        public int? CustomerId { get; set; }
        public decimal GrandTotal { get; set; }
        public int? BranchId { get; set; }
        public int? RouteId { get; set; }
        public List<SaleItem> Items { get; set; } = new();
    }

    public interface IReturnService
    {
        Task<SaleReturnDto> CreateSaleReturnAsync(CreateSaleReturnRequest request, int userId, int tenantId);
        Task<PurchaseReturnDto> CreatePurchaseReturnAsync(CreatePurchaseReturnRequest request, int userId, int tenantId);
        Task<List<SaleReturnDto>> GetSaleReturnsAsync(int tenantId, int? saleId = null);
        Task<PagedResponse<SaleReturnDto>> GetSaleReturnsPagedAsync(int tenantId, DateTime? fromDate, DateTime? toDate, int? branchId, int? routeId, int? damageCategoryId, int? staffUserId, int page, int pageSize, string? roleForStaff = null, int? userIdForStaff = null);
        Task<List<DamageCategoryDto>> GetDamageCategoriesAsync(int tenantId);
        Task<List<PurchaseReturnDto>> GetPurchaseReturnsAsync(int tenantId, int? purchaseId = null);
        Task<SaleReturnDto> ApproveSaleReturnAsync(int returnId, int tenantId);
        Task<SaleReturnDto> RejectSaleReturnAsync(int returnId, int tenantId);
        /// <summary>Audited reversal of an approved return: restores stock, voids refund payments, cancels unused credit notes, keeps return history.</summary>
        Task<SaleReturnDto> ReverseSaleReturnAsync(int returnId, string reason, int userId, int tenantId);
        Task<bool> GetReturnsRequireApprovalAsync(int tenantId);
        Task<bool> GetReturnsEnabledAsync(int tenantId);
        Task<byte[]> GenerateReturnBillPdfAsync(int returnId, int tenantId);
        Task<List<CreditNoteDto>> GetCreditNotesAsync(int tenantId, DateTime? fromDate = null, DateTime? toDate = null, int? customerId = null);
        Task<List<DamageReportEntryDto>> GetDamageReportAsync(int tenantId, DateTime? fromDate = null, DateTime? toDate = null, int? branchId = null, int? routeId = null);
        /// <summary>Delete a mistaken return. Owner/Admin only. Reverses stock, balance, removes CreditNote and refund payment.</summary>
        Task DeleteSaleReturnAsync(int returnId, int tenantId);
        /// <summary>Apply credit note (or remaining amount) to an invoice. Creates a Payment (Mode CREDIT) and updates CreditNote AppliedAmount.</summary>
        Task ApplyCreditNoteAsync(int creditNoteId, int saleId, decimal amountToApply, int userId, int tenantId);
        /// <summary>Issue cash refund for (remaining) credit note. Creates refund Payment and sets CreditNote Status to Refunded.</summary>
        Task RefundCreditNoteAsync(int creditNoteId, int userId, int tenantId);
    }

    public class ReturnService : IReturnService
    {
        private readonly AppDbContext _context;
        private readonly ICustomerService _customerService;
        private readonly ISettingsService _settingsService;
        private readonly ISalesSchemaService _salesSchema;

        public ReturnService(AppDbContext context, ICustomerService customerService, ISettingsService settingsService, ISalesSchemaService salesSchema)
        {
            _context = context;
            _customerService = customerService;
            _settingsService = settingsService;
            _salesSchema = salesSchema;
        }

        public async Task<SaleReturnDto> CreateSaleReturnAsync(CreateSaleReturnRequest request, int userId, int tenantId)
        {
            if (request.Items == null || request.Items.Count == 0 || request.Items.Count > 500)
                throw new InvalidOperationException("Select between 1 and 500 invoice lines to return.");
            if (request.Items.Select(i => i.SaleItemId).Distinct().Count() != request.Items.Count)
                throw new InvalidOperationException("Select each invoice line once and combine its returned quantity.");
            var strategy = _context.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                await AcquireReturnWorkspaceLockAsync(tenantId);
                await LockSaleRowAsync(request.SaleId, tenantId);
                var settings = await _settingsService.GetOwnerSettingsAsync(tenantId);
                bool returnsEnabled = await GetReturnsEnabledAsync(tenantId);
                if (!returnsEnabled)
                    throw new InvalidOperationException("Sales returns are disabled for your company. Contact your administrator.");
                await VatReturnWriteGuard.EnsurePeriodOpenAsync(_context, tenantId, DateTime.UtcNow);
                bool requireApproval = string.Equals(settings.GetValueOrDefault("Returns_RequireApproval", "false"), "true", StringComparison.OrdinalIgnoreCase);

                // Get original sale (always schema-safe: never SELECT BranchId/RouteId to avoid 42703 on DBs that don't have those columns)
                var header = await _context.Sales
                    .AsNoTracking()
                    .Where(s => s.Id == request.SaleId && s.TenantId == tenantId)
                    .Select(s => new { s.Id, s.TenantId, s.CustomerId, s.GrandTotal, s.IsDeleted })
                    .FirstOrDefaultAsync();
                if (header == null || header.IsDeleted)
                    throw new InvalidOperationException("Original sale not found");
                int? saleBranchId = null;
                int? saleRouteId = null;
                if (await _salesSchema.SalesHasBranchIdAndRouteIdAsync())
                {
                    var saleLocation = await _context.Sales.Where(s => s.Id == request.SaleId && s.TenantId == tenantId)
                        .Select(s => new { s.BranchId, s.RouteId }).FirstOrDefaultAsync();
                    saleBranchId = saleLocation?.BranchId;
                    saleRouteId = saleLocation?.RouteId;
                }
                var items = await _context.SaleItems
                    .Where(si => si.SaleId == request.SaleId)
                    .Include(si => si.Product)
                    .ToListAsync();
                var saleInfo = new SaleInfoForReturn
                {
                    Id = header.Id,
                    TenantId = header.TenantId ?? tenantId,
                    CustomerId = header.CustomerId,
                    GrandTotal = header.GrandTotal,
                    BranchId = saleBranchId,
                    RouteId = saleRouteId,
                    Items = items
                };
                await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, DateTime.UtcNow, saleInfo.BranchId);

                // Already-returned qty per SaleItemId (all returns for this sale, tenant-scoped)
                var alreadyReturnedBySaleItemId = await _context.SaleReturnItems
                    .Where(sri => sri.SaleReturn.SaleId == request.SaleId && sri.SaleReturn.TenantId == tenantId
                        && sri.SaleReturn.Status != ReturnStatus.Rejected && sri.SaleReturn.Status != ReturnStatus.Reversed)
                    .GroupBy(sri => sri.SaleItemId)
                    .Select(g => new { SaleItemId = g.Key, Total = g.Sum(x => x.Qty) })
                    .ToDictionaryAsync(x => x.SaleItemId, x => x.Total);

                // Reject if nothing left to return. Ledger is append-only: original sale status (e.g. Paid) is never changed; credit/refund creates separate rows.
                var anyRemaining = saleInfo.Items.Any(si =>
                {
                    var returned = alreadyReturnedBySaleItemId.GetValueOrDefault(si.Id, 0m);
                    return returned < si.Qty;
                });
                if (!anyRemaining)
                    throw new InvalidOperationException("This invoice has already been fully returned. No quantity remains to return.");

                // Generate return number
                var returnNo = await GenerateSaleReturnNumberAsync(tenantId);

                decimal subtotal = 0;
                decimal vatTotal = 0;
                var conditionFlags = new HashSet<string>(StringComparer.OrdinalIgnoreCase); // for ReturnCategory

                var returnItems = new List<SaleReturnItem>();
                var inventoryTransactions = new List<InventoryTransaction>();

                foreach (var item in request.Items)
                {
                    var saleItem = saleInfo.Items.FirstOrDefault(si => si.Id == item.SaleItemId);
                    if (saleItem == null)
                        throw new InvalidOperationException($"Sale item {item.SaleItemId} not found");

                    var alreadyReturned = alreadyReturnedBySaleItemId.GetValueOrDefault(saleItem.Id, 0m);
                    var maxReturnable = saleItem.Qty - alreadyReturned;
                    if (item.Qty <= 0)
                        throw new InvalidOperationException($"Return quantity for item {item.SaleItemId} must be greater than 0.");
                    if (item.Qty > maxReturnable)
                        throw new InvalidOperationException($"Return quantity for item {item.SaleItemId} must not exceed quantity remaining to return (sold: {saleItem.Qty}, already returned: {alreadyReturned}, max: {maxReturnable}).");

                    // AUDIT-4 FIX: Add TenantId filter to prevent cross-tenant product access
                    var product = await _context.Products
                        .FirstOrDefaultAsync(p => p.Id == saleItem.ProductId && p.TenantId == tenantId);
                    if (product == null)
                        throw new InvalidOperationException("Product not found or does not belong to your tenant");

                    DamageCategory? damageCategory = null;
                    if (item.DamageCategoryId.HasValue)
                    {
                        damageCategory = await _context.DamageCategories
                            .FirstOrDefaultAsync(dc => dc.Id == item.DamageCategoryId.Value && dc.TenantId == tenantId);
                        if (damageCategory == null)
                            throw new InvalidOperationException($"Damage category {item.DamageCategoryId} not found or does not belong to your tenant");
                    }

                    // Per-item stock effect: Condition wins if provided (resellable/damaged/writeoff), else StockEffect, else DamageCategory, else header
                    string? conditionNormalized = string.IsNullOrWhiteSpace(item.Condition) ? null : item.Condition.Trim().ToLowerInvariant();
                    bool addToStock;
                    if (conditionNormalized == "resellable") { addToStock = true; conditionFlags.Add("resellable"); }
                    else if (conditionNormalized == "damaged") { addToStock = false; conditionFlags.Add("damaged"); }
                    else if (conditionNormalized == "writeoff") { addToStock = false; conditionFlags.Add("writeoff"); }
                    else
                        addToStock = item.StockEffect ?? (damageCategory != null
                            ? (damageCategory.AffectsStock && damageCategory.IsResaleable)
                            : (request.RestoreStock && !request.IsBadItem));

                    // Calculate return totals
                    var lineTotal = item.Qty * saleItem.UnitPrice;
                    var vatAmount = Math.Round(lineTotal * 0.05m, 2);
                    var lineAmount = lineTotal + vatAmount;

                    subtotal += lineTotal;
                    vatTotal += vatAmount;

                    // Create return item with damage category, stock effect, and condition
                    var returnItem = new SaleReturnItem
                    {
                        SaleItemId = saleItem.Id,
                        SaleItem = saleItem,
                        ProductId = product.Id,
                        UnitType = saleItem.UnitType,
                        Qty = item.Qty,
                        UnitPrice = saleItem.UnitPrice,
                        VatAmount = vatAmount,
                        LineTotal = lineAmount,
                        Reason = item.Reason,
                        DamageCategoryId = item.DamageCategoryId,
                        StockEffect = addToStock,
                        Condition = conditionNormalized ?? (addToStock ? "resellable" : null)
                    };
                    returnItems.Add(returnItem);

                    // Restore stock only when addToStock is true and not requiring approval (or we apply on approve)
                    if (addToStock && !requireApproval)
                    {
                        var baseQty = SaleCostBasis.BaseQuantity(saleItem, item.Qty);
                        var rowsAffected = await _context.Database.ExecuteSqlInterpolatedAsync(
                            $@"UPDATE ""Products"" 
                               SET ""StockQty"" = ""StockQty"" + {baseQty}, 
                                   ""UpdatedAt"" = {DateTime.UtcNow}
                               WHERE ""Id"" = {product.Id} 
                                 AND ""TenantId"" = {tenantId}");
                        
                        if (rowsAffected > 0)
                            await _context.Entry(product).ReloadAsync();

                        inventoryTransactions.Add(new InventoryTransaction
                        {
                            OwnerId = tenantId,
                            TenantId = tenantId,
                            ProductId = product.Id,
                            ChangeQty = baseQty,
                            TransactionType = TransactionType.Return,
                            Reason = $"Sale Return: {returnNo}",
                            CreatedAt = DateTime.UtcNow
                        });
                    }
                }

                var grandTotal = subtotal + vatTotal - (request.Discount ?? 0);

                // ReturnType: Full if every returned line is full qty and we cover all sale items; else Partial
                bool allLinesFull = request.Items.All(it => {
                    var si = saleInfo.Items.FirstOrDefault(s => s.Id == it.SaleItemId);
                    return si != null && it.Qty >= si.Qty;
                });
                bool allSaleItemsReturned = saleInfo.Items.Count == request.Items.Count && request.Items.All(it => saleInfo.Items.Any(s => s.Id == it.SaleItemId));
                string returnType = (allLinesFull && allSaleItemsReturned) ? "Full" : "Partial";

                // ReturnCategory for ERP: writeoff > damaged > resellable > not_liked
                string? returnCategory = conditionFlags.Contains("writeoff") ? "writeoff"
                    : conditionFlags.Contains("damaged") ? "damaged"
                    : conditionFlags.Contains("resellable") && conditionFlags.Count == 1 ? "resellable"
                    : conditionFlags.Count > 0 ? "not_liked" : null;

                // RefundStatus from ReturnType (RefundNow / CreditIssued / AdjustNextInvoice); backward compat: CreateCreditNote => CreditIssued else PendingRefund
                var rt = string.IsNullOrWhiteSpace(request.ReturnType) ? null : request.ReturnType.Trim();
                var refundStatus = rt == ReturnType.RefundNow ? "Refunded"
                    : (rt == ReturnType.CreditIssued || request.CreateCreditNote) ? "CreditIssued"
                    : "PendingRefund";

                var saleReturn = new SaleReturn
                {
                    OwnerId = tenantId,
                    TenantId = tenantId,
                    SaleId = request.SaleId,
                    CustomerId = saleInfo.CustomerId,
                    ReturnNo = returnNo,
                    ReturnDate = DateTime.UtcNow,
                    Subtotal = subtotal,
                    VatTotal = vatTotal,
                    Discount = request.Discount ?? 0,
                    GrandTotal = grandTotal,
                    Reason = request.Reason,
                    Status = requireApproval ? ReturnStatus.Pending : ReturnStatus.Approved,
                    RestoreStock = request.RestoreStock,
                    IsBadItem = request.IsBadItem,
                    BranchId = saleInfo.BranchId,
                    RouteId = saleInfo.RouteId,
                    ReturnType = returnType,
                    ReturnCategory = returnCategory,
                    RefundStatus = refundStatus,
                    CreatedBy = userId,
                    CreatedAt = DateTime.UtcNow
                };

                _context.SaleReturns.Add(saleReturn);
                await _context.SaveChangesAsync();

                // Update return items with return ID
                foreach (var item in returnItems)
                {
                    item.SaleReturnId = saleReturn.Id;
                }
                _context.SaleReturnItems.AddRange(returnItems);

                // Damage inventory and write-off (ERP): only when not requiring approval (same as stock/balance)
                if (!requireApproval)
                {
                    foreach (var invTx in inventoryTransactions)
                        invTx.RefId = saleReturn.Id;
                    _context.InventoryTransactions.AddRange(inventoryTransactions);

                    await ApplyDamagedInventoryForReturnAsync(tenantId, saleReturn.Id, saleInfo.BranchId, returnItems);
                    await ApplyWriteOffExpensesForReturnAsync(tenantId, userId, saleInfo.BranchId, saleInfo.RouteId, returnNo, returnItems);

                    if (saleInfo.CustomerId.HasValue)
                    {
                        await _customerService.RecalculateCustomerBalanceAsync(saleInfo.CustomerId.Value, tenantId);
                    }

                    // Refund Now: create refund payment (money out) so ledger balance can go to 0
                    if (rt == ReturnType.RefundNow)
                    {
                        _context.Payments.Add(new Payment
                        {
                            TenantId = tenantId,
                            SaleReturnId = saleReturn.Id,
                            CustomerId = saleInfo.CustomerId,
                            Amount = grandTotal,
                            Mode = PaymentMode.CASH,
                            Status = PaymentStatus.CLEARED,
                            PaymentDate = DateTime.UtcNow,
                            Reference = $"Refund for return {returnNo}",
                            CreatedBy = userId,
                            CreatedAt = DateTime.UtcNow,
                            OwnerId = tenantId
                        });
                        await _context.SaveChangesAsync();
                        if (saleInfo.CustomerId.HasValue)
                        {
                            await _customerService.RecalculateCustomerBalanceAsync(saleInfo.CustomerId.Value, tenantId);
                        }
                    }
                }

                // Credit note when Keep as Credit (not when Refund Now); only when return is approved (not pending)
                if (!requireApproval && (request.CreateCreditNote || rt == ReturnType.CreditIssued) && rt != ReturnType.RefundNow && saleInfo.CustomerId.HasValue)
                {
                    var totalPaidForSale = await _context.Payments
                        .Where(p => p.SaleId == request.SaleId && p.TenantId == tenantId && p.Status == PaymentStatus.CLEARED && p.SaleReturnId == null)
                        .SumAsync(p => (decimal?)p.Amount) ?? 0;
                    if ((saleInfo.GrandTotal - totalPaidForSale) <= SalePaymentHelpers.SettlementToleranceAed)
                    {
                        _context.CreditNotes.Add(new CreditNote
                        {
                            TenantId = tenantId,
                            CustomerId = saleInfo.CustomerId.Value,
                            LinkedReturnId = saleReturn.Id,
                            Amount = grandTotal,
                            Currency = "AED",
                            Status = "unused",
                            CreatedAt = DateTime.UtcNow,
                            CreatedBy = userId
                        });
                    }
                }

                // Create audit log
                var auditLog = new AuditLog
                {
                    OwnerId = tenantId, // CRITICAL: Set legacy OwnerId
                    TenantId = tenantId, // CRITICAL: Set new TenantId
                    UserId = userId,
                    Action = "Sale Return Created",
                    Details = $"Return No: {returnNo}, Sale ID: {request.SaleId}, Amount: {FormatAuditAmount(grandTotal, await GetTenantCurrencyCodeAsync(tenantId))}",
                    CreatedAt = DateTime.UtcNow
                };
                _context.AuditLogs.Add(auditLog);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return await GetSaleReturnByIdAsync(saleReturn.Id);
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
            });
        }

        public async Task<PurchaseReturnDto> CreatePurchaseReturnAsync(CreatePurchaseReturnRequest request, int userId, int tenantId)
        {
            if (request.Items == null || request.Items.Count == 0 || request.Items.Count > 500)
                throw new InvalidOperationException("Select between 1 and 500 purchase lines to return.");
            if (request.Items.Select(i => i.PurchaseItemId).Distinct().Count() != request.Items.Count)
                throw new InvalidOperationException("Select each purchase line once and combine its returned quantity.");
            var strategyPurchase = _context.Database.CreateExecutionStrategy();
            return await strategyPurchase.ExecuteAsync(async () =>
            {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                await AcquireReturnWorkspaceLockAsync(tenantId);
                await LockPurchaseRowAsync(request.PurchaseId, tenantId);
                // Get original purchase
                var purchase = await _context.Purchases
                    .Include(p => p.Items)
                    .ThenInclude(i => i.Product)
                    .FirstOrDefaultAsync(p => p.Id == request.PurchaseId && p.TenantId == tenantId);

                if (purchase == null)
                    throw new InvalidOperationException("Original purchase not found");
                await VatReturnWriteGuard.EnsurePeriodOpenAsync(_context, tenantId, DateTime.UtcNow);

                var alreadyReturnedByPurchaseItemId = await _context.PurchaseReturnItems
                    .Where(pri => pri.PurchaseReturn.PurchaseId == request.PurchaseId
                        && pri.PurchaseReturn.TenantId == tenantId
                        && pri.PurchaseReturn.Status != ReturnStatus.Rejected
                        && pri.PurchaseReturn.Status != ReturnStatus.Reversed)
                    .GroupBy(pri => pri.PurchaseItemId)
                    .Select(g => new { PurchaseItemId = g.Key, Total = g.Sum(x => x.Qty) })
                    .ToDictionaryAsync(x => x.PurchaseItemId, x => x.Total);

                // Generate return number
                var returnNo = await GeneratePurchaseReturnNumberAsync(tenantId);

                decimal subtotal = 0;
                decimal vatTotal = 0;

                var returnItems = new List<PurchaseReturnItem>();
                var inventoryTransactions = new List<InventoryTransaction>();

                foreach (var item in request.Items)
                {
                    var purchaseItem = purchase.Items.FirstOrDefault(pi => pi.Id == item.PurchaseItemId);
                    if (purchaseItem == null)
                        throw new InvalidOperationException($"Purchase item {item.PurchaseItemId} not found");
                    var alreadyReturned = alreadyReturnedByPurchaseItemId.GetValueOrDefault(purchaseItem.Id, 0m);
                    var maxReturnable = purchaseItem.Qty - alreadyReturned;
                    if (item.Qty <= 0)
                        throw new InvalidOperationException($"Return quantity for item {item.PurchaseItemId} must be greater than 0.");
                    if (item.Qty > maxReturnable)
                        throw new InvalidOperationException($"Return quantity for item {item.PurchaseItemId} must not exceed quantity remaining to return (purchased: {purchaseItem.Qty}, already returned: {alreadyReturned}, max: {maxReturnable}).");

                    // AUDIT-4 FIX: Add TenantId filter to prevent cross-tenant product access
                    var product = await _context.Products
                        .FirstOrDefaultAsync(p => p.Id == purchaseItem.ProductId && p.TenantId == tenantId);
                    if (product == null)
                        throw new InvalidOperationException("Product not found or does not belong to your tenant");

                    // Calculate return totals
                    var lineTotal = item.Qty * purchaseItem.UnitCost;
                    var vatAmount = Math.Round(lineTotal * 0.05m, 2);
                    var lineAmount = lineTotal + vatAmount;

                    subtotal += lineTotal;
                    vatTotal += vatAmount;

                    // Create return item
                    var returnItem = new PurchaseReturnItem
                    {
                        PurchaseItemId = purchaseItem.Id,
                        ProductId = product.Id,
                        UnitType = purchaseItem.UnitType,
                        Qty = item.Qty,
                        UnitCost = purchaseItem.UnitCost,
                        LineTotal = lineAmount,
                        Reason = item.Reason
                    };
                    returnItems.Add(returnItem);

                    // Decrease stock (returning to supplier) using conversion frozen at purchase when available
                    var baseQty = PurchaseStockBasis.BaseQuantity(purchaseItem, product, item.Qty);
                    // PROD-19: Atomic stock decrease (returning to supplier)
                    var rowsAffected = await _context.Database.ExecuteSqlInterpolatedAsync(
                        $@"UPDATE ""Products"" 
                           SET ""StockQty"" = ""StockQty"" - {baseQty}, 
                               ""UpdatedAt"" = {DateTime.UtcNow}
                           WHERE ""Id"" = {product.Id} 
                             AND ""TenantId"" = {tenantId}");
                    
                    if (rowsAffected > 0)
                    {
                        await _context.Entry(product).ReloadAsync();
                    }

                    // Create inventory transaction
                    inventoryTransactions.Add(new InventoryTransaction
                    {
                        OwnerId = tenantId, // CRITICAL: Set legacy OwnerId
                        TenantId = tenantId, // CRITICAL: Set new TenantId
                        ProductId = product.Id,
                        ChangeQty = -baseQty,
                        TransactionType = TransactionType.PurchaseReturn,
                        Reason = $"Purchase Return: {returnNo}",
                        CreatedAt = DateTime.UtcNow
                    });
                }

                var grandTotal = subtotal + vatTotal;

                // Create purchase return
                var purchaseReturn = new PurchaseReturn
                {
                    OwnerId = tenantId, // CRITICAL: Set legacy OwnerId
                    TenantId = tenantId, // CRITICAL: Set new TenantId
                    PurchaseId = request.PurchaseId,
                    ReturnNo = returnNo,
                    ReturnDate = DateTime.UtcNow,
                    Subtotal = subtotal,
                    VatTotal = vatTotal,
                    GrandTotal = grandTotal,
                    Reason = request.Reason,
                    Status = ReturnStatus.Approved,
                    CreatedBy = userId,
                    CreatedAt = DateTime.UtcNow
                };

                _context.PurchaseReturns.Add(purchaseReturn);
                await _context.SaveChangesAsync();

                // Update return items with return ID
                foreach (var item in returnItems)
                {
                    item.PurchaseReturnId = purchaseReturn.Id;
                }
                _context.PurchaseReturnItems.AddRange(returnItems);

                // Update inventory transactions
                foreach (var invTx in inventoryTransactions)
                {
                    invTx.RefId = purchaseReturn.Id;
                }
                _context.InventoryTransactions.AddRange(inventoryTransactions);

                // Create audit log
                var auditLog = new AuditLog
                {
                    OwnerId = tenantId, // CRITICAL: Set legacy OwnerId
                    TenantId = tenantId, // CRITICAL: Set new TenantId
                    UserId = userId,
                    Action = "Purchase Return Created",
                    Details = $"Return No: {returnNo}, Purchase ID: {request.PurchaseId}, Amount: {FormatAuditAmount(grandTotal, await GetTenantCurrencyCodeAsync(tenantId))}",
                    CreatedAt = DateTime.UtcNow
                };
                _context.AuditLogs.Add(auditLog);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return await GetPurchaseReturnByIdAsync(purchaseReturn.Id);
            }
            catch
            {
                await transaction.RollbackAsync();
                throw;
            }
            });
        }

        public async Task<List<SaleReturnDto>> GetSaleReturnsAsync(int tenantId, int? saleId = null)
        {
            var query = _context.SaleReturns
                .Where(r => r.TenantId == tenantId)
                .Include(r => r.Sale)
                .Include(r => r.Customer)
                .Include(r => r.Branch)
                .Include(r => r.Route)
                .Include(r => r.CreatedByUser)
                .AsQueryable();

            if (saleId.HasValue)
                query = query.Where(r => r.SaleId == saleId.Value);

            var returns = await query.OrderByDescending(r => r.ReturnDate).ToListAsync();
            return returns.Select(r => MapToSaleReturnDto(r)).ToList();
        }

        public async Task<PagedResponse<SaleReturnDto>> GetSaleReturnsPagedAsync(int tenantId, DateTime? fromDate, DateTime? toDate, int? branchId, int? routeId, int? damageCategoryId, int? staffUserId, int page, int pageSize, string? roleForStaff = null, int? userIdForStaff = null)
        {
            var query = _context.SaleReturns
                .Where(r => r.TenantId == tenantId)
                .Include(r => r.Sale)
                .Include(r => r.Customer)
                .Include(r => r.Branch)
                .Include(r => r.Route)
                .Include(r => r.CreatedByUser)
                .Include(r => r.Items).ThenInclude(i => i.Product)
                .Include(r => r.Items).ThenInclude(i => i.DamageCategory)
                .AsQueryable();

            if (fromDate.HasValue)
                query = query.Where(r => r.ReturnDate >= fromDate.Value);
            if (toDate.HasValue)
                query = query.Where(r => r.ReturnDate < toDate.Value.AddDays(1));
            if (branchId.HasValue)
                query = query.Where(r => r.BranchId == branchId.Value);
            if (routeId.HasValue)
                query = query.Where(r => r.RouteId == routeId.Value);
            if (staffUserId.HasValue)
                query = query.Where(r => r.CreatedBy == staffUserId.Value);
            if (damageCategoryId.HasValue)
                query = query.Where(r => r.Items.Any(i => i.DamageCategoryId == damageCategoryId.Value));

            // Staff: filter by allowed branches/routes if applicable (caller can pass roleForStaff and userIdForStaff)
            var totalCount = await query.CountAsync();
            var list = await query
                .OrderByDescending(r => r.ReturnDate)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .ToListAsync();

            var items = list.Select(r => MapToSaleReturnDto(r)).ToList();
            return new PagedResponse<SaleReturnDto>
            {
                Items = items,
                TotalCount = totalCount,
                Page = page,
                PageSize = pageSize,
                TotalPages = (int)Math.Ceiling(totalCount / (double)pageSize)
            };
        }

        private const string ReturnWriteOffCategoryName = "Return Write-off";

        private async Task ApplyDamagedInventoryForReturnAsync(int tenantId, int returnId, int? branchId, IReadOnlyList<SaleReturnItem> returnItems)
        {
            foreach (var ri in returnItems.Where(r => string.Equals(r.Condition, "damaged", StringComparison.OrdinalIgnoreCase)))
            {
                var product = await _context.Products.FirstOrDefaultAsync(p => p.Id == ri.ProductId && p.TenantId == tenantId);
                if (product == null) continue;
                var baseQty = SaleCostBasis.BaseQuantity(ri.SaleItem, ri.Qty);
                var inv = await _context.DamageInventories
                    .FirstOrDefaultAsync(d => d.TenantId == tenantId && d.ProductId == ri.ProductId && d.BranchId == branchId);
                if (inv == null)
                {
                    inv = new DamageInventory
                    {
                        TenantId = tenantId,
                        ProductId = ri.ProductId,
                        BranchId = branchId,
                        Quantity = 0,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    };
                    _context.DamageInventories.Add(inv);
                    await _context.SaveChangesAsync();
                }
                inv.Quantity += baseQty;
                inv.UpdatedAt = DateTime.UtcNow;
                inv.SourceReturnId = returnId;
            }
        }

        private async Task ApplyWriteOffExpensesForReturnAsync(int tenantId, int userId, int? branchId, int? routeId, string returnNo, IReadOnlyList<SaleReturnItem> returnItems)
        {
            var writeOffCategoryId = await GetOrCreateReturnWriteOffCategoryAsync(tenantId);
            foreach (var ri in returnItems.Where(r => string.Equals(r.Condition, "writeoff", StringComparison.OrdinalIgnoreCase)))
            {
                var product = await _context.Products.FirstOrDefaultAsync(p => p.Id == ri.ProductId && p.TenantId == tenantId);
                var productName = product != null ? (product.NameEn ?? product.NameAr ?? "") : "Product";
                _context.Expenses.Add(new Expense
                {
                    OwnerId = tenantId,
                    TenantId = tenantId,
                    BranchId = branchId,
                    RouteId = routeId,
                    CategoryId = writeOffCategoryId,
                    Amount = ri.LineTotal,
                    Date = DateTime.UtcNow.Date,
                    Note = $"Return write-off: {returnNo} - {productName}",
                    CreatedBy = userId,
                    CreatedAt = DateTime.UtcNow,
                    Status = ExpenseStatus.Approved
                });
            }
        }

        private async Task<int> GetOrCreateReturnWriteOffCategoryAsync(int tenantId)
        {
            var cat = await _context.ExpenseCategories
                .FirstOrDefaultAsync(c => c.TenantId == tenantId && c.Name == ReturnWriteOffCategoryName);
            if (cat != null) return cat.Id;
            cat = new ExpenseCategory
            {
                TenantId = tenantId,
                Name = ReturnWriteOffCategoryName,
                ColorCode = "#6B7280",
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            };
            _context.ExpenseCategories.Add(cat);
            await _context.SaveChangesAsync();
            return cat.Id;
        }

        private static SaleReturnDto MapToSaleReturnDto(SaleReturn r)
        {
            return new SaleReturnDto
            {
                Id = r.Id,
                SaleId = r.SaleId,
                SaleInvoiceNo = r.Sale?.InvoiceNo ?? "",
                CustomerId = r.CustomerId,
                CustomerName = r.Customer?.Name,
                ReturnNo = r.ReturnNo,
                ReturnDate = r.ReturnDate,
                GrandTotal = r.GrandTotal,
                Reason = r.Reason,
                Status = r.Status.ToString(),
                IsBadItem = r.IsBadItem,
                BranchId = r.BranchId,
                BranchName = r.Branch?.Name,
                RouteId = r.RouteId,
                RouteName = r.Route?.Name,
                ReturnType = r.ReturnType,
                ReturnCategory = r.ReturnCategory,
                CreatedBy = r.CreatedBy,
                CreatedByName = r.CreatedByUser?.Name,
                Items = r.Items?.Select(i => new SaleReturnItemDto
                {
                    Id = i.Id,
                    ProductName = i.Product != null ? (i.Product.NameEn ?? i.Product.NameAr ?? "") : "",
                    QtyReturned = i.Qty,
                    Reason = i.Reason,
                    DamageCategoryName = i.DamageCategory?.Name,
                    Condition = i.Condition,
                    Amount = i.LineTotal,
                    UnitPrice = i.UnitPrice,
                    VatAmount = i.VatAmount
                }).ToList()
            };
        }

        public async Task<List<DamageCategoryDto>> GetDamageCategoriesAsync(int tenantId)
        {
            var list = await _context.DamageCategories
                .Where(dc => dc.TenantId == tenantId)
                .OrderBy(dc => dc.SortOrder)
                .Select(dc => new DamageCategoryDto { Id = dc.Id, Name = dc.Name, AffectsStock = dc.AffectsStock, IsResaleable = dc.IsResaleable, SortOrder = dc.SortOrder })
                .ToListAsync();
            return list;
        }

        public async Task<List<PurchaseReturnDto>> GetPurchaseReturnsAsync(int tenantId, int? purchaseId = null)
        {
            var query = _context.PurchaseReturns
                .Where(r => r.TenantId == tenantId) // CRITICAL: Multi-tenant filter
                .Include(r => r.Purchase)
                .AsQueryable();

            if (purchaseId.HasValue)
            {
                query = query.Where(r => r.PurchaseId == purchaseId.Value);
            }

            var returns = await query.OrderByDescending(r => r.ReturnDate).ToListAsync();

            return returns.Select(r => new PurchaseReturnDto
            {
                Id = r.Id,
                PurchaseId = r.PurchaseId,
                PurchaseInvoiceNo = r.Purchase?.InvoiceNo ?? "",
                ReturnNo = r.ReturnNo,
                ReturnDate = r.ReturnDate,
                GrandTotal = r.GrandTotal,
                Reason = r.Reason,
                Status = r.Status.ToString()
            }).ToList();
        }

        public async Task<bool> GetReturnsRequireApprovalAsync(int tenantId)
        {
            var settings = await _settingsService.GetOwnerSettingsAsync(tenantId);
            return string.Equals(settings.GetValueOrDefault("Returns_RequireApproval", "false"), "true", StringComparison.OrdinalIgnoreCase);
        }

        public async Task<bool> GetReturnsEnabledAsync(int tenantId)
        {
            var settings = await _settingsService.GetOwnerSettingsAsync(tenantId);
            if (!settings.TryGetValue("Returns_Enabled", out var v)) return true;
            return string.Equals(v, "true", StringComparison.OrdinalIgnoreCase);
        }

        public async Task<SaleReturnDto> ApproveSaleReturnAsync(int returnId, int tenantId)
        {
            var strategy = _context.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                SaleReturn? ret = null;
                var attemptInventory = new List<InventoryTransaction>();
                using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    await AcquireReturnWorkspaceLockAsync(tenantId);
                    await LockSaleReturnRowAsync(returnId, tenantId);
                    ret = await _context.SaleReturns
                        .Include(r => r.Sale)
                        .Include(r => r.Items).ThenInclude(i => i.Product)
                        .Include(r => r.Items).ThenInclude(i => i.SaleItem).ThenInclude(i => i.Product)
                        .FirstOrDefaultAsync(r => r.Id == returnId && r.TenantId == tenantId);
                    if (ret == null) throw new InvalidOperationException("Return not found");
                    if (ret.Status != ReturnStatus.Pending) throw new InvalidOperationException("Return is not pending approval");
                    await VatReturnWriteGuard.EnsurePeriodOpenAsync(_context, tenantId, ret.ReturnDate);
                    await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, DateTime.UtcNow, ret.BranchId);

                    var inventoryTransactions = new List<InventoryTransaction>();
                    foreach (var item in ret.Items.Where(i => i.StockEffect == true))
                    {
                        var product = item.Product;
                        if (product == null) continue;
                        var baseQty = SaleCostBasis.BaseQuantity(item.SaleItem, item.Qty);
                        await _context.Database.ExecuteSqlInterpolatedAsync(
                            $@"UPDATE ""Products"" SET ""StockQty"" = ""StockQty"" + {baseQty}, ""UpdatedAt"" = {DateTime.UtcNow} WHERE ""Id"" = {product.Id} AND ""TenantId"" = {tenantId}");
                        inventoryTransactions.Add(new InventoryTransaction
                        {
                            OwnerId = tenantId,
                            TenantId = tenantId,
                            ProductId = product.Id,
                            ChangeQty = baseQty,
                            TransactionType = TransactionType.Return,
                            Reason = $"Sale Return Approved: {ret.ReturnNo}",
                            RefId = ret.Id,
                            CreatedAt = DateTime.UtcNow
                        });
                    }
                    attemptInventory.AddRange(inventoryTransactions);
                    _context.InventoryTransactions.AddRange(inventoryTransactions);
                    await ApplyDamagedInventoryForReturnAsync(tenantId, ret.Id, ret.BranchId, ret.Items.ToList());
                    await ApplyWriteOffExpensesForReturnAsync(tenantId, ret.CreatedBy, ret.BranchId, ret.RouteId, ret.ReturnNo, ret.Items.ToList());
                    ret.Status = ReturnStatus.Approved;
                    await _context.SaveChangesAsync();

                    if (ret.Sale?.CustomerId != null)
                    {
                        // Credit note for CreditIssued returns (deferred from creation until approval)
                        if (string.Equals(ret.RefundStatus, "CreditIssued", StringComparison.OrdinalIgnoreCase) && ret.Sale.CustomerId.HasValue)
                        {
                            var totalPaidForSale = await _context.Payments
                                .Where(p => p.SaleId == ret.SaleId && p.TenantId == tenantId && p.Status == PaymentStatus.CLEARED && p.SaleReturnId == null)
                                .SumAsync(p => (decimal?)p.Amount) ?? 0;
                            if ((ret.Sale.GrandTotal - totalPaidForSale) <= SalePaymentHelpers.SettlementToleranceAed)
                            {
                                _context.CreditNotes.Add(new CreditNote
                                {
                                    TenantId = tenantId,
                                    CustomerId = ret.Sale.CustomerId.Value,
                                    LinkedReturnId = ret.Id,
                                    Amount = ret.GrandTotal,
                                    Currency = "AED",
                                    Status = "unused",
                                    CreatedAt = DateTime.UtcNow,
                                    CreatedBy = ret.CreatedBy
                                });
                                await _context.SaveChangesAsync();
                            }
                        }

                        await _customerService.RecalculateCustomerBalanceAsync(ret.Sale.CustomerId.Value, tenantId);
                    }
                    // Refunds for anonymous/cash sales still need a cleared payment row so cash close
                    // and financial reports record the money leaving the drawer.
                    if (string.Equals(ret.RefundStatus, "Refunded", StringComparison.OrdinalIgnoreCase))
                    {
                        _context.Payments.Add(new Payment
                        {
                            TenantId = tenantId,
                            SaleReturnId = ret.Id,
                            CustomerId = ret.CustomerId,
                            Amount = ret.GrandTotal,
                            Mode = PaymentMode.CASH,
                            Status = PaymentStatus.CLEARED,
                            PaymentDate = DateTime.UtcNow,
                            Reference = $"Refund for return {ret.ReturnNo}",
                            CreatedBy = ret.CreatedBy,
                            CreatedAt = DateTime.UtcNow,
                            OwnerId = tenantId
                        });
                        await _context.SaveChangesAsync();
                    }
                    await transaction.CommitAsync();
                    return await GetSaleReturnByIdAsync(ret.Id);
                }
                catch
                {
                    try { await transaction.RollbackAsync(); } catch { /* transaction may already be aborted */ }
                    finally { DetachReturnAttempt(ret, attemptInventory); }
                    throw;
                }
            });
        }

        public async Task<SaleReturnDto> RejectSaleReturnAsync(int returnId, int tenantId)
        {
            var strategy = _context.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                SaleReturn? ret = null;
                using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    await AcquireReturnWorkspaceLockAsync(tenantId);
                    await LockSaleReturnRowAsync(returnId, tenantId);
                    ret = await _context.SaleReturns.FirstOrDefaultAsync(r => r.Id == returnId && r.TenantId == tenantId);
                    if (ret == null) throw new InvalidOperationException("Return not found");
                    if (ret.Status != ReturnStatus.Pending) throw new InvalidOperationException("Return is not pending");
                    await VatReturnWriteGuard.EnsurePeriodOpenAsync(_context, tenantId, ret.ReturnDate);
                    ret.Status = ReturnStatus.Rejected;
                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();
                    return await GetSaleReturnByIdAsync(ret.Id);
                }
                catch
                {
                    try { await transaction.RollbackAsync(); } catch { /* transaction may already be aborted */ }
                    finally { DetachReturnAttempt(ret, null); }
                    throw;
                }
            });
        }

        public async Task<SaleReturnDto> ReverseSaleReturnAsync(int returnId, string reason, int userId, int tenantId)
        {
            if (string.IsNullOrWhiteSpace(reason))
                throw new ArgumentException("Reversal reason is required.", nameof(reason));

            var strategy = _context.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                SaleReturn? ret = null;
                var attemptInventory = new List<InventoryTransaction>();
                using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    await AcquireReturnWorkspaceLockAsync(tenantId);
                    await LockSaleReturnRowAsync(returnId, tenantId);
                    ret = await _context.SaleReturns
                        .Include(r => r.Sale)
                        .Include(r => r.Items).ThenInclude(i => i.Product)
                        .Include(r => r.Items).ThenInclude(i => i.SaleItem).ThenInclude(i => i.Product)
                        .FirstOrDefaultAsync(r => r.Id == returnId && r.TenantId == tenantId);
                    if (ret == null) throw new InvalidOperationException("Return not found");
                    if (ret.Status != ReturnStatus.Approved)
                        throw new InvalidOperationException("Only approved returns can be reversed.");
                    await VatReturnWriteGuard.EnsurePeriodOpenAsync(_context, tenantId, ret.ReturnDate);

                    var branchId = ret.BranchId;
                    var inventoryTransactions = new List<InventoryTransaction>();
                    foreach (var item in ret.Items.Where(i => i.StockEffect == true))
                    {
                        var product = item.Product;
                        if (product == null) continue;
                        var baseQty = SaleCostBasis.BaseQuantity(item.SaleItem, item.Qty);
                        await _context.Database.ExecuteSqlInterpolatedAsync(
                            $@"UPDATE ""Products"" SET ""StockQty"" = ""StockQty"" - {baseQty}, ""UpdatedAt"" = {DateTime.UtcNow} WHERE ""Id"" = {product.Id} AND ""TenantId"" = {tenantId}");
                        inventoryTransactions.Add(new InventoryTransaction
                        {
                            OwnerId = tenantId,
                            TenantId = tenantId,
                            ProductId = product.Id,
                            ChangeQty = -baseQty,
                            TransactionType = TransactionType.Return,
                            Reason = $"Sale Return Reversed: {ret.ReturnNo}",
                            RefId = ret.Id,
                            CreatedAt = DateTime.UtcNow
                        });
                    }
                    foreach (var item in ret.Items.Where(i => string.Equals(i.Condition, "damaged", StringComparison.OrdinalIgnoreCase)))
                    {
                        var baseQty = SaleCostBasis.BaseQuantity(item.SaleItem, item.Qty);
                        var inv = await _context.DamageInventories
                            .FirstOrDefaultAsync(d => d.TenantId == tenantId && d.ProductId == item.ProductId && d.BranchId == branchId);
                        if (inv != null)
                        {
                            inv.Quantity = Math.Max(0, inv.Quantity - baseQty);
                            inv.UpdatedAt = DateTime.UtcNow;
                        }
                    }
                    attemptInventory.AddRange(inventoryTransactions);
                    _context.InventoryTransactions.AddRange(inventoryTransactions);

                    var writeOffNotePrefix = $"Return write-off: {ret.ReturnNo}";
                    var writeOffExpenses = await _context.Expenses
                        .Where(e => e.TenantId == tenantId && e.Note != null && e.Note.StartsWith(writeOffNotePrefix))
                        .ToListAsync();
                    var refundPayments = await _context.Payments.Where(p => p.SaleReturnId == returnId && p.TenantId == tenantId).ToListAsync();
                    await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId,
                        refundPayments.Select(p => (p.PaymentDate, ret.BranchId))
                            .Concat(writeOffExpenses
                                .Where(e => e.Status == ExpenseStatus.Approved)
                                .Select(e => (e.Date, e.BranchId)))
                            .DefaultIfEmpty((DateTime.UtcNow, ret.BranchId)));
                    foreach (var expense in writeOffExpenses.Where(e => e.Status == ExpenseStatus.Approved))
                    {
                        expense.Status = ExpenseStatus.Rejected;
                        expense.Note = $"{expense.Note} [voided: return reversed]";
                    }
                    foreach (var payment in refundPayments.Where(p => p.Status != PaymentStatus.VOID))
                        payment.Status = PaymentStatus.VOID;

                    var creditNotes = await _context.CreditNotes.Where(cn => cn.LinkedReturnId == returnId && cn.TenantId == tenantId).ToListAsync();
                    foreach (var cn in creditNotes)
                    {
                        if (cn.AppliedAmount > 0)
                            throw new InvalidOperationException("Cannot reverse return while linked credit note has been applied to invoices.");
                        cn.Status = "cancelled";
                    }

                    ret.Status = ReturnStatus.Reversed;
                    _context.AuditLogs.Add(new AuditLog
                    {
                        OwnerId = tenantId,
                        TenantId = tenantId,
                        UserId = userId,
                        Action = "Sale Return Reversed",
                        Details = $"Return No: {ret.ReturnNo}, Sale ID: {ret.SaleId}, Reason: {reason.Trim()}",
                        CreatedAt = DateTime.UtcNow
                    });
                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    if (ret.Sale?.CustomerId != null)
                    {
                        await _customerService.RecalculateCustomerBalanceAsync(ret.Sale.CustomerId.Value, tenantId);
                    }
                    return await GetSaleReturnByIdAsync(ret.Id);
                }
                catch
                {
                    try { await transaction.RollbackAsync(); } catch { /* transaction may already be aborted */ }
                    finally { DetachReturnAttempt(ret, attemptInventory); }
                    throw;
                }
            });
        }

        public async Task DeleteSaleReturnAsync(int returnId, int tenantId)
        {
            var strategy = _context.Database.CreateExecutionStrategy();
            await strategy.ExecuteAsync(async () =>
            {
                SaleReturn? ret = null;
                using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    await AcquireReturnWorkspaceLockAsync(tenantId);
                    await LockSaleReturnRowAsync(returnId, tenantId);
                    ret = await _context.SaleReturns
                        .Include(r => r.Items).ThenInclude(i => i.SaleItem).ThenInclude(i => i.Product)
                        .FirstOrDefaultAsync(r => r.Id == returnId && r.TenantId == tenantId);
                    if (ret == null) throw new InvalidOperationException("Return not found");
                    await VatReturnWriteGuard.EnsurePeriodOpenAsync(_context, tenantId, ret.ReturnDate);
                    if (ret.Status == ReturnStatus.Approved || ret.Status == ReturnStatus.Reversed)
                        throw new InvalidOperationException("Approved returns cannot be deleted. Use an audited reversal to correct posted return history.");

                    // A malformed or legacy pending return may still have financial children. Never erase
                    // posted ledger rows, or let a return delete cascade across tenant-owned children.
                    var hasLinkedPayments = await _context.Payments.IgnoreQueryFilters()
                        .AnyAsync(p => p.SaleReturnId == returnId);
                    var hasLinkedCreditNotes = await _context.CreditNotes.IgnoreQueryFilters()
                        .AnyAsync(cn => cn.LinkedReturnId == returnId);
                    if (hasLinkedPayments || hasLinkedCreditNotes)
                        throw new InvalidOperationException("Returns with linked payments or credit notes cannot be deleted. Use an audited reversal to correct posted return history.");

                    var customerId = ret.CustomerId;
                    var branchId = ret.BranchId;

                    // Reverse stock for items that had stock restored (StockEffect == true)
                    foreach (var item in ret.Items.Where(_ => ret.Status == ReturnStatus.Approved))
                    {
                        var product = await _context.Products.FirstOrDefaultAsync(p => p.Id == item.ProductId && p.TenantId == tenantId);
                        if (product == null) continue;
                        if (item.StockEffect == true)
                        {
                            var baseQty = SaleCostBasis.BaseQuantity(item.SaleItem, item.Qty);
                            await _context.Database.ExecuteSqlInterpolatedAsync(
                                $@"UPDATE ""Products"" SET ""StockQty"" = ""StockQty"" - {baseQty}, ""UpdatedAt"" = {DateTime.UtcNow} WHERE ""Id"" = {product.Id} AND ""TenantId"" = {tenantId}");
                        }
                        // Reverse damage inventory for damaged items
                        if (item.Condition == "damaged")
                        {
                            var inv = await _context.DamageInventories
                                .FirstOrDefaultAsync(d => d.TenantId == tenantId && d.ProductId == item.ProductId && d.BranchId == branchId);
                            if (inv != null)
                            {
                                var baseQty = SaleCostBasis.BaseQuantity(item.SaleItem, item.Qty);
                                inv.Quantity = Math.Max(0, inv.Quantity - baseQty);
                                inv.UpdatedAt = DateTime.UtcNow;
                            }
                        }
                    }

                    _context.SaleReturnItems.RemoveRange(ret.Items);
                    _context.SaleReturns.Remove(ret);
                    await _context.SaveChangesAsync();
                    await transaction.CommitAsync();

                    if (customerId.HasValue)
                    {
                        await _customerService.RecalculateCustomerBalanceAsync(customerId.Value, tenantId);
                    }
                }
                catch
                {
                    try { await transaction.RollbackAsync(); } catch { /* transaction may already be aborted */ }
                    finally { DetachReturnAttempt(ret, null); }
                    throw;
                }
            });
        }

        private async Task<string> GenerateSaleReturnNumberAsync(int tenantId)
        {
            var today = DateTime.Today.ToString("yyyyMMdd");
            var lastReturn = await _context.SaleReturns
                .Where(r => r.TenantId == tenantId && r.ReturnNo.StartsWith($"RET-{today}"))
                .OrderByDescending(r => r.ReturnNo)
                .FirstOrDefaultAsync();

            int nextNumber = 1;
            if (lastReturn != null)
            {
                var parts = lastReturn.ReturnNo.Split('-');
                if (parts.Length >= 3 && int.TryParse(parts[2], out int lastNum))
                {
                    nextNumber = lastNum + 1;
                }
            }

            return $"RET-{today}-{nextNumber:D4}";
        }

        private async Task<string> GeneratePurchaseReturnNumberAsync(int tenantId)
        {
            var today = DateTime.Today.ToString("yyyyMMdd");
            var lastReturn = await _context.PurchaseReturns
                .Where(r => r.TenantId == tenantId && r.ReturnNo.StartsWith($"PUR-RET-{today}"))
                .OrderByDescending(r => r.ReturnNo)
                .FirstOrDefaultAsync();

            int nextNumber = 1;
            if (lastReturn != null)
            {
                var parts = lastReturn.ReturnNo.Split('-');
                if (parts.Length >= 4 && int.TryParse(parts[3], out int lastNum))
                {
                    nextNumber = lastNum + 1;
                }
            }

            return $"PUR-RET-{today}-{nextNumber:D4}";
        }

        private async Task<SaleReturnDto> GetSaleReturnByIdAsync(int id)
        {
            var saleReturn = await _context.SaleReturns
                .Include(r => r.Sale)
                .Include(r => r.Customer)
                .Include(r => r.Branch)
                .Include(r => r.Route)
                .Include(r => r.CreatedByUser)
                .Include(r => r.Items)
                .ThenInclude(i => i.Product)
                .Include(r => r.Items)
                .ThenInclude(i => i.DamageCategory)
                .FirstOrDefaultAsync(r => r.Id == id);

            if (saleReturn == null) throw new InvalidOperationException("Return not found");
            return MapToSaleReturnDto(saleReturn);
        }

        public async Task<List<CreditNoteDto>> GetCreditNotesAsync(int tenantId, DateTime? fromDate = null, DateTime? toDate = null, int? customerId = null)
        {
            var query = _context.CreditNotes
                .Where(cn => cn.TenantId == tenantId)
                .Include(cn => cn.Customer)
                .Include(cn => cn.LinkedReturn)
                .Include(cn => cn.CreatedByUser)
                .AsQueryable();
            if (fromDate.HasValue)
                query = query.Where(cn => cn.CreatedAt >= fromDate.Value);
            if (toDate.HasValue)
                query = query.Where(cn => cn.CreatedAt < toDate.Value.AddDays(1));
            if (customerId.HasValue)
                query = query.Where(cn => cn.CustomerId == customerId.Value);
            var list = await query.OrderByDescending(cn => cn.CreatedAt).ToListAsync();
            return list.Select(cn => new CreditNoteDto
            {
                Id = cn.Id,
                CustomerId = cn.CustomerId,
                CustomerName = cn.Customer?.Name,
                LinkedReturnId = cn.LinkedReturnId,
                LinkedReturnNo = cn.LinkedReturn?.ReturnNo,
                Amount = cn.Amount,
                AppliedAmount = cn.AppliedAmount,
                Currency = cn.Currency ?? "AED",
                Status = cn.Status ?? "unused",
                CreatedAt = cn.CreatedAt,
                CreatedByName = cn.CreatedByUser?.Name
            }).ToList();
        }

        public Task ApplyCreditNoteAsync(int creditNoteId, int saleId, decimal amountToApply, int userId, int tenantId) =>
            RunInTransactionAsync(() => ApplyCreditNoteCoreAsync(creditNoteId, saleId, amountToApply, userId, tenantId));

        private async Task ApplyCreditNoteCoreAsync(int creditNoteId, int saleId, decimal amountToApply, int userId, int tenantId)
        {
            if (amountToApply <= 0)
                throw new InvalidOperationException("Amount to apply must be greater than zero.");
            var cn = await GetCreditNoteForUpdateAsync(creditNoteId, tenantId);
            if (cn == null)
                throw new InvalidOperationException("Credit note not found.");
            if (cn.Status == "Refunded" || cn.Status == "used")
                throw new InvalidOperationException("This credit note has already been fully used or refunded.");
            var remaining = cn.Amount - cn.AppliedAmount;
            if (amountToApply > remaining)
                throw new InvalidOperationException($"Amount to apply ({amountToApply:N2}) exceeds remaining credit ({remaining:N2}).");
            IQueryable<Sale> saleQuery = _context.Sales;
            if (_context.Database.IsNpgsql())
                saleQuery = _context.Sales.FromSqlInterpolated(
                    $"SELECT * FROM \"Sales\" WHERE \"Id\" = {saleId} AND \"TenantId\" = {tenantId} AND NOT \"IsDeleted\" FOR UPDATE");
            var sale = await saleQuery
                .Include(s => s.Customer)
                .FirstOrDefaultAsync(s => s.Id == saleId && s.TenantId == tenantId);
            if (sale == null)
                throw new InvalidOperationException("Sale not found.");
            if (sale.CustomerId != cn.CustomerId)
                throw new InvalidOperationException("Sale does not belong to the same customer as the credit note.");
            if (sale.IsDeleted)
                throw new InvalidOperationException("Cannot apply credit to a deleted sale.");
            var paymentDate = DateTime.UtcNow;
            await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, paymentDate, sale.BranchId);
            var paidSoFar = await _context.Payments
                .Where(p => p.SaleId == saleId && p.TenantId == tenantId && p.Status == PaymentStatus.CLEARED && p.SaleReturnId == null)
                .SumAsync(p => (decimal?)p.Amount) ?? 0;
            var outstanding = sale.GrandTotal - paidSoFar;
            if (outstanding <= SalePaymentHelpers.SettlementToleranceAed)
                throw new InvalidOperationException("This invoice is already fully paid.");
            var applyAmount = amountToApply > outstanding ? outstanding : amountToApply;
            var returnNo = cn.LinkedReturn?.ReturnNo ?? $"RET-{cn.LinkedReturnId}";
            _context.Payments.Add(new Payment
            {
                TenantId = tenantId,
                OwnerId = tenantId,
                SaleId = saleId,
                SaleReturnId = null,
                CustomerId = cn.CustomerId,
                Amount = applyAmount,
                Mode = PaymentMode.CREDIT,
                Reference = $"Credit applied from return {returnNo}",
                Status = PaymentStatus.CLEARED,
                PaymentDate = paymentDate,
                CreatedBy = userId,
                CreatedAt = paymentDate
            });
            cn.AppliedAmount += applyAmount;
            cn.Status = cn.AppliedAmount >= cn.Amount ? "used" : "partial";
            await _context.SaveChangesAsync();
            await _customerService.RecalculateCustomerBalanceAsync(cn.CustomerId, tenantId);
        }

        public Task RefundCreditNoteAsync(int creditNoteId, int userId, int tenantId) =>
            RunInTransactionAsync(() => RefundCreditNoteCoreAsync(creditNoteId, userId, tenantId));

        private async Task RefundCreditNoteCoreAsync(int creditNoteId, int userId, int tenantId)
        {
            var cn = await GetCreditNoteForUpdateAsync(creditNoteId, tenantId);
            if (cn == null)
                throw new InvalidOperationException("Credit note not found.");
            if (cn.Status == "Refunded")
                throw new InvalidOperationException("This credit note has already been refunded.");
            var remaining = cn.Amount - cn.AppliedAmount;
            if (remaining <= 0)
                throw new InvalidOperationException("No remaining credit to refund.");

            // Link back to the originating sale return for ledger status
            SaleReturn? linkedReturn = null;
            if (cn.LinkedReturnId != null)
            {
                linkedReturn = await _context.SaleReturns
                    .FirstOrDefaultAsync(sr => sr.Id == cn.LinkedReturnId && sr.TenantId == tenantId);
            }

            var paymentDate = DateTime.UtcNow;
            await DailyClosePostingGuard.EnsureOpenAsync(_context, tenantId, paymentDate, linkedReturn?.BranchId);

            var returnNo = cn.LinkedReturn?.ReturnNo ?? $"RET-{cn.LinkedReturnId}";
            _context.Payments.Add(new Payment
            {
                TenantId = tenantId,
                OwnerId = tenantId,
                SaleId = null,
                SaleReturnId = cn.LinkedReturnId,
                CustomerId = cn.CustomerId,
                Amount = remaining,
                Mode = PaymentMode.CASH,
                Reference = $"Refund for credit note (return {returnNo})",
                Status = PaymentStatus.CLEARED,
                PaymentDate = paymentDate,
                CreatedBy = userId,
                CreatedAt = paymentDate
            });
            cn.Status = "Refunded";
            cn.AppliedAmount = cn.Amount;
            if (linkedReturn != null)
            {
                // Ledger disposition: this return has been fully refunded
                linkedReturn.RefundStatus = "Refunded";
            }
            await _context.SaveChangesAsync();
            await _customerService.RecalculateCustomerBalanceAsync(cn.CustomerId, tenantId);
        }

        private async Task RunInTransactionAsync(Func<Task> action)
        {
            await _context.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                await using var transaction = await _context.Database.BeginTransactionAsync();
                try
                {
                    await action();
                    await transaction.CommitAsync();
                }
                catch
                {
                    await transaction.RollbackAsync();
                    throw;
                }
            });
        }

        private async Task<CreditNote?> GetCreditNoteForUpdateAsync(int creditNoteId, int tenantId)
        {
            IQueryable<CreditNote> query = _context.CreditNotes;
            if (_context.Database.IsNpgsql())
            {
                query = _context.CreditNotes.FromSqlInterpolated(
                    $"SELECT * FROM \"CreditNotes\" WHERE \"Id\" = {creditNoteId} AND \"TenantId\" = {tenantId} FOR UPDATE");
            }

            return await query
                .Include(c => c.Customer)
                .Include(c => c.LinkedReturn)
                .FirstOrDefaultAsync(c => c.Id == creditNoteId && c.TenantId == tenantId);
        }

        public async Task<List<DamageReportEntryDto>> GetDamageReportAsync(int tenantId, DateTime? fromDate = null, DateTime? toDate = null, int? branchId = null, int? routeId = null)
        {
            var query = _context.SaleReturnItems
                .Where(sri => sri.Condition != null
                    && (sri.Condition.ToLower() == "damaged" || sri.Condition.ToLower() == "writeoff")
                    && sri.SaleReturn != null
                    && sri.SaleReturn.TenantId == tenantId)
                .Include(sri => sri.SaleReturn!).ThenInclude(r => r!.Sale)
                .Include(sri => sri.SaleReturn!).ThenInclude(r => r!.Customer)
                .Include(sri => sri.SaleReturn!).ThenInclude(r => r!.Branch)
                .Include(sri => sri.SaleReturn!).ThenInclude(r => r!.Route)
                .Include(sri => sri.Product)
                .AsQueryable();
            if (fromDate.HasValue)
                query = query.Where(sri => sri.SaleReturn!.ReturnDate >= fromDate.Value);
            if (toDate.HasValue)
                query = query.Where(sri => sri.SaleReturn!.ReturnDate < toDate.Value.AddDays(1));
            if (branchId.HasValue)
                query = query.Where(sri => sri.SaleReturn!.BranchId == null || sri.SaleReturn.BranchId == branchId.Value);
            if (routeId.HasValue)
                query = query.Where(sri => sri.SaleReturn!.RouteId == null || sri.SaleReturn.RouteId == routeId.Value);
            var items = await query.OrderByDescending(sri => sri.SaleReturn!.ReturnDate).ThenBy(sri => sri.SaleReturn!.ReturnNo).ToListAsync();
            return items.Select(sri => new DamageReportEntryDto
            {
                ReturnId = sri.SaleReturn!.Id,
                ReturnNo = sri.SaleReturn.ReturnNo ?? "",
                ReturnDate = sri.SaleReturn.ReturnDate,
                InvoiceNo = sri.SaleReturn.Sale?.InvoiceNo,
                CustomerName = sri.SaleReturn.Customer?.Name,
                ProductName = sri.Product?.NameEn ?? sri.Product?.Sku,
                Qty = sri.Qty,
                Condition = sri.Condition ?? "",
                LineTotal = sri.LineTotal,
                BranchName = sri.SaleReturn.Branch?.Name,
                RouteName = sri.SaleReturn.Route?.Name
            }).ToList();
        }

        public async Task<byte[]> GenerateReturnBillPdfAsync(int returnId, int tenantId)
        {
            QuestPDF.Settings.License = LicenseType.Community;
            QuestPDF.Settings.CheckIfAllTextGlyphsAreAvailable = false;

            var sr = await _context.SaleReturns
                .Include(r => r.Sale)
                .Include(r => r.Customer)
                .Include(r => r.Items).ThenInclude(i => i.Product)
                .FirstOrDefaultAsync(r => r.Id == returnId && r.TenantId == tenantId);
            if (sr == null)
                throw new InvalidOperationException("Return not found");

            var dto = MapToSaleReturnDto(sr);
            var settings = await _settingsService.GetOwnerSettingsAsync(tenantId);
            var companyName = settings.GetValueOrDefault("COMPANY_NAME_EN") ?? "HexaBill";
            var companyNameAr = settings.GetValueOrDefault("COMPANY_NAME_AR") ?? "";
            var companyAddress = settings.GetValueOrDefault("COMPANY_ADDRESS") ?? "";
            var companyPhone = settings.GetValueOrDefault("COMPANY_PHONE") ?? "";
            var companyTrn = settings.GetValueOrDefault("COMPANY_TRN") ?? "";
            var corporateTaxTrn = settings.GetValueOrDefault("CORPORATE_TAX_TRN") ?? "";
            var currency = settings.GetValueOrDefault("CURRENCY") ?? "AED";
            var returnPolicyHeader = settings.GetValueOrDefault("RETURN_POLICY_HEADER") ?? "";
            var returnPolicyFooter = settings.GetValueOrDefault("RETURN_POLICY_FOOTER") ?? "";
            var returnBillTitle = settings.GetValueOrDefault("RETURN_BILL_TITLE") ?? "SALES RETURN NOTE";
            var vatLine = string.IsNullOrWhiteSpace(companyTrn)
                ? "VAT TRN: To be provided"
                : (HexaBill.Api.Core.Tenancy.SampleVatTrn.DocumentTrnDisplay(companyTrn) is { Length: > 0 } d
                    ? $"VAT TRN: {d}"
                    : "VAT TRN: To be provided");

            var document = Document.Create(container =>
            {
                container.Page(page =>
                {
                    page.Size(PageSizes.A4);
                    page.Margin(15, Unit.Millimetre);
                    page.DefaultTextStyle(x => x.FontSize(9).FontFamily("Arial"));

                    page.Header()
                        .Column(column =>
                        {
                            column.Item().BorderBottom(2).BorderColor(Colors.Black).PaddingBottom(5)
                                .Row(row =>
                                {
                                    row.RelativeItem().Column(col =>
                                    {
                                        col.Item().Text(companyName).FontSize(14).Bold();
                                        if (!string.IsNullOrWhiteSpace(companyNameAr))
                                            col.Item().Text(companyNameAr).FontSize(10);
                                        if (!string.IsNullOrWhiteSpace(companyPhone))
                                            col.Item().Text($"Mob: {companyPhone}").FontSize(9).FontColor(Colors.Grey.Darken2);
                                        col.Item().Text(companyAddress).FontSize(9).FontColor(Colors.Grey.Darken2);
                                        if (!string.IsNullOrWhiteSpace(corporateTaxTrn))
                                            col.Item().Text($"CT Reg. No.: {corporateTaxTrn}").FontSize(8).FontColor(Colors.Grey.Darken2);
                                        col.Item().Text(vatLine).FontSize(8).FontColor(Colors.Grey.Darken2);
                                    });
                                    row.RelativeItem().Column(col =>
                                    {
                                        col.Item().Text(returnBillTitle).FontSize(16).Bold().AlignRight();
                                        col.Item().Text(dto.ReturnNo).FontSize(12).AlignRight();
                                        col.Item().Text(dto.ReturnDate.ToString("dd-MM-yyyy")).FontSize(9).AlignRight();
                                    });
                                });
                            if (!string.IsNullOrEmpty(returnPolicyHeader))
                                column.Item().PaddingTop(4).Text(returnPolicyHeader).FontSize(8).FontColor(Colors.Grey.Darken1);
                        });

                    page.Content()
                        .Column(column =>
                        {
                            column.Item().PaddingTop(10).Row(row =>
                            {
                                row.RelativeItem().Column(col =>
                                {
                                    col.Item().Text("Customer:").Bold();
                                    col.Item().Text(dto.CustomerName ?? "Cash");
                                    col.Item().Text($"Original Invoice: {dto.SaleInvoiceNo}");
                                    if (!string.IsNullOrEmpty(dto.Reason))
                                        col.Item().Text($"Reason: {dto.Reason}");
                                });
                            });

                            column.Item().PaddingTop(12).Table(table =>
                            {
                                table.ColumnsDefinition(columns =>
                                {
                                    columns.RelativeColumn();
                                    columns.ConstantColumn(50);
                                    columns.ConstantColumn(70);
                                    columns.ConstantColumn(70);
                                    columns.ConstantColumn(90);
                                });
                                table.Header(header =>
                                {
                                    header.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Black).Padding(4).Text("Product").Bold());
                                    header.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Black).Padding(4).Text("Qty").Bold());
                                    header.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Black).Padding(4).Text("Unit Price (excl. VAT)").Bold());
                                    header.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Black).Padding(4).Text($"VAT 5% ({currency})").Bold());
                                    header.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Black).Padding(4).Text("Total (incl. VAT)").Bold());
                                });
                                foreach (var item in dto.Items ?? new List<SaleReturnItemDto>())
                                {
                                    table.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Grey.Lighten1).Padding(4).Text(item.ProductName));
                                    table.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Grey.Lighten1).Padding(4).Text(item.QtyReturned.ToString("N2")));
                                    table.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Grey.Lighten1).Padding(4).Text(item.UnitPrice.ToString("N2")));
                                    table.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Grey.Lighten1).Padding(4).Text(item.VatAmount.ToString("N2")));
                                    table.Cell().Element(c => c.BorderBottom(1).BorderColor(Colors.Grey.Lighten1).Padding(4).Text(item.Amount.ToString("N2")));
                                }
                            });

                            column.Item().PaddingTop(10).Row(row =>
                            {
                                row.RelativeItem();
                                row.ConstantItem(120).Column(col =>
                                {
                                    col.Item().Row(r =>
                                    {
                                        r.RelativeItem().Text("Grand Total:").Bold();
                                        r.ConstantItem(80).Text($"{dto.GrandTotal:N2} {currency}").Bold().AlignRight();
                                    });
                                });
                            });

                            if (!string.IsNullOrEmpty(returnPolicyFooter))
                                column.Item().PaddingTop(20).Text(returnPolicyFooter).FontSize(8).FontColor(Colors.Grey.Darken1);
                        });

                    page.Footer()
                        .AlignCenter()
                        .DefaultTextStyle(x => x.FontSize(8).FontColor(Colors.Grey.Medium))
                        .Text(x => { x.CurrentPageNumber(); x.Span(" / "); x.TotalPages(); });
                });
            });

            return document.GeneratePdf();
        }

        private async Task AcquireReturnWorkspaceLockAsync(int tenantId)
        {
            if (_context.Database.IsNpgsql())
                await _context.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({726302}, {tenantId})");
        }

        private async Task LockSaleReturnRowAsync(int returnId, int tenantId)
        {
            if (_context.Database.IsNpgsql())
                await _context.Database.ExecuteSqlInterpolatedAsync(
                    $@"SELECT ""Id"" FROM ""SaleReturns"" WHERE ""Id"" = {returnId} AND ""TenantId"" = {tenantId} FOR UPDATE");
        }

        private async Task LockSaleRowAsync(int saleId, int tenantId)
        {
            if (_context.Database.IsNpgsql())
                await _context.Database.ExecuteSqlInterpolatedAsync(
                    $@"SELECT ""Id"" FROM ""Sales"" WHERE ""Id"" = {saleId} AND ""TenantId"" = {tenantId} FOR UPDATE");
        }

        private async Task LockPurchaseRowAsync(int purchaseId, int tenantId)
        {
            if (_context.Database.IsNpgsql())
                await _context.Database.ExecuteSqlInterpolatedAsync(
                    $@"SELECT ""Id"" FROM ""Purchases"" WHERE ""Id"" = {purchaseId} AND ""TenantId"" = {tenantId} FOR UPDATE");
        }

        private void DetachReturnAttempt(SaleReturn? ret, IEnumerable<InventoryTransaction>? inventory)
        {
            if (ret != null)
                _context.Entry(ret).State = EntityState.Detached;
            if (inventory == null) return;
            foreach (var row in inventory)
                _context.Entry(row).State = EntityState.Detached;
        }

        private async Task<PurchaseReturnDto> GetPurchaseReturnByIdAsync(int id)
        {
            var purchaseReturn = await _context.PurchaseReturns
                .Include(r => r.Purchase)
                .Include(r => r.Items)
                .FirstOrDefaultAsync(r => r.Id == id);

            if (purchaseReturn == null) throw new InvalidOperationException("Return not found");

            return new PurchaseReturnDto
            {
                Id = purchaseReturn.Id,
                PurchaseId = purchaseReturn.PurchaseId,
                PurchaseInvoiceNo = purchaseReturn.Purchase?.InvoiceNo ?? "",
                ReturnNo = purchaseReturn.ReturnNo,
                ReturnDate = purchaseReturn.ReturnDate,
                GrandTotal = purchaseReturn.GrandTotal,
                Reason = purchaseReturn.Reason,
                Status = purchaseReturn.Status.ToString()
            };
        }

        private async Task<string> GetTenantCurrencyCodeAsync(int tenantId)
        {
            var code = await _context.Tenants
                .AsNoTracking()
                .Where(t => t.Id == tenantId)
                .Select(t => t.Currency)
                .FirstOrDefaultAsync();
            return string.IsNullOrWhiteSpace(code) ? "AED" : code.Trim().ToUpperInvariant();
        }

        private static string FormatAuditAmount(decimal amount, string currency) =>
            $"{amount.ToString("N2", CultureInfo.InvariantCulture)} {currency}";
    }
}

