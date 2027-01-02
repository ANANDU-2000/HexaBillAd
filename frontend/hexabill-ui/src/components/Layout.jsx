import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react'
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import RouteContent from './RouteContent'
import { useAuth } from '../hooks/useAuth'
import {
  Settings,
  LogOut,
  User,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Menu,
  HelpCircle,
  Keyboard,
 
  Search, Sparkles, ArrowLeft, X
} from 'lucide-react'
import BottomNav from './BottomNav'
import MoreMenuSheet from './mobile/MoreMenuSheet'
import { QuickCreateSheet, QuickCreateMenu } from './QuickCreate'
import { useKeyboardOpen, useOverlayOpen } from '../hooks/useShellChrome'
import { shouldShowBottomNav } from '../navigation/quickCreate'
import Logo from './Logo'
import CommandPalette from './CommandPalette'
// Assistant chunk is large and only needed once the user opens it: keep it out of the entry bundle.
const AssistantPanel = lazy(() => import('../features/assistant/AssistantPanel'))
import { isAssistantEnabled } from '../features/assistant/assistantDraft'
import ShortcutHelp from './ShortcutHelp'
import AlertNotifications from './AlertNotifications'
import ThemeSwitch from './ui/ThemeSwitch'
import CloudHostingCostReminder from './CloudHostingCostReminder'
import { SubscriptionGraceBanner } from './SubscriptionGraceBanner'
import { connectionManager } from '../services/connectionManager'
import { isAdminOrOwner } from '../utils/roles'
import { isSystemAdmin } from '../utils/superAdmin'  // Super Admin checking
import { useBranding } from '../tenant/TenantBrandingContext'
import { visibleSidebar, isItemActive, MORE_MENU_GROUPS } from '../navigation/moreMenuConfig'
import NavTile from './ui/NavTile'
import { scheduler } from '../services/scheduler'

// One width drives the rail, the content padding and the top-bar offset, so the three can never drift apart.
const NAV_RAIL_PX = 64
const NAV_TABLET_RAIL_PX = 84
const NAV_EXPANDED_PX = 236

const SHELL_NO_BACK = new Set(['/', '/login', '/more', ...MORE_MENU_GROUPS.flatMap((g) => g.items.map((i) => i.href))])
// Detail and editor pages draw their own labelled back link at the top of the page.
const OWN_BACK_LINK = /^\/(quotations|agreements|salary-certificates)\/(new|\d+)(\/|$)|^\/returns\/create|^\/(customers|products|suppliers|branches|routes|delivery-notes)\/[^/]+\/?$/

// Billing History and POS keep the layout staff already know.
const MERGED_LIST_ROUTES = new Set([
  '/customers', '/payments', '/sales-ledger', '/purchases', '/expenses', '/products', '/suppliers', '/quotations',
  '/delivery-notes', '/pricelist', '/stock-adjustments', '/users', '/audit', '/agreements', '/salary-certificates', '/branches',
  '/ledger', '/reports', '/daily-close', '/vat-return', '/settings', '/worksheet', '/documents', '/profit-history', '/backup',
  '/profile', '/help', '/feedback',
])

