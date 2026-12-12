/*
Purpose: Customer service for customer management
Author: AI Assistant
Date: 2024
*/
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace HexaBill.Api.Modules.Customers
{
    public interface ICustomerService
    {
        // MULTI-TENANT: All methods now require tenantId for data isolation
        Task<PagedResponse<CustomerDto>> GetCustomersAsync(int tenantId, int page = 1, int pageSize = 10, string? search = null, int? branchId = null, int? routeId = null, IReadOnlyList<int>? restrictToBranchIds = null, IReadOnlyList<int>? restrictToRouteIds = null, string? sortBy = null, string? filter = null);
        /// <summary>Counts per list tab (all/outstanding/active/overdue/inactive) over the SAME tenant/branch/route/search scope as the list.</summary>
        Task<CustomerFilterCounts> GetCustomerFilterCountsAsync(int tenantId, string? search = null, int? branchId = null, int? routeId = null, IReadOnlyList<int>? restrictToBranchIds = null, IReadOnlyList<int>? restrictToRouteIds = null);
        Task<CustomerDto?> GetCustomerByIdAsync(int id, int tenantId);
        Task<CustomerDto> CreateCustomerAsync(CreateCustomerRequest request, int tenantId, int? actingUserId = null);
        Task<CustomerDto?> UpdateCustomerAsync(int id, CreateCustomerRequest request, int tenantId, int? actingUserId = null);
        Task<(bool Success, string Message)> DeleteCustomerAsync(int id, int tenantId);
        Task<(bool Success, string Message, DeleteCustomerSummary? Summary)> ForceDeleteCustomerWithAllDataAsync(int customerId, int userId, int tenantId);
        Task<List<CustomerLedgerEntry>> GetCustomerLedgerAsync(int customerId, int tenantId, int? branchId = null, int? routeId = null, int? staffId = null, DateTime? fromDate = null, DateTime? toDate = null);
        Task<CustomerLedgerSummary> GetCustomerLedgerSummaryAsync(int customerId, int tenantId, DateTime? fromDate = null, DateTime? toDate = null);
        Task<List<CustomerLedgerEntry>> GetCashCustomerLedgerAsync(int tenantId);
        Task<byte[]> GenerateCustomerStatementAsync(int customerId, DateTime fromDate, DateTime toDate, int tenantId, QuestPDF.Infrastructure.IComponent? letterhead = null);
        Task<List<CustomerDto>> SearchCustomersAsync(string query, int tenantId, int limit = 20);
        Task RecalculateCustomerBalanceAsync(int customerId, int tenantId);
        Task RecalculateAllCustomerBalancesAsync(int tenantId);
        Task<List<Models.OutstandingInvoiceDto>> GetOutstandingInvoicesAsync(int customerId, int tenantId);
        Task<int> RecalculateCustomerInvoiceStatusesAsync(int customerId, int tenantId);
        Task<int> RecalculateCashCustomerInvoiceStatusesAsync(int tenantId);
    }

    /// <summary>Minimal sale data for statement PDF; avoids selecting BranchId/RouteId when they don't exist in DB.</summary>
    internal class StatementSaleRow
    {
        public int Id { get; set; }
        public DateTime InvoiceDate { get; set; }
        public string? InvoiceNo { get; set; }
        public decimal GrandTotal { get; set; }
    }

    public class CustomerService : ICustomerService
    {
        private readonly AppDbContext _context;
        private readonly ILogger<CustomerService> _logger;

        // Cache BranchId column check result to avoid repeated database queries
        private static bool? _cachedHasBranchIdColumn = null;
        private static DateTime? _cacheTimestamp = null;
        private static readonly TimeSpan CacheExpiry = TimeSpan.FromMinutes(30); // Refresh cache every 30 minutes
        private static readonly object _cacheLock = new object();

        public CustomerService(AppDbContext context, ILogger<CustomerService> logger)
        {
            _context = context;
            _logger = logger;
            // Assign the QuestPDF global only when unset: re-assigning it while another request renders a PDF
            // intermittently corrupts that PDF's text layer (glyphs extract as blanks; the visual output is fine).
            if (QuestPDF.Settings.License != LicenseType.Community)
                QuestPDF.Settings.License = LicenseType.Community;
        }

        // Backwards-compatible constructor for existing manual instantiations
        public CustomerService(AppDbContext context) : this(context, NullLogger<CustomerService>.Instance)
        {
        }
        
        /// <summary>
        /// Check if BranchId column exists in Sales table (cached result)
        /// </summary>
        private async Task<bool> CheckBranchIdColumnExistsAsync()
        {
            lock (_cacheLock)
            {
                // Return cached result if still valid
                if (_cachedHasBranchIdColumn.HasValue && _cacheTimestamp.HasValue)
                {
                    var cacheAge = DateTime.UtcNow - _cacheTimestamp.Value;
                    if (cacheAge < CacheExpiry)
                    {
                        return _cachedHasBranchIdColumn.Value;
                    }
                }
            }
            
            // Cache expired or not set - check database
            bool hasColumn = false;
            if (_context.Database.IsNpgsql())
            {
                try
                {
                    var connection = _context.Database.GetDbConnection();
                    var wasOpen = connection.State == System.Data.ConnectionState.Open;
                    if (!wasOpen) await connection.OpenAsync();
                    
                    try
                    {
                        using var checkCmd = connection.CreateCommand();
                        checkCmd.CommandText = @"
                            SELECT EXISTS (
                                SELECT 1 FROM information_schema.columns 
                                WHERE table_schema = 'public' 
                                AND table_name = 'Sales' 
                                AND column_name = 'BranchId'
                            )";
                        using (var checkReader = await checkCmd.ExecuteReaderAsync())
                        {
                            if (await checkReader.ReadAsync())
                            {
                                hasColumn = checkReader.GetBoolean(0);
                            }
                        }
                    }
                    finally
                    {
                        if (!wasOpen) await connection.CloseAsync();
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Could not check BranchId column existence when loading customers");
                    // Default to false (safer - skip filters) if check fails
                    hasColumn = false;
                }
            }
            else
            {
                // For non-PostgreSQL databases, assume column exists
                hasColumn = true;
            }
            
            // Update cache
            lock (_cacheLock)
            {
                _cachedHasBranchIdColumn = hasColumn;
                _cacheTimestamp = DateTime.UtcNow;
            }
            
            return hasColumn;
        }

        /// <summary>True if the exception indicates a missing column (SQLite or PostgreSQL 42703). Used in exception filters for schema fallback.</summary>
        private static bool IsMissingColumnException(Exception ex)
        {
            if (ex == null) return false;
            if (ex is Microsoft.Data.Sqlite.SqliteException sqlEx && (sqlEx.Message?.Contains("no such column", StringComparison.OrdinalIgnoreCase) == true))
                return true;
            if (ex is Npgsql.PostgresException pgEx && (pgEx.SqlState == "42703" || (pgEx.Message?.Contains("column", StringComparison.OrdinalIgnoreCase) == true)))
                return true;
            return false;
        }

        /// <summary>True if the exception (or inner) is PostgreSQL 42703 undefined_column. Handles wrapped exceptions and message-based detection.</summary>
        private static bool Is42703(Exception ex)
        {
            for (var e = ex; e != null; e = e.InnerException)
            {
                if (e is Npgsql.PostgresException pg && pg.SqlState == "42703") return true;
                var msg = e.Message ?? "";
                if (msg.Contains("42703", StringComparison.Ordinal) || (msg.Contains("column", StringComparison.OrdinalIgnoreCase) && msg.Contains("does not exist", StringComparison.OrdinalIgnoreCase)))
                    return true;
            }
            return false;
        }

        /// <summary>Raw SQL for statement opening sales sum when Sales.BranchId does not exist (42703). Selects only GrandTotal.</summary>
        private async Task<decimal> GetStatementOpeningSalesRawAsync(int customerId, int tenantId, DateTime fromDate)
        {
            var conn = _context.Database.GetDbConnection();
            var wasOpen = conn.State == System.Data.ConnectionState.Open;
            if (!wasOpen) await conn.OpenAsync();
            try
            {
                using var cmd = conn.CreateCommand();
                cmd.CommandText = @"SELECT COALESCE(SUM(""GrandTotal""), 0) FROM ""Sales"" WHERE ""CustomerId"" = @p0 AND ""TenantId"" = @p1 AND ""IsDeleted"" = false AND ""InvoiceDate"" < @p2";
                var p0 = cmd.CreateParameter(); p0.ParameterName = "p0"; p0.Value = customerId; cmd.Parameters.Add(p0);
                var p1 = cmd.CreateParameter(); p1.ParameterName = "p1"; p1.Value = tenantId; cmd.Parameters.Add(p1);
                var p2 = cmd.CreateParameter(); p2.ParameterName = "p2"; p2.Value = fromDate; cmd.Parameters.Add(p2);
                var result = await cmd.ExecuteScalarAsync();
                return result is decimal d ? d : (result is double dbl ? (decimal)dbl : 0m);
            }
            finally { if (!wasOpen) await conn.CloseAsync(); }
        }

        /// <summary>Raw SQL for statement sales list when Sales.BranchId does not exist (42703). Selects only Id, InvoiceDate, InvoiceNo, GrandTotal.</summary>
        private async Task<List<StatementSaleRow>> GetStatementSalesRawAsync(int customerId, int tenantId, DateTime fromDate, DateTime toEnd)
        {
            var conn = _context.Database.GetDbConnection();
            var wasOpen = conn.State == System.Data.ConnectionState.Open;
            if (!wasOpen) await conn.OpenAsync();
            try
            {
                using var cmd = conn.CreateCommand();
                cmd.CommandText = @"SELECT ""Id"", ""InvoiceDate"", ""InvoiceNo"", ""GrandTotal"" FROM ""Sales"" WHERE ""CustomerId"" = @p0 AND ""TenantId"" = @p1 AND ""IsDeleted"" = false AND ""InvoiceDate"" >= @p2 AND ""InvoiceDate"" <= @p3 ORDER BY ""InvoiceDate"", ""Id""";
                var p0 = cmd.CreateParameter(); p0.ParameterName = "p0"; p0.Value = customerId; cmd.Parameters.Add(p0);
                var p1 = cmd.CreateParameter(); p1.ParameterName = "p1"; p1.Value = tenantId; cmd.Parameters.Add(p1);
                var p2 = cmd.CreateParameter(); p2.ParameterName = "p2"; p2.Value = fromDate; cmd.Parameters.Add(p2);
                var p3 = cmd.CreateParameter(); p3.ParameterName = "p3"; p3.Value = toEnd; cmd.Parameters.Add(p3);
                var list = new List<StatementSaleRow>();
                using (var reader = await cmd.ExecuteReaderAsync())
                {
                    while (await reader.ReadAsync())
                    {
                        list.Add(new StatementSaleRow
                        {
                            Id = reader.GetInt32(0),
                            InvoiceDate = reader.GetDateTime(1),
                            InvoiceNo = reader.IsDBNull(2) ? null : reader.GetString(2),
                            GrandTotal = reader.GetDecimal(3)
                        });
                    }
                }
                return list;
            }
            finally { if (!wasOpen) await conn.CloseAsync(); }
        }

        /// <summary>Raw SQL for single Sale InvoiceNo when Sales.BranchId does not exist (42703).</summary>
        private async Task<string?> GetSaleInvoiceNoRawAsync(int saleId)
        {
            var conn = _context.Database.GetDbConnection();
            var wasOpen = conn.State == System.Data.ConnectionState.Open;
            if (!wasOpen) await conn.OpenAsync();
            try
            {
                using var cmd = conn.CreateCommand();
                cmd.CommandText = @"SELECT ""InvoiceNo"" FROM ""Sales"" WHERE ""Id"" = @p0 AND ""IsDeleted"" = false LIMIT 1";
                var p0 = cmd.CreateParameter(); p0.ParameterName = "p0"; p0.Value = saleId; cmd.Parameters.Add(p0);
                var result = await cmd.ExecuteScalarAsync();
                return result?.ToString();
            }
            finally { if (!wasOpen) await conn.CloseAsync(); }
        }

        /// <summary>Raw SQL for statement opening sales returns sum when SaleReturns.BranchId may not exist.</summary>
        private async Task<decimal> GetStatementOpeningSalesReturnsRawAsync(int customerId, int tenantId, DateTime fromDate)
        {
            var conn = _context.Database.GetDbConnection();
            var wasOpen = conn.State == System.Data.ConnectionState.Open;
            if (!wasOpen) await conn.OpenAsync();
            try
            {
                using var cmd = conn.CreateCommand();
                // Status is stored as text (EF HasConversion<string>); never compare to integer — PostgreSQL 42883 text = integer
                cmd.CommandText = @"SELECT COALESCE(SUM(""GrandTotal""), 0) FROM ""SaleReturns"" WHERE ""CustomerId"" = @p0 AND ""TenantId"" = @p1 AND ""ReturnDate"" < @p2 AND ""Status"" = @p3";
                var p0 = cmd.CreateParameter(); p0.ParameterName = "p0"; p0.Value = customerId; cmd.Parameters.Add(p0);
                var p1 = cmd.CreateParameter(); p1.ParameterName = "p1"; p1.Value = tenantId; cmd.Parameters.Add(p1);
                var p2 = cmd.CreateParameter(); p2.ParameterName = "p2"; p2.Value = fromDate; cmd.Parameters.Add(p2);
                var p3 = cmd.CreateParameter(); p3.ParameterName = "p3"; p3.Value = nameof(ReturnStatus.Approved); cmd.Parameters.Add(p3);
                var result = await cmd.ExecuteScalarAsync();
                return result is decimal d ? d : (result is double dbl ? (decimal)dbl : 0m);
            }
            finally { if (!wasOpen) await conn.CloseAsync(); }
        }

        /// <summary>Raw SQL for statement sales returns list when SaleReturns.BranchId may not exist. Returns ReturnDate, ReturnNo, GrandTotal.</summary>
        private async Task<List<(DateTime ReturnDate, string? ReturnNo, decimal GrandTotal)>> GetStatementSalesReturnsRawAsync(int customerId, int tenantId, DateTime fromDate, DateTime toEnd)
        {
            var conn = _context.Database.GetDbConnection();
            var wasOpen = conn.State == System.Data.ConnectionState.Open;
            if (!wasOpen) await conn.OpenAsync();
            try
            {
                using var cmd = conn.CreateCommand();
                cmd.CommandText = @"SELECT ""ReturnDate"", ""ReturnNo"", ""GrandTotal"" FROM ""SaleReturns"" WHERE ""CustomerId"" = @p0 AND ""TenantId"" = @p1 AND ""ReturnDate"" >= @p2 AND ""ReturnDate"" <= @p3 AND ""Status"" = @p4 ORDER BY ""ReturnDate"", ""Id""";
                var p0 = cmd.CreateParameter(); p0.ParameterName = "p0"; p0.Value = customerId; cmd.Parameters.Add(p0);
                var p1 = cmd.CreateParameter(); p1.ParameterName = "p1"; p1.Value = tenantId; cmd.Parameters.Add(p1);
                var p2 = cmd.CreateParameter(); p2.ParameterName = "p2"; p2.Value = fromDate; cmd.Parameters.Add(p2);
                var p3 = cmd.CreateParameter(); p3.ParameterName = "p3"; p3.Value = toEnd; cmd.Parameters.Add(p3);
                var p4 = cmd.CreateParameter(); p4.ParameterName = "p4"; p4.Value = nameof(ReturnStatus.Approved); cmd.Parameters.Add(p4);
                var list = new List<(DateTime ReturnDate, string? ReturnNo, decimal GrandTotal)>();
                using (var reader = await cmd.ExecuteReaderAsync())
                {
                    while (await reader.ReadAsync())
                    {
                        list.Add((reader.GetDateTime(0), reader.IsDBNull(1) ? null : reader.GetString(1), reader.GetDecimal(2)));
                    }
                }
                return list;
            }
            finally { if (!wasOpen) await conn.CloseAsync(); }
        }

        // Tab filters are applied on the server so they cover EVERY customer, not just the loaded page.
        // Semantics mirror the previous in-browser filters exactly (Balance for outstanding, PendingBalance for overdue).
        private static IQueryable<Customer> ApplyCustomerFilter(IQueryable<Customer> query, string? filter)
        {
            var now = DateTime.UtcNow;
            var d30 = now.AddDays(-30);
            var d90 = now.AddDays(-90);
            return (filter ?? "").Trim().ToLowerInvariant() switch
            {
                "outstanding" => query.Where(c => c.Balance > 0),
                "active" => query.Where(c => c.LastActivity != null && c.LastActivity >= d90),
                "overdue" => query.Where(c => c.PendingBalance > 0 && (c.LastActivity == null || c.LastActivity < d30)),
                "inactive" => query.Where(c => c.LastActivity == null || c.LastActivity < d90),
                _ => query
            };
        }

        public async Task<CustomerFilterCounts> GetCustomerFilterCountsAsync(int tenantId, string? search = null, int? branchId = null, int? routeId = null, IReadOnlyList<int>? restrictToBranchIds = null, IReadOnlyList<int>? restrictToRouteIds = null)
        {
            var scoped = await BuildScopedCustomerQueryAsync(tenantId, search, branchId, routeId, restrictToBranchIds, restrictToRouteIds);
            return new CustomerFilterCounts
            {
                All = await scoped.CountAsync(),
                Outstanding = await ApplyCustomerFilter(scoped, "outstanding").CountAsync(),
                Active = await ApplyCustomerFilter(scoped, "active").CountAsync(),
                Overdue = await ApplyCustomerFilter(scoped, "overdue").CountAsync(),
                Inactive = await ApplyCustomerFilter(scoped, "inactive").CountAsync()
            };
        }

        // Customers beyond this many rows keep database ordering (numbers inside names may then sort alphabetically).
        private const int NaturalSortMaxRows = 20000;

        public async Task<PagedResponse<CustomerDto>> GetCustomersAsync(int tenantId, int page = 1, int pageSize = 10, string? search = null, int? branchId = null, int? routeId = null, IReadOnlyList<int>? restrictToBranchIds = null, IReadOnlyList<int>? restrictToRouteIds = null, string? sortBy = null, string? filter = null)
        {
            // OPTIMIZATION: Limit page size and use AsNoTracking
            pageSize = Math.Min(pageSize, 100); // Max 100 items per page

            var scopedQuery = await BuildScopedCustomerQueryAsync(tenantId, search, branchId, routeId, restrictToBranchIds, restrictToRouteIds);
            var query = ApplyCustomerFilter(scopedQuery, filter);

            var totalCount = await query.CountAsync();

            var sortKey = (sortBy ?? "").Trim().ToLowerInvariant();
            List<Customer> customersList;
            if (sortKey is "balancedesc" or "activitydesc" || totalCount > NaturalSortMaxRows)
            {
                IOrderedQueryable<Customer> ordered = sortKey switch
                {
                    "balancedesc" => query.OrderByDescending(c => c.PendingBalance).ThenBy(c => c.Name),
                    "activitydesc" => query.OrderByDescending(c => c.LastActivity ?? c.CreatedAt).ThenBy(c => c.Name),
                    _ => query.OrderBy(c => c.Name)
                };
                customersList = await ordered.Skip((page - 1) * pageSize).Take(pageSize).ToListAsync();
            }
            else
            {
                // Name order is natural ("Customer 2" before "Customer 10"). Order a light (Id, Name) projection of
                // the already tenant-scoped query, then load only the rows of the requested page.
                var names = await query.Select(c => new { c.Id, c.Name }).ToListAsync();
                var pageIds = names
                    .OrderBy(x => x.Name ?? string.Empty, NaturalStringComparer.Instance)
                    .ThenBy(x => x.Id)
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .Select(x => x.Id)
                    .ToList();
                var rows = (await query.Where(c => pageIds.Contains(c.Id)).ToListAsync()).ToDictionary(c => c.Id);
                customersList = pageIds.Where(rows.ContainsKey).Select(id => rows[id]).ToList();
            }

            return new PagedResponse<CustomerDto>
            {
                Items = customersList.Select(ToCustomerDto).ToList(),
                TotalCount = totalCount,
                Page = page,
                PageSize = pageSize,
                TotalPages = (int)Math.Ceiling((double)totalCount / pageSize)
            };
        }

        private async Task<IQueryable<Customer>> BuildScopedCustomerQueryAsync(int tenantId, string? search, int? branchId, int? routeId, IReadOnlyList<int>? restrictToBranchIds, IReadOnlyList<int>? restrictToRouteIds)
        {
            // CRITICAL: Filter by tenantId for data isolation
            var query = _context.Customers
                .Where(c => c.TenantId == tenantId)
                .AsNoTracking() // Performance: No change tracking needed
                .AsQueryable();

            // FIX: When both branchId and routeId are provided, include customers that match branch OR are on route OR are unassigned
            // Unassigned (BranchId=null AND RouteId=null) must appear in POS so Select Customer shows all customers
            if (branchId.HasValue && routeId.HasValue)
            {
                // Get customers assigned to this route via RouteCustomers table
                var routeCustomerIds = await _context.RouteCustomers
                    .Where(rc => rc.RouteId == routeId.Value)
                    .Select(rc => rc.CustomerId)
                    .ToListAsync();
                
                // Include: match branch, match route, on route via RouteCustomers, OR unassigned (can be served from any branch/route)
                query = query.Where(c => 
                    c.BranchId == branchId.Value || 
                    c.RouteId == routeId.Value || 
                    routeCustomerIds.Contains(c.Id) ||
                    (c.BranchId == null && c.RouteId == null));
            }
            else if (branchId.HasValue)
            {
                query = query.Where(c => c.BranchId == branchId.Value || (c.BranchId == null && c.RouteId == null));
            }
            else if (routeId.HasValue)
            {
                // Customers on route: either Customer.RouteId or in RouteCustomers, or unassigned
                var routeCustomerIds = await _context.RouteCustomers
                    .Where(rc => rc.RouteId == routeId.Value)
                    .Select(rc => rc.CustomerId)
                    .ToListAsync();
                query = query.Where(c => c.RouteId == routeId.Value || routeCustomerIds.Contains(c.Id) || (c.BranchId == null && c.RouteId == null));
            }
            // Staff with no branch/route filter: restrict to assigned branches and routes
            if (!branchId.HasValue && !routeId.HasValue && (restrictToBranchIds != null || restrictToRouteIds != null))
            {
                var hasBranch = restrictToBranchIds != null && restrictToBranchIds.Count > 0;
                var hasRoute = restrictToRouteIds != null && restrictToRouteIds.Count > 0;
                if (!hasBranch && !hasRoute)
                {
                    // Staff with no assignments: return empty result (frontend will show helpful message)
                    // This is intentional - staff must be assigned to branches/routes to see customers
                    query = query.Where(c => false);
                    _logger.LogWarning("Staff user has no branch/route assignments — returning empty customer list");
                }
                else
                {
                    List<int> routeCustomerIdsForRestrict = new List<int>();
                    if (hasRoute)
                    {
                        routeCustomerIdsForRestrict = await _context.RouteCustomers
                            .Where(rc => restrictToRouteIds!.Contains(rc.RouteId))
                            .Select(rc => rc.CustomerId)
                            .Distinct()
                            .ToListAsync();
                    }
                    // Include customers from assigned branches OR assigned routes (via RouteCustomers table)
                    query = query.Where(c =>
                        (hasBranch && c.BranchId.HasValue && restrictToBranchIds!.Contains(c.BranchId.Value)) ||
                        (hasRoute && (c.RouteId.HasValue && restrictToRouteIds!.Contains(c.RouteId.Value) || routeCustomerIdsForRestrict.Contains(c.Id))));
                    
                    _logger.LogInformation("Staff user filtered to {BranchCount} branches and {RouteCount} routes", restrictToBranchIds?.Count ?? 0, restrictToRouteIds?.Count ?? 0);
                }
            }

            if (!string.IsNullOrEmpty(search))
            {
                var searchLower = search.Trim().ToLowerInvariant();
                query = query.Where(c => (c.Name != null && c.Name.ToLower().Contains(searchLower)) || 
                                        (c.Phone != null && c.Phone.Contains(search)) ||
                                        (c.Email != null && c.Email.ToLower().Contains(searchLower)) ||
                                        (c.Trn != null && c.Trn.Contains(search)) ||
                                        (c.Location != null && c.Location.ToLower().Contains(searchLower)) ||
                                        (c.Address != null && c.Address.ToLower().Contains(searchLower)));
            }

            return query;
        }

        public async Task<CustomerDto?> GetCustomerByIdAsync(int id, int tenantId)
        {
            // NOTE: DatabaseFixer should only run at application startup (Program.cs)
            // Columns should exist from migrations.
            
            // CRITICAL: Filter by both id and tenantId
            var customer = await _context.Customers
                .Where(c => c.Id == id && c.TenantId == tenantId)
                .FirstOrDefaultAsync();
            if (customer == null) return null;

            return ToCustomerDto(customer);
        }

        public async Task<CustomerDto> CreateCustomerAsync(CreateCustomerRequest request, int tenantId, int? actingUserId = null)
        {
            // Validate input first
            if (string.IsNullOrWhiteSpace(request.Name))
                throw new ArgumentException("Customer name is required");

            // NOTE: DatabaseFixer should NOT be called here - it uses the same connection
            // and ALTER TABLE commands in SQLite commit any pending transaction.
            // DatabaseFixer runs at application startup, so columns should already exist.
            // If columns are missing, that's a migration issue that needs to be fixed separately.

            // CRITICAL: Do NOT use BeginTransactionAsync - NpgsqlRetryingExecutionStrategy does not support
            // user-initiated transactions (causes 500). Run operations directly.
            try
            {
                // CRITICAL: Ensure CreditLimit is always set to a valid non-null value
                // Handle all edge cases: null, negative, or missing values
                decimal creditLimit = 0;
                try
                {
                    // Try to parse the value, default to 0 if invalid
                    if (request.CreditLimit >= 0)
                    {
                        creditLimit = request.CreditLimit;
                    }
                    else
                    {
                        creditLimit = 0;
                    }
                }
                catch
                {
                    creditLimit = 0; // Always default to 0 if anything goes wrong
                }
                
                // Explicitly validate the value before creating entity
                if (creditLimit < 0) creditLimit = 0;
                
                _logger.LogDebug("Creating customer with CreditLimit {CreditLimit}", creditLimit);
                
                // Ensure RowVersion is always a valid non-empty byte array
                var rowVersion = Array.Empty<byte>();
                if (rowVersion == null || rowVersion.Length == 0)
                {
                    rowVersion = new byte[] { 0 };
                }
                
                // CRITICAL: Check for duplicate customer name within tenant scope
                var duplicateName = await _context.Customers
                    .AnyAsync(c => c.TenantId == tenantId && 
                                   c.Name.Trim().ToLower() == request.Name.Trim().ToLower());
                
                if (duplicateName)
                {
                    throw new InvalidOperationException($"Customer with name '{request.Name}' already exists. Please use a different name.");
                }

                // Near-dupe guard: block … CUSTOMER / CUSTOMER NAME clones of an existing root name
                var rootName = CustomerMergeService.NormalizeRootName(request.Name);
                if (!string.IsNullOrEmpty(rootName))
                {
                    var nearDupes = await _context.Customers
                        .Where(c => c.TenantId == tenantId)
                        .Select(c => new { c.Id, c.Name })
                        .ToListAsync();
                    var match = nearDupes.FirstOrDefault(c =>
                        CustomerMergeService.NormalizeRootName(c.Name) == rootName);
                    if (match != null)
                    {
                        throw new InvalidOperationException(
                            $"A similar customer already exists: '{match.Name}' (Id {match.Id}). " +
                            "Open that customer instead of creating a CUSTOMER / CUSTOMER NAME duplicate.");
                    }
                }

                // Check for duplicate phone number if provided (within tenant scope)
                if (!string.IsNullOrWhiteSpace(request.Phone))
                {
                    var duplicatePhone = await _context.Customers
                        .AnyAsync(c => c.TenantId == tenantId && 
                                       !string.IsNullOrWhiteSpace(c.Phone) &&
                                       c.Phone.Trim() == request.Phone.Trim());
                    
                    if (duplicatePhone)
                    {
                        throw new InvalidOperationException($"Customer with phone number '{request.Phone}' already exists. Please use a different phone number.");
                    }
                }

                var customer = new Customer
                {
                    TenantId = tenantId,
                    OwnerId = tenantId, // NOT NULL column; products and imports set it the same way
                    Name = request.Name.Trim(),
                    Phone = request.Phone?.Trim(),
                    Email = request.Email?.Trim(),
                    Trn = request.Trn?.Trim(),
                    Address = request.Address?.Trim(),
                    Location = string.IsNullOrWhiteSpace(request.Location) ? null : request.Location.Trim(),
                    CreditLimit = creditLimit, // Explicitly set - must never be NULL
                    PaymentTerms = string.IsNullOrWhiteSpace(request.PaymentTerms) ? null : request.PaymentTerms.Trim(),
                    Balance = 0m, // Explicitly set to 0 decimal - must never be NULL
                    CustomerType = ParseCustomerType(request.CustomerType), // Parse and set customer type
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow,
                    RowVersion = rowVersion, // Always set to valid byte array
                    BranchId = request.BranchId,
                    RouteId = request.RouteId
                };
                ApplyMainLocation(customer, request, actingUserId);
                
                // Double-check before adding to context
                if (customer.CreditLimit < 0)
                {
                    customer.CreditLimit = 0;
                }
                
                _logger.LogDebug("Customer entity CreditLimit value {CreditLimit}", customer.CreditLimit);

                _context.Customers.Add(customer);
                
                // CRITICAL FIX: Save changes normally and let EF Core handle it
                // The database schema is now fixed to have proper defaults
                await _context.SaveChangesAsync();
                
                // PROD-12: Link customer to route with validation
                if (request.RouteId.HasValue && request.RouteId.Value > 0)
                {
                    // Validate Route exists and belongs to tenant
                    var route = await _context.Routes.FirstOrDefaultAsync(r => r.Id == request.RouteId.Value && r.TenantId == tenantId);
                    if (route == null)
                        throw new InvalidOperationException($"Route with ID {request.RouteId.Value} not found or does not belong to your tenant.");
                    
                    // PROD-12: Validate Route.BranchId matches Customer.BranchId if Customer has a BranchId
                    if (customer.BranchId.HasValue && route.BranchId != customer.BranchId.Value)
                    {
                        throw new InvalidOperationException(
                            $"Customer belongs to Branch {customer.BranchId.Value}, but Route {request.RouteId.Value} belongs to Branch {route.BranchId}. " +
                            "Customer and Route must belong to the same Branch.");
                    }
                    
                    if (!await _context.RouteCustomers.AnyAsync(rc => rc.RouteId == request.RouteId.Value && rc.CustomerId == customer.Id))
                    {
                        _context.RouteCustomers.Add(new RouteCustomer
                        {
                            RouteId = request.RouteId.Value,
                            CustomerId = customer.Id,
                            AssignedAt = DateTime.UtcNow
                        });
                        await _context.SaveChangesAsync();
                    }
                }
                
                // Use the customer entity directly - SaveChanges already populated it with all values
                // No need to fetch fresh - this avoids transaction scope issues
                _logger.LogInformation("Customer created successfully: {Name} (Id {CustomerId})", customer.Name, customer.Id);

                return ToCustomerDto(customer);
            }
            catch (OperationCanceledException)
            {
                _logger.LogWarning("Customer creation timed out after 30 seconds");
                throw new InvalidOperationException("Customer creation timed out. Please try again.");
            }
            catch (Microsoft.EntityFrameworkCore.DbUpdateException ex)
            {
                var errorMessage = ex.InnerException?.Message ?? ex.Message;
                _logger.LogError(ex, "Database error in CreateCustomerAsync: {Message}", errorMessage);
                throw new InvalidOperationException($"Database error: {errorMessage}", ex);
            }
            catch (InvalidOperationException)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "CreateCustomerAsync error");
                throw;
            }
        }

        public async Task<CustomerDto?> UpdateCustomerAsync(int id, CreateCustomerRequest request, int tenantId, int? actingUserId = null)
        {
            // CRITICAL: Filter by both id and tenantId
            var customer = await _context.Customers
                .Where(c => c.Id == id && c.TenantId == tenantId)
                .FirstOrDefaultAsync();
            if (customer == null) return null;

            // Store old type for validation
            var oldCustomerType = customer.CustomerType;
            var newCustomerType = ParseCustomerType(request.CustomerType);

            // CRITICAL VALIDATION: Prevent changing from Credit to Cash if customer has outstanding balance
            if (oldCustomerType == CustomerType.Credit && newCustomerType == CustomerType.Cash)
            {
                if (customer.PendingBalance > 0.01m)
                {
                    throw new InvalidOperationException(
                        $"Cannot change customer type from Credit to Cash. " +
                        $"Customer has outstanding balance of {customer.PendingBalance:N2}. " +
                        $"Please collect all payments first.");
                }
            }

            // CRITICAL: Check for duplicate customer name (excluding current customer)
            var duplicateName = await _context.Customers
                .AnyAsync(c => c.TenantId == tenantId && 
                               c.Id != id &&
                               c.Name.Trim().ToLower() == request.Name.Trim().ToLower());
            
            if (duplicateName)
            {
                throw new InvalidOperationException($"Customer with name '{request.Name}' already exists. Please use a different name.");
            }

            // Check for duplicate phone number if provided (excluding current customer)
            if (!string.IsNullOrWhiteSpace(request.Phone))
            {
                var duplicatePhone = await _context.Customers
                    .AnyAsync(c => c.TenantId == tenantId && 
                                   c.Id != id &&
                                   !string.IsNullOrWhiteSpace(c.Phone) &&
                                   c.Phone.Trim() == request.Phone.Trim());
                
                if (duplicatePhone)
                {
                    throw new InvalidOperationException($"Customer with phone number '{request.Phone}' already exists. Please use a different phone number.");
                }
            }

            customer.Name = request.Name;
            customer.Phone = request.Phone;
            customer.Email = request.Email;
            customer.Trn = request.Trn;
            customer.Address = request.Address;
            customer.Location = string.IsNullOrWhiteSpace(request.Location) ? null : request.Location.Trim();
            ApplyMainLocation(customer, request, actingUserId);
            customer.CreditLimit = request.CreditLimit;
            customer.PaymentTerms = string.IsNullOrWhiteSpace(request.PaymentTerms) ? null : request.PaymentTerms.Trim();
            customer.CustomerType = newCustomerType;
            customer.BranchId = request.BranchId;
            customer.RouteId = request.RouteId;
            customer.UpdatedAt = DateTime.UtcNow;

            // PROD-12: Validate Route/Branch consistency before updating RouteCustomers
            if (request.RouteId.HasValue && request.RouteId.Value > 0)
            {
                // Validate Route exists and belongs to tenant
                var route = await _context.Routes.FirstOrDefaultAsync(r => r.Id == request.RouteId.Value && r.TenantId == tenantId);
                if (route == null)
                    throw new InvalidOperationException($"Route with ID {request.RouteId.Value} not found or does not belong to your tenant.");
                
                // PROD-12: Validate Route.BranchId matches Customer.BranchId if Customer has a BranchId
                if (customer.BranchId.HasValue && route.BranchId != customer.BranchId.Value)
                {
                    throw new InvalidOperationException(
                        $"Customer belongs to Branch {customer.BranchId.Value}, but Route {request.RouteId.Value} belongs to Branch {route.BranchId}. " +
                        "Customer and Route must belong to the same Branch.");
                }
            }

            // Sync RouteCustomers: ensure customer is linked to the selected route only
            var existingRouteCustomers = await _context.RouteCustomers.Where(rc => rc.CustomerId == customer.Id).ToListAsync();
            _context.RouteCustomers.RemoveRange(existingRouteCustomers);
            if (request.RouteId.HasValue && request.RouteId.Value > 0)
            {
                _context.RouteCustomers.Add(new RouteCustomer
                {
                    RouteId = request.RouteId.Value,
                    CustomerId = customer.Id,
                    AssignedAt = DateTime.UtcNow
                });
            }

            // Log customer type change if it changed
            if (oldCustomerType != newCustomerType)
            {
                _logger.LogInformation("Customer {CustomerName} type changed from {OldType} to {NewType}", customer.Name, oldCustomerType, newCustomerType);
            }

            await _context.SaveChangesAsync();

            return ToCustomerDto(customer);
        }

        /// <summary>
        /// Map entity to DTO including GPS main pin fields.
        /// </summary>
        private static CustomerDto ToCustomerDto(Customer customer) => new()
        {
            Id = customer.Id,
            Name = customer.Name ?? string.Empty,
            Phone = customer.Phone,
            Email = customer.Email,
            Trn = customer.Trn,
            Address = customer.Address,
            Location = customer.Location,
            MainLatitude = customer.MainLatitude,
            MainLongitude = customer.MainLongitude,
            LocationUpdatedAt = customer.LocationUpdatedAt,
            LocationUpdatedBy = customer.LocationUpdatedBy,
            CreditLimit = customer.CreditLimit,
            PaymentTerms = customer.PaymentTerms,
            Balance = customer.Balance,
            CustomerType = customer.CustomerType.ToString(),
            TotalSales = customer.TotalSales,
            TotalPayments = customer.TotalPayments,
            PendingBalance = customer.PendingBalance,
            LastPaymentDate = customer.LastPaymentDate,
            LastActivity = customer.LastActivity,
            BranchId = customer.BranchId,
            RouteId = customer.RouteId
        };

        private static void ApplyMainLocation(Customer customer, CreateCustomerRequest request, int? actingUserId)
        {
            if (request.ClearMainLocation == true)
            {
                customer.MainLatitude = null;
                customer.MainLongitude = null;
                customer.LocationUpdatedAt = DateTime.UtcNow;
                customer.LocationUpdatedBy = actingUserId;
                return;
            }

            if (request.MainLatitude.HasValue != request.MainLongitude.HasValue)
                throw new InvalidOperationException("The shop location needs both a latitude and a longitude, or neither.");

            if (request.MainLatitude.HasValue && request.MainLongitude.HasValue)
            {
                var lat = request.MainLatitude.Value;
                var lng = request.MainLongitude.Value;
                if (Math.Abs(lat) > 90 || Math.Abs(lng) > 180 || (lat == 0 && lng == 0))
                    throw new InvalidOperationException("The shop location is not a valid map point. Choose it on the map or use your device location again.");
                customer.MainLatitude = request.MainLatitude;
                customer.MainLongitude = request.MainLongitude;
                customer.LocationUpdatedAt = DateTime.UtcNow;
                customer.LocationUpdatedBy = actingUserId;
            }
        }

        /// <summary>
        /// Helper method to parse customer type from string
        /// </summary>
        private static CustomerType ParseCustomerType(string? customerType)
        {
            if (string.IsNullOrWhiteSpace(customerType))
                return CustomerType.Credit; // Default to Credit
            
            if (Enum.TryParse<CustomerType>(customerType, true, out var result))
                return result;
            
            // Handle case-insensitive matching
            return customerType.Trim().ToLower() switch
            {
                "cash" => CustomerType.Cash,
                "credit" => CustomerType.Credit,
                _ => CustomerType.Credit // Default to Credit for unknown values
            };
        }

        public async Task<(bool Success, string Message)> DeleteCustomerAsync(int id, int tenantId)
        {
            // CRITICAL: Filter by both id and tenantId
            var customer = await _context.Customers
                .Where(c => c.Id == id && c.TenantId == tenantId)
                .FirstOrDefaultAsync();
            if (customer == null) return (false, "Customer not found");

            // Include soft-deleted sales. A deleted invoice still references the customer, so a
            // plain delete would hit FK_Sales_Customers_CustomerId and return 500.
            var hasSales = await _context.Sales.IgnoreQueryFilters()
                .AnyAsync(s => s.CustomerId == id && s.TenantId == tenantId);
            var hasPayments = await _context.Payments.IgnoreQueryFilters()
                .AnyAsync(p => p.CustomerId == id && p.TenantId == tenantId);
            
            if (hasSales || hasPayments)
            {
                var salesCount = await _context.Sales.IgnoreQueryFilters()
                    .CountAsync(s => s.CustomerId == id && s.TenantId == tenantId);
                var paymentsCount = await _context.Payments.IgnoreQueryFilters()
                    .CountAsync(p => p.CustomerId == id && p.TenantId == tenantId);
                return (false, $"Cannot delete customer. Customer has {salesCount} sale(s) and {paymentsCount} payment(s). Preserve financial history and use audited void or reversal flows to correct transactions.");
            }

            // Safe to delete - no related transactions
            _context.Customers.Remove(customer);
            await _context.SaveChangesAsync();
            return (true, "Customer deleted successfully");
        }

        /// <summary>Compatibility entry point: a force flag never erases financial history.</summary>
        public async Task<(bool Success, string Message, DeleteCustomerSummary? Summary)> ForceDeleteCustomerWithAllDataAsync(int customerId, int userId, int tenantId)
        {
            return await _context.Database.CreateExecutionStrategy().ExecuteAsync<(bool Success, string Message, DeleteCustomerSummary? Summary)>(async () =>
            {
                await using var transaction = await _context.Database.BeginTransactionAsync();
                var customer = await _context.Customers
                    .FirstOrDefaultAsync(c => c.Id == customerId && c.TenantId == tenantId);
                if (customer == null) return (false, "Customer not found", null);
                var hasFinancialHistory = await _context.Sales.IgnoreQueryFilters()
                    .AnyAsync(s => s.CustomerId == customerId && s.TenantId == tenantId)
                    || await _context.Payments.IgnoreQueryFilters()
                    .AnyAsync(p => p.CustomerId == customerId && p.TenantId == tenantId)
                    || await _context.SaleReturns.IgnoreQueryFilters()
                    .AnyAsync(r => r.CustomerId == customerId && r.TenantId == tenantId);
                if (hasFinancialHistory)
                    return (false, "This customer has financial history and cannot be permanently deleted. Deactivate the customer and use audited transaction reversals.", null);

                // Delete only an unused master record. Foreign keys reject a concurrent posting;
                // no follow-up transaction deletion or stock restoration is attempted.
                var summary = new DeleteCustomerSummary { CustomerName = customer.Name };
                _context.Customers.Remove(customer);
                _context.AuditLogs.Add(new AuditLog
                {
                    OwnerId = tenantId, TenantId = tenantId, UserId = userId,
                    Action = "Unused Customer Deleted",
                    Details = System.Text.Json.JsonSerializer.Serialize(new { CustomerId = customerId, customer.Name }),
                    CreatedAt = DateTime.UtcNow
                });
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return (true, "Unused customer deleted successfully", summary);
            });
        }

        public async Task<List<CustomerLedgerEntry>> GetCustomerLedgerAsync(int customerId, int tenantId, int? branchId = null, int? routeId = null, int? staffId = null, DateTime? fromDate = null, DateTime? toDate = null)
        {
            try
            {
                // CRITICAL: Ensure customerId is valid and filter out any null CustomerId records
                if (customerId <= 0)
                    throw new ArgumentException("Invalid customer ID");

                // Sales: apply optional branch/route/staff/date filters
                // CRITICAL: For PostgreSQL, normalize dates with ToUtcKind (matches ReportsController)
                var from = fromDate.HasValue ? fromDate.Value.ToUtcKind() : (DateTime?)null;
                var toEnd = toDate.HasValue ? toDate.Value.ToUtcKind() : (DateTime?)null;
                // Note: Controller passes toDate as exclusive end (AddDays(1) applied), so use toEnd directly
                var salesQuery = _context.Sales
                    .Where(s => s.CustomerId.HasValue && s.CustomerId.Value == customerId && s.TenantId == tenantId && !s.IsDeleted);
            
                // Apply date filters (columns always exist)
                if (from.HasValue) salesQuery = salesQuery.Where(s => s.InvoiceDate >= from.Value);
                if (toEnd.HasValue) salesQuery = salesQuery.Where(s => s.InvoiceDate < toEnd.Value);
                
                // CRITICAL: For PostgreSQL, check if BranchId column exists before applying filters
                // Skip branch/route/staff filters if column doesn't exist to prevent 500 errors
                // Use cached result to avoid repeated database queries
                bool hasBranchIdColumn = await CheckBranchIdColumnExistsAsync();
                
                if (hasBranchIdColumn)
                {
                    _logger.LogDebug("BranchId column exists (cached), applying branch/route/staff filters");
                }
                else
                {
                    _logger.LogWarning("BranchId column does not exist in Sales table (cached), skipping branch/route/staff filters");
                }
                
                // Apply filters only if column exists. Include sales with null BranchId/RouteId so legacy data still shows.
                if (hasBranchIdColumn)
                {
                    if (branchId.HasValue) salesQuery = salesQuery.Where(s => s.BranchId == null || s.BranchId == branchId.Value);
                    if (routeId.HasValue) salesQuery = salesQuery.Where(s => s.RouteId == null || s.RouteId == routeId.Value);
                    if (staffId.HasValue) salesQuery = salesQuery.Where(s => s.CreatedBy == staffId.Value);
                }
                
                // CRITICAL: Project to only columns we need. Avoids "column s.BranchId does not exist" when
                // production DB has not run AddBranchAndRoute migration (EF would otherwise SELECT all columns).
                var salesData = await salesQuery
                    .Select(s => new { s.Id, s.InvoiceNo, s.InvoiceDate, s.GrandTotal })
                    .OrderBy(s => s.InvoiceDate)
                    .ThenBy(s => s.Id)
                    .ToListAsync();

                _logger.LogDebug("GetCustomerLedger customerId={CustomerId} tenantId={TenantId} salesCount={SalesCount} branchId={BranchId} routeId={RouteId}", customerId, tenantId, salesData.Count, branchId, routeId);

            var filteredSaleIds = new HashSet<int>(salesData.Select(s => s.Id));

            var paymentsQuery = _context.Payments
                .Where(p => p.CustomerId.HasValue && p.CustomerId.Value == customerId && p.TenantId == tenantId && p.SaleReturnId == null && (p.Status == PaymentStatus.CLEARED || p.Status == PaymentStatus.Completed));
            var payments = await paymentsQuery
                .OrderBy(p => p.PaymentDate)
                .ThenBy(p => p.Id)
                .ToListAsync();
            payments = payments.Where(p => !p.SaleId.HasValue || filteredSaleIds.Contains(p.SaleId.Value)).ToList();
            if (from.HasValue) payments = payments.Where(p => p.PaymentDate >= from.Value).ToList();
            if (toEnd.HasValue) payments = payments.Where(p => p.PaymentDate < toEnd.Value).ToList();

            // Sales returns: filter by date if provided (returns don't have branch/route)
            // CRITICAL FIX: SQLite may not have BranchId/RouteId columns in SaleReturns table
            // Use projection to only select columns we actually use, avoiding BranchId/RouteId
            var salesReturnsQuery = _context.SaleReturns
                .Where(sr => sr.CustomerId.HasValue && sr.CustomerId.Value == customerId && sr.TenantId == tenantId && sr.Status == ReturnStatus.Approved);
            if (from.HasValue) salesReturnsQuery = salesReturnsQuery.Where(sr => sr.ReturnDate >= from.Value);
            if (toEnd.HasValue) salesReturnsQuery = salesReturnsQuery.Where(sr => sr.ReturnDate < toEnd.Value);
            
            // CRITICAL FIX: SQLite may not have BranchId, RouteId, or ReturnType columns
            // Use try-catch to handle missing columns gracefully
            List<SaleReturn> salesReturns;
            try
            {
                // Try to query with all columns first (for PostgreSQL)
                salesReturns = await salesReturnsQuery
                    .OrderBy(sr => sr.ReturnDate)
                    .ToListAsync();
            }
            catch (Exception dbEx) when (IsMissingColumnException(dbEx))
            {
                // Schema mismatch (SQLite missing columns or PostgreSQL migrations not applied) - use safe projection
                _logger.LogWarning(dbEx, "Schema fallback — projection excludes possibly missing columns");
                var salesReturnsData = await salesReturnsQuery
                    .Select(sr => new
                    {
                        sr.Id,
                        sr.CustomerId,
                        sr.TenantId,
                        sr.ReturnDate,
                        sr.ReturnNo,
                        sr.GrandTotal,
                        sr.Subtotal,
                        sr.VatTotal,
                        sr.Discount,
                        sr.SaleId,
                        sr.Status,
                        sr.Reason,
                        sr.IsBadItem,
                        sr.RestoreStock,
                        sr.CreatedAt,
                        sr.CreatedBy,
                        sr.OwnerId
                        // Intentionally exclude BranchId, RouteId, and ReturnType - they may not exist in SQLite
                    })
                    .OrderBy(sr => sr.ReturnDate)
                    .ToListAsync();
                
                // Map back to SaleReturn objects (without BranchId/RouteId/ReturnType)
                salesReturns = salesReturnsData.Select(sr => new SaleReturn
                {
                    Id = sr.Id,
                    CustomerId = sr.CustomerId,
                    TenantId = sr.TenantId,
                    ReturnDate = sr.ReturnDate,
                    ReturnNo = sr.ReturnNo,
                    GrandTotal = sr.GrandTotal,
                    Subtotal = sr.Subtotal,
                    VatTotal = sr.VatTotal,
                    Discount = sr.Discount,
                    SaleId = sr.SaleId,
                    Status = sr.Status,
                    ReturnType = null, // May not exist in SQLite
                    Reason = sr.Reason,
                    IsBadItem = sr.IsBadItem,
                    RestoreStock = sr.RestoreStock,
                    CreatedAt = sr.CreatedAt,
                    CreatedBy = sr.CreatedBy,
                    OwnerId = sr.OwnerId
                    // BranchId and RouteId remain null (default) - they're not used in ledger anyway
                }).ToList();
            }

            // Create lookup for invoice numbers by SaleId
            var invoiceLookup = salesData.ToDictionary(s => s.Id, s => s.InvoiceNo);

            // Get payment totals for each sale to calculate status (exclude refunds)
            // Cleared amounts only — matches invoice paid state elsewhere (pending cheques do not count)
            var salePayments = await _context.Payments
                .Where(p => p.CustomerId.HasValue && p.CustomerId.Value == customerId && p.TenantId == tenantId && p.SaleId.HasValue && p.SaleReturnId == null && (p.Status == PaymentStatus.CLEARED || p.Status == PaymentStatus.Completed))
                .GroupBy(p => p.SaleId!.Value)
                .Select(g => new { SaleId = g.Key, TotalPaid = g.Sum(p => p.Amount) })
                .ToDictionaryAsync(x => x.SaleId, x => x.TotalPaid);

            // Build unified transaction list - ONE entry per transaction (with ReturnId for delete action)
            var allTransactions = new List<(DateTime Date, string Type, string InvoiceNo, string? PaymentMode, decimal Debit, decimal Credit, string Status, int? SaleId, int? PaymentId, string? Remarks, int? ReturnId, bool IsLegacy, int? LegacyInvoiceId, int? LegacyPaymentId)>();

            var approvedReturnBySale = salesReturns
                .GroupBy(r => r.SaleId)
                .ToDictionary(g => g.Key, g => g.Sum(r => r.GrandTotal));

            // Add sales (Invoices) - DEBIT entries
            foreach (var sale in salesData)
            {
                var paidAmount = salePayments.GetValueOrDefault(sale.Id, 0);
                var balance = Math.Max(0m, sale.GrandTotal - paidAmount - approvedReturnBySale.GetValueOrDefault(sale.Id, 0m));
                var status = balance <= SalePaymentHelpers.SettlementToleranceAed ? "Paid" 
                    : paidAmount > 0 ? "Partial" 
                    : "Unpaid";
                
                allTransactions.Add((
                    sale.InvoiceDate,
                    "Invoice",
                    sale.InvoiceNo,
                    (string?)null,
                    sale.GrandTotal,
                    0m,
                    status,
                    sale.Id,
                    (int?)null,
                    (string?)null,
                    (int?)null,
                    false,
                    (int?)null,
                    (int?)null
                ));
            }

            // Add payments - CREDIT entries (show linked invoice number if available)
            foreach (var payment in payments)
            {
                var invoiceNo = payment.SaleId.HasValue && invoiceLookup.ContainsKey(payment.SaleId.Value)
                    ? invoiceLookup[payment.SaleId.Value]
                    : (payment.Reference ?? "");
                
                allTransactions.Add((
                    payment.PaymentDate,
                    "Payment",
                    invoiceNo,
                    payment.Mode.ToString(),
                    0m,
                    payment.Amount,
                    "",
                    payment.SaleId,
                    payment.Id,
                    payment.Reference,
                    (int?)null,
                    false,
                    (int?)null,
                    (int?)null
                ));
            }

            // Add sales returns - CREDIT entries; Status = Refunded | Credit Issued | Pending Refund (never Unpaid)
            foreach (var saleReturn in salesReturns)
            {
                var refundStatus = string.IsNullOrWhiteSpace(saleReturn.RefundStatus)
                    ? "Credit Issued"
                    : saleReturn.RefundStatus switch
                    {
                        "Refunded" => "Refunded",
                        "CreditIssued" => "Credit Issued",
                        "PendingRefund" => "Pending Refund",
                        _ => "Credit Issued"
                    };
                allTransactions.Add((
                    saleReturn.ReturnDate,
                    "Sale Return",
                    saleReturn.ReturnNo,
                    (string?)null,
                    0m,
                    saleReturn.GrandTotal,
                    refundStatus,
                    (int?)null,
                    (int?)null,
                    (string?)null,
                    saleReturn.Id,
                    false,
                    (int?)null,
                    (int?)null
                ));
            }

            // Refund payments (money out) - show as "Refund" rows, ordered after linked Sale Return
            var refundPaymentsQuery = _context.Payments
                .Where(p => p.CustomerId == customerId && p.TenantId == tenantId && p.SaleReturnId != null);
            if (from.HasValue) refundPaymentsQuery = refundPaymentsQuery.Where(p => p.PaymentDate >= from.Value);
            if (toEnd.HasValue) refundPaymentsQuery = refundPaymentsQuery.Where(p => p.PaymentDate < toEnd.Value);
            var refundPayments = await refundPaymentsQuery.OrderBy(p => p.PaymentDate).ThenBy(p => p.Id).ToListAsync();
            foreach (var payment in refundPayments)
            {
                allTransactions.Add((
                    payment.PaymentDate,
                    "Refund",
                    "Refund",
                    payment.Mode.ToString(),
                    payment.Amount,
                    0m,
                    "Paid",
                    (int?)null,
                    payment.Id,
                    (string?)null,
                    payment.SaleReturnId,
                    false,
                    (int?)null,
                    (int?)null
                ));
            }



            // Determine approved opening balance (from Customer or LegacyOpeningReceivables)
            var customer = await _context.Customers.AsNoTracking()
                .FirstOrDefaultAsync(c => c.Id == customerId && c.TenantId == tenantId);

            decimal baseOpeningBalance = 0m;
            var legacyOpening = await _context.LegacyOpeningReceivables.AsNoTracking()
                .FirstOrDefaultAsync(o => o.DestinationCustomerId == customerId && o.TenantId == tenantId);
            if (legacyOpening != null && legacyOpening.OpeningBalance > 0)
            {
                baseOpeningBalance = legacyOpening.OpeningBalance;
            }

            // Query legacy Starplus invoices and payments for customer continuity (Tenant 20)
            var legacyInvoices = await _context.LegacyInvoices.AsNoTracking()
                .Where(i => i.TenantId == tenantId && !i.IsDeleted &&
                           i.DestinationCustomerId == customerId)
                .OrderBy(i => i.InvoiceDate)
                .ThenBy(i => i.Id)
                .ToListAsync();

            var legacyPayments = await _context.LegacyPayments.AsNoTracking()
                .Where(p => p.TenantId == tenantId &&
                           p.DestinationCustomerId == customerId)
                .OrderBy(p => p.PaymentDate)
                .ThenBy(p => p.Id)
                .ToListAsync();

            var cutoverUtc = new DateTime(2026, 10, 31, 23, 59, 59, DateTimeKind.Utc);
            bool hasLegacyData = legacyInvoices.Count > 0 || legacyPayments.Count > 0;
            bool includesLegacyPeriod = hasLegacyData && (!from.HasValue || from.Value <= cutoverUtc);

            decimal startBalance = 0m;

            if (includesLegacyPeriod)
            {
                // Range includes or begins during historical period:
                // Historical invoices and cleared payments form the natural ledger transactions.
                // Do NOT double count cutover opening balance on top of historical invoices!
                if (from.HasValue)
                {
                    var priorLegacyDebits = legacyInvoices
                        .Where(i => i.InvoiceDate < from.Value)
                        .Sum(i => i.GrandTotal);

                    var priorLegacyCredits = legacyPayments
                        .Where(p => p.Status.Equals("Cleared", StringComparison.OrdinalIgnoreCase) && p.PaymentDate < from.Value)
                        .Sum(p => p.Amount);

                    var priorSales = await _context.Sales
                        .Where(s => s.CustomerId.HasValue && s.CustomerId.Value == customerId && s.TenantId == tenantId && !s.IsDeleted && s.InvoiceDate < from.Value)
                        .SumAsync(s => (decimal?)s.GrandTotal) ?? 0m;

                    var priorPayments = await _context.Payments
                        .Where(p => p.CustomerId.HasValue && p.CustomerId.Value == customerId && p.TenantId == tenantId && p.SaleReturnId == null && (p.Status == PaymentStatus.CLEARED || p.Status == PaymentStatus.Completed) && p.PaymentDate < from.Value)
                        .SumAsync(p => (decimal?)p.Amount) ?? 0m;

                    var priorReturns = await _context.SaleReturns
                        .Where(sr => sr.CustomerId.HasValue && sr.CustomerId.Value == customerId && sr.TenantId == tenantId && sr.Status == ReturnStatus.Approved && sr.ReturnDate < from.Value)
                        .SumAsync(sr => (decimal?)sr.GrandTotal) ?? 0m;

                    startBalance = (priorLegacyDebits - priorLegacyCredits) + (priorSales - priorPayments - priorReturns);
                }
                else
                {
                    startBalance = 0m;
                }

                // Add legacy invoices within [from, toEnd]
                foreach (var leg in legacyInvoices)
                {
                    if (from.HasValue && leg.InvoiceDate < from.Value) continue;
                    if (toEnd.HasValue && leg.InvoiceDate >= toEnd.Value) continue;
                    var status = leg.OutstandingCalculated <= SalePaymentHelpers.SettlementToleranceAed ? "Paid"
                        : leg.PaidAmount > 0 ? "Partial" : "Unpaid";
                    allTransactions.Add((
                        leg.InvoiceDate,
                        "Invoice",
                        leg.LegacyInvoiceNumber,
                        (string?)null,
                        leg.GrandTotal,
                        0m,
                        status,
                        (int?)null,
                        (int?)null,
                        leg.Notes,
                        (int?)null,
                        true,
                        leg.Id,
                        (int?)null
                    ));
                }

                // Add legacy payments within [from, toEnd]
                foreach (var legP in legacyPayments)
                {
                    if (!legP.Status.Equals("Cleared", StringComparison.OrdinalIgnoreCase)) continue;
                    if (from.HasValue && legP.PaymentDate < from.Value) continue;
                    if (toEnd.HasValue && legP.PaymentDate >= toEnd.Value) continue;
                    allTransactions.Add((
                        legP.PaymentDate,
                        "Payment",
                        legP.Reference ?? $"LP-{legP.SourcePaymentId}",
                        legP.Mode,
                        0m,
                        legP.Amount,
                        legP.Status,
                        (int?)null,
                        (int?)null,
                        legP.Reference,
                        (int?)null,
                        true,
                        (int?)null,
                        legP.Id
                    ));
                }
            }
            else
            {
                // Purely post-cutover period or customer without legacy data:
                // Start with baseOpeningBalance and accumulate operating sales/payments.
                startBalance = baseOpeningBalance;
                if (from.HasValue)
                {
                    var priorSales = await _context.Sales
                        .Where(s => s.CustomerId.HasValue && s.CustomerId.Value == customerId && s.TenantId == tenantId && !s.IsDeleted && s.InvoiceDate < from.Value)
                        .SumAsync(s => (decimal?)s.GrandTotal) ?? 0m;

                    var priorPayments = await _context.Payments
                        .Where(p => p.CustomerId.HasValue && p.CustomerId.Value == customerId && p.TenantId == tenantId && p.SaleReturnId == null && (p.Status == PaymentStatus.CLEARED || p.Status == PaymentStatus.Completed) && p.PaymentDate < from.Value)
                        .SumAsync(p => (decimal?)p.Amount) ?? 0m;

                    var priorReturns = await _context.SaleReturns
                        .Where(sr => sr.CustomerId.HasValue && sr.CustomerId.Value == customerId && sr.TenantId == tenantId && sr.Status == ReturnStatus.Approved && sr.ReturnDate < from.Value)
                        .SumAsync(sr => (decimal?)sr.GrandTotal) ?? 0m;

                    startBalance = baseOpeningBalance + priorSales - priorPayments - priorReturns;
                }
            }

            var ledgerEntries = new List<CustomerLedgerEntry>();
            if (startBalance != 0 || (!includesLegacyPeriod && baseOpeningBalance != 0 && !from.HasValue))
            {
                ledgerEntries.Add(new CustomerLedgerEntry
                {
                    Date = from ?? (customer?.CreatedAt ?? DateTime.UtcNow),
                    Type = "Opening Balance",
                    Reference = "OPENING",
                    PaymentMode = null,
                    Remarks = from.HasValue
                        ? $"Opening Balance as of {from.Value:yyyy-MM-dd}"
                        : "Approved Cutover Opening Balance",
                    Debit = startBalance > 0 ? startBalance : 0m,
                    Credit = startBalance < 0 ? Math.Abs(startBalance) : 0m,
                    Balance = startBalance,
                    SaleId = null,
                    PaymentId = null,
                    ReturnId = null,
                    Status = "Cleared",
                    PaidAmount = 0,
                    IsLegacy = false
                });
            }

            // Order all transactions strictly chronologically (Invoices first, then Payments on same timestamp)
            var sortedTransactions = allTransactions
                .OrderBy(t => t.Date)
                .ThenBy(t => t.Type == "Invoice" ? 0 : 1)
                .ThenBy(t => t.IsLegacy ? 0 : 1)
                .ToList();

            var seenTransactions = new HashSet<(int? SaleId, int? PaymentId, int? ReturnId, bool IsLegacy, int? LegacyInvoiceId, int? LegacyPaymentId, DateTime Date, decimal Amount)>();
            decimal runningBalance = startBalance;

            foreach (var transaction in sortedTransactions)
            {
                var transactionKey = (transaction.SaleId, transaction.PaymentId, transaction.ReturnId, transaction.IsLegacy, transaction.LegacyInvoiceId, transaction.LegacyPaymentId, transaction.Date, transaction.Debit + transaction.Credit);
                if (seenTransactions.Contains(transactionKey))
                {
                    _logger.LogWarning("Duplicate ledger transaction skipped: SaleId={SaleId} PaymentId={PaymentId} ReturnId={ReturnId} LegacyInvId={LegacyInvoiceId}", transaction.SaleId, transaction.PaymentId, transaction.ReturnId, transaction.LegacyInvoiceId);
                    continue;
                }
                seenTransactions.Add(transactionKey);
                runningBalance += transaction.Debit - transaction.Credit;
                ledgerEntries.Add(new CustomerLedgerEntry
                {
                    Date = transaction.Date,
                    Type = transaction.Type,
                    Reference = transaction.InvoiceNo,
                    PaymentMode = transaction.PaymentMode,
                    Remarks = transaction.Remarks,
                    Debit = transaction.Debit,
                    Credit = transaction.Credit,
                    Balance = runningBalance,
                    SaleId = transaction.SaleId,
                    PaymentId = transaction.PaymentId,
                    ReturnId = transaction.ReturnId,
                    Status = transaction.Status,
                    PaidAmount = 0,
                    IsLegacy = transaction.IsLegacy,
                    LegacyInvoiceId = transaction.LegacyInvoiceId,
                    LegacyPaymentId = transaction.LegacyPaymentId
                });
            }

                _logger.LogInformation("Ledger entries generated: {Count} unique transactions for customer {CustomerId}", ledgerEntries.Count, customerId);
                return ledgerEntries;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error in GetCustomerLedgerAsync for customer {CustomerId} tenant {TenantId}", customerId, tenantId);
                throw; // Re-throw to be caught by controller
            }
        }

        /// <summary>
        /// Same ledger totals as <see cref="GetCustomerLedgerAsync"/>, returned as five numbers instead of
        /// hundreds of Starplus/current rows. The Reports tab uses this so a large customer does not have to
        /// download and hold the full ledger just to render three summary cards.
        /// </summary>
        public async Task<CustomerLedgerSummary> GetCustomerLedgerSummaryAsync(int customerId, int tenantId, DateTime? fromDate = null, DateTime? toDate = null)
        {
            var entries = await GetCustomerLedgerAsync(customerId, tenantId, null, null, null, fromDate, toDate);
            var totalSales = entries
                .Where(e => string.Equals(e.Type, "Invoice", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(e.Type, "Sale", StringComparison.OrdinalIgnoreCase))
                .Sum(e => e.Debit);
            var totalPayments = entries
                .Where(e => string.Equals(e.Type, "Payment", StringComparison.OrdinalIgnoreCase))
                .Sum(e => e.Credit);
            var outstanding = totalSales - totalPayments;

            return new CustomerLedgerSummary
            {
                TotalSales = Math.Round(totalSales, 2, MidpointRounding.AwayFromZero),
                TotalPayments = Math.Round(totalPayments, 2, MidpointRounding.AwayFromZero),
                Outstanding = Math.Round(outstanding, 2, MidpointRounding.AwayFromZero),
                ClosingBalance = entries.Count == 0 ? 0m : entries[^1].Balance,
                EntryCount = entries.Count
            };
        }

        /// <summary>
        /// Get cash customer ledger - All sales and payments with null CustomerId
        /// Same format as regular customer ledger but for cash customers
        /// </summary>
        public async Task<List<CustomerLedgerEntry>> GetCashCustomerLedgerAsync(int tenantId)
        {
            try
            {
                // Get ALL cash customer sales (CustomerId is null) - Filter by tenantId
                var sales = await _context.Sales
                .Where(s => s.CustomerId == null && s.TenantId == tenantId && !s.IsDeleted)
                .OrderBy(s => s.InvoiceDate)
                .ThenBy(s => s.Id)
                .ToListAsync();

            var payments = await _context.Payments
                .Where(p => p.CustomerId == null && p.TenantId == tenantId && p.SaleReturnId == null)
                .OrderBy(p => p.PaymentDate)
                .ThenBy(p => p.Id)
                .ToListAsync();

            // Get sales returns for cash customers (CustomerId is null) - Filter by tenantId
            var salesReturns = await _context.SaleReturns
                .Where(sr => sr.CustomerId == null && sr.TenantId == tenantId)
                .OrderBy(sr => sr.ReturnDate)
                .ToListAsync();

            // Create lookup for invoice numbers by SaleId
            var invoiceLookup = sales.ToDictionary(s => s.Id, s => s.InvoiceNo);

            var salePayments = await _context.Payments
                .Where(p => p.CustomerId == null && p.TenantId == tenantId && p.SaleId.HasValue && p.SaleReturnId == null && p.Status == PaymentStatus.CLEARED)
                .GroupBy(p => p.SaleId!.Value)
                .Select(g => new { SaleId = g.Key, TotalPaid = g.Sum(p => p.Amount) })
                .ToDictionaryAsync(x => x.SaleId, x => x.TotalPaid);

            var refundPaymentsCash = await _context.Payments
                .Where(p => p.CustomerId == null && p.TenantId == tenantId && p.SaleReturnId != null)
                .OrderBy(p => p.PaymentDate)
                .ThenBy(p => p.Id)
                .ToListAsync();
            var refundsByReturnIdCash = refundPaymentsCash.GroupBy(p => p.SaleReturnId!.Value).ToDictionary(g => g.Key, g => g.ToList());

            // Build transaction list: Invoice → Its Payments → Next Invoice → Its Payments (with ReturnId for returns)
            var groupedTransactions = new List<(DateTime Date, string Type, string InvoiceNo, string? PaymentMode, decimal Debit, decimal Credit, string Status, int? SaleId, int? PaymentId, string? Remarks, int? ReturnId)>();

            var approvedReturnBySale = salesReturns
                .Where(r => r.Status == ReturnStatus.Approved)
                .GroupBy(r => r.SaleId)
                .ToDictionary(g => g.Key, g => g.Sum(r => r.GrandTotal));

            foreach (var sale in sales)
            {
                var paidAmount = salePayments.GetValueOrDefault(sale.Id, 0m);
                var balance = Math.Max(0m, sale.GrandTotal - paidAmount - approvedReturnBySale.GetValueOrDefault(sale.Id, 0m));
                string status = balance <= SalePaymentHelpers.SettlementToleranceAed ? "Paid" : paidAmount > 0 ? "Partial" : "Unpaid";
                var firstPayment = payments.FirstOrDefault(p => p.SaleId == sale.Id);
                var paymentMode = (string?)(firstPayment?.Mode.ToString().ToUpper() ?? "NOT PAID");

                groupedTransactions.Add((
                    sale.InvoiceDate,
                    "Sale",
                    sale.InvoiceNo,
                    paymentMode,
                    sale.GrandTotal,
                    0m,
                    status,
                    sale.Id,
                    (int?)null,
                    sale.Notes,
                    (int?)null
                ));

                foreach (var payment in payments.Where(p => p.SaleId == sale.Id).OrderBy(p => p.PaymentDate).ThenBy(p => p.Id))
                {
                    groupedTransactions.Add((
                        payment.PaymentDate,
                        "Payment",
                        sale.InvoiceNo,
                        (string?)payment.Mode.ToString().ToUpper(),
                        0m,
                        payment.Amount,
                        "Paid",
                        sale.Id,
                        (int?)payment.Id,
                        (string?)payment.Reference,
                        (int?)null
                    ));
                }
            }

            var standalonePayments = payments
                .Where(p => !p.SaleId.HasValue)
                .OrderBy(p => p.PaymentDate)
                .ThenBy(p => p.Id)
                .Select(p => (
                    p.PaymentDate,
                    "Payment",
                    p.Reference ?? "-",
                    (string?)p.Mode.ToString().ToUpper(),
                    0m,
                    p.Amount,
                    "Paid",
                    (int?)null,
                    (int?)p.Id,
                    (string?)p.Reference,
                    (int?)null
                ));
            groupedTransactions.AddRange(standalonePayments);

            foreach (var returnItem in salesReturns)
            {
                var refundStatus = string.IsNullOrWhiteSpace(returnItem.RefundStatus)
                    ? "Credit Issued"
                    : returnItem.RefundStatus switch
                    {
                        "Refunded" => "Refunded",
                        "CreditIssued" => "Credit Issued",
                        "PendingRefund" => "Pending Refund",
                        _ => "Credit Issued"
                    };
                groupedTransactions.Add((
                    returnItem.ReturnDate,
                    "Sale Return",
                    returnItem.ReturnNo ?? "-",
                    (string?)"RETURN",
                    0m,
                    returnItem.GrandTotal,
                    refundStatus,
                    (int?)null,
                    (int?)null,
                    (string?)returnItem.Reason,
                    returnItem.Id
                ));
                if (refundsByReturnIdCash.TryGetValue(returnItem.Id, out var refPayments))
                {
                    foreach (var refP in refPayments)
                    {
                        groupedTransactions.Add((
                            refP.PaymentDate,
                            "Refund",
                            "Refund",
                            (string?)refP.Mode.ToString(),
                            refP.Amount,
                            0m,
                            "",
                            (int?)null,
                            (int?)refP.Id,
                            (string?)null,
                            refP.SaleReturnId
                        ));
                    }
                }
            }

            var ledgerEntries = new List<CustomerLedgerEntry>();
            decimal runningBalance = 0;

            foreach (var transaction in groupedTransactions.OrderBy(t => t.Date).ThenBy(t => t.Type == "Payment" ? 1 : 0))
            {
                runningBalance += transaction.Debit - transaction.Credit;
                ledgerEntries.Add(new CustomerLedgerEntry
                {
                    Date = transaction.Date,
                    Type = transaction.Type,
                    Reference = transaction.InvoiceNo,
                    PaymentMode = transaction.PaymentMode,
                    Remarks = transaction.Remarks,
                    Debit = transaction.Debit,
                    Credit = transaction.Credit,
                    Balance = runningBalance,
                    SaleId = transaction.SaleId,
                    PaymentId = transaction.PaymentId,
                    ReturnId = transaction.ReturnId,
                    Status = transaction.Status,
                    PaidAmount = 0
                });
            }

                _logger.LogInformation("Cash customer ledger entries generated: {Count} transactions", ledgerEntries.Count);
                return ledgerEntries;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error in GetCashCustomerLedgerAsync for tenant {TenantId}", tenantId);
                throw; // Re-throw to be caught by controller
            }
        }

        public async Task<byte[]> GenerateCustomerStatementAsync(int customerId, DateTime fromDate, DateTime toDate, int tenantId, QuestPDF.Infrastructure.IComponent? letterhead = null)
        {
            try
            {
                // Initialize QuestPDF license and prevent font glyph errors on Linux (Render)
                QuestPDF.Settings.License = QuestPDF.Infrastructure.LicenseType.Community;
                QuestPDF.Settings.CheckIfAllTextGlyphsAreAvailable = false;

                // CRITICAL: toDate is often midnight - include full end day
                var toEnd = toDate.Date.AddDays(1).AddTicks(-1);
                
            // CRITICAL: Filter by both customerId and tenantId
            var customer = await _context.Customers
                .Where(c => c.Id == customerId && c.TenantId == tenantId)
                .FirstOrDefaultAsync();
            if (customer == null)
                throw new InvalidOperationException("Customer not found");

            // Get company settings - try TenantId first, fallback to OwnerId for legacy data
            var settings = await _context.Settings
                .Where(s => s.TenantId == tenantId)
                .ToDictionaryAsync(s => s.Key, s => s.Value);
            if (settings.Count == 0)
            {
                settings = await _context.Settings
                    .Where(s => s.OwnerId == tenantId)
                    .ToDictionaryAsync(s => s.Key, s => s.Value);
            }
            var companyName = settings.GetValueOrDefault("COMPANY_NAME_EN") ?? "HexaBill";
                // Never substitute another business's address; omit the line when the tenant has none.
                var companyAddress = settings.GetValueOrDefault("COMPANY_ADDRESS") ?? "";
            // Same rule as invoices: sample TRNs are labelled SAMPLE, malformed values are not printed.
            var companyTrn = HexaBill.Api.Core.Tenancy.SampleVatTrn.DocumentTrnDisplay(settings.GetValueOrDefault("COMPANY_TRN")) ?? "";
            var currency = settings.GetValueOrDefault("CURRENCY") ?? "AED";
                
                // Validate required data
                if (string.IsNullOrEmpty(companyName))
                    companyName = "HexaBill";

            // CRITICAL: Ensure customerId is valid
            if (customerId <= 0)
                throw new InvalidOperationException("Invalid customer ID");

            // CRITICAL: Calculate opening balance and sales list. On PostgreSQL use raw SQL so we never reference BranchId (column may not exist).
            decimal openingSales;
            List<StatementSaleRow> sales;
            if (_context.Database.IsNpgsql())
            {
                openingSales = await GetStatementOpeningSalesRawAsync(customerId, tenantId, fromDate);
                sales = await GetStatementSalesRawAsync(customerId, tenantId, fromDate, toEnd);
            }
            else
            {
                openingSales = await _context.Sales
                    .Where(s => s.CustomerId.HasValue && s.CustomerId.Value == customerId && s.TenantId == tenantId && !s.IsDeleted && s.InvoiceDate < fromDate)
                    .Select(s => new { s.GrandTotal })
                    .SumAsync(s => (decimal?)s.GrandTotal) ?? 0;
                var salesData = await _context.Sales
                    .Where(s => s.CustomerId.HasValue && s.CustomerId.Value == customerId && s.TenantId == tenantId &&
                               !s.IsDeleted &&
                               s.InvoiceDate >= fromDate &&
                               s.InvoiceDate <= toEnd)
                    .Select(s => new { s.Id, s.InvoiceDate, s.InvoiceNo, s.GrandTotal })
                    .OrderBy(s => s.InvoiceDate)
                    .ThenBy(s => s.Id)
                    .ToListAsync();
                sales = salesData.Select(s => new StatementSaleRow { Id = s.Id, InvoiceDate = s.InvoiceDate, InvoiceNo = s.InvoiceNo, GrandTotal = s.GrandTotal }).ToList();
            }

            // Include ALL payments (not just CLEARED) to match ledger tab logic
            var openingPayments = await _context.Payments
                .Where(p => p.CustomerId.HasValue && p.CustomerId.Value == customerId && p.TenantId == tenantId && p.PaymentDate < fromDate)
                .SumAsync(p => (decimal?)p.Amount) ?? 0;
            
            // Include sales returns (credit) in opening balance. On PostgreSQL use raw SQL so we never touch SaleReturns.BranchId.
            decimal openingSalesReturns;
            List<(DateTime ReturnDate, string? ReturnNo, decimal GrandTotal)> salesReturnsList;
            if (_context.Database.IsNpgsql())
            {
                openingSalesReturns = await GetStatementOpeningSalesReturnsRawAsync(customerId, tenantId, fromDate);
                salesReturnsList = await GetStatementSalesReturnsRawAsync(customerId, tenantId, fromDate, toEnd);
            }
            else
            {
                openingSalesReturns = await _context.SaleReturns
                    .Where(sr => sr.CustomerId.HasValue && sr.CustomerId.Value == customerId && sr.TenantId == tenantId && sr.ReturnDate < fromDate)
                    .SumAsync(sr => (decimal?)sr.GrandTotal) ?? 0;
                var returnsData = await _context.SaleReturns
                    .Where(sr => sr.CustomerId.HasValue && sr.CustomerId.Value == customerId && sr.TenantId == tenantId &&
                               sr.ReturnDate >= fromDate && sr.ReturnDate <= toEnd)
                    .OrderBy(sr => sr.ReturnDate)
                    .Select(sr => new { sr.ReturnDate, sr.ReturnNo, sr.GrandTotal })
                    .ToListAsync();
                salesReturnsList = returnsData.Select(x => (x.ReturnDate, (string?)x.ReturnNo, x.GrandTotal)).ToList();
            }
            
            decimal baseOpeningBalance = 0m;
            var legacyOpening = await _context.LegacyOpeningReceivables.AsNoTracking()
                .FirstOrDefaultAsync(o => o.DestinationCustomerId == customerId && o.TenantId == tenantId);
            if (legacyOpening != null && legacyOpening.OpeningBalance > 0)
            {
                baseOpeningBalance = legacyOpening.OpeningBalance;
            }

            // Query legacy Starplus invoices and payments for customer continuity (Tenant 20)
            var legacyInvoices = await _context.LegacyInvoices.AsNoTracking()
                .Where(i => i.TenantId == tenantId && !i.IsDeleted &&
                           i.DestinationCustomerId == customerId)
                .OrderBy(i => i.InvoiceDate)
                .ThenBy(i => i.Id)
                .ToListAsync();

            var legacyPayments = await _context.LegacyPayments.AsNoTracking()
                .Where(p => p.TenantId == tenantId &&
                           p.DestinationCustomerId == customerId)
                .OrderBy(p => p.PaymentDate)
                .ThenBy(p => p.Id)
                .ToListAsync();

            var cutoverUtc = new DateTime(2026, 10, 31, 23, 59, 59, DateTimeKind.Utc);
            bool hasLegacyData = legacyInvoices.Count > 0 || legacyPayments.Count > 0;
            bool includesLegacyPeriod = hasLegacyData && (fromDate <= cutoverUtc);

            decimal openingBalance;
            if (includesLegacyPeriod)
            {
                var priorLegacyDebits = legacyInvoices
                    .Where(i => i.InvoiceDate < fromDate)
                    .Sum(i => i.GrandTotal);

                var priorLegacyCredits = legacyPayments
                    .Where(p => p.Status.Equals("Cleared", StringComparison.OrdinalIgnoreCase) && p.PaymentDate < fromDate)
                    .Sum(p => p.Amount);

                openingBalance = (priorLegacyDebits - priorLegacyCredits) + (openingSales - openingPayments - openingSalesReturns);
            }
            else
            {
                openingBalance = baseOpeningBalance + openingSales - openingPayments - openingSalesReturns;
            }

            var payments = await _context.Payments
                .Where(p => p.CustomerId.HasValue && p.CustomerId.Value == customerId && p.TenantId == tenantId &&
                           p.PaymentDate >= fromDate && 
                           p.PaymentDate <= toEnd)
                .OrderBy(p => p.PaymentDate)
                .ThenBy(p => p.Id)
                .ToListAsync();

                // Get payment details for each sale to calculate status - STRICT filtering
                var salePayments = await _context.Payments
                    .Where(p => p.CustomerId.HasValue && p.CustomerId.Value == customerId && p.TenantId == tenantId && p.SaleId.HasValue)
                    .GroupBy(p => p.SaleId!.Value)
                    .Select(g => new { SaleId = g.Key, TotalPaid = g.Sum(p => p.Amount) })
                    .ToDictionaryAsync(x => x.SaleId, x => x.TotalPaid);

                var approvedReturnBySale = await _context.SaleReturns
                    .Where(sr => sr.CustomerId == customerId && sr.TenantId == tenantId && sr.Status == ReturnStatus.Approved)
                    .GroupBy(sr => sr.SaleId)
                    .Select(g => new { SaleId = g.Key, Total = g.Sum(r => r.GrandTotal) })
                    .ToDictionaryAsync(x => x.SaleId, x => x.Total);

                (decimal Paid, decimal Balance, string Status) StatementInvoiceLine(int saleId, decimal grandTotal)
                {
                    var paid = salePayments.GetValueOrDefault(saleId, 0m);
                    var returned = approvedReturnBySale.GetValueOrDefault(saleId, 0m);
                    var balance = Math.Max(0m, grandTotal - paid - returned);
                    var lineStatus = balance <= SalePaymentHelpers.SettlementToleranceAed
                        ? "Paid"
                        : paid > 0 || returned > 0 ? "Partial" : "Unpaid";
                    return (paid, balance, lineStatus);
                }

                // Combine and sort all transactions with invoice status
                // Format: (Date, Particulars (just number), Reference (same), Debit, Credit, Status, PaidAmount, BalanceAmount, PaymentMode)
                var allTransactions = new List<(DateTime Date, string Particulars, string Reference, decimal Debit, decimal Credit, string Status, decimal PaidAmount, decimal BalanceAmount, string PaymentMode)>();
            
            foreach (var sale in sales)
            {
                    var (paidAmount, balanceAmount, status) = StatementInvoiceLine(sale.Id, sale.GrandTotal);
                    
                    // Just the invoice number, no "Invoice" prefix
                    allTransactions.Add((sale.InvoiceDate, sale.InvoiceNo ?? "", sale.InvoiceNo ?? "", sale.GrandTotal, 0, status, paidAmount, balanceAmount, ""));
            }
            
            foreach (var payment in payments)
            {
                    // If payment is linked to an invoice, show invoice number in reference
                    string invoiceRef = "";
                    if (payment.SaleId.HasValue)
                    {
                        // First check in current date range sales
                        var linkedSale = sales.FirstOrDefault(s => s.Id == payment.SaleId.Value);
                        if (linkedSale != null)
                        {
                            invoiceRef = linkedSale.InvoiceNo ?? "";
                        }
                        else
                        {
                            // If not in current range, fetch InvoiceNo. On PostgreSQL use raw SQL only (no EF on Sales).
                            if (_context.Database.IsNpgsql())
                                invoiceRef = await GetSaleInvoiceNoRawAsync(payment.SaleId.Value) ?? "";
                            else
                            {
                                try
                                {
                                    var saleFromDb = await _context.Sales
                                        .Where(s => s.Id == payment.SaleId.Value && !s.IsDeleted)
                                        .Select(s => s.InvoiceNo)
                                        .FirstOrDefaultAsync();
                                    invoiceRef = saleFromDb ?? "";
                                }
                                catch (PostgresException pgEx) when (pgEx.SqlState == "42703")
                                {
                                    invoiceRef = await GetSaleInvoiceNoRawAsync(payment.SaleId.Value) ?? "";
                                }
                            }
                        }
                    }
                    
                    // If no invoice linked, use payment reference or leave empty
                    if (string.IsNullOrEmpty(invoiceRef))
                    {
                        invoiceRef = payment.Reference ?? "";
                    }
                    
                    // Just the reference number, no "Payment" prefix - payment mode is separate column
                    allTransactions.Add((payment.PaymentDate, invoiceRef, invoiceRef, 0, payment.Amount, "", 0, 0, payment.Mode.ToString()));
            }

            foreach (var saleReturn in salesReturnsList)
            {
                    allTransactions.Add((saleReturn.ReturnDate, saleReturn.ReturnNo ?? "", saleReturn.ReturnNo ?? "", 0, saleReturn.GrandTotal, "", 0, 0, ""));
            }

                // NEW GROUPED LOGIC FOR PDF: Invoice → Payment (if paid) → Next Invoice → Payment → etc.
                // CRITICAL: Use same logic as GetCustomerLedgerAsync to prevent duplicates
                // Create invoice lookup by SaleId - use GroupBy to avoid ToDictionary duplicate-key exception
                var invoiceLookupBySaleId = sales
                    .GroupBy(s => s.Id)
                    .ToDictionary(g => g.Key, g => g.First().InvoiceNo ?? "");
                
                // Group payments by their linked SaleId - GroupBy ensures no duplicate key
                var paymentsBySaleId = payments
                    .Where(p => p.SaleId.HasValue)
                    .GroupBy(p => p.SaleId!.Value)
                    .ToDictionary(g => g.Key, g => g.OrderBy(p => p.PaymentDate).ThenBy(p => p.Id).ToList());
                
                // Get standalone payments (not linked to any invoice)
                var standalonePayments = payments
                    .Where(p => !p.SaleId.HasValue)
                    .OrderBy(p => p.PaymentDate)
                    .ThenBy(p => p.Id)
                    .ToList();
                
                // Get sales returns (standalone)
                var standaloneReturns = salesReturnsList
                    .OrderBy(sr => sr.ReturnDate)
                    .ToList();

                // Build grouped transaction list: Invoice → Its Payments → Next Invoice → Its Payments
                var groupedTransactions = new List<(DateTime Date, string Particulars, string Reference, decimal Debit, decimal Credit, string Status, decimal PaidAmount, decimal BalanceAmount, string PaymentMode)>();
                
                // Process each invoice with its payments immediately after
                foreach (var sale in sales.OrderBy(s => s.InvoiceDate).ThenBy(s => s.Id))
                {
                    var (paidAmount, balanceAmount, status) = StatementInvoiceLine(sale.Id, sale.GrandTotal);
                    
                    // Add the invoice first
                    groupedTransactions.Add((
                        sale.InvoiceDate, 
                        sale.InvoiceNo ?? "", 
                        sale.InvoiceNo ?? "", 
                        sale.GrandTotal, 
                        0, 
                        status, 
                        paidAmount, 
                        balanceAmount, 
                        ""
                    ));
                    
                    // Immediately add all payments for this invoice (if any)
                    if (paymentsBySaleId.ContainsKey(sale.Id))
                    {
                        foreach (var payment in paymentsBySaleId[sale.Id])
                        {
                            groupedTransactions.Add((
                                payment.PaymentDate, 
                                sale.InvoiceNo ?? "", // Show invoice number for linked payments
                                sale.InvoiceNo ?? "", 
                                0, 
                                payment.Amount, 
                                "", 
                                0, 
                                0, 
                                payment.Mode.ToString()
                            ));
                        }
                    }
                }
                
                // Add standalone payments (not linked to invoices) at the end, sorted by date
                foreach (var payment in standalonePayments)
                {
                    groupedTransactions.Add((
                        payment.PaymentDate, 
                        payment.Reference ?? "", 
                        payment.Reference ?? "", 
                        0, 
                        payment.Amount, 
                        "", 
                        0, 
                        0, 
                        payment.Mode.ToString()
                    ));
                }
                
                // Add sales returns at the end, sorted by date
                foreach (var saleReturn in standaloneReturns)
                {
                    groupedTransactions.Add((
                        saleReturn.ReturnDate, 
                        saleReturn.ReturnNo ?? "", 
                        saleReturn.ReturnNo ?? "", 
                        0, 
                        saleReturn.GrandTotal, 
                        "", 
                        0, 
                        0, 
                        ""
                    ));
                }
                
                if (includesLegacyPeriod)
                {
                    var legInvsInRange = legacyInvoices
                        .Where(i => i.InvoiceDate >= fromDate && i.InvoiceDate <= toEnd)
                        .OrderBy(i => i.InvoiceDate).ThenBy(i => i.Id)
                        .ToList();

                    foreach (var leg in legInvsInRange)
                    {
                        var legStatus = leg.OutstandingCalculated <= SalePaymentHelpers.SettlementToleranceAed ? "Paid"
                            : leg.PaidAmount > 0 ? "Partial" : "Unpaid";

                        groupedTransactions.Add((
                            leg.InvoiceDate,
                            leg.LegacyInvoiceNumber,
                            leg.LegacyInvoiceNumber,
                            leg.GrandTotal,
                            0m,
                            legStatus,
                            leg.PaidAmount,
                            leg.OutstandingCalculated,
                            ""
                        ));

                        var linkedPayments = legacyPayments
                            .Where(p => p.LegacyInvoiceId == leg.Id && p.PaymentDate >= fromDate && p.PaymentDate <= toEnd && p.Status.Equals("Cleared", StringComparison.OrdinalIgnoreCase))
                            .OrderBy(p => p.PaymentDate).ThenBy(p => p.Id)
                            .ToList();

                        foreach (var lp in linkedPayments)
                        {
                            groupedTransactions.Add((
                                lp.PaymentDate,
                                leg.LegacyInvoiceNumber,
                                leg.LegacyInvoiceNumber,
                                0m,
                                lp.Amount,
                                "",
                                0m,
                                0m,
                                lp.Mode
                            ));
                        }
                    }

                    var standaloneLegPayments = legacyPayments
                        .Where(p => (!p.LegacyInvoiceId.HasValue || !legacyInvoices.Any(i => i.Id == p.LegacyInvoiceId.Value)) &&
                                   p.PaymentDate >= fromDate && p.PaymentDate <= toEnd &&
                                   p.Status.Equals("Cleared", StringComparison.OrdinalIgnoreCase))
                        .OrderBy(p => p.PaymentDate).ThenBy(p => p.Id)
                        .ToList();

                    foreach (var slp in standaloneLegPayments)
                    {
                        var refText = slp.Reference ?? "Historical Payment";
                        groupedTransactions.Add((
                            slp.PaymentDate,
                            refText,
                            refText,
                            0m,
                            slp.Amount,
                            "",
                            0m,
                            0m,
                            slp.Mode
                        ));
                    }
                }

                // Use grouped transactions sorted chronologically
                allTransactions = groupedTransactions.OrderBy(t => t.Date).ToList();

            // CRITICAL: Closing balance will be calculated from running balance in the PDF loop
            // This ensures it matches the ledger tab exactly
            // We'll use the final runningBalance from the transaction loop
            // For summary section, we'll calculate it here too
            decimal calculatedClosingBalance = openingBalance;
            foreach (var transaction in allTransactions)
            {
                calculatedClosingBalance += transaction.Debit - transaction.Credit;
            }
            var closingBalance = calculatedClosingBalance; // For summary section only - table uses runningBalance from loop

                // Generate PDF using QuestPDF - CheckIfAllTextGlyphsAreAvailable=false prevents Linux font errors
                byte[] pdfBytes;
                try
                {
            var document = Document.Create(container =>
            {
                container.Page(page =>
                {
                    page.Size(PageSizes.A4);
                        page.Margin(15, Unit.Millimetre); // Reduced margin for more space
                    page.PageColor(Colors.White);
                        page.DefaultTextStyle(x => x.FontSize(9).FontFamily("Arial").DisableFontFeature(FontFeatures.StandardLigatures)); // QuestPDF fallback when Arial missing on Linux

                        // Header - Professional Design
                    page.Header()
                        .Column(column =>
                        {
                            // Top border line
                            column.Item().BorderTop(2).BorderColor(Colors.Black).PaddingBottom(5);
                            
                            if (letterhead != null)
                                column.Item().PaddingBottom(4).Component(letterhead);
                            column.Item().Row(row =>
                            {
                                if (letterhead == null)
                                row.RelativeItem().Column(col =>
                                {
                                    col.Item().Text(companyName)
                                        .FontSize(16)
                                        .Bold()
                                        .FontColor(Colors.Black);
                                    if (!string.IsNullOrWhiteSpace(companyAddress))
                                        col.Item().PaddingTop(2).Text(companyAddress)
                                            .FontSize(10)
                                            .FontColor(Colors.Grey.Darken2);
                                    if (!string.IsNullOrEmpty(companyTrn))
                                    {
                                        col.Item().Text($"TRN: {companyTrn}")
                                            .FontSize(9)
                                            .FontColor(Colors.Grey.Darken2);
                                    }
                                });

                                row.RelativeItem().Column(col =>
                                {
                                    col.Item().Text("CUSTOMER LEDGER STATEMENT")
                                        .FontSize(18)
                                        .Bold()
                                        .FontColor(Colors.Black)
                                        .AlignRight();
                                    col.Item().PaddingTop(3).Text($"Period: {fromDate:dd-MM-yyyy} to {toDate:dd-MM-yyyy}")
                                        .FontSize(10)
                                        .FontColor(Colors.Grey.Darken2)
                                        .AlignRight();
                                    col.Item().Text($"Generated: {DateTime.UtcNow:dd-MM-yyyy HH:mm}")
                                        .FontSize(9)
                                        .FontColor(Colors.Grey.Medium)
                                        .AlignRight();
                                });
                            });

                            column.Item().PaddingTop(8).BorderBottom(2).BorderColor(Colors.Black);

                            // Customer Details and Summary Section
                            column.Item().PaddingTop(12).Row(row =>
                            {
                                row.RelativeItem().Column(col =>
                                {
                                    col.Item().PaddingBottom(3).Text("CUSTOMER DETAILS")
                                        .FontSize(11)
                                        .Bold()
                                        .FontColor(Colors.Black);
                                    col.Item().PaddingBottom(2).Row(detailRow =>
                                    {
                                        detailRow.ConstantItem(80).Text("Name:")
                                            .FontSize(9)
                                        .Bold();
                                        detailRow.RelativeItem().Text(customer.Name)
                                        .FontSize(9);
                                    });
                                    if (!string.IsNullOrEmpty(customer.Phone))
                                    {
                                        col.Item().PaddingBottom(2).Row(detailRow =>
                                        {
                                            detailRow.ConstantItem(80).Text("Phone:")
                                                .FontSize(9)
                                                .Bold();
                                            detailRow.RelativeItem().Text(customer.Phone)
                                            .FontSize(9);
                                        });
                                    }
                                    if (!string.IsNullOrEmpty(customer.Email))
                                    {
                                        col.Item().PaddingBottom(2).Row(detailRow =>
                                        {
                                            detailRow.ConstantItem(80).Text("Email:")
                                                .FontSize(9)
                                                .Bold();
                                            detailRow.RelativeItem().Text(customer.Email)
                                            .FontSize(9);
                                        });
                                    }
                                    if (!string.IsNullOrEmpty(customer.Trn))
                                    {
                                        col.Item().PaddingBottom(2).Row(detailRow =>
                                        {
                                            detailRow.ConstantItem(80).Text("TRN:")
                                                .FontSize(9)
                                                .Bold();
                                            detailRow.RelativeItem().Text(customer.Trn)
                                            .FontSize(9);
                                        });
                                    }
                                    if (!string.IsNullOrEmpty(customer.Address))
                                    {
                                        col.Item().PaddingBottom(2).Row(detailRow =>
                                        {
                                            detailRow.ConstantItem(80).Text("Address:")
                                                .FontSize(9)
                                                .Bold();
                                            detailRow.RelativeItem().Text(customer.Address)
                                            .FontSize(9);
                                        });
                                    }
                                });

                                row.ConstantItem(250).Column(col =>
                                {
                                    col.Item().PaddingBottom(5).Border(1).BorderColor(Colors.Black)
                                        .Background(Colors.White)
                                        .Padding(8)
                                        .Column(summaryCol =>
                                        {
                                            summaryCol.Item().Text("SUMMARY")
                                                .FontSize(11)
                                        .Bold()
                                                .FontColor(Colors.Black)
                                                .AlignCenter();
                                            
                                            var openingBalanceText = openingBalance == 0 
                                                ? "0.00" 
                                                : openingBalance > 0 
                                                    ? $"{openingBalance:N2} Dr" 
                                                    : $"{Math.Abs(openingBalance):N2} Cr";
                                            
                                            var closingBalanceText = closingBalance == 0 
                                                ? "0.00" 
                                                : closingBalance > 0 
                                                    ? $"{closingBalance:N2} Dr" 
                                                    : $"{Math.Abs(closingBalance):N2} Cr";
                                            
                                            summaryCol.Item().PaddingTop(5).Row(sumRow =>
                                            {
                                                sumRow.RelativeItem().Text("Opening Balance:")
                                        .FontSize(9)
                                                    .Bold();
                                                sumRow.ConstantItem(90).Text($"{openingBalanceText} {currency}")
                                                    .FontSize(9)
                                                    .Bold()
                                        .AlignRight();
                                            });
                                            summaryCol.Item().PaddingTop(3).Row(sumRow =>
                                            {
                                                sumRow.RelativeItem().Text("Closing Balance:")
                                                    .FontSize(10)
                                                    .Bold();
                                                sumRow.ConstantItem(90).Text($"{closingBalanceText} {currency}")
                                        .FontSize(10)
                                        .Bold()
                                                    .FontColor(Colors.Black)
                                        .AlignRight();
                                            });
                                        });
                                });
                            });

                            column.Item().Height(12);
                        });

                    // Content - Ledger Table
                    page.Content()
                        .Column(column =>
                        {
                            column.Item().Table(table =>
                            {
                                // Use relative columns to fit page width (A4 = ~210mm, margins = 15mm each = 180mm available)
                                table.ColumnsDefinition(columns =>
                                {
                                    columns.RelativeColumn(1.2f); // Date
                                    columns.RelativeColumn(0.8f); // Type
                                    columns.RelativeColumn(1.0f); // Invoice Number
                                    columns.RelativeColumn(0.9f); // Payment Mode
                                    columns.RelativeColumn(1.1f); // Debit
                                    columns.RelativeColumn(1.1f); // Credit
                                    columns.RelativeColumn(0.8f); // Status
                                    columns.RelativeColumn(1.2f); // Balance
                                });

                                // Header row with borders - Compact Format
                                table.Header(header =>
                                {
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Date")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Type")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Invoice No")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Mode")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Debit")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Credit")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Status")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                    header.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(4)
                                            .Background(Colors.White)
                                            .Text("Balance")
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                    });
                                });

                                // Calculate running balance for PDF (same as ledger tab)
                                decimal runningBalance = openingBalance;
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(fromDate.AddDays(-1).ToString("dd-MM-yyyy"))
                                        .FontSize(8)
                                        .Bold();
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("OPENING")
                                        .FontSize(8)
                                        .Bold();
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("")
                                        .FontSize(8);
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("")
                                        .FontSize(8);
                                });
                                table.Cell().Element(cell =>
                                {
                                    var openingDebit = openingBalance > 0 ? openingBalance.ToString("N2") : "-";
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(openingDebit)
                                        .FontSize(8)
                                        .Bold()
                                        .FontColor(openingBalance > 0 ? Colors.Black : Colors.Black)
                                        .AlignRight();
                                });
                                table.Cell().Element(cell =>
                                {
                                    var openingCredit = openingBalance < 0 ? Math.Abs(openingBalance).ToString("N2") : "-";
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(openingCredit)
                                        .FontSize(8)
                                        .Bold()
                                        .FontColor(openingBalance < 0 ? Colors.Black : Colors.Black)
                                        .AlignRight();
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("")
                                        .FontSize(8);
                                });
                                table.Cell().Element(cell =>
                                {
                                    string openingBalanceText;
                                    QuestPDF.Infrastructure.Color balanceColor;
                                    
                                    if (openingBalance == 0)
                                    {
                                        openingBalanceText = "0.00";
                                        balanceColor = Colors.Black;
                                    }
                                    else if (openingBalance > 0)
                                    {
                                        openingBalanceText = $"{openingBalance:N2} Dr";
                                        balanceColor = Colors.Black;
                                    }
                                    else
                                    {
                                        openingBalanceText = $"{Math.Abs(openingBalance):N2} Cr";
                                        balanceColor = Colors.Black;
                                    }
                                    
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(openingBalanceText)
                                        .FontSize(8)
                                        .Bold()
                                        .FontColor(balanceColor)
                                        .AlignRight();
                                });

                                // Transaction rows
                                foreach (var transaction in allTransactions)
                                {
                                    runningBalance += transaction.Debit - transaction.Credit;

                                    // Determine background color based on status
                                    var bgColor = Colors.White;
                                    if (!string.IsNullOrEmpty(transaction.Status))
                                    {
                                        bgColor = transaction.Status == "Paid" ? Colors.White
                                            : transaction.Status == "Partial" ? Colors.Yellow.Lighten4
                                            : Colors.White;
                                    }

                                    // Format date: date only (no time to save space)
                                    var dateStr = transaction.Date.ToString("dd-MM-yyyy");
                                    var isPayment = transaction.Debit == 0 && transaction.Credit > 0;

                                    // Date
                                    table.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(dateStr)
                                            .FontSize(8);
                                    });
                                    // Type
                                    var transactionType = isPayment ? "Payment" 
                                        : (transaction.Debit > 0 ? "Invoice" : "Return");
                                    table.Cell().Element(cell =>
                                    {
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(transactionType)
                                            .FontSize(8)
                                            .Bold();
                                    });
                                    // Invoice Number
                                    table.Cell().Element(cell =>
                                    {
                                        var invoiceNo = string.IsNullOrEmpty(transaction.Particulars) ? "-" : transaction.Particulars;
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(invoiceNo)
                                            .FontSize(8)
                                            .Bold();
                                    });
                                    // Payment Mode
                                    table.Cell().Element(cell =>
                                    {
                                        var paymentMode = string.IsNullOrEmpty(transaction.PaymentMode) ? "-" : transaction.PaymentMode;
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(paymentMode)
                                            .FontSize(8);
                                    });
                                    // Debit - Always show if > 0, with proper formatting
                                    table.Cell().Element(cell =>
                                    {
                                        var debitText = transaction.Debit > 0 ? transaction.Debit.ToString("N2") : "-";
                                        var cellContent = cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(debitText)
                                            .FontSize(8)
                                            .FontColor(transaction.Debit > 0 ? Colors.Black : Colors.Black);
                                        
                                        if (transaction.Debit > 0)
                                        {
                                            cellContent.Bold();
                                        }
                                        
                                        cellContent.AlignRight();
                                    });
                                    // Credit - Always show if > 0, with proper formatting
                                    table.Cell().Element(cell =>
                                    {
                                        var creditText = transaction.Credit > 0 ? transaction.Credit.ToString("N2") : "-";
                                        var cellContent = cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(creditText)
                                            .FontSize(8)
                                            .FontColor(transaction.Credit > 0 ? Colors.Black : Colors.Black);
                                        
                                        if (transaction.Credit > 0)
                                        {
                                            cellContent.Bold();
                                        }
                                        
                                        cellContent.AlignRight();
                                    });
                                    // Status
                                    table.Cell().Element(cell =>
                                    {
                                        var statusText = string.IsNullOrEmpty(transaction.Status) ? "-" : transaction.Status;
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(statusText)
                                            .FontSize(8)
                                            .Bold()
                                            .AlignCenter();
                                    });
                                    // Balance - Format with Dr/Cr notation (NO NEGATIVE NUMBERS)
                                    table.Cell().Element(cell =>
                                    {
                                        string balanceText;
                                        QuestPDF.Infrastructure.Color balanceColor;
                                        
                                        if (runningBalance == 0)
                                        {
                                            balanceText = "0.00";
                                            balanceColor = Colors.Black;
                                        }
                                        else if (runningBalance > 0)
                                        {
                                            balanceText = $"{runningBalance:N2} Dr";
                                            balanceColor = Colors.Black;
                                        }
                                        else
                                        {
                                            balanceText = $"{Math.Abs(runningBalance):N2} Cr";
                                            balanceColor = Colors.Black;
                                        }
                                        
                                        cell.Border(1).BorderColor(Colors.Black)
                                            .Padding(3)
                                            .Background(bgColor)
                                            .Text(balanceText)
                                            .FontSize(8)
                                            .Bold()
                                            .FontColor(balanceColor)
                                            .AlignRight();
                                    });
                                }

                                // CRITICAL: Closing balance row - Use final runningBalance from loop (matches ledger tab exactly)
                                // The runningBalance variable now contains the final balance after all transactions
                                var finalClosingBalance = runningBalance; // This is the final running balance from the loop
                                
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(toDate.ToString("dd-MM-yyyy"))
                                        .FontSize(8)
                                        .Bold();
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("CLOSING")
                                        .FontSize(8)
                                        .Bold();
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("-")
                                        .FontSize(8)
                                        .AlignCenter();
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("-")
                                        .FontSize(8)
                                        .AlignCenter();
                                });
                                table.Cell().Element(cell =>
                                {
                                    // Closing debit: show only if balance is positive (customer owes)
                                    var closingDebit = finalClosingBalance > 0 ? finalClosingBalance.ToString("N2") : "-";
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(closingDebit)
                                        .FontSize(8)
                                        .Bold()
                                        .FontColor(finalClosingBalance > 0 ? Colors.Black : Colors.Black)
                                        .AlignRight();
                                });
                                table.Cell().Element(cell =>
                                {
                                    // Closing credit: show only if balance is negative (customer has credit)
                                    var closingCredit = finalClosingBalance < 0 ? Math.Abs(finalClosingBalance).ToString("N2") : "-";
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(closingCredit)
                                        .FontSize(8)
                                        .Bold()
                                        .FontColor(finalClosingBalance < 0 ? Colors.Black : Colors.Black)
                                        .AlignRight();
                                });
                                table.Cell().Element(cell =>
                                {
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text("-")
                                        .FontSize(8)
                                        .AlignCenter();
                                });
                                table.Cell().Element(cell =>
                                {
                                    // CRITICAL: Use finalClosingBalance (from running balance loop) - matches ledger tab exactly
                                    string closingBalanceText;
                                    QuestPDF.Infrastructure.Color balanceColor;
                                    
                                    if (finalClosingBalance == 0)
                                    {
                                        closingBalanceText = "0.00";
                                        balanceColor = Colors.Black;
                                    }
                                    else if (finalClosingBalance > 0)
                                    {
                                        closingBalanceText = $"{finalClosingBalance:N2} Dr";
                                        balanceColor = Colors.Black;
                                    }
                                    else
                                    {
                                        closingBalanceText = $"{Math.Abs(finalClosingBalance):N2} Cr";
                                        balanceColor = Colors.Black;
                                    }
                                    
                                    cell.Border(1).BorderColor(Colors.Black)
                                        .Padding(3)
                                        .Background(Colors.White)
                                        .Text(closingBalanceText)
                                        .FontSize(9)
                                        .Bold()
                                        .FontColor(balanceColor)
                                        .AlignRight();
                                });
                            });

                            // Footer summary - Professional Format
                            column.Item().PaddingTop(15).Row(row =>
                            {
                                row.RelativeItem();
                                row.ConstantItem(350).Border(1).BorderColor(Colors.Black)
                                    .Background(Colors.White)
                                    .Padding(10)
                                    .Column(col =>
                                {
                                        col.Item().Text("TOTALS SUMMARY")
                                            .FontSize(11)
                                            .Bold()
                                            .FontColor(Colors.Black)
                                            .AlignCenter();
                                        
                                        col.Item().PaddingTop(8).Row(sumRow =>
                                    {
                                        sumRow.RelativeItem().Text("Total Debit:")
                                                .FontSize(10)
                                            .Bold();
                                        sumRow.ConstantItem(100).Text($"{allTransactions.Sum(t => t.Debit):N2} {currency}")
                                                .FontSize(10)
                                            .Bold()
                                                .FontColor(Colors.Black)
                                            .AlignRight();
                                    });
                                        col.Item().PaddingTop(5).Row(sumRow =>
                                    {
                                        sumRow.RelativeItem().Text("Total Credit:")
                                                .FontSize(10)
                                            .Bold();
                                        sumRow.ConstantItem(100).Text($"{allTransactions.Sum(t => t.Credit):N2} {currency}")
                                                .FontSize(10)
                                            .Bold()
                                                .FontColor(Colors.Black)
                                            .AlignRight();
                                    });
                                        col.Item().PaddingTop(8).BorderTop(2).BorderColor(Colors.Black).Row(sumRow =>
                                    {
                                            // CRITICAL: Use calculated closing balance (matches running balance from loop)
                                            var netBalance = closingBalance; // This matches finalClosingBalance from table
                                            string netBalanceText;
                                            QuestPDF.Infrastructure.Color netColor;
                                            
                                            if (netBalance == 0)
                                            {
                                                netBalanceText = $"0.00 {currency}";
                                                netColor = Colors.Black;
                                            }
                                            else if (netBalance > 0)
                                            {
                                                netBalanceText = $"{netBalance:N2} {currency} Dr";
                                                netColor = Colors.Black;
                                            }
                                            else
                                            {
                                                netBalanceText = $"{Math.Abs(netBalance):N2} {currency} Cr";
                                                netColor = Colors.Black;
                                            }
                                            
                                            sumRow.RelativeItem().Text("NET BALANCE:")
                                                .FontSize(11)
                                            .Bold()
                                                .FontColor(Colors.Black);
                                            sumRow.ConstantItem(120).Text(netBalanceText)
                                                .FontSize(11)
                                                .Bold()
                                                .FontColor(netColor)
                                            .AlignRight();
                                    });
                                });
                            });
                        });

                    // Footer with Signatures
                    page.Footer()
                        .Column(column =>
                        {
                            column.Item().PaddingTop(15).Row(row =>
                            {
                                row.RelativeItem().Column(col =>
                                {
                                    col.Item().Text("For " + companyName)
                                        .FontSize(9)
                                        .Bold();
                                    col.Item().Height(40); // Space for signature
                                    col.Item().BorderTop(1).BorderColor(Colors.Black).PaddingTop(2)
                                        .Text("Authorized Signatory")
                                        .FontSize(8)
                                        .AlignCenter();
                                });
                                row.RelativeItem().Column(col =>
                                {
                                    col.Item().Text("Receiver's Sign:")
                                        .FontSize(9)
                                        .Bold()
                                        .AlignRight();
                                    col.Item().Height(40); // Space for signature
                                    col.Item().BorderTop(1).BorderColor(Colors.Black).PaddingTop(2)
                                        .Text("Customer Signature")
                                        .FontSize(8)
                                        .AlignCenter();
                                });
                            });
                            
                            column.Item().PaddingTop(5).BorderTop(1).BorderColor(Colors.Grey.Medium)
                        .AlignCenter()
                        .DefaultTextStyle(x => x.FontSize(8).FontColor(Colors.Grey.Medium))
                        .Text(x =>
                        {
                            x.CurrentPageNumber();
                            x.Span(" / ");
                            x.TotalPages();
                                });
                        });
                });
            });

            pdfBytes = document.GeneratePdf();
                }
                catch (Exception pdfEx)
                {
                    _logger.LogError(pdfEx, "GenerateCustomerStatementAsync QuestPDF failed for customer {CustomerId}", customerId);
                    throw new InvalidOperationException($"Failed to generate PDF. {pdfEx.Message}", pdfEx);
                }
            return pdfBytes;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error generating customer statement PDF");
                throw; // Re-throw to be handled by controller
            }
        }

        public async Task<List<CustomerDto>> SearchCustomersAsync(string query, int tenantId, int limit = 20)
        {
            // NOTE: DatabaseFixer should only run at application startup (Program.cs)
            // Columns should exist from migrations.
            
            var searchTerm = query.ToLower();
            
            // Load into memory first to avoid column ordinal issues - Filter by tenantId
            var customersList = await _context.Customers
                .Where(c => c.TenantId == tenantId &&
                           (c.Name.ToLower().Contains(searchTerm) || 
                           (c.Phone != null && c.Phone.Contains(searchTerm)) ||
                           (c.Email != null && c.Email.ToLower().Contains(searchTerm)) ||
                           (c.Trn != null && c.Trn.Contains(searchTerm)) ||
                           (c.Location != null && c.Location.ToLower().Contains(searchTerm))))
                .OrderBy(c => c.Name)
                .Take(limit)
                .ToListAsync();

            var customers = customersList.Select(ToCustomerDto).ToList();

            return customers;
        }

        /// <summary>
        /// Recalculates customer balance from all transactions (sales and payments)
        /// CRITICAL: Updates ALL balance fields (TotalSales, TotalPayments, PendingBalance, Balance)
        /// This fixes the "fake balance" issue by recalculating from actual data
        /// </summary>
        public async Task RecalculateCustomerBalanceAsync(int customerId, int tenantId)
        {
            // CRITICAL: Filter by both customerId and tenantId
            var customer = await _context.Customers
                .Where(c => c.Id == customerId && c.TenantId == tenantId)
                .FirstOrDefaultAsync();
            if (customer == null)
            {
                _logger.LogWarning("Customer {CustomerId} not found for balance recalculation", customerId);
                return;
            }

            // Calculate total sales (debits) - exclude deleted
            var totalSales = await _context.Sales
                .Where(s => s.CustomerId == customerId && s.TenantId == tenantId && !s.IsDeleted)
                .SumAsync(s => (decimal?)s.GrandTotal) ?? 0m;

            // CLEARED only; exclude refund payments (SaleReturnId != null) - they are money out, not in
            var totalPayments = await _context.Payments
                .Where(p => p.CustomerId == customerId && p.TenantId == tenantId && p.Status == PaymentStatus.CLEARED && p.SaleReturnId == null && p.LegacyInvoiceId == null)
                .SumAsync(p => (decimal?)p.Amount) ?? 0m;

            var totalSalesReturns = await _context.SaleReturns
                .Where(sr => sr.CustomerId == customerId && sr.TenantId == tenantId && sr.Status == ReturnStatus.Approved)
                .SumAsync(sr => (decimal?)sr.GrandTotal) ?? 0m;

            var refundsPaid = await _context.Payments
                .Where(p => p.CustomerId == customerId && p.TenantId == tenantId && p.SaleReturnId != null && p.Status != PaymentStatus.VOID)
                .SumAsync(p => (decimal?)p.Amount) ?? 0m;

            var pendingBalance = totalSales - totalPayments - totalSalesReturns + refundsPaid;

            // Get last payment date
            var lastPaymentDate = await _context.Payments
                .Where(p => p.CustomerId == customerId && p.TenantId == tenantId)
                .OrderByDescending(p => p.PaymentDate)
                .Select(p => (DateTime?)p.PaymentDate)
                .FirstOrDefaultAsync();

            // CRITICAL: Update ALL balance tracking fields
            customer.TotalSales = totalSales;
            customer.TotalPayments = totalPayments;
            customer.PendingBalance = pendingBalance;
            customer.Balance = pendingBalance; // Keep legacy field in sync
            customer.LastPaymentDate = lastPaymentDate;
            customer.UpdatedAt = DateTime.UtcNow;

            await _context.SaveChangesAsync();
            _logger.LogInformation("Recalculated balance for {CustomerName}: PendingBalance={PendingBalance}", customer.Name, pendingBalance);
        }

        /// <summary>
        /// Recalculates balances for all customers (useful for fixing corrupted data)
        /// CRITICAL: Updates ALL balance fields (TotalSales, TotalPayments, PendingBalance, Balance)
        /// </summary>
        public async Task RecalculateAllCustomerBalancesAsync(int tenantId)
        {
            // CRITICAL: Filter by tenantId
            var customers = await _context.Customers
                .Where(c => c.TenantId == tenantId)
                .ToListAsync();
            
            int fixedCount = 0;
            foreach (var customer in customers)
            {
                var totalSales = await _context.Sales
                    .Where(s => s.CustomerId == customer.Id && s.TenantId == tenantId && !s.IsDeleted)
                    .SumAsync(s => (decimal?)s.GrandTotal) ?? 0m;

                var totalPayments = await _context.Payments
                    .Where(p => p.CustomerId == customer.Id && p.TenantId == tenantId && p.Status == PaymentStatus.CLEARED && p.SaleReturnId == null && p.LegacyInvoiceId == null)
                    .SumAsync(p => (decimal?)p.Amount) ?? 0m;

                var totalSalesReturns = await _context.SaleReturns
                    .Where(sr => sr.CustomerId == customer.Id && sr.TenantId == tenantId && sr.Status == ReturnStatus.Approved)
                    .SumAsync(sr => (decimal?)sr.GrandTotal) ?? 0m;

                var refundsPaid = await _context.Payments
                    .Where(p => p.CustomerId == customer.Id && p.TenantId == tenantId && p.SaleReturnId != null && p.Status != PaymentStatus.VOID)
                    .SumAsync(p => (decimal?)p.Amount) ?? 0m;

                var pendingBalance = totalSales - totalPayments - totalSalesReturns + refundsPaid;
                
                // Get last payment date
                var lastPaymentDate = await _context.Payments
                    .Where(p => p.CustomerId == customer.Id && p.TenantId == tenantId)
                    .OrderByDescending(p => p.PaymentDate)
                    .Select(p => (DateTime?)p.PaymentDate)
                    .FirstOrDefaultAsync();

                // Check if any field needs updating
                if (customer.TotalSales != totalSales || 
                    customer.TotalPayments != totalPayments || 
                    customer.PendingBalance != pendingBalance ||
                    customer.Balance != pendingBalance)
                {
                    fixedCount++;
                }

                // CRITICAL: Update ALL balance tracking fields
                customer.TotalSales = totalSales;
                customer.TotalPayments = totalPayments;
                customer.PendingBalance = pendingBalance;
                customer.Balance = pendingBalance; // Keep legacy field in sync
                customer.LastPaymentDate = lastPaymentDate;
                customer.UpdatedAt = DateTime.UtcNow;
            }

            await _context.SaveChangesAsync();
            _logger.LogInformation("Recalculated balances for {CustomerCount} customers, fixed {FixedCount} with discrepancies", customers.Count, fixedCount);
        }

        public async Task<List<Models.OutstandingInvoiceDto>> GetOutstandingInvoicesAsync(int customerId, int tenantId)
        {
            // Get all unpaid or partially paid sales for this customer
            var sales = await _context.Sales
                .Where(s => s.CustomerId == customerId && s.TenantId == tenantId && 
                           !s.IsDeleted &&
                           (s.PaymentStatus == SalePaymentStatus.Pending || s.PaymentStatus == SalePaymentStatus.Partial))
                .OrderByDescending(s => s.InvoiceDate)
                .ToListAsync();

            var outstandingInvoices = new List<Models.OutstandingInvoiceDto>();

            var saleIds = sales.Select(s => s.Id).ToList();
            var approvedReturnBySale = await InvoiceReceivables.ApprovedReturns(_context, tenantId)
                .Where(r => saleIds.Contains(r.SaleId))
                .GroupBy(r => r.SaleId)
                .Select(g => new { SaleId = g.Key, Total = g.Sum(r => r.GrandTotal) })
                .ToDictionaryAsync(x => x.SaleId, x => x.Total);

            foreach (var sale in sales)
            {
                // Use Sale.PaidAmount directly (maintained atomically by PaymentService)
                var paidAmount = sale.PaidAmount;
                var balanceAmount = InvoiceReceivables.Outstanding(sale.GrandTotal, paidAmount, approvedReturnBySale.GetValueOrDefault(sale.Id, 0m));

                // Only include if there's still a balance
                if (balanceAmount > SalePaymentHelpers.SettlementToleranceAed)
                {
                    // CRITICAL: Use DueDate from sale, fallback to 30 days if not set
                    var dueDate = sale.DueDate ?? sale.InvoiceDate.AddDays(30);
                    var daysOverdue = dueDate < DateTime.Today ? (DateTime.Today - dueDate).Days : 0;

                    outstandingInvoices.Add(new Models.OutstandingInvoiceDto
                    {
                        Id = sale.Id,
                        CustomerId = sale.CustomerId,
                        InvoiceNo = sale.InvoiceNo,
                        InvoiceDate = sale.InvoiceDate,
                        GrandTotal = sale.GrandTotal,
                        PaidAmount = paidAmount,
                        BalanceAmount = balanceAmount,
                        PaymentStatus = sale.PaymentStatus.ToString(),
                        DaysOverdue = daysOverdue,
                        IsLegacy = false
                    });
                }
            }

            // Include pending historical Starplus invoices for mapped customer
            var legacyPending = await _context.LegacyInvoices
                .AsNoTracking()
                .Where(i => i.TenantId == tenantId && !i.IsDeleted &&
                           i.DestinationCustomerId == customerId &&
                           i.OutstandingCalculated > SalePaymentHelpers.SettlementToleranceAed)
                .OrderByDescending(i => i.InvoiceDate)
                .ToListAsync();

            foreach (var leg in legacyPending)
            {
                var dueDate = leg.DueDate ?? leg.InvoiceDate.AddDays(30);
                var daysOverdue = dueDate < DateTime.Today ? (DateTime.Today - dueDate).Days : 0;
                outstandingInvoices.Add(new Models.OutstandingInvoiceDto
                {
                    // HISTORICAL INVOICE CONVENTION: negative Id signals a legacy Starplus invoice
                    // to all payment endpoints, preventing collision with a live Sales row that
                    // happens to share the same numeric Id. LegacyInvoiceId keeps the positive id.
                    Id = -leg.Id,
                    CustomerId = customerId,
                    InvoiceNo = leg.LegacyInvoiceNumber,
                    InvoiceDate = leg.InvoiceDate,
                    GrandTotal = leg.GrandTotal,
                    PaidAmount = leg.PaidAmount,
                    BalanceAmount = leg.OutstandingCalculated,
                    PaymentStatus = leg.PaidAmount > 0 ? "Partial" : "Pending",
                    DaysOverdue = daysOverdue,
                    IsLegacy = true,
                    LegacyInvoiceId = leg.Id
                });
            }

            return outstandingInvoices.OrderByDescending(i => i.DaysOverdue).ThenByDescending(i => i.InvoiceDate).ToList();
        }

        /// <summary>
        /// CRITICAL: Recalculates PaymentStatus and PaidAmount for ALL invoices of a customer
        /// This fixes stale/incorrect payment status in sales table
        /// </summary>
        public async Task<int> RecalculateCustomerInvoiceStatusesAsync(int customerId, int tenantId)
        {
            var sales = await _context.Sales
                .Where(s => s.CustomerId == customerId && s.TenantId == tenantId && !s.IsDeleted)
                .ToListAsync();

            int fixedCount = 0;
            foreach (var sale in sales)
            {
                // Calculate ACTUAL paid amount from Payments table
                var actualPaid = await _context.Payments
                    .Where(p => p.SaleId == sale.Id && p.TenantId == tenantId && p.Status != PaymentStatus.VOID)
                    .SumAsync(p => (decimal?)p.Amount) ?? 0m;

                var oldPaid = sale.PaidAmount;
                var oldStatus = sale.PaymentStatus;

                // Update PaidAmount
                sale.PaidAmount = actualPaid;

                // Update PaymentStatus based on actual paid
                if (actualPaid >= sale.GrandTotal)
                    sale.PaymentStatus = SalePaymentStatus.Paid;
                else if (actualPaid > 0)
                    sale.PaymentStatus = SalePaymentStatus.Partial;
                else
                    sale.PaymentStatus = SalePaymentStatus.Pending;

                if (oldPaid != actualPaid || oldStatus != sale.PaymentStatus)
                {
                    fixedCount++;
                    _logger.LogInformation("Fixed invoice {InvoiceNo}: PaidAmount {OldPaid}->{ActualPaid} Status {OldStatus}->{NewStatus}", sale.InvoiceNo, oldPaid, actualPaid, oldStatus, sale.PaymentStatus);
                }
            }

            if (fixedCount > 0)
                await _context.SaveChangesAsync();

            _logger.LogInformation("Recalculated {InvoiceCount} invoices for customer {CustomerId}, fixed {FixedCount}", sales.Count, customerId, fixedCount);
            return fixedCount;
        }

        /// <summary>
        /// CRITICAL: Recalculates PaymentStatus and PaidAmount for ALL cash customer invoices (where CustomerId is NULL)
        /// This fixes stale/incorrect payment status in sales table for cash transactions
        /// </summary>
        public async Task<int> RecalculateCashCustomerInvoiceStatusesAsync(int tenantId)
        {
            // Find all cash customer sales (CustomerId is NULL)
            var sales = await _context.Sales
                .Where(s => s.CustomerId == null && s.TenantId == tenantId && !s.IsDeleted)
                .ToListAsync();

            int fixedCount = 0;
            foreach (var sale in sales)
            {
                // Calculate ACTUAL paid amount from Payments table
                var actualPaid = await _context.Payments
                    .Where(p => p.SaleId == sale.Id && p.TenantId == tenantId && p.Status != PaymentStatus.VOID)
                    .SumAsync(p => (decimal?)p.Amount) ?? 0m;

                var oldPaid = sale.PaidAmount;
                var oldStatus = sale.PaymentStatus;

                // Update PaidAmount
                sale.PaidAmount = actualPaid;

                // Update PaymentStatus based on actual paid
                if (actualPaid >= sale.GrandTotal)
                    sale.PaymentStatus = SalePaymentStatus.Paid;
                else if (actualPaid > 0)
                    sale.PaymentStatus = SalePaymentStatus.Partial;
                else
                    sale.PaymentStatus = SalePaymentStatus.Pending;

                if (oldPaid != actualPaid || oldStatus != sale.PaymentStatus)
                {
                    fixedCount++;
                    _logger.LogInformation("Fixed cash invoice {InvoiceNo}: PaidAmount {OldPaid}->{ActualPaid} Status {OldStatus}->{NewStatus}", sale.InvoiceNo, oldPaid, actualPaid, oldStatus, sale.PaymentStatus);
                }
            }

            if (fixedCount > 0)
                await _context.SaveChangesAsync();

            _logger.LogInformation("Recalculated {InvoiceCount} cash customer invoices, fixed {FixedCount}", sales.Count, fixedCount);
            return fixedCount;
        }
    }
}
