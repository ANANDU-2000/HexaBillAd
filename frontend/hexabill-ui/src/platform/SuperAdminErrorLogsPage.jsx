import { useState, useEffect } from 'react'
import { RefreshCw, AlertCircle, FileText, CheckCircle } from 'lucide-react'
import { superAdminAPI } from '../services/index'
import { LoadingCard } from '../components/Loading'
import toast from 'react-hot-toast'

const SuperAdminErrorLogsPage = () => {
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [logs, setLogs] = useState([])
  const [totalCount, setTotalCount] = useState(0)
  const [error, setError] = useState(null)
  const [limit] = useState(100)
  const [includeResolved, setIncludeResolved] = useState(false)
  const [resolvingId, setResolvingId] = useState(null)

  const fetchLogs = async (isRefresh = false) => {
    try {
      setError(null)
      if (isRefresh) setRefreshing(true)
      else setLoading(true)
      const data = await superAdminAPI.getErrorLogs(limit, includeResolved)
      const items = data?.items ?? []
      setLogs(items)
      setTotalCount(data?.count ?? items.length)
    } catch (err) {
      console.error('Error logs fetch error:', err)
      setError(err?.response?.data?.message || 'Failed to load error logs')
      setLogs([])
      toast.error('Failed to load error logs')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  const handleRefresh = () => fetchLogs(true)

  const handleResolve = async (logId) => {
    try {
      setResolvingId(logId)
      await superAdminAPI.resolveErrorLog(logId)
      toast.success('Marked as resolved')
      if (!includeResolved) setLogs((prev) => prev.filter((l) => l.id !== logId))
      else fetchLogs(true)
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Failed to mark as resolved')
    } finally {
      setResolvingId(null)
    }
  }

  useEffect(() => {
    fetchLogs()
  }, [includeResolved])

  if (loading) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 bg-neutral-50 min-h-screen">
        <LoadingCard />
      </div>
    )
  }

  return (
    <div className="w-full">
      <div className="mb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[30px] xl:text-[34px]">Error Logs</h1>
          <p className="text-neutral-500 mt-1">Recent server errors and client-reported errors (e.g. connection refused, service unavailable) for easier identification and resolution</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 cursor-pointer text-sm text-neutral-700">
            <input
              type="checkbox"
              checked={includeResolved}
              onChange={(e) => setIncludeResolved(e.target.checked)}
              className="rounded border-neutral-300"
            />
            Include resolved
          </label>
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="btn btn-secondary disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-white border border-neutral-200 rounded-sm flex items-start gap-3">
          <AlertCircle className="h-6 w-6 text-error flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-red-800">Error</p>
            <p className="text-error-fg text-sm">{error}</p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-card overflow-hidden">
        <ul className="divide-y divide-black/[0.06] md:hidden" aria-label="Error logs">
          {logs.length === 0 && !error && <li className="px-4 py-10 text-center text-[14px] text-neutral-500">No error logs in the last batch</li>}
          {logs.map((log) => (
            <li key={log.id} className="px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded bg-red-100 px-2 py-0.5 text-[12px] font-medium text-red-800">{log.errorCode || '—'}</span>
                <span className="text-[12px] text-neutral-500">{log.createdAt ? new Date(log.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[14px] text-text-primary">{log.message || '—'}</p>
              <p className="mt-0.5 truncate font-mono text-[12px] text-neutral-500">{log.method || ''} {log.path || ''}{log.tenantName ? ` · ${log.tenantName}` : ''}</p>
              {log.resolvedAt ? <p className="mt-1 text-[12px] text-neutral-500">Resolved</p> : (
                <button type="button" onClick={() => handleResolve(log.id)} disabled={resolvingId === log.id} className="btn btn-secondary mt-2 min-h-[36px] px-3 text-[13px] disabled:opacity-50">
                  <CheckCircle className="h-4 w-4" aria-hidden />{resolvingId === log.id ? 'Resolving…' : 'Resolve'}
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="overflow-x-auto max-md:hidden">
          <table className="min-w-full divide-y divide-neutral-200">
            <thead className="bg-neutral-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">Time</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">TraceId</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">Code</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">Message</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">Path</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">Method</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">Tenant</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">User ID</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 ">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {logs.length === 0 && !error && (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-neutral-500">
                    <FileText className="h-12 w-12 mx-auto text-slate-500 mb-2" />
                    <p>No error logs in the last batch</p>
                  </td>
                </tr>
              )}
              {logs.map((log) => (
                <tr key={log.id} className="hover:bg-neutral-50">
                  <td className="px-4 py-3 text-sm text-neutral-600 whitespace-nowrap">
                    {log.createdAt ? new Date(log.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                  </td>
                  <td className="px-4 py-3 text-sm font-mono text-neutral-700 truncate max-w-[120px]" title={log.traceId}>{log.traceId || '—'}</td>
                  <td className="px-4 py-3 text-sm">
                    <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 font-medium">{log.errorCode || '—'}</span>
                  </td>
                  <td className="px-4 py-3 text-sm text-neutral-700 max-w-[200px] truncate" title={log.message}>{log.message || '—'}</td>
                  <td className="px-4 py-3 text-sm text-neutral-600 font-mono max-w-[150px] truncate" title={log.path}>{log.path || '—'}</td>
                  <td className="px-4 py-3 text-sm text-neutral-600">{log.method || '—'}</td>
                  <td className="px-4 py-3 text-sm text-neutral-600" title={log.tenantId != null ? `ID: ${log.tenantId}` : ''}>
                    {log.tenantName ? `${log.tenantName} (${log.tenantId})` : (log.tenantId != null ? log.tenantId : '—')}
                  </td>
                  <td className="px-4 py-3 text-sm text-neutral-600">{log.userId != null ? log.userId : '—'}</td>
                  <td className="px-4 py-3 text-sm">
                    {log.resolvedAt ? (
                      <span className="text-neutral-500 text-xs">Resolved</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleResolve(log.id)}
                        disabled={resolvingId === log.id}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-success-fg bg-success-bg rounded hover:bg-green-100 disabled:opacity-50"
                        title="Mark as resolved (hide from default list)"
                      >
                        <CheckCircle className="h-4 w-4" />
                        {resolvingId === log.id ? '…' : 'Resolve'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2 bg-neutral-50 border-t border-neutral-200 text-sm text-neutral-500">
          Showing up to {limit} most recent entries. Total in this load: {totalCount}
        </div>
      </div>
    </div>
  )
}

export default SuperAdminErrorLogsPage

