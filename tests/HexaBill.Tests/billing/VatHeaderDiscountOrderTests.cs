using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// T4 finding (docs/production/VAT-DISCOUNT-ORDER-FINDING.md): the invoice-level discount is subtracted
/// AFTER VAT (SaleService: GrandTotal = Subtotal + VatTotal - Discount + RoundOff), so VAT is charged on the
/// undiscounted amount. The first test pins today's behaviour so nothing changes silently. The second states
/// the behaviour an accountant is expected to confirm; it is SKIPPED (an explicit gate, not a pass) until the
/// owner's accountant signs off on the rule and on how historical invoices are treated.
/// </summary>
[Collection("HttpIntegration")]
public class VatHeaderDiscountOrderTests
{
    private const string AccountantGate =
        "ACCOUNTANT GATE (T4): discount-before-VAT rule not yet confirmed; see docs/production/VAT-DISCOUNT-ORDER-FINDING.md";

    private readonly HexaBillWebApplicationFactory _factory;
    public VatHeaderDiscountOrderTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    /// <summary>One line of 10 x 10 = 100 net with a header discount of 10, standard 5% VAT.</summary>
    private async Task<JsonElement> CreateDiscountedSaleAsync()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var productId = (await DataAsync(await client.PostAsJsonAsync("/api/products", new
        {
            sku = "VD-" + tag, nameEn = "VAT discount " + tag, unitType = "PIECE", conversionToBase = 1m, costPrice = 5m, sellPrice = 10m,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await client.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "VD supplier " + tag, invoiceNo = "VD-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId, unitType = "PIECE", qty = 20m, unitCost = 5m } },
        }));
        return await DataAsync(await client.PostAsJsonAsync("/api/sales", new
        {
            customerId = 1, discount = 10m, items = new[] { new { productId, unitType = "PIECE", qty = 10m, unitPrice = 10m } },
        }));
    }

    [Fact]
    public async Task CurrentBehaviour_HeaderDiscountIsAppliedAfterVat()
    {
        var sale = await CreateDiscountedSaleAsync();
        Assert.Equal(100m, sale.GetProperty("subtotal").GetDecimal());
        Assert.Equal(5.00m, sale.GetProperty("vatTotal").GetDecimal());   // VAT on 100, not on 90
        Assert.Equal(95.00m, sale.GetProperty("grandTotal").GetDecimal()); // 100 + 5 - 10
    }

    [Fact(Skip = AccountantGate)]
    public async Task ExpectedAfterAccountantSignOff_HeaderDiscountReducesTheTaxableAmount()
    {
        var sale = await CreateDiscountedSaleAsync();
        Assert.Equal(4.50m, sale.GetProperty("vatTotal").GetDecimal());   // 5% of (100 - 10)
        Assert.Equal(94.50m, sale.GetProperty("grandTotal").GetDecimal()); // 90 + 4.50
    }
}
