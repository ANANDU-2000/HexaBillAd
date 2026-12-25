namespace HexaBill.Api.Modules.Expenses
{
    /// <summary>
    /// Expense date filters: the UI sends date-only ends ("2026-12-25"). A date-only end means the whole day,
    /// so an expense saved today appears in a list that ends today (UX-03). An end with a time is kept as sent.
    /// </summary>
    public static class ExpenseDateRange
    {
        public static DateTime InclusiveEnd(DateTime toDate)
            => toDate.TimeOfDay == TimeSpan.Zero ? toDate.Date.AddDays(1).AddTicks(-1) : toDate;
    }
}
