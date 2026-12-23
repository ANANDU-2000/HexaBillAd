namespace HexaBill.Api.Models
{
    /// <summary>
    /// Voice billing tries for one company in one month (UAE time, "yyyy-MM"). Only counts. The limit check and the increment
    /// are one statement, so two drivers cannot both take the last voice bill. ExtraAllowed is a cap raise for this month only.
    /// </summary>
    public class VoiceUsageMonthly
    {
        public int Id { get; set; }
        public int TenantId { get; set; }
        public string Month { get; set; } = string.Empty;
        public int Tries { get; set; }
        public int ExtraAllowed { get; set; }
        public DateTime UpdatedAt { get; set; }
    }

    /// <summary>Voice billing tries for one user on one day (UAE time). Stops a stuck phone or misuse. Only counts.</summary>
    public class VoiceUsageUserDaily
    {
        public int Id { get; set; }
        public int TenantId { get; set; }
        public int UserId { get; set; }
        public DateOnly Day { get; set; }
        public int Tries { get; set; }
        public DateTime UpdatedAt { get; set; }
    }
}
