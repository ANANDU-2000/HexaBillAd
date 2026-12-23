namespace HexaBill.Api.Modules.VoiceBilling;

/// <summary>
/// Server settings for voice billing ("VoiceBilling" section). OFF unless configured. The AI provider (base URL and key) comes
/// from the existing "Ai:Providers" entry named by <see cref="Provider"/>; no key is read here. Model names come from
/// configuration only, so the SuperAdmin can change them without a code change.
/// </summary>
public sealed class VoiceBillingOptions
{
    public const string Section = "VoiceBilling";

    /// <summary>Master switch for the whole platform. Default false: no audio is ever sent anywhere.</summary>
    public bool Enabled { get; set; }

    /// <summary>Key into Ai:Providers. Must be an "openai-compatible" provider (OpenRouter).</summary>
    public string Provider { get; set; } = "openrouter";

    /// <summary>Audio-capable models tried in order, comma separated. Free models (":free") are refused: bills carry customer data.</summary>
    public string Models { get; set; } = string.Empty;

    /// <summary>Longest the whole read may take before the driver is told to type instead.</summary>
    public int TimeoutSeconds { get; set; } = 8;

    /// <summary>Largest recording accepted. 20 seconds of compressed speech is far below this.</summary>
    public int MaxAudioBytes { get; set; } = 1_500_000;

    public int DefaultMonthlyCap { get; set; } = 3000;
    public int UserDailyCap { get; set; } = 300;
    public int MaxOutputTokens { get; set; } = 400;

    public IReadOnlyList<string> ModelList() =>
        (Models ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(m => !m.EndsWith(":free", StringComparison.OrdinalIgnoreCase))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(5)
            .ToList();
}

/// <summary>UAE time (UTC+4, no daylight saving). Months and days for the limits are counted in this time, not server time.</summary>
public static class VoiceClock
{
    private static readonly TimeSpan Offset = TimeSpan.FromHours(4);

    public static DateTime Local(DateTime utcNow) => DateTime.SpecifyKind(utcNow, DateTimeKind.Utc).Add(Offset);
    public static string MonthKey(DateTime utcNow) => Local(utcNow).ToString("yyyy-MM", System.Globalization.CultureInfo.InvariantCulture);
    public static DateOnly Day(DateTime utcNow) => DateOnly.FromDateTime(Local(utcNow));

    /// <summary>The UAE date on which the monthly count starts again.</summary>
    public static DateOnly NextMonthStart(DateTime utcNow)
    {
        var local = Local(utcNow);
        return new DateOnly(local.Year, local.Month, 1).AddMonths(1);
    }
}
