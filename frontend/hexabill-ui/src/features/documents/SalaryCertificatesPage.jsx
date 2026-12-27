import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useConfirmDialog } from '../../hooks/useConfirmDialog'
import { Plus, BadgeDollarSign, Pencil, Printer, Trash2, Download } from 'lucide-react'
import { salaryCertificatesAPI } from '../../services/documentsApi'
import { ModernTable, RowMenu, ListPage, ListToolbar, SearchField, Alert, TableSkeleton, EmptyState, Badge } from '../../components/ui'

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

export default function SalaryCertificatesPage() {
  const [askConfirm, confirmDialog] = useConfirmDialog()
  const navigate = useNavigate()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await salaryCertificatesAPI.list()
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

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    if (!term) return rows
    return rows.filter((r) => {
      const hay = [
        r.certificateNo,
        r.employeeName,
        r.passportNumber,
        r.designation,
        r.recipient,
        r.employeePhone,
        r.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(term)
    })
  }, [rows, q])

  const handleDelete = async (row) => {
    if (!(await askConfirm({ title: `Delete ${row.certificateNo}?`, message: 'The salary certificate will be permanently removed. This cannot be undone.', confirmLabel: 'Delete certificate' }))) return
    setBusyId(row.id)
    setError('')
    try {
      await salaryCertificatesAPI.delete(row.id)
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
      const blob = await salaryCertificatesAPI.getPdf(row.id, format, layout)
      if (mode === 'download') downloadBlob(blob, `${row.certificateNo}_${format}.pdf`)
      else openPdfBlob(blob)
    } catch (e) {
      setError(e?.response?.data?.message || 'PDF failed')
    } finally {
      setBusyId(null)
    }
  }

  const scDate = (r) => { const iso = String(r.certificateDate || '').slice(0, 10); if (!iso) return ''; const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) }
  const scMenu = (r) => [
    { label: 'Edit', icon: Pencil, disabled: busyId === r.id, onClick: () => navigate(`/salary-certificates/${r.id}`) },
    { label: 'Print full document', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'print', 'full') },
    { label: 'Download PDF', icon: Download, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'download', 'full') },
    { label: 'Delete', icon: Trash2, danger: true, disabled: busyId === r.id, onClick: () => handleDelete(r) },
  ]
  const scColumns = [
    { key: 'certificateNo', label: 'Certificate', mobile: 'subtitle', render: (r) => <span className="font-medium text-text-primary max-md:font-normal max-md:text-neutral-500">{r.certificateNo}<span className="md:hidden"> · {scDate(r)}</span></span> },
    { key: 'employeeName', label: 'Employee', mobile: 'title', render: (r) => (
      <div className="min-w-0">
        <div className="text-text-primary">{r.employeeName || '—'}</div>
        {r.designation && <div className="hidden text-[13px] text-neutral-500 md:block">{r.designation}</div>}
      </div>
    ) },
    { key: 'certificateDate', label: 'Date', mobile: 'hidden', render: (r) => <span className="whitespace-nowrap text-neutral-600">{scDate(r) || '—'}</span> },
    { key: 'passportNumber', label: 'Passport', mobile: 'hidden', hideBelow: 'lg', render: (r) => <span className="text-neutral-600">{r.passportNumber || '—'}</span> },
    { key: 'recipient', label: 'Addressed to', mobile: 'hidden', hideBelow: 'lg', render: (r) => <span className="text-neutral-600">{r.recipient || '—'}</span> },
    { key: 'status', label: 'Status', mobile: 'trailingSub', render: (r) => (r.status ? <Badge plain variant={/final/i.test(r.status) ? 'success' : 'neutral'}>{r.status}</Badge> : '—') },
  ]

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col">
      <ListPage
        fill
        title="Salary Certificates"
        count={loading ? 'Loading…' : `${filtered.length} of ${rows.length} certificate${rows.length === 1 ? '' : 's'}`}
        notices={error ? <Alert tone="error">{error}</Alert> : null}
        actions={(
          <Link to="/salary-certificates/new" className="btn btn-primary">
            <Plus className="h-4 w-4" aria-hidden /> New certificate
          </Link>
        )}
        toolbar={rows.length > 0 ? <ListToolbar search={<SearchField label="Search name, passport, designation" placeholder="Search name, passport, designation" value={q} onChange={setQ} />} /> : null}
      >
        {loading ? (
          <TableSkeleton rows={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={BadgeDollarSign}
            title="No salary certificates yet"
            description="Create your first certificate, fill in the employee details, then print the body on letterhead."
            primaryAction={{ label: 'Create first certificate', icon: Plus, onClick: () => navigate('/salary-certificates/new') }}
          />
        ) : (
          <ModernTable
            fill
            stickyHeader
            mobileCards
            caption="Salary certificates"
            data={filtered}
            columns={scColumns}
            onRowClick={(r) => navigate(`/salary-certificates/${r.id}`)}
            actions={(r) => (
              <div className="flex items-center justify-end gap-1">
                <button type="button" disabled={busyId === r.id} onClick={() => handlePdf(r, 'A4', 'print', 'body')} title="Print on letterhead paper (body only)" className="btn btn-secondary min-h-[32px] px-3 text-[13px] max-xl:min-h-[40px]" aria-label={`Print ${r.certificateNo}`}>Print</button>
                <RowMenu label={`More actions for ${r.certificateNo}`} items={scMenu(r)} />
              </div>
            )}
            mobileActions={(r) => <RowMenu label={`Actions for ${r.certificateNo}`} items={[{ label: 'Print on letterhead', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'print', 'body') }, ...scMenu(r)]} />}
            emptyTitle="No matches"
            emptyDescription="Try a different search term."
          />
        )}
      </ListPage>
      {confirmDialog}
    </div>
  )
}
