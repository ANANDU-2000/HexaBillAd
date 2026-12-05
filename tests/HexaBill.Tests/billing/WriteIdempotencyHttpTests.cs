using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// P0-07: a create request repeated with the same Idempotency-Key (lost response + client auto-retry,
/// or a double submit) must save exactly one expense / purchase / sale return. Payments have their own,
/// older implementation and are covered elsewhere.
/// </summary>
[Collection("HttpIntegration")]
public class WriteIdempotencyHttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public WriteIdempotencyHttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    private static Task<HttpResponseMessage> PostWithKeyAsync(HttpClient client, string url, object body, string key)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
        request.Headers.Add("Idempotency-Key", key);
        return client.SendAsync(request);
    }

    private static async Task<int> CountExpensesWithNoteAsync(HttpClient client, string note)
    {
        var page = await DataAsync(await client.GetAsync("/api/expenses?page=1&pageSize=200"));
        var items = page.TryGetProperty("items", out var i) ? i : page;
        return items.EnumerateArray().Count(e => e.TryGetProperty("note", out var n) && n.GetString() == note);
    }

    [Fact]
    public async Task Expense_SameKeyTwice_SavesOnce_AndReplaysTheSameRecord()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var note = "idem expense " + Guid.NewGuid().ToString("N")[..8];
        var body = new { categoryId = 1, amount = 75m, date = DateTime.UtcNow.Date, note, paidFrom = "Cash" };
        var key = Guid.NewGuid().ToString();

        var first = await PostWithKeyAsync(client, "/api/expenses", body, key);
        var firstId = (await DataAsync(first)).GetProperty("id").GetInt32();
        var second = await PostWithKeyAsync(client, "/api/expenses", body, key);
        var secondId = (await DataAsync(second)).GetProperty("id").GetInt32();

        Assert.Equal(firstId, secondId);
        Assert.Equal(first.StatusCode, second.StatusCode);
        Assert.Equal("true", second.Headers.TryGetValues("Idempotent-Replayed", out var v) ? v.Single() : null);
        Assert.Equal(1, await CountExpensesWithNoteAsync(client, note));
    }

    [Fact]
    public async Task Expense_SameKeyDifferentBody_IsRejected_AndSavesNothingNew()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var note = "idem mismatch " + Guid.NewGuid().ToString("N")[..8];
        var key = Guid.NewGuid().ToString();

        await DataAsync(await PostWithKeyAsync(client, "/api/expenses",
            new { categoryId = 1, amount = 10m, date = DateTime.UtcNow.Date, note, paidFrom = "Cash" }, key));
        var reused = await PostWithKeyAsync(client, "/api/expenses",
            new { categoryId = 1, amount = 99m, date = DateTime.UtcNow.Date, note, paidFrom = "Cash" }, key);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, reused.StatusCode);
        Assert.Equal(1, await CountExpensesWithNoteAsync(client, note));
    }

    [Fact]
    public async Task Expense_FailedCreate_ReleasesKey_SoTheCorrectedRetryCanSave()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var note = "idem retry " + Guid.NewGuid().ToString("N")[..8];
        var key = Guid.NewGuid().ToString();

        // Category 2 belongs to tenant B: the service rejects it, which must not burn the key.
        var failed = await PostWithKeyAsync(client, "/api/expenses",
            new { categoryId = 2, amount = 10m, date = DateTime.UtcNow.Date, note, paidFrom = "Cash" }, key);
        Assert.False(failed.IsSuccessStatusCode);

        var ok = await PostWithKeyAsync(client, "/api/expenses",
            new { categoryId = 1, amount = 10m, date = DateTime.UtcNow.Date, note, paidFrom = "Cash" }, key);
        await DataAsync(ok);
        Assert.Equal(1, await CountExpensesWithNoteAsync(client, note));
    }

    [Fact]
    public async Task SameKey_InAnotherTenant_CreatesItsOwnRecord_AndNeverReplaysTheOtherTenant()
    {
        using var clientA = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        using var clientB = HttpIntegrationClient.Create(_factory, 2, "tenantb");
        var key = Guid.NewGuid().ToString();
        var noteA = "idem A " + Guid.NewGuid().ToString("N")[..8];
        var noteB = "idem B " + Guid.NewGuid().ToString("N")[..8];

        var a = await DataAsync(await PostWithKeyAsync(clientA, "/api/expenses",
            new { categoryId = 1, amount = 11m, date = DateTime.UtcNow.Date, note = noteA, paidFrom = "Cash" }, key));
        var b = await DataAsync(await PostWithKeyAsync(clientB, "/api/expenses",
            new { categoryId = 2, amount = 22m, date = DateTime.UtcNow.Date, note = noteB, paidFrom = "Cash" }, key));

        Assert.NotEqual(a.GetProperty("id").GetInt32(), b.GetProperty("id").GetInt32());
        Assert.Equal(noteB, b.GetProperty("note").GetString());
        Assert.Equal(1, await CountExpensesWithNoteAsync(clientB, noteB));
        Assert.Equal(0, await CountExpensesWithNoteAsync(clientB, noteA));
    }

    [Fact]
    public async Task Purchase_SameKeyTwice_SavesOnce_AndStockMovesOnce()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var productId = (await DataAsync(await client.PostAsJsonAsync("/api/products", new
        {
            sku = "IDP-" + tag, nameEn = "Idem purchase " + tag, unitType = "PIECE", conversionToBase = 1m, costPrice = 6m, sellPrice = 10m,
        }))).GetProperty("id").GetInt32();
        var body = new
        {
            supplierName = "Idem supplier " + tag, invoiceNo = "IDEM-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, isTaxClaimable = true, paymentType = "Credit",
            items = new[] { new { productId, unitType = "PIECE", qty = 3m, unitCost = 10m } },
        };
        var key = Guid.NewGuid().ToString();

        var firstId = (await DataAsync(await PostWithKeyAsync(client, "/api/purchases", body, key))).GetProperty("id").GetInt32();
        var replay = await PostWithKeyAsync(client, "/api/purchases", body, key);
        var secondId = (await DataAsync(replay)).GetProperty("id").GetInt32();

        Assert.Equal(firstId, secondId);
        Assert.Equal(HttpStatusCode.Created, replay.StatusCode);
        var stock = (await DataAsync(await client.GetAsync($"/api/products/{productId}"))).GetProperty("stockQty").GetDecimal();
        Assert.Equal(3m, stock);
    }

    [Fact]
    public async Task SaleReturn_SameKeyTwice_SavesOnce()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var productId = (await DataAsync(await client.PostAsJsonAsync("/api/products", new
        {
            sku = "IDR-" + tag, nameEn = "Idem return " + tag, unitType = "PIECE", conversionToBase = 1m, costPrice = 6m, sellPrice = 10m,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await client.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "Idem ret supplier " + tag, invoiceNo = "IDR-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId, unitType = "PIECE", qty = 10m, unitCost = 6m } },
        }));
        var sale = await DataAsync(await client.PostAsJsonAsync("/api/sales", new
        {
            customerId = 1, items = new[] { new { productId, unitType = "PIECE", qty = 4m, unitPrice = 10m } },
        }));
        var saleId = sale.GetProperty("id").GetInt32();
        var saleItemId = sale.GetProperty("items").EnumerateArray().Single().GetProperty("id").GetInt32();
        var body = new { saleId, items = new[] { new { saleItemId, qty = 1m } }, reason = "idem " + tag, restoreStock = true };
        var key = Guid.NewGuid().ToString();

        var firstId = (await DataAsync(await PostWithKeyAsync(client, "/api/returns/sales", body, key))).GetProperty("id").GetInt32();
        var secondId = (await DataAsync(await PostWithKeyAsync(client, "/api/returns/sales", body, key))).GetProperty("id").GetInt32();

        Assert.Equal(firstId, secondId);
        var returns = await DataAsync(await client.GetAsync($"/api/returns/sales?saleId={saleId}"));
        var list = returns.ValueKind == JsonValueKind.Array ? returns : returns.GetProperty("items");
        Assert.Equal(1, list.GetArrayLength());
    }
}
