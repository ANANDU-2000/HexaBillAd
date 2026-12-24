using System.Net;
using System.Net.Http.Json;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using HexaBill.Api.Models.Legacy;
using HexaBill.Api.Modules.Reports;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace HexaBill.Tests;

/// <summary>Server side of the bugs found in the local page sweep of 2026-12-24.</summary>
[Collection("HttpIntegration")]
public class PageSweepRegressionTests
{
    private readonly HexaBillWebApplicationFactory _factory;

    public PageSweepRegressionTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    [Theory]
    [InlineData("/api/settings")]
    [InlineData("/api/settings/company")]
    [InlineData("/api/settings/logo-data-uri")]
    public async Task PlatformAdminOutsideAWorkspace_GetsBadRequest_NotServerError(string url)
    {
        using var admin = HttpIntegrationClient.CreatePlatformAdmin(_factory);
        var response = await admin.GetAsync(url);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Enter a company workspace", await response.Content.ReadAsStringAsync());

        using var owner = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync(url)).StatusCode);
    }

    [Fact]
    public async Task ArchiveSummary_NamesOnlyTheTenantsOwnIssuer()
    {
        using var a = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        using var b = HttpIntegrationClient.Create(_factory, 2, "tenantb");
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.SetRequestTenantScope(1, false);
        var rows = new[] { Archive("OLD-1"), Archive("OLD-2") };
        db.LegacyInvoices.AddRange(rows);
        await db.SaveChangesAsync();
        try
        {
            var own = await Summary(a);
            Assert.Equal("Old Issuer LLC", own.IssuerName);
            Assert.Equal("100000000000077", own.IssuerTrn);
            Assert.Equal(2, own.TotalInvoices);

            var other = await Summary(b);
            Assert.Null(other.IssuerName);
            Assert.Null(other.IssuerTrn);
            Assert.Equal(0, other.TotalInvoices);
            Assert.Equal(0m, other.UnattributedOpenTotal);

            rows[1].LegacyIssuer = "Second Issuer LLC";
            await db.SaveChangesAsync();
            Assert.Null((await Summary(a)).IssuerName);
            Assert.Null((await Summary(a)).IssuerTrn);
        }
        finally
        {
            db.LegacyInvoices.RemoveRange(rows);
            await db.SaveChangesAsync();
        }
    }

    [Fact]
    public async Task OutstandingCustomers_DaysZero_ListsEveryDebtorOfThisTenant()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite("Data Source=:memory:").Options);
        await db.Database.OpenConnectionAsync();
        await db.Database.EnsureCreatedAsync();
        await db.Database.ExecuteSqlRawAsync("PRAGMA foreign_keys = OFF");
        db.SetRequestTenantScope(10, true);
        var now = DateTime.UtcNow;
        db.Customers.AddRange(
            Debtor(1, 10, 105m), Debtor(2, 10, 105m), Debtor(3, 10, 40m), Debtor(4, 10, 0m), Debtor(5, 11, 999m));
        db.Sales.AddRange(Bill(1, 10, 1, 105m, now), Bill(2, 10, 2, 105m, now.AddDays(-40)), Bill(5, 11, 5, 999m, now.AddDays(-40)));
        await db.SaveChangesAsync();
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var reports = new ReportService(db, null!, null!, null!, null!, cache, NullLogger<ReportService>.Instance,
            new TimeZoneService(), new VatReturnReportService(db, NullLogger<VatReturnReportService>.Instance));

        // Billed today (1), billed 40 days ago (2) and an opening balance with no invoice (3).
        var all = await reports.GetOutstandingCustomersAsync(10, days: 0);
        Assert.Equal(new[] { 1, 2, 3 }, all.Items.Select(c => c.Id));
        Assert.Equal(250m, all.Items.Sum(c => c.PendingBalance));

        var pages = new List<int>();
        for (var page = 1; page <= 3; page++)
            pages.AddRange((await reports.GetOutstandingCustomersAsync(10, page, 1, 0)).Items.Select(c => c.Id));
        Assert.Equal(new[] { 1, 2, 3 }, pages);

        // The aged reports keep their meaning.
        Assert.Equal(new[] { 2 }, (await reports.GetOutstandingCustomersAsync(10, days: 30)).Items.Select(c => c.Id));
    }

    private static async Task<SummaryStub> Summary(HttpClient client)
        => (await client.GetFromJsonAsync<Envelope>("/api/legacy/reconciliation"))!.Data!;

    private static LegacyInvoice Archive(string number) => new()
    {
        TenantId = 1, SourceInvoiceId = number.GetHashCode() & 0xFFFFFF, LegacyInvoiceNumber = number, LegacyIssuer = "Old Issuer LLC",
        SourceLegalTaxId = "100000000000077", InvoiceDate = DateTime.UtcNow, Status = "Paid", GrandTotal = 10, PaidAmount = 10
    };

    private static Customer Debtor(int id, int tenantId, decimal balance) => new()
    {
        Id = id, TenantId = tenantId, OwnerId = tenantId, Name = $"Debtor {id}", PendingBalance = balance, Balance = balance,
        CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
    };

    private static Sale Bill(int id, int tenantId, int customerId, decimal total, DateTime date) => new()
    {
        Id = id, TenantId = tenantId, OwnerId = tenantId, CustomerId = customerId, InvoiceNo = $"B-{id}", GrandTotal = total,
        TotalAmount = total, PaymentStatus = SalePaymentStatus.Pending, InvoiceDate = date, CreatedAt = date, CreatedBy = 1
    };

    private sealed class Envelope { public SummaryStub? Data { get; set; } }

    private sealed class SummaryStub
    {
        public int TotalInvoices { get; set; }
        public decimal UnattributedOpenTotal { get; set; }
        public string? IssuerName { get; set; }
        public string? IssuerTrn { get; set; }
    }
}
