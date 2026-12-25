using System.Net;
using System.Net.Http.Json;
using HexaBill.Api.Data;
using HexaBill.Api.Models.Legacy;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace HexaBill.Tests;

/// <summary>
/// UX-01 / Phase 0: an imported history archive belongs to one tenant. Another tenant must not see its rows,
/// its issuer name or TRN, or its counts through any /api/legacy endpoint. Runs on PostgreSQL
/// (the reconciliation sums are not supported on SQLite). Skips when HEXABILL_TEST_POSTGRES is unset.
/// </summary>
[Collection("HttpPostgresIntegration")]
public class LegacyArchiveHttpIsolationPostgreSqlTests
{
    private const string Issuer = "ZZ-TEST Archive Issuer LLC";
    private const string IssuerTrn = "100000000000099";
    private readonly HttpPostgresIntegrationFixture _fixture;

    public LegacyArchiveHttpIsolationPostgreSqlTests(HttpPostgresIntegrationFixture fixture) => _fixture = fixture;

    private static async Task<int> SeedArchiveForTenantAsync(HexaBillPostgreSqlWebApplicationFactory factory)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.SetRequestTenantScope(null, true);
        var existing = await db.LegacyInvoices.FirstOrDefaultAsync(i => i.TenantId == factory.TenantAId && i.LegacyIssuer == Issuer);
        if (existing != null) return existing.Id;
        var now = DateTime.UtcNow;
        var paid = new LegacyInvoice
        {
            TenantId = factory.TenantAId, SourceInvoiceId = 1, SourceSystem = "ZZTest", LegacyInvoiceNumber = "9001",
            LegacyIssuer = Issuer, SourceLegalTaxId = IssuerTrn, InvoiceDate = now.AddDays(-30), CustomerName = "ZZ-TEST archive customer",
            Status = "Final", IsFinalized = true, IsLocked = true, Subtotal = 100, VatTotal = 5, GrandTotal = 105, TotalAmount = 105,
            PaidAmount = 105, OutstandingCalculated = 0, MigrationRunId = "zz-test", CreatedAt = now
        };
        var pending = new LegacyInvoice
        {
            TenantId = factory.TenantAId, SourceInvoiceId = 2, SourceSystem = "ZZTest", LegacyInvoiceNumber = "9002",
            LegacyIssuer = Issuer, SourceLegalTaxId = IssuerTrn, InvoiceDate = now.AddDays(-20), CustomerName = "ZZ-TEST archive customer",
            Status = "Final", IsFinalized = true, IsLocked = true, Subtotal = 200, VatTotal = 10, GrandTotal = 210, TotalAmount = 210,
            PaidAmount = 0, OutstandingCalculated = 210, ReportedAsPending = true, MigrationRunId = "zz-test", CreatedAt = now
        };
        db.LegacyInvoices.AddRange(paid, pending);
        await db.SaveChangesAsync();
        return paid.Id;
    }

    [SkippableFact]
    public async Task ArchiveInfo_OwnerTenant_SeesOwnIssuerAndCounts()
    {
        var factory = PostgresIntegrationSkip.RequireFactory(_fixture.Factory);
        await SeedArchiveForTenantAsync(factory);
        using var client = HttpIntegrationClient.Create(factory, factory.TenantAId, factory.TenantAId, factory.SlugA);

        var info = await client.GetFromJsonAsync<Envelope<ArchiveInfoStub>>("/api/legacy/archive-info");

        Assert.True(info!.Success);
        Assert.True(info.Data!.HasArchive);
        Assert.Equal(Issuer, info.Data.IssuerName);
        Assert.Equal(IssuerTrn, info.Data.IssuerTaxId);
        Assert.Equal(2, info.Data.InvoiceCount);
        Assert.Equal(1, info.Data.PendingInvoiceCount);
    }

    [SkippableFact]
    public async Task ArchiveInfo_OtherTenant_HasNoArchiveAndNoIdentity()
    {
        var factory = PostgresIntegrationSkip.RequireFactory(_fixture.Factory);
        await SeedArchiveForTenantAsync(factory);
        using var other = HttpIntegrationClient.Create(factory, factory.TenantBId, factory.TenantBId, factory.SlugB);

        var response = await other.GetAsync("/api/legacy/archive-info");
        var body = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.DoesNotContain(Issuer, body);
        Assert.DoesNotContain(IssuerTrn, body);
        var info = System.Text.Json.JsonSerializer.Deserialize<Envelope<ArchiveInfoStub>>(body, JsonOptions);
        Assert.False(info!.Data!.HasArchive);
        Assert.Equal(0, info.Data.InvoiceCount);
        Assert.Equal(0, info.Data.PendingInvoiceCount);
    }

    [SkippableTheory]
    [InlineData("/api/legacy/invoices")]
    [InlineData("/api/legacy/invoices?pendingOnly=true")]
    [InlineData("/api/legacy/invoices/unified")]
    [InlineData("/api/legacy/reconciliation")]
    [InlineData("/api/legacy/payments")]
    [InlineData("/api/legacy/payments/unified")]
    [InlineData("/api/legacy/customers")]
    [InlineData("/api/legacy/opening-receivables")]
    [InlineData("/api/legacy/purchases")]
    [InlineData("/api/legacy/expenses")]
    [InlineData("/api/legacy/suppliers")]
    public async Task ListEndpoints_OtherTenant_NeverReturnArchiveRowsOrIdentity(string path)
    {
        var factory = PostgresIntegrationSkip.RequireFactory(_fixture.Factory);
        await SeedArchiveForTenantAsync(factory);
        using var other = HttpIntegrationClient.Create(factory, factory.TenantBId, factory.TenantBId, factory.SlugB);

        var response = await other.GetAsync(path);
        var body = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.DoesNotContain(Issuer, body);
        Assert.DoesNotContain(IssuerTrn, body);
        Assert.DoesNotContain("9001", body);
        Assert.DoesNotContain("9002", body);
        Assert.DoesNotContain("ZZ-TEST archive customer", body);
    }

    [SkippableFact]
    public async Task Reconciliation_OtherTenant_ReportsZeroTotals()
    {
        var factory = PostgresIntegrationSkip.RequireFactory(_fixture.Factory);
        await SeedArchiveForTenantAsync(factory);
        using var other = HttpIntegrationClient.Create(factory, factory.TenantBId, factory.TenantBId, factory.SlugB);

        var json = await other.GetFromJsonAsync<Envelope<ReconciliationStub>>("/api/legacy/reconciliation");

        Assert.Equal(0, json!.Data!.TotalInvoices);
        Assert.Equal(0m, json.Data.ActiveGrandTotal);
        Assert.Equal(0m, json.Data.PositiveOutstandingSum);
        Assert.Equal(0m, json.Data.UnattributedOpenTotal);
    }

    [SkippableTheory]
    [InlineData("/api/legacy/invoices/{0}")]
    [InlineData("/api/legacy/invoices/{0}/pdf")]
    public async Task DetailEndpoints_OtherTenantInvoiceId_ReturnsNotFound(string pathFormat)
    {
        var factory = PostgresIntegrationSkip.RequireFactory(_fixture.Factory);
        var invoiceId = await SeedArchiveForTenantAsync(factory);
        using var other = HttpIntegrationClient.Create(factory, factory.TenantBId, factory.TenantBId, factory.SlugB);
        using var owner = HttpIntegrationClient.Create(factory, factory.TenantAId, factory.TenantAId, factory.SlugA);

        var path = string.Format(pathFormat, invoiceId);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync(path)).StatusCode);
        if (!path.EndsWith("/pdf", StringComparison.Ordinal))
            Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync(path)).StatusCode);
    }

    private static readonly System.Text.Json.JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    private sealed class Envelope<T>
    {
        public bool Success { get; set; }
        public T? Data { get; set; }
    }

    private sealed class ArchiveInfoStub
    {
        public bool HasArchive { get; set; }
        public string IssuerName { get; set; } = string.Empty;
        public string? IssuerTaxId { get; set; }
        public int InvoiceCount { get; set; }
        public int PendingInvoiceCount { get; set; }
    }

    private sealed class ReconciliationStub
    {
        public int TotalInvoices { get; set; }
        public decimal ActiveGrandTotal { get; set; }
        public decimal PositiveOutstandingSum { get; set; }
        public decimal UnattributedOpenTotal { get; set; }
    }
}
