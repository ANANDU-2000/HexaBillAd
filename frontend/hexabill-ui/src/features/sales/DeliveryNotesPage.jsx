import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Eye, Printer, RefreshCw, Download } from 'lucide-react'
import { ModernTable, RowMenu, ListPage, ListToolbar, SearchField, Alert, TableSkeleton } from '../../components/ui'
import { salesAPI } from '../../services/index'
import { useDebounce } from '../../hooks/useDebounce'
import toast from 'react-hot-toast'

function openPdfBlob(blob) {
  const url = window.URL.createObjectURL(blob)
  window.open(url, '_blank')
  setTimeout(() => window.URL.revokeObjectURL(url), 60_000)
}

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

export default function DeliveryNotesPage() {
  const navigate = useNavigate()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize] = useState(30)
  const [totalPages, setTotalPages] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const debouncedSearch = useDebounce(searchTerm, 300)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = { page: currentPage, pageSize }
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim()
      const res = await salesAPI.getSales(params)
      if (res?.success && res?.data) {
        setRows(res.data.items || [])
        setTotalCount(res.data.totalCount || 0)
        setTotalPages(res.data.totalPages || 1)
      } else {
        setRows([])
        setTotalCount(0)
        setTotalPages(1)
        setError(res?.message || 'Failed to load delivery notes')
      }
    } catch (e) {
      setError(e?.response?.data?.message || 'Failed to load')
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [currentPage, pageSize, debouncedSearch])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    setCurrentPage(1)
  }, [debouncedSearch])

  const handlePdf = async (sale, format, mode) => {
    setBusyId(sale.id)
    setError('')
    try {
      const layout = mode === 'download' ? 'full' : 'body'
      const blob = await salesAPI.getDeliveryNotePdf(sale.id, { format, layout })
      const name = `DN-${sale.invoiceNo || sale.id}_${format}.pdf`
      if (mode === 'download') downloadBlob(blob, name)
      else openPdfBlob(blob)
    } catch (e) {
      const msg = e?.response?.data?.message || 'Delivery note PDF failed'
      setError(msg)
      toast.error(msg)
    } finally {
      setBusyId(null)
    }
  }

  const dnDate = (r) => (r.invoiceDate ? new Date(r.invoiceDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')
  const dnMenu = (r) => [
    { label: 'View', icon: Eye, onClick: () => navigate(`/delivery-notes/${r.id}`) },
    { label: 'Download PDF', icon: Download, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'download') },
    { label: 'Print A4 on letterhead', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A4', 'print') },
    { label: 'Print A5 on letterhead', icon: Printer, disabled: busyId === r.id, onClick: () => handlePdf(r, 'A5', 'print') },
  ]
  const dnColumns = [
    { key: 'invoiceNo', label: 'Delivery note', mobile: 'title', render: (r) => <span className="font-medium text-text-primary">DN-{r.invoiceNo}</span> },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (r) => [r.customerName || 'Cash Customer', dnDate(r)].join(' · ') },
    { key: 'invoiceDate', label: 'Date', mobile: 'hidden', render: (r) => <span className="whitespace-nowrap text-neutral-600">{dnDate(r)}</span> },
    { key: 'customerName', label: 'Customer', mobile: 'hidden', render: (r) => <span>{r.customerName || 'Cash Customer'}</span> },
    { key: 'items', label: 'Items', align: 'right', mobile: 'trailingSub', render: (r) => { const n = r.itemCount ?? r.items?.length ?? 0; return <span className="text-[13px] text-neutral-600 md:text-[14px]">{n}<span className="md:hidden"> item{n === 1 ? '' : 's'}</span></span> } },
  ]

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col">
      <ListPage
        fill
        title="Delivery Notes"
        count={loading ? 'Loading…' : `${totalCount} delivery note${totalCount === 1 ? '' : 's'}`}
        notices={error ? <Alert tone="error">{error}</Alert> : null}
        actions={(
          <button type="button" onClick={load} aria-label="Refresh" title="Refresh" className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)] max-md:!px-0">
            <RefreshCw className="h-4 w-4" aria-hidden />
          </button>
        )}
        toolbar={<ListToolbar search={<SearchField label="Search invoice #, customer" placeholder="Search invoice number or customer" value={searchTerm} onChange={setSearchTerm} />} />}
      >
        {loading ? (
          <TableSkeleton rows={6} />
        ) : (
          <ModernTable
            fill
            stickyHeader
            mobileCards
            caption="Delivery notes"
            data={rows}
            columns={dnColumns}
            onRowClick={(r) => navigate(`/delivery-notes/${r.id}`)}
            actions={(r) => (
              <div className="flex items-center justify-end gap-1">
                <button type="button" disabled={busyId === r.id} onClick={() => handlePdf(r, 'A4', 'print')} className="btn btn-secondary min-h-[32px] px-3 text-[13px] max-xl:min-h-[40px]" aria-label={`Print DN-${r.invoiceNo}`}>Print</button>
                <RowMenu label={`More actions for DN-${r.invoiceNo}`} items={dnMenu(r)} />
              </div>
            )}
            mobileActions={(r) => <RowMenu label={`Actions for DN-${r.invoiceNo}`} items={dnMenu(r)} />}
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setCurrentPage}
            emptyTitle="No delivery notes yet"
            emptyDescription="Create invoices in POS — each sale can print a delivery note."
          />
        )}
      </ListPage>
    </div>
  )
}
