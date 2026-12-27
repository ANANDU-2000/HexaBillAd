import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useConfirmDialog } from '../../hooks/useConfirmDialog'
import { Plus, FileText, Pencil, Printer, Trash2, Download, Copy } from 'lucide-react'
import { ModernTable, Money, Badge, RowMenu, ListPage, ListToolbar, SearchField, Segmented, FilterSelect, Alert, TableSkeleton, EmptyState } from '../../components/ui'
import toast from 'react-hot-toast'
import { quotationsAPI } from '../../services/documentsApi'
import { useBranding } from '../../tenant/TenantBrandingContext'
import { reserveTab, showPdf, closeTab, downloadBlob } from '../../utils/pdfOpen'
import { localDateString } from '../../utils/dateFormat'

const STATUSES = ['Draft', 'Final', 'Sent', 'Accepted', 'Rejected', 'Expired']
const PAGE_SIZE = 25
const SORTS = {
  newest: ['Newest first', (a, b) => String(b.quoteDate).localeCompare(String(a.quoteDate)) || b.id - a.id],
  oldest: ['Oldest first', (a, b) => String(a.quoteDate).localeCompare(String(b.quoteDate)) || a.id - b.id],
  high: ['Highest total', (a, b) => Number(b.grandTotal) - Number(a.grandTotal)],
  low: ['Lowest total', (a, b) => Number(a.grandTotal) - Number(b.grandTotal)],
  customer: ['Customer A-Z', (a, b) => String(a.customerName || '').localeCompare(String(b.customerName || ''))],
}
const BADGE = {
  Draft: 'bg-slate-100 text-slate-700',
  Final: 'bg-blue-50 text-blue-700',
  Sent: 'bg-slate-50 text-slate-700',
  Accepted: 'bg-green-50 text-green-700',
  Rejected: 'bg-red-50 text-red-700',
  Expired: 'bg-warning-bg text-warning-fg',
}

const day = (v) => (v ? String(v).slice(0, 10) : '')
const showDay = (v) => { const iso = String(v || '').slice(0, 10); if (!iso) return ''; const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) }

