import { useState, useEffect } from 'react'
import { useForm } from 'react-hook-form'
import {
  Plus,
  Search,
  Edit,
  Trash2,
  UserPlus,
  Shield,
  ShieldAlert,
  User,
  Users,
  Mail,
  Phone,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  DollarSign,
  TrendingDown,
  ShoppingCart,
  TrendingUp,
  BookOpen,
  Wallet,
  BarChart3,
  Activity,
  Package,
  Zap,
  FileText,
  Copy,
  Monitor,
  Power
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { LoadingCard } from '../../components/Loading'
import Modal from '../../components/Modal'
import { ModernTable, Badge, RowMenu, OverflowMenu, ListPage, ListToolbar, SearchField, StatStrip } from '../../components/ui'
import ConfirmDangerModal from '../../components/ConfirmDangerModal'
import { adminAPI } from '../../services'
import { loadUserActivity } from '../../utils/userActivity'
import toast from 'react-hot-toast'
import { isAdminOrOwner, isOwner, getRoleDisplayName } from '../../utils/roles'  // CRITICAL: Multi-tenant role checking
import { validateEmail } from '../../utils/validation'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { describeAppActivity, JOB_TITLE_SUGGESTIONS } from '../../utils/appActivity'
import StaffActivityPanel from './StaffActivityPanel'
import { copyText } from '../../utils/clipboard.js'

/** P1-02: whether the account may sign in. Not presence, not attendance. */
function AccountBadge ({ enabled, compact = false }) {
  const label = compact ? (enabled ? 'Enabled' : 'Disabled') : (enabled ? 'Account enabled' : 'Sign-in disabled')
  return (
    <span
      title={enabled ? 'Can sign in' : 'Cannot sign in until re-enabled'}
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${enabled ? 'bg-success-bg text-success-fg' : 'bg-neutral-200 text-neutral-700'}`}
    >
      {label}
    </span>
  )
}

/** P1-02: display-only job title. It never changes what the person can do; Role does. */
function JobTitleField ({ register }) {
  return (
    <div>
      <label className="block text-sm font-medium text-neutral-700 mb-0.5" htmlFor="job-title-input">Job title (optional)</label>
      <input
        id="job-title-input"
        type="text"
        maxLength={60}
        list="job-title-suggestions"
        placeholder="e.g. Cashier"
        {...register('jobTitle')}
        className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
      />
      <datalist id="job-title-suggestions">
        {JOB_TITLE_SUGGESTIONS.map(t => <option key={t} value={t} />)}
      </datalist>
      <p className="text-xs text-neutral-500 mt-0.5">Shown on screens only. Access is set by Role.</p>
    </div>
  )
}

const DASHBOARD_ITEMS = [
  { id: 'salesToday', label: 'Sales Today Card', icon: DollarSign, color: 'text-success-fg', bg: 'bg-success-bg' },
  { id: 'expensesToday', label: 'Expenses Today Card', icon: TrendingDown, color: 'text-error-fg', bg: 'bg-error-bg' },
  { id: 'purchasesToday', label: 'Purchases Today Card', icon: ShoppingCart, color: 'text-slate-700', bg: 'bg-slate-50' },
  { id: 'salesLedger', label: 'Sales Ledger Link', icon: BookOpen, color: 'text-slate-700', bg: 'bg-slate-50' },
  { id: 'expenses', label: 'Expenses Link', icon: Wallet, color: 'text-slate-700', bg: 'bg-slate-50' },
  { id: 'salesTrend', label: 'Sales Trend Chart', icon: BarChart3, color: 'text-success-fg', bg: 'bg-success-bg' },
  { id: 'quickStats', label: 'Quick Stats Summary', icon: Activity, color: 'text-cyan-600', bg: 'bg-cyan-50' },
  { id: 'lowStockAlert', label: 'Low Stock Alerts', icon: Package, color: 'text-yellow-600', bg: 'bg-yellow-50' },
  { id: 'quickActions', label: 'Quick Actions', icon: Zap, color: 'text-warning-fg', bg: 'bg-warning-bg' },
  { id: 'pendingBills', label: 'Pending Bills Table', icon: FileText, color: 'text-neutral-900', bg: 'bg-rose-50' }
]

// Page-level access permissions (can be toggled for staff)
const PAGE_ACCESS_ITEMS = [
  { id: 'pos', label: 'POS / Billing', icon: ShoppingCart, color: 'text-primary-600', bg: 'bg-primary-50' },
  { id: 'invoices', label: 'Invoices', icon: FileText, color: 'text-slate-700', bg: 'bg-slate-50' },
  { id: 'products', label: 'Products', icon: Package, color: 'text-success-fg', bg: 'bg-success-bg' },
  { id: 'customers', label: 'Customers', icon: Users, color: 'text-slate-700', bg: 'bg-slate-50' },
  { id: 'expenses', label: 'Expenses', icon: Wallet, color: 'text-error-fg', bg: 'bg-error-bg' },
  { id: 'reports', label: 'Reports', icon: BarChart3, color: 'text-success-fg', bg: 'bg-success-bg' }
]

const DashboardAccessControl = ({ selectedPermissions, onToggle, onSelectAll, onClearAll }) => (
  <div className="bg-primary-50/50 rounded-lg p-3 border border-primary-100">
    <div className="flex items-center justify-between mb-3">
      <h3 className="text-sm font-semibold text-primary-900 flex items-center">
        <Shield className="h-4 w-4 mr-1.5" />
        Dashboard access
      </h3>
      <div className="flex space-x-2">
        <button type="button" onClick={onSelectAll} className="text-xs font-medium text-primary-600 hover:text-primary-800">All</button>
        <span className="text-primary-200">|</span>
        <button type="button" onClick={onClearAll} className="text-xs font-medium text-primary-600 hover:text-primary-800">None</button>
      </div>
    </div>
    <div className="mb-3 p-3 bg-warning-bg border border-warning-border rounded-lg flex items-start text-xs text-warning-fg">
      <ShieldAlert className="h-4 w-4 text-warning-fg mr-2 flex-shrink-0 mt-0.5" />
      <div>
        <strong>Restricted Metrics:</strong> "Profit Today" card is locked — visible to Admin & Owner only.
        Staff members can never see profit data, even if assigned all other permissions.
      </div>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
      {DASHBOARD_ITEMS.map(item => {
        const Icon = item.icon
        const isSelected = selectedPermissions.includes(item.id)
        return (
          <label
            key={item.id}
            className={`flex items-center p-2 rounded-lg cursor-pointer transition-all border ${isSelected
 ? 'bg-white border-primary-200 shadow-sm ring-1 ring-primary-100'
 : 'bg-white/40 border-transparent opacity-70 hover:bg-white hover:opacity-100'
              }`}
          >
            <div className="relative flex items-center w-full">
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onToggle(item.id)}
                className="h-4 w-4 text-primary-600 focus:ring-primary-500 border-neutral-300 rounded transition-all cursor-pointer"
              />
              <div className={`ml-3 p-1.5 rounded-md ${item.bg}`}>
                <Icon className={`h-3.5 w-3.5 ${item.color}`} />
              </div>
              <div className="ml-2 flex flex-col">
                <span className="text-xs font-medium text-neutral-700">{item.label}</span>
                {item.note && <span className="text-xs text-neutral-500 italic font-normal leading-none">{item.note}</span>}
              </div>
            </div>
          </label>
        )
      })}
    </div>
  </div>
)

const PageAccessControl = ({ selectedPageAccess, onToggle, onSelectAll, onClearAll }) => (
  <div className="bg-slate-50/50 rounded-lg p-3 border border-slate-200">
    <div className="flex items-center justify-between mb-3">
      <h3 className="text-sm font-semibold text-slate-700 flex items-center">
        <Shield className="h-4 w-4 mr-1.5" />
        Page access
      </h3>
      <div className="flex space-x-2">
        <button type="button" onClick={onSelectAll} className="text-xs font-medium text-slate-700 hover:text-slate-700">All</button>
        <span className="text-slate-400" aria-hidden>|</span>
        <button type="button" onClick={onClearAll} className="text-xs font-medium text-slate-700 hover:text-slate-700">None</button>
      </div>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
      {PAGE_ACCESS_ITEMS.map(item => {
        const Icon = item.icon
        const isSelected = selectedPageAccess.includes(item.id)
        return (
          <label key={item.id} className={`flex items-center p-2 rounded-lg cursor-pointer transition-all border ${isSelected ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/40 border-transparent opacity-70 hover:bg-white hover:opacity-100'}`}>
            <input type="checkbox" checked={isSelected} onChange={() => onToggle(item.id)} className="h-4 w-4 text-slate-700 focus:ring-slate-200 border-neutral-300 rounded cursor-pointer" />
            <div className={`ml-3 p-1.5 rounded-md ${item.bg}`}><Icon className={`h-3.5 w-3.5 ${item.color}`} /></div>
            <span className="ml-2 text-xs font-medium text-neutral-700">{item.label}</span>
          </label>
        )
      })}
    </div>
  </div>
)

