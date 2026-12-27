import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import {
  ChevronRight,
  Plus,
  Edit,
  Trash2,
  Eye,
  Ban,
  CheckCircle,
  LogIn,
  AlertTriangle,
  Building2,
  Filter,
  RefreshCw,
  Copy,
  CalendarPlus,
  Megaphone
} from 'lucide-react'
import { superAdminAPI } from '../services/index'
import { getApiBaseUrlNoSuffix } from '../services/apiConfig'
import { formatCurrency } from '../utils/currency'
import { isValidTenantSlug, suggestTenantSlug } from '../tenant/tenantHost'
import { LoadingCard, LoadingButton } from '../components/Loading'
import { Input, Select, TextArea } from '../components/Form'
import Modal from '../components/Modal'
import { ModernTable } from '../components/ui/index'
import StatStrip from '../components/ui/StatStrip'
import SearchField from '../components/ui/SearchField'
import Segmented from '../components/ui/Segmented'
import toast from 'react-hot-toast'
import { useAuthedImageSrc } from '../utils/useAuthedImageSrc'
import { copyText } from '../utils/clipboard.js'

// UIX-003: storage logos are fetched with auth, so a raw <img> never 401s in the error log.
// Shows the first letter while the logo loads or if it cannot be loaded.
const TenantLogo = ({ src, initial }) => {
  const resolved = useAuthedImageSrc(src)
  if (resolved) return <img src={resolved} alt="" className="h-full w-full object-contain" />
  return <span className="text-neutral-500 font-semibold text-sm">{initial}</span>
}

