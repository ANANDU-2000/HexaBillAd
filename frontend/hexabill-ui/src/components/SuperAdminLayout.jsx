import { useState, useRef, useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import RouteContent from './RouteContent'
import { useAuth } from '../hooks/useAuth'
import {
  LayoutDashboard,
  Building2,
  LogOut,
  User,
  ChevronDown,
  Menu,
  X,
  Shield,
  Activity,
  ClipboardList,
  AlertCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Bell,
  Sparkles,
  Inbox
} from 'lucide-react'
import Logo from './Logo'
import { connectionManager } from '../services/connectionManager'

const SuperAdminLayout = () => {
  const { user, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [showProfileDropdown, setShowProfileDropdown] = useState(false)
  const [showAlertDropdown, setShowAlertDropdown] = useState(false)
  const [alertSummary, setAlertSummary] = useState(null)
  const [backendUnavailable, setBackendUnavailable] = useState(() => !connectionManager.isConnected)
  const profileDropdownRef = useRef(null)
  const alertDropdownRef = useRef(null)

  useEffect(() => {
    const unsub = connectionManager.onStatusChange((connected) => setBackendUnavailable(!connected))
    setBackendUnavailable(!connectionManager.isConnected)
    return () => { if (unsub) unsub() }
  }, [])

  // UIX-006: while maintenance mode is on, every super admin page shows a banner.
  const [maintenanceOn, setMaintenanceOn] = useState(false)
  useEffect(() => {
    let cancelled = false
    const loadMaintenance = async () => {
      try {
        const { superAdminAPI } = await import('../services')
        const res = await superAdminAPI.getPlatformSettings()
        if (!cancelled) setMaintenanceOn(res?.data?.maintenanceMode === true)
      } catch {
        if (!cancelled) setMaintenanceOn(false)
      }
    }
    loadMaintenance()
    return () => { cancelled = true }
  }, [location.pathname])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (profileDropdownRef.current && !profileDropdownRef.current.contains(event.target)) {
        setShowProfileDropdown(false)
      }
      if (alertDropdownRef.current && !alertDropdownRef.current.contains(event.target)) {
        setShowAlertDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Fetch alert summary for bell (critical events). #49
  useEffect(() => {
    const fetchSummary = async () => {
      try {
        const { superAdminAPI } = await import('../services')
        const res = await superAdminAPI.getAlertSummary()
        if (res?.success && res != null) setAlertSummary(res?.data ?? res)
      } catch {
        setAlertSummary(null)
      }
    }
    fetchSummary()
    const interval = setInterval(fetchSummary, 60000)
    return () => clearInterval(interval)
  }, [])

  // Super Admin navigation – enterprise structure (Dashboard, Companies, Subscriptions, Audit Logs, Infrastructure, Settings)
  const navigation = [
    { name: 'Dashboard', color: '#007AFF', href: '/superadmin/dashboard', icon: LayoutDashboard },
    { name: 'Companies', color: '#AF52DE', href: '/superadmin/tenants', icon: Building2 },
    { name: 'Demo Requests', color: '#FF9500', href: '/superadmin/demo-requests', icon: Inbox },
    { name: 'Global Search', color: '#8E8E93', href: '/superadmin/search', icon: Search },
    { name: 'Audit Logs', color: '#8E8E93', href: '/superadmin/audit-logs', icon: ClipboardList },
    { name: 'Error Logs', color: '#FF3B30', href: '/superadmin/error-logs', icon: AlertCircle },
    { name: 'Infrastructure', color: '#30B0C7', href: '/superadmin/health', icon: Activity },
    { name: 'AI Control', color: '#5856D6', href: '/superadmin/ai', icon: Sparkles },
    { name: 'Settings', color: '#8E8E93', href: '/superadmin/settings', icon: Shield },
  ]

  useEffect(() => {
    const match = navigation.find((item) => location.pathname === item.href || location.pathname.startsWith(`${item.href}/`))
    const titlePrefix = match ? match.name : 'Platform'
    document.title = `${titlePrefix} · Admin Portal`
  }, [location.pathname])

  const isActive = (href) => location.pathname === href

  return (
    <div className="min-h-screen hb-clarity-bg">
      {/* Mobile Header - Premium Design */}
      <div className="lg:hidden fixed top-0 left-0 right-0 hb-frost hb-hairline-b text-neutral-900 z-50">
        <div className="flex items-center justify-between px-4 py-3">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setSidebarOpen(true)
            }}
            className="p-2.5 rounded-lg hover:bg-black/[0.05] active:bg-black/[0.08] transition-all duration-200 touch-manipulation"
            aria-label="Open menu"
          >
            <Menu className="h-6 w-6" />
          </button>
          <div className="flex-1 flex items-center justify-center gap-2 min-w-0">
            <Logo size="small" showText={false} className="shrink-0" />
            <span className="truncate text-[17px] font-semibold tracking-tight">HexaBill Platform</span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault()
              navigate('/superadmin/error-logs')
            }}
            className="relative p-2.5 rounded-lg hover:bg-black/[0.05] active:bg-black/[0.08] transition-all duration-200 touch-manipulation"
            aria-label="Alerts"
          >
            <Bell className="h-5 w-5" />
            {(alertSummary?.unresolvedCount ?? 0) > 0 && (
              <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 flex items-center justify-center text-micro font-bold text-white bg-red-500 rounded-full">
                {alertSummary.unresolvedCount > 99 ? '99+' : alertSummary.unresolvedCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault()
              navigate('/profile')
            }}
            className="p-2.5 rounded-lg hover:bg-black/[0.05] active:bg-black/[0.08] transition-all duration-200 touch-manipulation"
            aria-label="Profile"
          >
            <User className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-[60] lg:hidden"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-black/50 transition-opacity"
            onClick={() => setSidebarOpen(false)}
            onTouchEnd={() => setSidebarOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 w-80 max-w-[85vw] flex flex-col bg-[#F2F2F7] text-neutral-900 shadow-lg transform transition-transform duration-300 ease-in-out">
            <div className="flex h-16 items-center justify-between px-6 hb-hairline-b">
              <div className="flex items-center gap-3">
                <Logo size="default" showText={false} />
                <span className="text-lg font-bold">Platform Menu</span>
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="p-2 rounded-full hover:bg-black/[0.05] active:bg-black/[0.08] touch-manipulation transition-all duration-200"
              >
                <X className="h-6 w-6" />
              </button>
            </div>
            <nav className="flex-1 px-4 py-6 space-y-2 overflow-y-auto">
              {navigation.map((item) => {
                const Icon = item.icon
                return (
                  <Link
                    key={item.name}
                    to={item.href}
                    onClick={() => setSidebarOpen(false)}
                    className={`flex items-center px-3 py-3 text-[17px] font-medium rounded-[12px] touch-manipulation transition-all duration-200 ${isActive(item.href)
 ? 'bg-primary-600 font-semibold text-white'
 : 'text-neutral-900 hover:bg-black/[0.05] active:bg-black/[0.08]'
                      }`}
                  >
                    <span className={`hb-navtile mr-3 !h-7 !w-7 !rounded-[8px] ${isActive(item.href) ? 'hb-navtile-on' : ''}`} style={{ '--c': item.color }}><Icon className="h-4 w-4" strokeWidth={2.2} /></span>
                    {item.name}
                  </Link>
                )
              })}
            </nav>
            <div className="hb-hairline-t p-4 space-y-2">
              <Link
                to="/profile"
                onClick={() => setSidebarOpen(false)}
                className="flex items-center px-4 py-3 text-base font-semibold rounded-[12px] text-neutral-900 hover:bg-black/[0.05] active:bg-black/[0.08] touch-manipulation transition-all duration-200"
              >
                <User className="mr-4 h-5 w-5" />
                My Profile
              </Link>
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(false)
                  logout()
                }}
                className="flex items-center w-full px-4 py-3 text-base font-semibold text-error-fg hover:bg-error-bg rounded-[12px] touch-manipulation transition-all duration-200"
              >
                <LogOut className="mr-4 h-5 w-5" />
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop sidebar - Premium Blue Theme (collapsible) */}
      <div className={`hidden lg:fixed lg:inset-y-0 lg:flex lg:flex-col transition-all duration-300 ${sidebarCollapsed ? 'lg:w-20' : 'lg:w-60'}`}>
        <div data-side-nav className="flex flex-col flex-grow hb-frost-side hb-hairline-r text-neutral-900">
          {/* Logo Section + Toggle */}
          <div className={`flex items-center hb-hairline-b py-4 ${sidebarCollapsed ? 'flex-col gap-3 px-2' : 'justify-between px-4'}`}>
            <div className={`flex items-center overflow-hidden ${sidebarCollapsed ? 'justify-center' : 'flex-1 min-w-0'}`}>
              <Logo size="default" showText={false} className="flex-shrink-0" />
              {!sidebarCollapsed && (
                <div className="ml-3 min-w-0">
                  <h2 className="text-[17px] font-semibold tracking-tight truncate">HexaBill</h2>
                  <p className="text-xs text-neutral-500 truncate">Platform Admin</p>
                </div>
              )}
            </div>
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="p-2 rounded-full hover:bg-black/[0.05] text-neutral-500 hover:text-neutral-900 transition-all flex-shrink-0"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
            </button>
          </div>

          {/* Navigation */}
          <nav className="flex-1 px-2.5 py-4 space-y-1 overflow-y-auto">
            {navigation.map((item) => {
              const Icon = item.icon
              return (
                <Link
                  key={item.name}
                  to={item.href}
                  title={sidebarCollapsed ? item.name : undefined}
                  className={`group flex items-center rounded-[10px] transition-all duration-200 ${sidebarCollapsed ? 'px-3 py-2 justify-center' : 'px-3 py-2'
 } ${isActive(item.href)
 ? 'bg-primary-600 font-semibold text-white'
                      : 'text-neutral-900 hover:bg-black/[0.05]'
                    }`}
                >
                  <span className={`hb-navtile ${isActive(item.href) ? 'hb-navtile-on' : ''}`} style={{ '--c': item.color }}><Icon className="h-[62%] w-[62%]" strokeWidth={2.2} /></span>
                  {!sidebarCollapsed && <span className="ml-3 text-[14px]">{item.name}</span>}
                </Link>
              )
            })}
          </nav>

          {/* Logout Section */}
          <div className="hb-hairline-t p-2.5">
            <button
              onClick={logout}
              title={sidebarCollapsed ? 'Sign Out' : undefined}
              className={`flex items-center w-full text-[15px] font-medium text-error-fg hover:bg-error-bg rounded-[10px] transition-all duration-200 ${sidebarCollapsed ? 'px-3 py-3 justify-center' : 'px-4 py-3'
 }`}
            >
              <LogOut className="h-5 w-5 flex-shrink-0" />
              {!sidebarCollapsed && <span className="ml-3">Sign Out</span>}
            </button>
          </div>
        </div>
      </div>

      {/* Main content - full width, dynamic padding for sidebar */}
      <div className={`transition-all duration-300 ${sidebarCollapsed ? 'lg:pl-20' : 'lg:pl-60'}`}>
        {backendUnavailable && (
          <div className="flex items-center justify-center gap-2 px-4 py-2 bg-warning-bg border-b border-warning-border text-warning-fg text-sm text-left">
            <span className="font-medium">Service temporarily unavailable.</span>
            <span>Service is temporarily unavailable. Please try again in a moment or contact your administrator.</span>
          </div>
        )}
        {/* Top Header Bar - Premium Design */}
        <div className={`hidden lg:block fixed top-0 right-0 hb-frost hb-hairline-b z-30 transition-all duration-150 ${sidebarCollapsed ? 'left-20' : 'left-60'}`}>
          {/* Same quiet top bar as the company app: the page's own h1 names the page, so the bar holds only controls. */}
          <div className="flex h-14 items-center justify-between px-4 lg:px-6">
            <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-neutral-500">Platform administration</p>
            <div className="flex items-center gap-2 flex-shrink-0">
              {/* Error alert bell #49 */}
              <div className="relative" ref={alertDropdownRef}>
                <button
                  type="button"
                  onClick={() => setShowAlertDropdown(!showAlertDropdown)}
                  className="relative p-2.5 hover:bg-black/[0.05] rounded-full transition-all"
                  aria-label="Critical alerts"
                >
                  <Bell className="h-5 w-5 text-neutral-600" />
                  {(alertSummary?.unresolvedCount ?? 0) > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center text-xs font-bold text-white bg-red-500 rounded-full">
                      {alertSummary.unresolvedCount > 99 ? '99+' : alertSummary.unresolvedCount}
                    </span>
                  )}
                </button>
                {showAlertDropdown && (
                  <div className="absolute right-0 mt-2 w-80 hb-frost rounded-2xl shadow-lg py-2 z-50">
                    <div className="px-4 py-2 border-b border-neutral-100">
                      <p className="text-sm font-semibold text-neutral-900">Critical events</p>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        {alertSummary?.unresolvedCount ?? 0} unresolved · {(alertSummary?.last24hCount ?? 0)} in last 24h
                        {(alertSummary?.last1hCount ?? 0) > 0 && ` · ${alertSummary.last1hCount} in last 1h`}
                      </p>
                    </div>
                    {(alertSummary?.recent?.length ?? 0) > 0 && (
                      <div className="max-h-48 overflow-y-auto px-4 py-2 space-y-2">
                        {alertSummary.recent.map((r) => (
                          <div key={r.id} className="text-xs text-neutral-700 border-l-2 border-error-border pl-2 py-1">
                            <p className="truncate font-medium">{r.message || 'Error'}</p>
                            <p className="text-neutral-500">{r.tenantName ? `${r.tenantName}` : 'Platform'} · {r.createdAt ? new Date(r.createdAt).toLocaleString() : ''}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <Link
                      to="/superadmin/error-logs"
                      onClick={() => setShowAlertDropdown(false)}
                      className="block px-4 py-3 text-sm font-medium text-primary-600 hover:bg-primary-50"
                    >
                      View Error Logs →
                    </Link>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 rounded-full bg-black/[0.05] px-2.5 py-1 text-neutral-700">
                <Shield className="h-3.5 w-3.5" aria-hidden />
                <span className="text-[12.5px] font-medium">System admin</span>
              </div>

              {/* Profile Dropdown */}
              <div className="relative" ref={profileDropdownRef}>
                <button
                  onClick={() => setShowProfileDropdown(!showProfileDropdown)}
                  className="flex items-center gap-1.5 rounded-full p-1 transition-colors duration-150 hover:bg-black/[0.05]"
                >
                  <span className="sr-only">{user?.name || 'Admin'}, account menu</span>
                  <div className="h-8 w-8 rounded-full bg-gradient-to-b from-neutral-400 to-neutral-500 flex items-center justify-center">
                    <User className="h-5 w-5 text-white" />
                  </div>
                  <ChevronDown className={`h-4 w-4 text-neutral-600 transition-transform duration-200 ${showProfileDropdown ? 'rotate-180' : ''}`} />
                </button>

                {showProfileDropdown && (
                  <div className="absolute right-0 mt-2 w-64 hb-frost rounded-2xl shadow-lg py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-200">
                    <div className="px-4 py-2 border-b border-black/[0.06]">
                      <p className="text-sm font-semibold text-neutral-900">{user?.name}</p>
                      <p className="text-xs text-primary-600">Super Admin</p>
                    </div>
                    <button
                      onClick={() => {
                        navigate('/profile')
                        setShowProfileDropdown(false)
                      }}
                      className="w-full px-4 py-3 text-left text-sm text-neutral-700 hover:bg-neutral-50 flex items-center transition-colors"
                    >
                      <User className="h-4 w-4 mr-3 text-neutral-500" />
                      My Profile
                    </button>
                    <div className="border-t border-neutral-200 my-1"></div>
                    <button
                      onClick={() => {
                        logout()
                        setShowProfileDropdown(false)
                      }}
                      className="w-full px-4 py-3 text-left text-sm text-error-fg hover:bg-error-bg flex items-center transition-colors"
                    >
                      <LogOut className="h-4 w-4 mr-3" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        {/* Page content - use full available width */}
        <main id="main-content" className="flex-1 pb-6 pt-[72px] lg:pt-14 min-w-0">
          <div className="py-1 sm:py-2 lg:py-5">
            <div className="w-full px-4 sm:px-6 lg:px-8">
          {maintenanceOn && (
            <p role="status" className="mb-4 p-3 text-sm font-medium text-warning-fg bg-warning-bg border border-warning-border rounded-lg">
              Maintenance mode is on. Tenant users see the maintenance screen. Turn it off in Platform Settings, Security.
            </p>
          )}
          <RouteContent />
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

export default SuperAdminLayout
