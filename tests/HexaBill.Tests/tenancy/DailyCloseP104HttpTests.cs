using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// P1-04 (test matrix CASH-01..03 + roles): each test onboards its own synthetic company so no other
/// test's cash, closes or carry-over can leak into the numbers.
/// </summary>
[Collection("HttpIntegration")]
public class DailyCloseP104HttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public DailyCloseP104HttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private sealed record Company(string Slug, HttpClient Owner, string Tag);

    private static string Today => DateTime.UtcNow.AddHours(4).ToString("yyyy-MM-dd");
    private static string Yesterday => DateTime.UtcNow.AddHours(4).AddDays(-1).ToString("yyyy-MM-dd");

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        var root = JsonDocument.Parse(text).RootElement;
        return root.TryGetProperty("data", out var d) ? d.Clone() : root.Clone();
    }

    private async Task<Company> OnboardAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var slug = "dc-" + tag;
        using var admin = HttpIntegrationClient.CreatePlatformAdmin(_factory);
        var created = await DataAsync(await admin.PostAsJsonAsync("/api/superadmin/Tenant", new
        {
            name = "Cash Co " + tag, subdomain = slug, ownerName = "Owner " + tag, email = $"owner-{tag}@example.com", phone = "+971501112255",
        }));
        var inviteUrl = created.GetProperty("clientCredentials").GetProperty("inviteUrl").GetString()!;
        var token = Uri.UnescapeDataString(inviteUrl[(inviteUrl.IndexOf("invite=", StringComparison.Ordinal) + 7)..]);
        using (var host = _factory.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri($"http://{slug}.hexabill.company") }))
            await DataAsync(await host.PostAsJsonAsync("/api/auth/invite/accept", new { token, newPassword = "OwnerPass!1" }));
        var owner = await HttpIntegrationClient.CreateFromLoginAsync(_factory, slug, $"owner-{tag}@example.com", "OwnerPass!1");
        return new Company(slug, owner, tag);
    }

    /// <summary>A credit customer who already owes `owes` on an unpaid invoice, so on-account receipts (no invoice link) are accepted.</summary>
    private static async Task<int> CustomerAsync(Company c, string name, int? branchId = null, decimal owes = 20000m)
    {
        var customerId = (await DataAsync(await c.Owner.PostAsJsonAsync("/api/customers", new
        {
            name = $"{name} {c.Tag}", phone = "05" + Random.Shared.Next(10000000, 99999999), customerType = "Credit", branchId,
        }))).GetProperty("id").GetInt32();
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var productId = (await DataAsync(await c.Owner.PostAsJsonAsync("/api/products", new
        {
            sku = "DC-" + tag, nameEn = "Close item " + tag, unitType = "PIECE", conversionToBase = 1m, costPrice = 1m, sellPrice = owes,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await c.Owner.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "DC supplier " + tag, invoiceNo = "DC-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId, unitType = "PIECE", qty = 5m, unitCost = 1m } },
        }));
        await DataAsync(await c.Owner.PostAsJsonAsync("/api/sales", new
        {
            customerId, branchId, items = new[] { new { productId, unitType = "PIECE", qty = 1m, unitPrice = owes } },
        }));
        return customerId;
    }

    private static async Task PayAsync(HttpClient client, int customerId, decimal amount, string mode = "CASH")
        => await DataAsync(await client.PostAsJsonAsync("/api/payments", new { customerId, amount, mode, reference = $"P104-{Guid.NewGuid():N}"[..14] }));

    private static async Task<int> BranchAsync(Company c, string name)
        => (await DataAsync(await c.Owner.PostAsJsonAsync("/api/branches", new { name = $"{name} {c.Tag}" }))).GetProperty("id").GetInt32();

    private static async Task<JsonElement> PreviewAsync(HttpClient client, string date, decimal opening, int? branchId = null)
        => await DataAsync(await client.GetAsync($"/api/daily-close/preview?businessDate={date}&openingCash={opening}" + (branchId.HasValue ? $"&branchId={branchId}" : "")));

    private static Task<HttpResponseMessage> SaveAsync(HttpClient client, object body) => client.PostAsJsonAsync("/api/daily-close", body);

    [Fact]
    public async Task Cash01_ExpectedIsOpeningPlusCashInMinusCashOut_AndVarianceNeedsAReason()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var customer = await CustomerAsync(c, "Cash buyer");
        await PayAsync(c.Owner, customer, 5000m);
        await PayAsync(c.Owner, customer, 1500m);
        var categoryId = (await DataAsync(await c.Owner.PostAsJsonAsync("/api/expenses/categories", new { name = "Cash out " + c.Tag }))).GetProperty("id").GetInt32();
        foreach (var amount in new[] { 800m, 1200m })
            await DataAsync(await c.Owner.PostAsJsonAsync("/api/expenses", new { categoryId, amount, date = DateTime.UtcNow.Date, note = "p104 " + amount, paidFrom = "Cash" }));

        var preview = await PreviewAsync(c.Owner, Today, 2000m);
        Assert.Equal(6500m, preview.GetProperty("expectedCash").GetDecimal());

        var noReason = await SaveAsync(c.Owner, new { businessDate = Today, openingCash = 2000m, countedCash = 6450m, submitClose = true });
        Assert.Equal(HttpStatusCode.BadRequest, noReason.StatusCode);

        var closed = await DataAsync(await SaveAsync(c.Owner, new
        {
            businessDate = Today, openingCash = 2000m, countedCash = 6450m, submitClose = true, varianceReason = "50 short, counted twice",
        }));
        Assert.Equal(-50m, closed.GetProperty("variance").GetDecimal());
        Assert.Equal("Closed", closed.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Cash02_NonCashTenders_AreShownButNeverCountedInTheDrawer()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var customer = await CustomerAsync(c, "Tender buyer");
        await PayAsync(c.Owner, customer, 100m, "CASH");
        await PayAsync(c.Owner, customer, 300m, "ONLINE");
        await PayAsync(c.Owner, customer, 40m, "DEBIT");
        await PayAsync(c.Owner, customer, 250m, "CHEQUE"); // pending until cleared

        var preview = await PreviewAsync(c.Owner, Today, 0m);
        Assert.Equal(100m, preview.GetProperty("expectedCash").GetDecimal());

        var tenders = preview.GetProperty("tenders").EnumerateArray().ToList();
        JsonElement T(string mode, string status) => tenders.Single(t => t.GetProperty("mode").GetString() == mode && t.GetProperty("status").GetString() == status);
        Assert.Equal(100m, T("CASH", "CLEARED").GetProperty("amount").GetDecimal());
        Assert.True(T("CASH", "CLEARED").GetProperty("inDrawer").GetBoolean());
        Assert.Equal(300m, T("ONLINE", "CLEARED").GetProperty("amount").GetDecimal());
        Assert.Equal(40m, T("DEBIT", "PENDING").GetProperty("amount").GetDecimal()); // card/debit starts pending (PaymentService rule)
        Assert.Equal(250m, T("CHEQUE", "PENDING").GetProperty("amount").GetDecimal());
        Assert.All(tenders.Where(t => t.GetProperty("mode").GetString() != "CASH"), t => Assert.False(t.GetProperty("inDrawer").GetBoolean()));
    }

    [Fact]
    public async Task OpeningCash_CarriesOverFromTheLastClose_AndAChangeNeedsAReason()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var branch = await BranchAsync(c, "North");

        var first = await PreviewAsync(c.Owner, Yesterday, 0m);
        Assert.Equal(0m, first.GetProperty("suggestedOpeningCash").GetDecimal());
        Assert.Equal(JsonValueKind.Null, first.GetProperty("suggestedFromDate").ValueKind);

        await DataAsync(await SaveAsync(c.Owner, new
        {
            businessDate = Yesterday, openingCash = 0m, countedCash = 1250m, submitClose = true, varianceReason = "float added",
        }));

        var today = await PreviewAsync(c.Owner, Today, 0m);
        Assert.Equal(1250m, today.GetProperty("suggestedOpeningCash").GetDecimal());
        Assert.StartsWith(Yesterday, today.GetProperty("suggestedFromDate").GetString());
        // A branch never inherits the company-wide count.
        Assert.Equal(0m, (await PreviewAsync(c.Owner, Today, 0m, branch)).GetProperty("suggestedOpeningCash").GetDecimal());

        var changedNoReason = await SaveAsync(c.Owner, new { businessDate = Today, openingCash = 1200m, countedCash = 1200m, submitClose = true });
        Assert.Equal(HttpStatusCode.BadRequest, changedNoReason.StatusCode);

        var saved = await DataAsync(await SaveAsync(c.Owner, new
        {
            businessDate = Today, openingCash = 1200m, countedCash = 1200m, submitClose = true, openingCashReason = "50 taken to bank overnight",
        }));
        Assert.Equal("50 taken to bank overnight", saved.GetProperty("openingCashReason").GetString());
        Assert.True(saved.GetProperty("openingFromCloseId").GetInt32() > 0);
    }

    [Fact]
    public async Task OnAccountCashReceipts_CountInTheCustomersBranch_AndUnassignedOnesAreFlagged()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var branchA = await BranchAsync(c, "A");
        var branchB = await BranchAsync(c, "B");
        var customerA = await CustomerAsync(c, "Branch A buyer", branchA);
        var noBranch = await CustomerAsync(c, "No branch buyer");
        await PayAsync(c.Owner, customerA, 70m);
        await PayAsync(c.Owner, noBranch, 30m);

        var a = await PreviewAsync(c.Owner, Today, 0m, branchA);
        Assert.Equal(70m, a.GetProperty("expectedCash").GetDecimal());
        Assert.Equal(1, a.GetProperty("unassignedCashReceipts").GetProperty("count").GetInt32());
        Assert.Equal(30m, a.GetProperty("unassignedCashReceipts").GetProperty("amount").GetDecimal());
        Assert.Equal(0m, (await PreviewAsync(c.Owner, Today, 0m, branchB)).GetProperty("expectedCash").GetDecimal());
        Assert.Equal(100m, (await PreviewAsync(c.Owner, Today, 0m)).GetProperty("expectedCash").GetDecimal());
    }

    [Fact]
    public async Task CashierBreakdown_ShowsWhoTookTheCash_AndAddsUpToCashIn()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var customer = await CustomerAsync(c, "Counter buyer");
        var staffEmail = $"cashier-{c.Tag}@example.com";
        await DataAsync(await c.Owner.PostAsJsonAsync("/api/users", new { name = "Cashier " + c.Tag, email = staffEmail, password = "UserPass!123", role = "Admin", jobTitle = "Cashier" }));
        using var cashier = await HttpIntegrationClient.CreateFromLoginAsync(_factory, c.Slug, staffEmail, "UserPass!123");

        await PayAsync(c.Owner, customer, 120m);
        await PayAsync(cashier, customer, 45m);
        await PayAsync(cashier, customer, 5m);

        var preview = await PreviewAsync(c.Owner, Today, 0m);
        var rows = preview.GetProperty("byCashier").EnumerateArray().ToList();
        Assert.Equal(preview.GetProperty("collectionsCashReceived").GetDecimal(), rows.Sum(r => r.GetProperty("cashIn").GetDecimal()));
        var cashierRow = rows.Single(r => r.GetProperty("name").GetString() == "Cashier " + c.Tag);
        Assert.Equal(50m, cashierRow.GetProperty("cashIn").GetDecimal());
        Assert.Equal(2, cashierRow.GetProperty("receiptsCount").GetInt32());
        Assert.Equal("Cashier", cashierRow.GetProperty("jobTitle").GetString());
    }

    [Fact]
    public async Task Cash03_ReopenIsIdempotent_AndBranchesAreIndependent()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var branchA = await BranchAsync(c, "RA");
        var branchB = await BranchAsync(c, "RB");
        await DataAsync(await SaveAsync(c.Owner, new { businessDate = Today, branchId = branchA, openingCash = 0m, countedCash = 0m, submitClose = true }));

        var statusB = await DataAsync(await c.Owner.GetAsync($"/api/daily-close/status?businessDate={Today}&branchId={branchB}"));
        Assert.False(statusB.GetProperty("isLocked").GetBoolean());

        var first = await DataAsync(await c.Owner.PostAsJsonAsync("/api/daily-close/reopen", new { businessDate = Today, branchId = branchA, reason = "recount" }));
        var second = await DataAsync(await c.Owner.PostAsJsonAsync("/api/daily-close/reopen", new { businessDate = Today, branchId = branchA, reason = "recount again" }));
        Assert.Equal("Reopened", first.GetProperty("status").GetString());
        Assert.Equal(first.GetProperty("id").GetInt32(), second.GetProperty("id").GetInt32());
        Assert.Equal("recount", second.GetProperty("reopenReason").GetString()); // the first reopen stands; no second reopen happened
    }

    [Fact]
    public async Task Staff_CanSaveADraft_ButCannotSubmitReopenOrMoveCash()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var staffEmail = $"st-{c.Tag}@example.com";
        await DataAsync(await c.Owner.PostAsJsonAsync("/api/users", new { name = "Staff " + c.Tag, email = staffEmail, password = "UserPass!123", role = "Staff" }));
        using var staff = await HttpIntegrationClient.CreateFromLoginAsync(_factory, c.Slug, staffEmail, "UserPass!123");

        await DataAsync(await SaveAsync(staff, new { businessDate = Today, openingCash = 0m, countedCash = 0m, submitClose = false }));
        Assert.Equal(HttpStatusCode.Forbidden, (await SaveAsync(staff, new { businessDate = Today, openingCash = 0m, countedCash = 0m, submitClose = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PostAsJsonAsync("/api/daily-close/movements", new { businessDate = Today, kind = "OwnerCapitalIn", amount = 10m })).StatusCode);

        var movement = await DataAsync(await c.Owner.PostAsJsonAsync("/api/daily-close/movements", new { businessDate = Today, kind = "OwnerCapitalIn", amount = 10m }));
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.DeleteAsync($"/api/daily-close/movements/{movement.GetProperty("id").GetInt32()}")).StatusCode);

        await DataAsync(await SaveAsync(c.Owner, new { businessDate = Today, openingCash = 0m, countedCash = 10m, submitClose = true }));
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PostAsJsonAsync("/api/daily-close/reopen", new { businessDate = Today, reason = "staff try" })).StatusCode);
    }
}