// One-line summary of a user's branch/route assignment for table rows (full list in the tooltip).
const AssignedSummary = ({ branchNames, routeNames, emptyLabel }) => {
  if (branchNames.length === 0 && routeNames.length === 0) return emptyLabel
  const text = [
    branchNames.length ? `Branches: ${branchNames.join(', ')}` : null,
    routeNames.length ? `Routes: ${routeNames.join(', ')}` : null,
  ].filter(Boolean).join(' · ')
  return <span className="block truncate text-xs text-neutral-600" title={text}>{text}</span>
}

const UserAssignments = ({ branches, routes, assignedBranches, assignedRoutes, setAssignedBranches, setAssignedRoutes }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
    <div className="bg-white p-3 rounded-lg border border-neutral-200">
      <h3 className="font-semibold text-neutral-900 mb-2 flex items-center">
        <span className="w-2 h-2 rounded-full bg-primary-500 mr-2"></span>
        Assigned Branches
      </h3>
      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
        {branches.length === 0 ? (
          <p className="text-sm text-neutral-500 italic">No branches found.</p>
        ) : (
          branches.map(branch => (
            <label key={branch.id} className="flex items-center space-x-2 p-1 hover:bg-neutral-50 rounded cursor-pointer">
              <input
                type="checkbox"
                checked={assignedBranches.includes(branch.id)}
                onChange={(e) => {
                  if (e.target.checked) setAssignedBranches([...assignedBranches, branch.id])
                  else setAssignedBranches(assignedBranches.filter(id => id !== branch.id))
                }}
                className="rounded border-neutral-300 text-primary-600 focus:ring-primary-500"
              />
              <span className="text-sm text-neutral-700">{branch.name}</span>
            </label>
          ))
        )}
      </div>
    </div>

    <div className="bg-white p-3 rounded-lg border border-neutral-200">
      <h3 className="font-semibold text-neutral-900 mb-2 flex items-center">
        <span className="w-2 h-2 rounded-full bg-primary-600 mr-2"></span>
        Assigned Routes
      </h3>
      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
        {routes.length === 0 ? (
          <p className="text-sm text-neutral-500 italic">No routes found.</p>
        ) : (
          routes.map(route => (
            <label key={route.id} className="flex items-center space-x-2 p-1 hover:bg-neutral-50 rounded cursor-pointer">
              <input
                type="checkbox"
                checked={assignedRoutes.includes(route.id)}
                onChange={(e) => {
                  if (e.target.checked) setAssignedRoutes([...assignedRoutes, route.id])
                  else setAssignedRoutes(assignedRoutes.filter(id => id !== route.id))
                }}
                className="rounded border-neutral-300 text-slate-700 focus:ring-slate-200"
              />
              <div className="flex flex-col">
                <span className="text-sm text-neutral-700">{route.name}</span>
                <span className="text-xs text-neutral-500">{branches.find(b => b.id === route.branchId)?.name}</span>
              </div>
            </label>
          ))
        )}
      </div>
    </div>
  </div>
)