const Layout = () => {
  const { user, logout, impersonatedTenantId, stopImpersonation } = useAuth()
  const { companyName } = useBranding()
  const location = useLocation()
  const navigationType = useNavigationType()
  const navigate = useNavigate()
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    // v3 key: values saved by the icon-rail redesign are ignored once, so everyone lands on the labelled menu.
    // Users can still collapse it deliberately; the choice is remembered under the new key.
    try {
      const saved = localStorage.getItem('sidebar_collapsed_v3')
      localStorage.removeItem('sidebar_collapsed'); localStorage.removeItem('sidebar_collapsed_v2')
      if (saved === null) return typeof window !== 'undefined' && window.innerWidth < 1024
      return saved === 'true'
    } catch { return false }
  })
  const [groupOpen, setGroupOpen] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sidebar_groups') || '{}')
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
    } catch {
      return {}
    }
  })
  const [isDesktopNav, setIsDesktopNav] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
  )
  // From 768px (portrait tablets) a labelled side rail replaces the bottom bar, so there is only one set of tabs.
  const [isRailWidth, setIsRailWidth] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const on = () => setIsRailWidth(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  // Below 1280 the sidebar is a drawer opened from the header menu button (tablet) or the More tab (phone).
  const [sidebarDrawerOpen, setSidebarDrawerOpen] = useState(false)
  const closeSidebarDrawer = useCallback(() => setSidebarDrawerOpen(false), [])
  useEffect(() => { setSidebarDrawerOpen(false) }, [location.pathname])
  // Tablet portrait/landscape (<1024px): the rail shows a short text label under every icon (older users cannot decode icons alone).
  const [isTabletWidth, setIsTabletWidth] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)')
    const on = () => setIsTabletWidth(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  // POS needs the whole width: below 1280px its side menu is hidden (focus mode). Phones (<640px) own the bottom bar.
  const [isNarrowPos, setIsNarrowPos] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 1279px)').matches)
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1279px)')
    const onNarrow = () => setIsNarrowPos(narrow.matches)
    narrow.addEventListener('change', onNarrow)
    return () => narrow.removeEventListener('change', onNarrow)
  }, [])
  const [showProfileDropdown, setShowProfileDropdown] = useState(false)
  // Clarity: pages show their own large title, so the top bar title fades in only after the page scrolls (iOS large-title pattern).
  const [shellScrolled, setShellScrolled] = useState(false)
  // The page is the scroller. The top bar stays put and takes over the title once the large one scrolls away.
  useEffect(() => {
    // Where the title row shares the top line, the bar needs its background as soon as anything moves under it.
    // Phones keep the large-title timing.
    const merged = location.pathname === '/dashboard' || MERGED_LIST_ROUTES.has(location.pathname)
    const onScroll = () => setShellScrolled(window.scrollY > (merged && window.innerWidth >= 768 ? 4 : 56))
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [location.pathname])
  // Sticky toolbars sit right under the top bar, so take its real height (it differs by screen size and notch).
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined
    const bars = [...document.querySelectorAll('[data-shell-header]')]
    const root = document.documentElement
    // Pages that share the top line leave room for the account buttons.
    const actions = document.querySelector('[data-shell-actions]')
    const measure = () => {
      const bar = bars.find((b) => b.offsetHeight)
      root.style.setProperty('--hb-top', `${bar ? bar.getBoundingClientRect().height : 0}px`)
      root.style.setProperty('--hb-actions-w', `${actions?.offsetWidth || 0}px`)
    }
    const observer = new ResizeObserver(measure)
    bars.forEach((b) => observer.observe(b))
    if (actions) observer.observe(actions)
    measure()
    return () => { observer.disconnect(); root.style.removeProperty('--hb-top'); root.style.removeProperty('--hb-actions-w') }
  }, [location.pathname])
  // A new page starts at its top; going back keeps the browser's own position.
  useEffect(() => { if (navigationType !== 'POP') window.scrollTo(0, 0) }, [location.pathname]) // eslint-disable-line react-hooks/exhaustive-deps
  // POS and Billing History keep their original density (owner decision: staff already use them), so they keep the 14px desktop root.
  useEffect(() => {
    const onPos = location.pathname === '/pos' || location.pathname.startsWith('/billing-history')
    document.documentElement.classList.toggle('hb-compact-root', onPos)
    return () => document.documentElement.classList.remove('hb-compact-root')
  }, [location.pathname])
  const [moreOpen, setMoreOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  // Mount the lazy assistant chunk on first open, then keep it mounted so chat state survives closing.
  const assistantEverOpenedRef = useRef(false)
  if (assistantOpen) assistantEverOpenedRef.current = true
  // On by default; off with VITE_ENABLE_ASSISTANT=false, localStorage hexabill.assistant=0, or for a platform administrator.
  const assistantEnabled = isAssistantEnabled(import.meta.env, undefined, { platformAdmin: isSystemAdmin(user) })
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [navTip, setNavTip] = useState(null)
  const closeMore = useCallback(() => setMoreOpen(false), [])
  const [createOpen, setCreateOpen] = useState(false)
  const keyboardOpen = useKeyboardOpen()
  const overlayOpen = useOverlayOpen()
  const [backendUnavailable, setBackendUnavailable] = useState(() => !connectionManager.isConnected)

  useEffect(() => {
    const unsub = connectionManager.onStatusChange((connected) => setBackendUnavailable(!connected))
    setBackendUnavailable(!connectionManager.isConnected)
    return () => { if (unsub) unsub() }
  }, [])

  // Phase 6: Ping to update LastActiveAt for staff online indicator (when app is in foreground)
  useEffect(() => {
    if (!user?.id) return
    const ping = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        import('../services').then(({ usersAPI }) => usersAPI.pingMe().catch(() => {}))
      }
    }
    ping()
    // P-02: one scheduler (pauses when hidden/offline/modal/typing, jitter, backoff).
    return scheduler.register('presence-ping', ping, { intervalMs: 180000 })
  }, [user?.id])

  const toggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const newState = !prev
      try { localStorage.setItem('sidebar_collapsed_v3', String(newState)) } catch { /* Keep the preference in memory. */ }
      return newState
    })
  }, [])

  useEffect(() => {
    closeMore()
  }, [location.pathname, closeMore])

  useEffect(() => {
    // Full-width bottom nav + slide-over drawer below 1024px so vertical portrait tablets get zero clipped rail and zero double scrollbars.
    const media = window.matchMedia('(min-width: 1024px)')
    const onChange = () => setIsDesktopNav(media.matches)
    onChange()
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName?.toLowerCase()
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || !!e.target?.isContentEditable
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape') setShowProfileDropdown(false)
      // Ctrl/Cmd+K works from inside fields too: it is the app's search, not text editing.
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((open) => !open)
        return
      }
      if (typing || e.altKey) return
      if (mod && e.key === '\\') {
        e.preventDefault()
        toggleSidebar()
        return
      }
      if (mod) return
      if (e.key === '?') {
        e.preventDefault()
        setShortcutsOpen(true)
      } else if (e.key === '/') {
        const main = document.getElementById('main-content')
        const field = main?.querySelector('input[type="search"], input[placeholder*="Search" i], input[placeholder*="search" i]')
        if (field && field.offsetParent !== null) {
          e.preventDefault()
          field.focus()
          field.select?.()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [toggleSidebar])
  const profileDropdownRef = useRef(null)

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (profileDropdownRef.current && !profileDropdownRef.current.contains(event.target)) {
        setShowProfileDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Global keyboard shortcuts (work on any tenant page; skip when typing in inputs)
  useEffect(() => {
    const handleKeyDown = (e) => {
      const tag = e.target?.tagName?.toUpperCase()
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!e.target?.isContentEditable
      if (inInput) return

      if (e.ctrlKey || e.metaKey || e.altKey) return

      switch (e.key) {
        case 'F3':
          e.preventDefault()
          navigate('/pos')
          break
        case 'F4':
          e.preventDefault()
          if (isAdminOrOwner(user)) navigate('/purchases')
          break
        case 'F7':
          e.preventDefault()
          if (isAdminOrOwner(user)) navigate('/reports?tab=sales')
          break
        case 'F8':
          e.preventDefault()
          if (isAdminOrOwner(user)) navigate('/reports?tab=profit-loss')
          break
        case 'F9':
          e.preventDefault()
          if (isAdminOrOwner(user)) navigate('/reports?tab=outstanding')
          break
        case 'F10':
          e.preventDefault()
          navigate('/ledger')
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [user, navigate])

  // CRITICAL: SystemAdmin should ONLY see tenant navigation if they are impersonating
  const userIsSystemAdmin = isSystemAdmin(user)
  const selectedTenantId = impersonatedTenantId
  let selectedTenantName = null
  try { selectedTenantName = localStorage.getItem('selected_tenant_name') } catch { /* Optional display label. */ }

  // If SystemAdmin but NOT impersonating, redirect to SuperAdmin dashboard
  if (userIsSystemAdmin && !selectedTenantId) {
    return null // SystemAdmin should use SuperAdminLayout, not this Layout
  }

  const handleExitImpersonation = async () => {
    const tenantId = selectedTenantId
    const tenantName = selectedTenantName
    try {
      const { superAdminAPI } = await import('../services')
      await superAdminAPI.impersonateExit(tenantId || undefined, tenantName || undefined)
    } catch (_) { /* Audit logging failure should not block */ }
    stopImpersonation()
    try { localStorage.removeItem('selected_tenant_name') } catch { /* Exit must remain usable. */ }
    navigate('/superadmin/dashboard')
  }

  const navGroups = visibleSidebar(user, { isImpersonating: !!selectedTenantId })
  const posCompact = location.pathname === '/pos' && isNarrowPos
  const sidebarCollapsed = isSidebarCollapsed || posCompact
  // The drawer always shows labels: on a phone/tablet the rail icons alone are unreadable.
  // Clarity: tablets (640-1279px) keep a labelled icon rail on screen instead of hiding the menu in a drawer.
  const tabletRail = isRailWidth && isNarrowPos && !posCompact
  // POS below 1280px has no side menu, so it keeps the phone header under 1024px (that header holds the menu button).
  const railShell = isRailWidth && !posCompact
  const labelsVisible = sidebarDrawerOpen || (isDesktopNav && !sidebarCollapsed && !isNarrowPos)
  const railLabels = !labelsVisible && (isTabletWidth || tabletRail) && !posCompact
  const navWidthPx = (sidebarCollapsed || isNarrowPos) ? (railLabels ? NAV_TABLET_RAIL_PX : NAV_RAIL_PX) : NAV_EXPANDED_PX
  const isSlimRail = !labelsVisible && !railLabels

  const groupIsOpen = (group) => {
    if (!labelsVisible) return true
    const hasActive = group.items.some((item) => isItemActive(location.pathname, item))
    if (hasActive) return true
    if (group.defaultOpen) return groupOpen[group.id] !== false
    return groupOpen[group.id] === true
  }

  const toggleGroup = (group) => {
    setGroupOpen((prev) => {
      const openNow = group.defaultOpen ? prev[group.id] !== false : prev[group.id] === true
      const next = { ...prev, [group.id]: !openNow }
      try { localStorage.setItem('sidebar_groups', JSON.stringify(next)) } catch { /* Keep navigation usable without storage. */ }
      return next
    })
  }

  // Route title shown in the compact mobile header
  const PAGE_TITLES = {
    '/dashboard': 'Dashboard',
    '/products': 'Products',
    '/stock-adjustments': 'Stock Adjustments',
    '/pricelist': 'Price List',
    '/purchases': 'Purchases',
    '/suppliers': 'Suppliers',
    '/pos': 'New Bill',
    '/ledger': 'Customer Ledger',
    '/payments': 'Payments',
    '/expenses': 'Expenses',
    '/sales-ledger': 'Sales Ledger',
    '/billing-history': 'Billing History',
    '/quotations': 'Quotations',
    '/agreements': 'Agreements',
    '/salary-certificates': 'Salary Certificates',
    '/delivery-notes': 'Delivery Notes',
    '/reports': 'Reports',
    '/daily-close': 'Daily Close',
    '/vat-return': 'VAT Return',
    '/worksheet': 'Worksheet',
    '/branches': 'Branches & Routes',
    '/routes': 'Branches & Routes',
    '/my-routes': 'My Routes',
    '/route-map': 'Route Map',
    '/documents': 'Documents',
    '/customers': 'Customers',
    '/more': 'More',
    '/users': 'Users',
    '/settings': 'Settings',
    '/audit': 'Activity Log',
    '/backup': 'Backup & Restore',
    '/profile': 'Profile',
    '/help': 'Help & Support',
    '/feedback': 'Feedback',
    '/returns/create': 'Returns',
    '/profit-history': 'Profit History',
    '/pending-bills': 'Pending Bills',
    '/reports/outstanding': 'Outstanding Bills',
    '/legacy/invoices': 'Historical Invoices',
  }
  const getPageTitle = (pathname) => {
    // Exact list routes first, so /quotations reads "Quotations", not the detail-page "Quotation".
    if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname]
    if (pathname.startsWith('/products/')) return 'Product'
    if (pathname.startsWith('/suppliers/')) return 'Supplier'
    if (pathname.startsWith('/branches/')) return 'Branch'
    if (pathname.startsWith('/routes/') || pathname.startsWith('/my-routes/')) return 'Route'
    if (pathname.startsWith('/customers/')) return 'Customer'
    if (pathname.startsWith('/quotations')) return 'Quotation'
    if (pathname.startsWith('/agreements')) return 'Agreement'
    if (pathname.startsWith('/salary-certificates')) return 'Salary Certificate'
    if (pathname.startsWith('/delivery-notes')) return 'Delivery Note'
    if (pathname.startsWith('/billing-history/')) return 'Invoice'
    return PAGE_TITLES[pathname] || ''
  }
  const mobilePageTitle = getPageTitle(location.pathname)
  // On list pages the mobile top bar already names the page, so in-page <h1>s are visually hidden
  // below md (index.css). Detail pages keep theirs: the h1 carries the record name.
  const shellOwnsTitle = Boolean(PAGE_TITLES[location.pathname])

  // Global back control (phone + tablet top bars). Real history first; falls back to the parent route
  // so a page opened from a link or after a reload still has a way back.
  // A page reached from the sidebar has no back arrow: the sidebar is how you move between them, and a
  // history arrow there could jump anywhere. Editors and New return show their own labelled link
  // ("Back to quotations"), so the shell arrow would be a second back control doing the same job.
  const showShellBack = !SHELL_NO_BACK.has(location.pathname) && !OWN_BACK_LINK.test(location.pathname)
  // The Dashboard and the list pages put their title and controls on the same line as the account buttons.
  const mergedTopBar = userIsSystemAdmin && selectedTenantId ? null
    : location.pathname === '/dashboard' ? 'dashboard'
      : MERGED_LIST_ROUTES.has(location.pathname) && !showShellBack ? 'list' : null
  const goBack = () => {
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1)
      return
    }
    const parent = location.pathname.replace(/\/[^/]+\/?$/, '')
    navigate(parent && parent !== location.pathname ? parent : '/dashboard')
  }
  const backButtonClass = 'flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-neutral-700 transition-colors hover:bg-black/[0.05] active:bg-black/[0.08] touch-manipulation xl:min-h-10 xl:min-w-10'

  const isPosRoute = location.pathname === '/pos'
  // Adaptive phone navigation (UX-S01). Route visibility drives layout padding; the keyboard and
  // open dialogs only hide the bar, so page content does not reflow underneath a sheet.
  const routeShowsBottomNav = shouldShowBottomNav({ pathname: location.pathname })
  const bottomNavVisible = routeShowsBottomNav && !railShell && !keyboardOpen && !overlayOpen
  // One scroll rule: every page scrolls as one whole page, on every screen size. Only the register and the
  // route map fill the screen and scroll their own lists. Do not wrap page content in a scroll container:
  // an inner box squeezes lists on tablets and breaks sticky toolbars.
  const isViewportShellRoute = isPosRoute || location.pathname === '/route-map'

  const showNavTip = (event, label) => {
    if (labelsVisible) return
    const rect = event.currentTarget.getBoundingClientRect()
    setNavTip({ label, top: rect.top + rect.height / 2, left: rect.right + 8 })
  }

  return (
    <div className="hb-clarity-bg min-h-screen overflow-x-clip" style={{ '--hb-bottom-nav-h': bottomNavVisible ? 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' : '0px', '--hb-nav-w': `${navWidthPx}px`, '--hb-imp': userIsSystemAdmin && selectedTenantId ? '2.5rem' : '0px' }}>
      <div key={location.pathname} aria-hidden="true" className="hb-route-bar pointer-events-none fixed inset-x-0 top-0 z-[70] h-0.5 bg-primary-600" />
      {/* Skip Link */}
      <a
        href="#main-content"
        className="no-print sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:bg-white focus:px-4 focus:py-2 focus:rounded-md focus:shadow-sm focus:text-primary-600"
      >
        Skip to main content
      </a>
      {/* Impersonation banner: ONLY for System Admin actively impersonating a tenant. Never show to normal tenant users (Owner/Admin/Staff). */}
      {userIsSystemAdmin && selectedTenantId && (
        <div className="fixed top-0 left-0 right-0 z-[9999] bg-primary-600 text-white px-4 py-2 flex items-center justify-between text-sm font-medium">
          <span>IMPERSONATING: {selectedTenantName || 'Tenant'} — All actions affect their data.</span>
          <button
            type="button"
            onClick={handleExitImpersonation}
            className="bg-white text-slate-700 px-3 py-1.5 rounded font-semibold hover:bg-slate-100 transition-colors"
          >
            EXIT — Return to SuperAdmin
          </button>
        </div>
      )}

      {/* Mobile & portrait tablet top bar (< 1024px) — always accessible Menu trigger, subtle context, zero dead white strip. */}
      {(
      <header data-shell-header="mobile" className={`${railShell ? 'hidden' : 'lg:hidden'} fixed left-0 right-0 z-50 hb-frost hb-hairline-b text-text-primary safe-area-top ${userIsSystemAdmin && selectedTenantId ? 'top-10' : 'top-0'}`}>
        <div className="flex h-13 min-h-[52px] items-center gap-2 px-2.5 sm:px-4">
          <button
            type="button"
            onClick={() => setSidebarDrawerOpen(true)}
            className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-[rgba(118,118,128,0.1)] px-3 text-[14px] font-medium text-neutral-800 transition-colors hover:bg-[rgba(118,118,128,0.16)] active:bg-[rgba(118,118,128,0.22)] touch-manipulation"
            aria-label="Open menu"
            aria-expanded={sidebarDrawerOpen}
          >
            <Menu className="h-[18px] w-[18px] shrink-0" strokeWidth={2} aria-hidden />
            <span className="hidden sm:inline">Menu</span>
          </button>
          {showShellBack && (
            <button type="button" onClick={goBack} className={backButtonClass} aria-label="Go back" data-testid="shell-back">
              <ArrowLeft className="h-5 w-5" strokeWidth={1.75} aria-hidden />
            </button>
          )}
          <div className="min-w-0 flex-1">
            {shellOwnsTitle && !shellScrolled ? (
              <>
                {/* Phones hide the in-page h1 on list routes, so the bar has to name the page. */}
                <p className="truncate px-1 text-[16.5px] font-semibold tracking-tight text-neutral-900 sm:hidden">
                  {mobilePageTitle}
                </p>
                <p className="hidden truncate text-[14px] font-medium text-neutral-500 sm:block">
                  {companyName}
                </p>
              </>
            ) : (
              <p className="truncate px-1 text-[16.5px] font-semibold tracking-tight text-neutral-900">
                {mobilePageTitle || companyName}
              </p>
            )}
          </div>
          {assistantEnabled && (
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="flex h-10 w-10 items-center justify-center rounded-full text-neutral-600 transition-colors hover:bg-black/[0.05]"
              aria-label="Open assistant"
              title="AI Assistant"
            >
              <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
            </button>
          )}
          <ThemeSwitch className="h-10 w-10" />
          {isAdminOrOwner(user) && <AlertNotifications />}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[rgba(118,118,128,0.1)] px-3 text-[14px] font-medium text-neutral-500 transition-colors active:bg-[rgba(118,118,128,0.22)] touch-manipulation max-[429px]:w-10 max-[429px]:justify-center max-[429px]:px-0 sm:w-56"
            aria-label="Search or go to…"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden />
            <span className="whitespace-nowrap max-[429px]:hidden">Go to…</span>
          </button>
        </div>
      </header>
      )}

      {/* Sidebar: slide-over drawer below 1024px; slim 64px/expanded 236px rail on landscape tablets & desktop (>= 1024px). */}
      {!posCompact && sidebarDrawerOpen && (
        <div className="fixed inset-0 z-[75] bg-black/30 backdrop-blur-[2px] xl:hidden" onClick={closeSidebarDrawer} aria-hidden />
      )}
      <div className={`no-print ${posCompact ? 'hidden xl:flex' : 'flex'} fixed inset-y-0 left-0 z-[80] flex-col transition-transform duration-200 ease-out motion-reduce:transition-none ${sidebarDrawerOpen ? 'translate-x-0 w-72' : `-translate-x-full ${posCompact ? '' : 'w-72 min-[768px]:w-[var(--hb-nav-w)] min-[768px]:translate-x-0'}`} xl:w-[var(--hb-nav-w)] xl:translate-x-0 xl:transition-[width] xl:duration-150 ${userIsSystemAdmin && selectedTenantId ? 'top-10' : ''} xl:min-h-0`}>
        <div className={`hb-hairline-r flex h-full min-h-0 w-full flex-col overflow-hidden text-neutral-900 ${sidebarDrawerOpen ? 'bg-[#F7F7F8]/95 backdrop-blur-2xl' : 'hb-glass-side'}`}>
          {/* Brand + collapse/expand header */}
          <div className={`flex shrink-0 items-center ${labelsVisible ? 'h-14 justify-between gap-2 px-3' : 'flex-col justify-center gap-1.5 px-1.5 py-2.5'}`}>
            <Link to="/dashboard" className={`flex items-center gap-2.5 rounded-[10px] ${labelsVisible ? 'h-9 min-w-0 flex-1 pl-1' : 'h-9 w-9 justify-center'}`} title={companyName} aria-label={`${companyName} — dashboard`}>
              <Logo size="small" showText={false} className="!space-x-0" />
              {labelsVisible && (
                <span className="truncate text-[14px] font-semibold leading-tight tracking-[-0.015em] text-neutral-900">{companyName}</span>
              )}
            </Link>
            <button
              type="button"
              onClick={toggleSidebar}
              className={`hidden items-center justify-center rounded-full text-neutral-500 transition-colors duration-150 hover:bg-black/[0.06] hover:text-neutral-900 motion-reduce:transition-none xl:flex ${labelsVisible ? 'h-7 w-7' : 'h-7 w-7'}`}
              title={isSidebarCollapsed ? 'Expand sidebar (Ctrl+\\)' : 'Collapse sidebar (Ctrl+\\)'}
              aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {isSidebarCollapsed ? <ChevronRight className="h-4 w-4" strokeWidth={2} /> : <ChevronLeft className="h-4 w-4" strokeWidth={2} />}
            </button>
            <button
              type="button"
              onClick={closeSidebarDrawer}
              className={`${sidebarDrawerOpen ? 'flex' : 'hidden'} min-h-touch min-w-touch items-center justify-center rounded-full text-neutral-500 transition-colors hover:bg-black/5 hover:text-neutral-900 xl:hidden`}
              aria-label="Close menu"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>

          {/* Search / quick jump inside sidebar (removed from desktop top bar) */}
          <div className={`shrink-0 pb-2 ${labelsVisible ? 'px-3' : 'flex justify-center px-1.5'}`}>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Search pages (Ctrl+K)"
              title="Search (Ctrl+K)"
              onMouseEnter={(event) => showNavTip(event, 'Search (Ctrl+K)')}
              onMouseLeave={() => setNavTip(null)}
              className={labelsVisible
                ? 'flex h-9 w-full items-center gap-2 rounded-[10px] bg-[rgba(118,118,128,0.1)] px-2.5 text-[13px] font-medium text-neutral-500 transition-colors hover:bg-[rgba(118,118,128,0.16)] hover:text-neutral-800'
                : 'flex h-9 w-9 items-center justify-center rounded-[10px] bg-[rgba(118,118,128,0.1)] text-neutral-600 transition-colors hover:bg-[rgba(118,118,128,0.16)] hover:text-neutral-900'}
            >
              <Search className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {labelsVisible && (
                <>
                  <span className="flex-1 truncate text-left">Go to…</span>
                  <kbd className="rounded bg-white/80 px-1.5 py-0.5 font-sans text-[11px] font-medium text-neutral-500 ring-1 ring-inset ring-black/[0.06]">⌘K</kbd>
                </>
              )}
            </button>
          </div>

          <nav className={`sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3 pt-0.5 ${labelsVisible ? 'space-y-2.5 px-2.5' : isSlimRail ? 'space-y-1.5 px-1.5' : 'space-y-3 px-1.5'}`} aria-label="Main">
            {navGroups.map((group, groupIndex) => {
              const open = groupIsOpen(group)
              return (
                <div key={group.id} className={isSlimRail ? 'space-y-1' : 'space-y-0.5'}>
                  {labelsVisible ? (
                    <button
                      type="button"
                      onClick={() => toggleGroup(group)}
                      className="group/grp flex min-h-7 w-full items-center justify-between rounded-md px-2.5 pt-1 text-left text-[11.5px] font-semibold uppercase tracking-[0.04em] text-neutral-400 transition-colors hover:text-neutral-700"
                      aria-expanded={open}
                    >
                      <span className="truncate">{group.label}</span>
                      <ChevronDown className={`h-3.5 w-3.5 shrink-0 opacity-0 transition duration-150 group-hover/grp:opacity-100 group-focus-visible/grp:opacity-100 motion-reduce:transition-none ${open ? '' : '-rotate-90 !opacity-100'}`} aria-hidden />
                    </button>
                  ) : groupIndex > 0 ? (
                    <div className="mx-2 my-1.5 border-t border-black/[0.07]" aria-hidden />
                  ) : null}
                  {open && group.items.map((item) => {
                    const Icon = item.icon
                    const active = isItemActive(location.pathname, item)
                    return (
                      <Link
                        key={item.id}
                        to={item.href}
                        className={`group/nav relative flex transition-colors duration-150 motion-reduce:transition-none ${
                          labelsVisible
                            ? 'min-h-[34px] items-center rounded-[10px] px-2 text-[13.5px]'
                            : isSlimRail
                              ? 'mx-auto h-10 w-10 items-center justify-center rounded-[12px]'
                              : 'flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 py-1 min-h-[54px]'
                        } ${
                          active ? 'bg-primary-600/10 font-semibold text-primary-700' : 'font-medium text-text-primary hover:bg-black/[0.045]'
                        }`}
                        aria-label={item.label}
                        title={item.label}
                        aria-current={active ? 'page' : undefined}
                        onMouseEnter={(event) => showNavTip(event, item.label)}
                        onMouseLeave={() => setNavTip(null)}
                        onFocus={(event) => showNavTip(event, item.label)}
                        onBlur={() => setNavTip(null)}
                      >
                        <NavTile id={item.id} icon={Icon} className={labelsVisible ? 'mr-2.5' : isSlimRail ? '' : 'mb-0.5'} />
                        {labelsVisible && <span className="truncate">{item.label}</span>}
                        {!labelsVisible && (railLabels ? <span className="w-full text-center text-[10.5px] font-medium leading-tight line-clamp-2 [overflow-wrap:normal] [word-break:keep-all] [hyphens:none]">{item.label}</span> : <span className="sr-only">{item.label}</span>)}
                      </Link>
                    )
                  })}
                </div>
              )
            })}
            <div className={isSlimRail ? 'pt-1 border-t border-black/[0.07]' : ''}>
              <Link
                to="/more"
                className={`group/nav relative flex transition-colors duration-150 motion-reduce:transition-none ${
                  labelsVisible
                    ? 'min-h-[34px] items-center rounded-[10px] px-2 text-[13.5px]'
                    : isSlimRail
                      ? 'mx-auto h-10 w-10 items-center justify-center rounded-[12px]'
                      : 'flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 py-1 min-h-[54px]'
                } ${
                  location.pathname === '/more' ? 'bg-primary-600/10 font-semibold text-primary-700' : 'font-medium text-text-primary hover:bg-black/[0.045]'
                }`}
                aria-label="More"
                title="More tools"
                aria-current={location.pathname === '/more' ? 'page' : undefined}
                onMouseEnter={(event) => showNavTip(event, 'More')}
                onMouseLeave={() => setNavTip(null)}
                onFocus={(event) => showNavTip(event, 'More')}
                onBlur={() => setNavTip(null)}
              >
                <NavTile id="more" className={labelsVisible ? 'mr-2.5' : isSlimRail ? '' : 'mb-0.5'} />
                {labelsVisible && <span className="truncate">More tools</span>}
                {!labelsVisible && (railLabels ? <span className="w-full text-center text-[11.5px] font-medium leading-tight">More</span> : <span className="sr-only">More</span>)}
              </Link>
            </div>
          </nav>
        </div>
      </div>

      {/* Main content - Full viewport on phones & portrait tablets; offset for sidebar on >= 1024px */}
      <div className={`flex min-h-screen w-full min-w-0 flex-col transition-all duration-150 motion-reduce:transition-none ${posCompact ? '' : 'min-[768px]:pl-[var(--hb-nav-w)]'} xl:pl-[var(--hb-nav-w)] ${userIsSystemAdmin && selectedTenantId ? 'pt-10' : ''}`}>
        {backendUnavailable && (
          <div className="px-4 py-2 bg-warning-bg border-b border-warning-border text-warning-fg text-sm">
            Service temporarily unavailable. Try again in a moment, or contact your company administrator.
          </div>
        )}
        <SubscriptionGraceBanner />
        <CloudHostingCostReminder />
        {/* Desktop top bar (>= 1024px) — subtle context on left, compact action cluster on right (search lives in sidebar). */}
        {!isPosRoute && (
        <header data-shell-header="desktop" className={`fixed right-0 z-30 h-14 ${mergedTopBar && !shellScrolled ? 'pointer-events-none' : 'hb-frost hb-hairline-b'} text-text-primary transition-all duration-150 motion-reduce:transition-none ${railShell ? 'block left-[var(--hb-nav-w)]' : 'hidden lg:block lg:left-[var(--hb-nav-w)]'} xl:left-[var(--hb-nav-w)] ${userIsSystemAdmin && selectedTenantId ? 'top-10' : 'top-0'}`}>
          <div className="flex h-full items-center gap-3 px-4 lg:px-5">
            <button
              type="button"
              onClick={() => setSidebarDrawerOpen(true)}
              className="hidden min-h-touch min-w-touch items-center justify-center rounded-md text-neutral-700 transition-colors hover:bg-neutral-100"
              aria-label="Open menu"
              aria-expanded={sidebarDrawerOpen}
            >
              <Menu className="h-5 w-5" strokeWidth={1.75} aria-hidden />
            </button>
            {showShellBack && (
              <button type="button" onClick={goBack} className={backButtonClass} aria-label="Go back" title="Back" data-testid="shell-back">
                <ArrowLeft className="h-5 w-5" strokeWidth={1.75} aria-hidden />
              </button>
            )}
            <div data-shell-crumb className={`min-w-0 flex-1 ${mergedTopBar && !shellScrolled ? 'invisible' : ''}`}>
              {shellScrolled ? (
                <p className="truncate text-[16px] font-semibold tracking-[-0.015em] text-neutral-900">
                  {mobilePageTitle || companyName}
                </p>
              ) : (
                <p className="flex items-center gap-2 truncate text-[13.5px] font-medium text-neutral-500">
                  <span className="truncate text-neutral-700">{companyName}</span>
                  {mobilePageTitle && mobilePageTitle !== companyName && (
                    <>
                      <span className="text-neutral-300" aria-hidden>/</span>
                      <span className="truncate text-neutral-500">{mobilePageTitle}</span>
                    </>
                  )}
                </p>
              )}
            </div>
            <div data-shell-actions className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1.5 text-neutral-600">
              {assistantEnabled && (
                <button
                  type="button"
                  onClick={() => setAssistantOpen(true)}
                  className="hidden h-9 w-9 items-center justify-center rounded-full text-neutral-600 transition-colors hover:bg-black/[0.05] hover:text-neutral-900 xl:flex"
                  aria-label="Open assistant"
                  title="AI Assistant"
                >
                  <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
                </button>
              )}
              <ThemeSwitch className="h-9 w-9" />
              <QuickCreateMenu quiet={mergedTopBar === 'list'} />
              {isAdminOrOwner(user) && <AlertNotifications />}
              <div className="relative" ref={profileDropdownRef}>
                <button
                  type="button"
                  onClick={() => setShowProfileDropdown(!showProfileDropdown)}
                  className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-black/[0.05]"
                  aria-label="Account menu"
                  aria-haspopup="menu"
                  aria-expanded={showProfileDropdown}
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(118,118,128,0.14)] text-[13px] font-semibold text-neutral-800 ring-1 ring-inset ring-black/[0.06]" aria-hidden>
                    {(user?.name || 'U').charAt(0).toUpperCase()}
                  </span>
                </button>
                {showProfileDropdown && (
                  <div role="menu" className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl bg-white/95 py-1 shadow-lg backdrop-blur">
                    <div className="border-b border-surface-border px-4 py-3">
                      <p className="truncate text-sm font-medium text-text-primary">{user?.name}</p>
                      <p className="text-xs text-neutral-500">{user?.role}</p>
                    </div>
                    {[
                      { label: 'My profile', icon: User, onClick: () => navigate('/profile') },
                      ...(isAdminOrOwner(user) ? [{ label: 'Settings', icon: Settings, onClick: () => navigate('/settings') }] : []),
                      { label: 'Help & support', icon: HelpCircle, onClick: () => navigate('/help') },
                      { label: 'Keyboard shortcuts', icon: Keyboard, onClick: () => setShortcutsOpen(true), hint: '?' },
                    ].map(({ label, icon: ItemIcon, onClick, hint }) => (
                      <button
                        key={label}
                        type="button"
                        role="menuitem"
                        onClick={() => { setShowProfileDropdown(false); onClick() }}
                        className="flex min-h-11 lg:min-h-[40px] w-full items-center gap-2.5 px-4 text-left text-sm text-text-primary hover:bg-neutral-50"
                      >
                        <ItemIcon className="h-4 w-4 text-neutral-500" strokeWidth={1.75} aria-hidden />
                        <span className="flex-1">{label}</span>
                        {hint && <kbd className="rounded border border-surface-border px-1 font-sans text-micro text-neutral-500">{hint}</kbd>}
                      </button>
                    ))}
                    <div className="my-1 border-t border-surface-border" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setShowProfileDropdown(false); logout() }}
                      className="flex min-h-11 lg:min-h-[40px] w-full items-center gap-2.5 px-4 text-left text-sm text-error-fg hover:bg-error-bg"
                    >
                      <LogOut className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                      Log out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>
        )}
        {/* Page content — POS has no top header padding for full viewport */}
        <main id="main-content" data-merged-bar={mergedTopBar || undefined} data-route={isPosRoute ? 'pos' : location.pathname === '/dashboard' ? 'dashboard' : undefined} data-shell-title={shellOwnsTitle ? 'page' : undefined} data-comfort={!isPosRoute && location.pathname !== '/dashboard' && !location.pathname.startsWith('/billing-history') ? 'on' : undefined} className={`flex min-h-0 w-full min-w-0 flex-1 flex-col ${isViewportShellRoute ? 'overflow-hidden' : 'overflow-x-clip'} bg-transparent ${routeShowsBottomNav && !railShell ? 'pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:pb-6' : 'pb-[env(safe-area-inset-bottom,0px)] lg:pb-6'} ${userIsSystemAdmin && selectedTenantId
 ? (isPosRoute ? 'pt-24 lg:pt-10' : 'pt-[5.75rem] lg:pt-24')
 : railShell ? (isPosRoute || mergedTopBar ? 'pt-0' : 'pt-14') : (isPosRoute ? 'pt-[calc(env(safe-area-inset-top,0px)+3.25rem)] lg:pt-0' : mergedTopBar ? 'pt-[calc(env(safe-area-inset-top,0px)+3.25rem)] lg:pt-0' : 'pt-[calc(env(safe-area-inset-top,0px)+3.25rem)] lg:pt-14')
          }`}>
          <div className={`flex-1 min-h-0 ${isViewportShellRoute ? 'overflow-hidden flex flex-col' : ''}`}>
            <div className={`w-full max-w-[1880px] mx-auto px-4 sm:px-5 xl:px-5 ${isViewportShellRoute ? 'py-3 lg:py-5 min-h-0 flex-1 flex flex-col' : mergedTopBar ? (railShell ? 'min-h-full pb-5 pt-1.5' : 'min-h-full py-3 lg:pb-5 lg:pt-1.5') : 'min-h-full py-3 lg:py-5'}`}>
              <div key={location.pathname} className="hb-page-in flex min-h-0 flex-1 flex-col"><RouteContent /></div>
            </div>
          </div>
        </main>
        {/* Mobile & portrait tablet Bottom Navigation (< 1024px) */}
        <div className="lg:hidden">
          {bottomNavVisible && (
            <BottomNav moreOpen={moreOpen || sidebarDrawerOpen} onOpenMore={() => setSidebarDrawerOpen(true)} onCloseMore={closeMore} onOpenCreate={() => setCreateOpen(true)} />
          )}
          <MoreMenuSheet open={moreOpen} onClose={closeMore} />
          <QuickCreateSheet open={createOpen} onClose={() => setCreateOpen(false)} />
        </div>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      {assistantEnabled && assistantEverOpenedRef.current && (
        <Suspense fallback={null}>
          <AssistantPanel open={assistantOpen} onClose={() => setAssistantOpen(false)} />
        </Suspense>
      )}
      <ShortcutHelp open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {navTip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[70] -translate-y-1/2 whitespace-nowrap rounded-md bg-neutral-900 px-2 py-1 text-xs font-medium text-white shadow-sm"
          style={{ top: navTip.top, left: navTip.left }}
        >
          {navTip.label}
        </div>
      )}
    </div>
  )
}

export default Layout
