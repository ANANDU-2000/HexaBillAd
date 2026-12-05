namespace HexaBill.Api.Models
{
    public class UserDto
    {
        public int Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public string Email { get; set; } = string.Empty;
        public string Role { get; set; } = string.Empty;
        /// <summary>Display-only; never grants rights.</summary>
        public string? JobTitle { get; set; }
        /// <summary>Account enabled (can sign in). Not presence or attendance.</summary>
        public bool IsActive { get; set; }
        public string? Phone { get; set; }
        public string? DashboardPermissions { get; set; }
        public string? PageAccess { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? LastLoginAt { get; set; }
        public DateTime? LastActiveAt { get; set; }
        public List<int>? AssignedBranchIds { get; set; }
        public List<int>? AssignedRouteIds { get; set; }
    }
}