const SuperAdminTenantsPage = () => {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [tenants, setTenants] = useState([])
  const [totalCount, setTotalCount] = useState(0)
  const [directory, setDirectory] = useState(null) // server counts over every company: { total, statusCounts, asOf }
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize] = useState(20)
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [sharedLegalSource, setSharedLegalSource] = useState(null)
  const [legalIdentityConfirmed, setLegalIdentityConfirmed] = useState(false)
  const [ownerSetupLoading, setOwnerSetupLoading] = useState(false)
  const [createError, setCreateError] = useState('')
  const createErrorRef = useRef(null)
  const [showSuspendModal, setShowSuspendModal] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [selectedTenant, setSelectedTenant] = useState(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [suspendReason, setSuspendReason] = useState('')
  const [createFormData, setCreateFormData] = useState({
    name: '',
    subdomain: '',
    companyNameEn: '',
    companyNameAr: '',
    email: '',
    phone: '',
    country: 'AE',
    currency: 'AED',
    vatNumber: '',
    address: '',
    status: 'Trial',
    trialDays: '14'
  })
  const [createLoading, setCreateLoading] = useState(false)
  const [showCredentialsModal, setShowCredentialsModal] = useState(false)
  const [credentialsData, setCredentialsData] = useState(null)
  const [credentialsAcknowledged, setCredentialsAcknowledged] = useState(false)
  const [createdTenantId, setCreatedTenantId] = useState(null) // Navigate to detail after credentials modal closes
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [showBulkExtendModal, setShowBulkExtendModal] = useState(false)
  const [showBulkAnnouncementModal, setShowBulkAnnouncementModal] = useState(false)
  const [bulkExtendDays, setBulkExtendDays] = useState(7)
  const [bulkAnnouncementTitle, setBulkAnnouncementTitle] = useState('')
  const [bulkAnnouncementMessage, setBulkAnnouncementMessage] = useState('')
  const [bulkAnnouncementSeverity, setBulkAnnouncementSeverity] = useState('Info')
  const [bulkActionLoading, setBulkActionLoading] = useState(false)

  useEffect(() => {
    fetchTenants()
  }, [currentPage, searchTerm, statusFilter])

  useEffect(() => {
    if (!createError) return
    createErrorRef.current?.focus({ preventScroll: true })
    createErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [createError])

  const fetchTenants = async () => {
    try {
      setLoading(true)
      const params = {
        page: currentPage,
        pageSize,
        search: searchTerm || undefined,
        status: statusFilter || undefined
      }
      const response = await superAdminAPI.getTenants(params)
      if (response.success) {
        setTenants(response.data.items || [])
        setTotalCount(response.data.totalCount || 0)
        setDirectory(response.data.statusCounts ? { total: response.data.directoryTotal ?? 0, statusCounts: Object.fromEntries(Object.entries(response.data.statusCounts).map(([k, v]) => [k.charAt(0).toUpperCase() + k.slice(1), v])), asOf: response.data.asOf ?? null } : null)
      } else {
        toast.error(response.message || 'Failed to load companies')
      }
    } catch (error) {
      console.error('Error loading companies:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to load companies')
    } finally {
      setLoading(false)
    }
  }

  const handleSuspend = async () => {
    if (!selectedTenant) return

    try {
      const response = await superAdminAPI.suspendTenant(selectedTenant.id, suspendReason || 'Suspended by Super Admin')
      if (response.success) {
        toast.success('Company suspended successfully')
        setShowSuspendModal(false)
        setSelectedTenant(null)
        setSuspendReason('')
        fetchTenants()
      } else {
        toast.error(response.message || 'Failed to suspend company')
      }
    } catch (error) {
      if (!error?._handledByInterceptor) toast.error('Failed to suspend company')
    }
  }

  const handleActivate = async (tenantId) => {
    try {
      const response = await superAdminAPI.activateTenant(tenantId)
      if (response.success) {
        toast.success('Company activated successfully')
        fetchTenants()
      } else {
        toast.error(response.message || 'Failed to activate company')
      }
    } catch (error) {
      if (!error?._handledByInterceptor) toast.error('Failed to activate company')
    }
  }

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleSelectAll = () => {
    if (selectedIds.size === tenants.length) setSelectedIds(new Set())
    else setSelectedIds(new Set(tenants.map((t) => t.id)))
  }
  const handleBulkExtendTrial = async () => {
    const ids = Array.from(selectedIds)
    if (!ids.length) return
    setBulkActionLoading(true)
    try {
      const res = await superAdminAPI.bulkAction({
        tenantIds: ids,
        action: 'extend_trial',
        days: bulkExtendDays || 7
      })
      if (res?.success && res?.data) {
        const { successCount, failureCount } = res.data
        toast.success(`Trial extended for ${successCount} compan${successCount === 1 ? 'y' : 'ies'}${failureCount ? `; ${failureCount} failed` : ''}`)
        setShowBulkExtendModal(false)
        setSelectedIds(new Set())
        fetchTenants()
      } else {
        toast.error(res?.message || 'Bulk action failed')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error(e?.response?.data?.message || 'Bulk action failed')
    } finally {
      setBulkActionLoading(false)
    }
  }
  const handleBulkAnnouncement = async () => {
    const ids = Array.from(selectedIds)
    if (!ids.length) return
    setBulkActionLoading(true)
    try {
      const res = await superAdminAPI.bulkAction({
        tenantIds: ids,
        action: 'send_announcement',
        title: bulkAnnouncementTitle || 'Platform announcement',
        message: bulkAnnouncementMessage || '',
        severity: bulkAnnouncementSeverity || 'Info'
      })
      if (res?.success && res?.data) {
        const { successCount, failureCount } = res.data
        toast.success(`Announcement sent to ${successCount} compan${successCount === 1 ? 'y' : 'ies'}${failureCount ? `; ${failureCount} failed` : ''}`)
        setShowBulkAnnouncementModal(false)
        setBulkAnnouncementTitle('')
        setBulkAnnouncementMessage('')
        setSelectedIds(new Set())
        fetchTenants()
      } else {
        toast.error(res?.message || 'Bulk action failed')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error(e?.response?.data?.message || 'Bulk action failed')
    } finally {
      setBulkActionLoading(false)
    }
  }

  const handleDelete = async () => {
    if (!selectedTenant) return

    try {
      setDeleteLoading(true)
      const response = await superAdminAPI.deleteTenant(selectedTenant.id)
      if (response.success) {
        toast.success('Company deleted successfully')
        setShowDeleteModal(false)
        setSelectedTenant(null)
        fetchTenants()
      } else {
        const detail = response.errors?.[0] || response.message
        toast.error(detail || 'Failed to delete company')
      }
    } catch (error) {
      const data = error?.response?.data
      const errorMsg = data?.errors?.[0] ?? data?.message ?? error?.message ?? 'Failed to delete company. Check console or Render logs for details.'
      if (!error?._handledByInterceptor) {
        toast.error(errorMsg, { duration: 6000 })
      }
      console.error('Delete tenant error:', data?.message || error?.message, { response: data, status: error?.response?.status })
    } finally {
      setDeleteLoading(false)
    }
  }

  const openOwnerSetup = async (tenant) => {
    if (ownerSetupLoading) return
    setOwnerSetupLoading(true)
    try {
      const response = await superAdminAPI.getTenant(tenant.id)
      const source = response?.data
      if (!response?.success || !source) throw new Error('Could not load the company details. Try again.')
      if (!source.sharedLegalWorkspaceEnabled) {
        toast.error('Enable Shared legal owner setup in this company’s Features tab first.')
        return
      }
      if (!source.vatNumber?.trim() || !source.companyLicense?.trim()) {
        toast.error('Complete and verify the source company’s TRN and licence before owner setup.')
        return
      }
      setCreateFormData({ name: source.name, subdomain: `${source.subdomain}2`,
        companyNameEn: source.companyNameEn || source.name, companyNameAr: source.companyNameAr || '',
        vatNumber: source.vatNumber, companyLicense: source.companyLicense,
        country: source.country, currency: source.currency, ownerName: '', email: '', phone: '', address: '',
        status: 'Trial', trialDays: '14', openingDataChoice: '' })
      setSharedLegalSource(source)
      setLegalIdentityConfirmed(false)
      setCreateError('')
      setShowCreateModal(true)
    } catch (error) {
      if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || error.message || 'Could not prepare owner setup.')
    } finally {
      setOwnerSetupLoading(false)
    }
  }

  const getStatusBadge = (status, subscriptionStatus) => {
    // Priority to subscription status if available & valid, else fall back to tenant status
    const effectiveStatus = (subscriptionStatus || status || '').toLowerCase()

    const badges = {
      active: <span className="px-2 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-800">Active</span>,
      trial: <span className="px-2 py-1 text-xs font-semibold rounded-full bg-primary-100 text-primary-800">Trial</span>,
      suspended: <span className="px-2 py-1 text-xs font-semibold rounded-full bg-yellow-100 text-yellow-800">Suspended</span>,
      expired: <span className="px-2 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-800">Expired</span>
    }
    return badges[effectiveStatus] || <span className="px-2 py-1 text-xs font-semibold rounded-full bg-neutral-100 text-neutral-800">{effectiveStatus}</span>
  }

  const apiBase = getApiBaseUrlNoSuffix()
  const logoUrl = (tenant) => {
    const path = tenant?.logoPath || tenant?.logo
    if (!path) return null
    if (path.startsWith('http')) return path
    // Backend may return "logo_xxx.png" or "/uploads/logo_xxx.png" – serve from /uploads/
    const normalized = path.startsWith('/') ? path : `/uploads/${path}`
    return `${apiBase}${normalized}`
  }

  const columns = [
    { key: 'select', label: '', mobile: 'leading' },
    { key: 'company', label: 'Company', mobile: 'title' },
    { key: 'clientId', label: 'Client ID', mobile: 'hidden', hideBelow: 'xl' },
    {
      key: 'name', mobile: 'hidden', hideBelow: '2xl', label: (
        <div className="flex flex-col">
          <span>Company Name</span>
          <span className="text-micro font-normal text-slate-500">English / Arabic</span>
        </div>
      )
    },
    { key: 'country', label: 'Country', mobile: 'hidden', hideBelow: '2xl' },
    { key: 'currency', label: 'Currency', mobile: 'hidden', hideBelow: '2xl' },
    { key: 'status', label: 'Status', mobile: 'trailingSub' },
    { key: 'plan', label: 'Plan', mobile: 'hidden', hideBelow: 'xl' },
    { key: 'lastActivity', label: 'Last Activity', mobile: 'meta', hideBelow: 'lg' },
    { key: 'userCount', label: 'Users', mobile: 'hidden', hideBelow: 'xl' },
    { key: 'invoiceCount', label: 'Invoices', mobile: 'hidden', hideBelow: 'xl' },
    { key: 'totalRevenue', label: 'Revenue', align: 'right', mobile: 'trailing' },
    { key: 'createdAt', label: 'Created', mobile: 'hidden', hideBelow: '2xl' },
    { key: 'actions', label: 'Actions', mobile: 'hidden' }
  ]

  const copyClientId = (e, id) => {
    e?.stopPropagation?.()
    copyText(String(id))
    toast.success('Client ID copied')
  }

  const tableData = tenants.map(tenant => ({
    ...tenant,
    name: (
      <div className="flex flex-col">
        <span className="text-sm font-medium text-neutral-900" title={tenant.name || tenant.companyNameEn || 'Unnamed Company'}>
          {(tenant.name && tenant.name.trim()) || (tenant.companyNameEn && tenant.companyNameEn.trim()) || 'Unnamed Company'}
        </span>
        {tenant.companyNameEn && tenant.companyNameEn.trim() && tenant.companyNameEn.trim() !== (tenant.name?.trim() || '') && (
          <span className="text-xs text-neutral-500 truncate max-w-[160px]" title={tenant.companyNameEn}>{tenant.companyNameEn}</span>
        )}
        {tenant.companyNameAr && tenant.companyNameAr.trim() && (
          <span className="text-xs text-slate-500 truncate max-w-[160px]" dir="rtl" title={tenant.companyNameAr}>{tenant.companyNameAr}</span>
        )}
        {tenant.sharedVatTenantCount > 1 && (
          <span className="text-xs text-warning-fg" title="Shared VAT registration is allowed. Each workspace retains its own data and reports.">
            Shared VAT TRN · {tenant.sharedVatTenantCount} workspaces
          </span>
        )}
      </div>
    ),
    select: (
      <input
        type="checkbox"
        checked={selectedIds.has(tenant.id)}
        onChange={() => toggleSelect(tenant.id)}
        onClick={(e) => e.stopPropagation()}
        className="rounded border-neutral-300"
      />
    ),
    clientId: (
      <div className="flex items-center gap-1">
        <code className="text-xs bg-neutral-100 px-2 py-1 rounded font-mono">{tenant.id}</code>
        <button type="button" onClick={(e) => copyClientId(e, tenant.id)} className="p-1 hover:bg-neutral-200 rounded" title="Copy">
          <Copy className="h-3.5 w-3.5 text-neutral-500" />
        </button>
      </div>
    ),
    company: (
      <div className="flex items-center gap-3">
        <div className="h-10 w-10 rounded-lg bg-neutral-100 flex items-center justify-center overflow-hidden flex-shrink-0">
          <TenantLogo src={logoUrl(tenant)} initial={(tenant.name || 'C').charAt(0).toUpperCase()} />
        </div>
        <div className="flex flex-col">
          <span className="font-medium text-neutral-900 truncate max-w-[140px]" title={tenant.name}>{tenant.name || '—'}</span>
          {tenant.companyNameEn && tenant.companyNameEn !== tenant.name && (
            <span className="text-xs text-neutral-500 truncate max-w-[160px]">{tenant.companyNameEn}</span>
          )}
          {tenant.companyNameAr && (
            <span className="text-xs text-slate-500 truncate max-w-[160px]" dir="rtl">{tenant.companyNameAr}</span>
          )}
          {tenant.sharedVatTenantCount > 1 && (
            <span className="text-xs text-warning-fg">Shared VAT TRN · {tenant.sharedVatTenantCount} workspaces</span>
          )}
        </div>
      </div>
    ),
    totalRevenue: formatCurrency(tenant.totalRevenue || 0),
    status: getStatusBadge(tenant.status, tenant.subscription?.status),
    plan: tenant.planName ? <span className="text-neutral-700">{tenant.planName}</span> : <span className="text-slate-500">—</span>,
    lastActivity: tenant.lastActivity
      ? new Date(tenant.lastActivity).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      : <span className="text-slate-500">—</span>,
    createdAt: new Date(tenant.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
    actions: (
      <div className="flex items-center space-x-2">
        <button
          onClick={() => {
            if (!tenant.loginUrl) {
              toast.error('This tenant has no login URL yet.')
              return
            }
            window.open(tenant.loginUrl, '_blank', 'noopener,noreferrer')
          }}
          className="p-1 text-slate-700 hover:bg-slate-100 rounded"
          title="Enter Workspace"
        >
          <LogIn className="h-4 w-4" />
        </button>
        <button
          onClick={() => navigate(`/superadmin/tenants/${tenant.id}`)}
          className="p-1 text-primary-600 hover:bg-primary-50 rounded"
          title="View Details"
        >
          <Eye className="h-4 w-4" />
        </button>
        {tenant.status?.toLowerCase() === 'suspended' ? (
          <button
            onClick={() => handleActivate(tenant.id)}
            className="p-1 text-success hover:bg-success-bg rounded"
            title="Activate"
          >
            <CheckCircle className="h-4 w-4" />
          </button>
        ) : (
          <button
            onClick={() => {
              setSelectedTenant(tenant)
              setShowSuspendModal(true)
            }}
            className="p-1 text-yellow-600 hover:bg-yellow-50 rounded"
            title="Suspend"
          >
            <Ban className="h-4 w-4" />
          </button>
        )}
        <button type="button" disabled={ownerSetupLoading} onClick={() => openOwnerSetup(tenant)}
          className="inline-flex min-h-11 items-center rounded px-2 text-xs font-medium text-primary-700 hover:bg-primary-50 disabled:opacity-50"
          title="Create a separate owner workspace using this company’s verified legal details">
          New owner
        </button>
        <button
          onClick={() => {
            setSelectedTenant(tenant)
            setShowDeleteModal(true)
          }}
          className="p-1 text-error hover:bg-error-bg rounded"
          title="Delete"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    )
  }))

  return (
    <div className="w-full">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[30px] xl:text-[34px]">Companies</h1>
          <p className="mt-0.5 text-[14px] text-neutral-500 md:text-[15px]">
            {directory ? (
              <>
                <span className="font-semibold tabular-nums text-neutral-900">{directory.total}</span> companies
                {(directory.statusCounts.Suspended ?? 0) > 0 && <button type="button" onClick={() => { setStatusFilter('Suspended'); setCurrentPage(1) }} className="font-medium text-error-fg hover:underline"> · {directory.statusCounts.Suspended} suspended</button>}
                {(directory.statusCounts.Expired ?? 0) > 0 && <button type="button" onClick={() => { setStatusFilter('Expired'); setCurrentPage(1) }} className="font-medium text-warning-fg hover:underline"> · {directory.statusCounts.Expired} expired</button>}
              </>
            ) : 'Manage and monitor all platform organizations'}
          </p>
        </div>
        <button
          onClick={() => { setSharedLegalSource(null); setLegalIdentityConfirmed(false); setCreateError(''); setShowCreateModal(true) }}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700"
        >
          <Plus className="h-4 w-4" />
          <span>Add company</span>
        </button>
      </div>

      {/* Summary */}
      <StatStrip
        className="mb-2"
        items={[
          { label: 'All companies', value: directory ? directory.total : totalCount },
          { label: 'Active', value: directory ? (directory.statusCounts.Active ?? 0) : tenants.filter(t => t.status === 'Active').length },
          { label: 'On trial', value: directory ? (directory.statusCounts.Trial ?? 0) : tenants.filter(t => t.status === 'Trial').length },
        ]}
      />
      {directory && (
        <p className="mb-4 text-xs text-neutral-500">
          Counts cover every company in this environment, whatever the filters or page{directory.asOf ? `, as of ${new Date(directory.asOf).toLocaleString()}` : ''}. Test and demo companies are included until marked.
        </p>
      )}

      {/* Filters */}
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <SearchField
          className="md:max-w-sm md:flex-1"
          placeholder="Search companies"
          value={searchTerm}
          onChange={(v) => { setSearchTerm(v); setCurrentPage(1) }}
        />
        <div className="flex min-w-0 items-center gap-2">
          <Segmented
            label="Status"
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v); setCurrentPage(1) }}
            options={[
              { value: '', label: 'All' },
              { value: 'Active', label: 'Active' },
              { value: 'Trial', label: 'Trial' },
              { value: 'Suspended', label: 'Suspended' },
              { value: 'Expired', label: 'Expired' },
            ]}
          />
          <button
            type="button"
            onClick={fetchTenants}
            aria-label="Refresh"
            title="Refresh"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.2)]"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Bulk actions bar */}
      {selectedIds.size > 0 && (
        <div className="mb-4 p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-medium text-slate-700">
            {selectedIds.size} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowBulkExtendModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-warning-fg text-white rounded-lg hover:bg-warning-fg text-sm font-medium"
            >
              <CalendarPlus className="h-4 w-4" />
              Extend trial
            </button>
            <button
              type="button"
              onClick={() => setShowBulkAnnouncementModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm font-medium"
            >
              <Megaphone className="h-4 w-4" />
              Send announcement
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-4 py-2 text-neutral-600 hover:bg-neutral-200 rounded-lg text-sm"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      {loading ? (
        <LoadingCard />
      ) : (
        <div>
          {tenants.length > 0 && (
            <div className="mb-2 px-1 text-sm text-neutral-600">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="text-slate-700 hover:underline"
              >
                {selectedIds.size === tenants.length ? 'Clear selection' : 'Select all on this page'}
              </button>
            </div>
          )}
          <ModernTable
            columns={columns}
            data={tableData}
            mobileCards
            mobileActions={(row) => (
              <button
                type="button"
                onClick={() => navigate(`/superadmin/tenants/${row.id}`)}
                aria-label={`Open ${row.name?.props ? 'company' : row.name || 'company'}`}
                className="flex h-10 w-10 items-center justify-center rounded-full text-neutral-400 hover:bg-black/[0.05]"
              >
                <ChevronRight className="h-5 w-5" aria-hidden />
              </button>
            )}
            currentPage={currentPage}
            totalPages={Math.ceil(totalCount / pageSize)}
            onPageChange={setCurrentPage}
          />
        </div>
      )}

      {/* Suspend Modal */}
      <Modal
        isOpen={showSuspendModal}
        onClose={() => {
          setShowSuspendModal(false)
          setSelectedTenant(null)
          setSuspendReason('')
        }}
        title="Suspend Company"
      >
        <div className="p-1">
          <div className="flex items-center space-x-3 text-neutral-800 mb-4 p-3 bg-white rounded-sm border border-neutral-200 ">
            <Ban className="h-6 w-6" />
            <p className="font-medium">You are about to suspend this company's access.</p>
          </div>

          <p className="text-neutral-600 mb-6">
            Are you sure you want to suspend <strong>{selectedTenant?.name}</strong>? All users in this company will lose access until reactivated.
          </p>

          <div className="space-y-2">
            <label className="block text-sm font-semibold text-neutral-700">
              Reason for Suspension
            </label>
            <textarea aria-label="Reason for Suspension"
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              className="w-full border border-neutral-300 rounded-lg p-3 focus:ring-2 focus:ring-warning-border focus:border-warning-border outline-none transition-all"
              rows={3}
              placeholder="e.g., Unpaid subscription, Violation of terms..."
            />
          </div>

          <div className="flex justify-end space-x-3 mt-8">
            <button
              onClick={() => {
                setShowSuspendModal(false)
                setSelectedTenant(null)
                setSuspendReason('')
              }}
              className="px-5 py-2.5 text-neutral-700 font-medium hover:bg-neutral-100 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <LoadingButton
              onClick={handleSuspend}
              className="px-5 py-2.5 bg-warning-fg text-white font-semibold rounded-lg hover:bg-warning-fg shadow-sm hover:shadow-sm transition-all"
            >
              Suspend Access
            </LoadingButton>
          </div>
        </div>
      </Modal>

      {/* Bulk: Extend trial */}
      <Modal
        isOpen={showBulkExtendModal}
        onClose={() => setShowBulkExtendModal(false)}
        title="Extend trial (bulk)"
      >
        <div className="p-1">
          <p className="text-neutral-600 mb-4">
            Extend trial end date for <strong>{selectedIds.size}</strong> selected companies.
          </p>
          <div className="space-y-2 mb-6">
            <label className="block text-sm font-semibold text-neutral-700">Days to add</label>
            <input aria-label="Days to add"
              type="number"
              min={1}
              max={365}
              value={bulkExtendDays}
              onChange={(e) => setBulkExtendDays(Number(e.target.value) || 7)}
              className="w-full border border-neutral-300 rounded-lg px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowBulkExtendModal(false)} className="px-4 py-2 text-neutral-700 hover:bg-neutral-100 rounded-lg">
              Cancel
            </button>
            <LoadingButton onClick={handleBulkExtendTrial} loading={bulkActionLoading} className="px-4 py-2 bg-warning-fg text-white rounded-lg hover:bg-warning-fg">
              Extend trial
            </LoadingButton>
          </div>
        </div>
      </Modal>

      {/* Bulk: Send announcement */}
      <Modal
        isOpen={showBulkAnnouncementModal}
        onClose={() => { setShowBulkAnnouncementModal(false); setBulkAnnouncementTitle(''); setBulkAnnouncementMessage('') }}
        title="Send announcement (bulk)"
      >
        <div className="p-1">
          <p className="text-neutral-600 mb-4">
            Create an in-app announcement for <strong>{selectedIds.size}</strong> selected companies. Users will see it in their Alerts.
          </p>
          <div className="space-y-2 mb-4">
            <label className="block text-sm font-semibold text-neutral-700">Title</label>
            <input aria-label="Platform announcement"
              type="text"
              value={bulkAnnouncementTitle}
              onChange={(e) => setBulkAnnouncementTitle(e.target.value)}
              placeholder="Platform announcement"
              className="w-full border border-neutral-300 rounded-lg px-3 py-2"
            />
          </div>
          <div className="space-y-2 mb-4">
            <label className="block text-sm font-semibold text-neutral-700">Message</label>
            <textarea aria-label="Message"
              value={bulkAnnouncementMessage}
              onChange={(e) => setBulkAnnouncementMessage(e.target.value)}
              placeholder="Optional message..."
              rows={3}
              className="w-full border border-neutral-300 rounded-lg px-3 py-2"
            />
          </div>
          <div className="space-y-2 mb-6">
            <label className="block text-sm font-semibold text-neutral-700">Severity</label>
            <select aria-label="Severity"
              value={bulkAnnouncementSeverity}
              onChange={(e) => setBulkAnnouncementSeverity(e.target.value)}
              className="w-full border border-neutral-300 rounded-lg px-3 py-2"
            >
              <option value="Info">Info</option>
              <option value="Warning">Warning</option>
              <option value="Error">Error</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setShowBulkAnnouncementModal(false); setBulkAnnouncementTitle(''); setBulkAnnouncementMessage('') }} className="px-4 py-2 text-neutral-700 hover:bg-neutral-100 rounded-lg">
              Cancel
            </button>
            <LoadingButton onClick={handleBulkAnnouncement} loading={bulkActionLoading} className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700">
              Send announcement
            </LoadingButton>
          </div>
        </div>
      </Modal>

      {/* Create Tenant Modal - REMAKEN */}
      <Modal
        isOpen={showCreateModal}
        onClose={() => {
          setShowCreateModal(false)
          setSharedLegalSource(null)
          setLegalIdentityConfirmed(false)
          setCreateError('')
          setCreateFormData({
            name: '',
            subdomain: '',
            companyNameEn: '',
            companyNameAr: '',
            email: '',
            phone: '',
            country: 'AE',
            currency: 'AED',
            vatNumber: '',
            address: '',
            status: 'Trial',
            trialDays: '14'
          })
        }}
        title={sharedLegalSource ? 'Create separate owner workspace' : 'Create New Company'}
        size="2xl"
        closeOnOverlayClick={false}
      >
        <form onSubmit={async (e) => {
          e.preventDefault()
          if (createLoading) return
          if (sharedLegalSource && !legalIdentityConfirmed) {
            setCreateError('Review and confirm the shared legal details before creating the workspace.')
            return
          }
          if (sharedLegalSource && createFormData.openingDataChoice !== 'Empty') {
            setCreateError('Choose an empty workspace, or complete the approved import review before creating it.')
            return
          }
          if (!createFormData.name.trim()) {
            setCreateError('Company name is required')
            return
          }
          if (!createFormData.email?.trim()) {
            setCreateError('Owner email is required for the invite.')
            return
          }
          if (sharedLegalSource && (!createFormData.ownerName?.trim() || !createFormData.phone?.trim())) {
            setCreateError('Enter the new owner’s name and contact phone.')
            return
          }
          if (!isValidTenantSlug(createFormData.subdomain.trim().toLowerCase())) {
            setCreateError('Enter a valid subdomain using lowercase letters, numbers, and hyphens.')
            return
          }
          try {
            setCreateError('')
            setCreateLoading(true)
            const response = await superAdminAPI.createTenant({
              ...createFormData,
              sharedLegalIdentityFromTenantId: sharedLegalSource?.id,
              expectedLegalIdentityFingerprint: sharedLegalSource?.legalIdentityFingerprint,
              confirmSharedLegalIdentity: !!sharedLegalSource && legalIdentityConfirmed,
              ownerName: createFormData.ownerName?.trim() || undefined,
              companyLicense: createFormData.companyLicense?.trim() || undefined,
              name: createFormData.name.trim(),
              subdomain: createFormData.subdomain.trim().toLowerCase(),
              companyNameEn: createFormData.companyNameEn?.trim() || undefined,
              companyNameAr: createFormData.companyNameAr?.trim() || undefined,
              email: createFormData.email?.trim() || undefined,
              phone: createFormData.phone?.trim() || undefined,
              vatNumber: createFormData.vatNumber?.trim() || undefined,
              address: createFormData.address?.trim() || undefined,
              trialDays: createFormData.status === 'Trial' ? Number(createFormData.trialDays) : undefined,
              trialEndDate: undefined, // Let backend handle via trialDays
              clientAppBaseUrl: typeof window !== 'undefined' ? window.location.origin : undefined // So credentials modal shows production login URL
            })

            const newId = response?.data?.tenant?.id ?? response?.data?.tenantId ?? response?.data?.id ?? response?.data?.Id ?? response?.data?.TenantId

            if (response.success && response.data?.clientCredentials) {
              setCredentialsData(response.data.clientCredentials)
              setCredentialsAcknowledged(false)
              setShowCreateModal(false)
              setCreateFormData({
                name: '',
                subdomain: '',
                companyNameEn: '',
                companyNameAr: '',
                email: '',
                phone: '',
                country: 'AE',
                currency: 'AED',
                vatNumber: '',
                address: '',
                status: 'Trial',
                trialDays: 14
              })
              if (newId != null) setCreatedTenantId(newId)
              setShowCredentialsModal(true)
              fetchTenants()
            } else if (response.success) {
              toast.success('Company created successfully')
              setShowCreateModal(false)
              setCreateFormData({
                name: '',
                subdomain: '',
                companyNameEn: '',
                companyNameAr: '',
                email: '',
                phone: '',
                country: 'AE',
                currency: 'AED',
                vatNumber: '',
                address: '',
                status: 'Trial',
                trialDays: 14
              })
              if (newId != null) {
                await new Promise(r => setTimeout(r, 400))
                navigate(`/superadmin/tenants/${newId}`)
              } else {
                fetchTenants()
              }
            } else {
              setCreateError(response.message || 'Failed to create company. Your setup details are preserved; try again.')
            }
          } catch (error) {
            setCreateError(error.response?.data?.message || 'Could not complete company setup. Your details are preserved; try again.')
          } finally {
            setCreateLoading(false)
          }
        }} className="space-y-6 px-1">

          {createError && <p id="company-create-error" ref={createErrorRef} role="alert" tabIndex={-1}
            className="rounded-sm border border-neutral-200 bg-white p-3 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-red-500">{createError}</p>}

          {sharedLegalSource && (
            <section className="rounded-lg border border-primary-200 bg-primary-50 p-4 text-sm">
              <p className="font-semibold text-neutral-900">Shared legal company: {sharedLegalSource.companyNameEn || sharedLegalSource.name}</p>
              <p className="mt-1 text-neutral-700">TRN: {sharedLegalSource.vatNumber} · Licence: {sharedLegalSource.companyLicense}</p>
              <p className="mt-2 text-neutral-700">The new owner gets a separate login, phone, stock, customers, invoices and balances. Select the opening data before creating this workspace.</p>
              <Select label="Opening data" required value={createFormData.openingDataChoice || ''}
                onChange={(e) => setCreateFormData({ ...createFormData, openingDataChoice: e.target.value })}>
                <option value="">Choose opening data</option>
                <option value="Empty">Empty workspace</option>
                <option value="Import">Approved import — review required</option>
              </Select>
              {createFormData.openingDataChoice === 'Import' && <p className="mt-2 text-neutral-700">Provisioning stays pending until the import source, opening balances and stock are reviewed.</p>}
              <label className="mt-3 flex min-h-11 items-center gap-2 font-medium">
                <input type="checkbox" className="h-4 w-4 shrink-0" checked={legalIdentityConfirmed} onChange={(e) => setLegalIdentityConfirmed(e.target.checked)} />
                I have verified this company name, TRN and licence for the new owner.
              </label>
            </section>
          )}

          {/* Section 1: Identity & Contact */}
          <div className="bg-slate-50 p-5 rounded-lg border border-slate-100 space-y-4">
            <div className="flex items-center space-x-2 text-primary-600 mb-2">
              <Building2 className="h-5 w-5" />
              <h3 className="font-bold text-slate-800">Primary Identity</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <Input
                label="Company Display Name"
                placeholder="e.g. Acme Corp"
                required
                value={createFormData.name}
                readOnly={!!sharedLegalSource}
                onChange={(e) => setCreateFormData({ ...createFormData, name: e.target.value })}
                className="bg-white"
              />
              <Input
                label="Owner Email Address"
                type="email"
                required
                placeholder="admin@company.com"
                value={createFormData.email}
                onChange={(e) => setCreateFormData({ ...createFormData, email: e.target.value })}
                className="bg-white"
              />
              <Input label="Owner Name" required={!!sharedLegalSource} value={createFormData.ownerName || ''}
                onChange={(e) => setCreateFormData({ ...createFormData, ownerName: e.target.value })} className="bg-white" />
              <div className="md:col-span-2">
                <Input
                  label="Client Subdomain"
                  placeholder="e.g. abc-traders"
                  required
                  value={createFormData.subdomain}
                  onChange={(e) => setCreateFormData({ ...createFormData, subdomain: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
                  onBlur={() => {
                    if (!createFormData.subdomain && createFormData.name) {
                      setCreateFormData({ ...createFormData, subdomain: suggestTenantSlug(createFormData.name) })
                    }
                  }}
                  className="bg-white"
                />
                <p className="mt-1 text-xs text-slate-500">
                  Login URL: https://{createFormData.subdomain || 'your-company'}.{(import.meta.env.VITE_BASE_DOMAIN || 'hexabill.company').replace(/^\./, '')}/login
                </p>
              </div>
              <div className="md:col-span-2">
                <Input
                  label="Contact Phone"
                  required={!!sharedLegalSource}
                  placeholder="+971 50 123 4567"
                  value={createFormData.phone}
                  onChange={(e) => setCreateFormData({ ...createFormData, phone: e.target.value })}
                  className="bg-white"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Legal & Business Details */}
          <div className="bg-slate-50 p-5 rounded-lg border border-slate-100 space-y-4">
            <div className="flex items-center space-x-2 text-primary-600 mb-2">
              <Filter className="h-5 w-5" />
              <h3 className="font-bold text-slate-800">Business Registration</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <Input
                label="Company Name (English)"
                placeholder="Acme Trading LLC"
                value={createFormData.companyNameEn}
                readOnly={!!sharedLegalSource}
                onChange={(e) => setCreateFormData({ ...createFormData, companyNameEn: e.target.value })}
                className="bg-white"
              />
              <Input
                label="Company Name (Arabic)"
                placeholder="شركة اكمي للتجارة"
                dir="rtl"
                value={createFormData.companyNameAr}
                readOnly={!!sharedLegalSource}
                onChange={(e) => setCreateFormData({ ...createFormData, companyNameAr: e.target.value })}
                className="bg-white"
              />
              <Input
                label="VAT Number"
                placeholder="100xxxxxxxxxxxx"
                value={createFormData.vatNumber}
                readOnly={!!sharedLegalSource}
                onChange={(e) => setCreateFormData({ ...createFormData, vatNumber: e.target.value })}
                className="bg-white"
              />
              <Input label="Trade Licence" value={createFormData.companyLicense || ''} readOnly={!!sharedLegalSource}
                onChange={(e) => setCreateFormData({ ...createFormData, companyLicense: e.target.value })} className="bg-white" />
              <Input
                label="Physical Address"
                placeholder="Street, City, Building"
                value={createFormData.address}
                onChange={(e) => setCreateFormData({ ...createFormData, address: e.target.value })}
                className="bg-white"
              />
            </div>
          </div>

          {/* Section 3: Configuration */}
          <div className="bg-slate-50 p-5 rounded-lg border border-slate-100 space-y-4">
            <div className="flex items-center space-x-2 text-primary-600 mb-2">
              <RefreshCw className="h-5 w-5" />
              <h3 className="font-bold text-slate-800">Localization & Plan</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <Select
                label="Operating Country"
                disabled={!!sharedLegalSource}
                value={createFormData.country}
                onChange={(e) => setCreateFormData({ ...createFormData, country: e.target.value })}
                className="bg-white"
              >
                <option value="AE">United Arab Emirates</option>
                <option value="SA">Saudi Arabia</option>
                <option value="KW">Kuwait</option>
                <option value="QA">Qatar</option>
                <option value="BH">Bahrain</option>
                <option value="OM">Oman</option>
              </Select>

              <Select
                label="Base Currency"
                disabled={!!sharedLegalSource}
                value={createFormData.currency}
                onChange={(e) => setCreateFormData({ ...createFormData, currency: e.target.value })}
                className="bg-white"
              >
                <option value="AED">AED - UAE Dirham</option>
                <option value="SAR">SAR - Saudi Riyal</option>
                <option value="KWD">KWD - Kuwaiti Dinar</option>
                <option value="QAR">QAR - Qatari Riyal</option>
                <option value="BHD">BHD - Bahraini Dinar</option>
                <option value="OMR">OMR - Omani Rial</option>
              </Select>

              <Select
                label="Account Status"
                value={createFormData.status}
                onChange={(e) => setCreateFormData({ ...createFormData, status: e.target.value })}
                className="bg-white"
              >
                <option value="Trial">Free Trial</option>
                <option value="Active">Active / Paid</option>
                <option value="Suspended">Suspended</option>
              </Select>

              {createFormData.status === 'Trial' && (
                <Input
                  label="Trial Duration (Days)"
                  type="number"
                  min="1"
                  value={createFormData.trialDays}
                  onChange={(e) => setCreateFormData({ ...createFormData, trialDays: e.target.value })}
                  className="bg-white"
                />
              )}
            </div>
          </div>

          {/* Action Footer */}
          <div className="flex justify-end space-x-3 pt-6 border-t mt-4">
            <button
              type="button"
              onClick={() => {
                setShowCreateModal(false)
                setSharedLegalSource(null)
                setLegalIdentityConfirmed(false)
                setCreateFormData({
                  name: '',
                  subdomain: '',
                  companyNameEn: '',
                  companyNameAr: '',
                  email: '',
                  phone: '',
                  country: 'AE',
                  currency: 'AED',
                  vatNumber: '',
                  address: '',
                  status: 'Trial',
                  trialDays: 14
                })
              }}
              className="px-6 py-3 border border-slate-300 text-slate-600 font-semibold rounded-lg hover:bg-slate-50 transition-colors"
            >
              Discard Changes
            </button>
            <LoadingButton
              type="submit"
              loading={createLoading}
              className="px-8 py-3 bg-primary-600 text-white font-bold rounded-lg transition-colors hover:bg-primary-700"
            >
              {sharedLegalSource ? 'Create owner workspace' : 'Create company'}
            </LoadingButton>
          </div>
        </form>
      </Modal>
      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={showDeleteModal}
        onClose={() => {
          setShowDeleteModal(false)
          setSelectedTenant(null)
        }}
        title="Delete Company"
        size="md"
      >
        <div className="p-1">
          <div className="flex items-center space-x-3 text-neutral-800 mb-4 bg-white p-4 rounded-sm border border-neutral-200 ">
            <AlertTriangle className="h-6 w-6" />
            <span className="font-bold">Permanent Deletion</span>
          </div>
          <p className="text-neutral-600 mb-6">
            Are you sure you want to delete <span className="font-bold text-neutral-900">{selectedTenant?.name}</span>?
            This will permanently remove all associated data, users, and records. This action cannot be reversed.
          </p>

          <div className="flex justify-end space-x-3 mt-8">
            <button
              onClick={() => {
                setShowDeleteModal(false)
                setSelectedTenant(null)
              }}
              className="px-5 py-2.5 text-neutral-500 font-medium hover:bg-neutral-100 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <LoadingButton
              onClick={handleDelete}
              loading={deleteLoading}
              className="px-5 py-2.5 bg-error text-white font-semibold rounded-lg hover:bg-red-700 shadow-sm transition-all"
            >
              Delete Permanently
            </LoadingButton>
          </div>
        </div>
      </Modal>

      {/* One-Time Credentials Modal - cannot be reopened */}
      <Modal
        isOpen={showCredentialsModal}
        onClose={() => { }}
        title="Company Credentials — Save Now"
        size="lg"
        closeOnOverlayClick={false}
        showCloseButton={false}
      >
        <div className="space-y-6 p-2">
          <p className="text-neutral-800 bg-white border border-neutral-200 rounded-sm p-4 text-sm font-medium">
            These credentials are shown only once. Save them before closing.
          </p>
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1">Login URL</label>
              <p className="font-mono text-sm bg-neutral-100 p-3 rounded border break-all">{credentialsData?.clientAppLink || '—'}</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1">Owner Email</label>
              <p className="font-mono text-sm bg-neutral-100 p-3 rounded border">{credentialsData?.email || '—'}</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1">One-time Invite Link</label>
              <p className="font-mono text-sm bg-neutral-100 p-3 rounded border break-all">{credentialsData?.inviteUrl || '—'}</p>
              <p className="text-xs text-neutral-500 mt-1">The owner opens this link on the tenant address and sets a permanent password. It expires after 48 hours and can only be used once.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const text = `Login URL: ${credentialsData?.clientAppLink || ''}\nOwner Email: ${credentialsData?.email || ''}\nInvite Link: ${credentialsData?.inviteUrl || ''}\n\nOpen the invite link, set your password, and sign in at your own address.`
                copyText(text).then(() => toast.success('Credentials copied to clipboard', { id: 'credentials-copy' })).catch(() => toast.error('Failed to copy to clipboard'))
              }}
              className="inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm font-medium"
            >
              <Copy className="h-4 w-4" />
              Copy All Credentials
            </button>
            <a
              href={`mailto:${credentialsData?.email || ''}?subject=${encodeURIComponent('Your HexaBill Company Login Credentials')}&body=${encodeURIComponent(
                `Your HexaBill company account has been created.\n\nOpen this invite link, set your password, and sign in at your own address:\n${credentialsData?.inviteUrl || ''}\n\nTenant login URL: ${credentialsData?.clientAppLink || ''}\nOwner email: ${credentialsData?.email || ''}\n\nThis invite expires after 48 hours and can only be used once.`
              )}`}
              className="inline-flex items-center gap-2 px-4 py-2 bg-success text-white rounded-lg hover:bg-emerald-700 text-sm font-medium no-underline"
            >
              Send via Email
            </a>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={credentialsAcknowledged}
              onChange={(e) => setCredentialsAcknowledged(e.target.checked)}
              className="rounded border-neutral-300"
            />
            <span className="text-sm text-neutral-700">I've saved these details</span>
          </label>
          <div className="flex justify-end pt-4 border-t">
            <button
              type="button"
              disabled={!credentialsAcknowledged}
              onClick={async () => {
                const tenantIdToOpen = createdTenantId
                setShowCredentialsModal(false)
                setCredentialsData(null)
                setCredentialsAcknowledged(false)
                setCreatedTenantId(null)
                if (tenantIdToOpen != null) {
                  await new Promise(r => setTimeout(r, 400))
                  navigate(`/superadmin/tenants/${tenantIdToOpen}`)
                } else {
                  fetchTenants()
                }
              }}
              className="px-5 py-2.5 bg-primary-600 text-white font-medium rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary-700"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

export default SuperAdminTenantsPage
