using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HexaBill.Tests;

/// <summary>
/// P1-01: onboarding for four synthetic companies through the real HTTP pipeline.
/// SuperAdmin creates each company -> owner accepts the invite on their own address -> owner signs in,
/// creates data and a staff user. Checks: invites are single-use and bound to the company address,
/// an owner cannot sign in on another company's address, every company sees only its own data,
/// and staff are refused owner-only endpoints server-side.
/// </summary>
[Collection("HttpIntegration")]
public class TenantOnboardingE2EHttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public TenantOnboardingE2EHttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    private sealed record Onboarded(int TenantId, string Slug, string Email, string Password, string InviteToken);

    private HttpClient HostClient(string slug) => _factory.CreateClient(new()
    {
        AllowAutoRedirect = false,
        BaseAddress = new Uri($"http://{slug}.hexabill.company"),
    });

    private static async Task<JsonElement> DataAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {text}");
        return JsonDocument.Parse(text).RootElement.GetProperty("data").Clone();
    }

    private static string InviteToken(string inviteUrl)
    {
        const string marker = "invite=";
        var start = inviteUrl.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
        Assert.True(start >= 0, "invite URL has no token");
        return Uri.UnescapeDataString(inviteUrl[(start + marker.Length)..]);
    }

    private async Task<Onboarded> CreateCompanyAsync(HttpClient admin, string tag, int n)
    {
        var slug = $"onb{n}-{tag}";
        var created = await DataAsync(await admin.PostAsJsonAsync("/api/superadmin/Tenant", new
        {
            name = $"Onboarding Co {n} {tag}", subdomain = slug, ownerName = $"Owner {n}",
            email = $"owner{n}-{tag}@example.com", phone = $"+97150{n}000{n}00",
        }));
        var tenant = created.GetProperty("tenant");
        Assert.Equal(slug, tenant.GetProperty("subdomain").GetString());
        var creds = created.GetProperty("clientCredentials");
        return new Onboarded(tenant.GetProperty("id").GetInt32(), slug, creds.GetProperty("email").GetString()!,
            $"Owner{n}Pass!{tag}", InviteToken(creds.GetProperty("inviteUrl").GetString()!));
    }

    [Fact]
    public async Task FourCompanies_Onboard_AndStayIsolated_InvitesAreSingleUseAndAddressBound()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        using var admin = HttpIntegrationClient.CreatePlatformAdmin(_factory);
        var companies = new List<Onboarded>();
        for (var n = 1; n <= 4; n++) companies.Add(await CreateCompanyAsync(admin, tag, n));
        Assert.Equal(4, companies.Select(c => c.TenantId).Distinct().Count());

        // Company 2's invite opened on company 1's address is refused and stays usable on its own address.
        using (var wrongHost = HostClient(companies[0].Slug))
        {
            var misuse = await wrongHost.PostAsJsonAsync("/api/auth/invite/accept",
                new { token = companies[1].InviteToken, newPassword = "Hijack!Pass1" });
            Assert.Equal(HttpStatusCode.BadRequest, misuse.StatusCode);
        }

        foreach (var c in companies)
        {
            using var host = HostClient(c.Slug);
            await DataAsync(await host.PostAsJsonAsync("/api/auth/invite/accept", new { token = c.InviteToken, newPassword = c.Password }));
            var reuse = await host.PostAsJsonAsync("/api/auth/invite/accept", new { token = c.InviteToken, newPassword = "Second!Pass1" });
            Assert.Equal(HttpStatusCode.BadRequest, reuse.StatusCode);
        }

        // An owner cannot sign in on another company's address.
        using (var otherHost = HostClient(companies[1].Slug))
        {
            var crossLogin = await otherHost.PostAsJsonAsync("/api/auth/login", new { email = companies[0].Email, password = companies[0].Password });
            Assert.False(crossLogin.IsSuccessStatusCode, "owner 1 signed in on company 2's address");
        }

        // Each owner signs in on their own address and creates a customer only they can see.
        var customerIds = new Dictionary<int, int>();
        var owners = new List<HttpClient>();
        try
        {
            foreach (var c in companies)
            {
                var owner = await HttpIntegrationClient.CreateFromLoginAsync(_factory, c.Slug, c.Email, c.Password);
                owners.Add(owner);
                var customer = await DataAsync(await owner.PostAsJsonAsync("/api/customers", new
                {
                    name = $"Customer of {c.Slug}", phone = "05" + Random.Shared.Next(10000000, 99999999),
                }));
                customerIds[c.TenantId] = customer.GetProperty("id").GetInt32();
            }

            for (var i = 0; i < companies.Count; i++)
                for (var j = 0; j < companies.Count; j++)
                {
                    var response = await owners[i].GetAsync($"/api/customers/{customerIds[companies[j].TenantId]}");
                    Assert.Equal(i == j ? HttpStatusCode.OK : HttpStatusCode.NotFound, response.StatusCode);
                }
        }
        finally
        {
            foreach (var o in owners) o.Dispose();
        }
    }

    [Fact]
    public async Task OwnerCreatedStaff_SignsIn_ButIsRefusedOwnerOnlyEndpoints()
    {
        var tag = Guid.NewGuid().ToString("N")[..6];
        using var admin = HttpIntegrationClient.CreatePlatformAdmin(_factory);
        var c = await CreateCompanyAsync(admin, tag, 5);
        using (var host = HostClient(c.Slug))
            await DataAsync(await host.PostAsJsonAsync("/api/auth/invite/accept", new { token = c.InviteToken, newPassword = c.Password }));
        using var owner = await HttpIntegrationClient.CreateFromLoginAsync(_factory, c.Slug, c.Email, c.Password);

        var staffEmail = $"staff-{tag}@example.com";
        const string staffPassword = "StaffPass!123";
        await DataAsync(await owner.PostAsJsonAsync("/api/users", new { name = "Staff " + tag, email = staffEmail, password = staffPassword, role = "Staff" }));
        using var staff = await HttpIntegrationClient.CreateFromLoginAsync(_factory, c.Slug, staffEmail, staffPassword);

        // Staff can do day-to-day work in their own company...
        Assert.Equal(HttpStatusCode.OK, (await staff.GetAsync("/api/customers")).StatusCode);
        // ...but not manage users, change company settings, or issue AI connection tokens.
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/users")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PostAsJsonAsync("/api/users",
            new { name = "Escalate", email = $"esc-{tag}@example.com", password = "Escalate!123", role = "Owner" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PutAsJsonAsync("/api/settings",
            new Dictionary<string, string> { ["COMPANY_NAME_EN"] = "Renamed by staff" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/mcp-connections")).StatusCode);
    }

    [Fact]
    public async Task ForgotPassword_NeverClaimsAnEmailWasSent_AndSaysWhoCanReset()
    {
        // The endpoint creates no reset token and sends no email. Before the fix, with SMTP configured it
        // answered "Password reset instructions have been sent to your email" (red run 2026-12-05).
        using var host = HostClient("tenanta");
        var response = await host.PostAsJsonAsync("/api/auth/forgot", new { email = "owner@example.com" });
        var text = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.DoesNotContain("sent to your email", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("have been sent", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("owner or admin", text, StringComparison.OrdinalIgnoreCase);
    }
}
