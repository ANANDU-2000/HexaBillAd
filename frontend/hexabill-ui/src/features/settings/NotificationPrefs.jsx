import { useState } from 'react'
import { Bell, Volume2 } from 'lucide-react'
import { getSoundSettings, setSoundSettings, playSound } from '../../utils/sounds'

/**
 * Notification settings that work today: in-app alerts live under the bell in the top bar,
 * and sounds for a saved payment and a new important alert can be turned on for this device.
 * Email, SMS and WhatsApp alerts need server work and are not offered here.
 */
export default function NotificationPrefs() {
  const [sound, setSound] = useState(getSoundSettings)
  const update = (next) => setSound(setSoundSettings(next))
  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-neutral-100 text-neutral-700"><Bell className="h-5 w-5" aria-hidden /></span>
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-text-primary">In-app alerts</h2>
            <p className="mt-0.5 text-[14px] text-neutral-600">Overdue bills, low stock and system notices appear under the bell in the top bar. Open it to mark them read or clear the ones that are resolved.</p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-white p-4 shadow-card sm:p-5" aria-labelledby="sound-title">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-neutral-100 text-neutral-700"><Volume2 className="h-5 w-5" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h2 id="sound-title" className="text-[17px] font-semibold text-text-primary">Sounds on this device</h2>
            <p className="mt-0.5 text-[14px] text-neutral-600">A short tone when a payment is saved and when a new important alert arrives. Never for ordinary clicks. Off unless you turn it on.</p>
            <label className="mt-3 flex min-h-[44px] items-center justify-between gap-3 border-t border-black/[0.06] pt-3">
              <span className="text-[15px] text-text-primary">Play sounds</span>
              <input type="checkbox" role="switch" checked={sound.enabled} onChange={(e) => update({ enabled: e.target.checked })} className="h-5 w-5 accent-primary-600" />
            </label>
            <label className="flex min-h-[44px] items-center justify-between gap-3">
              <span className="text-[15px] text-text-primary">Volume</span>
              <input type="range" min="0" max="1" step="0.1" value={sound.volume} disabled={!sound.enabled} onChange={(e) => update({ volume: Number(e.target.value) })} className="w-40 accent-primary-600 disabled:opacity-40" aria-label="Sound volume" />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn btn-secondary min-h-[36px] px-3 text-[13px]" onClick={() => playSound('success', { force: true })}>Play payment sound</button>
              <button type="button" className="btn btn-secondary min-h-[36px] px-3 text-[13px]" onClick={() => playSound('alert', { force: true })}>Play alert sound</button>
            </div>
          </div>
        </div>
      </section>

      <p className="text-[13px] text-neutral-500">Email, SMS and WhatsApp alerts are not available yet. They need server support before they can be offered here.</p>
    </div>
  )
}
