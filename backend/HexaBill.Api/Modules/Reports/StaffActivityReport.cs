using HexaBill.Api.Core.Infrastructure;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace HexaBill.Api.Modules.Reports
{
    public class StaffActivityReportDto
    {
        /// <summary>First and last Dubai business date covered (inclusive).</summary>
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public string TimeZone { get; set; } = StaffActivityReport.TimeZoneLabel;
        public string Note { get; set; } = StaffActivityReport.ActivityNote;
        public List<StaffActivityRowDto> Rows { get; set; } = new();
    }

    public class StaffActivityRowDto
    {
        public int UserId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string? JobTitle { get; set; }
        public string Role { get; set; } = string.Empty;
        public bool IsActive { get; set; }
        public DateTime? LastLoginAt { get; set; }
        public DateTime? LastActiveAt { get; set; }
        public List<string> Branches { get; set; } = new();
        public List<string> Routes { get; set; } = new();
        public int InvoicesCreated { get; set; }
        /// <summary>Total of invoices this user created in the range that are not cancelled.</summary>
        public decimal InvoicesTotal { get; set; }
        public int InvoicesEdited { get; set; }
        public int InvoicesCancelled { get; set; }
        public int PaymentsReceived { get; set; }
        public decimal PaymentsAmount { get; set; }
        public int ExpensesRecorded { get; set; }
        public decimal ExpensesAmount { get; set; }
        public int CashMovements { get; set; }
        /// <summary>Owner capital in + bank to drawer, minus drawings + drawer to bank.</summary>
        public decimal CashNetIntoDrawer { get; set; }
    }

    /// <summary>
    /// P1-02: what each user did in HexaBill over a range of Dubai business dates, attributed by the
    /// "who did it" field of each record (and the audit log for edits/cancellations). App activity only.
    /// Rows are fetched with minimal projections and summed in memory (SQLite cannot sum decimals in SQL).
    /// </summary>
    public static class StaffActivityReport
    {
        public const string TimeZoneLabel = "Asia/Dubai (UTC+4)";
        public const string ActivityNote = "App activity recorded in HexaBill. This is not attendance, presence at work, or location.";
        public const int MaxRangeDays = 92;

        public static async Task<StaffActivityReportDto> BuildAsync(AppDbContext db, int tenantId, DateTime fromDate, DateTime toDate, CancellationToken ct = default)
        {
            var fromUtc = BusinessDateRange.StartUtc(fromDate);
            var toUtc = BusinessDateRange.EndExclusiveUtc(toDate);

            var users = await db.Users.AsNoTracking()
                .Where(u => u.TenantId == tenantId)
                .OrderBy(u => u.Role).ThenBy(u => u.Name)
                .Select(u => new { u.Id, u.Name, u.JobTitle, u.Role, u.IsActive, u.LastLoginAt, u.LastActiveAt })
                .ToListAsync(ct);
            var userIds = users.Select(u => u.Id).ToList();

            var branchLinks = await db.BranchStaff.AsNoTracking()
                .Where(bs => userIds.Contains(bs.UserId))
                .Join(db.Branches.AsNoTracking().Where(b => b.TenantId == tenantId), bs => bs.BranchId, b => b.Id, (bs, b) => new { bs.UserId, b.Name })
                .ToListAsync(ct);
            var routeLinks = await db.RouteStaff.AsNoTracking()
                .Where(rs => userIds.Contains(rs.UserId))
                .Join(db.Routes.AsNoTracking().Where(r => r.TenantId == tenantId), rs => rs.RouteId, r => r.Id, (rs, r) => new { rs.UserId, r.Name })
                .ToListAsync(ct);
            var assignedRoutes = await db.Routes.AsNoTracking()
                .Where(r => r.TenantId == tenantId && r.AssignedStaffId != null && userIds.Contains(r.AssignedStaffId.Value))
                .Select(r => new { UserId = r.AssignedStaffId!.Value, r.Name })
                .ToListAsync(ct);

            var sales = await db.Sales.AsNoTracking()
                .Where(s => s.TenantId == tenantId && s.CreatedAt >= fromUtc && s.CreatedAt < toUtc)
                .Select(s => new { s.CreatedBy, s.GrandTotal, s.IsDeleted })
                .ToListAsync(ct);
            var saleEvents = await db.AuditLogs.AsNoTracking()
                .Where(a => a.TenantId == tenantId && a.CreatedAt >= fromUtc && a.CreatedAt < toUtc
                    && (a.Action == "Sale Updated" || a.Action == "Sale Deleted"))
                .Select(a => new { a.UserId, a.Action })
                .ToListAsync(ct);
            var payments = await db.Payments.AsNoTracking()
                .Where(p => p.TenantId == tenantId && p.CreatedAt >= fromUtc && p.CreatedAt < toUtc && p.Status != PaymentStatus.VOID)
                .Select(p => new { p.CreatedBy, p.Amount })
                .ToListAsync(ct);
            var expenses = await db.Expenses.AsNoTracking()
                .Where(e => e.TenantId == tenantId && e.CreatedAt >= fromUtc && e.CreatedAt < toUtc && e.Status != ExpenseStatus.Rejected)
                .Select(e => new { e.CreatedBy, e.Amount, e.TotalAmount })
                .ToListAsync(ct);
            var cash = await db.CashDrawerMovements.AsNoTracking()
                .Where(c => c.TenantId == tenantId && c.CreatedAt >= fromUtc && c.CreatedAt < toUtc)
                .Select(c => new { c.CreatedByUserId, c.Kind, c.Amount })
                .ToListAsync(ct);

            var rows = users.Select(u =>
            {
                var mySales = sales.Where(s => s.CreatedBy == u.Id).ToList();
                var myCash = cash.Where(c => c.CreatedByUserId == u.Id).ToList();
                return new StaffActivityRowDto
                {
                    UserId = u.Id,
                    Name = u.Name,
                    JobTitle = u.JobTitle,
                    Role = u.Role.ToString(),
                    IsActive = u.IsActive,
                    LastLoginAt = u.LastLoginAt,
                    LastActiveAt = u.LastActiveAt,
                    Branches = branchLinks.Where(x => x.UserId == u.Id).Select(x => x.Name).Distinct().OrderBy(n => n).ToList(),
                    Routes = routeLinks.Where(x => x.UserId == u.Id).Select(x => x.Name)
                        .Concat(assignedRoutes.Where(x => x.UserId == u.Id).Select(x => x.Name)).Distinct().OrderBy(n => n).ToList(),
                    InvoicesCreated = mySales.Count,
                    InvoicesTotal = mySales.Where(s => !s.IsDeleted).Sum(s => s.GrandTotal),
                    InvoicesEdited = saleEvents.Count(e => e.UserId == u.Id && e.Action == "Sale Updated"),
                    InvoicesCancelled = saleEvents.Count(e => e.UserId == u.Id && e.Action == "Sale Deleted"),
                    PaymentsReceived = payments.Count(p => p.CreatedBy == u.Id),
                    PaymentsAmount = payments.Where(p => p.CreatedBy == u.Id).Sum(p => p.Amount),
                    ExpensesRecorded = expenses.Count(e => e.CreatedBy == u.Id),
                    ExpensesAmount = expenses.Where(e => e.CreatedBy == u.Id).Sum(e => e.TotalAmount ?? e.Amount),
                    CashMovements = myCash.Count,
                    CashNetIntoDrawer = myCash.Sum(c => c.Kind is CashDrawerMovementKind.OwnerCapitalIn or CashDrawerMovementKind.BankToDrawer ? c.Amount : -c.Amount),
                };
            }).ToList();

            return new StaffActivityReportDto { From = fromDate.Date, To = toDate.Date, Rows = rows };
        }
    }
}
