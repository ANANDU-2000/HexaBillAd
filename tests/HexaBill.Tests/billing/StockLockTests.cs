using HexaBill.Api.Core.Infrastructure;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using HexaBill.Api.Modules.Reports;
using HexaBill.Api.Modules.Sales;
using HexaBill.Api.Modules.SuperAdmin;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace HexaBill.Tests;

/// <summary>
/// SuperAdmin "stock_lock" tenant flag: while on, no invoice path may take stock below zero,
/// even when the owner's ALLOW_NEGATIVE_STOCK setting says "true".
/// </summary>
public class StockLockTests
{
    private const string Locked = "[\"stock_lock\"]";

    [Fact]
    public async Task Create_OverStock_IsRejected_WhenLocked_EvenIfOwnerAllowsNegative()
    {
        await using var db = await DatabaseAsync(stockQty: 0, featuresJson: Locked);
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Service(db, ownerAllowsNegative: true).CreateSaleAsync(Request("LOCK-1", qty: 2), 1, 10));

        Assert.Contains("Insufficient stock", error.Message);
        db.ChangeTracker.Clear();
        Assert.Equal(0m, (await db.Products.AsNoTracking().SingleAsync()).StockQty);
        Assert.Empty(await db.Sales.AsNoTracking().ToListAsync());
        Assert.Empty(await db.InventoryTransactions.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task Create_WithinStock_Succeeds_WhenLocked()
    {
        await using var db = await DatabaseAsync(stockQty: 5, featuresJson: Locked);
        await Service(db, ownerAllowsNegative: true).CreateSaleAsync(Request("LOCK-2", qty: 5), 1, 10);

        db.ChangeTracker.Clear();
        Assert.Equal(0m, (await db.Products.AsNoTracking().SingleAsync()).StockQty);
        Assert.Single(await db.Sales.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task Create_OverStock_StillAllowed_WhenNotLocked_AndOwnerAllowsNegative()
    {
        await using var db = await DatabaseAsync(stockQty: 0, featuresJson: "[\"sale_cost_snapshots\"]");
        await Service(db, ownerAllowsNegative: true).CreateSaleAsync(Request("OPEN-1", qty: 2), 1, 10);

        db.ChangeTracker.Clear();
        Assert.Equal(-2m, (await db.Products.AsNoTracking().SingleAsync()).StockQty);
    }

    [Fact]
    public async Task Override_OverStock_IsRejected_WhenLocked()
    {
        await using var db = await DatabaseAsync(stockQty: 1, featuresJson: Locked);
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Service(db, ownerAllowsNegative: true).CreateSaleWithOverrideAsync(Request("OVR-1", qty: 3), "rush", 1, 10));

        Assert.Contains("Stock lock is on", error.Message);
        db.ChangeTracker.Clear();
        Assert.Equal(1m, (await db.Products.AsNoTracking().SingleAsync()).StockQty);
        Assert.Empty(await db.Sales.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task Edit_IncreasingQtyBeyondStock_IsRejected_WhenLocked()
    {
        await using var db = await DatabaseAsync(stockQty: 1, featuresJson: Locked, existingSaleQty: 2);
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Service(db, ownerAllowsNegative: true).UpdateSaleAsync(1, new CreateSaleRequest
            {
                Items = [new SaleItemRequest { ProductId = 1, Qty = 10, UnitPrice = 10 }]
            }, 1, 10));

        Assert.Contains("Insufficient stock", error.Message, StringComparison.OrdinalIgnoreCase);
        db.ChangeTracker.Clear();
        Assert.Equal(1m, (await db.Products.AsNoTracking().SingleAsync()).StockQty);
        Assert.Equal(2m, (await db.SaleItems.AsNoTracking().SingleAsync()).Qty);
    }

    [Fact]
    public async Task OwnerSettings_ReportLocked_AndCannotReEnableNegativeStock()
    {
        await using var db = await DatabaseAsync(stockQty: 0, featuresJson: Locked);
        db.Settings.Add(new Setting { Key = "ALLOW_NEGATIVE_STOCK", Value = "true", OwnerId = 10, TenantId = 10, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        var settings = new SettingsService(db);

        var current = await settings.GetOwnerSettingsAsync(10);
        Assert.Equal("false", current["ALLOW_NEGATIVE_STOCK"]);
        Assert.Equal("true", current["ALLOW_NEGATIVE_STOCK_LOCKED"]);

        var error = await Assert.ThrowsAsync<ArgumentException>(() =>
            settings.UpdateOwnerSettingsBulkAsync(10, new Dictionary<string, string> { ["ALLOW_NEGATIVE_STOCK"] = "true" }));
        Assert.Contains("Stock lock", error.Message);
        await Assert.ThrowsAsync<ArgumentException>(() =>
            settings.UpdateOwnerSettingsBulkAsync(10, new Dictionary<string, string> { ["ALLOW_NEGATIVE_STOCK_LOCKED"] = "false" }));

        // Saving the page with the locked (false) value still works.
        Assert.True(await settings.UpdateOwnerSettingsBulkAsync(10, new Dictionary<string, string> { ["ALLOW_NEGATIVE_STOCK"] = "false" }));
    }

    [Fact]
    public async Task OwnerSettings_Unlocked_OwnerKeepsControl()
    {
        await using var db = await DatabaseAsync(stockQty: 0, featuresJson: null);
        var settings = new SettingsService(db);

        Assert.True(await settings.UpdateOwnerSettingsBulkAsync(10, new Dictionary<string, string> { ["ALLOW_NEGATIVE_STOCK"] = "true" }));
        var current = await settings.GetOwnerSettingsAsync(10);
        Assert.Equal("true", current["ALLOW_NEGATIVE_STOCK"]);
        Assert.False(current.ContainsKey("ALLOW_NEGATIVE_STOCK_LOCKED"));
    }

    private static CreateSaleRequest Request(string invoiceNo, decimal qty) => new()
    {
        InvoiceNo = invoiceNo,
        Items = [new SaleItemRequest { ProductId = 1, Qty = qty, UnitPrice = 10 }]
    };

    private static SaleService Service(AppDbContext db, bool ownerAllowsNegative) =>
        new(db, null!, null!, new InvoiceNumbers().Object, new ValidationService(db), null!, null!, new UtcTime(), null!, new NoBranchSchema(), null!,
            new VatValidation().Object, new NegativeStockSetting(ownerAllowsNegative), null!, NullLogger<SaleService>.Instance);

    [Fact]
    public async Task FrozenHub2_IsAlwaysStockLocked_WithoutFeatureFlag()
    {
        await using var db = await DatabaseAsync(stockQty: 0, featuresJson: "[\"sale_cost_snapshots\"]", subdomain: "frozenhub2");
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Service(db, ownerAllowsNegative: true).CreateSaleAsync(Request("FH2-1", qty: 1), 1, 10));
        Assert.Contains("Insufficient stock", error.Message);
        db.ChangeTracker.Clear();
        Assert.Empty(await db.Sales.AsNoTracking().ToListAsync());

        var current = await new SettingsService(db).GetOwnerSettingsAsync(10);
        Assert.Equal("true", current["ALLOW_NEGATIVE_STOCK_LOCKED"]);
    }

    [Theory]
    [InlineData("frozenhub2", null, true)]
    [InlineData("FROZENHUB2", "[]", true)]
    [InlineData("frozenhub", null, false)]
    [InlineData("other", "[\"stock_lock\"]", true)]
    [InlineData(null, null, false)]
    public void StockLockPolicy(string? subdomain, string? featuresJson, bool expected) =>
        Assert.Equal(expected, TenantFeatureFlags.IsStockLocked(subdomain, featuresJson));

    private static async Task<AppDbContext> DatabaseAsync(decimal stockQty, string? featuresJson, decimal? existingSaleQty = null, string subdomain = "stock-lock")
    {
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite("Data Source=:memory:").Options);
        db.SetRequestTenantScope(10, false);
        await db.Database.OpenConnectionAsync();
        await db.Database.EnsureCreatedAsync();
        var now = DateTime.UtcNow;
        db.Tenants.Add(new Tenant { Id = 10, Name = "Stock lock", Subdomain = subdomain, FeaturesJson = featuresJson });
        db.Users.Add(new User { Id = 1, TenantId = 10, OwnerId = 10, Name = "Owner", Email = "lock@example.test", PasswordHash = "x", Role = UserRole.Owner, CreatedAt = now });
        db.Products.Add(new Product
        {
            Id = 1, TenantId = 10, OwnerId = 10, NameEn = "Chicken", Sku = "CHK-1", StockQty = stockQty,
            ConversionToBase = 1, CostPrice = 5, UnitType = "CRTN", CreatedAt = now, UpdatedAt = now
        });
        if (existingSaleQty is decimal q)
        {
            db.Sales.Add(new Sale { Id = 1, TenantId = 10, OwnerId = 10, CreatedBy = 1, InvoiceNo = "LOCK-EDIT-1", InvoiceDate = now, CreatedAt = now, GrandTotal = q * 10, IsFinalized = true });
            db.SaleItems.Add(new SaleItem { Id = 1, SaleId = 1, ProductId = 1, UnitType = "CRTN", Qty = q, UnitPrice = 10, LineTotal = q * 10 });
        }
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private sealed class NegativeStockSetting(bool allow) : ISettingsService
    {
        public Task<Dictionary<string, string>> GetOwnerSettingsAsync(int tenantId) => Task.FromResult(new Dictionary<string, string>());
        public Task<string?> GetSettingValueAsync(int tenantId, string key) =>
            Task.FromResult<string?>(string.Equals(key, "ALLOW_NEGATIVE_STOCK", StringComparison.OrdinalIgnoreCase) ? (allow ? "true" : "false") : null);
        public Task<bool> UpdateOwnerSettingAsync(int tenantId, string key, string value) => throw new NotSupportedException();
        public Task<bool> UpdateOwnerSettingsBulkAsync(int tenantId, Dictionary<string, string> settings) => throw new NotSupportedException();
        public Task<CompanySettings> GetCompanySettingsAsync(int tenantId) => Task.FromResult(new CompanySettings { VatNumber = "123456789012345" });
        public Task<LogoMetadata?> GetLogoMetadataAsync(int tenantId) => throw new NotSupportedException();
        public Task ClearLogoAsync(int tenantId) => throw new NotSupportedException();
        public Task ClearStampAsync(int tenantId) => throw new NotSupportedException();
        public Task ClearSignatureAsync(int tenantId) => throw new NotSupportedException();
        public Task<int> CountOtherTenantsSharingVatTrnAsync(int tenantId, string? vatTrn) => Task.FromResult(0);
    }

    private sealed class NoBranchSchema : ISalesSchemaService
    {
        public Task<bool> SalesHasBranchIdAndRouteIdAsync() => Task.FromResult(false);
        public void ClearColumnCheckCache() { }
    }

    private sealed class VatValidation : InterfaceStub<IVatReturnValidationService>
    {
        public VatValidation() => When(nameof(IVatReturnValidationService.IsTransactionDateInLockedPeriodAsync), _ => Task.FromResult(false));
    }

    private sealed class InvoiceNumbers : InterfaceStub<IInvoiceNumberService>
    {
        public InvoiceNumbers()
        {
            When(nameof(IInvoiceNumberService.ValidateInvoiceNumberAsync), _ => Task.FromResult(true));
            When(nameof(IInvoiceNumberService.GenerateNextInvoiceNumberInTransactionAsync), _ => Task.FromResult("INV-AUTO"));
            When(nameof(IInvoiceNumberService.GenerateNextInvoiceNumberAsync), _ => Task.FromResult("INV-OVR"));
        }
    }

    private sealed class UtcTime : ITimeZoneService
    {
        public DateTime GetCurrentTime() => DateTime.UtcNow;
        public DateTime GetCurrentDate() => DateTime.UtcNow.Date;
        public DateTime GetDefaultInvoiceDateUtc() => DateTime.UtcNow;
        public DateTime ConvertToGst(DateTime utcDateTime) => utcDateTime;
        public DateTime ConvertToUtc(DateTime gstDateTime) => gstDateTime;
        public TimeZoneInfo GetGstTimeZone() => TimeZoneInfo.Utc;
    }
}
