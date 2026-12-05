using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// P1-03 (test matrix PRICE-01..05): the price HexaBill suggests is the VAT-exclusive unit price on the latest
/// finalized, non-cancelled invoice (by invoice date) for that customer, product AND unit. Returns do not
/// change it (owner rule 2026-12-05). Each test uses its own customer and product.
/// </summary>
[Collection("HttpIntegration")]
public class CustomerLastPriceHttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public CustomerLastPriceHttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    private sealed record Ctx(HttpClient Client, int CustomerId, int ProductId);

    private async Task<Ctx> SetupAsync()
    {
        var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var productId = (await DataAsync(await client.PostAsJsonAsync("/api/products", new
        {
            sku = "LP-" + tag, nameEn = "Last price " + tag, unitType = "CRTN", conversionToBase = 1m, costPrice = 50m, sellPrice = 100m,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await client.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "LP supplier " + tag, invoiceNo = "LP-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId, unitType = "CRTN", qty = 500m, unitCost = 50m } },
        }));
        var customerId = (await DataAsync(await client.PostAsJsonAsync("/api/customers", new
        {
            name = "LP buyer " + tag, // not "customer": other tests search tenant A for "Cust" and expect one match phone = "05" + Random.Shared.Next(10000000, 99999999), customerType = "Credit",
        }))).GetProperty("id").GetInt32();
        return new Ctx(client, customerId, productId);
    }

    private static async Task<JsonElement> SellAsync(Ctx c, decimal price, string unit = "CRTN", DateTime? invoiceDate = null, int? customerId = null, bool zero = false)
        => await DataAsync(await c.Client.PostAsJsonAsync("/api/sales", new
        {
            customerId = customerId ?? c.CustomerId, invoiceDate, isZeroInvoice = zero,
            items = new[] { new { productId = c.ProductId, unitType = unit, qty = 1m, unitPrice = price } },
        }));

    private static async Task<List<JsonElement>> PricesAsync(Ctx c, int? customerId = null)
    {
        var data = await DataAsync(await c.Client.GetAsync($"/api/customers/{customerId ?? c.CustomerId}/item-prices?productIds={c.ProductId}"));
        return data.EnumerateArray().Where(r => r.GetProperty("productId").GetInt32() == c.ProductId).ToList();
    }

    private static async Task<decimal?> LastAsync(Ctx c, string unit = "CRTN", int? customerId = null)
    {
        var row = (await PricesAsync(c, customerId)).FirstOrDefault(r =>
            !r.TryGetProperty("unitType", out var u) || string.Equals(u.GetString(), unit, StringComparison.OrdinalIgnoreCase));
        return row.ValueKind == JsonValueKind.Undefined ? null : row.GetProperty("lastUnitPrice").GetDecimal();
    }

    [Fact]
    public async Task Price01_02_LastFinalizedPrice_IsSuggested_WithItsInvoice()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        var sale = await SellAsync(c, 150m);

        var row = Assert.Single(await PricesAsync(c));
        Assert.Equal(150m, row.GetProperty("lastUnitPrice").GetDecimal());
        Assert.Equal("CRTN", row.GetProperty("unitType").GetString());
        Assert.Equal(sale.GetProperty("id").GetInt32(), row.GetProperty("lastSaleId").GetInt32());
        Assert.Equal(sale.GetProperty("invoiceNo").GetString(), row.GetProperty("lastInvoiceNo").GetString());
    }

    [Fact]
    public async Task Price04_EachUnitKeepsItsOwnPrice()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        await SellAsync(c, 150m, "CRTN");
        await SellAsync(c, 12m, "KG");

        Assert.Equal(150m, await LastAsync(c, "CRTN"));
        Assert.Equal(12m, await LastAsync(c, "KG"));
        Assert.Equal(2, (await PricesAsync(c)).Count);
    }

    [Fact]
    public async Task Price05_VoidingTheLatestInvoice_BringsBackThePreviousPrice()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        await SellAsync(c, 140m, invoiceDate: DateTime.UtcNow.Date.AddDays(-2));
        var latest = await SellAsync(c, 160m);
        Assert.Equal(160m, await LastAsync(c));

        await DataAsync(await c.Client.DeleteAsync($"/api/sales/{latest.GetProperty("id").GetInt32()}"));
        Assert.Equal(140m, await LastAsync(c));
    }

    [Fact]
    public async Task Price05_EditingAnOlderInvoice_DoesNotOverrideTheNewerPrice()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        var older = await SellAsync(c, 140m, invoiceDate: DateTime.UtcNow.Date.AddDays(-3));
        await SellAsync(c, 160m);

        await DataAsync(await c.Client.PutAsJsonAsync($"/api/sales/{older.GetProperty("id").GetInt32()}", new
        {
            customerId = c.CustomerId, invoiceDate = DateTime.UtcNow.Date.AddDays(-3),
            items = new[] { new { productId = c.ProductId, unitType = "CRTN", qty = 1m, unitPrice = 145m } },
        }));
        Assert.Equal(160m, await LastAsync(c));
    }

    [Fact]
    public async Task Price05_ABackDatedNewInvoice_DoesNotOverrideTheLatestDatedPrice()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        await SellAsync(c, 160m);
        await SellAsync(c, 130m, invoiceDate: DateTime.UtcNow.Date.AddDays(-5)); // saved later, dated earlier

        Assert.Equal(160m, await LastAsync(c));
    }

    [Fact]
    public async Task Price05_EditingTheLatestInvoice_UpdatesThePrice_AndRemovingTheItemFallsBack()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        await SellAsync(c, 140m, invoiceDate: DateTime.UtcNow.Date.AddDays(-2));
        var latest = await SellAsync(c, 160m);
        var latestId = latest.GetProperty("id").GetInt32();

        await DataAsync(await c.Client.PutAsJsonAsync($"/api/sales/{latestId}", new
        {
            customerId = c.CustomerId, items = new[] { new { productId = c.ProductId, unitType = "CRTN", qty = 1m, unitPrice = 165m } },
        }));
        Assert.Equal(165m, await LastAsync(c));

        // Replace the line with another product: this customer's last price for the item falls back to the older invoice.
        var otherTag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var otherProductId = (await DataAsync(await c.Client.PostAsJsonAsync("/api/products", new
        {
            sku = "LPO-" + otherTag, nameEn = "Other " + otherTag, unitType = "CRTN", conversionToBase = 1m, costPrice = 1m, sellPrice = 2m,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await c.Client.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "LPO supplier " + otherTag, invoiceNo = "LPO-" + otherTag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId = otherProductId, unitType = "CRTN", qty = 10m, unitCost = 1m } },
        }));
        await DataAsync(await c.Client.PutAsJsonAsync($"/api/sales/{latestId}", new
        {
            customerId = c.CustomerId, items = new[] { new { productId = otherProductId, unitType = "CRTN", qty = 1m, unitPrice = 2m } },
        }));
        Assert.Equal(140m, await LastAsync(c));
    }

    [Fact]
    public async Task Returns_DoNotChangeTheLastPrice()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        var sale = await SellAsync(c, 150m);
        var saleItemId = sale.GetProperty("items").EnumerateArray().Single().GetProperty("id").GetInt32();
        await DataAsync(await c.Client.PostAsJsonAsync("/api/returns/sales", new
        {
            saleId = sale.GetProperty("id").GetInt32(), items = new[] { new { saleItemId, qty = 1m } }, reason = "lp return", restoreStock = true,
        }));

        Assert.Equal(150m, await LastAsync(c));
    }

    [Fact]
    public async Task ZeroInvoices_AreIgnored()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        await SellAsync(c, 150m, invoiceDate: DateTime.UtcNow.Date.AddDays(-1));
        await SellAsync(c, 90m, zero: true);

        Assert.Equal(150m, await LastAsync(c));
    }

    [Fact]
    public async Task OverridePathSales_AreCounted()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        await DataAsync(await c.Client.PostAsJsonAsync("/api/sales/override", new
        {
            reason = "P1-03 override path",
            saleRequest = new { customerId = c.CustomerId, items = new[] { new { productId = c.ProductId, unitType = "CRTN", qty = 1m, unitPrice = 175m } } },
        }));

        Assert.Equal(175m, await LastAsync(c));
    }

    [Fact]
    public async Task Price03_AnotherCustomer_NeverSeesThisCustomersPrice()
    {
        var c = await SetupAsync();
        using var _ = c.Client;
        await SellAsync(c, 150m);
        var otherCustomer = (await DataAsync(await c.Client.PostAsJsonAsync("/api/customers", new
        {
            name = "LP other " + Guid.NewGuid().ToString("N")[..6], phone = "05" + Random.Shared.Next(10000000, 99999999), customerType = "Credit",
        }))).GetProperty("id").GetInt32();

        Assert.Empty(await PricesAsync(c, otherCustomer));
    }
}
