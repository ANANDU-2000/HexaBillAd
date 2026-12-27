import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Save, Download, Printer, ChevronDown } from 'lucide-react'
import { agreementsAPI } from '../../services/documentsApi'
import { getSetting } from '../../utils/settingsKeys'
import { localDateString } from '../../utils/dateFormat'
import { useAuthedImageSrc } from '../../utils/useAuthedImageSrc'
import BackLink from '../../components/ui/BackLink'
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard'

function downloadBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    window.URL.revokeObjectURL(url)
    document.body.removeChild(a)
  }, 1000)
}

function openPdfBlob(blob) {
  const url = window.URL.createObjectURL(blob)
  window.open(url, '_blank')
  setTimeout(() => window.URL.revokeObjectURL(url), 60_000)
}

const display = (v) => (v?.trim() ? v : '________________')

export default function AgreementEditorPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const [agreementNo, setAgreementNo] = useState('')
  const [agreementDate, setAgreementDate] = useState(() => localDateString())
  const [status, setStatus] = useState('Draft')
  const [secondPartyName, setSecondPartyName] = useState('')
  const [secondPartyLicense, setSecondPartyLicense] = useState('')
  const [secondPartyAddress, setSecondPartyAddress] = useState('')
  const [secondPartyMobile, setSecondPartyMobile] = useState('')
  const [first, setFirst] = useState({
    firstPartyName: '',
    firstPartyLicense: 'CN-4937175',
    firstPartyAddress: '',
    firstPartyMobile: '',
    firstPartyEmail: '',
    firstPartyWebsite: '',
    firstPartyPhones: '',
    footerAddress: '',
  })
  const [whereasText, setWhereasText] = useState('')
  const [clauses, setClauses] = useState([])
  const [savedId, setSavedId] = useState(id ? Number(id) : null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [baseline, setBaseline] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  // UIX-003: tenant storage logos need the auth header, so load them through the API client.
  const logoSrc = useAuthedImageSrc(logoUrl)
  const [autoSaveStatus, setAutoSaveStatus] = useState('')
  const autoSaveTimer = useRef(null)
  const persistRef = useRef(null)
  const isDirtyRef = useRef(false)
  const skipAutoSave = useRef(true)

  const serializeForm = useCallback(
    (s) =>
      JSON.stringify({
        agreementDate: s.agreementDate,
        status: s.status,
        secondPartyName: s.secondPartyName || '',
        secondPartyLicense: s.secondPartyLicense || '',
        secondPartyAddress: s.secondPartyAddress || '',
        secondPartyMobile: s.secondPartyMobile || '',
      }),
    []
  )

  const currentSnapshot = useMemo(
    () =>
      serializeForm({
        agreementDate,
        status,
        secondPartyName,
        secondPartyLicense,
        secondPartyAddress,
        secondPartyMobile,
      }),
    [serializeForm, agreementDate, status, secondPartyName, secondPartyLicense, secondPartyAddress, secondPartyMobile]
  )

  const isDirty = Boolean(baseline) && currentSnapshot !== baseline
  isDirtyRef.current = isDirty
  const unsavedDialog = useUnsavedChangesGuard(isDirty)

  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (!isDirty) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  useEffect(() => {
    if (skipAutoSave.current) {
      skipAutoSave.current = false
      return undefined
    }
    if (!isDirty || !baseline) return undefined
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(async () => {
      if (!isDirtyRef.current || !persistRef.current) return
      setAutoSaveStatus('saving')
      try {
        await persistRef.current()
        setAutoSaveStatus('saved')
        setTimeout(() => setAutoSaveStatus(''), 2000)
      } catch {
        setAutoSaveStatus('error')
      }
    }, 1200)
    return () => {
      if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)
    }
  }, [currentSnapshot, isDirty, baseline])

  useEffect(() => {
    if (!first.firstPartyName) return
    const second = display(secondPartyName)
    setWhereasText(
      `Whereas, ${first.firstPartyName} is a licensed Ice popsicles and Sip up Distributors based in UAE an ${second} is Licensed trader selling products directly to the customers, both parties agreed on the following points:`
    )
  }, [first.firstPartyName, secondPartyName])

  const applyDto = (a, { setClean = false } = {}) => {
    const next = {
      agreementDate: String(a.agreementDate || '').slice(0, 10) || localDateString(),
      status: a.status || 'Draft',
      secondPartyName: a.secondPartyName || '',
      secondPartyLicense: a.secondPartyLicense || '',
      secondPartyAddress: a.secondPartyAddress || '',
      secondPartyMobile: a.secondPartyMobile || '',
    }
    setAgreementNo(a.agreementNo || '')
    setAgreementDate(next.agreementDate)
    setStatus(next.status)
    setSecondPartyName(next.secondPartyName)
    setSecondPartyLicense(next.secondPartyLicense)
    setSecondPartyAddress(next.secondPartyAddress)
    setSecondPartyMobile(next.secondPartyMobile)
    setSavedId(a.id || null)
    setFirst({
      firstPartyName: a.firstPartyName || '',
      firstPartyLicense: a.firstPartyLicense || 'CN-4937175',
      firstPartyAddress: a.firstPartyAddress || '',
      firstPartyMobile: a.firstPartyMobile || '',
      firstPartyEmail: a.firstPartyEmail || '',
      firstPartyWebsite: a.firstPartyWebsite || '',
      firstPartyPhones: a.firstPartyPhones || '',
      footerAddress: a.footerAddress || '',
    })
    if (Array.isArray(a.clauses) && a.clauses.length) setClauses(a.clauses)
    if (a.whereasText) setWhereasText(a.whereasText)
    if (setClean) {
      setBaseline(serializeForm(next))
      skipAutoSave.current = true
    }
  }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        if (isEdit) {
          const res = await agreementsAPI.get(id)
          const a = res?.data ?? res
          if (cancelled || !a) return
          applyDto(a, { setClean: true })
        } else {
          const res = await agreementsAPI.previewBlank()
          const a = res?.data ?? res
          if (cancelled || !a) return
          applyDto(
            { ...a, id: null, agreementNo: '', secondPartyName: '', secondPartyLicense: '', secondPartyAddress: '', secondPartyMobile: '' },
            { setClean: true }
          )
        }
      } catch (e) {
        if (!cancelled) setError(e?.response?.data?.message || 'Failed to load')
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per id
  }, [id, isEdit])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { settingsAPI } = await import('../../services/index')
        const res = await settingsAPI.getCompanySettings()
        const raw = res?.data ?? res ?? {}
        const dict = raw.data && typeof raw.data === 'object' && !raw.legalNameEn ? raw.data : raw
        if (!cancelled) {
          setLogoUrl(getSetting(dict, 'logoPath') || getSetting(dict, 'LogoPath') || getSetting(dict, 'logoUrl') || getSetting(dict, 'LogoUrl') || getSetting(dict, 'COMPANY_LOGO') || '')
        }
      } catch {
        /* optional */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const payload = () => ({
    agreementDate,
    secondPartyName,
    secondPartyLicense,
    secondPartyAddress,
    secondPartyMobile,
    status,
  })

  const persist = async () => {
    const res = savedId
      ? await agreementsAPI.update(savedId, payload())
      : await agreementsAPI.create(payload())
    const a = res?.data ?? res
    applyDto(a, { setClean: true })
    window.dispatchEvent(new CustomEvent('dataUpdated'))
    if (!isEdit && a.id) navigate(`/agreements/${a.id}`, { replace: true })
    return a.id
  }
  persistRef.current = persist

  const onFieldKeyDown = (e, nextSelector) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (nextSelector) document.querySelector(nextSelector)?.focus()
  }

  const save = async () => {
    setError('')
    setSaving(true)
    try {
      await persist()
    } catch (e) {
      setError(e?.response?.data?.message || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const handlePdf = async (format, mode, layout = 'full') => {
    setError('')
    setSaving(true)
    try {
      let aid = savedId
      if (!aid || isDirty) {
        aid = await persist()
      }
      const blob = await agreementsAPI.getPdf(aid, format, layout)
      const name = `${agreementNo || 'AGR'}_${format}.pdf`
      if (mode === 'download') downloadBlob(blob, name)
      else openPdfBlob(blob)
    } catch (e) {
      setError(e?.response?.data?.message || 'PDF failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="p-2 md:p-3 w-full max-w-full flex flex-col gap-2">
      {unsavedDialog}
      <BackLink to="/agreements" label="Back to agreements" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-text-primary">{isEdit ? 'Edit agreement' : 'New agreement'}</h1>
          <p className="text-xs text-text-secondary">
            {agreementNo || 'Will assign AGR-n on save'}
            {isDirty ? <span className="ml-2 text-warning-fg font-medium">· Unsaved changes</span> : null}
            {autoSaveStatus === 'saving' ? <span className="ml-2 text-text-secondary">· Auto-saving…</span> : null}
            {autoSaveStatus === 'saved' ? <span className="ml-2 text-success-fg">· Auto-saved</span> : null}
            {autoSaveStatus === 'error' ? <span className="ml-2 text-error">· Auto-save failed</span> : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/agreements" className="inline-flex min-h-touch min-w-touch items-center justify-center px-3 text-sm border rounded-md">List</Link>
          <button
            type="button"
            onClick={save}
            disabled={saving || !isDirty}
            className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] text-sm rounded-md disabled:opacity-50 ${
 isDirty ? 'bg-primary-600 hover:bg-primary-700 text-white' : 'border text-text-secondary bg-slate-50'
 }`}
          >
            <Save className="w-4 h-4" /> {saving ? 'Saving…' : isDirty ? 'Save changes' : 'Saved'}
          </button>
          <button type="button" onClick={() => handlePdf('A4', 'download', 'full')} disabled={saving} className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] text-sm border rounded-md disabled:opacity-50">
            <Download className="w-4 h-4" /> Download PDF
          </button>
          <button type="button" onClick={() => handlePdf('A4', 'print', 'body')} disabled={saving} className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] text-sm border rounded-md disabled:opacity-50" title="Body only — for pre-printed letterhead paper">
            <Printer className="w-4 h-4" /> Print Letterhead
          </button>
          <button type="button" onClick={() => handlePdf('A4', 'print', 'full')} disabled={saving} className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] text-sm border rounded-md disabled:opacity-50" title="Full document with header and footer">
            <Printer className="w-4 h-4" /> Print Full
          </button>
        </div>
      </div>
      {error && <div className="text-sm text-neutral-800 bg-white border border-neutral-200 rounded px-3 py-2">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
        <div className="rounded-2xl bg-white p-4 space-y-3">
          <h2 className="text-[15px] font-semibold text-neutral-900">Second party</h2>
          <p className="text-xs text-text-secondary">These fields start blank. The first party comes from your company&apos;s letter template.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-xs space-y-1">
              <span className="text-text-secondary">Date</span>
              <input type="date" className="w-full border rounded px-2 py-1.5 text-sm" value={agreementDate} onChange={(e) => setAgreementDate(e.target.value)} />
            </label>
            <label className="text-xs space-y-1">
              <span className="text-text-secondary">Status</span>
              <select className="w-full border rounded px-2 py-1.5 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="Draft">Draft</option>
                <option value="Final">Final</option>
              </select>
            </label>
          </div>
          <label className="text-xs space-y-1 block">
            <span className="text-text-secondary">Second Party Name</span>
            <input aria-label="Blank until typed"
              data-agr-field="name"
              className="w-full border rounded px-2 py-1.5 text-sm"
              value={secondPartyName}
              onChange={(e) => setSecondPartyName(e.target.value)}
              onKeyDown={(e) => onFieldKeyDown(e, '[data-agr-field="license"]')}
              placeholder="Blank until typed"
            />
          </label>
          <label className="text-xs space-y-1 block">
            <span className="text-text-secondary">License</span>
            <input
              data-agr-field="license"
              className="w-full border rounded px-2 py-1.5 text-sm"
              value={secondPartyLicense}
              onChange={(e) => setSecondPartyLicense(e.target.value)}
              onKeyDown={(e) => onFieldKeyDown(e, '[data-agr-field="address"]')}
            />
          </label>
          <label className="text-xs space-y-1 block">
            <span className="text-text-secondary">Address / Location</span>
            <input
              data-agr-field="address"
              className="w-full border rounded px-2 py-1.5 text-sm"
              value={secondPartyAddress}
              onChange={(e) => setSecondPartyAddress(e.target.value)}
              onKeyDown={(e) => onFieldKeyDown(e, '[data-agr-field="mobile"]')}
            />
          </label>
          <label className="text-xs space-y-1 block">
            <span className="text-text-secondary">Mobile</span>
            <input
              data-agr-field="mobile"
              className="w-full border rounded px-2 py-1.5 text-sm"
              value={secondPartyMobile}
              onChange={(e) => setSecondPartyMobile(e.target.value)}
            />
          </label>
          {/* The first party is fixed by the company template, so it folds away. */}
          <details className="group rounded-xl bg-neutral-50 px-3 py-1 text-xs [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex min-h-[40px] cursor-pointer list-none items-center justify-between gap-2 text-[13px] font-semibold text-neutral-800">
              <span>First party <span className="font-normal text-neutral-500">· {first.firstPartyName || 'from your template'}</span></span>
              <ChevronDown className="h-4 w-4 shrink-0 text-neutral-500 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="space-y-1 pb-2">
              <div>{first.firstPartyName || '—'}</div>
              <div>License: {first.firstPartyLicense}</div>
              <div>{first.firstPartyAddress}</div>
              <div>{first.firstPartyMobile}</div>
            </div>
          </details>
        </div>

        <div className="border rounded-lg bg-white p-5 md:p-6 max-w-[210mm] mx-auto xl:mx-0 shadow-sm">
          <div className="flex items-start gap-2 mb-4 pb-3">
            {logoSrc ? (
              <img src={logoSrc} alt="" className="h-10 w-10 object-contain shrink-0" onError={(e) => { e.currentTarget.style.display = 'none' }} />
            ) : null}
            <div className="flex-1 text-center text-[#E67E22] font-bold text-sm leading-relaxed">
              {first.firstPartyName || 'First Party'}
            </div>
          </div>
          <div className="text-center font-bold underline text-base mb-2 ">BUSINESS DEVELOPMENT AGREEMENT</div>
          <div className="text-center text-sm mb-6 underline">DATE-{agreementDate ? agreementDate.split('-').reverse().join('/') : ''}</div>

          <div className="text-sm leading-relaxed space-y-1.5 mb-5">
            <div className="font-semibold">First party:</div>
            <div>{first.firstPartyName}</div>
            <div>License number: {first.firstPartyLicense}</div>
            <div>{first.firstPartyAddress}</div>
            <div>Mob: {first.firstPartyMobile}</div>
          </div>
          <div className="text-sm leading-relaxed space-y-1.5 mb-5">
            <div className="font-semibold">Second Party</div>
            <div>Name: {display(secondPartyName)}</div>
            <div>License number: {display(secondPartyLicense)}</div>
            <div>{display(secondPartyAddress)}</div>
            <div>Mob: {display(secondPartyMobile)}</div>
          </div>
          <p className="text-sm leading-loose mb-5">{whereasText}</p>
          <ul className="text-sm leading-relaxed space-y-3 mb-10 list-none pl-0">
            {clauses.map((c, idx) => (
              <li key={idx} className={idx >= 2 ? 'pl-4' : ''}>
                {idx >= 2 ? '❖ ' : '• '}
                {c}
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 text-sm pt-6">
            <div>
              <div className="font-semibold">First Party:</div>
              <div className="text-xs mt-2 leading-relaxed">{first.firstPartyName}</div>
              <div className="border-t border-black pt-1 mt-14" />
            </div>
            <div>
              <div className="font-semibold">Second Party</div>
              <div className="text-xs mt-2 leading-relaxed">{display(secondPartyName)}</div>
              <div className="border-t border-black pt-1 mt-14" />
            </div>
          </div>
          <div className="mt-10 pt-4 border-t text-xs text-center text-text-secondary space-y-1.5 leading-relaxed">
            <div className="font-semibold text-text-primary">{first.firstPartyName}</div>
            <div>{first.footerAddress}</div>
            <div>{first.firstPartyPhones}</div>
            <div>{[first.firstPartyEmail, first.firstPartyWebsite].filter(Boolean).join('  |  ')}</div>
          </div>
        </div>
      </div>
    </div>
  )
}
