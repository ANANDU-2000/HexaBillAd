using System.Net;

namespace HexaBill.Tests.Platform;

public class ErrorReportTests
{
    [Theory]
    [InlineData("Customer 'Al Noor Trading' already exists", "Al Noor")]
    [InlineData("Duplicate entry for AL SAMPLE RESTAURANT", "SAMPLE")]
    [InlineData("Insufficient stock for product Chicken Breast. Available: 5", "Chicken")]
    [InlineData("Mail to owner@example.com bounced", "owner@example.com")]
    [InlineData("Phone 0500000001 is already used", "0500000001")]
    [InlineData("Payment of AED 1,234.50 exceeds balance", "1,234")]
    [InlineData("Payment of 500.50 exceeds balance", "500.50")]
    [InlineData("Bearer abcdefgh12345678 was rejected", "abcdefgh12345678")]
    [InlineData("Host=db;Username=app;Password=hunter2secret", "hunter2secret")]
    [InlineData("GET /customers?search=noor failed", "noor")]
    public void Details_are_removed_from_messages(string text, string mustNotRemain) =>
        Assert.DoesNotContain(mustNotRemain, ErrorTextScrubber.Message(text), StringComparison.Ordinal);

    [Theory]
    [InlineData("TypeError: Cannot read properties of undefined (reading 'map')")]
    [InlineData("POST /sales -> 400: Stock is not enough")]
    [InlineData("Internal Server Error")]
    [InlineData("23505: duplicate key value violates unique constraint \"IX_Sales_InvoiceNo\"")]
    public void What_a_developer_needs_is_kept(string text) => Assert.Equal(text, ErrorTextScrubber.Message(text));

    [Fact]
    public void Stack_keeps_line_numbers_and_path_loses_record_numbers()
    {
        var stack = ErrorTextScrubber.Stack("Error: Al Noor 0500000001\n    at save (index-Ab12.js:1:23456)");
        Assert.Contains(":1:23456", stack);
        Assert.DoesNotContain("0500000001", stack);
        Assert.Equal("/customers/:id/ledger", ErrorTextScrubber.Path("/customers/226/ledger?q=x"));
    }

    private static ErrorRow Row(int id, string code, string message, int? tenant, string? name, string path = "/pos", int minutes = 0) =>
        new(id, code, message, null, path, "POST", tenant, name, "t" + id, new DateTime(2027, 1, 2, 10, minutes, 0, DateTimeKind.Utc), null);

    [Fact]
    public void Same_problem_is_one_line_and_the_report_never_names_companies()
    {
        var groups = ErrorReports.Group(new[]
        {
            Row(1, "CLIENT-SAVE", "[Client] POST /sales -> 400: Stock is not enough", 7, "First Foods"),
            Row(2, "CLIENT-SAVE", "[Client] POST /sales -> 400: Stock is not enough (occurred 3 times)", 9, "Second Foods", minutes: 5),
            Row(3, "CLIENT-SCREEN", "TypeError: x is not a function", 9, "Second Foods"),
        });
        Assert.Equal(2, groups.Count);
        Assert.Equal("Screen crash", groups[0].Kind);
        Assert.Equal(2, groups[1].Count);
        Assert.Equal(new[] { "First Foods", "Second Foods" }, groups[1].Companies);
        var report = ErrorReports.Write(groups, 7, new DateTime(2027, 1, 2, 12, 0, 0, DateTimeKind.Utc));
        Assert.Contains("company A, B", report);
        Assert.Contains("Page: /pos", report);
        Assert.DoesNotContain("Foods", report);
    }

    [Theory]
    [InlineData("127.0.0.1", false)]
    [InlineData("10.1.2.3", false)]
    [InlineData("172.20.0.5", false)]
    [InlineData("192.168.1.1", false)]
    [InlineData("169.254.169.254", false)]
    [InlineData("100.100.0.1", false)]
    [InlineData("0.0.0.0", false)]
    [InlineData("::1", false)]
    [InlineData("fd00::1", false)]
    [InlineData("fe80::1", false)]
    [InlineData("::ffff:192.168.1.1", false)]
    [InlineData("8.8.8.8", true)]
    [InlineData("2606:4700:4700::1111", true)]
    public void Only_public_addresses_can_receive_the_report(string address, bool expected) =>
        Assert.Equal(expected, ErrorWebhook.IsPublic(IPAddress.Parse(address)));

    [Theory]
    [InlineData("http://example.com/hook")]
    [InlineData("https://localhost/hook")]
    [InlineData("https://192.168.0.10/hook")]
    [InlineData("https://user:pass@example.com/hook")]
    [InlineData("ftp://example.com")]
    [InlineData("not a link")]
    public void Unsafe_web_addresses_are_refused(string url) => Assert.NotNull(ErrorWebhook.Problem(url, allowLocal: false));

    [Fact]
    public async Task A_name_that_resolves_inside_the_network_is_refused_at_connect_time()
    {
        var (ok, _) = await ErrorWebhook.SendAsync("https://localtest.me/hook", "x", allowLocal: false);
        Assert.False(ok);
    }

    [Fact]
    public void Weekly_send_is_due_only_with_an_address_and_after_seven_days()
    {
        var now = new DateTime(2027, 1, 10, 0, 0, 0, DateTimeKind.Utc);
        Assert.False(ErrorReportWeeklyJob.IsDue("", null, now));
        Assert.True(ErrorReportWeeklyJob.IsDue("https://example.com", null, now));
        Assert.False(ErrorReportWeeklyJob.IsDue("https://example.com", "2027-01-05T00:00:00.0000000Z", now));
        Assert.True(ErrorReportWeeklyJob.IsDue("https://example.com", "2027-01-02T00:00:00.0000000Z", now));
    }

    [Fact]
    public void One_person_cannot_file_without_end()
    {
        var time = new DateTime(2027, 1, 2, 0, 0, 0, DateTimeKind.Utc);
        var limit = new ClientErrorLimit(() => time);
        for (var i = 0; i < 30; i++) Assert.True(limit.Allow(1, 1));
        Assert.False(limit.Allow(1, 1));
        Assert.True(limit.Allow(1, 2));
        time = time.AddMinutes(11);
        Assert.True(limit.Allow(1, 1));
    }
}
