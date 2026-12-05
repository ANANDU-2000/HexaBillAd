using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using HexaBill.Api.Data;
using HexaBill.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace HexaBill.Api.Core.Infrastructure
{
    public enum WriteIdempotencyOutcomeKind
    {
        /// <summary>The create ran now (with or without a key).</summary>
        Executed,
        /// <summary>The key was already completed for the same request: the first result is returned, nothing new is saved.</summary>
        Replayed,
        /// <summary>The key was already used for a different request body or user.</summary>
        KeyReusedForDifferentRequest,
        /// <summary>The first request with this key has not finished, or finished without recording its result.</summary>
        StillProcessing,
        /// <summary>The header value is not a usable key.</summary>
        InvalidKey,
    }

    public sealed class WriteIdempotencyOutcome<T> where T : class
    {
        public WriteIdempotencyOutcomeKind Kind { get; init; }
        public T? Value { get; init; }

        public bool IsRejected => Kind is WriteIdempotencyOutcomeKind.KeyReusedForDifferentRequest
            or WriteIdempotencyOutcomeKind.StillProcessing or WriteIdempotencyOutcomeKind.InvalidKey;

        public bool IsReplay => Kind == WriteIdempotencyOutcomeKind.Replayed;

        public int RejectionStatusCode => Kind switch
        {
            WriteIdempotencyOutcomeKind.KeyReusedForDifferentRequest => StatusCodes.Status422UnprocessableEntity,
            WriteIdempotencyOutcomeKind.InvalidKey => StatusCodes.Status400BadRequest,
            _ => StatusCodes.Status409Conflict,
        };

        public string RejectionMessage => Kind switch
        {
            WriteIdempotencyOutcomeKind.KeyReusedForDifferentRequest =>
                "This save key was already used for different details. Nothing new was saved.",
            WriteIdempotencyOutcomeKind.InvalidKey => "Invalid Idempotency-Key header.",
            _ => "This save is still being processed or may already be saved. Refresh the list before trying again.",
        };
    }

    public interface IWriteIdempotencyService
    {
        /// <summary>
        /// Runs <paramref name="create"/> at most once per (tenant, scope, key). Without a key the create simply runs.
        /// A failed create releases the key so a corrected retry can save.
        /// </summary>
        Task<WriteIdempotencyOutcome<T>> RunAsync<T>(int tenantId, int userId, string scope, string? idempotencyKey,
            object request, Func<Task<T>> create, Func<T, int> entityIdOf, CancellationToken ct = default) where T : class;
    }

    public static class WriteIdempotencyHttp
    {
        public const string RequestHeader = "Idempotency-Key";
        public const string ReplayedHeader = "Idempotent-Replayed";
        public const int MaxKeyLength = 100;
    }

    /// <summary>P0-07: server-side de-duplication of expense, purchase and return creates.</summary>
    public sealed class WriteIdempotencyService : IWriteIdempotencyService
    {
        private static readonly JsonSerializerOptions SnapshotJson = new(JsonSerializerDefaults.Web);

        private readonly AppDbContext _db;
        private readonly ILogger<WriteIdempotencyService> _logger;

        public WriteIdempotencyService(AppDbContext db, ILogger<WriteIdempotencyService> logger)
        {
            _db = db;
            _logger = logger;
        }

        public async Task<WriteIdempotencyOutcome<T>> RunAsync<T>(int tenantId, int userId, string scope, string? idempotencyKey,
            object request, Func<Task<T>> create, Func<T, int> entityIdOf, CancellationToken ct = default) where T : class
        {
            var key = idempotencyKey?.Trim();
            if (string.IsNullOrEmpty(key))
                return new WriteIdempotencyOutcome<T> { Kind = WriteIdempotencyOutcomeKind.Executed, Value = await create() };
            if (key.Length > WriteIdempotencyHttp.MaxKeyLength || tenantId <= 0)
                return new WriteIdempotencyOutcome<T> { Kind = WriteIdempotencyOutcomeKind.InvalidKey };

            var requestHash = HashRequest(userId, request);
            var claimToken = Guid.NewGuid().ToString("N");
            var claim = new WriteIdempotency
            {
                TenantId = tenantId, Scope = scope, IdempotencyKey = key, RequestHash = requestHash, ClaimToken = claimToken,
                Status = WriteIdempotencyStatuses.Pending, UserId = userId, CreatedAt = DateTime.UtcNow,
            };

            long claimId;
            _db.WriteIdempotencies.Add(claim);
            try
            {
                await _db.SaveChangesAsync(ct);
                claimId = claim.Id;
            }
            catch (DbUpdateException)
            {
                // The unique (TenantId, Scope, Key) index decides which concurrent request owns the key.
                var existing = await _db.WriteIdempotencies.AsNoTracking()
                    .FirstOrDefaultAsync(r => r.TenantId == tenantId && r.Scope == scope && r.IdempotencyKey == key, ct);
                if (existing == null) throw;
                if (existing.ClaimToken != claimToken) return Resolve<T>(existing, requestHash);
                claimId = existing.Id; // a transparent retry of our own insert already committed it
            }
            finally
            {
                _db.Entry(claim).State = EntityState.Detached;
            }

            T result;
            try
            {
                result = await create();
            }
            catch
            {
                await ReleaseAsync(claimId);
                throw;
            }

            try
            {
                var snapshot = JsonSerializer.Serialize(result, SnapshotJson);
                var entityId = entityIdOf(result);
                var now = DateTime.UtcNow;
                await _db.WriteIdempotencies.Where(r => r.Id == claimId).ExecuteUpdateAsync(s => s
                    .SetProperty(r => r.Status, WriteIdempotencyStatuses.Completed)
                    .SetProperty(r => r.EntityId, entityId)
                    .SetProperty(r => r.ResponseSnapshot, snapshot)
                    .SetProperty(r => r.CompletedAt, now), CancellationToken.None);
            }
            catch (Exception ex)
            {
                // The record is saved; the key stays Pending, so a repeat is refused (409) rather than saved twice.
                _logger.LogError(ex, "Idempotency completion failed for {Scope} key in tenant {TenantId}", scope, tenantId);
            }

            return new WriteIdempotencyOutcome<T> { Kind = WriteIdempotencyOutcomeKind.Executed, Value = result };
        }

        private static WriteIdempotencyOutcome<T> Resolve<T>(WriteIdempotency existing, string requestHash) where T : class
        {
            if (!string.Equals(existing.RequestHash, requestHash, StringComparison.Ordinal))
                return new WriteIdempotencyOutcome<T> { Kind = WriteIdempotencyOutcomeKind.KeyReusedForDifferentRequest };
            if (existing.Status != WriteIdempotencyStatuses.Completed || string.IsNullOrEmpty(existing.ResponseSnapshot))
                return new WriteIdempotencyOutcome<T> { Kind = WriteIdempotencyOutcomeKind.StillProcessing };

            T? replay;
            try { replay = JsonSerializer.Deserialize<T>(existing.ResponseSnapshot, SnapshotJson); }
            catch (JsonException) { replay = null; }
            return replay == null
                ? new WriteIdempotencyOutcome<T> { Kind = WriteIdempotencyOutcomeKind.StillProcessing }
                : new WriteIdempotencyOutcome<T> { Kind = WriteIdempotencyOutcomeKind.Replayed, Value = replay };
        }

        private async Task ReleaseAsync(long claimId)
        {
            try
            {
                await _db.WriteIdempotencies
                    .Where(r => r.Id == claimId && r.Status == WriteIdempotencyStatuses.Pending)
                    .ExecuteDeleteAsync(CancellationToken.None);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Could not release idempotency claim {ClaimId} after a failed create", claimId);
            }
        }

        internal static string HashRequest(int userId, object request)
        {
            var body = JsonSerializer.Serialize(request, request.GetType(), SnapshotJson);
            var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(userId.ToString(System.Globalization.CultureInfo.InvariantCulture) + "|" + body));
            return Convert.ToHexString(bytes).ToLowerInvariant();
        }
    }
}
