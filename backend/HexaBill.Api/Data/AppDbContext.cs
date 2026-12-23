/*
Purpose: Database context for Entity Framework Core
Author: AI Assistant
Date: 2024
*/
using Microsoft.EntityFrameworkCore;
using Npgsql.EntityFrameworkCore.PostgreSQL;
using HexaBill.Api.Models;
using HexaBill.Api.Models.Legacy;
using System.Linq.Expressions;

namespace HexaBill.Api.Data
{
    public class AppDbContext : DbContext
    {
        /// <summary>
        /// Request scope used by global tenant filters. It is set by host resolution
        /// before authentication queries run and may never be populated from client input.
        /// </summary>
        public int? RequestTenantId { get; private set; }
        public bool RequestIsPlatformScope { get; private set; }
        public bool RequestScopeEstablished { get; private set; }

        public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
        {
        }

        public void SetRequestTenantScope(int? tenantId, bool isPlatformScope)
        {
            RequestTenantId = tenantId;
            RequestIsPlatformScope = isPlatformScope;
            RequestScopeEstablished = true;
        }

        public override int SaveChanges(bool acceptAllChangesOnSuccess)
        {
            ValidateTenantWrites();
            var touched = TouchedTenants();
            var result = base.SaveChanges(acceptAllChangesOnSuccess);
            HexaBill.Api.Core.Infrastructure.TenantDataVersion.Bump(touched);
            return result;
        }

        public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
        {
            ValidateTenantWrites();
            var touched = TouchedTenants();
            var result = await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
            HexaBill.Api.Core.Infrastructure.TenantDataVersion.Bump(touched);
            return result;
        }

