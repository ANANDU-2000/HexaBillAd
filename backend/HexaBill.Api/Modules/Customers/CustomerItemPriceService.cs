using HexaBill.Api.Data;
using HexaBill.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace HexaBill.Api.Modules.Customers
{
    public class CustomerItemPriceDto
    {
        public int ProductId { get; set; }
        /// <summary>P1-03: the unit this price was billed in (upper-case, as stored on the sale line).</summary>
        public string UnitType { get; set; } = string.Empty;
        /// <summary>VAT-exclusive unit price on that line.</summary>
        public decimal LastUnitPrice { get; set; }
        public int? LastSaleId { get; set; }
        public string? LastInvoiceNo { get; set; }
        /// <summary>Invoice date of the sale the price came from.</summary>
        public DateTime LastSaleDate { get; set; }
    }

    public interface ICustomerItemPriceService
    {
        Task<List<CustomerItemPriceDto>> GetPricesAsync(int tenantId, int customerId, IReadOnlyList<int>? productIds, CancellationToken ct = default);
        Task UpsertFromSaleItemsAsync(int tenantId, int customerId, int saleId, DateTime saleDate, IEnumerable<(int ProductId, decimal UnitPrice)> lines, CancellationToken ct = default);
    }

    public class CustomerItemPriceService : ICustomerItemPriceService
    {
        private readonly AppDbContext _context;
        private readonly ILogger<CustomerItemPriceService> _logger;

        public CustomerItemPriceService(AppDbContext context, ILogger<CustomerItemPriceService> logger)
        {
            _context = context;
            _logger = logger;
        }

        /// <summary>
        /// P1-03: last valid billed price per product AND unit, computed from the invoices themselves:
        /// the VAT-exclusive unit price on the latest finalized, non-cancelled, non-zero invoice for this customer,
        /// ordered by invoice date (then sale id, then line id, so the answer is deterministic).
        /// Voids, edits of older or newer invoices, back-dated invoices and every create path are therefore
        /// reflected automatically. Returns do not change it (owner rule 2026-12-05).
        /// </summary>
        public async Task<List<CustomerItemPriceDto>> GetPricesAsync(
            int tenantId,
            int customerId,
            IReadOnlyList<int>? productIds,
            CancellationToken ct = default)
        {
            var lines = _context.SaleItems.AsNoTracking()
                .Where(i => i.Sale.TenantId == tenantId && i.Sale.CustomerId == customerId
                    && !i.Sale.IsDeleted && i.Sale.IsFinalized && !i.Sale.IsZeroInvoice);
            if (productIds != null && productIds.Count > 0)
            {
                var ids = productIds.Distinct().ToList();
                lines = lines.Where(i => ids.Contains(i.ProductId));
            }

            var candidates = await lines
                .Select(i => new
                {
                    i.Id, i.ProductId, i.UnitType, i.UnitPrice, i.SaleId, i.Sale.InvoiceNo, i.Sale.InvoiceDate
                })
                .ToListAsync(ct);

            return candidates
                .GroupBy(c => (c.ProductId, Unit: NormalizeUnit(c.UnitType)))
                .Select(g => g.OrderByDescending(c => c.InvoiceDate).ThenByDescending(c => c.SaleId).ThenByDescending(c => c.Id).First())
                .Select(c => new CustomerItemPriceDto
                {
                    ProductId = c.ProductId,
                    UnitType = NormalizeUnit(c.UnitType),
                    LastUnitPrice = c.UnitPrice,
                    LastSaleId = c.SaleId,
                    LastInvoiceNo = c.InvoiceNo,
                    LastSaleDate = c.InvoiceDate
                })
                .OrderBy(d => d.ProductId).ThenBy(d => d.UnitType)
                .ToList();
        }

        private static string NormalizeUnit(string? unit) =>
            string.IsNullOrWhiteSpace(unit) ? "CRTN" : unit.Trim().ToUpperInvariant();

        /// <summary>
        /// Legacy cache writer for the CustomerItemPrices table. Since P1-03 (2026-12-05) nothing reads that table
        /// and sale saves no longer call this (a first-time race on its unique index could roll back a whole sale).
        /// Kept until the table is retired with owner approval.
        /// </summary>
        public async Task UpsertFromSaleItemsAsync(
            int tenantId,
            int customerId,
            int saleId,
            DateTime saleDate,
            IEnumerable<(int ProductId, decimal UnitPrice)> lines,
            CancellationToken ct = default)
        {
            try
            {
                var byProduct = lines
                    .Where(l => l.ProductId > 0)
                    .GroupBy(l => l.ProductId)
                    .Select(g => g.Last())
                    .ToList();
                if (byProduct.Count == 0) return;

                var productIds = byProduct.Select(x => x.ProductId).ToList();
                var existing = await _context.CustomerItemPrices
                    .Where(p => p.TenantId == tenantId && p.CustomerId == customerId && productIds.Contains(p.ProductId))
                    .ToListAsync(ct);
                var map = existing.ToDictionary(e => e.ProductId);
                var now = DateTime.UtcNow;

                foreach (var line in byProduct)
                {
                    if (map.TryGetValue(line.ProductId, out var row))
                    {
                        row.LastUnitPrice = line.UnitPrice;
                        row.LastSaleId = saleId;
                        row.LastSaleDate = saleDate;
                        row.UpdatedAt = now;
                    }
                    else
                    {
                        _context.CustomerItemPrices.Add(new CustomerItemPrice
                        {
                            TenantId = tenantId,
                            CustomerId = customerId,
                            ProductId = line.ProductId,
                            LastUnitPrice = line.UnitPrice,
                            LastSaleId = saleId,
                            LastSaleDate = saleDate,
                            UpdatedAt = now
                        });
                    }
                }

                await _context.SaveChangesAsync(ct);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "CustomerItemPrice upsert failed tenant={TenantId} customer={CustomerId} sale={SaleId}",
                    tenantId, customerId, saleId);
                throw;
            }
        }
    }
}
