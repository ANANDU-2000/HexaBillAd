import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Search,
  Eye,
  History,
  AlertCircle
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useDebounce } from '../../hooks/useDebounce'
import { isAdminOrOwner } from '../../utils/roles'
import { settingsAPI } from '../../services'
import Modal from '../../components/Modal'
import { ModernTable, ListPage, ListToolbar, SearchField, FilterSelect, Alert, TableSkeleton } from '../../components/ui'
import { mobilePageTitleClass } from '../../components/mobilePageUi'
import {
  formatAuditDetails,
  getAuditActionBadge,
  formatAuditDateTime,
  humanizeAction,
  isDeletedAction,
  diffAuditValues,
  resolveAuditDateRange,
  AUDIT_ACTION_FILTER_OPTIONS,
  AUDIT_DATE_RANGES
} from '../../utils/auditLogFormat'
import toast from 'react-hot-toast'

const PAGE_SIZE = 20

const controlClass =
  'h-10 md:h-9 w-full rounded-md border border-neutral-200 bg-white px-3 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-500/20'

function ActionBadge({ action }) {
  const { label, className } = getAuditActionBadge(action)
  return (
    <span className={`inline-flex max-w-full items-center whitespace-nowrap rounded-full px-2 py-px text-[12.5px] font-semibold ${className} !border-transparent`}>
      {label}
    </span>
  )
}

