import React, { useState, useEffect } from 'react'
import { connectionManager } from '../services/connectionManager'
import { Wifi, WifiOff, X } from 'lucide-react'

function ConnectionStatus() {
  const [isConnected, setIsConnected] = useState(true)
  const [isVisible, setIsVisible] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)

  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = connectionManager.onStatusChange((connected) => {
      setIsConnected(connected)
      setIsVisible(!connected)
      if (connected) setDismissed(false)
      if (connected) {
        setTimeout(() => setIsVisible(false), 5000)
      }
    })
    setIsConnected(connectionManager.isConnected)
    return () => { if (unsubscribe) unsubscribe() }
  }, [])

  if (!online) {
    return (
      <div role="status" className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top,0px)] z-[100] flex justify-center px-3 print:hidden">
        <p className="flex items-center gap-1.5 rounded-b-lg border border-t-0 border-white/25 bg-[#1D1D1F] px-3 py-0.5 text-[11.5px] font-semibold text-white shadow-lg">
          <WifiOff className="h-3 w-3" aria-hidden /> No internet. Saving is off.
        </p>
      </div>
    )
  }

  if (!isVisible || dismissed) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed top-5 right-5 z-[100] flex items-center gap-3 px-4 py-3 rounded-lg shadow-sm border transition-all duration-300 ease-out ${
 isConnected
 ? 'bg-success-bg border-success-border text-emerald-800'
          : 'bg-white border-error-border text-red-800 shadow-red-100'
      }`}
    >
      {isConnected ? (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100">
            <Wifi className="h-5 w-5 text-success-fg" strokeWidth={2} />
          </div>
          <div>
            <p className="text-sm font-semibold">Connection restored</p>
            <p className="text-xs text-success/80">You're back online</p>
          </div>
        </div>
      ) : (
        <>
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-error-bg">
            <WifiOff className="h-5 w-5 text-error-fg" strokeWidth={2} />
          </div>
          <div>
            <p className="text-sm font-semibold">Service temporarily unavailable</p>
            <p className="text-xs text-error/90">Service may be temporarily unavailable. Please try again or contact support.</p>
          </div>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="ml-1 p-2 rounded-lg hover:bg-error-bg text-error-fg hover:text-error-fg transition-colors"
            aria-label="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </>
      )}
    </div>
  )
}

export default ConnectionStatus
