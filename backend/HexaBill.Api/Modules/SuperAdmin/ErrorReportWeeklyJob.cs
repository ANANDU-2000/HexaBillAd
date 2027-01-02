using System.Globalization;
using HexaBill.Api.Data;

namespace HexaBill.Api.Modules.SuperAdmin;

/// <summary>Once a week, sends the error report to the saved web address. Does nothing while there is none.</summary>
public sealed class ErrorReportWeeklyJob : BackgroundService
{
    private readonly IServiceProvider _services;
    private readonly IConfiguration _config;
    private readonly IHostEnvironment _env;
    private readonly ILogger<ErrorReportWeeklyJob> _logger;

    public ErrorReportWeeklyJob(IServiceProvider services, IConfiguration config, IHostEnvironment env, ILogger<ErrorReportWeeklyJob> logger)
    {
        _services = services;
        _config = config;
        _env = env;
        _logger = logger;
    }

    public static bool IsDue(string? url, string? lastSent, DateTime now) =>
        !string.IsNullOrWhiteSpace(url) &&
        (!DateTime.TryParse(lastSent, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var at) || now - at >= TimeSpan.FromDays(7));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var scope = _services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var url = await ErrorReports.ReadSettingAsync(db, ErrorReports.WebhookUrlKey, stoppingToken);
                var now = DateTime.UtcNow;
                if (!IsDue(url, await ErrorReports.ReadSettingAsync(db, ErrorReports.WebhookSentKey, stoppingToken), now)) continue;
                var report = ErrorReports.Write(ErrorReports.Group(await ErrorReports.LoadAsync(db, 7, false, stoppingToken)), 7, now);
                var (ok, message) = await ErrorWebhook.SendAsync(url!, report, ErrorWebhook.AllowLocal(_config, _env), stoppingToken);
                if (ok) await ErrorReports.WriteSettingAsync(db, ErrorReports.WebhookSentKey, now.ToString("O", CultureInfo.InvariantCulture), stoppingToken);
                else _logger.LogWarning("Weekly error report was not sent: {Reason}", message);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { _logger.LogWarning(ex, "Weekly error report failed"); }
        }
    }
}
