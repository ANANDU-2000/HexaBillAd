import { useState, useEffect, useMemo, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Eye, RefreshCw, Plus, Pencil, Trash2 } from 'lucide-react'
import { suppliersAPI, legacyAPI } from '../../services/index'
import { loadLegacyArchive } from '../../hooks/useLegacyArchive'
import { formatCurrency } from '../../utils/currency'
import { moneyTone, moneyWord } from '../../utils/moneyTone'
import { fixSupplierForm } from '../../utils/supplierFields'
import { saveOutcomeIsUncertain } from '../../utils/apiError'
import { useAuth } from '../../hooks/useAuth'
import { isAdminOrOwner } from '../../utils/roles'
import Modal from '../../components/Modal'
import { ModernTable, Money, Badge, RowMenu, ListPage, ListToolbar, SearchField, FilterChip, StatStrip, Alert } from '../../components/ui'
import toast from 'react-hot-toast'
import { mobilePageShellClass } from '../../components/tallyFormClasses'
import { ListSkeleton } from '../../components/mobile/index'
import { TableSkeleton } from '../../components/ui/TableSkeleton'
import ErrorState from '../../components/ui/ErrorState'
import LoadStatusNotice from '../../components/LoadStatusNotice'
import { useRequestControl } from '../../hooks/useRequestControl'
import { readSuppliersStateFromParams, syncSuppliersSearchParams } from '../../utils/suppliersUrl'
import { useRememberChoice } from '../../hooks/useRememberChoice'

const PAGE_SIZE = 25
const fieldClass = 'w-full h-11 sm:h-9 px-3 text-sm border border-neutral-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-primary-500'
const btnPrimary = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] h-11 px-3 text-sm font-semibold bg-primary-600 text-white rounded-md hover:bg-primary-700 disabled:opacity-60'
const btnOutline = 'inline-flex items-center justify-center min-h-[44px] h-11 px-3 text-sm font-medium border border-neutral-300 rounded-md text-neutral-800 bg-white hover:bg-neutral-50'
const iconBtn = 'inline-flex items-center justify-center min-h-[44px] min-w-[44px] h-11 w-11 rounded-md text-neutral-700 hover:bg-neutral-100'

const emptyForm = { name: '', phone: '', email: '', address: '', creditLimit: '', paymentTerms: '' }

function safeMessage(err, fallback) {
  if (err?._handledByInterceptor) return null
  const status = err?.response?.status
  if (status === 403) return 'You do not have permission to do that.'
  if (status === 404) return 'Supplier was not found.'
  if (status === 409) return 'A supplier with this name already exists.'
  if (status === 429) return 'Too many requests. Wait a moment and try again.'
  if (status >= 500) return fallback
  const msg = err?.response?.data?.message
  if (typeof msg === 'string' && msg && !/exception|sql|stack|tenant|npgsql|inner/i.test(msg)) return msg
  return fallback
}

