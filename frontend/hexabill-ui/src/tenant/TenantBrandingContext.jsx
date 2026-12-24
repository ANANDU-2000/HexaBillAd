import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { adminAPI } from '../services/index'
import { clearAllCache } from '../services/api'
import { getApiBaseUrl, getApiBaseUrlNoSuffix } from '../services/apiConfig'
import { getTenantHost } from './tenantHost'
import { useAuth } from '../hooks/useAuth'
import { getSetting } from '../utils/settingsKeys'
import { brandingLoadDecision } from './brandingLoadGate'
import { isSystemAdmin } from '../utils/superAdmin'

const BrandingContext = createContext()

// Only #rgb / #rrggbb reach CSS; anything else from settings falls back to the default.
export const isValidHexColor = (value) => typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim())

export const useBranding = () => {
  const context = useContext(BrandingContext)
  if (!context) {
    return {
      companyName: 'HexaBill',
      companyLogo: null,
      primaryColor: '#2563EB',
      currency: 'AED',
      loading: false,
      refresh: () => {},
    }
  }
  return context
}

export const BrandingProvider = ({ children }) => {
  const { user, impersonatedTenantId } = useAuth()
  // Before the session is restored `user` is null; the stored token already says who this is.
  const platformAdmin = isSystemAdmin(user || {})
  const location = useLocation()
  const [branding, setBranding] = useState({
    companyName: 'HexaBill',
    companyLogo: null,
    primaryColor: '#2563EB',
    accentColor: '#10B981',
    currency: 'AED',
    loading: true,
  })

  const impersonatedRef = useRef(impersonatedTenantId)
  impersonatedRef.current = impersonatedTenantId
  const inFlightRef = useRef(0)
  const lastLoadedAtRef = useRef(NaN)
  const loadedOnceRef = useRef(false)

  const updateFavicon = useCallback((logoUrl) => {
    if (!logoUrl) return
    try {
      if (typeof logoUrl === 'string' && logoUrl.startsWith('data:')) {
        const link = document.querySelector("link[rel*='icon']") || document.createElement('link')
        link.rel = 'shortcut icon'
        link.href = logoUrl
        document.getElementsByTagName('head')[0].appendChild(link)
        return
      }
      const base = getApiBaseUrlNoSuffix()
      const path = logoUrl.startsWith('http') ? logoUrl : (logoUrl.startsWith('/') ? logoUrl : `/uploads/${logoUrl}`)
      const href = path.startsWith('http') ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`
      const link = document.querySelector("link[rel*='icon']") || document.createElement('link')
      link.rel = 'shortcut icon'
      link.href = href
      if (logoUrl.endsWith('.svg')) link.type = 'image/svg+xml'
      else link.type = 'image/x-icon'
      document.getElementsByTagName('head')[0].appendChild(link)
    } catch (e) {
      console.warn('Favicon update failed:', e)
    }
  }, [])

  const loadBrandingNow = useCallback(async () => {
    // Skip API on login page to avoid ERR_CONNECTION_REFUSED flood when backend is down
    const path = typeof window !== 'undefined' ? window.location.pathname : ''
    if (path === '/login' && getTenantHost().mode === 'tenant') {
      setBranding(prev => ({ ...prev, companyName: 'HexaBill', companyLogo: null, loading: true }))
      try {
        const response = await fetch(`${getApiBaseUrl()}/public/tenant-context`, { headers: { Accept: 'application/json' } })
        const payload = await response.json()
        const data = payload?.data
        if (response.ok && data) {
          setBranding(prev => ({ ...prev, companyName: data.tenantName || 'HexaBill', companyLogo: data.logoUrl || null, loading: false }))
          document.title = data.tenantName || 'HexaBill'
          return
        }
      } catch (_) { /* fallback to generic branding */ }
      setBranding(prev => ({ ...prev, companyName: 'HexaBill', companyLogo: null, loading: false }))
      return
    }
    if (path === '/login' || path === '/Admin26') {
      setBranding(prev => ({ ...prev, companyName: 'HexaBill', companyLogo: null, loading: false }))
      return
    }
    // UIX-004: the platform host and /superadmin routes have no tenant to brand. Skip the logo and settings calls unless impersonating.
    if ((getTenantHost().mode === 'platform' || path.startsWith('/superadmin')) && impersonatedTenantId == null) {
      setBranding(prev => ({ ...prev, companyName: 'HexaBill', companyLogo: null, loading: false }))
      return
    }
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null
    if (!token) {
      setBranding(prev => ({ ...prev, companyName: 'HexaBill', loading: false }))
      return
    }
    if (!loadedOnceRef.current) setBranding(prev => ({ ...prev, loading: true }))
    try {
      // Prefer logo data URI (survives container restarts; no blob revoke)
      let logoDisplay = null
      try {
        const logoRes = await adminAPI.getLogoDataUri()
        const dataUri = logoRes?.data ?? logoRes
        if (typeof dataUri === 'string' && dataUri.startsWith('data:'))
          logoDisplay = dataUri
      } catch (_) { /* fallback to URL */ }

      const response = await adminAPI.getSettings()
      const data = response?.data ?? response
      if (data) {
        const name = data.COMPANY_NAME_EN || data.companyNameEn || data.companyName || 'HexaBill'
        const logoUrl = data.COMPANY_LOGO || data.LOGO_PUBLIC_URL || data.logoUrl || data.companyLogo || data.company_logo || null
        const primary = data.primaryColor || data.primary_color || '#2563EB'
        const accent = data.accentColor || data.accent_color || '#10B981'
        const currency = getSetting(data, 'CURRENCY') || getSetting(data, 'defaultCurrency') || 'AED'

        if (!logoDisplay && logoUrl) {
          const apiBase = getApiBaseUrlNoSuffix()
          let fullLogoUrl = logoUrl.startsWith('http') ? logoUrl : (logoUrl.startsWith('/') ? `${apiBase}${logoUrl}` : `${apiBase}/uploads/${logoUrl}`)
          logoDisplay = `${fullLogoUrl}${fullLogoUrl.includes('?') ? '&' : '?'}t=${Date.now()}`
        }

        setBranding(prev => ({
          ...prev,
          companyName: name,
          companyLogo: logoDisplay,
          primaryColor: primary,
          accentColor: accent,
          currency,
          loading: false,
        }))

        loadedOnceRef.current = true
        document.title = name
        if (logoDisplay && !logoDisplay.includes('/api/storage/') && !logoDisplay.includes('storage/tenants/'))
          updateFavicon(logoDisplay)
      } else {
        setBranding(prev => ({ ...prev, companyLogo: logoDisplay, loading: false }))
      }
    } catch (error) {
      setBranding(prev => ({ ...prev, companyName: 'HexaBill', loading: false }))
    }
  }, [updateFavicon, impersonatedTenantId])

  const loadBranding = useCallback(async (options) => {
    const hostMode = getTenantHost().mode
    const decision = brandingLoadDecision({
      hostMode,
      impersonatedTenantId: impersonatedRef.current,
      platformAdmin,
      force: options?.force === true,
      inFlight: inFlightRef.current > 0,
      lastAt: lastLoadedAtRef.current,
      now: Date.now(),
    })
    if (!decision.load) {
      if (decision.reason === 'platform-host' || decision.reason === 'platform-admin') setBranding(prev => (prev.loading ? { ...prev, companyName: 'HexaBill', companyLogo: null, loading: false } : prev))
      return
    }
    inFlightRef.current += 1
    try {
      await loadBrandingNow()
    } finally {
      inFlightRef.current -= 1
      lastLoadedAtRef.current = Date.now()
    }
  }, [loadBrandingNow, platformAdmin])

  useEffect(() => {
    loadBranding()
  }, [loadBranding])

  // Expose the tenant colour as --tenant-brand for identity accents only (see DESIGN-SYSTEM.md).
  useEffect(() => {
    const color = isValidHexColor(branding.primaryColor) ? branding.primaryColor : '#2563EB'
    document.documentElement.style.setProperty('--tenant-brand', color)
  }, [branding.primaryColor])

  // After login or refresh: refetch branding when user navigates into the app (so logo/settings show)
  useEffect(() => {
    const path = location.pathname || ''
    if (path !== '/login' && path !== '/Admin26' && !path.startsWith('/superadmin') && typeof localStorage !== 'undefined' && localStorage.getItem('token')) {
      if (document.title.includes('| Sign in') || document.title.includes('| Set your password')) {
        document.title = branding.companyName || 'HexaBill'
      }
      loadBranding()
    }
  }, [location.pathname, branding.companyName, loadBranding])

  // After Super Admin impersonation, clear cache and refetch settings/logo for the selected tenant
  useEffect(() => {
    if (impersonatedTenantId != null) {
      clearAllCache()
      loadBranding({ force: true })
    }
  }, [impersonatedTenantId, loadBranding])

  // Refetch branding when app becomes visible again (after refresh, switching tabs, or coming back)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && typeof localStorage !== 'undefined' && localStorage.getItem('token')) {
        const path = window.location.pathname || ''
        if (path !== '/login' && path !== '/Admin26') {
          loadBranding()
        }
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [loadBranding])

  // When Settings (or any component) uploads a logo, set logo immediately from event then refetch
  useEffect(() => {
    const handleLogoUpdated = (event) => {
      const logoUrl = event?.detail?.logoUrl
      if (import.meta.env.DEV && event?.detail) {
        console.debug('[Branding] logo-updated', { hasLogoUrl: typeof logoUrl === 'string' && !!logoUrl.trim() })
      }
      if (typeof logoUrl === 'string' && logoUrl.trim()) {
        const apiBase = getApiBaseUrlNoSuffix()
        const fullLogoUrl = logoUrl.startsWith('http')
          ? logoUrl
          : logoUrl.startsWith('/')
            ? `${apiBase}${logoUrl}`
            : `${apiBase}/uploads/${logoUrl}`
        const logoDisplay = `${fullLogoUrl}${fullLogoUrl.includes('?') ? '&' : '?'}t=${Date.now()}`
        setBranding(prev => ({ ...prev, companyLogo: logoDisplay, loading: false }))
        if (!fullLogoUrl.includes('/api/storage/') && !fullLogoUrl.includes('storage/tenants/'))
          updateFavicon(logoDisplay)
      }
      loadBranding({ force: true })
    }
    window.addEventListener('logo-updated', handleLogoUpdated)
    return () => window.removeEventListener('logo-updated', handleLogoUpdated)
  }, [loadBranding, updateFavicon])

  return (
    <BrandingContext.Provider value={{ ...branding, refresh: () => loadBranding({ force: true }) }}>
      {children}
    </BrandingContext.Provider>
  )
}