function ActivityDetail({ log, detail, loading, error, onRetry }) {
  const [technicalOpen, setTechnicalOpen] = useState(false)
  const source = detail || log
  const view = formatAuditDetails(source?.action, source?.details)
  const changes = diffAuditValues(detail?.oldValues, detail?.newValues)
  const deleted = isDeletedAction(source?.action)

  return (
    <div className="space-y-4 text-sm">
      {error && (
        <div className="rounded-sm border border-neutral-200 bg-white px-3 py-2">
          <p className="text-sm text-error-fg">Unable to load this activity.</p>
          <button type="button" onClick={onRetry} className="mt-2 text-sm font-medium text-primary-700 hover:underline">
            Try again
          </button>
        </div>
      )}
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
        <div>
          <dt className="text-xs text-neutral-500">Action</dt>
          <dd className="mt-1"><ActionBadge action={source?.action} /></dd>
        </div>
        <div>
          <dt className="text-xs text-neutral-500">Date</dt>
          <dd className="mt-1 text-neutral-900 tabular-nums">{formatAuditDateTime(source?.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-neutral-500">User</dt>
          <dd className="mt-1 text-neutral-900">{source?.userName || '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-neutral-500">Record</dt>
          <dd className="mt-1 text-neutral-900">{view.record}</dd>
        </div>
        {detail?.entityType && (
          <div>
            <dt className="text-xs text-neutral-500">Record type</dt>
            <dd className="mt-1 text-neutral-900">{humanizeAction(detail.entityType)}</dd>
          </div>
        )}
      </dl>
      <div>
        <p className="text-xs text-neutral-500">Summary</p>
        <p className="mt-1 text-neutral-800 leading-snug">{view.summary}</p>
      </div>
      {deleted && (
        <p className="flex items-start gap-2 rounded-sm border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-800">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          Recovery unavailable.
        </p>
      )}
      {loading && <p className="text-xs text-neutral-500">Loading details…</p>}
      {changes.length > 0 && (
        <div>
          <p className="text-xs font-medium text-neutral-700 mb-2">Changes</p>
          <div className="overflow-x-auto rounded-md border border-neutral-200">
            <table className="min-w-full text-sm">
              <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Field</th>
                  <th className="px-3 py-2 font-medium">Before</th>
                  <th className="px-3 py-2 font-medium">After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {changes.map((row) => (
                  <tr key={row.label}>
                    <td className="px-3 py-2 text-neutral-700">{row.label}</td>
                    <td className="px-3 py-2 text-neutral-600">{row.before}</td>
                    <td className="px-3 py-2 text-neutral-900">{row.after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {view.technical && (
        <div>
          <button
            type="button"
            onClick={() => setTechnicalOpen((v) => !v)}
            className="text-sm font-medium text-primary-700 hover:underline min-h-11 md:min-h-0"
          >
            {technicalOpen ? 'Hide technical details' : 'Technical details'}
          </button>
          {technicalOpen && (
            <pre className="mt-2 max-h-48 overflow-auto rounded-md border border-neutral-200 bg-neutral-50 p-3 text-micro leading-relaxed text-neutral-600 font-mono whitespace-pre-wrap break-all">
              {view.technical}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

const AuditLogPage = () => {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [logs, setLogs] = useState([])
  const [page, setPage] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [error, setError] = useState(null)
  const [search, setSearch] = useState('')
  const [action, setAction] = useState('')
  const [userId, setUserId] = useState('')
  const [datePreset, setDatePreset] = useState('')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [actors, setActors] = useState([])
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState(false)
  const debouncedSearch = useDebounce(search, 300)
  const requestRef = useRef(0)

  const dateRange = useMemo(
    () => resolveAuditDateRange(datePreset, customFrom, customTo),
    [datePreset, customFrom, customTo]
  )
  const dateInvalid = Boolean(dateRange.fromDate && dateRange.toDate && dateRange.fromDate > dateRange.toDate)
  const hasFilters = Boolean(debouncedSearch || action || userId || datePreset)

  const fetchLogs = useCallback(async (pageNum) => {
    const requestId = ++requestRef.current
    try {
      setLoading(true)
      setError(null)
      const res = await settingsAPI.getAuditLogs(pageNum, PAGE_SIZE, {
        action: action || undefined,
        fromDate: dateRange.fromDate || undefined,
        toDate: dateRange.toDate || undefined,
        q: debouncedSearch.trim() || undefined,
        userId: userId || undefined
      })
      if (requestId !== requestRef.current) return
      const data = res?.data ?? res
      const items = data?.items ?? []
      setLogs(items)
      setTotalCount(data?.totalCount ?? 0)
      setTotalPages(data?.totalPages ?? Math.ceil((data?.totalCount ?? 0) / PAGE_SIZE))
    } catch (err) {
      if (requestId !== requestRef.current) return
      const msg = err?.response?.data?.message || 'Unable to load activity log.'
      setError(msg)
      toast.error(msg)
    } finally {
      if (requestId === requestRef.current) setLoading(false)
    }
  }, [action, dateRange.fromDate, dateRange.toDate, debouncedSearch, userId])

  useEffect(() => {
    if (dateInvalid) return undefined
    fetchLogs(page)
  }, [page, fetchLogs, dateInvalid])

  useEffect(() => {
    let cancelled = false
    settingsAPI.getAuditActors()
      .then((res) => {
        if (cancelled) return
        const data = res?.data ?? res
        setActors(Array.isArray(data) ? data : [])
      })
      .catch(() => {
        if (!cancelled) setActors([])
      })
    return () => { cancelled = true }
  }, [])

  const filterKey = `${debouncedSearch}|${action}|${userId}|${dateRange.fromDate}|${dateRange.toDate}`
  const filterKeyRef = useRef(filterKey)
  useEffect(() => {
    if (filterKeyRef.current === filterKey) return
    filterKeyRef.current = filterKey
    if (page !== 1) setPage(1)
  }, [filterKey, page])

  const loadDetail = useCallback(async (id) => {
    setDetailLoading(true)
    setDetailError(false)
    try {
      const res = await settingsAPI.getAuditLog(id)
      const data = res?.data ?? res
      setDetail(data)
    } catch {
      setDetail(null)
      setDetailError(true)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const openDetail = (log) => {
    setSelected(log)
    setDetail(null)
    setDetailError(false)
    loadDetail(log.id)
  }

  const closeDetail = () => {
    setSelected(null)
    setDetail(null)
    setDetailError(false)
  }

  const handleClear = () => {
    setSearch('')
    setAction('')
    setUserId('')
    setDatePreset('')
    setCustomFrom('')
    setCustomTo('')
    setPage(1)
  }

  if (!user) return null
  if (!isAdminOrOwner(user)) {
    return (
      <div className="p-6 max-w-2xl">
        <p className="text-sm text-neutral-600">Only administrators and owners can view the activity log.</p>
      </div>
    )
  }

  const start = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const end = Math.min(page * PAGE_SIZE, totalCount)

  const auditColumns = [
    { key: 'createdAt', label: 'Date', mobile: 'hidden', width: '10rem', render: (log) => <span className="whitespace-nowrap tabular-nums text-neutral-600">{formatAuditDateTime(log.createdAt)}</span> },
    { key: 'userName', label: 'User', mobile: 'hidden', render: (log) => <span className="block max-w-[9rem] truncate font-medium text-text-primary 2xl:max-w-[14rem]" title={log.userName || undefined}>{log.userName || '—'}</span> },
    { key: 'action', label: 'Action', mobile: 'hidden', render: (log) => <ActionBadge action={log.action} /> },
    {
      key: 'record',
      label: 'Record',
      mobile: 'hidden',
      hideBelow: 'lg',
      render: (log) => {
        const view = formatAuditDetails(log.action, log.details)
        return (
          <div className="min-w-0">
            <div className="truncate text-text-primary md:max-w-[9rem] 2xl:max-w-[16rem]" title={typeof view.record === 'string' ? view.record : undefined}>{view.record}</div>
          </div>
        )
      }
    },
    { key: 'phoneTitle', label: 'Record', mobile: 'title', desktop: false, render: (log) => { const v = formatAuditDetails(log.action, log.details); return v.record && v.record !== '—' ? v.record : (v.summary || '—') } },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (log) => [getAuditActionBadge(log.action).label, log.userName, formatAuditDateTime(log.createdAt)].filter(Boolean).join(' · ') },
    { key: 'summary', label: 'Summary', hideBelow: 'xl', mobile: 'hidden', render: (log) => <div className="line-clamp-2 min-w-[11rem] max-w-[16rem] text-neutral-600 2xl:max-w-md" title={formatAuditDetails(log.action, log.details).summary || undefined}>{formatAuditDetails(log.action, log.details).summary}</div> },
  ]

  return (
    <div className="w-full max-w-full">
      <ListPage
        title="Activity log"
        count={loading && logs.length === 0 ? 'Loading…' : `${totalCount} entr${totalCount === 1 ? 'y' : 'ies'}`}
        actions={(
          <button type="button" aria-label="Refresh activity log" title="Refresh" onClick={() => fetchLogs(page)} disabled={loading} className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)] disabled:opacity-50 max-md:!px-0">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        )}
        toolbar={(
          <ListToolbar
            search={<div data-sticky-toolbar><SearchField label="Search activity" placeholder="Search activity" value={search} onChange={setSearch} /></div>}
            filters={(
              <>
                <FilterSelect label="Action" value={action} onChange={setAction} options={AUDIT_ACTION_FILTER_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} />
                <FilterSelect label="User" value={String(userId || '')} onChange={setUserId} options={[{ value: '', label: 'All users' }, ...actors.map((a) => ({ value: String(a.userId), label: a.userName || `User ${a.userId}` }))]} />
                <FilterSelect label="Date range" value={datePreset} onChange={setDatePreset} options={AUDIT_DATE_RANGES.map((o) => ({ value: o.value, label: o.label }))} />
                {(hasFilters || search || customFrom || customTo) && <button type="button" onClick={handleClear} className="shrink-0 px-2 text-[14px] font-medium text-primary-600 hover:underline">Clear</button>}
              </>
            )}
            below={datePreset === 'custom' || dateInvalid ? (
              <div className="flex flex-wrap items-center gap-2">
                <input type="date" aria-label="From" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px]" />
                <span className="text-[14px] text-neutral-500">to</span>
                <input type="date" aria-label="To" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px]" />
                {dateInvalid && <p className="basis-full text-[13px] text-error-fg">From date must be on or before to date.</p>}
              </div>
            ) : null}
          />
        )}
      >
        {error && (
          <Alert tone="error" action={<button type="button" onClick={() => fetchLogs(page)} className="btn btn-secondary min-h-[36px] px-3">Retry</button>}>
            Unable to load activity log.
          </Alert>
        )}
        {loading && logs.length === 0 && !error ? (
          <TableSkeleton rows={6} />
        ) : !error && (
          <ModernTable
            mobileCards
            busy={loading && logs.length > 0}
            caption="Activity log"
            data={logs}
            columns={auditColumns}
            onRowClick={openDetail}
            mobileActions={() => null}
            actions={(log) => (
              <button type="button" onClick={(e) => { e.stopPropagation(); openDetail(log) }} className="btn btn-ghost min-h-[32px] px-2 text-[13px] text-primary-600">
                View
              </button>
            )}
            totalCount={totalCount}
            currentPage={page}
            totalPages={totalPages}
            onPageChange={setPage}
            pageSize={PAGE_SIZE}
            emptyTitle={hasFilters ? 'No activity matches these filters' : 'No activity found'}
            emptyAction={hasFilters ? { label: 'Clear filters', onClick: handleClear } : undefined}
          />
        )}
      </ListPage>

      <Modal
        isOpen={Boolean(selected)}
        onClose={closeDetail}
        title="Activity"
        size="lg"
        allowFullscreen
      >
        {selected && (
          <ActivityDetail
            key={selected.id}
            log={selected}
            detail={detail}
            loading={detailLoading}
            error={detailError}
            onRetry={() => loadDetail(selected.id)}
          />
        )}
      </Modal>
    </div>
  )
}

export default AuditLogPage
