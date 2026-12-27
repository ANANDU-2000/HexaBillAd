import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useConfirmDialog } from '../../hooks/useConfirmDialog'
import { Plus, ScrollText, Pencil, Printer, Trash2, Download } from 'lucide-react'
import { agreementsAPI } from '../../services/documentsApi'
import { ModernTable, RowMenu, ListPage, ListToolbar, SearchField, Segmented, Alert, TableSkeleton, EmptyState, Badge } from '../../components/ui'

const dayLabel = (v) => {
  const iso = String(v || '').slice(0, 10)
  if (!iso) return '—'
  const d = new Date(`${iso}T00:00:00`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
const isFinal = (r) => /final|signed|active/i.test(r?.status || '')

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

export default function AgreementsPage() {
  const [askConfirm, confirmDialog] = useConfirmDialog()
  const navigate = useNavigate()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [view, setView] = useState('')
  const [query, setQuery] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await agreementsAPI.list()
      setRows(res?.data || [])
    } catch (e) {
      setError(e?.response?.data?.message || 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleDelete = async (row) => {
    if (!(await askConfirm({ title: `Delete ${row.agreementNo}?`, message: 'The agreement will be permanently removed. This cannot be undone.', confirmLabel: 'Delete agreement' }))) return
    setBusyId(row.id)
    setError('')
    try {
      await agreementsAPI.delete(row.id)
      window.dispatchEvent(new CustomEvent('dataUpdated'))
      setRows((prev) => prev.filter((r) => r.id !== row.id))
    } catch (e) {
      setError(e?.response?.data?.message || 'Delete failed')
    } finally {
      setBusyId(null)
    }
  }

  const handlePdf = async (row, format, mode, layout = 'full') => {
    setBusyId(row.id)
    setError('')
    try {
      const blob = await agreementsAPI.getPdf(row.id, format, layout)
      if (mode === 'download') downloadBlob(blob, `${row.agreementNo}_${format}.pdf`)
      else openPdfBlob(blob)
    } catch (e) {
      setError(e?.response?.data?.message || 'PDF failed')
    } finally {
      setBusyId(null)
    }
  }

  const counts = useMemo(() => ({ all: rows.length, draft: rows.filter((r) => !isFinal(r)).length, final: rows.filter(isFinal).length }), [rows])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows
      .filter((r) => (view === 'final' ? isFinal(r) : view === 'draft' ? !isFinal(r) : true))
      .filter((r) => !q || [r.agreementNo, r.secondPartyName].some((x) => String(x || '').toLowerCase().includes(q)))
      .sort((a, b) => String(b.agreementDate || '').localeCompare(String(a.agreementDate || '')))
  }, [rows, view, query])

  const agMenu = (r) => [
    { label: 'Edit', icon: Pencil, disabled: busyId === r.id, onClick: () => navigate(`/agreements/${r.id}`) },
    { label: 'Print full document', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'print', 'full') },
    { label: 'Download PDF', icon: Download, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'download', 'full') },
    { label: 'Delete', icon: Trash2, danger: true, disabled: busyId === r.id, onClick: () => handleDelete(r) },
  ]
  const agColumns = [
    { key: 'agreementNo', label: 'Agreement', mobile: 'title', render: (r) => <span className="font-medium text-text-primary">{r.agreementNo}</span> },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (r) => [r.secondPartyName || '—', dayLabel(r.agreementDate)].filter(Boolean).join(' · ') },
    { key: 'agreementDate', label: 'Date', mobile: 'hidden', render: (r) => <span className="whitespace-nowrap text-neutral-600">{dayLabel(r.agreementDate)}</span> },
    { key: 'secondPartyName', label: 'Second party', mobile: 'hidden', render: (r) => <span>{r.secondPartyName || '—'}</span> },
    { key: 'status', label: 'Status', mobile: 'trailingSub', render: (r) => (r.status ? <Badge plain variant={/final|signed|active/i.test(r.status) ? 'success' : 'neutral'}>{r.status}</Badge> : '—') },
  ]

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col">
      <ListPage
        fill
        title="Agreements"
        count={loading ? 'Loading…' : `${rows.length} agreement${rows.length === 1 ? '' : 's'}`}
        notices={error ? <Alert tone="error">{error}</Alert> : null}
        toolbar={rows.length > 0 ? (
          <ListToolbar
            tabs={<Segmented label="Agreement status" value={view} onChange={setView} options={[{ value: '', label: 'All', count: counts.all }, { value: 'draft', label: 'Draft', count: counts.draft }, { value: 'final', label: 'Final', count: counts.final }]} />}
            search={<SearchField label="Search agreements" placeholder="Search number or party" value={query} onChange={setQuery} />}
          />
        ) : null}
        actions={(
          <Link to="/agreements/new" className="btn btn-primary">
            <Plus className="h-4 w-4" aria-hidden /> New agreement
          </Link>
        )}
      >
        {loading ? (
          <TableSkeleton rows={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No agreements yet"
            description="Create your first agreement, fill in the second party, then print the PDF."
            primaryAction={{ label: 'Create first agreement', icon: Plus, onClick: () => navigate('/agreements/new') }}
          />
        ) : (
          <ModernTable
            fill
            stickyHeader
            mobileCards
            caption="Agreements"
            data={shown}
            emptyTitle="No agreements match"
            emptyDescription="Try another search or status."
            columns={agColumns}
            onRowClick={(r) => navigate(`/agreements/${r.id}`)}
            actions={(r) => (
              <div className="flex items-center justify-end gap-1">
                <button type="button" disabled={busyId === r.id} onClick={() => handlePdf(r, 'A4', 'print', 'body')} title="Print on letterhead paper (body only)" className="btn btn-secondary min-h-[32px] px-3 text-[13px] max-xl:min-h-[40px]" aria-label={`Print ${r.agreementNo}`}>Print</button>
                <RowMenu label={`More actions for ${r.agreementNo}`} items={agMenu(r)} />
              </div>
            )}
            mobileActions={(r) => <RowMenu label={`Actions for ${r.agreementNo}`} items={[{ label: 'Print on letterhead', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'print', 'body') }, ...agMenu(r)]} />}
          />
        )}
      </ListPage>
      {confirmDialog}
    </div>
  )
}
