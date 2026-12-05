using System.Net;
using System.Net.Http.Json;
using HexaBill.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace HexaBill.Tests;

/// <summary>P0-07 on PostgreSQL: simultaneous double submits with one Idempotency-Key save one expense.</summary>
[Collection("HttpPostgresIntegration")]
public class WriteIdempotencyPostgreSqlTests
{
    private readonly HttpPostgresIntegrationFixture _fixture;
    public WriteIdempotencyPostgreSqlTests(HttpPostgresIntegrationFixture fixture) => _fixture = fixture;

    [SkippableFact]
    public async Task ConcurrentExpenseSubmits_WithOneKey_SaveExactlyOnce_OnPostgreSql()
    {
        var factory = PostgresIntegrationSkip.RequireFactory(_fixture.Factory);
        using var client = HttpIntegrationClient.Create(factory, factory.TenantAId, factory.TenantAId, factory.SlugA);
        var note = "pg idem " + Guid.NewGuid().ToString("N")[..10];
        var key = Guid.NewGuid().ToString();
        var body = new { categoryId = factory.ExpenseCategoryAId, amount = 33m, date = DateTime.UtcNow.Date, note, paidFrom = "Cash" };

        Task<HttpResponseMessage> Send()
        {
            var request = new HttpRequestMessage(HttpMethod.Post, "/api/expenses") { Content = JsonContent.Create(body) };
            request.Headers.Add("Idempotency-Key", key);
            return client.SendAsync(request);
        }

        // A cold factory answers 503 until database initialization finishes; the burst must hit a ready app.
        for (var i = 0; i < 60 && (await client.GetAsync("/api/expenses?page=1&pageSize=1")).StatusCode == HttpStatusCode.ServiceUnavailable; i++)
            await Task.Delay(500);

        var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Send()));

        // Every response is either the saved expense (created or replayed) or "still processing" (409); none is a 5xx.
        Assert.All(responses, r => Assert.True(r.StatusCode is HttpStatusCode.Created or HttpStatusCode.Conflict,
            $"{(int)r.StatusCode}: {r.Content.ReadAsStringAsync().Result}"));
        Assert.Contains(responses, r => r.StatusCode == HttpStatusCode.Created);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.Equal(1, await db.Expenses.IgnoreQueryFilters().CountAsync(e => e.TenantId == factory.TenantAId && e.Note == note));
        Assert.Equal(1, await db.WriteIdempotencies.IgnoreQueryFilters()
            .CountAsync(r => r.TenantId == factory.TenantAId && r.IdempotencyKey == key && r.Status == "Completed"));

        // After completion, a late retry replays the same record.
        var late = await Send();
        Assert.Equal(HttpStatusCode.Created, late.StatusCode);
        Assert.Equal(1, await db.Expenses.IgnoreQueryFilters().CountAsync(e => e.TenantId == factory.TenantAId && e.Note == note));
    }
}
