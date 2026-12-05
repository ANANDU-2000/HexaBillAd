/*
Purpose: Users controller for Admin to manage users (Staff and Admin)
Author: AI Assistant
Date: 2024
*/
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HexaBill.Api.Modules.Users;
using HexaBill.Api.Models;
using HexaBill.Api.Data;
using HexaBill.Api.Modules.Auth;
using HexaBill.Api.Modules.Subscription;
using Microsoft.Extensions.Caching.Memory;

namespace HexaBill.Api.Modules.Users
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class UsersController : TenantScopedController // MULTI-TENANT: Owner-scoped user management
    {
        private readonly IAuthService _authService;
        private readonly AppDbContext _context;
        private readonly ISubscriptionService _subscriptions;
        private readonly ILogger<UsersController> _logger;
        private readonly IMemoryCache? _cache;

        public UsersController(IAuthService authService, AppDbContext context, ISubscriptionService subscriptions, ILogger<UsersController> logger, IMemoryCache? cache = null)
        {
            _authService = authService;
            _context = context;
            _subscriptions = subscriptions;
            _logger = logger;
            _cache = cache;
        }

        // P1-02: only an Owner (or platform SystemAdmin) may act on an Owner account or grant the Owner role.
        // Job title is never consulted: rights come from Role alone.
        private bool ActorIsOwner => User.IsInRole("Owner") || User.IsInRole("SystemAdmin");

        private int? ActorUserId =>
            int.TryParse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value, out var id) ? id : null;

        private ObjectResult OwnerOnly<T>(string message) =>
            StatusCode(StatusCodes.Status403Forbidden, new ApiResponse<T> { Success = false, Message = message });

        private static string? CleanJobTitle(string? value) =>
            string.IsNullOrWhiteSpace(value) ? null : value.Trim();

        /// <summary>Signs the user out everywhere: the per-request check compares the token's session version.</summary>
        private void RevokeSessions(User user)
        {
            user.SessionVersion++;
        }

        private async Task<bool> IsLastActiveOwnerAsync(User user, int tenantId) =>
            user.Role == UserRole.Owner && user.IsActive &&
            await _context.Users.CountAsync(u => u.TenantId == tenantId && u.Role == UserRole.Owner && u.IsActive) <= 1;

        private async Task AuditAsync(int tenantId, string action, string details)
        {
            if (ActorUserId is not int actor) return;
            try
            {
                _context.AuditLogs.Add(new AuditLog
                {
                    UserId = actor, OwnerId = tenantId, TenantId = tenantId, Action = action, Details = details, CreatedAt = DateTime.UtcNow
                });
                await _context.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Audit log failed ({Action})", action);
            }
        }

        // GET: api/users - Get all users (Admin and Owner)
        [HttpGet]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<PagedResponse<UserDto>>>> GetUsers(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 50,
            [FromQuery] string? search = null,
            [FromQuery] string? role = null)
        {
            try
            {
                // CRITICAL FIX: Filter users by owner_id for multi-tenant isolation
                var tenantId = CurrentTenantId;
                var query = _context.Users
                    .Where(u => u.TenantId == tenantId); // SECURITY: Only show users belonging to current owner

                // Filter by role
                if (!string.IsNullOrEmpty(role) && Enum.TryParse<UserRole>(role, true, out var roleEnum))
                {
                    query = query.Where(u => u.Role == roleEnum);
                }

                // Search filter
                if (!string.IsNullOrEmpty(search))
                {
                    query = query.Where(u => 
                        u.Name.Contains(search) || 
                        u.Email.Contains(search) ||
                        (u.Phone != null && u.Phone.Contains(search)));
                }

                var totalCount = await query.CountAsync();
                var users = await query
                    .OrderBy(u => u.Name)
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .Select(u => new UserDto
                    {
                        Id = u.Id,
                        Name = u.Name,
                        Email = u.Email,
                        Role = u.Role.ToString(),
                        JobTitle = u.JobTitle,
                        IsActive = u.IsActive,
                        Phone = u.Phone,
                        DashboardPermissions = u.DashboardPermissions,
                        PageAccess = u.PageAccess,
                        CreatedAt = u.CreatedAt,
                        LastLoginAt = u.LastLoginAt,
                        LastActiveAt = u.LastActiveAt,
                        AssignedBranchIds = _context.BranchStaff.Where(bs => bs.UserId == u.Id).Select(bs => bs.BranchId).ToList(),
                        AssignedRouteIds = _context.RouteStaff.Where(rs => rs.UserId == u.Id).Select(rs => rs.RouteId).ToList()
                    })
                    .ToListAsync();

                return Ok(new ApiResponse<PagedResponse<UserDto>>
                {
                    Success = true,
                    Message = "Users retrieved successfully",
                    Data = new PagedResponse<UserDto>
                    {
                        Items = users,
                        TotalCount = totalCount,
                        Page = page,
                        PageSize = pageSize,
                        TotalPages = (int)Math.Ceiling((double)totalCount / pageSize)
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<PagedResponse<UserDto>>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        // PATCH: api/users/me/ping - Update current user's LastActiveAt for staff online indicator (Phase 6)
        [HttpPatch("me/ping")]
        public async Task<ActionResult<ApiResponse<object>>> PingMe()
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<object> { Success = false, Message = "Invalid user" });
                }
                var user = await _context.Users.FindAsync(userId);
                if (user == null)
                {
                    // Avoid 404 when token valid but user row missing (e.g. seed mismatch); ping is best-effort
                    return Ok(new ApiResponse<object> { Success = true, Data = new { lastActiveAt = (DateTime?)null } });
                }
                user.LastActiveAt = DateTime.UtcNow;
                await _context.SaveChangesAsync();
                return Ok(new ApiResponse<object> { Success = true, Data = new { lastActiveAt = user.LastActiveAt } });
            }
            catch (Exception ex)
            {
                // Presence heartbeat: best effort. A failed ping (e.g. SQLite write contention) must never
                // surface as an error toast on the page the cashier is working on.
                _logger.LogDebug(ex, "PingMe skipped (best effort)");
                return Ok(new ApiResponse<object> { Success = true, Data = new { lastActiveAt = (DateTime?)null } });
            }
        }

        // GET: api/users/me/assigned-routes - Returns current user's assigned routes (server-side truth for Staff)
        [HttpGet("me/assigned-routes")]
        public async Task<ActionResult<ApiResponse<object>>> GetMyAssignedRoutes()
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int userId))
                {
                    return Unauthorized(new ApiResponse<object> { Success = false, Message = "Invalid user" });
                }
                var tenantId = CurrentTenantId;
                if (tenantId <= 0)
                {
                    return Ok(new ApiResponse<object> { Success = true, Data = new { assignedRouteIds = Array.Empty<int>(), assignedBranchIds = Array.Empty<int>() } });
                }
                var (branchIds, routeIds) = await _authService.GetUserAssignmentsAsync(userId);
                // Include routes where user is AssignedStaffId
                var assignedStaffRouteIds = await _context.Routes
                    .Where(r => r.TenantId == tenantId && r.AssignedStaffId == userId)
                    .Select(r => r.Id)
                    .ToListAsync();
                var allRouteIds = routeIds.Union(assignedStaffRouteIds).Distinct().ToList();
                return Ok(new ApiResponse<object>
                {
                    Success = true,
                    Data = new { assignedRouteIds = allRouteIds, assignedBranchIds = branchIds }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<object> { Success = false, Message = ex.Message });
            }
        }

        // GET: api/users/{id} - Get user by ID (Admin and Owner)
        [HttpGet("{id}")]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<UserDto>>> GetUser(int id)
        {
            try
            {
                // CRITICAL FIX: Filter user by owner_id for multi-tenant isolation
                var tenantId = CurrentTenantId;
                var user = await _context.Users
                    .Where(u => u.Id == id && u.TenantId == tenantId) // SECURITY: Only access users belonging to current owner
                    .Select(u => new UserDto
                    {
                        Id = u.Id,
                        Name = u.Name,
                        Email = u.Email,
                        Role = u.Role.ToString(),
                        JobTitle = u.JobTitle,
                        IsActive = u.IsActive,
                        Phone = u.Phone,
                        DashboardPermissions = u.DashboardPermissions,
                        PageAccess = u.PageAccess,
                        CreatedAt = u.CreatedAt,
                        LastLoginAt = u.LastLoginAt,
                        LastActiveAt = u.LastActiveAt,
                        AssignedBranchIds = _context.BranchStaff.Where(bs => bs.UserId == u.Id).Select(bs => bs.BranchId).ToList(),
                        AssignedRouteIds = _context.RouteStaff.Where(rs => rs.UserId == u.Id).Select(rs => rs.RouteId).ToList()
                    })
                    .FirstOrDefaultAsync();

                if (user == null)
                {
                    return NotFound(new ApiResponse<UserDto>
                    {
                        Success = false,
                        Message = "User not found"
                    });
                }

                return Ok(new ApiResponse<UserDto>
                {
                    Success = true,
                    Message = "User retrieved successfully",
                    Data = user
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<UserDto>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        // POST: api/users - Create new user (Admin and Owner can create Staff)
        [HttpPost]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<RegisterResponse>>> CreateUser([FromBody] CreateUserRequest request)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int currentUserId))
                {
                    return Unauthorized(new ApiResponse<RegisterResponse>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                // Validate role
                if (!Enum.TryParse<UserRole>(request.Role, true, out var role))
                {
                    return BadRequest(new ApiResponse<RegisterResponse>
                    {
                        Success = false,
                        Message = "Invalid role. Must be 'Admin' or 'Staff'"
                    });
                }
                if (role == UserRole.Owner && !ActorIsOwner)
                    return OwnerOnly<RegisterResponse>("Only an Owner can create another Owner.");

                if (CurrentTenantId > 0)
                {
                    var activeUsers = await _context.Users.CountAsync(u => u.TenantId == CurrentTenantId && u.IsActive);
                    if (!await _subscriptions.CheckLimitAsync(CurrentTenantId, "users", activeUsers))
                    {
                        return BadRequest(new ApiResponse<RegisterResponse>
                        {
                            Success = false,
                            Message = "Staff limit reached for this company. No new user was created."
                        });
                    }
                }

                // Convert to RegisterRequest
                var registerRequest = new RegisterRequest
                {
                    Name = request.Name,
                    Email = request.Email,
                    Password = request.Password,
                    Role = request.Role,
                    Phone = request.Phone,
                    DashboardPermissions = request.DashboardPermissions,
                    PageAccess = request.PageAccess
                };

                var result = await _authService.RegisterAsync(registerRequest, currentUserId, CurrentTenantId);

                var tenantId = CurrentTenantId;

                var jobTitle = CleanJobTitle(request.JobTitle);
                if (jobTitle != null)
                {
                    var createdUser = await _context.Users.FirstOrDefaultAsync(u => u.Id == result.UserId && u.TenantId == tenantId);
                    if (createdUser != null)
                    {
                        createdUser.JobTitle = jobTitle;
                        await _context.SaveChangesAsync();
                    }
                }

                // Assign branches and routes if provided (SECURITY: only IDs belonging to current tenant)
                if ((request.AssignedBranchIds != null && request.AssignedBranchIds.Any()) ||
                    (request.AssignedRouteIds != null && request.AssignedRouteIds.Any()))
                {
                    if (request.AssignedBranchIds != null)
                    {
                        var validBranchIds = await _context.Branches
                            .Where(b => request.AssignedBranchIds.Contains(b.Id) && b.TenantId == tenantId)
                            .Select(b => b.Id)
                            .ToListAsync();
                        foreach (var branchId in validBranchIds)
                        {
                            _context.BranchStaff.Add(new BranchStaff
                            {
                                UserId = result.UserId,
                                BranchId = branchId,
                                AssignedAt = DateTime.UtcNow
                            });
                        }
                    }

                    if (request.AssignedRouteIds != null)
                    {
                        var validRouteIds = await _context.Routes
                            .Where(r => request.AssignedRouteIds.Contains(r.Id) && r.TenantId == tenantId)
                            .Select(r => r.Id)
                            .ToListAsync();
                        foreach (var routeId in validRouteIds)
                        {
                            _context.RouteStaff.Add(new RouteStaff
                            {
                                UserId = result.UserId,
                                RouteId = routeId,
                                AssignedAt = DateTime.UtcNow
                            });
                        }
                    }

                    await _context.SaveChangesAsync();
                }

                return Ok(new ApiResponse<RegisterResponse>
                {
                    Success = true,
                    Message = "User created successfully",
                    Data = result
                });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new ApiResponse<RegisterResponse>
                {
                    Success = false,
                    Message = ex.Message
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<RegisterResponse>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        // PUT: api/users/{id} - Update user (Admin and Owner)
        [HttpPut("{id}")]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<UserDto>>> UpdateUser(int id, [FromBody] UpdateUserRequest? request)
        {
            if (request == null)
            {
                return BadRequest(new ApiResponse<UserDto> { Success = false, Message = "Request body is required" });
            }
            try
            {
                var tenantId = CurrentTenantId;
                var user = await _context.Users
                    .FirstOrDefaultAsync(u => u.Id == id && u.TenantId == tenantId); // SECURITY: Only update users belonging to current owner
                if (user == null)
                {
                    return NotFound(new ApiResponse<UserDto>
                    {
                        Success = false,
                        Message = "User not found"
                    });
                }

                if (user.Role == UserRole.Owner && !ActorIsOwner)
                    return OwnerOnly<UserDto>("Only an Owner can change an Owner's account.");

                // Validate a role change before touching anything.
                UserRole? roleChange = null;
                if (!string.IsNullOrEmpty(request.Role))
                {
                    if (!Enum.TryParse<UserRole>(request.Role, true, out var newRole))
                    {
                        return BadRequest(new ApiResponse<UserDto>
                        {
                            Success = false,
                            Message = "Invalid role. Must be 'Owner', 'Admin', or 'Staff'"
                        });
                    }
                    if (newRole != user.Role)
                    {
                        if (newRole == UserRole.Owner && !ActorIsOwner)
                            return OwnerOnly<UserDto>("Only an Owner can grant the Owner role.");
                        if (await IsLastActiveOwnerAsync(user, tenantId))
                            return BadRequest(new ApiResponse<UserDto> { Success = false, Message = "This is the company's only active Owner. Make someone else an Owner first." });
                        roleChange = newRole;
                    }
                }

                // Update fields
                if (!string.IsNullOrEmpty(request.Name))
                {
                    user.Name = request.Name.Trim();
                }

                if (!string.IsNullOrEmpty(request.Phone))
                {
                    user.Phone = request.Phone.Trim();
                }

                if (request.JobTitle != null)
                {
                    user.JobTitle = CleanJobTitle(request.JobTitle);
                }

                var previousRole = user.Role;
                if (roleChange is UserRole changedRole)
                {
                    // P1-02: the role lives in the sign-in token, so a role change must sign the user out everywhere.
                    user.Role = changedRole;
                    RevokeSessions(user);
                }

                // Update DashboardPermissions if provided
                if (request.DashboardPermissions != null)
                {
                    user.DashboardPermissions = string.IsNullOrWhiteSpace(request.DashboardPermissions) ? null : request.DashboardPermissions;
                }

                // Update PageAccess if provided
                if (request.PageAccess != null)
                {
                    user.PageAccess = string.IsNullOrWhiteSpace(request.PageAccess) ? null : request.PageAccess;
                }

                await _context.SaveChangesAsync();
                if (roleChange != null)
                {
                    _cache?.Remove($"user_session_{user.Id}");
                    await AuditAsync(tenantId, "User Role Changed", $"{user.Email}: {previousRole} -> {user.Role}; sessions revoked");
                }

                // Update assignments (SECURITY: only IDs belonging to current tenant). Empty list = clear all.
                if (request.AssignedBranchIds != null)
                {
                    var branchIds = request.AssignedBranchIds.Where(x => x > 0).ToList();
                    var validBranchIds = branchIds.Count > 0
                        ? await _context.Branches
                            .Where(b => branchIds.Contains(b.Id) && b.TenantId == tenantId)
                            .Select(b => b.Id)
                            .ToListAsync()
                        : new List<int>();
                    var existing = await _context.BranchStaff.Where(bs => bs.UserId == id).ToListAsync();
                    _context.BranchStaff.RemoveRange(existing);
                    foreach (var branchId in validBranchIds)
                    {
                        _context.BranchStaff.Add(new BranchStaff
                        {
                            UserId = id,
                            BranchId = branchId,
                            AssignedAt = DateTime.UtcNow
                        });
                    }
                    await _context.SaveChangesAsync();
                }

                if (request.AssignedRouteIds != null)
                {
                    var routeIds = request.AssignedRouteIds.Where(x => x > 0).ToList();
                    var validRouteIds = routeIds.Count > 0
                        ? await _context.Routes
                            .Where(r => routeIds.Contains(r.Id) && r.TenantId == tenantId)
                            .Select(r => r.Id)
                            .ToListAsync()
                        : new List<int>();
                    var existingRaw = await _context.RouteStaff.Where(rs => rs.UserId == id).ToListAsync();
                    _context.RouteStaff.RemoveRange(existingRaw);
                    foreach (var routeId in validRouteIds)
                    {
                        _context.RouteStaff.Add(new RouteStaff
                        {
                            UserId = id,
                            RouteId = routeId,
                            AssignedAt = DateTime.UtcNow
                        });
                    }
                    await _context.SaveChangesAsync();
                }

                // Create audit log (OwnerId required by schema)
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim != null && int.TryParse(userIdClaim.Value, out int currentUserId))
                {
                    try
                    {
                        _context.AuditLogs.Add(new AuditLog
                        {
                            UserId = currentUserId,
                            OwnerId = tenantId,
                            TenantId = tenantId,
                            Action = "User Updated",
                            Details = $"Updated user: {user.Email}",
                            CreatedAt = DateTime.UtcNow
                        });
                        await _context.SaveChangesAsync();
                    }
                    catch (Exception auditEx)
                    {
                        _logger.LogWarning(auditEx, "Audit log failed (user update) for user id={UserId}", id);
                    }
                }

                var userDto = new UserDto
                {
                    Id = user.Id,
                    Name = user.Name,
                    Email = user.Email,
                    Role = user.Role.ToString(),
                    JobTitle = user.JobTitle,
                    IsActive = user.IsActive,
                    Phone = user.Phone,
                    DashboardPermissions = user.DashboardPermissions,
                    PageAccess = user.PageAccess,
                    CreatedAt = user.CreatedAt,
                    LastLoginAt = user.LastLoginAt,
                    LastActiveAt = user.LastActiveAt,
                    AssignedBranchIds = await _context.BranchStaff.Where(bs => bs.UserId == user.Id).Select(bs => bs.BranchId).ToListAsync(),
                    AssignedRouteIds = await _context.RouteStaff.Where(rs => rs.UserId == user.Id).Select(rs => rs.RouteId).ToListAsync()
                };

                return Ok(new ApiResponse<UserDto>
                {
                    Success = true,
                    Message = "User updated successfully",
                    Data = userDto
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "UpdateUser failed for id={Id}", id);
                var errMsg = ex.InnerException?.Message ?? ex.Message;
                return StatusCode(500, new ApiResponse<UserDto>
                {
                    Success = false,
                    Message = errMsg,
                    Errors = new List<string> { errMsg }
                });
            }
        }

        // PATCH: api/users/{id}/status - P1-02: enable or disable sign-in. Disabling signs the user out everywhere.
        [HttpPatch("{id}/status")]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<UserDto>>> SetUserStatus(int id, [FromBody] SetUserStatusRequest? request)
        {
            if (request == null)
                return BadRequest(new ApiResponse<UserDto> { Success = false, Message = "Request body is required" });

            var tenantId = CurrentTenantId;
            var user = await _context.Users.FirstOrDefaultAsync(u => u.Id == id && u.TenantId == tenantId);
            if (user == null)
                return NotFound(new ApiResponse<UserDto> { Success = false, Message = "User not found" });
            if (ActorUserId == user.Id)
                return BadRequest(new ApiResponse<UserDto> { Success = false, Message = "You cannot disable or re-enable your own account." });
            if (user.Role == UserRole.Owner && !ActorIsOwner)
                return OwnerOnly<UserDto>("Only an Owner can disable or re-enable an Owner.");

            if (user.IsActive != request.IsActive)
            {
                if (!request.IsActive && await IsLastActiveOwnerAsync(user, tenantId))
                    return BadRequest(new ApiResponse<UserDto> { Success = false, Message = "This is the company's only active Owner and cannot be disabled." });
                if (request.IsActive && tenantId > 0)
                {
                    var activeUsers = await _context.Users.CountAsync(u => u.TenantId == tenantId && u.IsActive);
                    if (!await _subscriptions.CheckLimitAsync(tenantId, "users", activeUsers))
                        return BadRequest(new ApiResponse<UserDto> { Success = false, Message = "User limit reached for this company's plan. Disable another user first." });
                }

                user.IsActive = request.IsActive;
                if (!request.IsActive) RevokeSessions(user);
                await _context.SaveChangesAsync();
                _cache?.Remove($"user_session_{user.Id}");
                await AuditAsync(tenantId, request.IsActive ? "User Enabled" : "User Disabled",
                    $"{user.Email} {(request.IsActive ? "can sign in again" : "disabled; sessions revoked")}");
            }

            return Ok(new ApiResponse<UserDto>
            {
                Success = true,
                Message = request.IsActive ? "User can sign in" : "User disabled and signed out",
                Data = new UserDto
                {
                    Id = user.Id, Name = user.Name, Email = user.Email, Role = user.Role.ToString(), JobTitle = user.JobTitle,
                    IsActive = user.IsActive, Phone = user.Phone, CreatedAt = user.CreatedAt, LastLoginAt = user.LastLoginAt, LastActiveAt = user.LastActiveAt,
                }
            });
        }

        // PUT: api/users/{id}/reset-password - Reset user password (Admin and Owner)
        [HttpPut("{id}/reset-password")]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<bool>>> ResetPassword(int id, [FromBody] ResetPasswordRequest request)
        {
            try
            {
                // CRITICAL FIX: Filter by owner_id for multi-tenant isolation
                var tenantId = CurrentTenantId;
                var user = await _context.Users
                    .FirstOrDefaultAsync(u => u.Id == id && u.TenantId == tenantId); // SECURITY: Only reset password for users belonging to current owner
                if (user == null)
                {
                    return NotFound(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "User not found"
                    });
                }
                if (user.Role == UserRole.Owner && !ActorIsOwner)
                    return OwnerOnly<bool>("Only an Owner can reset an Owner's password.");

                // Hash new password
                user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
                user.SessionVersion++;
                await _context.SaveChangesAsync();
                _cache?.Remove($"user_session_{user.Id}");

                // Create audit log
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim != null && int.TryParse(userIdClaim.Value, out int currentUserId))
                {
                    var auditLog = new AuditLog
                    {
                        UserId = currentUserId,
                        TenantId = tenantId,
                        Action = "Password Reset",
                        Details = $"Password reset for user: {user.Email}",
                        CreatedAt = DateTime.UtcNow
                    };
                    _context.AuditLogs.Add(auditLog);
                    await _context.SaveChangesAsync();
                }

                return Ok(new ApiResponse<bool>
                {
                    Success = true,
                    Message = "Password reset successfully",
                    Data = true
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<bool>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }

        // DELETE: api/users/{id} - Delete user (Admin and Owner)
        [HttpDelete("{id}")]
        [Authorize(Roles = "Admin,Owner,SystemAdmin")]
        public async Task<ActionResult<ApiResponse<bool>>> DeleteUser(int id)
        {
            try
            {
                var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
                if (userIdClaim == null || !int.TryParse(userIdClaim.Value, out int currentUserId))
                {
                    return Unauthorized(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "Invalid user"
                    });
                }

                // Prevent deleting yourself
                if (id == currentUserId)
                {
                    return BadRequest(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "You cannot delete your own account"
                    });
                }

                // CRITICAL FIX: Filter by owner_id for multi-tenant isolation
                var tenantId = CurrentTenantId;
                var user = await _context.Users
                    .FirstOrDefaultAsync(u => u.Id == id && u.TenantId == tenantId); // SECURITY: Only delete users belonging to current owner
                if (user == null)
                {
                    return NotFound(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "User not found"
                    });
                }
                if (user.Role == UserRole.Owner && !ActorIsOwner)
                    return OwnerOnly<bool>("Only an Owner can delete an Owner.");
                if (await IsLastActiveOwnerAsync(user, tenantId))
                    return BadRequest(new ApiResponse<bool> { Success = false, Message = "This is the company's only active Owner and cannot be deleted." });

                // Check if user has any associated records (sales, etc.) - CRITICAL: filter by tenant for data isolation
                var hasSales = await _context.Sales.AnyAsync(s => s.TenantId == tenantId && (s.CreatedBy == id || s.LastModifiedBy == id));
                if (hasSales)
                {
                    return BadRequest(new ApiResponse<bool>
                    {
                        Success = false,
                        Message = "Cannot delete user with associated transactions. Consider deactivating instead."
                    });
                }

                _context.Users.Remove(user);
                await _context.SaveChangesAsync();
                _cache?.Remove($"user_session_{id}");

                // Create audit log
                var auditLog = new AuditLog
                {
                    UserId = currentUserId,
                    TenantId = tenantId,
                    Action = "User Deleted",
                    Details = $"Deleted user: {user.Email}",
                    CreatedAt = DateTime.UtcNow
                };
                _context.AuditLogs.Add(auditLog);
                await _context.SaveChangesAsync();

                return Ok(new ApiResponse<bool>
                {
                    Success = true,
                    Message = "User deleted successfully",
                    Data = true
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new ApiResponse<bool>
                {
                    Success = false,
                    Message = "An error occurred",
                    Errors = new List<string> { ex.Message }
                });
            }
        }
    }
}

