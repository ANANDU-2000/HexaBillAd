import toast from 'react-hot-toast'

const CHECK_EVERY_MS = 30 * 60 * 1000

function offerUpdate (registration) {
  toast((t) => (
    <span className="flex items-center gap-3">
      New version ready
      <button
        type="button"
        className="min-h-9 rounded-full bg-white px-3 text-[13px] font-semibold text-black"
        onClick={() => {
          toast.dismiss(t.id)
          navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
          registration.waiting?.postMessage('SKIP_WAITING')
        }}
      >
        Update
      </button>
    </span>
  ), { id: 'hb-update', duration: Infinity })
}

/** Lets the app open without internet. Production builds only, so local development is never cached. */
export function registerServiceWorker () {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js')
      const offerIfWaiting = () => {
        if (registration.waiting && navigator.serviceWorker.controller) offerUpdate(registration)
      }
      offerIfWaiting()
      registration.addEventListener('updatefound', () => {
        registration.installing?.addEventListener('statechange', offerIfWaiting)
      })
      const check = () => {
        if (document.visibilityState === 'visible' && navigator.onLine) registration.update().catch(() => {})
      }
      setInterval(check, CHECK_EVERY_MS)
      document.addEventListener('visibilitychange', check)
    } catch {
      /* no offline copy on this browser; the app works as before */
    }
  })
}
