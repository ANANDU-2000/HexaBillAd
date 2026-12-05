using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// P1-03 / PRICE-06 on PostgreSQL: simultaneous first sales of one product to one new customer all save
/// (the old last-price cache could hit its unique index and roll a whole sale back), and the suggested
/// price is deterministic: the line on the latest invoice by invoice date, then sale id.
/// </summary>
[Collection("HttpPostgresIntegration")]
public class CustomerLastPricePostgreSqlTests
{
    private readonly HttpPostgresIntegrationFixture _fixture;
    public CustomerLastPricePostgreSqlTests(HttpPostgresIntegrationFixture fixture) => _fixture = fixture;

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    [SkippableFact]
    public async Task ConcurrentFirstSales_AllSave_AndTheSuggestedPriceIsDeterministic_OnPostgreSql()
    {
        var factory = PostgresIntegrationSkip.RequireFactory(_fixture.Factory);
        using var client = HttpIntegrationClient.Create(factory, factory.TenantAId, factory.TenantAId, factory.SlugA);
        // A cold factory answers 503 until initialization completes; wait on a real endpoint.
        for (var i = 0; i < 60 && (await client.GetAsync("/api/products?page=1&pageSize=1")).StatusCode == HttpStatusCode.ServiceUnavailable; i++)
            await Task.Delay(500);

        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var productId = (await DataAsync(await client.PostAsJsonAsync("/api/products", new
        {
            sku = "PGLP-" + tag, nameEn = "PG last price " + tag, unitType = "CRTN", conversionToBase = 1m, costPrice = 5m, sellPrice = 10m,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await client.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "PGLP supplier " + tag, invoiceNo = "PGLP-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId, unitType = "CRTN", qty = 100m, unitCost = 5m } },
        }));
        var customerId = (await DataAsync(await client.PostAsJsonAsync("/api/customers", new
        {
            name = "PGLP buyer " + tag, phone = "05" + Random.Shared.Next(10000000, 99999999), customerType = "Credit",
        }))).GetProperty("id").GetInt32();

        var prices = new[] { 101m, 102m, 103m, 104m, 105m };
        var responses = await Task.WhenAll(prices.Select(p => client.PostAsJsonAsync("/api/sales", new
        {
            customerId, items = new[] { new { productId, unitType = "CRTN", qty = 1m, unitPrice = p } },
        })));

        var saved = new List<(int Id, DateTime Date, decimal Price)>();
        foreach (var r in responses)
        {
            var sale = await DataAsync(r); // every sale must save
            saved.Add((sale.GetProperty("id").GetInt32(), sale.GetProperty("invoiceDate").GetDateTime(),
                sale.GetProperty("items").EnumerateArray().Single().GetProperty("unitPrice").GetDecimal()));
        }
        var expected = saved.OrderByDescending(s => s.Date).ThenByDescending(s => s.Id).First();

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var row = (await DataAsync(await client.GetAsync($"/api/customers/{customerId}/item-prices?productIds={productId}")))
                .EnumerateArray().Single();
            Assert.Equal(expected.Price, row.GetProperty("lastUnitPrice").GetDecimal());
            Assert.Equal(expected.Id, row.GetProperty("lastSaleId").GetInt32());
        }
    }
}
