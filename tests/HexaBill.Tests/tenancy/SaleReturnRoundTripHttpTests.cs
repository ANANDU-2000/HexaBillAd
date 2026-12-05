using System.Net.Http.Json;
using System.Text.Json;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace HexaBill.Tests;

/// <summary>
/// T-004d (P0-06): a sale return saved over HTTP must move stock and the customer's balance exactly,
/// and the change must still be there after a fresh read. Covers the direct path and the approval path,
/// and checks that another tenant can neither see nor approve the return.
/// </summary>
[Collection("HttpIntegration")]
public class SaleReturnRoundTripHttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public SaleReturnRoundTripHttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    private sealed record Fixture(int ProductId, int CustomerId, int SaleId, int SaleItemId);

    /// <summary>Product with 10 in stock, new credit customer, unpaid sale of 4 x 10 + 5% VAT = 42.</summary>
    private static async Task<Fixture> CreateSaleAsync(HttpClient client)
    {
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var productId = (await DataAsync(await client.PostAsJsonAsync("/api/products", new
        {
            sku = "RT-" + tag, nameEn = "Return trip " + tag, unitType = "PIECE", conversionToBase = 1m, costPrice = 6m, sellPrice = 10m,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await client.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "RT supplier " + tag, invoiceNo = "RT-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId, unitType = "PIECE", qty = 10m, unitCost = 6m } },
        }));
        var customerId = (await DataAsync(await client.PostAsJsonAsync("/api/customers", new
        {
            name = "RT buyer " + tag, // not "customer": other tests search tenant A for "Cust" and expect one match phone = "05" + Random.Shared.Next(10000000, 99999999), customerType = "Credit",
        }))).GetProperty("id").GetInt32();
        var sale = await DataAsync(await client.PostAsJsonAsync("/api/sales", new
        {
            customerId, items = new[] { new { productId, unitType = "PIECE", qty = 4m, unitPrice = 10m } },
        }));
        Assert.Equal(42m, sale.GetProperty("grandTotal").GetDecimal());
        return new Fixture(productId, customerId, sale.GetProperty("id").GetInt32(),
            sale.GetProperty("items").EnumerateArray().Single().GetProperty("id").GetInt32());
    }

    private static async Task<decimal> StockAsync(HttpClient client, int productId)
        => (await DataAsync(await client.GetAsync($"/api/products/{productId}"))).GetProperty("stockQty").GetDecimal();

    private static async Task<decimal> BalanceAsync(HttpClient client, int customerId)
        => (await DataAsync(await client.GetAsync($"/api/customers/{customerId}"))).GetProperty("balance").GetDecimal();

    private static async Task<decimal> LedgerClosingBalanceAsync(HttpClient client, int customerId)
        => (await DataAsync(await client.GetAsync($"/api/customers/{customerId}/ledger"))).EnumerateArray().Last().GetProperty("balance").GetDecimal();

    private static async Task<JsonElement> ReturnsForSaleAsync(HttpClient client, int saleId)
    {
        var data = await DataAsync(await client.GetAsync($"/api/returns/sales?saleId={saleId}"));
        return data.ValueKind == JsonValueKind.Array ? data : data.GetProperty("items");
    }

    private async Task SetRequireApprovalAsync(int tenantId, bool on)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.SetRequestTenantScope(null, true);
        var row = await db.Settings.IgnoreQueryFilters().FirstOrDefaultAsync(s => s.Key == "Returns_RequireApproval" && s.OwnerId == tenantId);
        if (row == null)
            db.Settings.Add(new Setting
            {
                Key = "Returns_RequireApproval", OwnerId = tenantId, TenantId = tenantId, Value = on ? "true" : "false",
                CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
            });
        else
            row.Value = on ? "true" : "false";
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task DirectReturn_RestoresStock_AndReducesBalance_AfterRefetch()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var f = await CreateSaleAsync(client);
        Assert.Equal(6m, await StockAsync(client, f.ProductId));
        Assert.Equal(42m, await BalanceAsync(client, f.CustomerId));

        var created = await DataAsync(await client.PostAsJsonAsync("/api/returns/sales", new
        {
            saleId = f.SaleId, items = new[] { new { saleItemId = f.SaleItemId, qty = 1m } }, reason = "damaged", restoreStock = true,
        }));
        Assert.Equal("Approved", created.GetProperty("status").GetString());
        Assert.Equal(10.5m, created.GetProperty("grandTotal").GetDecimal());

        // Fresh reads, not the create response.
        Assert.Equal(7m, await StockAsync(client, f.ProductId));
        Assert.Equal(31.5m, await BalanceAsync(client, f.CustomerId));
        Assert.Equal(31.5m, await LedgerClosingBalanceAsync(client, f.CustomerId));
        var list = await ReturnsForSaleAsync(client, f.SaleId);
        Assert.Equal(created.GetProperty("id").GetInt32(), list.EnumerateArray().Single().GetProperty("id").GetInt32());
    }

    [Fact]
    public async Task ApprovalRequired_PendingReturnChangesNothing_UntilApproved_AndOtherTenantCannotApprove()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        using var other = HttpIntegrationClient.Create(_factory, 2, "tenantb");
        var f = await CreateSaleAsync(client);
        await SetRequireApprovalAsync(1, true);
        try
        {
            var pending = await DataAsync(await client.PostAsJsonAsync("/api/returns/sales", new
            {
                saleId = f.SaleId, items = new[] { new { saleItemId = f.SaleItemId, qty = 2m } }, reason = "wrong item", restoreStock = true,
            }));
            var returnId = pending.GetProperty("id").GetInt32();
            Assert.Equal("Pending", pending.GetProperty("status").GetString());
            Assert.Equal(6m, await StockAsync(client, f.ProductId));
            Assert.Equal(42m, await BalanceAsync(client, f.CustomerId));

            // Another tenant: cannot see it, cannot approve it, and the attempt changes nothing.
            Assert.Equal(0, (await ReturnsForSaleAsync(other, f.SaleId)).GetArrayLength());
            var foreignApprove = await other.PatchAsync($"/api/returns/sales/{returnId}/approve", null);
            Assert.False(foreignApprove.IsSuccessStatusCode, await foreignApprove.Content.ReadAsStringAsync());
            Assert.Equal("Pending", (await ReturnsForSaleAsync(client, f.SaleId)).EnumerateArray().Single().GetProperty("status").GetString());
            Assert.Equal(6m, await StockAsync(client, f.ProductId));

            await DataAsync(await client.PatchAsync($"/api/returns/sales/{returnId}/approve", null));
            Assert.Equal("Approved", (await ReturnsForSaleAsync(client, f.SaleId)).EnumerateArray().Single().GetProperty("status").GetString());
            Assert.Equal(8m, await StockAsync(client, f.ProductId));
            Assert.Equal(21m, await BalanceAsync(client, f.CustomerId));
            Assert.Equal(21m, await LedgerClosingBalanceAsync(client, f.CustomerId));
        }
        finally
        {
            await SetRequireApprovalAsync(1, false);
        }
    }
}
