import { useState, useEffect } from 'react'
import RoutesSetupGuide from './RoutesSetupGuide'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Building2, Plus, ChevronRight, MapPin, Edit2, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { branchesAPI, routesAPI, adminAPI } from '../../services/index'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { useAuth } from '../../hooks/useAuth'
import Modal from '../../components/Modal'
import { Input } from '../../components/Form'
import ConfirmDangerModal from '../../components/ConfirmDangerModal'
import { isAdminOrOwner } from '../../utils/roles'
import { ModernTable, RowMenu, ListPage, ListToolbar, Segmented, FilterSelect } from '../../components/ui'

const BranchesPage = () => {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = searchParams.get('tab') === 'routes' ? 'routes' : 'branches'
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState(initialTab)
  const { branches: contextBranches, routes: contextRoutes, refresh: refreshBranchesRoutes } = useBranchesRoutes()

  const [branches, setBranches] = useState([])
  const [routes, setRoutes] = useState([])
  const [staffUsers, setStaffUsers] = useState([])
  const [loading, setLoading] = useState(true)

  // Modal states
  const [showBranchModal, setShowBranchModal] = useState(false)
  const [showRouteModal, setShowRouteModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingRoute, setEditingRoute] = useState(null) // { id, name, branchId, assignedStaffIds }
  const [routeToDelete, setRouteToDelete] = useState(null)

  // Filter state for routes
  const [routeBranchFilter, setRouteBranchFilter] = useState('')

  // Form states
  const [branchForm, setBranchForm] = useState({ name: '', address: '', assignedStaffIds: [] })
  const [routeForm, setRouteForm] = useState({ name: '', branchId: '', assignedStaffIds: [] })

  const canManage = isAdminOrOwner(user)

  useEffect(() => {
    // Update URL when tab changes
    setSearchParams({ tab: activeTab })
  }, [activeTab, setSearchParams])

  const fetchBranches = async () => {
    setBranches(contextBranches || [])
  }

  const fetchRoutes = async () => {
    const branchId = routeBranchFilter ? parseInt(routeBranchFilter, 10) : null
    const list = branchId
      ? (contextRoutes || []).filter(r => r.branchId === branchId)
      : (contextRoutes || [])
    setRoutes(list)
  }

  const fetchStaff = async () => {
    if (!canManage) return
    try {
      const res = await adminAPI.getUsers()
      if (res?.success && res?.data) {
        // adminAPI.getUsers returns { items: [], ... } or [] depending on backend
        const users = Array.isArray(res.data) ? res.data : (res.data.items || [])
        // Filter for Staff role if needed, or just show all users that can be assigned
        const staff = users.filter(u => u.role === 'Staff')
        setStaffUsers(staff)
      }
    } catch (err) {
      if (!err?.isConnectionBlocked) console.error('Fetch staff error:', err)
    }
  }

  // Initial load from context
  useEffect(() => {
    const loadData = async () => {
      setLoading(true)
      fetchBranches()
      fetchRoutes()
      await fetchStaff()
      setLoading(false)
    }
    loadData()
  }, [contextBranches, contextRoutes, routeBranchFilter])

  // Refetch routes when filter changes
  useEffect(() => {
    fetchRoutes()
  }, [routeBranchFilter, contextRoutes])

  const handleCreateBranch = async (e) => {
    e?.preventDefault()
    if (!branchForm.name?.trim()) {
      toast.error('Branch name is required')
      return
    }
    try {
      setSaving(true)
      const res = await branchesAPI.createBranch({
        name: branchForm.name.trim(),
        address: branchForm.address?.trim() || undefined,
        assignedStaffIds: branchForm.assignedStaffIds
      })
      if (res?.success) {
        toast.success('Branch created')
        window.dispatchEvent(new CustomEvent('dataUpdated'))
        setShowBranchModal(false)
        setBranchForm({ name: '', address: '', assignedStaffIds: [] })
        refreshBranchesRoutes()
      } else {
        toast.error(res?.message || 'Failed to create branch')
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create branch')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateRoute = async (e) => {
    e?.preventDefault()
    if (!routeForm.name?.trim()) {
      toast.error('Route name is required')
      return
    }
    const bid = routeForm.branchId ? parseInt(routeForm.branchId, 10) : null
    if (!bid) {
      toast.error('Please select a branch')
      return
    }
    try {
      setSaving(true)
      if (editingRoute) {
        const res = await routesAPI.updateRoute(editingRoute.id, {
          name: routeForm.name.trim(),
          branchId: bid,
          assignedStaffIds: routeForm.assignedStaffIds || []
        })
        if (res?.success) {
          toast.success('Route updated')
          window.dispatchEvent(new CustomEvent('dataUpdated'))
          setShowRouteModal(false)
          setEditingRoute(null)
          setRouteForm({ name: '', branchId: '', assignedStaffIds: [] })
          refreshBranchesRoutes()
        } else {
          toast.error(res?.message || 'Failed to update route')
        }
      } else {
        const res = await routesAPI.createRoute({
          name: routeForm.name.trim(),
          branchId: bid,
          assignedStaffIds: routeForm.assignedStaffIds
        })
        if (res?.success) {
          toast.success('Route created')
          window.dispatchEvent(new CustomEvent('dataUpdated'))
          setShowRouteModal(false)
          setRouteForm({ name: '', branchId: '', assignedStaffIds: [] })
          refreshBranchesRoutes()
        } else {
          toast.error(res?.message || 'Failed to create route')
        }
      }
    } catch (err) {
      toast.error(err.response?.data?.message || (editingRoute ? 'Failed to update route' : 'Failed to create route'))
    } finally {
      setSaving(false)
    }
  }

  const openEditRoute = (r) => {
    setEditingRoute(r)
    setRouteForm({
      name: r.name || '',
      branchId: String(r.branchId ?? ''),
      assignedStaffIds: Array.isArray(r.assignedStaffIds) ? [...r.assignedStaffIds] : []
    })
    setShowRouteModal(true)
  }

  const openAddRouteModal = () => {
    setEditingRoute(null)
    if (routeBranchFilter) setRouteForm(prev => ({ ...prev, name: '', branchId: routeBranchFilter, assignedStaffIds: [] }))
    else if (branches.length > 0) setRouteForm(prev => ({ ...prev, name: '', branchId: String(branches[0].id), assignedStaffIds: [] }))
    else setRouteForm({ name: '', branchId: '', assignedStaffIds: [] })
    setShowRouteModal(true)
  }

  const handleDeleteRoute = async () => {
    if (!routeToDelete) return
    try {
      const res = await routesAPI.deleteRoute(routeToDelete.id)
      if (res?.success !== false) {
        toast.success('Route deleted')
        window.dispatchEvent(new CustomEvent('dataUpdated'))
        setRouteToDelete(null)
        refreshBranchesRoutes()
      } else {
        toast.error(res?.message || 'Failed to delete route')
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete route')
      setRouteToDelete(null)
    }
  }

  const toggleBranchStaff = (staffId) => {
    setBranchForm(prev => {
      const exists = prev.assignedStaffIds.includes(staffId)
      return {
        ...prev,
        assignedStaffIds: exists
          ? prev.assignedStaffIds.filter(id => id !== staffId)
          : [...prev.assignedStaffIds, staffId]
      }
    })
  }

  const toggleRouteStaff = (staffId) => {
    setRouteForm(prev => {
      const exists = prev.assignedStaffIds.includes(staffId)
      return {
        ...prev,
        assignedStaffIds: exists
          ? prev.assignedStaffIds.filter(id => id !== staffId)
          : [...prev.assignedStaffIds, staffId]
      }
    })
  }

  if (loading && branches.length === 0 && routes.length === 0) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[200px]">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary-600 border-t-transparent" />
      </div>
    )
  }

  const branchColumns = [
    { key: 'name', label: 'Branch', mobile: 'title', render: (b) => (
      <div className="flex min-w-0 items-center gap-3">
        <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 md:flex" aria-hidden><Building2 className="h-4 w-4" strokeWidth={1.75} /></span>
        <div className="min-w-0">
          <div className="text-text-primary">{b.name}</div>
          {b.address && <div className="hidden text-[13px] text-neutral-500 md:block">{b.address}</div>}
        </div>
      </div>
    ) },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (b) => b.address || '' },
    { key: 'routeCount', label: 'Routes', align: 'right', mobile: 'trailingSub', render: (b) => { const n = b.routeCount || 0; return <span className="text-[13px] text-neutral-600 md:text-[14px]">{n}<span className="md:hidden"> route{n === 1 ? '' : 's'}</span></span> } },
    { key: 'go', label: '', mobile: 'hidden', render: () => <ChevronRight className="ms-auto h-4 w-4 text-neutral-400" aria-hidden /> },
  ]
  const routeMenu = (r) => [
    { label: 'Open route', icon: MapPin, onClick: () => navigate(`/routes/${r.id}`) },
    ...(canManage ? [
      { label: 'Edit route', icon: Edit2, onClick: () => openEditRoute(r) },
      { label: 'Delete route', icon: Trash2, danger: true, onClick: () => setRouteToDelete(r) },
    ] : []),
  ]
  const routeColumns = [
    { key: 'name', label: 'Route', mobile: 'title', render: (r) => <span className="text-text-primary">{r.name}</span> },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (r) => [r.branchName, `${r.customerCount ?? 0} customers`, `${r.staffCount ?? 0} staff`].filter(Boolean).join(' · ') },
    { key: 'branchName', label: 'Branch', mobile: 'hidden', render: (r) => <span className="text-neutral-600">{r.branchName ?? '—'}</span> },
    { key: 'customerCount', label: 'Customers', align: 'right', mobile: 'hidden', render: (r) => <span className="tabular-nums text-neutral-600">{r.customerCount ?? 0}</span> },
    { key: 'staffCount', label: 'Staff', align: 'right', mobile: 'hidden', render: (r) => <span className="tabular-nums text-neutral-600">{r.staffCount ?? 0}</span> },
  ]

  return (
    <div className="flex w-full min-w-0 flex-col">
      <ListPage
        title="Branches & Routes"
        count={activeTab === 'branches' ? `${branches.length} branch${branches.length === 1 ? '' : 'es'}` : `${routes.length} route${routes.length === 1 ? '' : 's'}`}
        actions={canManage ? (
          activeTab === 'branches' ? (
            <button type="button" onClick={() => setShowBranchModal(true)} className="btn btn-primary"><Plus className="h-4 w-4" aria-hidden />Add Branch</button>
          ) : (
            <button type="button" onClick={openAddRouteModal} className="btn btn-primary"><Plus className="h-4 w-4" aria-hidden />Add Route</button>
          )
        ) : null}
        toolbar={(
          <ListToolbar
            tabs={<Segmented label="Branches or routes" value={activeTab} onChange={setActiveTab} options={[{ value: 'branches', label: 'Branches', count: branches.length }, { value: 'routes', label: 'Routes', count: routes.length }]} />}
            filters={activeTab === 'routes' && branches.length > 1 ? (
              <FilterSelect label="Filter by Branch" value={String(routeBranchFilter || '')} onChange={setRouteBranchFilter} options={[{ value: '', label: 'All branches' }, ...branches.map((b) => ({ value: String(b.id), label: b.name }))]} />
            ) : null}
          />
        )}
      >
        {activeTab === 'branches' && (branches.length === 0 ? (
          <RoutesSetupGuide branchCount={0} routeCount={routes.length} canManage={canManage} onAddBranch={() => setShowBranchModal(true)} />
        ) : (
          <ModernTable mobileCards caption="Branches" data={branches} columns={branchColumns} onRowClick={(b) => navigate(`/branches/${b.id}`)} />
        ))}
        {activeTab === 'routes' && (routes.length === 0 ? (
          <RoutesSetupGuide branchCount={branches.length} routeCount={0} canManage={canManage} onAddBranch={() => setShowBranchModal(true)} onAddRoute={openAddRouteModal} />
        ) : (
          <ModernTable
            mobileCards
            caption="Routes"
            data={routes}
            columns={routeColumns}
            onRowClick={(r) => navigate(`/routes/${r.id}`)}
            actions={(r) => <RowMenu label={`Actions for ${r.name}`} items={routeMenu(r)} />}
            mobileActions={(r) => <RowMenu label={`Actions for ${r.name}`} items={routeMenu(r)} />}
          />
        ))}
      </ListPage>

      {/* Add Branch Modal */}
      {showBranchModal && (
        <Modal
          isOpen={true}
          title="Add Branch"
          onClose={() => !saving && setShowBranchModal(false)}
        >
          <form onSubmit={handleCreateBranch} className="space-y-4">
            <Input
              label="Branch name"
              value={branchForm.name}
              onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
              required
              placeholder="e.g. Main Warehouse"
            />
            <Input
              label="Address (optional)"
              value={branchForm.address}
              onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
              placeholder="Full address"
            />

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-2">Assign Staff</label>
              <div className="border border-neutral-300 rounded-lg max-h-48 overflow-y-auto p-2 bg-neutral-50">
                {staffUsers.length === 0 ? (
                  <p className="text-sm text-neutral-500 text-center py-2">No staff users found.</p>
                ) : (
                  <div className="space-y-2">
                    {staffUsers.map(staff => (
                      <label key={staff.id} className="flex items-center gap-2 cursor-pointer hover:bg-white p-1 rounded transition">
                        <input
                          type="checkbox"
                          checked={branchForm.assignedStaffIds.includes(staff.id)}
                          onChange={() => toggleBranchStaff(staff.id)}
                          className="rounded border-neutral-300 text-primary-600 focus:ring-primary-500"
                        />
                        <div>
                          <p className="text-sm font-medium text-neutral-900">{staff.name}</p>
                          <p className="text-xs text-neutral-500">{staff.email}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowBranchModal(false)} className="btn btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="btn btn-primary disabled:opacity-50">
                {saving ? 'Saving...' : 'Create Branch'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Delete Route confirmation */}
      <ConfirmDangerModal
        isOpen={!!routeToDelete}
        onClose={() => setRouteToDelete(null)}
        onConfirm={handleDeleteRoute}
        title="Delete route"
        message={routeToDelete ? `Delete route "${routeToDelete.name}"? Customers and staff will be unassigned. This cannot be undone.` : ''}
        confirmLabel="Delete route"
      />

      {/* Add / Edit Route Modal */}
      {showRouteModal && (
        <Modal
          isOpen={true}
          title={editingRoute ? 'Edit Route' : 'Add Route'}
          onClose={() => { if (!saving) { setShowRouteModal(false); setEditingRoute(null); setRouteForm({ name: '', branchId: '', assignedStaffIds: [] }) } }}
        >
          <form onSubmit={handleCreateRoute} className="space-y-4">
            <Input
              label="Route name"
              value={routeForm.name}
              onChange={(e) => setRouteForm({ ...routeForm, name: e.target.value })}
              required
              placeholder="e.g. North Route"
            />
            <div className="space-y-1">
              <label className="block text-sm font-medium text-neutral-700">Branch</label>
              <select aria-label="branch"
                value={routeForm.branchId}
                onChange={(e) => setRouteForm({ ...routeForm, branchId: e.target.value })}
                required
                className="block w-full px-3 py-2 bg-white border border-neutral-300 rounded-lg shadow-sm focus:ring-primary-500 focus:border-primary-500 sm:text-sm"
              >
                <option value="">Select branch</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-2">Assign Staff</label>
              <div className="border border-neutral-300 rounded-lg max-h-48 overflow-y-auto p-2 bg-neutral-50">
                {staffUsers.length === 0 ? (
                  <p className="text-sm text-neutral-500 text-center py-2">No staff users found.</p>
                ) : (
                  <div className="space-y-2">
                    {staffUsers.map(staff => (
                      <label key={staff.id} className="flex items-center gap-2 cursor-pointer hover:bg-white p-1 rounded transition">
                        <input
                          type="checkbox"
                          checked={routeForm.assignedStaffIds.includes(staff.id)}
                          onChange={() => toggleRouteStaff(staff.id)}
                          className="rounded border-neutral-300 text-primary-600 focus:ring-primary-500"
                        />
                        <div>
                          <p className="text-sm font-medium text-neutral-900">{staff.name}</p>
                          <p className="text-xs text-neutral-500">{staff.email}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setShowRouteModal(false); setEditingRoute(null); setRouteForm({ name: '', branchId: '', assignedStaffIds: [] }) }} className="btn btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="btn btn-primary disabled:opacity-50">
                {saving ? 'Saving...' : (editingRoute ? 'Update Route' : 'Create Route')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}

export default BranchesPage

