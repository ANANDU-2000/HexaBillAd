import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Save, Download, Printer } from 'lucide-react'
import { salaryCertificatesAPI } from '../../services/documentsApi'
import { getSetting } from '../../utils/settingsKeys'
import { localDateString } from '../../utils/dateFormat'
import { useAuthedImageSrc } from '../../utils/useAuthedImageSrc'
import { amountToWordsUpper } from '../../utils/amountToWords'
import OverflowMenu from '../../components/ui/OverflowMenu'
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

const display = (v) => (v?.toString().trim() ? v.toString().trim() : '________________')

function formatDisplayDate(iso) {
  if (!iso) return '________________'
  const parts = String(iso).slice(0, 10).split('-')
  if (parts.length !== 3) return iso
  return `${parts[2]}/${parts[1]}/${parts[0]}`
}

function formatJoiningDisplay(iso) {
  if (!iso) return '________________'
  const parts = String(iso).slice(0, 10).split('-')
  if (parts.length !== 3) return iso
  return `${parts[2]}-${parts[1]}-${parts[0]}`
}

export default function SalaryCertificateEditorPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const [certificateNo, setCertificateNo] = useState('')
  const [certificateDate, setCertificateDate] = useState(() => localDateString())
  const [status, setStatus] = useState('Draft')
  const [recipient, setRecipient] = useState('')
  const [employeeName, setEmployeeName] = useState('')
  const [passportNumber, setPassportNumber] = useState('')
  const [employeeNationality, setEmployeeNationality] = useState('')
  const [joiningDate, setJoiningDate] = useState('')
  const [designation, setDesignation] = useState('')
  const [monthlySalary, setMonthlySalary] = useState('')
  const [monthlySalaryWords, setMonthlySalaryWords] = useState('')
  const [employeePhone, setEmployeePhone] = useState('')
  const [signatoryName, setSignatoryName] = useState('')
  const [signatoryTitle, setSignatoryTitle] = useState('')
  const [company, setCompany] = useState({
    companyName: '',
    companyPhone: '',
    companyEmail: '',
    companyWebsite: '',
    footerAddress: '',
  })
  const [savedId, setSavedId] = useState(id ? Number(id) : null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [baseline, setBaseline] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  // UIX-003: tenant storage logos need the auth header, so load them through the API client.
  const logoSrc = useAuthedImageSrc(logoUrl)
  const [autoSaveStatus, setAutoSaveStatus] = useState('')
  /** Track if user manually edited words so we don't overwrite their custom text */
  const wordsTouchedRef = useRef(false)
  const autoSaveTimer = useRef(null)
  const persistRef = useRef(null)
  const isDirtyRef = useRef(false)
  const skipAutoSave = useRef(true)

  const serializeForm = useCallback(
    (s) =>
      JSON.stringify({
        certificateDate: s.certificateDate,
        status: s.status,
        recipient: s.recipient || '',
        employeeName: s.employeeName || '',
        passportNumber: s.passportNumber || '',
        employeeNationality: s.employeeNationality || '',
        joiningDate: s.joiningDate || '',
        designation: s.designation || '',
        monthlySalary: s.monthlySalary || '',
        monthlySalaryWords: s.monthlySalaryWords || '',
        employeePhone: s.employeePhone || '',
        signatoryName: s.signatoryName || '',
        signatoryTitle: s.signatoryTitle || '',
      }),
    []
  )

  const currentSnapshot = useMemo(
    () =>
      serializeForm({
        certificateDate,
        status,
        recipient,
        employeeName,
        passportNumber,
        employeeNationality,
        joiningDate,
        designation,
        monthlySalary,
        monthlySalaryWords,
        employeePhone,
        signatoryName,
        signatoryTitle,
      }),
    [
      serializeForm,
      certificateDate,
      status,
      recipient,
      employeeName,
      passportNumber,
      employeeNationality,
      joiningDate,
      designation,
      monthlySalary,
      monthlySalaryWords,
      employeePhone,
      signatoryName,
      signatoryTitle,
    ]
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

  const applyDto = (a, { setClean = false } = {}) => {
    const next = {
      certificateDate: String(a.certificateDate || '').slice(0, 10) || localDateString(),
      status: a.status || 'Draft',
      recipient: a.recipient || '',
      employeeName: a.employeeName || '',
      passportNumber: a.passportNumber || '',
      employeeNationality: a.employeeNationality || '',
      joiningDate: a.joiningDate ? String(a.joiningDate).slice(0, 10) : '',
      designation: a.designation || '',
      monthlySalary: a.monthlySalary != null && a.monthlySalary !== '' ? String(a.monthlySalary) : '',
      monthlySalaryWords: a.monthlySalaryWords || '',
      employeePhone: a.employeePhone || '',
      signatoryName: a.signatoryName || '',
      signatoryTitle: a.signatoryTitle || '',
    }
    setCertificateNo(a.certificateNo || '')
    setCertificateDate(next.certificateDate)
    setStatus(next.status)
    setRecipient(next.recipient)
    setEmployeeName(next.employeeName)
    setPassportNumber(next.passportNumber)
    setEmployeeNationality(next.employeeNationality)
    setJoiningDate(next.joiningDate)
    setDesignation(next.designation)
    setMonthlySalary(next.monthlySalary)
    setMonthlySalaryWords(next.monthlySalaryWords)
    wordsTouchedRef.current = Boolean(next.monthlySalaryWords?.trim())
    setEmployeePhone(next.employeePhone)
    setSignatoryName(next.signatoryName)
    setSignatoryTitle(next.signatoryTitle)
    setSavedId(a.id || null)
    setCompany({
      companyName: a.companyName || '',
      companyPhone: a.companyPhone || '',
      companyEmail: a.companyEmail || '',
      companyWebsite: a.companyWebsite || '',
      footerAddress: a.footerAddress || '',
    })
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
          const res = await salaryCertificatesAPI.get(id)
          const a = res?.data ?? res
          if (cancelled || !a) return
          applyDto(a, { setClean: true })
        } else {
          const res = await salaryCertificatesAPI.previewBlank()
          const a = res?.data ?? res
          if (cancelled || !a) return
          applyDto(
            {
              ...a,
              id: null,
              certificateNo: '',
              recipient: '',
              employeeName: '',
              passportNumber: '',
              employeeNationality: '',
              joiningDate: null,
              designation: '',
              monthlySalary: null,
              monthlySalaryWords: '',
              employeePhone: '',
            },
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
          setLogoUrl(
            getSetting(dict, 'logoPath') ||
              getSetting(dict, 'LogoPath') ||
              getSetting(dict, 'logoUrl') ||
              getSetting(dict, 'LogoUrl') ||
              getSetting(dict, 'COMPANY_LOGO') ||
              ''
          )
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
    certificateDate,
    recipient,
    employeeName,
    passportNumber,
    employeeNationality,
    joiningDate: joiningDate || null,
    designation,
    monthlySalary: monthlySalary === '' ? null : Number(monthlySalary),
    monthlySalaryWords,
    employeePhone,
    signatoryName,
    signatoryTitle,
    status,
  })

  const persist = async () => {
    const res = savedId
      ? await salaryCertificatesAPI.update(savedId, payload())
      : await salaryCertificatesAPI.create(payload())
    const a = res?.data ?? res
    applyDto(a, { setClean: true })
    window.dispatchEvent(new CustomEvent('dataUpdated'))
    if (!isEdit && a.id) navigate(`/salary-certificates/${a.id}`, { replace: true })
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
      const blob = await salaryCertificatesAPI.getPdf(aid, format, layout)
      const name = `${certificateNo || 'SC'}_${format}.pdf`
      if (mode === 'download') downloadBlob(blob, name)
      else openPdfBlob(blob)
    } catch (e) {
      setError(e?.response?.data?.message || 'PDF failed')
    } finally {
      setSaving(false)
    }
  }

  const bodyPreview = useMemo(() => {
    const salaryNum = monthlySalary?.toString().trim() ? monthlySalary : '________________'
    const wordsAuto = monthlySalaryWords?.trim() || amountToWordsUpper(monthlySalary) || '________________'
    return (
      `This is to certify that ${display(employeeName)} ${display(employeeNationality)} nationality holding passport number ${display(passportNumber)} ` +
      `is working with us since ${formatJoiningDisplay(joiningDate)} as ${display(designation)} And drawing a monthly salary ` +
      `${salaryNum}{${wordsAuto}} inclusive of all allowances. Please note that this letter is only ` +
      `issued upon the request of the above-mentioned employee and does not in no way and under no ` +
      `circumstances constitute any financial responsibility guarantee and/or liability towards the ` +
      `payment of any loan amount(S) to you from our part.`
    )
  }, [
    employeeName,
    employeeNationality,
    passportNumber,
    joiningDate,
    designation,
    monthlySalary,
    monthlySalaryWords,
  ])

  return (
    <div className="w-full max-w-full flex flex-col gap-3">
      {unsavedDialog}
      <BackLink to="/salary-certificates" label="Back to salary certificates" />
      <div data-page-header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 data-keep-size className="text-[22px] font-bold leading-7 tracking-[-0.02em] text-text-primary md:text-[28px] md:leading-[34px] md:tracking-[-0.022em]">
            {isEdit ? 'Edit salary certificate' : 'New salary certificate'}
          </h1>
          <p className="mt-0.5 text-[15px] text-neutral-500">
            {certificateNo || 'Will assign SC-n on save'}
            {isDirty ? <span className="ml-2 text-warning-fg font-medium">· Unsaved changes</span> : null}
            {autoSaveStatus === 'saving' ? <span className="ml-2 text-text-secondary">· Auto-saving…</span> : null}
            {autoSaveStatus === 'saved' ? <span className="ml-2 text-success-fg">· Auto-saved</span> : null}
            {autoSaveStatus === 'error' ? <span className="ml-2 text-error-fg">· Auto-save failed</span> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OverflowMenu
            label="Print or download"
            buttonText="Print or download"
            showLabel
            icon={Printer}
            items={[
              { label: 'Print on letterhead paper', icon: Printer, disabled: saving, onClick: () => handlePdf('A4', 'print', 'body') },
              { label: 'Print full document', icon: Printer, disabled: saving, onClick: () => handlePdf('A4', 'print', 'full') },
              { label: 'Download PDF', icon: Download, disabled: saving, separatorBefore: true, onClick: () => handlePdf('A4', 'download', 'full') },
            ]}
          />
          <button type="button" onClick={save} disabled={saving || !isDirty} className="btn btn-primary disabled:opacity-50">
            <Save className="w-4 h-4" aria-hidden /> {saving ? 'Saving…' : isDirty ? 'Save changes' : 'Saved'}
          </button>
        </div>
      </div>
      {error && <div className="text-sm text-neutral-800 bg-white border border-neutral-200 rounded px-3 py-2">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-4 items-start">
        <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5 space-y-3">
          <p className="text-[13px] text-neutral-500">
            The letter wording is fixed. Fill in the details, then stamp and sign on the left of the printed copy.
          </p>
          <h2 className="pt-1 text-[15px] font-semibold text-text-primary">Letter</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Date</span>
              <input
                type="date"
                className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
                value={certificateDate}
                onChange={(e) => setCertificateDate(e.target.value)}
              />
            </label>
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Status</span>
              <select className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="Draft">Draft</option>
                <option value="Final">Final</option>
              </select>
            </label>
          </div>
          <label className="text-[13px] space-y-1 block">
            <span className="text-text-secondary">To (Bank / Recipient)</span>
            <input aria-label="e.g. DIB"
              data-sc-field="recipient"
              className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              onKeyDown={(e) => onFieldKeyDown(e, '[data-sc-field="name"]')}
              placeholder="e.g. DIB"
            />
          </label>
          <h2 className="border-t border-black/[0.06] pt-4 text-[15px] font-semibold text-text-primary">Employee</h2>
          <label className="text-[13px] space-y-1 block">
            <span className="text-text-secondary">Employee Name</span>
            <input aria-label="e.g. Mr.VIMALPRATHAP"
              data-sc-field="name"
              className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
              value={employeeName}
              onChange={(e) => setEmployeeName(e.target.value)}
              onKeyDown={(e) => onFieldKeyDown(e, '[data-sc-field="passport"]')}
              placeholder="e.g. Mr.VIMALPRATHAP"
            />
          </label>
          <label className="text-[13px] space-y-1 block">
            <span className="text-text-secondary">Passport Number</span>
            <input
              data-sc-field="passport"
              className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
              value={passportNumber}
              onChange={(e) => setPassportNumber(e.target.value)}
              onKeyDown={(e) => onFieldKeyDown(e, '[data-sc-field="nationality"]')}
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Nationality</span>
              <input
                data-sc-field="nationality"
                className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
                value={employeeNationality}
                onChange={(e) => setEmployeeNationality(e.target.value)}
                onKeyDown={(e) => onFieldKeyDown(e, '[data-sc-field="joining"]')}
              />
            </label>
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Working since</span>
              <input
                data-sc-field="joining"
                type="date"
                className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
              />
            </label>
          </div>
          <label className="text-[13px] space-y-1 block">
            <span className="text-text-secondary">Designation / Details</span>
            <input
              data-sc-field="designation"
              className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              onKeyDown={(e) => onFieldKeyDown(e, '[data-sc-field="salary"]')}
              placeholder="e.g. SHOP ASSISTANT{SALES EXCECUTIVE}"
            />
          </label>
          <h2 className="border-t border-black/[0.06] pt-4 text-[15px] font-semibold text-text-primary">Salary and contact</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Monthly Salary</span>
              <input
                data-sc-field="salary"
                type="number" inputMode="decimal"
                min="0"
                step="1"
                className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
                value={monthlySalary}
                onChange={(e) => {
                  const v = e.target.value
                  setMonthlySalary(v)
                  if (!wordsTouchedRef.current) {
                    setMonthlySalaryWords(amountToWordsUpper(v))
                  }
                }}
                onKeyDown={(e) => onFieldKeyDown(e, '[data-sc-field="words"]')}
              />
            </label>
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Salary in words (auto)</span>
              <input aria-label="Auto from salary number"
                data-sc-field="words"
                className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
                value={monthlySalaryWords}
                onChange={(e) => {
                  wordsTouchedRef.current = true
                  setMonthlySalaryWords(e.target.value)
                }}
                onBlur={() => {
                  if (!monthlySalaryWords?.trim() && monthlySalary !== '') {
                    wordsTouchedRef.current = false
                    setMonthlySalaryWords(amountToWordsUpper(monthlySalary))
                  }
                }}
                onKeyDown={(e) => onFieldKeyDown(e, '[data-sc-field="phone"]')}
                placeholder="Auto from salary number"
              />
            </label>
          </div>
          <label className="text-[13px] space-y-1 block">
            <span className="text-text-secondary">Phone Number</span>
            <input aria-label="e.g. 0506918642"
              data-sc-field="phone"
              className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
              value={employeePhone}
              onChange={(e) => setEmployeePhone(e.target.value)}
              placeholder="e.g. 0506918642"
            />
          </label>
          <h2 className="border-t border-black/[0.06] pt-4 text-[15px] font-semibold text-text-primary">Signed by</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Signatory Name</span>
              <input
                className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
                value={signatoryName}
                onChange={(e) => setSignatoryName(e.target.value)}
              />
            </label>
            <label className="text-[13px] space-y-1">
              <span className="text-text-secondary">Signatory Title</span>
              <input
                className="w-full min-h-[40px] rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary"
                value={signatoryTitle}
                onChange={(e) => setSignatoryTitle(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div data-keep-white className="rounded-2xl bg-white p-5 md:p-6 max-w-[210mm] mx-auto xl:mx-0 shadow-card xl:sticky xl:top-[calc(var(--hb-top)+1rem)]">
          <div className="flex items-start gap-3 mb-5 pb-3 border-b border-slate-200">
            {logoSrc ? (
              <img
                src={logoSrc}
                alt=""
                className="h-10 w-10 object-contain shrink-0"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            ) : null}
            <div className="flex-1 text-[#E67E22] font-bold text-sm leading-relaxed">
              {company.companyName}
            </div>
            <div className="text-xs text-right text-text-secondary space-y-1 shrink-0 leading-relaxed">
              <div>{company.companyPhone}</div>
              <div>{company.companyEmail}</div>
              <div>{company.companyWebsite}</div>
            </div>
          </div>

          <div className="text-center font-bold text-base mb-6 ">Sub: SALARY CERTIFICATE</div>
          <div className="text-sm leading-relaxed space-y-2 mb-5">
            <div>DATE:{formatDisplayDate(certificateDate)}</div>
            <div>To; {display(recipient)}</div>
          </div>
          <div className="text-sm leading-relaxed mb-5">Dear Sir/Madam</div>
          <p className="text-sm leading-loose mb-10 whitespace-pre-wrap">{bodyPreview}</p>

          <div className="text-sm leading-relaxed space-y-2 max-w-[240px]">
            <div>Yours faithfully</div>
            <div className="pt-10 font-semibold">{signatoryName || 'Signatory'}</div>
            <div>{signatoryTitle || 'Manager'}</div>
            <div className="border-t border-black pt-1 mt-8 text-xs text-text-secondary">Stamp / signature (left)</div>
            {employeePhone?.trim() ? (
              <div className="pt-3 text-xs text-text-secondary">Phone: {employeePhone}</div>
            ) : null}
          </div>

          <div className="mt-12 pt-4 border-t text-xs text-center text-text-secondary space-y-1.5 leading-relaxed">
            <div className="font-semibold text-text-primary">{company.companyName}</div>
            <div>{company.footerAddress}</div>
          </div>
        </div>
      </div>
    </div>
  )
}
