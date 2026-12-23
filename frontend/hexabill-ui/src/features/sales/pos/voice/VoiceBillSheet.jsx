import { useCallback, useEffect, useMemo, useState } from 'react'
import { Mic, Square, X, Check, AlertTriangle, Search, Trash2, Volume2, Lock } from 'lucide-react'
import { useVoiceRecorder } from './useVoiceRecorder'
import { voiceBillApi } from './voiceBillApi'
import {
  VOICE_LANGUAGE_NAMES, VOICE_MAX_SECONDS, voiceMessage, resolveCustomer, reviewLines, pickProduct, setQty,
  reviewProblems, cartLinesFromRows, duplicateCheckLines, duplicateMessage,
} from './voiceBillDraft'

const LANGUAGE_KEY = 'hexabill.voiceBill.language'
const LANGUAGES = [
  { id: 'ml', label: 'മലയാളം' },
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'हिन्दी' },
  { id: 'ur', label: 'اردو' },
  { id: 'ar', label: 'العربية' },
  { id: 'ta', label: 'தமிழ்' },
]

function readLanguage () {
  try { return localStorage.getItem(LANGUAGE_KEY) || 'ml' } catch { return 'ml' }
}

function speak (text, lang) {
  try {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return
    window.speechSynthesis.cancel()
    const u = new window.SpeechSynthesisUtterance(text)
    u.lang = lang === 'ml' ? 'ml-IN' : lang === 'hi' ? 'hi-IN' : lang === 'ar' ? 'ar-AE' : lang === 'ur' ? 'ur-PK' : lang === 'ta' ? 'ta-IN' : 'en-GB'
    window.speechSynthesis.speak(u)
  } catch { /* read aloud is optional */ }
}

function Message ({ code }) {
  const m = voiceMessage(code)
  return (
    <div className="space-y-1">
      <p className="text-lg font-bold">{m.en}</p>
      {m.ml && <p className="text-base text-neutral-600" lang="ml">{m.ml}</p>}
    </div>
  )
}

/**
 * Full-screen voice billing sheet for POS: listen, read, check. "Put on bill" fills the normal POS cart; the driver then
 * saves with the usual Save button, so VAT, stock rules, credit checks and the submit key all still apply. Nothing is saved here.
 */
