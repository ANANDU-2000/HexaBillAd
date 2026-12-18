using System.Security.Claims;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using HexaBill.Api.Modules.Sales;
using HexaBill.Api.Modules.SuperAdmin;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace HexaBill.Tests;

/// <summary>
/// SuperAdmin "invoice_delete_owner_only" tenant flag (FrozenHub 2 is pinned): Admin and Staff
/// logins get 403 and the sale service is never reached; Owner keeps the right; other tenants are unchanged.
/// </summary>
public class InvoiceDeleteOwnerOnlyTests
{
    private const string Flagged = "[\"invoice_delete_owner_only\"]";

    [Theory]
    [InlineData("Admin", "frozenhub2", null)]
    [InlineData("Admin", "FROZENHUB2", "[]")]
    [InlineData("Admin", "other", Flagged)]
    [InlineData("Staff", "frozenhub2", null)]
    public async Task NonOwner_IsRefused_AndSaleServiceIsNotCalled(string role, string subdomain, string? featuresJson)
    {
        await using var db = await DatabaseAsync(subdomain, featuresJson);
        var sales = new CountingSales();

        var result = await Controller(db, sales, role, tenantId: 10).DeleteSale(5);

        var body = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(403, body.StatusCode);
        var response = Assert.IsType<ApiResponse<bool>>(body.Value);
        Assert.False(response.Success);
        Assert.Contains("Owner", response.Message);
        Assert.Equal(0, sales.DeleteCalls);
    }

    [Theory]
    [InlineData("Owner", "frozenhub2", null)]
    [InlineData("SystemAdmin", "frozenhub2", null)]
    [InlineData("Owner", "other", Flagged)]
    public async Task Owner_StillDeletes_WhenFlagged(string role, string subdomain, string? featuresJson)
    {
        await using var db = await DatabaseAsync(subdomain, featuresJson);
        var sales = new CountingSales();

        var result = await Controller(db, sales, role, tenantId: 10).DeleteSale(5);

        Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(1, sales.DeleteCalls);
        Assert.Equal((5, 10), sales.LastDelete);
    }

    [Theory]
    [InlineData("Admin", "other", null)]
    [InlineData("Admin", "frozenhub", null)]
    [InlineData("Admin", "other", "[\"stock_lock\"]")]
    public async Task Admin_Deletes_WhenWorkspaceIsNotFlagged(string role, string subdomain, string? featuresJson)
    {
        await using var db = await DatabaseAsync(subdomain, featuresJson);
        var sales = new CountingSales();

        var result = await Controller(db, sales, role, tenantId: 10).DeleteSale(5);

        Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(1, sales.DeleteCalls);
    }

    [Fact]
    public async Task FlaggedWorkspace_DoesNotChangeAnotherWorkspacesAdmin()
    {
        await using var db = await DatabaseAsync("frozenhub2", null);
        db.Tenants.Add(new Tenant { Id = 11, Name = "Other", Subdomain = "other-co", FeaturesJson = null });
        await db.SaveChangesAsync();
        var sales = new CountingSales();

        var result = await Controller(db, sales, "Admin", tenantId: 11).DeleteSale(5);

        Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal((5, 11), sales.LastDelete);
    }

    [Fact]
    public async Task OwnerSettings_ReportTheRule_AndRejectWritingIt()
    {
        await using var db = await DatabaseAsync("frozenhub2", null);
        var settings = new SettingsService(db);

        var current = await settings.GetOwnerSettingsAsync(10);
        Assert.Equal("true", current["INVOICE_DELETE_OWNER_ONLY"]);
        await Assert.ThrowsAsync<ArgumentException>(() =>
            settings.UpdateOwnerSettingsBulkAsync(10, new Dictionary<string, string> { ["INVOICE_DELETE_OWNER_ONLY"] = "false" }));
    }

    [Fact]
    public async Task OwnerSettings_DoNotReportTheRule_ForAnUnflaggedWorkspace()
    {
        await using var db = await DatabaseAsync("other", null);
        var current = await new SettingsService(db).GetOwnerSettingsAsync(10);
        Assert.False(current.ContainsKey("INVOICE_DELETE_OWNER_ONLY"));
    }

    [Theory]
    [InlineData("frozenhub2", null, true)]
    [InlineData("FROZENHUB2", "[]", true)]
    [InlineData("frozenhub", null, false)]
    [InlineData("other", "[\"invoice_delete_owner_only\"]", true)]
    [InlineData("other", "[\"stock_lock\"]", false)]
    [InlineData(null, null, false)]
    public void Policy(string? subdomain, string? featuresJson, bool expected) =>
        Assert.Equal(expected, TenantFeatureFlags.IsInvoiceDeleteOwnerOnly(subdomain, featuresJson));

    private static SalesController Controller(AppDbContext db, CountingSales sales, string role, int tenantId)
    {
        var controller = new SalesController(sales.Object, null!, db, null!, NullLogger<SalesController>.Instance);
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(new[]
                {
                    new Claim("plat", "false"),
                    new Claim("tid", tenantId.ToString()),
                    new Claim(ClaimTypes.Role, role),
                    new Claim(ClaimTypes.NameIdentifier, "7"),
                }, "Test"))
            }
        };
        return controller;
    }

    private static async Task<AppDbContext> DatabaseAsync(string subdomain, string? featuresJson)
    {
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite("Data Source=:memory:").Options);
        db.SetRequestTenantScope(10, false);
        await db.Database.OpenConnectionAsync();
        await db.Database.EnsureCreatedAsync();
        db.Tenants.Add(new Tenant { Id = 10, Name = "Delete rule", Subdomain = subdomain, FeaturesJson = featuresJson });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private sealed class CountingSales : InterfaceStub<ISaleService>
    {
        public int DeleteCalls { get; private set; }
        public (int SaleId, int TenantId) LastDelete { get; private set; }

        public CountingSales() =>
            When("DeleteSaleAsync", args =>
            {
                DeleteCalls++;
                LastDelete = ((int)args[0]!, (int)args[2]!);
                return Task.FromResult(true);
            });
    }
}