function StatusBadge({ status }) {
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${BADGE[status] || BADGE.Draft}`}>{status}</span>
}

export default function QuotationsPage() {
  const [askConfirm, confirmDialog] = useConfirmDialog()
  const { currency = 'AED' } = useBranding()
  const navigate = useNavigate()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [sort, setSort] = useState('newest')
  const [page, setPage] = useState(1)
  const today = localDateString()

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await quotationsAPI.list()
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

  const isLapsed = (r) => r.validUntil && day(r.validUntil) < today && ['Draft', 'Final', 'Sent'].includes(r.status)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows
      .filter((r) => (!statusFilter || r.status === statusFilter))
      .filter((r) => !q || [r.quoteNo, r.customerName, r.subject, r.customerTrn].some((f) => String(f || '').toLowerCase().includes(q)))
      .sort(SORTS[sort][1])
  }, [rows, query, statusFilter, sort])

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pages)
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const totalValue = filtered.reduce((sum, r) => sum + Number(r.grandTotal || 0), 0)
  const filtersActive = Boolean(query || statusFilter)

  useEffect(() => setPage(1), [query, statusFilter, sort])

  const handleDelete = async (row) => {
    if (!(await askConfirm({ title: `Delete ${row.quoteNo}?`, message: 'The quotation will be permanently removed. This cannot be undone.', confirmLabel: 'Delete quotation' }))) return
    setBusyId(row.id)
    setError('')
    try {
      await quotationsAPI.delete(row.id)
      window.dispatchEvent(new CustomEvent('dataUpdated'))
      setRows((prev) => prev.filter((r) => r.id !== row.id))
      toast.success(`${row.quoteNo} deleted`)
    } catch (e) {
      setError(
        e?.response?.status === 403
          ? 'Only an Owner or Admin can delete quotations.'
          : e?.response?.data?.message || 'Delete failed'
      )
    } finally {
      setBusyId(null)
    }
  }

  const handlePdf = async (row, format, mode, layout = 'full') => {
    // Open the tab synchronously inside the click so popup blockers / iOS Safari allow it.
    const tab = mode === 'download' ? null : reserveTab()
    setBusyId(row.id)
    setError('')
    try {
      const blob = await quotationsAPI.getPdf(row.id, format, layout)
      if (mode === 'download') downloadBlob(blob, `${row.quoteNo}_${format}.pdf`)
      else showPdf(blob, `${row.quoteNo}_${format}.pdf`, tab)
    } catch (e) {
      closeTab(tab)
      setError(e?.response?.data?.message || 'PDF failed')
    } finally {
      setBusyId(null)
    }
  }

  /** Quick status change from the list: resend the quotation as stored with only the status changed. */
  const changeStatus = async (row, status) => {
    if (status === row.status) return
    setBusyId(row.id)
    setError('')
    try {
      const res = await quotationsAPI.update(row.id, {
        quoteDate: row.quoteDate,
        customerName: row.customerName,
        customerAddress: row.customerAddress,
        customerPhone: row.customerPhone,
        customerEmail: row.customerEmail,
        customerId: row.customerId,
        customerTrn: row.customerTrn,
        validUntil: row.validUntil,
        subject: row.subject,
        termsAndConditions: row.termsAndConditions,
        notes: row.notes,
        salutation: row.salutation,
        introLine: row.introLine,
        closingLine: row.closingLine,
        discount: row.discount,
        status,
        items: (row.items || []).map((i) => ({
          productId: i.productId,
          description: i.description,
          descriptionSubtitle: i.descriptionSubtitle,
          unitLabel: i.unitLabel,
          qty: i.qty,
          unitPrice: i.unitPrice,
          vatRate: i.vatRate,
        })),
      })
      const updated = res?.data ?? res
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...updated } : r)))
      toast.success(`${row.quoteNo} marked ${status}`)
    } catch (e) {
      setError(e?.response?.data?.message || 'Status change failed')
    } finally {
      setBusyId(null)
    }
  }

  const clearFilters = () => {
    setQuery('')
    setStatusFilter('')
  }

  const field = 'min-h-11 md:min-h-9 border rounded-md px-2 text-sm bg-white'

  const QUOTE_VARIANT = { Draft: 'neutral', Final: 'info', Sent: 'info', Accepted: 'success', Rejected: 'error', Expired: 'warning' }
  const quoteMenu = (r) => [
    { label: 'Edit', icon: Pencil, disabled: busyId === r.id, onClick: () => navigate(`/quotations/${r.id}`) },
    { label: 'Print on letterhead (body only)', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'print', 'body') },
    { label: 'Print full document', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'print', 'full') },
    { label: 'Download PDF', icon: Download, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'download', 'full') },
    { label: 'Duplicate', icon: Copy, onClick: () => navigate(`/quotations/new?copy=${r.id}`) },
    ...STATUSES.filter((st) => st !== r.status).map((st, i) => ({ label: `Mark as ${st}`, separatorBefore: i === 0, disabled: busyId === r.id, onClick: () => changeStatus(r, st) })),
    { label: 'Delete', icon: Trash2, danger: true, separatorBefore: true, disabled: busyId === r.id, onClick: () => handleDelete(r) },
  ]
  const quoteColumns = [
    {
      key: 'quoteNo',
      label: 'Quote',
      mobile: 'title',
      render: (r) => (
        <div className="min-w-0">
          <div className="font-medium text-text-primary">{r.quoteNo}</div>
          <div className="hidden md:block lg:hidden"><div className="text-[13px] text-neutral-500">{showDay(r.quoteDate)}</div></div>
        </div>
      )
    },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (r) => [r.customerName || '—', showDay(r.quoteDate)].join(' · ') },
    { key: 'quoteDate', label: 'Date', hideBelow: 'lg', mobile: 'hidden', render: (r) => <span className="whitespace-nowrap text-neutral-600">{showDay(r.quoteDate)}</span> },
    {
      key: 'customerName',
      label: 'Customer',
      mobile: 'hidden',
      render: (r) => (
        <div className="min-w-[9rem]">
          <div>{r.customerName || '—'}</div>
          {r.subject ? <div className="text-[13px] text-neutral-500">{r.subject}</div> : null}
        </div>
      )
    },
    {
      key: 'validUntil',
      label: 'Valid until',
      hideBelow: 'xl',
      mobile: 'hidden',
      render: (r) => <span className="whitespace-nowrap text-neutral-600">{r.validUntil ? showDay(r.validUntil) : '—'}{isLapsed(r) ? <span className="ms-1 text-[12px] font-medium text-warning-fg">lapsed</span> : null}</span>
    },
    { key: 'items', label: 'Items', align: 'right', hideBelow: 'xl', mobile: 'hidden', render: (r) => <span className="text-neutral-600">{(r.items || []).length}</span> },
    { key: 'grandTotal', label: 'Total', align: 'right', mobile: 'trailing', render: (r) => <span className="font-semibold"><Money value={r.grandTotal} currency={currency || 'AED'} /></span> },
    {
      key: 'status',
      label: 'Status',
      mobile: 'trailingSub',
      render: (r) => (
        <>
          <span className="md:hidden"><Badge variant={isLapsed(r) ? 'warning' : (QUOTE_VARIANT[r.status] || 'neutral')} plain>{isLapsed(r) && r.status !== 'Expired' ? `${r.status} · lapsed` : r.status}</Badge></span>
          <span className="hidden md:inline-flex"><Badge variant={QUOTE_VARIANT[r.status] || 'neutral'} dot size="sm">{r.status}</Badge></span>
        </>
      )
    },
  ]

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col">
      <ListPage
        fill
        title="Quotations"
        count={loading ? 'Loading…' : `${filtered.length} of ${rows.length} quotation${rows.length === 1 ? '' : 's'}`}
        notices={error ? <Alert tone="error">{error}</Alert> : null}
        actions={(
          <Link to="/quotations/new" className="btn btn-primary">
            <Plus className="h-4 w-4" aria-hidden /> New quotation
          </Link>
        )}
        toolbar={rows.length > 0 ? (
          <ListToolbar
            tabs={<Segmented label="Filter by status" value={statusFilter} onChange={setStatusFilter} options={[{ value: '', label: 'All' }, ...STATUSES.map((st) => ({ value: st, label: st }))]} />}
            search={<SearchField label="Search quotations" placeholder="Search number, customer, subject, TRN" value={query} onChange={setQuery} />}
            filters={(
              <>
                <FilterSelect label="Sort quotations" idleValue="newest" value={sort} onChange={setSort} options={Object.entries(SORTS).map(([k, [label]]) => ({ value: k, label }))} />
                {filtersActive && <button type="button" onClick={clearFilters} className="shrink-0 px-2 text-[14px] font-medium text-primary-600 hover:underline">Clear</button>}
                {rows.length > 0 && <span className="shrink-0 whitespace-nowrap text-[13px] text-neutral-500">Total value <Money value={totalValue} currency={currency || 'AED'} /></span>}
              </>
            )}
          />
        ) : null}
      >
        {loading ? (
          <TableSkeleton rows={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No quotations yet"
            description="Create your first quote for a customer, then print or download PDF."
            primaryAction={{ label: 'Create first quotation', icon: Plus, onClick: () => navigate('/quotations/new') }}
          />
        ) : (
          <ModernTable
            fill
            stickyHeader
            mobileCards
            caption="Quotations"
            data={visible}
            columns={quoteColumns}
            onRowClick={(r) => navigate(`/quotations/${r.id}`)}
            actions={(r) => (
              <div className="flex items-center justify-end gap-1">
                <button type="button" disabled={busyId === r.id} onClick={() => handlePdf(r, 'A4', 'download', 'full')} className="btn btn-secondary min-h-[32px] px-3 text-[13px] max-xl:min-h-[40px]" aria-label={`Download PDF ${r.quoteNo}`}>PDF</button>
                <RowMenu label={`More actions for ${r.quoteNo}`} items={quoteMenu(r)} />
              </div>
            )}
            mobileActions={(r) => <RowMenu label={`Actions for ${r.quoteNo}`} items={quoteMenu(r)} />}
            totalCount={filtered.length}
            currentPage={safePage}
            totalPages={pages}
            onPageChange={setPage}
            pageSize={PAGE_SIZE}
            emptyTitle="No quotations match your filters"
            emptyAction={{ label: 'Clear filters', onClick: clearFilters }}
          />
        )}
      </ListPage>
      {confirmDialog}
    </div>
  )
}
