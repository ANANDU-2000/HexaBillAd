import { playSound } from '../utils/sounds'
import React, { useState, useEffect, useRef } from 'react'
import { Bell, X, AlertTriangle, Info, AlertCircle, CheckCircle2, ExternalLink, CheckCheck, Trash2 } from 'lucide-react'
import { alertsAPI } from '../services'
import toast from 'react-hot-toast'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { isAdminOrOwner } from '../utils/roles'
import { ALERT_CATEGORIES, alertAction, alertTypeLabel, countByCategory, describeAlert, filterByCategory } from './alertPresentation'
import { scheduler } from '../services/scheduler'

// Request browser notification permission and show notification when alerts exist
const useBrowserNotifications = (unreadCount) => {
  const prevCountRef = useRef(0)
  const permissionRef = useRef(null)

  useEffect(() => {
    if (unreadCount <= 0 || typeof window === 'undefined' || !window.Notification) return
    if (permissionRef.current === 'denied') return
    if (unreadCount <= prevCountRef.current) {
      prevCountRef.current = unreadCount
      return
    }
    prevCountRef.current = unreadCount

    const show = () => {
      try {
        if (Notification.permission === 'granted') {
          new Notification(`${document.title || 'Alerts'} — alerts`, {
            body: unreadCount === 1 ? 'You have 1 unread notification.' : `You have ${unreadCount} unread notifications.`,
            icon: '/favicon.ico'
          })
        }
      } catch (e) {
        console.warn('Browser notification failed:', e)
      }
    }

    if (Notification.permission === 'granted') {
      show()
    }
  }, [unreadCount])
}

// Simple time ago formatter (no external dependency)
const formatTimeAgo = (date) => {
  const seconds = Math.floor((new Date() - new Date(date)) / 1000)
  
  let interval = seconds / 31536000
  if (interval > 1) return Math.floor(interval) + ' years ago'
  
  interval = seconds / 2592000
  if (interval > 1) return Math.floor(interval) + ' months ago'
  
  interval = seconds / 86400
  if (interval > 1) return Math.floor(interval) + ' days ago'
  
  interval = seconds / 3600
  if (interval > 1) return Math.floor(interval) + ' hours ago'
  
  interval = seconds / 60
  if (interval > 1) return Math.floor(interval) + ' minutes ago'
  
  return Math.floor(seconds) + ' seconds ago'
}