const SuppliersPage = () => {
  const navigate = useNavigate()
  const { user } = useAuth()
  const remember = useRememberChoice('suppliers')
  const canManage = isAdminOrOwner(user)
  const [searchParams, setSearchParams] = useSearchParams()
  const [suppliers, setSuppliers] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const suppliersRequest = useRequestControl()
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('q') || '')
  const [overdueOnly, setOverdueOnly] = useState(() => searchParams.get('overdue') === '1')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [showDeactivated, setShowDeactivated] = useState(() => searchParams.get('inactive') === '1')
  const [page, setPage] = useState(() => Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1))
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [createForm, setCreateForm] = useState(emptyForm)
  const [creating, setCreating] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [editingSupplier, setEditingSupplier] = useState(null)
  const [editForm, setEditForm] = useState({ ...emptyForm, isActive: true })
  const [editFormIsDeactivated, setEditFormIsDeactivated] = useState(false)
  const [editFormLoadFailed, setEditFormLoadFailed] = useState(false)
  // While the saved details load, the fields are disabled: typing before the load would be overwritten by it.
  const [editLoading, setEditLoading] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const skipPageReset = useRef(true)

  // Reload when "Include deactivated" changes: the server decides which suppliers come back.
  useEffect(() => {
    loadSuppliers()
  }, [showDeactivated])

  const shouldOpenCreateFromUrl = searchParams.get('create') === '1'
  const prefillNameFromUrl = searchParams.get('prefill') || ''
  useEffect(() => {
    if (!shouldOpenCreateFromUrl) return
    setShowCreateModal(true)
    const prefill = (prefillNameFromUrl || '').trim()
    if (prefill) setCreateForm((prev) => ({ ...prev, name: prefill }))
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev)
      p.delete('create')
      p.delete('prefill')
      return p
    }, { replace: true })
  }, [shouldOpenCreateFromUrl, prefillNameFromUrl, setSearchParams])

  const editFromUrl = searchParams.get('edit')
  useEffect(() => {
    if (!editFromUrl || loading || suppliers.length === 0) return
    const s = suppliers.find(sup => (sup.supplierName || '').toLowerCase() === editFromUrl.toLowerCase())
    if (s && canManage) {
      openEditModal(s)
      setSearchParams(prev => {
        const p = new URLSearchParams(prev)
        p.delete('edit')
        return p
      }, { replace: true })
    }
  }, [editFromUrl, loading, suppliers, canManage])

  useEffect(() => {
    if (skipPageReset.current) {
      skipPageReset.current = false
      return
    }
    setPage(1)
  }, [searchTerm, overdueOnly, showDeactivated])

  useEffect(() => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      syncSuppliersSearchParams(next, {
        searchTerm,
        overdueOnly,
        showDeactivated,
        page
      })
      return next
    }, { replace: true })
  }, [searchTerm, overdueOnly, showDeactivated, page, setSearchParams])

  useEffect(() => {
    const parsed = readSuppliersStateFromParams(searchParams)
    skipPageReset.current = true
    setSearchTerm((s) => (s === parsed.searchTerm ? s : parsed.searchTerm))
    setOverdueOnly((o) => (o === parsed.overdueOnly ? o : parsed.overdueOnly))
    setShowDeactivated((v) => (v === parsed.showDeactivated ? v : parsed.showDeactivated))
    setPage((p) => (p === parsed.page ? p : parsed.page))
  }, [searchParams])

  const filteredSuppliers = useMemo(() => {
    let list = suppliers
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase()
      list = list.filter(s => (s.supplierName || '').toLowerCase().includes(term) || (s.phone || '').includes(term))
    }
    if (overdueOnly) list = list.filter(s => (s.overdue || 0) > 0)
    if (!showDeactivated) list = list.filter(s => s.isActive !== false)
    return list
  }, [suppliers, searchTerm, overdueOnly, showDeactivated])

  const pageCount = Math.max(1, Math.ceil(filteredSuppliers.length / PAGE_SIZE) || 1)
  const safePage = Math.min(page, pageCount)
  const pageRows = filteredSuppliers.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  useEffect(() => {
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  const pendingTotal = filteredSuppliers.reduce((sum, s) => sum + (s.netPayable || 0), 0)
  const withBalance = filteredSuppliers.filter(s => (s.netPayable || 0) > 0).length
  const filtersOn = Boolean(searchTerm.trim() || overdueOnly || showDeactivated)
  const activeFilterCount = [overdueOnly, showDeactivated].filter(Boolean).length

  const listQuery = () => {
    const p = new URLSearchParams()
    if (searchTerm.trim()) p.set('q', searchTerm.trim())
    if (overdueOnly) p.set('overdue', '1')
    if (showDeactivated) p.set('inactive', '1')
    if (safePage > 1) p.set('page', String(safePage))
    return p.toString()
  }

  const openSupplier = (s) => {
    navigate(`/suppliers/${encodeURIComponent(s.supplierName)}`, { state: { listQuery: listQuery() } })
  }

  const loadSuppliers = async () => {
    // UI-STATES: shared request control ("Still loading… Cancel", timeout + Retry); a failed load is never "no suppliers".
    const ticket = suppliersRequest.start()
    try {
      setLoading(true)
      setLoadError('')
      // UX-01: merge imported suppliers only for a tenant whose own data has an archive.
      const { hasArchive: hasLegacyArchive } = await loadLegacyArchive()
      const [response, legacyRes] = await Promise.all([
        suppliersAPI.getAllSuppliersSummary({ includeInactive: showDeactivated }, { signal: ticket.signal }),
        hasLegacyArchive ? legacyAPI.getSuppliers().catch(() => null) : Promise.resolve(null)
      ])
      if (!ticket.isCurrent()) return
      if (!response?.success || !Array.isArray(response?.data)) {
        setLoadError(response?.message || 'Could not load suppliers.')
        return
      }
      let list = [...response.data]
      if (legacyRes?.success && Array.isArray(legacyRes?.data)) {
        const existingNames = new Set(list.map(s => (s.supplierName || '').toLowerCase().trim()))
        for (const leg of legacyRes.data) {
          const norm = (leg.supplierName || '').toLowerCase().trim()
          if (!norm) continue
          if (existingNames.has(norm)) {
            const matched = list.find(s => (s.supplierName || '').toLowerCase().trim() === norm)
            if (matched) {
              matched.totalPurchases = (matched.totalPurchases || 0) + (leg.totalPurchases || 0)
              matched.purchaseCount = (matched.purchaseCount || 0) + (leg.purchaseCount || 0)
              matched.hasHistoricalData = true
            }
          } else {
            list.push({
              id: `leg_${leg.supplierName}`,
              supplierName: leg.supplierName,
              phone: '—',
              email: '—',
              purchaseCount: leg.purchaseCount,
              totalPurchases: leg.totalPurchases,
              netPayable: 0,
              isActive: true,
              isHistorical: true
            })
          }
        }
      }
      setSuppliers(list)
    } catch (error) {
      const kind = ticket.classify(error)
      if (kind === 'superseded') return
      console.error('Failed to load suppliers:', error)
      setLoadError(kind === 'timedOut' ? 'Suppliers took too long to load. Nothing was changed.' : kind === 'cancelled' ? 'Loading was cancelled.' : 'Could not load suppliers.')
    } finally {
      if (ticket.isCurrent()) setLoading(false)
      ticket.finish()
    }
  }

  const formatDate = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'

  const openEditModal = async (s) => {
    setEditingSupplier(s)
    setShowEditModal(true)
    setEditFormIsDeactivated(false)
    setEditFormLoadFailed(false)
    setEditLoading(true)
    try {
      const res = await suppliersAPI.getSupplier(s.supplierName)
      if (res?.success && res?.data) {
        const d = res.data
        setEditFormIsDeactivated(d.isActive === false)
        setEditForm({
          name: d.name || '',
          phone: d.phone || '',
          email: d.email || '',
          address: d.address || '',
          creditLimit: d.creditLimit != null ? String(d.creditLimit) : '',
          paymentTerms: d.paymentTerms || '',
          isActive: d.isActive !== false
        })
      } else {
        setEditFormLoadFailed(true)
        setEditForm({
          name: s.supplierName || '',
          phone: s.phone || '',
          email: '',
          address: '',
          creditLimit: s.creditLimit != null ? String(s.creditLimit) : '',
          paymentTerms: '',
          isActive: s.isActive !== false
        })
      }
    } catch (err) {
      console.error(err)
      setEditFormLoadFailed(true)
      const msg = safeMessage(err, 'Could not load supplier details')
      if (msg) toast.error(err?.response?.status === 404 ? 'Supplier not in directory. Create the supplier to edit.' : msg)
      setEditForm({
        name: s.supplierName || '',
        phone: s.phone || '',
        email: '',
        address: '',
        creditLimit: s.creditLimit != null ? String(s.creditLimit) : '',
        paymentTerms: '',
        isActive: s.isActive !== false
      })
    } finally {
      setEditLoading(false)
    }
  }

  const returnToDetail = (name) => {
    const q = new URLSearchParams(searchParams)
    q.delete('edit')
    q.delete('fromDetail')
    navigate(`/suppliers/${encodeURIComponent(name)}`, { replace: true, state: { listQuery: q.toString() } })
  }

  const closeEdit = () => {
    if (updating) return
    const fromDetail = searchParams.get('fromDetail') === '1'
    const name = editingSupplier?.supplierName
    setShowEditModal(false)
    setEditingSupplier(null)
    setEditFormIsDeactivated(false)
    setEditFormLoadFailed(false)
    if (fromDetail && name) returnToDetail(name)
  }

  const handleUpdateSupplier = async (e) => {
    e.preventDefault()
    if (!editingSupplier || updating) return
    const fixed = fixSupplierForm(editForm)
    if (fixed.error) {
      toast.error(fixed.error)
      return
    }
    const name = fixed.values.name
    const fromDetail = searchParams.get('fromDetail') === '1'
    try {
      setUpdating(true)
      const res = await suppliersAPI.updateSupplier(editingSupplier.supplierName, {
        ...fixed.values,
        isActive: editForm.isActive
      })
      if (fixed.notes.length) toast(`We fixed: ${fixed.notes.join(' ')}`, { duration: 9000 })
      if (res?.success) {
        toast.success('Supplier updated successfully')
        window.dispatchEvent(new CustomEvent('dataUpdated'))
        setShowEditModal(false)
        setEditingSupplier(null)
        const savedName = res?.data?.name || name
        if (fromDetail) returnToDetail(savedName)
        else loadSuppliers()
      } else {
        const msg = res?.message
        toast.error(typeof msg === 'string' && !/exception|sql|stack/i.test(msg) ? msg : 'Could not update supplier')
      }
    } catch (err) {
      console.error(err)
      const msg = safeMessage(err, 'Could not update supplier')
      if (msg) toast.error(msg)
    } finally {
      setUpdating(false)
    }
  }

  const handleDeleteSupplier = async () => {
    if (!deleteConfirm || deleting) return
    const { supplierName } = deleteConfirm
    try {
      setDeleting(true)
      await suppliersAPI.deleteSupplier(supplierName)
      toast.success('Supplier deactivated. Purchases and payments stay on the books.')
      window.dispatchEvent(new CustomEvent('dataUpdated'))
      setDeleteConfirm(null)
      loadSuppliers()
    } catch (err) {
      console.error(err)
      const msg = safeMessage(err, 'Could not deactivate supplier')
      if (msg) toast.error(msg)
    } finally {
      setDeleting(false)
    }
  }

  const handleCreateSupplier = async (e) => {
    e.preventDefault()
    if (creating) return
    const fixed = fixSupplierForm(createForm)
    if (fixed.error) {
      toast.error(fixed.error)
      return
    }
    const name = fixed.values.name
    const finishCreated = () => {
      toast.success('Supplier created successfully')
      if (fixed.notes.length) toast(`We fixed: ${fixed.notes.join(' ')}`, { duration: 9000 })
      window.dispatchEvent(new CustomEvent('dataUpdated'))
      setShowCreateModal(false)
      setCreateForm(emptyForm)
      loadSuppliers()
      let returnPath = null
      try { returnPath = sessionStorage.getItem('hexabill.afterSupplierCreate') } catch (_) { /* ignore */ }
      if (returnPath) {
        try { sessionStorage.removeItem('hexabill.afterSupplierCreate') } catch (_) { /* ignore */ }
        navigate(returnPath)
      }
    }
    try {
      setCreating(true)
      const res = await suppliersAPI.createSupplier(fixed.values)
      if (res?.success) {
        finishCreated()
      } else {
        const msg = res?.message
        toast.error(typeof msg === 'string' && !/exception|sql|stack/i.test(msg) ? msg : 'Could not create supplier')
      }
    } catch (err) {
      console.error(err)
      // The server may have saved the supplier even though the answer failed. A duplicate name is answered with 409,
      // so a lost answer or 5xx plus a matching name means it was saved.
      if (saveOutcomeIsUncertain(err)) {
        try {
          const list = await suppliersAPI.getAllSuppliersSummary({ includeInactive: true })
          const rows = Array.isArray(list?.data) ? list.data : []
          if (rows.some(r => String(r.supplierName || '').trim().toLowerCase() === name.toLowerCase())) {
            finishCreated()
            return
          }
        } catch (_) { /* fall through to the message below */ }
      }
      const msg = safeMessage(err, 'Could not create supplier. Nothing was saved, please try again.')
      if (msg) toast.error(msg)
    } finally {
      setCreating(false)
    }
  }

  const clearFilters = () => {
    setSearchTerm('')
    setOverdueOnly(false)
    setShowDeactivated(false)
  }

  const supplierFields = (form, setForm, idPrefix) => (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="sm:col-span-2 sm:max-w-md">
        <label className="block text-sm font-medium text-neutral-800 mb-1" htmlFor={`${idPrefix}-name`}>Name <span className="text-error-fg">*</span></label>
        <input id={`${idPrefix}-name`} type="text" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Gulf Frozen Foods" className={fieldClass} />
      </div>
      <div className="sm:max-w-xs">
        <label className="block text-sm font-medium text-neutral-800 mb-1" htmlFor={`${idPrefix}-phone`}>Phone</label>
        <input id={`${idPrefix}-phone`} type="text" inputMode="tel" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="e.g. +971 50 123 4567" className={fieldClass} />
      </div>
      <div className="sm:max-w-md">
        <label className="block text-sm font-medium text-neutral-800 mb-1" htmlFor={`${idPrefix}-email`}>Email</label>
        <input id={`${idPrefix}-email`} type="text" inputMode="email" autoCapitalize="none" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="e.g. sales@supplier.com" className={fieldClass} />
      </div>
      <div className="sm:max-w-[10rem]">
        <label className="block text-sm font-medium text-neutral-800 mb-1" htmlFor={`${idPrefix}-credit`}>Credit limit</label>
        <input id={`${idPrefix}-credit`} type="number" inputMode="decimal" step="any" value={form.creditLimit} onChange={e => setForm(f => ({ ...f, creditLimit: e.target.value }))} placeholder="e.g. 5000 (empty = no limit)" className={fieldClass} />
      </div>
      <div className="sm:max-w-xs">
        <label className="block text-sm font-medium text-neutral-800 mb-1" htmlFor={`${idPrefix}-terms`}>Payment terms</label>
        <input id={`${idPrefix}-terms`} type="text" value={form.paymentTerms} onChange={e => setForm(f => ({ ...f, paymentTerms: e.target.value }))} placeholder="Net 30" className={fieldClass} />
      </div>
      <div className="sm:col-span-2">
        <label className="block text-sm font-medium text-neutral-800 mb-1" htmlFor={`${idPrefix}-address`}>Address</label>
        <textarea id={`${idPrefix}-address`} rows={2} value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="e.g. Al Quoz, Dubai" className={`${fieldClass} h-auto py-2`} />
      </div>
    </div>
  )

  const supplierMenu = (s) => [
    { label: 'Open ledger', icon: Eye, onClick: () => openSupplier(s) },
    { label: 'Edit supplier', icon: Pencil, hidden: !(canManage && s.id != null), onClick: () => openEditModal(s) },
    { label: 'Deactivate supplier', icon: Trash2, danger: true, separatorBefore: true, hidden: !(canManage && s.id != null), onClick: () => setDeleteConfirm(s) },
  ]
  const supplierColumns = [
    {
      key: 'supplierName',
      label: 'Supplier',
      mobile: 'title',
      render: (s) => (
        <div className="min-w-0">
          <div className="font-medium text-text-primary [overflow-wrap:anywhere]">
            {s.supplierName}
            {s.isActive === false && <span className="ms-2 align-middle text-[12px] font-medium text-neutral-500">Deactivated</span>}
          </div>
          {s.phone && <div className="hidden md:block"><div className="text-[13px] text-neutral-500">{s.phone}</div></div>}
        </div>
      )
    },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (s) => [`${s.invoiceCount ?? 0} invoice${s.invoiceCount === 1 ? '' : 's'}`, s.lastPurchaseDate ? `last ${formatDate(s.lastPurchaseDate)}` : ''].filter(Boolean).join(' · ') },
    { key: 'totalPurchases', label: 'Purchases', align: 'right', hideBelow: 'xl', mobile: 'hidden', render: (s) => <span className="text-neutral-600"><Money value={s.totalPurchases} /></span> },
    { key: 'totalPaid', label: 'Paid', align: 'right', hideBelow: 'xl', mobile: 'hidden', render: (s) => <span className="text-neutral-600"><Money value={s.totalPaid} /></span> },
    { key: 'netPayable', label: 'Outstanding', align: 'right', mobile: 'trailing', render: (s) => <span className={Number(s.netPayable) ? 'font-semibold' : 'text-neutral-500'}><Money value={s.netPayable} /></span> },
    {
      key: 'overdue',
      label: 'Overdue',
      align: 'right',
      mobile: 'trailingSub',
      render: (s) => {
        const od = Number(s.overdue) || 0
        return (
          <>
            <span className="md:hidden">{od > 0 ? <Badge variant="error" plain>Overdue</Badge> : (Number(s.netPayable) > 0 ? <Badge variant="neutral" plain>Due</Badge> : <Badge variant="neutral" plain>Settled</Badge>)}</span>
            <span className={`hidden md:inline ${od > 0 ? 'font-medium text-error-fg' : 'text-neutral-500'}`}><Money value={od} /></span>
          </>
        )
      }
    },
    { key: 'lastPurchaseDate', label: 'Last purchase', hideBelow: 'lg', mobile: 'hidden', render: (s) => <span className="text-neutral-600">{formatDate(s.lastPurchaseDate)}</span> },
    { key: 'invoiceCount', label: 'Invoices', align: 'right', hideBelow: 'xl', mobile: 'hidden', render: (s) => <span className="text-neutral-600">{s.invoiceCount ?? '—'}</span> },
    { key: 'lastPaymentDate', label: 'Last payment', hideBelow: 'xl', mobile: 'hidden', render: (s) => <span className="text-neutral-600">{formatDate(s.lastPaymentDate)}</span> },
  ]

  return (
    <div className={`flex w-full flex-col ${mobilePageShellClass}`}>
      <ListPage
        title="Suppliers"
        count={loading && suppliers.length === 0 ? 'Loading…' : `${filteredSuppliers.length} supplier${filteredSuppliers.length === 1 ? '' : 's'}`}
        notices={!loadError ? <LoadStatusNotice phase={suppliersRequest.phase} onCancel={suppliersRequest.cancel} onRetry={loadSuppliers} /> : null}
        actions={(
          <>
            <button type="button" onClick={loadSuppliers} disabled={loading} className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)] max-md:!px-0" title="Refresh" aria-label="Refresh suppliers">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={() => setShowCreateModal(true)} className="btn btn-primary" aria-label="Add supplier">
              <Plus className="h-4 w-4" /> Add supplier
            </button>
          </>
        )}
        toolbar={(
          <ListToolbar
            search={<SearchField label="Search suppliers" placeholder="Search suppliers" value={searchTerm} onChange={setSearchTerm} />}
            chips={(
              <div className="flex shrink-0 gap-2">
                <FilterChip active={overdueOnly} aria-pressed={overdueOnly} onClick={() => { remember({ overdue: overdueOnly ? '' : '1' }); setOverdueOnly(v => !v) }}>Overdue only</FilterChip>
              </div>
            )}
            filters={(
              <>
                <FilterChip active={showDeactivated} aria-pressed={showDeactivated} onClick={() => setShowDeactivated(v => !v)}>Include deactivated</FilterChip>
                {filtersOn && <button type="button" onClick={clearFilters} className="shrink-0 px-2 text-[14px] font-medium text-primary-600 hover:underline">Clear</button>}
              </>
            )}
          />
        )}
      >
        {!loading && !loadError && (
          <StatStrip
            items={[
              { label: 'Pending to pay', value: <Money value={pendingTotal} />, tone: pendingTotal > 0 ? 'warning' : 'muted' },
              { label: 'Suppliers with a balance', value: withBalance },
            ]}
          />
        )}
        {loadError && suppliers.length > 0 && (
          <Alert tone="error" action={<button type="button" onClick={loadSuppliers} className="btn btn-secondary min-h-[36px] px-3">Try again</button>}>
            Could not refresh. Showing the last loaded suppliers.
          </Alert>
        )}
        {loading && suppliers.length === 0 ? (
          <div aria-busy="true" aria-label="Loading suppliers">
            <TableSkeleton rows={6} className="hidden md:block" />
            <ListSkeleton count={6} className="md:hidden" />
          </div>
        ) : loadError && suppliers.length === 0 ? (
          <ErrorState title="Suppliers could not be loaded" message={`${loadError} Check your connection and try again.`} onAction={loadSuppliers} />
        ) : (
          <ModernTable
            mobileCards
            busy={loading}
            caption="Suppliers"
            rowKey={(s) => s.id ?? s.supplierName}
            data={pageRows}
            columns={supplierColumns}
            onRowClick={openSupplier}
            actions={(s) => <RowMenu label={`More actions for ${s.supplierName}`} items={supplierMenu(s)} />}
            mobileActions={(s) => <RowMenu label={`Actions for ${s.supplierName}`} items={supplierMenu(s)} />}
            totalCount={filteredSuppliers.length}
            currentPage={safePage}
            totalPages={pageCount}
            onPageChange={setPage}
            pageSize={PAGE_SIZE}
            emptyTitle={suppliers.length === 0 ? 'No suppliers yet' : 'No suppliers match these filters'}
            emptyAction={suppliers.length === 0 ? { label: 'Add supplier', icon: Plus, onClick: () => setShowCreateModal(true) } : { label: 'Clear filters', onClick: clearFilters }}
          />
        )}
      </ListPage>

      <Modal isOpen={showCreateModal} onClose={() => !creating && setShowCreateModal(false)} title="Add Supplier" size="md">
        <form onSubmit={handleCreateSupplier} className="space-y-4">
          {supplierFields(createForm, setCreateForm, 'create')}
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => !creating && setShowCreateModal(false)} className={btnOutline}>Cancel</button>
            <button type="submit" disabled={creating} className={btnPrimary}>{creating ? 'Creating...' : 'Create Supplier'}</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={showEditModal} onClose={closeEdit} title="Edit Supplier" size="md">
        {editingSupplier && (
          <form onSubmit={handleUpdateSupplier} className="space-y-4">
            {editFormIsDeactivated && <p className="text-xs text-warning-fg">This supplier is deactivated.</p>}
            {editLoading && <p className="text-xs text-neutral-500" role="status">Loading supplier details…</p>}
            {editFormLoadFailed && (
              <p className="text-sm text-neutral-800 bg-white border border-neutral-200 rounded-sm px-3 py-2">
                Supplier details could not be loaded. You can view what is shown, but changes cannot be saved.
              </p>
            )}
            <fieldset disabled={editLoading} className="min-w-0 space-y-4 border-0 p-0">
              {supplierFields(editForm, setEditForm, 'edit')}
              <label className="inline-flex items-center gap-2 text-sm text-neutral-800">
                <input id="edit-isActive" type="checkbox" checked={editForm.isActive} onChange={e => setEditForm(f => ({ ...f, isActive: e.target.checked }))} className="rounded border-neutral-300" />
                Active
              </label>
            </fieldset>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={closeEdit} className={btnOutline}>Cancel</button>
              <button type="submit" disabled={updating || editFormLoadFailed || editLoading} className={btnPrimary}>{updating ? 'Saving...' : 'Save'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal isOpen={!!deleteConfirm} onClose={() => !deleting && setDeleteConfirm(null)} title="Deactivate supplier?" size="sm">
        {deleteConfirm && (
          <div className="space-y-4">
            <p className="text-sm text-neutral-700">
              Purchases and payments for <strong>{deleteConfirm.supplierName}</strong> stay on the books. The supplier is hidden until Include deactivated is on.
            </p>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => !deleting && setDeleteConfirm(null)} className={btnOutline}>Cancel</button>
              <button type="button" onClick={handleDeleteSupplier} disabled={deleting} className="inline-flex items-center justify-center h-11 sm:h-9 px-3 text-sm font-semibold bg-error text-white rounded-md hover:bg-red-700 disabled:opacity-60">
                {deleting ? 'Deactivating...' : 'Deactivate'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

export default SuppliersPage
