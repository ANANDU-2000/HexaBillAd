using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// P1-02: job title is display-only; disabling a user or changing their role signs them out at once;
/// an Admin can never act on an Owner (role, password, disable, delete) or create/grant Owner;
/// the last active Owner stays in place; re-enabling respects the plan's user limit.
/// Each test onboards its own synthetic company through SuperAdmin + invite, like a real tenant.
/// </summary>
[Collection("HttpIntegration")]
public class StaffManagementHttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public StaffManagementHttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private sealed record Company(int TenantId, string Slug, HttpClient Owner, int OwnerUserId);

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    private async Task<Company> OnboardAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        var slug = "stf-" + tag;
        using var admin = HttpIntegrationClient.CreatePlatformAdmin(_factory);
        var created = await DataAsync(await admin.PostAsJsonAsync("/api/superadmin/Tenant", new
        {
            name = "Staff Co " + tag, subdomain = slug, ownerName = "Owner " + tag, email = $"owner-{tag}@example.com", phone = "+971501112233",
        }));
        var inviteUrl = created.GetProperty("clientCredentials").GetProperty("inviteUrl").GetString()!;
        var token = Uri.UnescapeDataString(inviteUrl[(inviteUrl.IndexOf("invite=", StringComparison.Ordinal) + 7)..]);
        using (var host = _factory.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri($"http://{slug}.hexabill.company") }))
            await DataAsync(await host.PostAsJsonAsync("/api/auth/invite/accept", new { token, newPassword = "OwnerPass!1" }));
        var owner = await HttpIntegrationClient.CreateFromLoginAsync(_factory, slug, $"owner-{tag}@example.com", "OwnerPass!1");
        var ownerId = (await DataAsync(await owner.GetAsync("/api/users"))).GetProperty("items").EnumerateArray().Single().GetProperty("id").GetInt32();
        return new Company(created.GetProperty("tenant").GetProperty("id").GetInt32(), slug, owner, ownerId);
    }

    private static async Task<int> CreateUserAsync(HttpClient actor, string email, string role, string? jobTitle = null)
        => (await DataAsync(await actor.PostAsJsonAsync("/api/users", new { name = email.Split('@')[0], email, password = "UserPass!123", role, jobTitle })))
            .GetProperty("userId").GetInt32();

    private Task<HttpClient> LoginAsync(Company c, string email) => HttpIntegrationClient.CreateFromLoginAsync(_factory, c.Slug, email, "UserPass!123");

    private async Task<bool> CanLoginAsync(Company c, string email)
    {
        using var host = _factory.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri($"http://{c.Slug}.hexabill.company") });
        return (await host.PostAsJsonAsync("/api/auth/login", new { email, password = "UserPass!123" })).IsSuccessStatusCode;
    }

    private static Task<HttpResponseMessage> SetActiveAsync(HttpClient actor, int userId, bool isActive)
        => actor.PatchAsJsonAsync($"/api/users/{userId}/status", new { isActive });

    [Fact]
    public async Task JobTitle_RoundTrips_AndIsActiveIsReported()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var email = $"jt-{Guid.NewGuid():N}"[..14] + "@example.com";
        var id = await CreateUserAsync(c.Owner, email, "Staff", "  Cashier ");

        var read = await DataAsync(await c.Owner.GetAsync($"/api/users/{id}"));
        Assert.Equal("Cashier", read.GetProperty("jobTitle").GetString());
        Assert.True(read.GetProperty("isActive").GetBoolean());

        await DataAsync(await c.Owner.PutAsJsonAsync($"/api/users/{id}", new { jobTitle = "Sales rep" }));
        var listed = (await DataAsync(await c.Owner.GetAsync("/api/users"))).GetProperty("items").EnumerateArray().Single(u => u.GetProperty("id").GetInt32() == id);
        Assert.Equal("Sales rep", listed.GetProperty("jobTitle").GetString());

        await DataAsync(await c.Owner.PutAsJsonAsync($"/api/users/{id}", new { jobTitle = "" }));
        Assert.Equal(JsonValueKind.Null, (await DataAsync(await c.Owner.GetAsync($"/api/users/{id}"))).GetProperty("jobTitle").ValueKind);
    }

    [Fact]
    public async Task JobTitle_NeverGrantsRights()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var email = $"own-title-{Guid.NewGuid():N}"[..18] + "@example.com";
        await CreateUserAsync(c.Owner, email, "Staff", "Owner");
        using var staff = await LoginAsync(c, email);

        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/users")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PutAsJsonAsync("/api/settings",
            new Dictionary<string, string> { ["COMPANY_NAME_EN"] = "Renamed" })).StatusCode);
    }

    [Fact]
    public async Task RoleDowngrade_SignsTheUserOutImmediately()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var email = $"adm-{Guid.NewGuid():N}"[..12] + "@example.com";
        var adminId = await CreateUserAsync(c.Owner, email, "Admin");
        using var adminSession = await LoginAsync(c, email);
        Assert.Equal(HttpStatusCode.OK, (await adminSession.GetAsync("/api/users")).StatusCode);

        await DataAsync(await c.Owner.PutAsJsonAsync($"/api/users/{adminId}", new { role = "Staff" }));

        // The old Admin token must stop working now, not when it expires.
        Assert.Equal(HttpStatusCode.Unauthorized, (await adminSession.GetAsync("/api/users")).StatusCode);
        using var fresh = await LoginAsync(c, email);
        Assert.Equal(HttpStatusCode.Forbidden, (await fresh.GetAsync("/api/users")).StatusCode);
    }

    [Fact]
    public async Task Disable_SignsOutAndBlocksLogin_ReEnable_RestoresLogin()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var email = $"dis-{Guid.NewGuid():N}"[..12] + "@example.com";
        var id = await CreateUserAsync(c.Owner, email, "Staff");
        using var session = await LoginAsync(c, email);
        Assert.Equal(HttpStatusCode.OK, (await session.GetAsync("/api/customers")).StatusCode);

        await DataAsync(await SetActiveAsync(c.Owner, id, false));
        Assert.Equal(HttpStatusCode.Unauthorized, (await session.GetAsync("/api/customers")).StatusCode);
        Assert.False(await CanLoginAsync(c, email));
        Assert.False((await DataAsync(await c.Owner.GetAsync($"/api/users/{id}"))).GetProperty("isActive").GetBoolean());

        await DataAsync(await SetActiveAsync(c.Owner, id, true));
        Assert.True(await CanLoginAsync(c, email));
    }

    [Fact]
    public async Task Admin_CannotActOnOwners_OrGrantOwner_AndTheLastOwnerStays()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var adminEmail = $"adm2-{Guid.NewGuid():N}"[..13] + "@example.com";
        var adminId = await CreateUserAsync(c.Owner, adminEmail, "Admin");
        var staffId = await CreateUserAsync(c.Owner, $"stf2-{Guid.NewGuid():N}"[..13] + "@example.com", "Staff");
        using var admin = await LoginAsync(c, adminEmail);

        // Admin vs Owner: every route is refused and nothing changes.
        Assert.Equal(HttpStatusCode.Forbidden, (await SetActiveAsync(admin, c.OwnerUserId, false)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PutAsJsonAsync($"/api/users/{c.OwnerUserId}", new { role = "Staff" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PutAsJsonAsync($"/api/users/{c.OwnerUserId}/reset-password", new { newPassword = "Taken!Over1" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.DeleteAsync($"/api/users/{c.OwnerUserId}")).StatusCode);
        // Admin cannot create or grant Owner, including to themselves.
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PostAsJsonAsync("/api/users",
            new { name = "Sneaky", email = $"sn-{Guid.NewGuid():N}"[..11] + "@example.com", password = "UserPass!123", role = "Owner" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PutAsJsonAsync($"/api/users/{adminId}", new { role = "Owner" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PutAsJsonAsync($"/api/users/{staffId}", new { role = "Owner" })).StatusCode);
        // Admin can still manage staff.
        await DataAsync(await SetActiveAsync(admin, staffId, false));

        var owner = await DataAsync(await c.Owner.GetAsync($"/api/users/{c.OwnerUserId}"));
        Assert.Equal("Owner", owner.GetProperty("role").GetString());
        Assert.True(owner.GetProperty("isActive").GetBoolean());

        // Nobody disables themselves, and the only Owner cannot be demoted.
        Assert.Equal(HttpStatusCode.BadRequest, (await SetActiveAsync(c.Owner, c.OwnerUserId, false)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.Owner.PutAsJsonAsync($"/api/users/{c.OwnerUserId}", new { role = "Admin" })).StatusCode);
    }

    [Fact]
    public async Task ReEnable_RespectsThePlanUserLimit()
    {
        var c = await OnboardAsync();
        using var _ = c.Owner;
        var created = new List<int>();
        for (var i = 0; i < 25; i++)
        {
            var r = await c.Owner.PostAsJsonAsync("/api/users", new
            {
                name = "Seat " + i, email = $"seat{i}-{Guid.NewGuid():N}"[..14] + "@example.com", password = "UserPass!123", role = "Staff",
            });
            if (!r.IsSuccessStatusCode) break;
            created.Add((await DataAsync(r)).GetProperty("userId").GetInt32());
        }
        Assert.True(created.Count is > 0 and < 25, $"expected the plan to cap users; created {created.Count}");

        await DataAsync(await SetActiveAsync(c.Owner, created[0], false));
        await DataAsync(await c.Owner.PostAsJsonAsync("/api/users", new
        {
            name = "Seat refill", email = $"refill-{Guid.NewGuid():N}"[..14] + "@example.com", password = "UserPass!123", role = "Staff",
        }));

        var reEnable = await SetActiveAsync(c.Owner, created[0], true);
        Assert.Equal(HttpStatusCode.BadRequest, reEnable.StatusCode);
        Assert.False((await DataAsync(await c.Owner.GetAsync($"/api/users/{created[0]}"))).GetProperty("isActive").GetBoolean());
    }
}