const AlertNotifications = () => {
  const [alerts, setAlerts] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [activeCategory, setActiveCategory] = useState('all')
  const [showPanel, setShowPanel] = useState(false)
  const [loading, setLoading] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(() => new Set())
  const navigate = useNavigate()
  const { user } = useAuth()
  // Raw record ids are technical detail: only Owner/Admin may open them (UX-A05).
  const canSeeDetails = isAdminOrOwner(user)
  const categoryCounts = countByCategory(alerts)
  const visibleAlerts = filterByCategory(alerts, activeCategory)
  const toggleDetails = (id) => setDetailsOpen((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  // Fetch unread count (handle both { success, data: number } and raw number)
  const fetchUnreadCount = async () => {
    try {
      const response = await alertsAPI.getUnreadCount()
      if (response?.success !== false && response != null) {
        const count = typeof response?.data === 'number' ? response.data : (response?.data?.data ?? response?.data ?? response ?? 0)
        setUnreadCount(Math.max(0, Number(count) || 0))
      }
    } catch (error) {
      if (!error?.isConnectionBlocked) console.error('Failed to fetch unread count:', error)
    }
  }

  // Fetch all alerts
  const fetchAlerts = async () => {
    setLoading(true)
    try {
      const response = await alertsAPI.getAlerts({ unreadOnly: false, limit: 50 })
      if (response?.success) {
        setAlerts(response.data || [])
      }
    } catch (error) {
      if (!error?.isConnectionBlocked) console.error('Failed to fetch alerts:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to load notifications')
    } finally {
      setLoading(false)
    }
  }

  // Poll for new alerts every 60 seconds — only when tab is visible (reduced from 30s to reduce API requests)
  useEffect(() => {
    fetchUnreadCount()
    // P-02: one scheduler (pauses when hidden/offline/modal/typing, jitter, backoff).
    return scheduler.register('alerts-unread-count', fetchUnreadCount, { intervalMs: 60000 })
  }, [])

  // Browser notifications when unread count increases (outside app)
  useBrowserNotifications(unreadCount)
  // Optional sound when new alerts arrive after the first load (off unless turned on in Settings).
  const soundCountRef = useRef(null)
  useEffect(() => {
    if (soundCountRef.current !== null && unreadCount > soundCountRef.current) playSound('alert')
    soundCountRef.current = unreadCount
  }, [unreadCount])

  // Fetch alerts when panel opens
  useEffect(() => {
    if (showPanel) {
      fetchAlerts()
    }
  }, [showPanel])

  const handleMarkAllAsRead = async () => {
    try {
      const response = await alertsAPI.markAllAsRead()
      if (response?.success) {
        setAlerts(alerts.map(a => ({ ...a, isRead: true })))
        setUnreadCount(0)
        toast.success(`Marked ${response.data || 0} alerts as read`)
        await fetchUnreadCount()
      }
    } catch (error) {
      console.error('Failed to mark all as read:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to mark all as read')
    }
  }

  const handleDismissAll = async () => {
    try {
      await alertsAPI.markAllAsResolved()
      const clearRes = await alertsAPI.clearResolved()
      setAlerts([])
      setUnreadCount(0)
      await fetchAlerts()
      await fetchUnreadCount()
      const totalRemoved = (clearRes?.data || 0)
      toast.success(totalRemoved > 0 ? `Dismissed ${totalRemoved} notifications` : 'All notifications dismissed')
    } catch (error) {
      console.error('Failed to dismiss all:', error)
      toast.error('Failed to dismiss notifications')
    }
  }

  const handleMarkAsRead = async (alertId) => {
    try {
      await alertsAPI.markAsRead(alertId)
      setAlerts(alerts.map(a => a.id === alertId ? { ...a, isRead: true } : a))
      setUnreadCount(prev => Math.max(0, prev - 1))
      await fetchUnreadCount()
    } catch (error) {
      console.error('Failed to mark as read:', error)
    }
  }

  const handleMarkAsResolved = async (alertId) => {
    try {
      await alertsAPI.markAsResolved(alertId)
      setAlerts(alerts.map(a => a.id === alertId ? { ...a, isResolved: true } : a))
      toast.success('Alert resolved')
    } catch (error) {
      console.error('Failed to resolve alert:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to resolve alert')
    }
  }

  const getSeverityIcon = (severity) => {
    switch (severity?.toLowerCase()) {
      case 'critical':
      case 'error':
        return <AlertCircle className="h-5 w-5 text-red-500" />
      case 'warning':
        return <AlertTriangle className="h-5 w-5 text-yellow-500" />
      case 'info':
      default:
        return <Info className="h-5 w-5 text-primary-500" />
    }
  }

  const getSeverityBadgeColor = (severity) => {
    switch (severity?.toLowerCase()) {
      case 'critical':
        return 'bg-red-100 text-red-800 border-red-300'
      case 'error':
        return 'bg-red-100 text-error-fg border-error-border'
      case 'warning':
        return 'bg-yellow-100 text-yellow-800 border-yellow-300'
      case 'info':
      default:
        return 'bg-primary-100 text-primary-800 border-primary-300'
    }
  }

  return (
    <div className="relative">
      {/* Bell Icon with Badge */}
      <button
        onClick={() => setShowPanel(!showPanel)}
        className="relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full transition-colors hover:bg-[rgba(118,118,128,0.1)]"
        title="Alerts & notifications — low stock, overdue invoices, balance issues"
        aria-label="View alerts and notifications"
      >
        <Bell className="h-5 w-5" strokeWidth={1.75} />
        {unreadCount > 0 && (
          <span className="absolute right-1.5 top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-error px-1 text-[11px] font-semibold leading-none text-white ring-2 ring-white tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Notifications Panel */}
      {showPanel && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-40"
            onClick={() => setShowPanel(false)}
          />

          {/* Panel: Apple frosted sheet/popover */}
          <div
            data-testid="notifications-panel"
            className="hb-popover-in fixed left-2 right-2 top-14 z-50 flex max-h-[min(600px,80vh)] flex-col overflow-hidden rounded-[22px] bg-white/[0.98] shadow-[0_0_0_0.5px_rgba(0,0,0,0.06),0_22px_54px_-16px_rgba(0,0,0,0.24),0_8px_18px_-8px_rgba(0,0,0,0.1)] backdrop-blur-2xl sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[400px]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-3.5">
              <h3 className="text-[17px] font-semibold tracking-[-0.018em] text-neutral-900">Notifications</h3>
              <div className="flex items-center gap-1.5">
                {alerts.length > 0 && (
                  <>
                    <button
                      onClick={handleMarkAllAsRead}
                      className="flex items-center gap-1 rounded-full bg-primary-50 px-2.5 py-1 text-[13px] font-medium text-primary-600 transition-colors hover:bg-primary-100"
                      title="Mark all as read"
                    >
                      <CheckCheck className="h-3.5 w-3.5" aria-hidden />
                      <span>Read all</span>
                    </button>
                    <button
                      onClick={handleDismissAll}
                      className="flex items-center gap-1 rounded-full bg-[rgba(118,118,128,0.1)] px-2.5 py-1 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-[rgba(118,118,128,0.18)]"
                      title="Dismiss all notifications"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      <span>Clear</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setShowPanel(false)}
                  aria-label="Close notifications"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-600 transition-colors hover:bg-[rgba(118,118,128,0.2)] hover:text-neutral-900"
                >
                  <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
                </button>
              </div>
            </div>

            {/* Category Filter Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-black/[0.05] bg-[#F5F5F7]/70 px-4 py-2.5 text-[13px]">
              {ALERT_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveCategory(c.id)}
                  aria-pressed={activeCategory === c.id}
                  className={`whitespace-nowrap rounded-full px-3 py-1 font-medium transition-colors ${activeCategory === c.id ? 'bg-primary-600 text-white' : 'bg-white text-neutral-600 ring-1 ring-inset ring-black/[0.06] hover:bg-neutral-50'}`}
                >
                  {c.label} ({categoryCounts[c.id]})
                </button>
              ))}
            </div>

            {/* Alerts List */}
            <div className="flex-1 overflow-y-auto">
              {loading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
                </div>
              ) : alerts.length === 0 ? (
                <div className="text-center py-12 px-4">
                  <CheckCircle2 className="h-12 w-12 text-green-500 mx-auto mb-3" />
                  <p className="text-neutral-500 text-sm">No notifications</p>
                </div>
              ) : (
                <div className="divide-y divide-neutral-100">
                  {visibleAlerts.length === 0 && (
                    <p className="py-8 text-center text-sm text-neutral-500">Nothing in this group.</p>
                  )}
                  {visibleAlerts.map((alert) => {
                    const action = alertAction(alert)
                    const view = describeAlert(alert, { canSeeDetails })
                    return (
                      <div
                        key={alert.id}
                        className={`p-4 hover:bg-neutral-50 transition ${
 !alert.isRead ? 'bg-primary-50' : ''
 } ${alert.isResolved ? 'opacity-50' : ''}`}
                        onClick={() => !alert.isRead && handleMarkAsRead(alert.id)}
                      >
                        <div className="flex items-start space-x-3">
                          <div className="flex-shrink-0">
                            {getSeverityIcon(alert.severity)}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between mb-1">
                              <span className={`inline-block px-2 py-0.5 text-xs font-medium rounded-md border ${getSeverityBadgeColor(alert.severity)}`}>
                                {alertTypeLabel(alert.type)}
                              </span>
                              <span className="text-xs text-neutral-500">
                                {formatTimeAgo(alert.createdAt)}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-neutral-900 mb-1">
                              {view.title}
                            </p>
                            {view.message && (
                              <p className="text-xs text-neutral-600 mb-2">
                                {view.message}
                              </p>
                            )}
                            {view.details && detailsOpen.has(alert.id) && (
                              <p className="text-xs text-neutral-500 mb-2 break-words">{view.details}</p>
                            )}
                            <div className="flex items-center space-x-2">
                              {action && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    navigate(action.path)
                                    setShowPanel(false)
                                  }}
                                  className="text-xs text-primary-600 hover:text-primary-800 flex items-center space-x-1"
                                >
                                  <span>{action.label}</span>
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              )}
                              {view.details && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    toggleDetails(alert.id)
                                  }}
                                  aria-expanded={detailsOpen.has(alert.id)}
                                  className="text-xs text-neutral-500 hover:text-neutral-800"
                                >
                                  {detailsOpen.has(alert.id) ? 'Hide details' : 'Details'}
                                </button>
                              )}
                              {!alert.isResolved && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleMarkAsResolved(alert.id)
                                  }}
                                  className="text-xs text-success-fg hover:text-green-800"
                                >
                                  Resolve
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export default AlertNotifications