export default function VoiceBillSheet ({ open, onClose, customers, products, vatPercent, formatMoney, onApply }) {
  const rec = useVoiceRecorder()
  const [phase, setPhase] = useState('listening') // listening | working | review | error
  const [errorCode, setErrorCode] = useState(null)
  const [heard, setHeard] = useState('')
  const [customerState, setCustomerState] = useState(null)
  const [rows, setRows] = useState([])
  const [duplicate, setDuplicate] = useState(null)
  const [applying, setApplying] = useState(false)
  const [language, setLanguage] = useState(readLanguage)

  const begin = useCallback(async () => {
    setPhase('listening'); setErrorCode(null); setDuplicate(null)
    const ok = await rec.start()
    if (!ok) { setPhase('error'); return }
    const clip = await rec.waitForClip()
    if (!clip) return
    if (clip.size < 1500) { setErrorCode('no_audio'); setPhase('error'); return }
    setPhase('working')
    const res = await voiceBillApi.read(clip, VOICE_LANGUAGE_NAMES[language])
    if (!res.ok) { setErrorCode(res.code || 'read_failed'); setPhase('error'); return }
    const draft = res.data || {}
    setHeard(draft.heard || '')
    setCustomerState(resolveCustomer(draft.customer, customers))
    setRows(reviewLines(draft.lines, products))
    setPhase('review')
  }, [rec, language, customers, products])

  useEffect(() => {
    if (open) begin()
    else rec.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => { if (rec.error) { setErrorCode(rec.error); setPhase('error') } }, [rec.error])

  const problems = useMemo(() => reviewProblems(customerState, rows), [customerState, rows])
  const previewLines = useMemo(() => cartLinesFromRows(rows, vatPercent), [rows, vatPercent])
  const previewTotal = previewLines.reduce((sum, l) => sum + (Number(l.lineTotal) || 0), 0)

  const close = () => { rec.cancel(); onClose?.() }

  const changeLanguage = (id) => {
    setLanguage(id)
    try { localStorage.setItem(LANGUAGE_KEY, id) } catch { /* storage blocked */ }
  }

  const apply = async (force = false) => {
    if (!problems.canApply || applying) return
    const customer = customerState.customer
    const lines = cartLinesFromRows(rows, vatPercent)
    if (!force) {
      setApplying(true)
      const dup = await voiceBillApi.duplicateCheck(Number(customer.id), duplicateCheckLines(lines))
      setApplying(false)
      if (dup.ok && dup.data?.duplicate) { setDuplicate(dup.data); return }
    }
    onApply?.(customer, lines)
    onClose?.()
  }

  const readAloud = () => {
    const parts = []
    if (customerState?.customer) parts.push(customerState.customer.name)
    rows.filter((r) => !r.removed && r.status === 'ok').forEach((r) => parts.push(`${r.qty || ''} ${r.product.unitType || ''} ${r.product.nameEn}`))
    speak(parts.join('. '), language)
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-white text-neutral-900" role="dialog" aria-modal="true" aria-label="Voice bill" data-testid="voice-bill-sheet">
      <div className="flex items-center gap-3 border-b border-neutral-200 px-4 py-3">
        <button type="button" onClick={close} className="inline-flex h-12 w-12 items-center justify-center rounded-full hover:bg-neutral-100" aria-label="Close voice bill">
          <X className="h-7 w-7" aria-hidden />
        </button>
        <h2 className="flex-1 text-xl font-bold">{phase === 'review' ? 'Check bill' : 'Voice bill'}</h2>
        {phase === 'review' ? (
          <button type="button" onClick={readAloud} className="inline-flex h-11 items-center gap-2 rounded-full border border-neutral-300 px-4 text-base font-semibold">
            <Volume2 className="h-5 w-5" aria-hidden /> Read aloud
          </button>
        ) : (
          <select
            value={language}
            onChange={(e) => changeLanguage(e.target.value)}
            disabled={phase !== 'listening' && phase !== 'error'}
            className="h-11 rounded-full border border-neutral-300 bg-white px-3 text-base font-semibold"
            aria-label="Language you speak"
          >
            {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        )}
      </div>

      {phase === 'listening' && (
        <div className="flex flex-1 flex-col items-center justify-between px-6 py-10 text-center">
          <div>
            <p className="text-3xl font-bold">Speak now</p>
            <p className="mt-2 text-xl text-neutral-500" lang="ml">ഇപ്പോൾ പറയൂ</p>
            <p className="mt-6 text-lg text-neutral-600">Say the shop, then each item and how many. Example: "Al Noor shop, 10 box chicken"</p>
          </div>
          <div className="flex h-32 items-end gap-2" aria-hidden>
            {[0.3, 0.6, 1, 0.7, 0.9, 0.5, 0.8, 0.4].map((f, i) => (
              <div key={i} className="w-3 rounded-full bg-primary-400 transition-all" style={{ height: `${Math.max(10, rec.level * f * 120)}px` }} />
            ))}
          </div>
          <p className="text-2xl font-bold tabular-nums">0:{String(rec.seconds).padStart(2, '0')} <span className="text-neutral-400">/ 0:{VOICE_MAX_SECONDS}</span></p>
          <button
            type="button"
            onClick={() => rec.stop()}
            className="flex h-28 w-28 items-center justify-center rounded-full bg-red-600 text-white shadow-[0_0_0_14px_rgba(220,38,38,0.2)]"
            aria-label="Stop recording"
          >
            <Square className="h-10 w-10 fill-white" aria-hidden />
          </button>
          <p className="text-xl font-bold">Tap to stop</p>
        </div>
      )}

      {phase === 'working' && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center" aria-live="polite">
          <div className="h-14 w-14 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" aria-hidden />
          <p className="text-2xl font-bold">Reading your bill…</p>
        </div>
      )}

      {phase === 'error' && (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center" role="alert">
          <AlertTriangle className="h-14 w-14 text-amber-500" aria-hidden />
          <Message code={errorCode || 'read_failed'} />
          <div className="flex w-full max-w-sm flex-col gap-3">
            {!['monthly_limit', 'user_daily_limit', 'voice_off', 'voice_unavailable', 'not_approved', 'mic_missing', 'bad_format'].includes(errorCode) && (
              <button type="button" onClick={begin} className="h-14 rounded-2xl bg-primary-600 text-xl font-bold text-white">
                <Mic className="mr-2 inline h-6 w-6" aria-hidden /> Speak again
              </button>
            )}
            <button type="button" onClick={close} className="h-14 rounded-2xl border-2 border-neutral-300 text-xl font-bold">Type the bill</button>
          </div>
        </div>
      )}

      {phase === 'review' && (
        <>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 pb-48">
            {heard && <p className="rounded-xl bg-primary-50 px-4 py-3 text-base text-primary-800">I heard: “{heard}”</p>}

            <section className="rounded-2xl border border-neutral-200 p-4" aria-label="Customer">
              <p className="text-sm font-semibold uppercase tracking-wide text-neutral-500">Customer</p>
              {customerState?.status === 'matched' && (
                <div className="mt-1 flex items-center gap-3">
                  <p className="flex-1 text-2xl font-bold">{customerState.customer.name}</p>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-green-600 text-white"><Check className="h-5 w-5" aria-hidden /></span>
                </div>
              )}
              {customerState?.status === 'choose' && (
                <div className="mt-2 space-y-2">
                  <p className="text-lg font-bold">Which shop{customerState.said ? ` for “${customerState.said}”` : ''}?</p>
                  {customerState.choices.map((c) => (
                    <button key={c.id} type="button" onClick={() => setCustomerState({ ...customerState, status: 'matched', customer: c })}
                      className="block w-full rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-left text-lg font-semibold">
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
              {customerState?.status === 'missing' && (
                <p className="mt-1 text-lg font-bold text-red-700">
                  {customerState.said ? `“${customerState.said}” not found.` : 'No shop heard.'} Close and pick the customer, or speak again.
                </p>
              )}
            </section>

            {rows.filter((r) => !r.removed).map((row) => (
              <section key={row.key}
                className={`rounded-2xl border-2 p-3 ${row.status === 'ok' ? 'border-neutral-200' : row.status === 'choose' ? 'border-amber-400 bg-amber-50' : 'border-red-400 bg-red-50'}`}>
                <div className="flex items-center gap-3">
                  <input
                    type="number" inputMode="decimal" min="0" step="any"
                    value={row.qty ?? ''}
                    onChange={(e) => setRows((rs) => rs.map((r) => (r.key === row.key ? setQty(r, e.target.value) : r)))}
                    className="h-16 w-20 rounded-xl bg-neutral-100 text-center text-2xl font-extrabold"
                    aria-label={`Quantity for ${row.product?.nameEn || row.said}`}
                  />
                  <div className="min-w-0 flex-1">
                    {row.status === 'ok' && (
                      <>
                        <p className="text-lg font-bold">{row.product.nameEn} <span className="ml-1 rounded border border-neutral-400 px-1.5 text-xs font-bold text-neutral-600">{row.product.unitType || 'CRTN'}</span></p>
                        {row.warnings.includes('unit_differs') && <p className="text-sm font-semibold text-amber-700">You said {row.unit}; this item is sold by {row.product.unitType || 'CRTN'}.</p>}
                      </>
                    )}
                    {row.status === 'choose' && <p className="text-lg font-bold">Which “{row.said}”?</p>}
                    {row.status === 'missing' && <p className="text-lg font-bold text-red-700">“{row.said}” not found</p>}
                    {!(row.qty > 0) && <p className="text-sm font-semibold text-red-700">Type how many.</p>}
                  </div>
                  <button type="button" onClick={() => setRows((rs) => rs.map((r) => (r.key === row.key ? { ...r, removed: true } : r)))}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100" aria-label={`Remove ${row.said}`}>
                    <Trash2 className="h-5 w-5" aria-hidden />
                  </button>
                </div>
                {row.status === 'choose' && (
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {row.choices.map((p) => (
                      <button key={p.id} type="button" onClick={() => setRows((rs) => rs.map((r) => (r.key === row.key ? pickProduct(r, p) : r)))}
                        className="rounded-xl border-2 border-amber-400 bg-white px-3 py-2 text-left text-base font-semibold">
                        {p.nameEn} <span className="text-sm text-neutral-500">· {p.unitType || 'CRTN'}</span>
                      </button>
                    ))}
                  </div>
                )}
                {row.status === 'missing' && (
                  <p className="mt-2 flex items-center gap-2 text-base text-red-700"><Search className="h-4 w-4" aria-hidden /> Remove it here and add it in the bill by search.</p>
                )}
              </section>
            ))}
          </div>

          <div className="fixed inset-x-0 bottom-0 border-t border-neutral-200 bg-white px-4 pb-6 pt-3">
            {duplicate ? (
              <div className="space-y-3" role="alert">
                <p className="flex items-start gap-2 text-lg font-bold text-amber-800"><AlertTriangle className="mt-1 h-5 w-5 shrink-0" aria-hidden />{duplicateMessage(duplicate)}</p>
                <div className="flex gap-3">
                  <button type="button" onClick={close} className="h-14 flex-1 rounded-2xl bg-primary-600 text-xl font-bold text-white">No, close</button>
                  <button type="button" onClick={() => apply(true)} className="h-14 flex-1 rounded-2xl border-2 border-neutral-300 text-lg font-bold">Yes, add again</button>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-base text-neutral-600">Estimated total incl. VAT</span>
                  <span className="text-2xl font-extrabold tabular-nums">{formatMoney ? formatMoney(previewTotal) : previewTotal.toFixed(2)}</span>
                </div>
                <div className="flex gap-3">
                  <button type="button" onClick={begin} className="inline-flex h-14 w-16 items-center justify-center rounded-2xl border-2 border-neutral-300" aria-label="Speak again">
                    <Mic className="h-7 w-7" aria-hidden />
                  </button>
                  <button type="button" onClick={() => apply(false)} disabled={!problems.canApply || applying}
                    className={`h-14 flex-1 rounded-2xl text-xl font-bold ${problems.canApply ? 'bg-green-600 text-white' : 'bg-neutral-300 text-neutral-600'}`}>
                    {problems.canApply ? (applying ? 'Checking…' : 'Put on bill') : `Fix ${problems.toFix} ${problems.toFix === 1 ? 'item' : 'items'} first`}
                  </button>
                </div>
                <p className="mt-2 text-center text-sm text-neutral-500">Prices update to this shop's last price on the bill. You save the bill as usual.</p>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}

/** The mic button for POS. Grey with a lock when the limit is reached; hidden when the add-on is off. */
export function VoiceBillButton ({ mic, onOpen, disabled, variant = 'inline' }) {
  if (!mic?.show) return null
  const blocked = mic.blocked
  const title = blocked ? voiceMessage(mic.code).en : 'Speak the bill'
  if (variant === 'floating') {
    return (
      <button type="button" onClick={blocked ? undefined : onOpen} disabled={disabled} aria-disabled={blocked} title={title}
        className={`md:hidden fixed bottom-24 right-4 z-40 flex h-16 w-16 items-center justify-center rounded-full shadow-lg ${blocked ? 'bg-neutral-300 text-neutral-600' : 'bg-primary-600 text-white'}`}
        aria-label={title} data-testid="voice-bill-fab">
        <Mic className="h-8 w-8" aria-hidden />
        {blocked && <Lock className="absolute bottom-1 right-1 h-5 w-5 rounded-full bg-white p-0.5 text-neutral-700" aria-hidden />}
      </button>
    )
  }
  return (
    <button type="button" onClick={blocked ? undefined : onOpen} disabled={disabled} aria-disabled={blocked} title={title}
      className={`hidden md:inline-flex h-touch items-center gap-1.5 rounded-lg border-2 px-3 text-sm font-bold disabled:opacity-50 xl:h-9 ${blocked ? 'border-neutral-300 bg-neutral-100 text-neutral-500' : 'border-primary-600 bg-primary-600 text-white hover:bg-primary-700'}`}
      data-testid="voice-bill-button">
      {blocked ? <Lock className="h-5 w-5" aria-hidden /> : <Mic className="h-5 w-5" aria-hidden />}
      {blocked ? 'Voice limit' : 'Speak bill'}
    </button>
  )
}
