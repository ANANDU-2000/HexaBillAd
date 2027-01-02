import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle, ChevronDown, Copy, RefreshCw, Send } from 'lucide-react'
import toast from 'react-hot-toast'
import { superAdminAPI } from '../services/index'
import { LoadingCard } from '../components/Loading'
import EmptyState from '../components/ui/EmptyState'
import Segmented from '../components/ui/Segmented'
import { copyText } from '../utils/clipboard'

const KIND_TONE = {
  'Screen crash': 'bg-error-bg text-error-fg',
  'Server crash': 'bg-error-bg text-error-fg',
  'Save failed': 'bg-warning-bg text-warning-fg',
  'Did not load': 'bg-warning-bg text-warning-fg'
}

const when = (value) => (value
  ? new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  : '—')

const companies = (names = []) => {
  if (names.length === 0) return 'Platform'
  return names.length <= 2 ? names.join(', ') : `${names.length} companies`
}

const SuperAdminErrorLogsPage = () => {
  const [view, setView] = useState('open')
  const [days, setDays] = useState(7)
  const [items, setItems] = useState(null)
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState('')
  const [openKey, setOpenKey] = useState(null)
  const [report, setReport] = useState('')
  const [hookOpen, setHookOpen] = useState(false)
  const [hook, setHook] = useState({ url: '', lastSentAt: null })

  const load = useCallback(async () => {
    setError(null)
    setBusy('load')
    try {
      const data = await superAdminAPI.getErrorGroups(days, view === 'fixed')
      setItems(data?.items ?? [])
      setTruncated(Boolean(data?.truncated))
    } catch (err) {
      setError(err?.response?.data?.message || 'Could not load the error list.')
      setItems([])
    } finally {
      setBusy('')
    }
  }, [days, view])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    superAdminAPI.getErrorWebhook()
      .then((data) => setHook({ url: data?.url || '', lastSentAt: data?.lastSentAt || null }))
      .catch(() => {})
  }, [])

  const markFixed = async (group) => {
    setBusy(group.key)
    try {
      await superAdminAPI.resolveErrorGroup(group.key, days)
      setItems((list) => list.filter((g) => g.key !== group.key))
      toast.success('Marked as fixed')
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not mark it as fixed')
    } finally {
      setBusy('')
    }
  }

  const copyReport = async () => {
    setBusy('copy')
    try {
      const data = await superAdminAPI.getErrorReport(days)
      const text = data?.text || ''
      setReport(text)
      try {
        await copyText(text)
        toast.success('Report copied. Paste it into your coding tool.')
      } catch {
        toast('Select the text below and copy it.')
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not make the report')
    } finally {
      setBusy('')
    }
  }

  const saveHook = async (event) => {
    event.preventDefault()
    setBusy('hook')
    try {
      await superAdminAPI.saveErrorWebhook(hook.url.trim())
      toast.success(hook.url.trim() ? 'Saved. It will be sent every week.' : 'Weekly sending is off.')
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Could not save the address')
    } finally {
      setBusy('')
    }
  }

  const sendNow = async () => {
    setBusy('send')
    try {
      await superAdminAPI.sendErrorWebhook()
      toast.success('Report sent')
    } catch (err) {
      toast.error(err?.response?.data?.message || 'The report was not sent')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="w-full">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[28px]">Error Logs</h1>
          <p className="mt-1 text-neutral-500">Crashes and failed saves from every company. The same problem shows once.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={copyReport} disabled={busy === 'copy'} className="btn btn-primary min-h-[44px] disabled:opacity-60">
            <Copy className="h-4 w-4" aria-hidden />{busy === 'copy' ? 'Making report…' : `Copy ${days}-day report`}
          </button>
          <button type="button" onClick={() => setHookOpen((v) => !v)} aria-expanded={hookOpen} className="btn btn-secondary min-h-[44px]">
            <Send className="h-4 w-4" aria-hidden />Send automatically
          </button>
        </div>
      </div>

      {hookOpen && (
        <form onSubmit={saveHook} className="mb-4 rounded-2xl bg-white p-4 shadow-card">
          <label htmlFor="error-hook" className="block text-[14px] font-medium text-text-primary">Web address that receives the report every week</label>
          <p className="mt-0.5 text-[13px] text-neutral-500">From Slack, Make, Zapier or your own tool. Must start with https://. Leave empty to turn it off.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input id="error-hook" type="url" inputMode="url" value={hook.url} onChange={(e) => setHook((h) => ({ ...h, url: e.target.value }))} placeholder="https://" className="input min-h-[44px] min-w-0 flex-1 basis-64" />
            <button type="submit" disabled={busy === 'hook'} className="btn btn-primary min-h-[44px] disabled:opacity-60">Save</button>
            <button type="button" onClick={sendNow} disabled={busy === 'send' || !hook.url} className="btn btn-secondary min-h-[44px] disabled:opacity-60">{busy === 'send' ? 'Sending…' : 'Send now'}</button>
          </div>
        </form>
      )}

      {report && (
        <div className="mb-4 rounded-2xl bg-white p-4 shadow-card">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-[14px] font-medium text-text-primary">Report text</p>
            <button type="button" onClick={() => setReport('')} className="btn btn-secondary min-h-[36px] px-3 text-[13px]">Close</button>
          </div>
          <textarea readOnly aria-label="Report text" value={report} onFocus={(e) => e.target.select()} className="input h-56 w-full font-mono text-[12px] leading-relaxed" />
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented label="Show" value={view} onChange={setView} options={[{ value: 'open', label: 'Open' }, { value: 'fixed', label: 'Fixed' }]} />
        <Segmented label="Period" value={days} onChange={(v) => setDays(Number(v))} options={[{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }]} />
        <button type="button" onClick={load} disabled={busy === 'load'} className="btn btn-secondary ms-auto min-h-[40px] disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${busy === 'load' ? 'animate-spin' : ''}`} aria-hidden />Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-3 flex items-center gap-2 rounded-2xl bg-error-bg p-4 text-[14px] text-error-fg">
          <AlertCircle className="h-5 w-5 shrink-0" aria-hidden />{error}
        </div>
      )}

      {items === null ? <LoadingCard /> : (
        <div className="overflow-hidden rounded-2xl bg-white shadow-card">
          <p className="border-b border-neutral-200 px-4 py-2.5 text-[13px] font-medium text-neutral-600">
            {items.length} {view === 'fixed' ? 'fixed' : 'open'} problem{items.length === 1 ? '' : 's'} in {days} days
            {truncated ? ' (newest 5,000 entries only)' : ''}
          </p>
          {items.length === 0 && !error && <EmptyState compact title={view === 'fixed' ? 'Nothing marked as fixed' : 'No open problems'} />}
          <ul className="divide-y divide-neutral-200" aria-label="Problems">
            {items.map((group) => {
              const expanded = openKey === group.key
              return (
                <li key={group.key} className="px-4 py-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <button type="button" onClick={() => setOpenKey(expanded ? null : group.key)} aria-expanded={expanded} className="min-w-0 flex-1 basis-72 whitespace-normal text-left">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${KIND_TONE[group.kind] || 'bg-neutral-100 text-neutral-700'}`}>{group.kind}</span>
                        <span className="text-[13px] font-semibold tabular-nums text-text-primary">{group.count} time{group.count === 1 ? '' : 's'}</span>
                        <ChevronDown className={`h-4 w-4 text-neutral-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
                      </span>
                      <span className={`mt-1 break-words text-[15px] font-medium text-text-primary ${expanded ? 'block' : 'line-clamp-2'}`}>{group.message}</span>
                      <span className="mt-0.5 block break-words text-[13px] text-neutral-500">
                        {group.page ? `${group.page} · ` : ''}{companies(group.companies)} · last {when(group.lastSeen)}
                      </span>
                    </button>
                    {!group.resolved && (
                      <button type="button" onClick={() => markFixed(group)} disabled={busy === group.key} className="btn btn-secondary min-h-[40px] disabled:opacity-50">
                        <CheckCircle className="h-4 w-4 text-success-fg" aria-hidden />{busy === group.key ? 'Saving…' : 'Fixed'}
                      </button>
                    )}
                  </div>
                  {expanded && (
                    <div className="mt-2 space-y-2 text-[13px] text-neutral-600">
                      <p>First seen {when(group.firstSeen)}{group.companies.length > 2 ? ` · ${group.companies.join(', ')}` : ''} · ref {group.traceId}</p>
                      {group.stack && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-neutral-100 p-3 font-mono text-[12px] text-text-primary">{group.stack}</pre>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

export default SuperAdminErrorLogsPage
