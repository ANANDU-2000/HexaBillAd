using System.Net.Http.Json;
using System.Text.Json;
using HexaBill.Api.Modules.Expenses;

namespace HexaBill.Tests;

/// <summary>
/// UX-03: the Expenses list sends a date-only end date. An expense saved today must be in a list that ends today,
/// matching the summary total on the same screen.
/// </summary>
[Collection("HttpIntegration")]
public class ExpenseDateRangeHttpTests
{
    private readonly HexaBillWebApplicationFactory _factory;
    public ExpenseDateRangeHttpTests(HexaBillWebApplicationFactory factory) => _factory = factory;

    [Fact]
    public void InclusiveEnd_DateOnly_CoversTheWholeDay()
    {
        var day = new DateTime(2026, 12, 25, 0, 0, 0, DateTimeKind.Utc);
        var end = ExpenseDateRange.InclusiveEnd(day);
        Assert.Equal(new DateTime(2026, 12, 25, 23, 59, 59, DateTimeKind.Utc), end.AddTicks(1).AddSeconds(-1));
        Assert.True(end > day.AddHours(23));
        Assert.True(end < day.AddDays(1));
        Assert.Equal(DateTimeKind.Utc, end.Kind);
    }

    [Fact]
    public void InclusiveEnd_WithTime_IsKeptAsSent()
    {
        var at = new DateTime(2026, 12, 25, 13, 30, 0, DateTimeKind.Utc);
        Assert.Equal(at, ExpenseDateRange.InclusiveEnd(at));
    }

    [Fact]
    public async Task List_WithDateOnlyEndToday_IncludesExpenseSavedToday()
    {
        using var client = HttpIntegrationClient.Create(_factory, 1, "tenanta");
        var note = "Today expense " + Guid.NewGuid().ToString("N")[..8];
        var now = DateTime.UtcNow;
        var create = await client.PostAsJsonAsync("/api/expenses", new
        {
            categoryId = 1, amount = 12.5m, date = now, note, withVat = false, paidFrom = "Cash",
        });
        Assert.True(create.IsSuccessStatusCode, await create.Content.ReadAsStringAsync());
        var id = JsonDocument.Parse(await create.Content.ReadAsStringAsync()).RootElement.GetProperty("data").GetProperty("id").GetInt32();
        try
        {
            var day = now.ToString("yyyy-MM-dd");
            var listText = await client.GetStringAsync($"/api/expenses?page=1&pageSize=100&fromDate={day}&toDate={day}");
            var items = JsonDocument.Parse(listText).RootElement.GetProperty("data").GetProperty("items");
            Assert.Contains(items.EnumerateArray(), e => e.GetProperty("id").GetInt32() == id);
        }
        finally
        {
            await client.DeleteAsync($"/api/expenses/{id}");
        }
    }
}