        /// <summary>Tenants whose rows are being added, changed or deleted in this save (for report-cache freshness).</summary>
        private List<int> TouchedTenants()
        {
            var ids = new List<int>();
            foreach (var entry in ChangeTracker.Entries())
            {
                if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted)) continue;
                if (entry.Metadata.FindProperty("TenantId") == null) continue;
                if (entry.Property("TenantId").CurrentValue is int tenantId && tenantId > 0) ids.Add(tenantId);
            }
            return ids;
        }

        /// <summary>
        /// Opened only by the audited profit cost re-sync (purchase posted after a same-day sale, or owner "Sync costs").
        /// It lifts the saved-sale-cost guard for one SaveChanges, and only when an audit row is written in the same save.
        /// </summary>
        public bool AllowAuditedSaleCostCorrection { get; set; }

        private void ValidateTenantWrites()
        {
            // The business audit trail is append-only through the ORM: saved rows can be added, never edited or removed.
            // Set-based ExecuteDelete/raw SQL bypasses this guard on purpose (system reset and tenant purge are
            // platform-admin operations); a database trigger is a separate, approved migration.
            foreach (var entry in ChangeTracker.Entries<AuditLog>())
            {
                if (entry.State is EntityState.Modified or EntityState.Deleted)
                    throw new InvalidOperationException("Audit log rows are immutable. Append a new audit entry instead.");
            }
            var auditedCostCorrection = AllowAuditedSaleCostCorrection &&
                ChangeTracker.Entries<AuditLog>().Any(e => e.State == EntityState.Added && e.Entity.Action.StartsWith("Sale costs"));
            foreach (var entry in ChangeTracker.Entries<SaleItem>().Where(e => !auditedCostCorrection && e.State == EntityState.Modified))
            {
                if (entry.Property(i => i.CostCapturedAt).OriginalValue.HasValue &&
                    (entry.Property(i => i.UnitCostAtSale).IsModified || entry.Property(i => i.ConversionAtSale).IsModified ||
                     entry.Property(i => i.CostCapturedAt).IsModified || entry.Property(i => i.ProductId).IsModified ||
                     entry.Property(i => i.SaleId).IsModified))
                    throw new InvalidOperationException("Saved invoice cost evidence is immutable. Use an audited invoice correction.");
            }
            foreach (var entry in ChangeTracker.Entries<PurchaseItem>().Where(e => e.State == EntityState.Modified))
            {
                if (entry.Property(i => i.CostCapturedAt).OriginalValue.HasValue &&
                    (entry.Property(i => i.UnitCost).IsModified || entry.Property(i => i.UnitCostExclVat).IsModified ||
                     entry.Property(i => i.VatAmount).IsModified || entry.Property(i => i.ConversionAtPurchase).IsModified ||
                     entry.Property(i => i.CostCapturedAt).IsModified || entry.Property(i => i.ProductId).IsModified ||
                     entry.Property(i => i.PurchaseId).IsModified))
                    throw new InvalidOperationException("Saved purchase cost evidence is immutable. Use an audited purchase correction.");
                if (!entry.Property(i => i.CostCapturedAt).OriginalValue.HasValue &&
                    entry.Property(i => i.ConversionAtPurchase).OriginalValue.HasValue &&
                    (entry.Property(i => i.ConversionAtPurchase).IsModified || entry.Property(i => i.ProductId).IsModified ||
                     entry.Property(i => i.PurchaseId).IsModified))
                    throw new InvalidOperationException("Saved purchase conversion evidence is immutable. Use an audited purchase correction.");
            }
            foreach (var entry in ChangeTracker.Entries<PaymentReceipt>())
            {
                var snapshot = entry.Property(r => r.SnapshotJson);
                if (entry.State == EntityState.Modified && !string.IsNullOrWhiteSpace(snapshot.OriginalValue) &&
                    snapshot.CurrentValue != snapshot.OriginalValue)
                    throw new InvalidOperationException("Saved receipt details are immutable. Issue a separately audited correction instead.");
            }

            if (!RequestScopeEstablished || RequestIsPlatformScope || !RequestTenantId.HasValue)
                return;

            foreach (var entry in ChangeTracker.Entries())
            {
                var property = entry.Metadata.FindProperty("TenantId");
                if (property == null || entry.State == EntityState.Unchanged || entry.State == EntityState.Detached)
                    continue;

                var value = entry.Property("TenantId").CurrentValue;
                if (value is int tenantId && tenantId != RequestTenantId.Value)
                    throw new UnauthorizedAccessException("Tenant write rejected: entity tenant does not match the verified request host.");
                if (value is null && entry.State == EntityState.Added)
                    throw new UnauthorizedAccessException("Tenant write rejected: tenant-owned entity is missing TenantId.");
            }
        }

        protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
        {
            if (!optionsBuilder.IsConfigured)
            {
                return;
            }
            
            // Suppress pending model changes warning during development
            optionsBuilder.ConfigureWarnings(warnings =>
                warnings.Ignore(Microsoft.EntityFrameworkCore.Diagnostics.RelationalEventId.PendingModelChangesWarning));
        }

        public DbSet<Tenant> Tenants { get; set; }
        public DbSet<TenantVatBasisHistory> TenantVatBasisHistory { get; set; }
        public DbSet<User> Users { get; set; }
        public DbSet<TenantInvite> TenantInvites { get; set; }
        public DbSet<SupportSession> SupportSessions { get; set; }
        public DbSet<SubscriptionPlan> SubscriptionPlans { get; set; }
        public DbSet<Subscription> Subscriptions { get; set; }
        public DbSet<Product> Products { get; set; }
        public DbSet<PriceChangeLog> PriceChangeLogs { get; set; }
        public DbSet<SupplierCategory> SupplierCategories { get; set; }
        public DbSet<Supplier> Suppliers { get; set; }
        public DbSet<SupplierPayment> SupplierPayments { get; set; }
        public DbSet<SupplierLedgerCredit> SupplierLedgerCredits { get; set; }
        public DbSet<VendorDiscount> VendorDiscounts { get; set; }
        public DbSet<Purchase> Purchases { get; set; }
        public DbSet<PurchaseItem> PurchaseItems { get; set; }
        public DbSet<Sale> Sales { get; set; }
        public DbSet<SaleItem> SaleItems { get; set; }
        public DbSet<Customer> Customers { get; set; }
        public DbSet<CustomerItemPrice> CustomerItemPrices { get; set; }
        public DbSet<Payment> Payments { get; set; }
        public DbSet<DailyCashClose> DailyCashCloses { get; set; }
        public DbSet<CashDrawerMovement> CashDrawerMovements { get; set; }
        public DbSet<Expense> Expenses { get; set; }
        public DbSet<ExpenseCategory> ExpenseCategories { get; set; }
        public DbSet<RecurringExpense> RecurringExpenses { get; set; }
        public DbSet<ProductCategory> ProductCategories { get; set; }
        public DbSet<InventoryTransaction> InventoryTransactions { get; set; }
        public DbSet<AuditLog> AuditLogs { get; set; }
        public DbSet<AssistantDraft> AssistantDrafts { get; set; }
        public DbSet<TenantDocument> TenantDocuments { get; set; }
        public DbSet<TenantDocumentVersion> TenantDocumentVersions { get; set; }
        public DbSet<TenantDocumentChunk> TenantDocumentChunks { get; set; }
        public DbSet<RouteRun> RouteRuns { get; set; }
        public DbSet<DriverLocationCurrent> DriverLocationCurrents { get; set; }
        public DbSet<AiUsageDaily> AiUsageDailies { get; set; }
        public DbSet<VoiceUsageMonthly> VoiceUsageMonthlies { get; set; }
        public DbSet<VoiceUsageUserDaily> VoiceUsageUserDailies { get; set; }
        public DbSet<TenantAiConsent> TenantAiConsents { get; set; }
        public DbSet<McpAccessToken> McpAccessTokens { get; set; }
        public DbSet<WriteIdempotency> WriteIdempotencies { get; set; }
        public DbSet<Setting> Settings { get; set; }
        public DbSet<DamageCategory> DamageCategories { get; set; }
        public DbSet<DamageInventory> DamageInventories { get; set; }
        public DbSet<CreditNote> CreditNotes { get; set; }
        public DbSet<SaleReturn> SaleReturns { get; set; }
        public DbSet<SaleReturnItem> SaleReturnItems { get; set; }
        public DbSet<PurchaseReturn> PurchaseReturns { get; set; }
        public DbSet<PurchaseReturnItem> PurchaseReturnItems { get; set; }
        public DbSet<InvoiceVersion> InvoiceVersions { get; set; }
        public DbSet<PaymentIdempotency> PaymentIdempotencies { get; set; }
        public DbSet<InvoiceTemplate> InvoiceTemplates { get; set; }
        public DbSet<Alert> Alerts { get; set; }
        public DbSet<ErrorLog> ErrorLogs { get; set; }
        // BUG #2.7 FIX: Persistent login lockout tracking
        public DbSet<FailedLoginAttempt> FailedLoginAttempts { get; set; }
        public DbSet<DemoRequest> DemoRequests { get; set; }
        public DbSet<Branch> Branches { get; set; }
        public DbSet<HexaBill.Api.Models.Route> Routes { get; set; }
        public DbSet<RouteCustomer> RouteCustomers { get; set; }
        public DbSet<RouteStaff> RouteStaff { get; set; }
        public DbSet<BranchStaff> BranchStaff { get; set; }
        public DbSet<RouteExpense> RouteExpenses { get; set; }
        public DbSet<CustomerVisit> CustomerVisits { get; set; }
        public DbSet<HeldInvoice> HeldInvoices { get; set; }
        public DbSet<UserSession> UserSessions { get; set; }
        public DbSet<RecurringInvoice> RecurringInvoices { get; set; }
        public DbSet<RecurringInvoiceItem> RecurringInvoiceItems { get; set; }
        public DbSet<VatReturnPeriod> VatReturnPeriods { get; set; }
        public DbSet<PaymentReceipt> PaymentReceipts { get; set; }
        public DbSet<Quotation> Quotations { get; set; }
        public DbSet<QuotationItem> QuotationItems { get; set; }
        public DbSet<Agreement> Agreements { get; set; }
        public DbSet<SalaryCertificate> SalaryCertificates { get; set; }
        public DbSet<BackupDevice> BackupDevices { get; set; }
        public DbSet<BackupDeviceSchedule> BackupDeviceSchedules { get; set; }
        public DbSet<BackupDeviceToken> BackupDeviceTokens { get; set; }
        public DbSet<BackupPairingCode> BackupPairingCodes { get; set; }
        public DbSet<BackupRun> BackupRuns { get; set; }

        // Legacy Historical Data Archive (Starplus / FrozenHub 1 Cutover)
        public DbSet<LegacyProduct> LegacyProducts { get; set; }
        public DbSet<LegacyCustomer> LegacyCustomers { get; set; }
        public DbSet<LegacyInvoice> LegacyInvoices { get; set; }
        public DbSet<LegacyInvoiceItem> LegacyInvoiceItems { get; set; }
        public DbSet<LegacyPayment> LegacyPayments { get; set; }
        public DbSet<LegacyOpeningReceivable> LegacyOpeningReceivables { get; set; }
        public DbSet<LegacyCustomerMapping> LegacyCustomerMappings { get; set; }
        public DbSet<LegacyPurchase> LegacyPurchases { get; set; }
        public DbSet<LegacyPurchaseItem> LegacyPurchaseItems { get; set; }
        public DbSet<LegacyExpenseCategory> LegacyExpenseCategories { get; set; }
        public DbSet<LegacyExpense> LegacyExpenses { get; set; }
        public DbSet<LegacyInventoryTransaction> LegacyInventoryTransactions { get; set; }
        public DbSet<LegacyInvoiceVersion> LegacyInvoiceVersions { get; set; }
        public DbSet<LegacyPaymentReceipt> LegacyPaymentReceipts { get; set; }
        public DbSet<LegacyPaymentReceiptPayment> LegacyPaymentReceiptPayments { get; set; }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            // PostgreSQL Sequences
            // All companies start at 0001; Zayorga exception handled in InvoiceNumberService
            if (Database.IsNpgsql()) modelBuilder.HasSequence<int>("invoice_number_seq").StartsAt(1);

            // Tenant configuration
            modelBuilder.Entity<Tenant>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Country).IsRequired().HasMaxLength(10).HasDefaultValue("AE");
                entity.Property(e => e.Currency).IsRequired().HasMaxLength(10).HasDefaultValue("AED");
                entity.Property(e => e.Status).HasConversion<string>().HasDefaultValue(TenantStatus.Active);
                entity.Property(e => e.VatCalculationBasis)
                    .HasConversion<string>()
                    .HasMaxLength(20)
                    .HasDefaultValue(VatCalculationBasis.SalesBased)
                    .IsRequired();
                entity.Property(e => e.CreatedAt).IsRequired();
                entity.Property(e => e.Subdomain).IsRequired().HasMaxLength(30);
                entity.HasIndex(e => e.Subdomain).IsUnique();
                entity.HasIndex(e => e.Domain).IsUnique().HasFilter("\"Domain\" IS NOT NULL");
            });

            // User configuration
            modelBuilder.Entity<User>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Email).IsRequired().HasMaxLength(100);
                entity.HasIndex(e => new { e.TenantId, e.Email }).IsUnique();
                entity.Property(e => e.Role).HasConversion<string>();
                entity.Property(e => e.IsPlatformAdmin).IsRequired().HasDefaultValue(false);
                entity.Property(e => e.IsActive).IsRequired().HasDefaultValue(true);
                entity.Property(e => e.MustChangePassword).IsRequired().HasDefaultValue(false);
                entity.HasCheckConstraint(
                    "CK_Users_PlatformTenantIdentity",
                    "(\"IsPlatformAdmin\" = TRUE AND \"TenantId\" IS NULL) OR (\"IsPlatformAdmin\" = FALSE AND \"TenantId\" IS NOT NULL)");
            });

            // Product configuration - SKU unique per tenant (multi-tenant), not globally
            modelBuilder.Entity<Product>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Sku).IsRequired().HasMaxLength(50);
                entity.HasIndex(e => new { e.TenantId, e.Sku }).IsUnique();
                // Live already has this index (created outside the migrations). It covers deactivated rows too.
                entity.HasIndex(e => new { e.TenantId, e.Barcode }).IsUnique()
                    .HasFilter("\"Barcode\" IS NOT NULL")
                    .HasDatabaseName("IX_Products_TenantId_Barcode");
                entity.Property(e => e.UnitType).IsRequired().HasMaxLength(20);
                entity.Property(e => e.CostPrice).HasColumnType("numeric(18,2)");
                entity.Property(e => e.SellPrice).HasColumnType("numeric(18,2)");
                entity.Property(e => e.StockQty).HasColumnType("numeric(18,2)");
                entity.Property(e => e.ConversionToBase).HasColumnType("numeric(18,4)");
                
                // Optimized concurrency for both PostgreSQL (bytea) and SQLite (BLOB)
                entity.Property(e => e.RowVersion)
                    .IsRowVersion()
                    .IsConcurrencyToken()
                    .HasColumnType(Database.IsNpgsql() ? "bytea" : "BLOB")
                    .HasDefaultValue(new byte[] { 0 });
            });

            // SupplierCategory configuration (optional categorization)
            modelBuilder.Entity<SupplierCategory>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
                entity.Property(e => e.TenantId).IsRequired(false);
                entity.HasIndex(e => new { e.TenantId, e.Name }).IsUnique();
            });

            // Purchase configuration - composite unique (OwnerId, InvoiceNo) for multi-tenant
            modelBuilder.Entity<Purchase>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.SupplierName).IsRequired().HasMaxLength(200);
                entity.Property(e => e.InvoiceNo).IsRequired().HasMaxLength(100);
                entity.Property(e => e.ExternalReference).HasMaxLength(200);
                entity.Property(e => e.ExpenseCategory).HasMaxLength(100);
                entity.Property(e => e.InvoiceFilePath).HasMaxLength(500);
                entity.Property(e => e.InvoiceFileName).HasMaxLength(255);
                entity.HasIndex(e => new { e.OwnerId, e.InvoiceNo }).IsUnique();
                
                // VAT TRACKING FIELDS (nullable for backward compatibility)
                entity.Property(e => e.Subtotal).HasColumnType("decimal(18,2)").IsRequired(false);
                entity.Property(e => e.VatTotal).HasColumnType("decimal(18,2)").IsRequired(false);
                entity.Property(e => e.TotalAmount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.PaymentType).HasMaxLength(20).IsRequired(false);
                entity.Property(e => e.AmountPaid).HasColumnType("decimal(18,2)").IsRequired(false);
                entity.Property(e => e.ReverseChargeVat).HasColumnType("decimal(18,4)").IsRequired(false);
                // Migration added these as INTEGER; Npgsql reads as int, map to bool
                if (Database.IsNpgsql())
                {
                    entity.Property(e => e.IsReverseCharge).HasConversion<int>();
                    entity.Property(e => e.IsTaxClaimable).HasConversion<int>();
                }
                entity.HasOne(e => e.Supplier).WithMany().HasForeignKey(e => e.SupplierId).OnDelete(DeleteBehavior.SetNull);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
            });

            // Supplier configuration - Name unique per tenant; NormalizedName required by DB (unique index)
            // Category/CategoryId: real CLR properties (EF Core rejects shadow navigation "Category")
            modelBuilder.Entity<Supplier>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(200);
                entity.Property(e => e.NormalizedName).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Phone).HasMaxLength(50);
                entity.Property(e => e.Email).HasMaxLength(200);
                entity.Property(e => e.Address).HasMaxLength(500);
                entity.Property(e => e.CreditLimit).HasColumnType("decimal(18,2)");
                entity.Property(e => e.PaymentTerms).HasMaxLength(100);
                entity.HasIndex(e => new { e.TenantId, e.Name }).IsUnique();
                entity.HasOne(e => e.Category)
                    .WithMany(c => c.Suppliers)
                    .HasForeignKey(e => e.CategoryId)
                    .OnDelete(DeleteBehavior.SetNull)
                    .IsRequired(false);
                entity.Navigation(e => e.Category).AutoInclude(false);
            });

            // SupplierPayment configuration
            modelBuilder.Entity<SupplierPayment>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.SupplierName).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Reference).HasMaxLength(200);
                entity.Property(e => e.Notes).HasMaxLength(500);
                entity.Property(e => e.Mode).HasConversion<string>();
                entity.HasIndex(e => new { e.TenantId, e.PaymentDate });
                entity.HasIndex(e => new { e.TenantId, e.SupplierName });
            });

            // SupplierLedgerCredit – reduces supplier outstanding (vendor discounts as credits)
            modelBuilder.Entity<SupplierLedgerCredit>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.SupplierName).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.CreditType).IsRequired().HasMaxLength(50);
                entity.Property(e => e.Notes).HasMaxLength(500);
                entity.HasIndex(e => new { e.TenantId, e.SupplierName });
                entity.HasIndex(e => e.CreditDate);
            });

            // VendorDiscount configuration - private tracking only; NOT used in ledger, balance, or reports
            modelBuilder.Entity<VendorDiscount>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.DiscountType).IsRequired().HasMaxLength(50);
                entity.Property(e => e.Reason).IsRequired().HasMaxLength(500);
                entity.HasIndex(e => e.TenantId);
                entity.HasIndex(e => e.SupplierId);
                entity.HasOne(e => e.Supplier).WithMany().HasForeignKey(e => e.SupplierId).OnDelete(DeleteBehavior.Restrict);
                entity.HasOne(e => e.Purchase).WithMany().HasForeignKey(e => e.PurchaseId).OnDelete(DeleteBehavior.SetNull);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
            });

            // PurchaseItem configuration
            modelBuilder.Entity<PurchaseItem>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.UnitType).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Qty).HasColumnType("decimal(18,2)");
                entity.Property(e => e.UnitCost).HasColumnType("decimal(18,2)");
                
                // VAT TRACKING FIELDS (nullable for backward compatibility)
                entity.Property(e => e.UnitCostExclVat).HasColumnType("decimal(18,2)").IsRequired(false);
                entity.Property(e => e.VatAmount).HasColumnType("decimal(18,2)").IsRequired(false);
                
                entity.Property(e => e.LineTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.ConversionAtPurchase).HasColumnType("decimal(18,6)").IsRequired(false);
                entity.Property(e => e.CostCapturedAt).IsRequired(false);
                entity.HasOne(e => e.Purchase).WithMany(p => p.Items).HasForeignKey(e => e.PurchaseId);
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
            });

            // Sale configuration
            modelBuilder.Entity<Sale>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.InvoiceNo).IsRequired().HasMaxLength(100);
                // CRITICAL FIX: Composite unique index on (OwnerId, InvoiceNo) for multi-tenant support
                // Each owner can have their own invoice number sequence
                entity.HasIndex(e => new { e.OwnerId, e.InvoiceNo })
                    .IsUnique()
                    .HasFilter("\"IsDeleted\" = false"); // Allow reuse of invoice numbers after deletion
                entity.Property(e => e.ExternalReference).HasMaxLength(200);
                // PostgreSQL requires quoted column names in filter expressions
                entity.HasIndex(e => e.ExternalReference)
                    .IsUnique()
                    .HasFilter("\"ExternalReference\" IS NOT NULL"); // PostgreSQL/SQLite compatible
                entity.Property(e => e.Subtotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Discount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.RoundOff).HasColumnType("decimal(18,2)");
                entity.Property(e => e.GrandTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.PaymentStatus).HasConversion<string>(); // SalePaymentStatus enum
                entity.Property(e => e.IsDeleted).HasDefaultValue(false);
                entity.Property(e => e.IsLocked).HasDefaultValue(false);
                entity.Property(e => e.Version).HasDefaultValue(1);
                entity.Property(e => e.EditReason).HasMaxLength(500);
                entity.Property(e => e.VatScenario).HasMaxLength(20);
                // Optimistic concurrency control - prevent duplicate saves
                entity.Property(e => e.RowVersion)
                    .IsRowVersion()
                    .IsConcurrencyToken()
                    .HasColumnType(Database.IsNpgsql() ? "bytea" : "BLOB")
                    .HasDefaultValue(new byte[] { 0 });
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId);
                entity.HasOne(e => e.Branch).WithMany().HasForeignKey(e => e.BranchId).OnDelete(DeleteBehavior.SetNull);
                entity.HasOne(e => e.Route).WithMany().HasForeignKey(e => e.RouteId).OnDelete(DeleteBehavior.SetNull);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
                entity.HasOne(e => e.LastModifiedByUser).WithMany().HasForeignKey(e => e.LastModifiedBy);
                entity.HasOne(e => e.DeletedByUser).WithMany().HasForeignKey(e => e.DeletedBy);
                entity.HasIndex(e => e.CreatedAt);
                entity.HasIndex(e => e.IsLocked);
                entity.HasIndex(e => e.BranchId);
                entity.HasIndex(e => e.RouteId);
            });
            
            // InvoiceTemplate configuration - Tenant-scoped for multi-tenant isolation
            modelBuilder.Entity<InvoiceTemplate>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.TenantId).IsRequired(false);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Version).HasMaxLength(50);
                entity.Property(e => e.HtmlCode).IsRequired();
                entity.Property(e => e.Description).HasMaxLength(1000);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
                entity.HasIndex(e => e.IsActive);
                entity.HasIndex(e => e.TenantId);
            });

            // Alert configuration
            modelBuilder.Entity<Alert>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Type).IsRequired().HasMaxLength(100);
                entity.Property(e => e.Title).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Message).HasMaxLength(2000);
                entity.Property(e => e.Severity).HasMaxLength(50);
                entity.Property(e => e.Metadata).HasMaxLength(500);
                entity.HasOne(e => e.ResolvedByUser).WithMany().HasForeignKey(e => e.ResolvedBy).OnDelete(DeleteBehavior.SetNull);
                entity.HasIndex(e => e.Type);
                entity.HasIndex(e => e.IsRead);
                entity.HasIndex(e => e.IsResolved);
                entity.HasIndex(e => e.CreatedAt);
            });

            // InvoiceVersion configuration
            modelBuilder.Entity<InvoiceVersion>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.DataJson).IsRequired().HasColumnType(Database.IsNpgsql() ? "jsonb" : "TEXT");
                entity.Property(e => e.EditReason).HasMaxLength(500);
                entity.Property(e => e.DiffSummary).HasMaxLength(1000);
                entity.HasOne(e => e.Sale).WithMany().HasForeignKey(e => e.SaleId);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedById);
                entity.HasIndex(e => e.SaleId);
                entity.HasIndex(e => new { e.SaleId, e.VersionNumber });
            });

            // SaleItem configuration
            modelBuilder.Entity<SaleItem>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.UnitType).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Qty).HasColumnType("decimal(18,2)");
                entity.Property(e => e.UnitPrice).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Discount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatAmount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.LineTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatRate).HasColumnType("decimal(18,4)");
                entity.Property(e => e.VatScenario).HasMaxLength(20);
                entity.Property(e => e.UnitCostAtSale).HasColumnType("decimal(18,6)");
                entity.Property(e => e.ConversionAtSale).HasColumnType("decimal(18,6)");
                entity.HasOne(e => e.Sale).WithMany(s => s.Items).HasForeignKey(e => e.SaleId);
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
            });

            // RecurringInvoiceItem configuration (Qty/UnitPrice must be numeric in DB - see Fix_RecurringInvoiceItems_Numeric_PostgreSQL.sql)
            modelBuilder.Entity<RecurringInvoiceItem>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Qty).HasColumnType("decimal(18,2)");
                entity.Property(e => e.UnitPrice).HasColumnType("decimal(18,2)");
                entity.HasOne(e => e.RecurringInvoice).WithMany(r => r.Items).HasForeignKey(e => e.RecurringInvoiceId);
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
            });

            // Customer configuration - Base configuration
            modelBuilder.Entity<Customer>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Phone).HasMaxLength(20);
                entity.Property(e => e.Email).HasMaxLength(100);
                entity.Property(e => e.Trn).HasMaxLength(50);
                entity.Property(e => e.Address).HasMaxLength(500);
                entity.Property(e => e.Location).HasMaxLength(200);
                entity.Property(e => e.MainLatitude).HasColumnType("decimal(9,6)");
                entity.Property(e => e.MainLongitude).HasColumnType("decimal(9,6)");
                
                // CRITICAL: All decimal fields must have defaults and cannot be NULL
                entity.Property(e => e.CreditLimit)
                    .HasColumnType("decimal(18,2)")
                    .HasDefaultValue(0m)
                    .IsRequired();
                entity.Property(e => e.Balance)
                    .HasColumnType("decimal(18,2)")
                    .HasDefaultValue(0m)
                    .IsRequired();
                
                // REAL-TIME BALANCE TRACKING FIELDS (added in migration 20251111120000)
                entity.Property(e => e.TotalSales)
                    .HasColumnType("decimal(18,2)")
                    .HasDefaultValue(0m)
                    .IsRequired();
                entity.Property(e => e.TotalPayments)
                    .HasColumnType("decimal(18,2)")
                    .HasDefaultValue(0m)
                    .IsRequired();
                entity.Property(e => e.PendingBalance)
                    .HasColumnType("decimal(18,2)")
                    .HasDefaultValue(0m)
                    .IsRequired();
                entity.Property(e => e.LastPaymentDate).IsRequired(false);
                entity.Property(e => e.LastActivity).IsRequired(false);
                
                // CRITICAL: RowVersion configuration
                entity.Property(e => e.RowVersion)
                    .IsRowVersion()
                    .IsConcurrencyToken()
                    .HasColumnType(Database.IsNpgsql() ? "bytea" : "BLOB")
                    .HasDefaultValue(new byte[] { 0 })
                    .IsRequired(false);
            });

            modelBuilder.Entity<CustomerItemPrice>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.LastUnitPrice).HasColumnType("decimal(18,2)");
                entity.HasIndex(e => new { e.TenantId, e.CustomerId, e.ProductId }).IsUnique();
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId).OnDelete(DeleteBehavior.Cascade);
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId).OnDelete(DeleteBehavior.Restrict);
                entity.HasOne(e => e.LastSale).WithMany().HasForeignKey(e => e.LastSaleId).OnDelete(DeleteBehavior.SetNull).IsRequired(false);
            });

            modelBuilder.Entity<DailyCashClose>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.OpeningCash).HasColumnType("decimal(18,2)");
                entity.Property(e => e.CashReceived).HasColumnType("decimal(18,2)");
                entity.Property(e => e.CashPaidOut).HasColumnType("decimal(18,2)");
                entity.Property(e => e.BankReceived).HasColumnType("decimal(18,2)");
                entity.Property(e => e.BankPaidOut).HasColumnType("decimal(18,2)");
                entity.Property(e => e.ExpectedCash).HasColumnType("decimal(18,2)");
                entity.Property(e => e.CountedCash).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Variance).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Status).HasConversion<string>();
                entity.HasIndex(e => new { e.TenantId, e.BusinessDate, e.BranchId, e.Version }).IsUnique();
            });

            modelBuilder.Entity<CashDrawerMovement>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Kind).HasConversion<int>();
                entity.Property(e => e.Note).HasMaxLength(500);
                entity.HasIndex(e => new { e.TenantId, e.MovementDate });
            });

            // Payment configuration
            modelBuilder.Entity<Payment>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Mode).HasConversion<string>();
                entity.Property(e => e.Status).HasConversion<string>();
                entity.Property(e => e.Reference).HasMaxLength(200);
                entity.Property(e => e.IsSettlementAdjustment).HasDefaultValue(false);
                entity.Property(e => e.RowVersion)
                    .IsRowVersion()
                    .IsConcurrencyToken()
                    .HasColumnType(Database.IsNpgsql() ? "bytea" : "BLOB")
                    .IsRequired(false); // Make nullable for PostgreSQL
                entity.HasOne(e => e.Sale).WithMany().HasForeignKey(e => e.SaleId);
                entity.HasOne<SaleReturn>().WithMany().HasForeignKey(e => e.SaleReturnId).IsRequired(false);
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
                entity.HasOne<Payment>().WithMany().HasForeignKey(e => e.ParentPaymentId).IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                entity.HasIndex(e => e.ParentPaymentId);
                // Historical Starplus invoice link - never a Sales FK.
                // Reference the e.LegacyInvoice navigation so EF merges this relationship instead of
                // creating a second shadow FK (LegacyInvoiceId1) that does not exist in Payments.
                entity.HasOne(e => e.LegacyInvoice).WithMany().HasForeignKey(e => e.LegacyInvoiceId).IsRequired(false).OnDelete(DeleteBehavior.Restrict);
                entity.HasIndex(e => e.LegacyInvoiceId);
            });
            
            // PaymentIdempotency configuration (idempotency)
            modelBuilder.Entity<PaymentIdempotency>(entity =>
            {
                entity.HasKey(e => e.IdempotencyKey);
                entity.Property(e => e.IdempotencyKey).HasMaxLength(100);
                entity.Property(e => e.ResponseSnapshot).HasColumnType(Database.IsNpgsql() ? "jsonb" : "TEXT"); 
                entity.HasIndex(e => e.IdempotencyKey).IsUnique();
                entity.HasOne(e => e.Payment).WithMany().HasForeignKey(e => e.PaymentId);
                entity.HasOne(e => e.User).WithMany().HasForeignKey(e => e.UserId);
            });

            modelBuilder.Entity<PaymentReceipt>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.ReceiptNumber).HasMaxLength(30);
                entity.HasIndex(e => new { e.TenantId, e.ReceiptNumber }).IsUnique();
                entity.HasIndex(e => new { e.TenantId, e.PaymentId }).IsUnique()
                    .HasFilter("\"SnapshotJson\" IS NOT NULL");
                entity.HasOne(e => e.Payment).WithMany().HasForeignKey(e => e.PaymentId);
                entity.HasOne(e => e.GeneratedByUser).WithMany().HasForeignKey(e => e.GeneratedByUserId);
            });
            
            // Sale - Add paid amount tracking
            modelBuilder.Entity<Sale>(entity =>
            {
                entity.Property(e => e.PaidAmount).HasColumnType("decimal(18,2)").HasDefaultValue(0m);
                entity.Property(e => e.TotalAmount).HasColumnType("decimal(18,2)");
                
                // CRITICAL: RowVersion configuration
                entity.Property(e => e.RowVersion)
                    .IsRowVersion()
                    .IsConcurrencyToken()
                    .HasColumnType(Database.IsNpgsql() ? "bytea" : "BLOB")
                    .HasDefaultValue(new byte[] { 0 })
                    .IsRequired(false);
            });
            
            // Customer - Last activity already configured above

            // ExpenseCategory configuration - Tenant-scoped, unique (TenantId, Name)
            modelBuilder.Entity<ExpenseCategory>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.TenantId).IsRequired(false);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
                entity.HasIndex(e => new { e.TenantId, e.Name }).IsUnique();
            });

            // ProductCategory configuration - UseIdentityByDefaultColumn for PostgreSQL
            modelBuilder.Entity<ProductCategory>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
                entity.Property(e => e.Description).HasMaxLength(200);
                entity.Property(e => e.ColorCode).HasMaxLength(7);
                // Unique name per tenant
                entity.HasIndex(e => new { e.TenantId, e.Name }).IsUnique();
                entity.HasMany(e => e.Products)
                    .WithOne(p => p.Category)
                    .HasForeignKey(p => p.CategoryId)
                    .OnDelete(DeleteBehavior.SetNull); // Don't delete products when category is deleted
            });

            // Expense configuration
            modelBuilder.Entity<Expense>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatRate).HasColumnType("decimal(18,4)");
                entity.Property(e => e.VatAmount).HasColumnType("decimal(18,4)");
                entity.Property(e => e.TotalAmount).HasColumnType("decimal(18,4)");
                entity.Property(e => e.PartialCreditPct).HasColumnType("decimal(18,4)");
                entity.Property(e => e.ClaimableVat).HasColumnType("decimal(18,4)");
                entity.Property(e => e.TaxType).HasMaxLength(32);
                entity.Property(e => e.Note).HasMaxLength(500);
                entity.Property(e => e.AttachmentUrl).HasMaxLength(500);
                entity.Property(e => e.RejectionReason).HasMaxLength(500);
                entity.Property(e => e.Status).HasConversion<int>(); // Store enum as int
                entity.Property(e => e.PaidFrom).HasConversion<int>();
                // Migration added these as INTEGER; Npgsql reads as int, map to bool (fixes "Reading as Boolean not supported for integer")
                if (Database.IsNpgsql())
                {
                    entity.Property(e => e.IsTaxClaimable).HasConversion<int>();
                    entity.Property(e => e.IsEntertainment).HasConversion<int>();
                }
                entity.HasOne(e => e.Category).WithMany(c => c.Expenses).HasForeignKey(e => e.CategoryId);
                entity.HasOne(e => e.Route).WithMany().HasForeignKey(e => e.RouteId).OnDelete(DeleteBehavior.SetNull);
                entity.HasOne(e => e.RecurringExpense).WithMany(r => r.GeneratedExpenses).HasForeignKey(e => e.RecurringExpenseId).OnDelete(DeleteBehavior.SetNull);
                entity.HasOne(e => e.ApprovedByUser).WithMany().HasForeignKey(e => e.ApprovedBy).OnDelete(DeleteBehavior.SetNull);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
            });

            // InventoryTransaction configuration
            modelBuilder.Entity<InventoryTransaction>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.ChangeQty).HasColumnType("decimal(18,2)");
                entity.Property(e => e.TransactionType).HasConversion<string>();
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
            });

            // AuditLog configuration
            modelBuilder.Entity<AssistantDraft>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Kind).IsRequired().HasMaxLength(40);
                entity.Property(e => e.PayloadJson).IsRequired().HasColumnType(Database.IsNpgsql() ? "text" : "TEXT");
                entity.Property(e => e.PayloadHash).IsRequired().HasMaxLength(64);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
                entity.Property(e => e.IdempotencyKey).HasMaxLength(80);
                entity.Property(e => e.ResultJson).HasColumnType(Database.IsNpgsql() ? "text" : "TEXT");
                entity.HasIndex(e => new { e.TenantId, e.UserId, e.Status });
                entity.HasIndex(e => new { e.TenantId, e.IdempotencyKey }).IsUnique().HasFilter("\"IdempotencyKey\" IS NOT NULL");
            });

            modelBuilder.Entity<TenantDocument>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Title).IsRequired().HasMaxLength(200);
                entity.Property(e => e.DocType).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Visibility).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
                entity.HasIndex(e => new { e.TenantId, e.Status });
            });

            modelBuilder.Entity<TenantDocumentVersion>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.OriginalFileName).IsRequired().HasMaxLength(200);
                entity.Property(e => e.ContentType).IsRequired().HasMaxLength(100);
                entity.Property(e => e.Sha256).IsRequired().HasMaxLength(64);
                entity.Property(e => e.StorageKey).IsRequired().HasMaxLength(300);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
                entity.HasIndex(e => new { e.TenantId, e.DocumentId, e.VersionNumber }).IsUnique();
                entity.Property(e => e.SearchStatus).IsRequired().HasMaxLength(20);
                entity.Property(e => e.SearchNote).HasMaxLength(300);
            });

            modelBuilder.Entity<TenantDocumentChunk>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Location).IsRequired().HasMaxLength(40);
                entity.Property(e => e.Text).IsRequired().HasColumnType(Database.IsNpgsql() ? "text" : "TEXT");
                entity.HasIndex(e => new { e.TenantId, e.DocumentId, e.VersionId, e.ChunkIndex }).IsUnique();
                entity.HasIndex(e => new { e.TenantId, e.VersionId });
            });

            modelBuilder.Entity<AiUsageDaily>(entity =>
            {
                entity.ToTable("AiUsageDaily");
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Day).HasColumnType(Database.IsNpgsql() ? "date" : "TEXT");
                entity.HasIndex(e => new { e.TenantId, e.Day }).IsUnique();
            });

            modelBuilder.Entity<VoiceUsageMonthly>(entity =>
            {
                entity.ToTable("VoiceUsageMonthly");
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Month).IsRequired().HasMaxLength(7);
                entity.HasIndex(e => new { e.TenantId, e.Month }).IsUnique();
            });

            modelBuilder.Entity<VoiceUsageUserDaily>(entity =>
            {
                entity.ToTable("VoiceUsageUserDaily");
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Day).HasColumnType(Database.IsNpgsql() ? "date" : "TEXT");
                entity.HasIndex(e => new { e.TenantId, e.UserId, e.Day }).IsUnique();
            });

            modelBuilder.Entity<McpAccessToken>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(80);
                entity.Property(e => e.TokenHash).IsRequired().HasMaxLength(64);
                entity.Property(e => e.TokenPrefix).IsRequired().HasMaxLength(16);
                entity.HasIndex(e => e.TokenHash).IsUnique();
                entity.HasIndex(e => new { e.TenantId, e.RevokedAt });
            });

            // P0-07: keys are unique per tenant and operation, so another tenant can never see or block them.
            modelBuilder.Entity<WriteIdempotency>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Scope).IsRequired().HasMaxLength(32);
                entity.Property(e => e.IdempotencyKey).IsRequired().HasMaxLength(100);
                entity.Property(e => e.RequestHash).IsRequired().HasMaxLength(64);
                entity.Property(e => e.ClaimToken).IsRequired().HasMaxLength(32);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(16);
                entity.Property(e => e.ResponseSnapshot).HasColumnType(Database.IsNpgsql() ? "jsonb" : "TEXT");
                entity.HasIndex(e => new { e.TenantId, e.Scope, e.IdempotencyKey }).IsUnique();
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<TenantAiConsent>(entity =>
            {
                entity.HasKey(e => e.TenantId);
                entity.Property(e => e.TenantId).ValueGeneratedNever();
                entity.Property(e => e.PolicyFingerprint).IsRequired().HasMaxLength(64);
            });

            modelBuilder.Entity<DriverLocationCurrent>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.SessionId).IsRequired().HasMaxLength(64);
                entity.Property(e => e.Latitude).HasColumnType("decimal(9,6)");
                entity.Property(e => e.Longitude).HasColumnType("decimal(9,6)");
                entity.Property(e => e.AccuracyMeters).HasColumnType("decimal(8,1)");
                // One current position per route and driver; no history table.
                entity.HasIndex(e => new { e.TenantId, e.RouteId, e.UserId }).IsUnique();
                entity.HasIndex(e => e.RunId);
            });

            modelBuilder.Entity<RouteRun>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.EndNote).HasMaxLength(500);
                entity.HasOne(e => e.Route).WithMany().HasForeignKey(e => e.RouteId).OnDelete(DeleteBehavior.Cascade);
                entity.HasIndex(e => new { e.TenantId, e.RouteId, e.ServiceDate });
                // At most one open run per route.
                entity.HasIndex(e => new { e.TenantId, e.RouteId }).IsUnique().HasFilter("\"EndedAt\" IS NULL");
            });

            modelBuilder.Entity<AuditLog>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Action).IsRequired().HasMaxLength(200);
                entity.Property(e => e.EntityType).HasMaxLength(100);
                entity.Property(e => e.EntityId);
                entity.Property(e => e.OldValues).HasColumnType(Database.IsNpgsql() ? "text" : "TEXT");
                entity.Property(e => e.NewValues).HasColumnType(Database.IsNpgsql() ? "text" : "TEXT");
                entity.Property(e => e.IpAddress).HasMaxLength(45);
                entity.Property(e => e.Details).HasColumnType(Database.IsNpgsql() ? "text" : "TEXT");
                entity.Property(e => e.CreatedAt).IsRequired();

                entity.HasOne(e => e.User).WithMany().HasForeignKey(e => e.UserId);

                // Indexes for common queries
                entity.HasIndex(e => e.CreatedAt);
                entity.HasIndex(e => e.UserId);
                entity.HasIndex(e => e.TenantId);
                entity.HasIndex(e => new { e.EntityType, e.EntityId });
            });

            modelBuilder.Entity<UserSession>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.UserAgent).HasMaxLength(500);
                entity.Property(e => e.IpAddress).HasMaxLength(45);
                entity.HasOne(e => e.User).WithMany().HasForeignKey(e => e.UserId);
                entity.HasIndex(e => e.TenantId);
                entity.HasIndex(e => e.LoginAt);
            });

            modelBuilder.Entity<ErrorLog>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.TraceId).HasMaxLength(64);
                entity.Property(e => e.ErrorCode).HasMaxLength(64);
                entity.Property(e => e.Message).HasMaxLength(2000);
                entity.Property(e => e.Path).HasMaxLength(500);
                entity.Property(e => e.Method).HasMaxLength(16);
                entity.HasIndex(e => e.CreatedAt);
                entity.HasIndex(e => e.TenantId);
                entity.HasIndex(e => e.ResolvedAt);
            });

            // VatReturnPeriod - FTA Form 201 period snapshot and lock
            modelBuilder.Entity<VatReturnPeriod>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.PeriodType).HasMaxLength(10);
                entity.Property(e => e.PeriodLabel).HasMaxLength(20);
                entity.Property(e => e.Status).HasMaxLength(15);
                if (Database.IsNpgsql())
                {
                    entity.Property(e => e.PeriodStart).HasColumnType("timestamp with time zone");
                    entity.Property(e => e.PeriodEnd).HasColumnType("timestamp with time zone");
                    entity.Property(e => e.DueDate).HasColumnType("timestamp with time zone");
                    entity.Property(e => e.CalculatedAt).HasColumnType("timestamp with time zone");
                    entity.Property(e => e.SubmittedAt).HasColumnType("timestamp with time zone");
                    entity.Property(e => e.LockedAt).HasColumnType("timestamp with time zone");
                }
                entity.Property(e => e.Box1a).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box1b).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box2).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box3).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box4).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box9b).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box10).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box11).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box12).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box13a).HasColumnType("decimal(18,4)");
                entity.Property(e => e.Box13b).HasColumnType("decimal(18,4)");
                entity.Property(e => e.PetroleumExcluded).HasColumnType("decimal(18,4)");
                entity.HasIndex(e => new { e.TenantId, e.PeriodStart, e.PeriodEnd }).IsUnique();
                entity.HasIndex(e => e.TenantId);
            });

            // BUG #2.7 FIX: FailedLoginAttempt configuration - persistent login lockout tracking
            modelBuilder.Entity<FailedLoginAttempt>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.Email).IsRequired().HasMaxLength(100);
                entity.Property(e => e.FailedCount).IsRequired().HasDefaultValue(1);
                entity.Property(e => e.LastAttemptAt).IsRequired();
                entity.Property(e => e.CreatedAt).IsRequired();
                // Unique index on Email for fast lookups
                entity.HasIndex(e => e.Email).IsUnique();
                // Index on LockoutUntil for cleanup queries
                entity.HasIndex(e => e.LockoutUntil);
                // Index on LastAttemptAt for pruning old attempts
                entity.HasIndex(e => e.LastAttemptAt);
            });

            modelBuilder.Entity<DemoRequest>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.CompanyName).IsRequired().HasMaxLength(200);
                entity.Property(e => e.ContactName).IsRequired().HasMaxLength(100);
                entity.Property(e => e.WhatsApp).HasMaxLength(20);
                entity.Property(e => e.Email).IsRequired().HasMaxLength(100);
                entity.Property(e => e.Country).HasMaxLength(10);
                entity.Property(e => e.Industry).HasMaxLength(100);
                entity.Property(e => e.MonthlySalesRange).HasMaxLength(50);
                entity.Property(e => e.Status).HasConversion<string>();
                entity.Property(e => e.RejectionReason).HasMaxLength(500);
                entity.HasIndex(e => e.Status);
                entity.HasIndex(e => e.Email);
                entity.HasIndex(e => e.CreatedAt);
            });

            // Setting configuration - Production PostgreSQL has column "Value" (PascalCase); explicit mapping for correct SQL
            modelBuilder.Entity<Setting>(entity =>
            {
                // MULTI-TENANT: Composite key (Key + OwnerId)
                entity.HasKey(e => new { e.Key, e.OwnerId });
                entity.HasIndex(e => e.OwnerId);
                entity.Property(e => e.Value).HasColumnName("Value");
            });

            // PriceChangeLog configuration
            modelBuilder.Entity<PriceChangeLog>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.OldPrice).HasColumnType("decimal(18,2)");
                entity.Property(e => e.NewPrice).HasColumnType("decimal(18,2)");
                entity.Property(e => e.PriceDifference).HasColumnType("decimal(18,2)");
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
                entity.HasOne(e => e.ChangedByUser).WithMany().HasForeignKey(e => e.ChangedBy);
            });

            // DamageCategory configuration - UseIdentityByDefaultColumn for PostgreSQL
            modelBuilder.Entity<DamageCategory>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
                entity.HasIndex(e => e.TenantId);
                entity.HasOne(e => e.Tenant).WithMany().HasForeignKey(e => e.TenantId);
            });

            // CreditNote configuration (ERP: credit note for returns on paid invoices)
            modelBuilder.Entity<CreditNote>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Status).HasMaxLength(20);
                entity.HasOne(e => e.Tenant).WithMany().HasForeignKey(e => e.TenantId);
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId);
                entity.HasOne(e => e.LinkedReturn).WithMany().HasForeignKey(e => e.LinkedReturnId);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
                entity.HasIndex(e => e.TenantId);
                entity.HasIndex(e => new { e.TenantId, e.CustomerId });
            });

            // DamageInventory configuration (ERP: damaged return stock tracking)
            modelBuilder.Entity<DamageInventory>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Quantity).HasColumnType("decimal(18,2)");
                entity.HasIndex(e => new { e.TenantId, e.ProductId, e.BranchId });
                entity.HasOne(e => e.Tenant).WithMany().HasForeignKey(e => e.TenantId);
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
                entity.HasOne(e => e.Branch).WithMany().HasForeignKey(e => e.BranchId).IsRequired(false);
                entity.HasOne(e => e.SourceReturn).WithMany().HasForeignKey(e => e.SourceReturnId).IsRequired(false);
            });

            // SaleReturn configuration
            modelBuilder.Entity<SaleReturn>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.ReturnNo).IsRequired().HasMaxLength(100);
                // Return numbers are issued per tenant per day, so uniqueness is scoped to the tenant.
                entity.HasIndex(e => new { e.TenantId, e.ReturnNo }).IsUnique();
                entity.Property(e => e.Subtotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Discount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.GrandTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Status).HasConversion<string>();
                entity.Property(e => e.ReturnType).HasMaxLength(20);
                entity.Property(e => e.RefundStatus).HasMaxLength(20);
                entity.HasOne(e => e.Sale).WithMany().HasForeignKey(e => e.SaleId);
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
                entity.HasOne(e => e.Branch).WithMany().HasForeignKey(e => e.BranchId).IsRequired(false);
                entity.HasOne(e => e.Route).WithMany().HasForeignKey(e => e.RouteId).IsRequired(false);
                entity.HasIndex(e => e.ReturnDate);
                entity.HasIndex(e => new { e.TenantId, e.ReturnDate });
                entity.HasIndex(e => e.BranchId);
                entity.HasIndex(e => e.RouteId);
            });

            // SaleReturnItem configuration
            modelBuilder.Entity<SaleReturnItem>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.UnitType).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Qty).HasColumnType("decimal(18,2)");
                entity.Property(e => e.UnitPrice).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatAmount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.LineTotal).HasColumnType("decimal(18,2)");
                entity.HasOne(e => e.SaleReturn).WithMany(s => s.Items).HasForeignKey(e => e.SaleReturnId);
                entity.HasOne(e => e.SaleItem).WithMany().HasForeignKey(e => e.SaleItemId);
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
                entity.HasOne(e => e.DamageCategory).WithMany().HasForeignKey(e => e.DamageCategoryId).IsRequired(false);
            });

            // PurchaseReturn configuration
            modelBuilder.Entity<PurchaseReturn>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.ReturnNo).IsRequired().HasMaxLength(100);
                entity.HasIndex(e => new { e.TenantId, e.ReturnNo }).IsUnique();
                entity.Property(e => e.Subtotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.GrandTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Status).HasConversion<string>();
                entity.HasOne(e => e.Purchase).WithMany().HasForeignKey(e => e.PurchaseId);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
            });

            // PurchaseReturnItem configuration
            modelBuilder.Entity<PurchaseReturnItem>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.UnitType).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Qty).HasColumnType("decimal(18,2)");
                entity.Property(e => e.UnitCost).HasColumnType("decimal(18,2)");
                entity.Property(e => e.LineTotal).HasColumnType("decimal(18,2)");
                entity.HasOne(e => e.PurchaseReturn).WithMany(p => p.Items).HasForeignKey(e => e.PurchaseReturnId);
                entity.HasOne(e => e.PurchaseItem).WithMany().HasForeignKey(e => e.PurchaseItemId);
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId);
            });

            // Sale - Add soft delete and edit tracking
            modelBuilder.Entity<Sale>(entity =>
            {
                entity.HasOne(e => e.LastModifiedByUser).WithMany().HasForeignKey(e => e.LastModifiedBy).OnDelete(DeleteBehavior.NoAction);
                entity.HasOne(e => e.DeletedByUser).WithMany().HasForeignKey(e => e.DeletedBy).OnDelete(DeleteBehavior.NoAction);
            });

            // Branch configuration (ManagerUserId maps to ManagerId in DB; Manager navigation uses same FK to avoid EF generating ManagerId1)
            modelBuilder.Entity<Branch>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(200);
                entity.Property(e => e.Address).HasMaxLength(500);
                entity.Property(e => e.ManagerUserId).HasColumnName("ManagerId");
                entity.HasOne(e => e.Tenant).WithMany(t => t.Branches).HasForeignKey(e => e.TenantId);
                entity.HasOne(e => e.Manager).WithMany().HasForeignKey(e => e.ManagerUserId).IsRequired(false);
                entity.HasIndex(e => e.TenantId);
            });

            // Route configuration
            modelBuilder.Entity<HexaBill.Api.Models.Route>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Name).IsRequired().HasMaxLength(200);
                entity.HasOne(e => e.Branch).WithMany(b => b.Routes).HasForeignKey(e => e.BranchId);
                entity.HasOne(e => e.Tenant).WithMany().HasForeignKey(e => e.TenantId);
                entity.HasOne(e => e.AssignedStaff).WithMany().HasForeignKey(e => e.AssignedStaffId).OnDelete(DeleteBehavior.SetNull);
                entity.HasIndex(e => e.BranchId);
                entity.HasIndex(e => e.TenantId);
            });

            // RouteCustomer configuration - UseIdentityByDefaultColumn for PostgreSQL (same fix as BranchStaff/RouteStaff)
            modelBuilder.Entity<RouteCustomer>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.HasOne(e => e.Route).WithMany(r => r.RouteCustomers).HasForeignKey(e => e.RouteId);
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId);
                entity.HasIndex(e => new { e.RouteId, e.CustomerId }).IsUnique();
            });

            // RouteStaff configuration - UseIdentityByDefaultColumn for PostgreSQL (same fix as BranchStaff)
            modelBuilder.Entity<RouteStaff>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.HasOne(e => e.Route).WithMany(r => r.RouteStaff).HasForeignKey(e => e.RouteId);
                entity.HasOne(e => e.User).WithMany().HasForeignKey(e => e.UserId);
                entity.HasIndex(e => new { e.RouteId, e.UserId }).IsUnique();
            });

            // BranchStaff configuration - UseIdentityByDefaultColumn for PostgreSQL (fixes "null value in column Id" 500)
            modelBuilder.Entity<BranchStaff>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                if (Database.IsNpgsql())
                    entity.Property(e => e.AssignedAt).HasColumnType("timestamp with time zone"); // DB may have been TEXT - see Fix_BranchStaff_AssignedAt_PostgreSQL.sql
                entity.HasOne(e => e.Branch).WithMany(b => b.BranchStaff).HasForeignKey(e => e.BranchId);
                entity.HasOne(e => e.User).WithMany().HasForeignKey(e => e.UserId);
                entity.HasIndex(e => new { e.BranchId, e.UserId }).IsUnique();
            });

            // RouteExpense configuration - UseIdentityByDefaultColumn for PostgreSQL (same fix as BranchStaff/RouteStaff)
            modelBuilder.Entity<RouteExpense>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.Amount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Description).HasMaxLength(500);
                entity.Property(e => e.Category).HasConversion<string>();
                entity.HasOne(e => e.Route).WithMany(r => r.RouteExpenses).HasForeignKey(e => e.RouteId);
                entity.HasOne(e => e.Tenant).WithMany().HasForeignKey(e => e.TenantId);
                entity.HasOne(e => e.CreatedByUser).WithMany().HasForeignKey(e => e.CreatedBy);
                entity.HasIndex(e => e.RouteId);
                entity.HasIndex(e => e.TenantId);
                entity.HasIndex(e => e.ExpenseDate);
            });

            // CustomerVisit configuration - UseIdentityByDefaultColumn for PostgreSQL (same fix as BranchStaff/RouteStaff)
            modelBuilder.Entity<CustomerVisit>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.Status).HasConversion<string>().HasDefaultValue(VisitStatus.NotVisited);
                entity.Property(e => e.Notes).HasMaxLength(500);
                entity.Property(e => e.PaymentCollected).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Latitude).HasColumnType("decimal(9,6)");
                entity.Property(e => e.Longitude).HasColumnType("decimal(9,6)");
                entity.Ignore(e => e.AmountCollected);
                entity.HasOne(e => e.Route).WithMany().HasForeignKey(e => e.RouteId);
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId);
                entity.HasOne(e => e.Tenant).WithMany().HasForeignKey(e => e.TenantId);
                entity.HasOne(e => e.Staff).WithMany().HasForeignKey(e => e.StaffId).OnDelete(DeleteBehavior.SetNull);
                entity.HasIndex(e => new { e.RouteId, e.CustomerId, e.VisitDate }).IsUnique();
                entity.HasIndex(e => e.TenantId);
                entity.HasIndex(e => e.VisitDate);
            });

            // RecurringExpense configuration - UseIdentityByDefaultColumn for PostgreSQL
            modelBuilder.Entity<RecurringExpense>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
            });

            // HeldInvoice configuration - UseIdentityByDefaultColumn for PostgreSQL
            modelBuilder.Entity<HeldInvoice>(entity =>
            {
                entity.HasKey(e => e.Id);
                if (Database.IsNpgsql())
                    entity.Property(e => e.Id).UseIdentityByDefaultColumn();
                entity.Property(e => e.RoundOff).HasColumnType("decimal(18,2)");
            });

            // Quotations (additive Documents module)
            modelBuilder.Entity<Quotation>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.QuoteNo).IsRequired().HasMaxLength(50);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Subtotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.VatTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.Discount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.GrandTotal).HasColumnType("decimal(18,2)");
                entity.Property(e => e.IsDeleted).HasDefaultValue(false);
                entity.HasIndex(e => new { e.TenantId, e.QuoteNo })
                    .IsUnique()
                    .HasFilter("\"IsDeleted\" = false");
                entity.HasIndex(e => e.TenantId);
                entity.HasOne(e => e.Customer).WithMany().HasForeignKey(e => e.CustomerId).OnDelete(DeleteBehavior.SetNull);
                entity.HasMany(e => e.Items).WithOne(i => i.Quotation).HasForeignKey(i => i.QuotationId).OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<QuotationItem>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Description).IsRequired().HasMaxLength(500);
                entity.Property(e => e.UnitLabel).HasMaxLength(50);
                entity.Property(e => e.Qty).HasColumnType("decimal(18,4)");
                entity.Property(e => e.UnitPrice).HasColumnType("decimal(18,4)");
                entity.Property(e => e.VatRate).HasColumnType("decimal(18,4)");
                entity.Property(e => e.VatAmount).HasColumnType("decimal(18,2)");
                entity.Property(e => e.LineTotal).HasColumnType("decimal(18,2)");
                entity.HasOne(e => e.Product).WithMany().HasForeignKey(e => e.ProductId).OnDelete(DeleteBehavior.SetNull);
            });

            // Agreements (additive Documents module)
            modelBuilder.Entity<Agreement>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.AgreementNo).IsRequired().HasMaxLength(50);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
                entity.Property(e => e.TemplateVersion).HasMaxLength(20);
                entity.Property(e => e.IsDeleted).HasDefaultValue(false);
                entity.HasIndex(e => new { e.TenantId, e.AgreementNo })
                    .IsUnique()
                    .HasFilter("\"IsDeleted\" = false");
                entity.HasIndex(e => e.TenantId);
            });

            // Salary Certificates (additive Documents module — Zayoga)
            modelBuilder.Entity<SalaryCertificate>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.CertificateNo).IsRequired().HasMaxLength(50);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
                entity.Property(e => e.MonthlySalary).HasColumnType("decimal(18,2)");
                entity.Property(e => e.IsDeleted).HasDefaultValue(false);
                entity.HasIndex(e => new { e.TenantId, e.CertificateNo })
                    .IsUnique()
                    .HasFilter("\"IsDeleted\" = false");
                entity.HasIndex(e => e.TenantId);
            });

            modelBuilder.Entity<TenantVatBasisHistory>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Basis).HasConversion<string>().HasMaxLength(20).IsRequired();
                entity.Property(e => e.EffectiveFrom).IsRequired();
                entity.Property(e => e.CreatedAt).IsRequired();
                entity.HasIndex(e => new { e.TenantId, e.EffectiveFrom });
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Restrict);
                entity.HasOne<User>().WithMany().HasForeignKey(e => e.SetByUserId).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<BackupDevice>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.DisplayName).IsRequired().HasMaxLength(80);
                entity.Property(e => e.FolderLabel).HasMaxLength(120);
                entity.Property(e => e.AgentVersion).HasMaxLength(40);
                entity.HasIndex(e => e.TenantId);
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Restrict);
                entity.HasOne<User>().WithMany().HasForeignKey(e => e.CreatedByUserId).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<BackupDeviceSchedule>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Frequency).IsRequired().HasMaxLength(16);
                entity.Property(e => e.LocalTime).IsRequired().HasMaxLength(5);
                entity.Property(e => e.TimeZoneId).IsRequired().HasMaxLength(80);
                entity.HasIndex(e => e.DeviceId).IsUnique();
                entity.HasIndex(e => e.TenantId);
                entity.HasOne<BackupDevice>().WithMany().HasForeignKey(e => e.DeviceId).OnDelete(DeleteBehavior.Cascade);
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<BackupDeviceToken>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.TokenHash).IsRequired().HasMaxLength(64);
                entity.HasIndex(e => e.TokenHash).IsUnique();
                entity.HasIndex(e => e.DeviceId);
                entity.HasOne<BackupDevice>().WithMany().HasForeignKey(e => e.DeviceId).OnDelete(DeleteBehavior.Cascade);
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<BackupPairingCode>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.CodeHash).IsRequired().HasMaxLength(64);
                entity.HasIndex(e => e.CodeHash).IsUnique();
                entity.HasIndex(e => e.TenantId);
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Restrict);
                entity.HasOne<User>().WithMany().HasForeignKey(e => e.CreatedByUserId).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<BackupRun>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.SlotKey).IsRequired().HasMaxLength(16);
                entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
                entity.Property(e => e.Sha256).HasMaxLength(64);
                entity.Property(e => e.FailureReason).HasMaxLength(200);
                entity.Property(e => e.FileName).HasMaxLength(180);
                entity.Property(e => e.DownloadName).HasMaxLength(180);
                entity.HasIndex(e => new { e.DeviceId, e.SlotKey }).IsUnique();
                entity.HasIndex(e => e.TenantId);
                entity.HasOne<BackupDevice>().WithMany().HasForeignKey(e => e.DeviceId).OnDelete(DeleteBehavior.Cascade);
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Restrict);
            });

            modelBuilder.Entity<TenantInvite>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.TokenHash).IsRequired().HasMaxLength(128);
                entity.Property(e => e.HostSubdomain).IsRequired().HasMaxLength(30);
                entity.HasIndex(e => e.TokenHash).IsUnique();
                entity.HasIndex(e => new { e.TenantId, e.UserId, e.ExpiresAt });
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Cascade);
                entity.HasOne<User>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
            });

            modelBuilder.Entity<SupportSession>(entity =>
            {
                entity.HasKey(e => e.Id);
                entity.Property(e => e.Reason).IsRequired().HasMaxLength(500);
                entity.HasIndex(e => new { e.TenantId, e.PlatformUserId, e.ExpiresAt });
                entity.HasOne<Tenant>().WithMany().HasForeignKey(e => e.TenantId).OnDelete(DeleteBehavior.Cascade);
                entity.HasOne<User>().WithMany().HasForeignKey(e => e.PlatformUserId).OnDelete(DeleteBehavior.Restrict);
            });

            // Defense-in-depth: every entity that exposes TenantId is automatically
            // restricted to the verified request tenant. Platform scope is only set
            // by host middleware for an authenticated platform host; a missing scope
            // returns no tenant rows instead of accidentally returning all tenants.
            foreach (var entityType in modelBuilder.Model.GetEntityTypes())
            {
                var tenantProperty = entityType.FindProperty("TenantId");
                if (tenantProperty == null || (tenantProperty.ClrType != typeof(int) && tenantProperty.ClrType != typeof(int?)))
                    continue;

                var parameter = Expression.Parameter(entityType.ClrType, "entity");
                Expression tenantValue = Expression.Property(parameter, "TenantId");
                if (tenantValue.Type == typeof(int))
                    tenantValue = Expression.Convert(tenantValue, typeof(int?));

                var context = Expression.Constant(this);
                var requestTenant = Expression.Property(context, nameof(RequestTenantId));
                var platformScope = Expression.Property(context, nameof(RequestIsPlatformScope));
                var tenantMatch = Expression.Equal(tenantValue, requestTenant);
                // A platform request is intentionally handled by explicit platform
                // services; regular tenant requests always require a tenant match.
                var body = Expression.OrElse(
                    platformScope,
                    Expression.AndAlso(
                        Expression.NotEqual(requestTenant, Expression.Constant(null, typeof(int?))),
                        tenantMatch));

                modelBuilder.Entity(entityType.ClrType).HasQueryFilter(Expression.Lambda(body, parameter));
            }

            // Seed data
            // DISABLED: Seed data moved to Program.cs startup to avoid PostgreSQL migration issues
            // SeedData(modelBuilder);
        }

        private void SeedData(ModelBuilder modelBuilder)
        {
            // MOVED TO Program.cs - Seeding is now done at runtime, not in migrations
            // This prevents DateTime.UtcNow issues in PostgreSQL migrations
        }
    }
}

