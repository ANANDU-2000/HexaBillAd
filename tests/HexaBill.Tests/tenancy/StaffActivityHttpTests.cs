using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// P1-02: staff activity dashboard (Owner and Admin). Each figure is attributed to the user who did it,
/// counted only inside the requested Dubai business-date range, never mixed across companies, and
/// labelled as app activity (not attendance). Staff cannot open it.
/// </summary>
[Collection("HttpIntegration")]
public class StaffActivityHttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public StaffActivityHttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    private async Task<(string Slug, HttpClient Owner, int OwnerId)> OnboardAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var slug = "act-" + tag;
        using var admin = HttpIntegrationClient.CreatePlatformAdmin(_factory);
        var created = await DataAsync(await admin.PostAsJsonAsync("/api/superadmin/Tenant", new
        {
            name = "Activity Co " + tag, subdomain = slug, ownerName = "Owner " + tag, email = $"owner-{tag}@example.com", phone = "+971501112244",
        }));
        var inviteUrl = created.GetProperty("clientCredentials").GetProperty("inviteUrl").GetString()!;
        var token = Uri.UnescapeDataString(inviteUrl[(inviteUrl.IndexOf("invite=", StringComparison.Ordinal) + 7)..]);
        using (var host = _factory.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri($"http://{slug}.hexabill.company") }))
            await DataAsync(await host.PostAsJsonAsync("/api/auth/invite/accept", new { token, newPassword = "OwnerPass!1" }));
        var owner = await HttpIntegrationClient.CreateFromLoginAsync(_factory, slug, $"owner-{tag}@example.com", "OwnerPass!1");
        var ownerId = (await DataAsync(await owner.GetAsync("/api/users"))).GetProperty("items").EnumerateArray().Single().GetProperty("id").GetInt32();
        return (slug, owner, ownerId);
    }

    private async Task<(int Id, HttpClient Client)> StaffAsync(string slug, HttpClient owner, string label, string jobTitle)
    {
        var email = $"{label}-{Guid.NewGuid():N}"[..14] + "@example.com";
        var id = (await DataAsync(await owner.PostAsJsonAsync("/api/users", new { name = "Staff " + label, email, password = "UserPass!123", role = "Staff", jobTitle })))
            .GetProperty("userId").GetInt32();
        return (id, await HttpIntegrationClient.CreateFromLoginAsync(_factory, slug, email, "UserPass!123"));
    }

    private static string Today => DateTime.UtcNow.AddHours(4).ToString("yyyy-MM-dd");

    private static JsonElement Row(JsonElement report, int userId) =>
        report.GetProperty("rows").EnumerateArray().Single(r => r.GetProperty("userId").GetInt32() == userId);

    [Fact]
    public async Task EachFigure_IsAttributedToWhoDidIt_AndLabelledAsAppActivity()
    {
        var (slug, owner, ownerId) = await OnboardAsync();
        using var _ = owner;
        var (aId, a) = await StaffAsync(slug, owner, "a", "Cashier");
        var (bId, b) = await StaffAsync(slug, owner, "b", "Driver");
        using var __ = a; using var ___ = b;

        var tag = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var productId = (await DataAsync(await owner.PostAsJsonAsync("/api/products", new
        {
            sku = "ACT-" + tag, nameEn = "Activity item " + tag, unitType = "PIECE", conversionToBase = 1m, costPrice = 5m, sellPrice = 10m,
        }))).GetProperty("id").GetInt32();
        await DataAsync(await owner.PostAsJsonAsync("/api/purchases", new
        {
            supplierName = "Act supplier " + tag, invoiceNo = "ACT-" + tag, purchaseDate = DateTime.UtcNow.Date,
            includesVat = false, vatPercent = 5m, paymentType = "Credit",
            items = new[] { new { productId, unitType = "PIECE", qty = 50m, unitCost = 5m } },
        }));
        // Staff may only invoice on an assigned route (existing rule), so put A on a route.
        var branchId = (await DataAsync(await owner.PostAsJsonAsync("/api/branches", new { name = "Act branch " + tag }))).GetProperty("id").GetInt32();
        var routeId = (await DataAsync(await owner.PostAsJsonAsync("/api/routes", new { branchId, name = "Act route " + tag, assignedStaffIds = new[] { aId } }))).GetProperty("id").GetInt32();
        await DataAsync(await owner.PutAsJsonAsync($"/api/users/{aId}", new { assignedBranchIds = new[] { branchId } })); // expenses need a branch
        var customerId = (await DataAsync(await owner.PostAsJsonAsync("/api/customers", new
        {
            name = "Act customer " + tag, phone = "05" + Random.Shared.Next(10000000, 99999999), customerType = "Credit", branchId, routeId,
        }))).GetProperty("id").GetInt32();
        var expenseCategoryId = (await DataAsync(await owner.PostAsJsonAsync("/api/expenses/categories", new { name = "Act cat " + tag }))).GetProperty("id").GetInt32();

        object SaleBody(decimal qty) => new { customerId, branchId, routeId, items = new[] { new { productId, unitType = "PIECE", qty, unitPrice = 10m } } };
        var kept = (await DataAsync(await a.PostAsJsonAsync("/api/sales", SaleBody(2m)))).GetProperty("id").GetInt32();
        var cancelled = (await DataAsync(await a.PostAsJsonAsync("/api/sales", SaleBody(1m)))).GetProperty("id").GetInt32();
        var edited = await DataAsync(await a.PutAsJsonAsync($"/api/sales/{kept}", SaleBody(3m)));      // 3 x 10 + 5% = 31.50
        Assert.Equal(31.5m, edited.GetProperty("grandTotal").GetDecimal());
        await DataAsync(await owner.DeleteAsync($"/api/sales/{cancelled}"));                            // the Owner cancels
        await DataAsync(await a.PostAsJsonAsync("/api/payments", new { customerId, amount = 12m, mode = "CASH" }));
        await DataAsync(await a.PostAsJsonAsync("/api/expenses", new { categoryId = expenseCategoryId, amount = 8m, date = DateTime.UtcNow.Date, note = "act " + tag, paidFrom = "Cash", branchId }));

        var report = await DataAsync(await owner.GetAsync($"/api/reports/staff-activity?from={Today}&to={Today}"));
        Assert.Contains("not attendance", report.GetProperty("note").GetString(), StringComparison.OrdinalIgnoreCase);
        Assert.Contains("UTC+4", report.GetProperty("timeZone").GetString());

        var rowA = Row(report, aId);
        Assert.Equal("Cashier", rowA.GetProperty("jobTitle").GetString());
        Assert.Contains("Act route " + tag, rowA.GetProperty("routes").EnumerateArray().Select(r => r.GetString()));
        Assert.Equal("Staff", rowA.GetProperty("role").GetString());
        Assert.True(rowA.GetProperty("isActive").GetBoolean());
        Assert.Equal(2, rowA.GetProperty("invoicesCreated").GetInt32());
        Assert.Equal(31.5m, rowA.GetProperty("invoicesTotal").GetDecimal()); // the cancelled invoice is not in the total
        Assert.Equal(1, rowA.GetProperty("invoicesEdited").GetInt32());
        Assert.Equal(0, rowA.GetProperty("invoicesCancelled").GetInt32());
        Assert.Equal(1, rowA.GetProperty("paymentsReceived").GetInt32());
        Assert.Equal(12m, rowA.GetProperty("paymentsAmount").GetDecimal());
        Assert.Equal(1, rowA.GetProperty("expensesRecorded").GetInt32());
        Assert.Equal(8m, rowA.GetProperty("expensesAmount").GetDecimal());

        var rowOwner = Row(report, ownerId);
        Assert.Equal(1, rowOwner.GetProperty("invoicesCancelled").GetInt32());
        Assert.Equal(0, rowOwner.GetProperty("invoicesCreated").GetInt32());

        var rowB = Row(report, bId);
        foreach (var field in new[] { "invoicesCreated", "invoicesEdited", "invoicesCancelled", "paymentsReceived", "expensesRecorded", "cashMovements" })
            Assert.Equal(0, rowB.GetProperty(field).GetInt32());

        // A range that ended yesterday holds none of today's work.
        var yesterday = DateTime.UtcNow.AddHours(4).AddDays(-1).ToString("yyyy-MM-dd");
        var before = await DataAsync(await owner.GetAsync($"/api/reports/staff-activity?from={yesterday}&to={yesterday}"));
        Assert.Equal(0, Row(before, aId).GetProperty("invoicesCreated").GetInt32());
        Assert.Equal(0, Row(before, aId).GetProperty("paymentsReceived").GetInt32());

        // Staff cannot open the dashboard, even with an owner-sounding job title.
        Assert.Equal(HttpStatusCode.Forbidden, (await a.GetAsync($"/api/reports/staff-activity?from={Today}&to={Today}")).StatusCode);
    }

    [Fact]
    public async Task AnotherCompany_SeesNoneOfThisCompanysPeopleOrFigures()
    {
        var (slugA, ownerA, _) = await OnboardAsync();
        var (_, ownerB, ownerBId) = await OnboardAsync();
        using var __ = ownerA; using var ___ = ownerB;
        var (aId, a) = await StaffAsync(slugA, ownerA, "iso", "Cashier");
        using var ____ = a;

        var reportB = await DataAsync(await ownerB.GetAsync($"/api/reports/staff-activity?from={Today}&to={Today}"));
        var ids = reportB.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("userId").GetInt32()).ToList();
        Assert.Contains(ownerBId, ids);
        Assert.DoesNotContain(aId, ids);
    }

    [Fact]
    public async Task InvalidRange_IsRejected()
    {
        var (_, owner, _) = await OnboardAsync();
        using var _ = owner;
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.GetAsync("/api/reports/staff-activity?from=2026-12-05&to=2026-12-01")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await owner.GetAsync("/api/reports/staff-activity?from=2026-01-01&to=2026-12-01")).StatusCode);
    }
}
