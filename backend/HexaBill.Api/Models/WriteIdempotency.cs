namespace HexaBill.Api.Models
{
    /// <summary>
    /// Server-side de-duplication for create requests that carry an <c>Idempotency-Key</c> header
    /// (expenses, purchases, sale and purchase returns). A row is claimed before the write and completed
    /// with the saved entity id and response, so a repeated request replays the first result instead of
    /// saving twice. Payments keep their own <see cref="PaymentIdempotency"/> implementation.
    /// </summary>
    public class WriteIdempotency
    {
        public long Id { get; set; }
        public int TenantId { get; set; }
        public string Scope { get; set; } = string.Empty;
        public string IdempotencyKey { get; set; } = string.Empty;
        /// <summary>SHA-256 of user id + request body; a reused key with a different body is rejected.</summary>
        public string RequestHash { get; set; } = string.Empty;
        /// <summary>Random per-attempt token so a transparently retried claim insert recognises its own row.</summary>
        public string ClaimToken { get; set; } = string.Empty;
        public string Status { get; set; } = WriteIdempotencyStatuses.Pending;
        public int? EntityId { get; set; }
        public string? ResponseSnapshot { get; set; }
        public int UserId { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? CompletedAt { get; set; }
    }

    public static class WriteIdempotencyStatuses
    {
        public const string Pending = "Pending";
        public const string Completed = "Completed";
    }

    public static class WriteIdempotencyScopes
    {
        public const string Expense = "expense";
        public const string Purchase = "purchase";
        public const string SaleReturn = "sale-return";
        public const string PurchaseReturn = "purchase-return";
    }
}
