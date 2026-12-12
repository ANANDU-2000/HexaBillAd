using HexaBill.Api.Data;
using HexaBill.Api.Models;
using HexaBill.Api.Models.Legacy;
using HexaBill.Api.Modules.Payments;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace HexaBill.Tests.Billing
{
    /// <summary>
    /// Recovery coverage for cancelled payments: a void must reverse a historical invoice cache,
    /// and an Admin restore/edit must re-apply it exactly once.
    /// </summary>
    public class PaymentRestoreTests
    {
        private const int TenantId = 10;
        private const int UserId = 1;
        private const int CustomerId = 1;
        private const int LegacyInvoiceId = 701;

        private static async Task<AppDbContext> DatabaseAsync(decimal grandTotal = 1203m, decimal paidAmount = 0m)
        {
            var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite("Data Source=:memory:").Options);
            db.SetRequestTenantScope(TenantId, false);
            await db.Database.OpenConnectionAsync();
            await db.Database.EnsureCreatedAsync();
            PaymentAllocationTests.Seed(db, TenantId, UserId);
            db.LegacyInvoices.Add(new LegacyInvoice
            {
                Id = LegacyInvoiceId,
                TenantId = TenantId,
                SourceInvoiceId = 7701,
                SourceSystem = "Starplus",
                LegacyInvoiceNumber = "4093",
                LegacyIssuer = "Starplus Foodstuff Trading",
                InvoiceDate = new DateTime(2026, 3, 30, 0, 0, 0, DateTimeKind.Utc),
                DestinationCustomerId = CustomerId,
                GrandTotal = grandTotal,
                TotalAmount = grandTotal,
                PaidAmount = paidAmount,
                OutstandingCalculated = Math.Max(0m, grandTotal - paidAmount),
                Status = paidAmount > 0 ? "Partial" : "Pending",
                IsDeleted = false
            });
            await db.SaveChangesAsync();
            db.ChangeTracker.Clear();
            return db;
        }

        private static PaymentService Service(AppDbContext db) =>
            new(db, NullLogger<PaymentService>.Instance, new ValidationService(db), null!, null!);

        [Fact]
        public async Task LedgerSummary_MatchesFullLedgerTotals()
        {
            await using var db = await DatabaseAsync();
            var service = Service(db);
            await service.CreatePaymentAsync(new CreatePaymentRequest
            {
                SaleId = -LegacyInvoiceId, CustomerId = CustomerId, Amount = 530m, Mode = "CASH"
            }, UserId, TenantId);
            db.ChangeTracker.Clear();

            var customers = new HexaBill.Api.Modules.Customers.CustomerService(db);
            var entries = await customers.GetCustomerLedgerAsync(CustomerId, TenantId);
            var summary = await customers.GetCustomerLedgerSummaryAsync(CustomerId, TenantId);

            Assert.Equal(entries.Where(e => e.Type == "Invoice" || e.Type == "Sale").Sum(e => e.Debit), summary.TotalSales);
            Assert.Equal(entries.Where(e => e.Type == "Payment").Sum(e => e.Credit), summary.TotalPayments);
            Assert.Equal(summary.TotalSales - summary.TotalPayments, summary.Outstanding);
            Assert.Equal(entries[^1].Balance, summary.ClosingBalance);
            Assert.Equal(entries.Count, summary.EntryCount);
        }

        [Fact]
        public async Task Void_ClearedLegacyPayment_ReversesHistoricalPaidCache()
        {
            await using var db = await DatabaseAsync();
            var service = Service(db);

            var created = await service.CreatePaymentAsync(new CreatePaymentRequest
            {
                SaleId = -LegacyInvoiceId, CustomerId = CustomerId, Amount = 530m, Mode = "CASH"
            }, UserId, TenantId);
            db.ChangeTracker.Clear();
            Assert.Equal(530m, (await db.LegacyInvoices.AsNoTracking().SingleAsync(i => i.Id == LegacyInvoiceId)).PaidAmount);

            Assert.True(await service.DeletePaymentAsync(created.Payment.Id, UserId, TenantId));

            db.ChangeTracker.Clear();
            var invoice = await db.LegacyInvoices.AsNoTracking().SingleAsync(i => i.Id == LegacyInvoiceId);
            Assert.Equal(0m, invoice.PaidAmount);
            Assert.Equal(1203m, invoice.OutstandingCalculated);
            Assert.Equal("Pending", invoice.Status);
        }

        [Fact]
        public async Task Restore_AlreadyCountedLegacyPayment_DoesNotDoubleCount()
        {
            await using var db = await DatabaseAsync(paidAmount: 530m);
            var now = DateTime.UtcNow;
            db.Payments.Add(new Payment
            {
                OwnerId = TenantId, TenantId = TenantId, LegacyInvoiceId = LegacyInvoiceId,
                CustomerId = CustomerId, Amount = 530m, Mode = PaymentMode.CREDIT, Status = PaymentStatus.VOID,
                PaymentDate = now, CreatedBy = UserId, CreatedAt = now, UpdatedAt = now
            });
            await db.SaveChangesAsync();
            var paymentId = await db.Payments.Select(p => p.Id).SingleAsync();
            db.ChangeTracker.Clear();

            var restored = await Service(db).RestorePaymentAsync(paymentId, UserId, TenantId, "Recover Starplus 4093");

            Assert.NotNull(restored);
            Assert.Equal("CLEARED", restored!.Status);
            db.ChangeTracker.Clear();
            var invoice = await db.LegacyInvoices.AsNoTracking().SingleAsync(i => i.Id == LegacyInvoiceId);
            Assert.Equal(530m, invoice.PaidAmount);
            Assert.Equal(673m, invoice.OutstandingCalculated);
            Assert.Equal("Partial", invoice.Status);
            // Historical payments never reduce the live customer balance.
            Assert.Equal(100m, (await db.Customers.AsNoTracking().SingleAsync(c => c.Id == CustomerId)).Balance);
            Assert.Equal("Payment Restored", (await db.AuditLogs.AsNoTracking().SingleAsync(a => a.Action == "Payment Restored")).Action);
        }

        [Fact]
        public async Task AdminEdit_ClearedCreditLegacyPayment_AmountCorrectionKeepsCleared()
        {
            // Live mistake: 530.00 CREDIT was keyed instead of 30.00. Correcting the amount must
            // keep the row CLEARED (not flip CREDIT to PENDING) and remove exactly 500.00 from paid.
            await using var db = await DatabaseAsync(paidAmount: 530m);
            var now = DateTime.UtcNow;
            db.Payments.Add(new Payment
            {
                OwnerId = TenantId, TenantId = TenantId, LegacyInvoiceId = LegacyInvoiceId,
                CustomerId = CustomerId, Amount = 530m, Mode = PaymentMode.CREDIT, Status = PaymentStatus.CLEARED,
                PaymentDate = now, CreatedBy = UserId, CreatedAt = now, UpdatedAt = now
            });
            await db.SaveChangesAsync();
            var paymentId = await db.Payments.Select(p => p.Id).SingleAsync();
            db.ChangeTracker.Clear();

            var updated = await Service(db).UpdatePaymentAsync(paymentId, new UpdatePaymentRequest
            {
                Amount = 30m, Mode = "CREDIT", PaymentDate = now
            }, UserId, TenantId, allowVoided: true);

            Assert.NotNull(updated);
            Assert.Equal("CLEARED", updated!.Status);
            Assert.Equal(30m, updated.Amount);
            db.ChangeTracker.Clear();
            var invoice = await db.LegacyInvoices.AsNoTracking().SingleAsync(i => i.Id == LegacyInvoiceId);
            Assert.Equal(30m, invoice.PaidAmount);
            Assert.Equal(1173m, invoice.OutstandingCalculated);
            Assert.Equal("Partial", invoice.Status);
        }

        [Fact]
        public async Task AdminEdit_VoidedLegacyPayment_ReappliesOnce()
        {
            await using var db = await DatabaseAsync(paidAmount: 530m);
            var now = DateTime.UtcNow;
            db.Payments.Add(new Payment
            {
                OwnerId = TenantId, TenantId = TenantId, LegacyInvoiceId = LegacyInvoiceId,
                CustomerId = CustomerId, Amount = 530m, Mode = PaymentMode.CREDIT, Status = PaymentStatus.VOID,
                PaymentDate = now, CreatedBy = UserId, CreatedAt = now, UpdatedAt = now
            });
            await db.SaveChangesAsync();
            var paymentId = await db.Payments.Select(p => p.Id).SingleAsync();
            db.ChangeTracker.Clear();

            var updated = await Service(db).UpdatePaymentAsync(paymentId, new UpdatePaymentRequest
            {
                Amount = 530m, Mode = "CREDIT", Status = "CLEARED", PaymentDate = now
            }, UserId, TenantId, allowVoided: true);

            Assert.NotNull(updated);
            Assert.Equal("CLEARED", updated!.Status);
            db.ChangeTracker.Clear();
            Assert.Equal(530m, (await db.LegacyInvoices.AsNoTracking().SingleAsync(i => i.Id == LegacyInvoiceId)).PaidAmount);
        }

        [Fact]
        public async Task NonAdmin_CannotEditOrRestoreVoidedPayment()
        {
            await using var db = await DatabaseAsync();
            var service = Service(db);
            var created = await service.CreatePaymentAsync(new CreatePaymentRequest
            {
                SaleId = -LegacyInvoiceId, CustomerId = CustomerId, Amount = 100m, Mode = "CASH"
            }, UserId, TenantId);
            await service.DeletePaymentAsync(created.Payment.Id, UserId, TenantId);

            await Assert.ThrowsAsync<ArgumentException>(() => service.UpdatePaymentAsync(
                created.Payment.Id,
                new UpdatePaymentRequest { Amount = 100m, Mode = "CASH" },
                UserId, TenantId, allowVoided: false));
        }

        [Fact]
        public async Task AdminEdit_VoidedLivePayment_ReactivatesInvoiceAndBalance()
        {
            await using var db = await DatabaseAsync();
            var service = Service(db);
            var now = DateTime.UtcNow;
            var created = await service.CreatePaymentAsync(new CreatePaymentRequest
            {
                SaleId = 1, CustomerId = CustomerId, Amount = 40m, Mode = "CASH", PaymentDate = now
            }, UserId, TenantId);
            await service.DeletePaymentAsync(created.Payment.Id, UserId, TenantId);

            var updated = await service.UpdatePaymentAsync(created.Payment.Id, new UpdatePaymentRequest
            {
                Amount = 25m, Mode = "CASH", Status = "CLEARED", PaymentDate = now
            }, UserId, TenantId, allowVoided: true);

            Assert.NotNull(updated);
            Assert.Equal("CLEARED", updated!.Status);
            Assert.Equal(25m, updated.Amount);
            db.ChangeTracker.Clear();
            var sale = await db.Sales.AsNoTracking().SingleAsync(s => s.Id == 1);
            Assert.Equal(25m, sale.PaidAmount);
            Assert.Equal(SalePaymentStatus.Partial, sale.PaymentStatus);
            Assert.Equal(75m, (await db.Customers.AsNoTracking().SingleAsync(c => c.Id == CustomerId)).Balance);
        }
    }
}