const UsersPage = () => {
  const { user: currentUser, updateUser } = useAuth()
  const { branches, routes } = useBranchesRoutes()
  const [loading, setLoading] = useState(true)
  const [users, setUsers] = useState([])
  const [filteredUsers, setFilteredUsers] = useState([])
  const [searchTerm, setSearchTerm] = useState('')
  const [showAddModal, setShowAddModal] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [showPasswordModal, setShowPasswordModal] = useState(false)
  const [showCredentialsModal, setShowCredentialsModal] = useState(false)
  const [createdCredentials, setCreatedCredentials] = useState(null)
  const [selectedUser, setSelectedUser] = useState(null)
  const [loadingAction, setLoadingAction] = useState(false)
  const [showActivityModal, setShowActivityModal] = useState(false)
  const [activityUser, setActivityUser] = useState(null)
  const [activityLogs, setActivityLogs] = useState([])
  const [activityLoading, setActivityLoading] = useState(false)
  const [activityError, setActivityError] = useState('')
  const [showSessionsModal, setShowSessionsModal] = useState(false)
  const [userToDelete, setUserToDelete] = useState(null)
  const [userToToggle, setUserToToggle] = useState(null)
  const [sessions, setSessions] = useState([])
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [sessionsError, setSessionsError] = useState('')

  // One opener for the desktop and the phone Activity buttons, so both keep failed and empty apart.
  const openActivity = (user) => {
    setActivityUser(user)
    setShowActivityModal(true)
    setActivityLogs([])
    setActivityError('')
    setActivityLoading(true)
    loadUserActivity(() => adminAPI.getUserActivity(user.id)).then((result) => {
      setActivityLogs(result.logs)
      setActivityError(result.status === 'error' ? result.message : '')
    }).finally(() => setActivityLoading(false))
  }

  const [userModalTab, setUserModalTab] = useState('details') // 'details' | 'access' | 'assignments'
  const [assignedBranches, setAssignedBranches] = useState([])
  const [assignedRoutes, setAssignedRoutes] = useState([])

  // Dashboard permissions state
  const [selectedPermissions, setSelectedPermissions] = useState(
    DASHBOARD_ITEMS.map(i => i.id) // Default all on
  )

  // Page access state (which pages Staff can open)
  const [selectedPageAccess, setSelectedPageAccess] = useState(
    PAGE_ACCESS_ITEMS.map(i => i.id) // Default all
  )

  const togglePermission = (id) => {
    setSelectedPermissions(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]
    )
  }

  const selectAllPermissions = () => {
    setSelectedPermissions(DASHBOARD_ITEMS.map(i => i.id))
  }

  const clearAllPermissions = () => {
    setSelectedPermissions([])
  }

  const togglePageAccess = (id) => {
    setSelectedPageAccess(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]
    )
  }
  const selectAllPageAccess = () => setSelectedPageAccess(PAGE_ACCESS_ITEMS.map(i => i.id))
  const clearAllPageAccess = () => setSelectedPageAccess([])

  const openAddModal = () => {
    setUserModalTab('details')
    resetAdd()
    setSelectedPermissions(DASHBOARD_ITEMS.map(i => i.id))
    setSelectedPageAccess(PAGE_ACCESS_ITEMS.map(i => i.id))
    setAssignedBranches([])
    setAssignedRoutes([])
    setShowAddModal(true)
  }

  const {
    register: registerAdd,
    handleSubmit: handleSubmitAdd,
    reset: resetAdd,
    watch: watchAdd,
    formState: { errors: errorsAdd }
  } = useForm()
  const addFormRole = watchAdd('role')
  const addFormPassword = watchAdd('password') ?? ''

  const getPasswordStrength = (pwd) => {
    if (!pwd || pwd.length === 0) return { score: 0, label: '', color: 'bg-neutral-200' }
    const weakList = ['123456', '12345678', '1234', 'password', 'qwerty', 'abc123', 'admin', 'letmein']
    if (weakList.some(w => pwd.toLowerCase().includes(w)) || pwd.length < 6) return { score: 1, label: 'Too weak', color: 'bg-red-500' }
    let score = 0
    if (pwd.length >= 8) score++
    if (pwd.length >= 10) score++
    if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) score++
    if (/\d/.test(pwd)) score++
    if (/[^a-zA-Z0-9]/.test(pwd)) score++
    if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-red-500' }
    if (score <= 3) return { score: 3, label: 'Fair', color: 'bg-warning-fg' }
    if (score <= 4) return { score: 4, label: 'Good', color: 'bg-lime-500' }
    return { score: 5, label: 'Strong', color: 'bg-success' }
  }
  const passwordStrength = getPasswordStrength(addFormPassword)

  const {
    register: registerEdit,
    handleSubmit: handleSubmitEdit,
    reset: resetEdit,
    formState: { errors: errorsEdit },
    setValue: setEditValue
  } = useForm()

  const {
    register: registerPassword,
    handleSubmit: handleSubmitPassword,
    reset: resetPassword,
    formState: { errors: errorsPassword }
  } = useForm()

  useEffect(() => {
    if (isAdminOrOwner(currentUser)) {
      fetchUsers()
    }
  }, [])

  useEffect(() => {
    filterUsers()
  }, [users, searchTerm])

  const fetchUsers = async () => {
    try {
      setLoading(true)
      const response = await adminAPI.getUsers()
      if (response?.success && response?.data) {
        setUsers(response.data.items || [])
      } else {
        setUsers([])
      }
    } catch (error) {
      console.error('Error loading users:', error)
      toast.error('Failed to load users')
      setUsers([])
    } finally {
      setLoading(false)
    }
  }

  const filterUsers = () => {
    if (!searchTerm) {
      setFilteredUsers(users)
      return
    }

    const filtered = users.filter(user =>
      user.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      user.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      user.role?.toLowerCase().includes(searchTerm.toLowerCase())
    )
    setFilteredUsers(filtered)
  }

  // Helper function to filter out profitToday permission (never assignable to staff)
  const filterProfitPermission = (permissions, role) => {
    const filtered = permissions.filter(p => p.trim() !== 'profitToday')
    // Warn if profitToday was attempted to be assigned
    if (permissions.includes('profitToday') && role?.toLowerCase() === 'staff') {
      console.warn('Attempted to assign profitToday permission to staff - filtered out')
    }
    return filtered
  }

  const handleCreateUser = async (data) => {
    try {
      setLoadingAction(true)
      // Filter out profitToday - never assignable to staff
      const cleanPermissions = filterProfitPermission(selectedPermissions, data.role)
      const payload = {
        ...data,
        dashboardPermissions: cleanPermissions.join(','),
        pageAccess: selectedPageAccess.join(','),
        assignedBranchIds: assignedBranches,
        assignedRouteIds: assignedRoutes
      }
      const response = await adminAPI.createUser(payload)
      if (response?.success) {
        setShowAddModal(false)
        resetAdd()
        fetchUsers()
        setCreatedCredentials({ email: data.email, password: data.password || '' })
        setShowCredentialsModal(true)
        toast.success('User created. Copy credentials below.')
      } else {
        toast.error(response?.message || 'Failed to create user')
      }
    } catch (error) {
      console.error('Error creating user:', error)
      toast.error(error?.response?.data?.message || 'Failed to create user')
    } finally {
      setLoadingAction(false)
    }
  }

  const handleUpdateUser = async (data) => {
    if (!data.name?.trim()) {
      toast.error('Name is required')
      return
    }
    const validRoles = ['Owner', 'Admin', 'Staff']
    if (data.role && !validRoles.includes(data.role)) {
      toast.error('Role must be Owner, Admin, or Staff')
      return
    }
    try {
      setLoadingAction(true)
      // Filter out profitToday - never assignable to staff
      const cleanPermissions = filterProfitPermission(selectedPermissions, data.role || selectedUser?.role)
      const payload = {
        ...data,
        dashboardPermissions: cleanPermissions.join(','),
        pageAccess: selectedPageAccess.join(','),
        assignedBranchIds: assignedBranches,
        assignedRouteIds: assignedRoutes
      }
      const response = await adminAPI.updateUser(selectedUser.id, payload)
      if (response?.success) {
        toast.success('User updated successfully!')
        // If updating self, update local state immediately
        if (selectedUser.id === currentUser?.id || selectedUser.id === currentUser?.UserId) {
          updateUser({ dashboardPermissions: payload.dashboardPermissions })
        }
        setShowEditModal(false)
        resetEdit()
        setSelectedUser(null)
        fetchUsers()
      } else {
        toast.error(response?.message || 'Failed to update user')
      }
    } catch (error) {
      console.error('Error updating user:', error)
      const msg = error?.response?.data?.message || error?.response?.data?.errors?.[0] || 'Failed to update user'
      toast.error(msg)
    } finally {
      setLoadingAction(false)
    }
  }

  const handleDeleteUser = (user) => {
    setUserToDelete(user)
  }

  // P1-02: disable / re-enable sign-in. The server refuses self, the last Owner, and Admin-vs-Owner.
  const performStatusChange = () => {
    if (!userToToggle) return
    const user = userToToggle
    const enable = user.isActive === false
    setUserToToggle(null)
    setLoadingAction(true)
    adminAPI.setUserStatus(user.id, enable)
      .then((res) => {
        if (res?.success) {
          toast.success(enable ? `${user.name} can sign in again` : `${user.name} is disabled and signed out`)
          fetchUsers()
        } else {
          toast.error(res?.message || 'Could not change sign-in')
        }
      })
      .catch((err) => {
        if (!err?._handledByInterceptor) toast.error(err?.response?.data?.message || 'Could not change sign-in')
      })
      .finally(() => setLoadingAction(false))
  }

  const canChangeStatus = (user) =>
    user.id !== currentUser?.id && (isOwner(currentUser) || user.role?.toLowerCase() !== 'owner')

  const performDeleteUser = () => {
    if (!userToDelete) return
    const user = userToDelete
    setUserToDelete(null)
    setLoadingAction(true)
    adminAPI.deleteUser(user.id)
      .then((res) => {
        if (res?.success) {
          toast.success('User deleted')
          fetchUsers()
        } else {
          toast.error(res?.message || 'Failed to delete user')
        }
      })
      .catch((err) => {
        if (!err?._handledByInterceptor) {
          toast.error(err?.response?.data?.message || 'Cannot delete: user may have associated records')
        }
      })
      .finally(() => setLoadingAction(false))
  }

  const handleResetPassword = async (data) => {
    try {
      setLoadingAction(true)
      const response = await adminAPI.resetPassword(selectedUser.id, data)
      if (response?.success) {
        toast.success('Password reset successfully!')
        setShowPasswordModal(false)
        resetPassword()
        setSelectedUser(null)
      } else {
        toast.error(response?.message || 'Failed to reset password')
      }
    } catch (error) {
      console.error('Error resetting password:', error)
      toast.error(error?.response?.data?.message || 'Failed to reset password')
    } finally {
      setLoadingAction(false)
    }
  }

  const openEditModal = (user) => {
    setUserModalTab('details')
    setSelectedUser(user)
    setEditValue('name', user.name)
    setEditValue('phone', user.phone || '')
    setEditValue('jobTitle', user.jobTitle || '')
    setEditValue('role', user.role)

    // Set dashboard permissions from user
    // Filter out profitToday - it should never be assignable to staff
    if (user.dashboardPermissions) {
      const permissions = user.dashboardPermissions.split(',').filter(p => p.trim() !== 'profitToday')
      setSelectedPermissions(permissions)
    } else {
      setSelectedPermissions(DASHBOARD_ITEMS.map(i => i.id))
    }

    setShowEditModal(true)

    setAssignedBranches(user.assignedBranchIds || [])
    setAssignedRoutes(user.assignedRouteIds || [])

    if (user.pageAccess) {
      setSelectedPageAccess(user.pageAccess.split(',').map(s => s.trim()).filter(Boolean))
    } else {
      setSelectedPageAccess(PAGE_ACCESS_ITEMS.map(i => i.id))
    }
  }

  const openPasswordModal = (user) => {
    setSelectedUser(user)
    setShowPasswordModal(true)
  }

  if (!isAdminOrOwner(currentUser)) {
    return (
      <div className="p-6">
        <h2 className="text-base font-semibold text-neutral-900">Access denied</h2>
        <p className="mt-1 text-sm text-neutral-600">Only an owner or admin can open users.</p>
      </div>
    )
  }

  if (loading) {
    return <LoadingCard message="Loading users..." />
  }

  const roleKey = (u) => String(u.role || '').toLowerCase()
  const roleVariant = (u) => (roleKey(u) === 'owner' ? 'info' : roleKey(u) === 'admin' ? 'warning' : 'neutral')
  const assignedNames = (u) => {
    const branchNames = (u.assignedBranchIds || []).map(bid => branches.find(b => b.id === bid)?.name).filter(Boolean)
    const routeNames = (u.assignedRouteIds || []).map(rid => routes.find(r => r.id === rid)?.name).filter(Boolean)
    return { branchNames, routeNames }
  }
  const openSessions = () => {
    setShowSessionsModal(true)
    setSessionsLoading(true)
    setSessions([])
    setSessionsError('')
    adminAPI.getSessions().then((res) => {
      if (res?.success && Array.isArray(res.data)) setSessions(res.data)
      else { setSessions([]); setSessionsError('Sessions could not be loaded. Try again.') }
    }).catch(() => { setSessions([]); setSessionsError('Sessions could not be loaded. Try again.') }).finally(() => setSessionsLoading(false))
  }
  const canManageUser = (u) => isOwner(currentUser) || roleKey(u) !== 'owner'
  const userMenu = (u) => [
    { label: 'Edit user', icon: Edit, hidden: !canManageUser(u), onClick: () => openEditModal(u) },
    { label: 'View activity', icon: Activity, onClick: () => openActivity(u) },
    { label: 'Copy email', icon: Copy, onClick: () => { copyText(`Email: ${u.email}`).then(() => toast.success('Email copied')) } },
    { label: 'Reset password', icon: CheckCircle2, hidden: !canManageUser(u), onClick: () => openPasswordModal(u) },
    { label: u.isActive === false ? 'Allow sign-in' : 'Disable sign-in', icon: Power, hidden: !canChangeStatus(u), separatorBefore: true, onClick: () => setUserToToggle(u) },
    { label: 'Delete user', icon: Trash2, danger: true, separatorBefore: true, hidden: !(u.id !== currentUser?.id && roleKey(u) !== 'owner'), onClick: () => handleDeleteUser(u) },
  ]
  const userColumns = [
    {
      key: 'name',
      label: 'Name',
      mobile: 'title',
      render: (u) => (
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-[13px] font-semibold text-neutral-700 md:flex">
            {String(u.name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="font-medium text-text-primary [overflow-wrap:anywhere]">{u.name}</div>
            <div className="hidden md:block"><div className="truncate text-[13px] text-neutral-500" title={u.email}>{u.email}{u.jobTitle ? ` · ${u.jobTitle}` : ''}</div></div>
          </div>
        </div>
      )
    },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (u) => [u.email, describeAppActivity(u.lastActiveAt).label].filter(Boolean).join(' · ') },
    {
      key: 'role',
      label: 'Role',
      mobile: 'trailingSub',
      render: (u) => (
        <>
          <span className="md:hidden"><Badge variant={u.isActive === false ? 'neutral' : roleVariant(u)} plain>{u.isActive === false ? 'Disabled' : getRoleDisplayName(u)}</Badge></span>
          <span className="hidden md:inline-flex"><Badge variant={roleVariant(u)} size="sm">{getRoleDisplayName(u)}</Badge></span>
        </>
      )
    },
    { key: 'account', label: 'Account', mobile: 'hidden', render: (u) => <Badge variant={u.isActive === false ? 'neutral' : 'success'} dot plain>{u.isActive === false ? 'Disabled' : 'Enabled'}</Badge> },
    {
      key: 'lastActiveAt',
      label: 'Last used the app',
      hideBelow: 'lg',
      mobile: 'hidden',
      render: (u) => {
        const app = describeAppActivity(u.lastActiveAt)
        return (
          <div className="text-[13px]">
            <span title={app.exact || undefined} className={app.inAppNow ? 'font-medium text-text-primary' : 'text-neutral-600'}>{app.label}</span>
            <span className="block text-neutral-500">Last login: {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</span>
          </div>
        )
      }
    },
    {
      key: 'assigned',
      label: 'Assigned',
      hideBelow: 'xl',
      mobile: 'hidden',
      render: (u) => {
        if (roleKey(u) !== 'staff' && roleKey(u) !== 'admin') return <span className="text-neutral-500">—</span>
        const { branchNames, routeNames } = assignedNames(u)
        return (
          <div className="max-w-[260px] text-[13px] text-neutral-600">
            <AssignedSummary branchNames={branchNames} routeNames={routeNames} emptyLabel={roleKey(u) === 'staff' ? <span className="text-warning-fg">Not assigned</span> : <span className="text-neutral-500">—</span>} />
          </div>
        )
      }
    },
    { key: 'createdAt', label: 'Created', hideBelow: '2xl', mobile: 'hidden', render: (u) => <span className="text-neutral-600">{new Date(u.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span> },
  ]

  return (
    <div className="w-full">
      <ListPage
        title="Users"
        count={`${filteredUsers.length} user${filteredUsers.length === 1 ? '' : 's'}`}
        actions={(
          <>
            <OverflowMenu
              label="More user actions"
              items={[
                { label: 'Refresh', icon: RefreshCw, onClick: fetchUsers },
                { label: 'Sessions', icon: Monitor, onClick: openSessions },
              ]}
            />
            <button type="button" onClick={openAddModal} className="btn btn-primary">
              <UserPlus className="h-4 w-4" aria-hidden />
              Add User
            </button>
          </>
        )}
        toolbar={<ListToolbar search={<SearchField label="Search users by name, email, or role" placeholder="Search name, email or role" value={searchTerm} onChange={setSearchTerm} />} />}
      >
        <StatStrip
          items={[
            { label: 'Admins', value: users.filter(u => roleKey(u) === 'admin').length },
            { label: 'Staff', value: users.filter(u => roleKey(u) === 'staff').length },
            { label: 'Total', value: users.length },
          ]}
        />
        <ModernTable
          mobileCards
          caption="Users"
          data={filteredUsers}
          columns={userColumns}
          onRowClick={(u) => (canManageUser(u) ? openEditModal(u) : openActivity(u))}
          actions={(u) => <RowMenu label={`Actions for ${u.name}`} items={userMenu(u)} />}
          mobileActions={(u) => <RowMenu label={`Actions for ${u.name}`} items={userMenu(u)} />}
          emptyTitle={searchTerm ? 'No users found matching your search' : 'Invite staff and assign them to branches or routes.'}
          emptyDescription={searchTerm ? undefined : 'Add your first user to get started.'}
          emptyAction={searchTerm ? undefined : { label: 'Add User', icon: UserPlus, onClick: openAddModal }}
        />
        <p className="text-[13px] text-neutral-500">“Last used the app” is app activity only. HexaBill does not track attendance or location here.</p>

        {isAdminOrOwner(currentUser) && <StaffActivityPanel />}
      </ListPage>

      {/* Add User Modal - tabbed for shorter vertical layout */}
      {/* Copy credentials modal - shown once after creating a user */}
      <Modal
        isOpen={showCredentialsModal && !!createdCredentials}
        onClose={() => {
          setShowCredentialsModal(false)
          setCreatedCredentials(null)
        }}
        title="User created – copy credentials"
      >
        <div className="space-y-4">
          <p className="text-sm text-neutral-600">Share these with the user. Password cannot be shown again.</p>
          <div className="bg-neutral-50 rounded-lg p-4 font-mono text-sm space-y-1">
            <p><span className="text-neutral-500">Email:</span> {createdCredentials?.email}</p>
            {createdCredentials?.password && <p><span className="text-neutral-500">Password:</span> {createdCredentials.password}</p>}
          </div>
          <button
            type="button"
            onClick={() => {
              const text = createdCredentials?.password
                ? `Email: ${createdCredentials.email}\nPassword: ${createdCredentials.password}`
                : `Email: ${createdCredentials?.email}`
              copyText(text).then(() => toast.success('Credentials copied'))
            }}
            className="flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700"
          >
            <Copy className="h-4 w-4" />
            Copy credentials
          </button>
        </div>
      </Modal>

      {/* User Activity Modal */}
      <Modal
        isOpen={showActivityModal}
        onClose={() => { setShowActivityModal(false); setActivityUser(null); setActivityLogs([]); setActivityError('') }}
        title={activityUser ? `Activity: ${activityUser.name}` : 'User activity'}
      >
        <div className="min-h-[200px] max-h-[60vh] overflow-auto">
          {activityLoading ? (
            <div className="flex items-center justify-center py-8"><LoadingCard /></div>
          ) : activityError ? (
            <p role="alert" className="text-sm text-error-fg py-4">{activityError}</p>
          ) : activityLogs.length === 0 ? (
            <p className="text-sm text-neutral-500 py-4">No activity recorded for this user.</p>
          ) : (
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium text-neutral-600 ">Time</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-neutral-600 ">Action</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-neutral-600 ">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {activityLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-neutral-50">
                    <td className="px-3 py-2 whitespace-nowrap text-neutral-600">{log.createdAt ? new Date(log.createdAt).toLocaleString() : '—'}</td>
                    <td className="px-3 py-2 font-medium text-neutral-900">{log.action || '—'}</td>
                    <td className="px-3 py-2 text-neutral-600 max-w-xs truncate" title={log.details || ''}>{log.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Modal>

      {/* Sessions modal: who is logged in / recent logins */}
      <Modal
        isOpen={showSessionsModal}
        onClose={() => { setShowSessionsModal(false); setSessions([]); setSessionsError('') }}
        title="Recent sessions"
      >
        <p className="text-sm text-neutral-500 mb-3">Recent logins for your company. Each row is one login event.</p>
        <div className="min-h-[200px] max-h-[60vh] overflow-auto">
          {sessionsLoading ? (
            <div className="flex items-center justify-center py-8"><LoadingCard /></div>
          ) : sessionsError ? (
            <p role="alert" className="text-sm text-error-fg py-4">{sessionsError}</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-neutral-500 py-4">No sessions found.</p>
          ) : (
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium text-neutral-600 ">User</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-neutral-600 ">Email</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-neutral-600 ">Login at</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-neutral-600 ">Device / IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-neutral-50">
                    <td className="px-3 py-2 whitespace-nowrap font-medium text-neutral-900">{s.userName || '—'}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-neutral-600">{s.userEmail || '—'}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-neutral-600">{s.loginAt ? new Date(s.loginAt).toLocaleString() : '—'}</td>
                    <td className="px-3 py-2 text-neutral-600 max-w-[200px] truncate" title={s.userAgent || s.ipAddress || ''}>
                      {s.ipAddress || '—'}
                      {s.userAgent ? ` · ${String(s.userAgent).substring(0, 40)}${String(s.userAgent).length > 40 ? '…' : ''}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={showAddModal}
        onClose={() => {
          setShowAddModal(false)
          resetAdd()
        }}
        title="Add User"
      >
        <form onSubmit={handleSubmitAdd(handleCreateUser)} className="flex flex-col max-h-[85vh]">
          <div className="flex border-b border-neutral-200 mb-3">
            <button
              type="button"
              onClick={() => setUserModalTab('details')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'details' ? 'border-primary-600 text-primary-600' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Details
            </button>
            <button
              type="button"
              onClick={() => setUserModalTab('access')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'access' ? 'border-primary-600 text-primary-600' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Dashboard access
            </button>
            <button
              type="button"
              onClick={() => setUserModalTab('assignments')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'assignments' ? 'border-primary-600 text-primary-600' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Assignments
            </button>
            <button
              type="button"
              onClick={() => setUserModalTab('pageAccess')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'pageAccess' ? 'border-slate-200 text-slate-700' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Page access
            </button>
          </div>
          <div className="overflow-y-auto min-h-0 flex-1 space-y-3">
            {userModalTab === 'details' && (
              <>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Name *</label>
                  <input aria-label="Name"
                    type="text"
                    {...registerAdd('name', { required: 'Name is required' })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  />
                  {errorsAdd.name && <p className="text-red-500 text-xs mt-0.5">{errorsAdd.name.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Email *</label>
                  <input aria-label="Email"
                    type="email"
                    {...registerAdd('email', {
                      required: 'Email is required',
                      validate: (v) => (v && validateEmail(v)) ? true : 'Enter a valid email address'
                    })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  />
                  {errorsAdd.email && <p className="text-red-500 text-xs mt-0.5">{errorsAdd.email.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Password *</label>
                  <input aria-label="Password"
                    type="password"
                    {...registerAdd('password', {
                      required: 'Password is required',
                      minLength: { value: 8, message: 'At least 8 characters' },
                      validate: (v) => {
                        if (!v) return true
                        const weak = ['123456', '12345678', '1234', 'password', 'qwerty', 'abc123', 'admin', 'letmein']
                        if (weak.some(w => v.toLowerCase().includes(w))) return 'Avoid common passwords (e.g. 1234, password)'
                        if (v.length < 8) return 'At least 8 characters'
                        if (!/[a-z]/.test(v) || !/[A-Z]/.test(v)) return 'Use both upper and lower case letters'
                        if (!/\d/.test(v)) return 'Include at least one number'
                        return true
                      }
                    })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  />
                  {addFormPassword.length > 0 && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 h-1.5 bg-neutral-200 rounded-full overflow-hidden flex gap-0.5">
                        {[1, 2, 3, 4, 5].map(i => (
                          <div
                            key={i}
                            className={`flex-1 rounded ${i <= passwordStrength.score ? passwordStrength.color : 'bg-neutral-200'}`}
                          />
                        ))}
                      </div>
                      <span className={`text-xs font-medium ${passwordStrength.score <= 1 ? 'text-error-fg' : passwordStrength.score <= 3 ? 'text-warning-fg' : 'text-success-fg'}`}>
                        {passwordStrength.label}
                      </span>
                    </div>
                  )}
                  {errorsAdd.password && <p className="text-red-500 text-xs mt-0.5">{errorsAdd.password.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Role *</label>
                  <select aria-label="role"
                    {...registerAdd('role', { required: 'Role is required' })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  >
                    <option value="">Select role</option>
                    {isOwner(currentUser) && <option value="Owner">Owner</option>}
                    <option value="Admin">Admin</option>
                    <option value="Staff">Staff</option>
                  </select>
                  {errorsAdd.role && <p className="text-red-500 text-xs mt-0.5">{errorsAdd.role.message}</p>}
                  {addFormRole === 'Owner' && (
                    <div className="mt-2 p-3 rounded-sm bg-white border border-neutral-200 flex items-start gap-2">
                      <AlertCircle className="h-5 w-5 text-warning-fg shrink-0 mt-0.5" />
                      <div className="text-xs text-warning-fg">
                        <strong>Co-owner:</strong> This user will have full access, including the ability to manage or delete other users and all company data. Only create another Owner if you intend a co-owner.
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Phone</label>
                  <input aria-label="Phone"
                    type="text"
                    {...registerAdd('phone')}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  />
                </div>
                <JobTitleField register={registerAdd} />

              </>
            )}
            {userModalTab === 'access' && (
              <DashboardAccessControl
                selectedPermissions={selectedPermissions}
                onToggle={togglePermission}
                onSelectAll={selectAllPermissions}
                onClearAll={clearAllPermissions}
              />
            )}
            {userModalTab === 'assignments' && (
              <UserAssignments
                branches={branches}
                routes={routes}
                assignedBranches={assignedBranches}
                assignedRoutes={assignedRoutes}
                setAssignedBranches={setAssignedBranches}
                setAssignedRoutes={setAssignedRoutes}
              />
            )}
            {userModalTab === 'pageAccess' && (
              <PageAccessControl
                selectedPageAccess={selectedPageAccess}
                onToggle={togglePageAccess}
                onSelectAll={selectAllPageAccess}
                onClearAll={clearAllPageAccess}
              />
            )}
          </div>
          <div className="flex justify-end space-x-2 pt-3 mt-3 border-t border-neutral-200 shrink-0">
            <button
              type="button"
              onClick={() => { setShowAddModal(false); resetAdd(); }}
              className="px-3 py-2 text-sm border border-neutral-300 rounded-lg text-neutral-700 hover:bg-neutral-50 transition"
              disabled={loadingAction}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-2 text-sm bg-primary-600 hover:bg-primary-700 text-white rounded-lg transition"
              disabled={loadingAction}
            >
              {loadingAction ? 'Creating...' : 'Create User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit User Modal - tabbed */}
      <Modal
        isOpen={showEditModal}
        onClose={() => {
          setShowEditModal(false)
          resetEdit()
          setSelectedUser(null)
        }}
        title="Edit User"
      >
        <form onSubmit={handleSubmitEdit(handleUpdateUser)} className="flex flex-col max-h-[85vh]">
          <div className="flex border-b border-neutral-200 mb-3">
            <button
              type="button"
              onClick={() => setUserModalTab('details')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'details' ? 'border-primary-600 text-primary-600' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Details
            </button>
            <button
              type="button"
              onClick={() => setUserModalTab('access')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'access' ? 'border-primary-600 text-primary-600' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Dashboard access
            </button>
            <button
              type="button"
              onClick={() => setUserModalTab('assignments')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'assignments' ? 'border-primary-600 text-primary-600' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Assignments
            </button>
            <button
              type="button"
              onClick={() => setUserModalTab('pageAccess')}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${userModalTab === 'pageAccess' ? 'border-slate-200 text-slate-700' : 'border-transparent text-neutral-500 hover:text-neutral-700'}`}
            >
              Page access
            </button>
          </div>
          <div className="overflow-y-auto min-h-0 flex-1 space-y-3">
            {userModalTab === 'details' && (
              <>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Name *</label>
                  <input aria-label="Name"
                    type="text"
                    {...registerEdit('name', { required: 'Name is required' })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  />
                  {errorsEdit.name && <p className="text-red-500 text-xs mt-0.5">{errorsEdit.name.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Email</label>
                  <input aria-label="Email"
                    type="email"
                    value={selectedUser?.email || ''}
                    disabled
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-neutral-50 cursor-not-allowed text-sm"
                  />
                  <p className="text-xs text-neutral-500 mt-0.5">Email cannot be changed</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Role *</label>
                  <select aria-label="role"
                    {...registerEdit('role', { required: 'Role is required' })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  >
                    <option value="">Select role</option>
                    {isOwner(currentUser) && <option value="Owner">Owner</option>}
                    <option value="Admin">Admin</option>
                    <option value="Staff">Staff</option>
                  </select>
                  {errorsEdit.role && <p className="text-red-500 text-xs mt-0.5">{errorsEdit.role.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-700 mb-0.5">Phone</label>
                  <input aria-label="Phone"
                    type="text"
                    {...registerEdit('phone')}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                  />
                </div>
                <JobTitleField register={registerEdit} />

              </>
            )}
            {userModalTab === 'access' && (
              <DashboardAccessControl
                selectedPermissions={selectedPermissions}
                onToggle={togglePermission}
                onSelectAll={selectAllPermissions}
                onClearAll={clearAllPermissions}
              />
            )}
            {userModalTab === 'assignments' && (
              <UserAssignments
                branches={branches}
                routes={routes}
                assignedBranches={assignedBranches}
                assignedRoutes={assignedRoutes}
                setAssignedBranches={setAssignedBranches}
                setAssignedRoutes={setAssignedRoutes}
              />
            )}
            {userModalTab === 'pageAccess' && (
              <PageAccessControl
                selectedPageAccess={selectedPageAccess}
                onToggle={togglePageAccess}
                onSelectAll={selectAllPageAccess}
                onClearAll={clearAllPageAccess}
              />
            )}
          </div>
          <div className="flex justify-end space-x-2 pt-3 mt-3 border-t border-neutral-200 shrink-0">
            <button
              type="button"
              onClick={() => { setShowEditModal(false); resetEdit(); setSelectedUser(null); }}
              className="px-3 py-2 text-sm border border-neutral-300 rounded-lg text-neutral-700 hover:bg-neutral-50 transition"
              disabled={loadingAction}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-2 text-sm bg-primary-600 hover:bg-primary-700 text-white rounded-lg transition"
              disabled={loadingAction}
            >
              {loadingAction ? 'Updating...' : 'Update User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        isOpen={showPasswordModal}
        onClose={() => {
          setShowPasswordModal(false)
          resetPassword()
          setSelectedUser(null)
        }}
        title="Reset Password"
      >
        <form onSubmit={handleSubmitPassword(handleResetPassword)} className="space-y-4">
          <div className="bg-primary-50 border border-primary-200 rounded-lg p-4">
            <p className="text-sm text-neutral-700">
              Reset password for <strong>{selectedUser?.name}</strong> ({selectedUser?.email})
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">New Password *</label>
            <input aria-label="New Password"
              type="password"
              {...registerPassword('newPassword', {
                required: 'Password is required',
                minLength: { value: 6, message: 'Password must be at least 6 characters' }
              })}
              className="w-full px-4 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            />
            {errorsPassword.newPassword && <p className="text-red-500 text-xs mt-1">{errorsPassword.newPassword.message}</p>}
          </div>

          <div className="flex justify-end space-x-3 pt-4">
            <button
              type="button"
              onClick={() => {
                setShowPasswordModal(false)
                resetPassword()
                setSelectedUser(null)
              }}
              className="px-4 py-2 border border-neutral-300 rounded-lg text-neutral-700 hover:bg-neutral-50 transition"
              disabled={loadingAction}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-success hover:bg-green-700 text-white rounded-lg transition"
              disabled={loadingAction}
            >
              {loadingAction ? 'Resetting...' : 'Reset Password'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDangerModal
        isOpen={!!userToDelete}
        onClose={() => setUserToDelete(null)}
        onConfirm={performDeleteUser}
        title="Delete user"
        message={userToDelete ? `Are you sure you want to delete ${userToDelete.name}? This cannot be undone.` : ''}
        confirmLabel="Delete"
        requireTypedText="DELETE"
      />
      <ConfirmDangerModal
        isOpen={!!userToToggle}
        onClose={() => setUserToToggle(null)}
        onConfirm={performStatusChange}
        title={userToToggle?.isActive === false ? 'Allow sign-in again' : 'Disable sign-in'}
        message={!userToToggle ? '' : userToToggle.isActive === false
          ? `${userToToggle.name} will be able to sign in again. Their past records are unchanged.`
          : `${userToToggle.name} will be signed out on every device and cannot sign in until re-enabled. Their invoices and records stay as they are.`}
        confirmLabel={userToToggle?.isActive === false ? 'Allow sign-in' : 'Disable'}
      />
    </div>
  )
}

export default UsersPage


