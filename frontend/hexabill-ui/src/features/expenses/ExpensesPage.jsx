import { useState, useEffect, useCallback, useRef } from 'react'
import { DatePresetChips } from '../../components/ui/DateRangeFilter'
import { ListToolbar, SearchField, Segmented, FilterSelect, FilterChip, StatStrip, Money, Alert, OverflowMenu, ModernTable, RowMenu, Badge } from '../../components/ui'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useCreateIntent } from '../../hooks/useCreateIntent'
import { useForm } from 'react-hook-form'
import { AlertTriangle,
  Plus,
  RefreshCw,
  DollarSign,
  Edit,
  Trash2,
  X,
  Save,
  Upload,
  FileText,
  CheckCircle,
  XCircle,
  Clock,
  Repeat,
  Eye,
  MoreHorizontal,
  Filter,
  ChevronDown,
  CalendarDays
} from 'lucide-react'
import { formatCurrency, roundMoney } from '../../utils/currency'
import toast from 'react-hot-toast'
import { useAuth } from '../../hooks/useAuth'
import { useLegacyArchive } from '../../hooks/useLegacyArchive'
import { isAdminOrOwner } from '../../utils/roles'
import { useBranchesRoutes } from '../../contexts/BranchesRoutesContext'
import { LoadingButton } from '../../components/Loading'
import { Input, Select, TextArea } from '../../components/Form'
import Modal from '../../components/Modal'
import { ListSkeleton } from '../../components/mobile/index'
import { expensesAPI, reportsAPI, legacyAPI } from '../../services/index'
import api from '../../services/api'
import ConfirmDangerModal from '../../components/ConfirmDangerModal'
import LoadStatusNotice from '../../components/LoadStatusNotice'
import { useRequestControl } from '../../hooks/useRequestControl'
import useRowAction from '../../hooks/useRowAction'
import { Loader2 } from 'lucide-react'
import { buildDailyCloseHref, readExpensesStateFromParams, syncExpensesSearchParams } from '../../utils/expensesUrl'
import { fixMoney } from '../../utils/productFields'
import { saveOutcomeIsUncertain, uncertainSaveMessage } from '../../utils/apiError'
import EmptyState from '../../components/ui/EmptyState'

function expenseAttachmentPath(url) {
  if (!url) return ''
  if (url.includes('/api/storage/')) return url.replace(/^\/api\/?/, '')
  if (url.startsWith('tenants/')) return `storage/${url}`
  return ''
}

function BulkVatForm ({ noVatExpenses, onApply, onCancel, submitting }) {
  const [interpretation, setInterpretation] = useState('add-on-top')
  const vatRate = 0.05
  const preview = noVatExpenses.slice(0, 10).map(e => {
    const amount = Number(e.amount) || 0
    let oldAmount = amount
    let newNet = amount
    let newVat = 0
    let newTotal = amount
    if (interpretation === 'add-on-top') {
      newVat = roundMoney(amount * vatRate)
      newTotal = amount + newVat
    } else {
      newNet = roundMoney(amount / (1 + vatRate))
      newVat = amount - newNet
      newTotal = amount
    }
    return { id: e.id, categoryName: e.categoryName, oldAmount, newNet, newVat, newTotal }
  })
  const handleApply = () => {
    onApply({
      allNoVat: true,
      interpretation,
      vatRate: 0.05,
      isTaxClaimable: true,
      taxType: 'Standard',
      isEntertainment: false
    })
  }
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-neutral-700 mb-2">Interpretation</p>
        <label className="flex items-center gap-2 mb-1">
          <input type="radio" name="bulkVatInterp" value="add-on-top" checked={interpretation === 'add-on-top'} onChange={() => setInterpretation('add-on-top')} />
          <span className="text-sm">Add VAT on top (amount was net)</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="bulkVatInterp" value="extract-from-amount" checked={interpretation === 'extract-from-amount'} onChange={() => setInterpretation('extract-from-amount')} />
          <span className="text-sm">Extract VAT from amount (amount included VAT)</span>
        </label>
      </div>
      <div>
        <p className="text-sm font-medium text-neutral-700 mb-2">Preview (first {preview.length} of {noVatExpenses.length})</p>
        <div className="overflow-x-auto border border-neutral-200 rounded text-xs">
          <table className="min-w-full">
            <thead className="bg-neutral-50">
              <tr>
                <th className="px-2 py-1 text-left">Category</th>
                <th className="px-2 py-1 text-right">Old amount</th>
                <th className="px-2 py-1 text-right">New net</th>
                <th className="px-2 py-1 text-right">VAT</th>
                <th className="px-2 py-1 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {preview.map(row => (
                <tr key={row.id} className="border-t border-neutral-100">
                  <td className="px-2 py-1">{row.categoryName || '-'}</td>
                  <td className="px-2 py-1 text-right">{formatCurrency(row.oldAmount)}</td>
                  <td className="px-2 py-1 text-right">{formatCurrency(row.newNet)}</td>
                  <td className="px-2 py-1 text-right">{formatCurrency(row.newVat)}</td>
                  <td className="px-2 py-1 text-right">{formatCurrency(row.newTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="flex gap-2 pt-2">
        <LoadingButton type="button" loading={submitting} onClick={handleApply} className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700">
          Apply VAT to {noVatExpenses.length} expense(s)
        </LoadingButton>
        <button type="button" onClick={onCancel} className="px-4 py-2 border border-neutral-300 rounded-lg hover:bg-neutral-50">Cancel</button>
      </div>
    </div>
  )
}

function CategoryVatEditInline ({ category, onSave, onCancel }) {
  const [defaultVatRate, setDefaultVatRate] = useState(category.defaultVatRate ?? 0)
  const [defaultTaxType, setDefaultTaxType] = useState(category.defaultTaxType || 'Standard')
  const [defaultIsTaxClaimable, setDefaultIsTaxClaimable] = useState(!!category.defaultIsTaxClaimable)
  const [defaultIsEntertainment, setDefaultIsEntertainment] = useState(!!category.defaultIsEntertainment)
  const [vatDefaultLocked, setVatDefaultLocked] = useState(!!category.vatDefaultLocked)
  const handleSubmit = (e) => {
    e.preventDefault()
    onSave({
      defaultVatRate: Number(defaultVatRate),
      defaultTaxType,
      defaultIsTaxClaimable,
      defaultIsEntertainment,
      vatDefaultLocked
    })
  }
  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-neutral-700 mb-1">Default VAT rate</label>
        <select aria-label="Default VAT rate"
          value={defaultVatRate}
          onChange={(e) => setDefaultVatRate(Number(e.target.value))}
          className="w-full border border-neutral-300 rounded-lg px-3 py-2"
        >
          <option value={0}>0%</option>
          <option value={0.05}>5%</option>
        </select>
      </div>
      <div>
        <label className="block text-sm font-medium text-neutral-700 mb-1">Tax type</label>
        <select aria-label="Tax type"
          value={defaultTaxType}
          onChange={(e) => setDefaultTaxType(e.target.value)}
          className="w-full border border-neutral-300 rounded-lg px-3 py-2"
        >
          <option value="Standard">Standard</option>
          <option value="Petroleum">Petroleum</option>
          <option value="Exempt">Exempt</option>
          <option value="OutOfScope">OutOfScope</option>
        </select>
      </div>
      <div className="flex items-center gap-2">
        <input type="checkbox" id="catItc" checked={defaultIsTaxClaimable} onChange={(e) => setDefaultIsTaxClaimable(e.target.checked)} className="rounded border-neutral-300" />
        <label htmlFor="catItc" className="text-sm text-neutral-700">ITC claimable</label>
      </div>
      <div className="flex items-center gap-2">
        <input type="checkbox" id="catEnt" checked={defaultIsEntertainment} onChange={(e) => setDefaultIsEntertainment(e.target.checked)} className="rounded border-neutral-300" />
        <label htmlFor="catEnt" className="text-sm text-neutral-700">Entertainment (50% cap)</label>
      </div>
      <div className="flex items-center gap-2">
        <input type="checkbox" id="catLock" checked={vatDefaultLocked} onChange={(e) => setVatDefaultLocked(e.target.checked)} className="rounded border-neutral-300" />
        <label htmlFor="catLock" className="text-sm text-neutral-700">Lock VAT for this category</label>
      </div>
      <div className="flex gap-2 pt-2">
        <button type="submit" className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700">Save</button>
        <button type="button" onClick={onCancel} className="px-4 py-2 border border-neutral-300 rounded-lg hover:bg-neutral-50">Cancel</button>
      </div>
    </form>
  )
}

/**
 * FTA UAE VAT quarters: Q1=Feb-Apr, Q2=May-Jul, Q3=Aug-Oct, Q4=Nov-Jan (next year end).
 * Returns { quarter, year, label, from, to } for a given date.
 */
function getVatQuarter(date) {
  const d = new Date(date)
  const m = d.getMonth() // 0-indexed
  if (m >= 1 && m <= 3) return { quarter: 1, year: d.getFullYear(), label: `Q1 ${d.getFullYear()}`, from: `${d.getFullYear()}-02-01`, to: `${d.getFullYear()}-04-30` }
  if (m >= 4 && m <= 6) return { quarter: 2, year: d.getFullYear(), label: `Q2 ${d.getFullYear()}`, from: `${d.getFullYear()}-05-01`, to: `${d.getFullYear()}-07-31` }
  if (m >= 7 && m <= 9) return { quarter: 3, year: d.getFullYear(), label: `Q3 ${d.getFullYear()}`, from: `${d.getFullYear()}-08-01`, to: `${d.getFullYear()}-10-31` }
  // Nov-Dec = Q4 of this year's filing, Jan = Q4 of previous year's filing
  if (m >= 10) return { quarter: 4, year: d.getFullYear() + 1, label: `Q4 ${d.getFullYear() + 1}`, from: `${d.getFullYear()}-11-01`, to: `${d.getFullYear() + 1}-01-31` }
  // Jan -> Q4 of current year
  return { quarter: 4, year: d.getFullYear(), label: `Q4 ${d.getFullYear()}`, from: `${d.getFullYear() - 1}-11-01`, to: `${d.getFullYear()}-01-31` }
}

function getVatQuarterRange(q, year) {
  if (q === 1) return { from: `${year}-02-01`, to: `${year}-04-30` }
  if (q === 2) return { from: `${year}-05-01`, to: `${year}-07-31` }
  if (q === 3) return { from: `${year}-08-01`, to: `${year}-10-31` }
  return { from: `${year - 1}-11-01`, to: `${year}-01-31` }
}

function localDateString(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const ExpensesPage = () => {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { branches, routes } = useBranchesRoutes()
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const initialExpensesLoadDoneRef = useRef(false)
  const [expenses, setExpenses] = useState([])
  const [filteredExpenses, setFilteredExpenses] = useState([])
  const [searchTerm, setSearchTerm] = useState('')
  const searchTermRef = useRef('')
  searchTermRef.current = searchTerm
  const [showAddModal, setShowAddModal] = useState(false)
  useCreateIntent(() => setShowAddModal(true))
  const [showEditModal, setShowEditModal] = useState(false)
  const [selectedExpense, setSelectedExpense] = useState(null)
  const [creatingCategory, setCreatingCategory] = useState(false)
  const [expenseSummary, setExpenseSummary] = useState(null)
  // Profit-based tenants pay VAT on net profit only, so their expenses carry no VAT. Hide the VAT columns unless some row has VAT.
  const summaryHasVat = expenseSummary
    ? (Number(expenseSummary.totalVat || 0) > 0 || Number(expenseSummary.totalClaimableVat || 0) > 0)
    : false
  // A stale/partial summary must never hide real VAT that is present on the loaded rows.
  const showVatCols = summaryHasVat ||
    expenses.some(e => Number(e.vatAmount || 0) > 0 || Number(e.claimableVat || 0) > 0)
  const [categoryPeriod, setCategoryPeriod] = useState([])
  const [expenseView, setExpenseView] = useState('ledger')
  const [currentPage, setCurrentPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  // UX-01: imported expenses show only for a tenant whose own data has an archive.
  const { archive: legacyArchive } = useLegacyArchive()
  const hasLegacyArchive = legacyArchive.hasArchive
  const [activeTab, setActiveTab] = useState(() => searchParams.get('tab') || 'operating')
  const EXPENSES_DATE_RANGE_KEY = 'EXPENSES_DATE_RANGE'
  const EXPENSES_BRANCH_KEY = 'EXPENSES_BRANCH'
  const [dateRange, setDateRange] = useState(() => {
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    if (fromParam && toParam) return { from: fromParam, to: toParam }
    try {
      const saved = localStorage.getItem(EXPENSES_DATE_RANGE_KEY)
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed.from && parsed.to) return parsed
      }
    } catch {}
    const today = new Date()
    const from = new Date(today)
    from.setDate(from.getDate() - 365)
    return { from: localDateString(from), to: localDateString(today) }
  })
  const [pendingDateRange, setPendingDateRange] = useState(dateRange)
  const [groupBy, setGroupBy] = useState('') // '', 'weekly', 'monthly', 'yearly'
  const [showAggregated, setShowAggregated] = useState(false)
  const [aggregatedData, setAggregatedData] = useState([])
  const [dangerModal, setDangerModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    showInput: false,
    inputPlaceholder: '',
    defaultValue: '',
    onConfirm: () => { }
  })

  const [categories, setCategories] = useState([])
  const [selectedBranchId, setSelectedBranchId] = useState(() => {
    const fromUrl = searchParams.get('branchId')
    if (fromUrl) return fromUrl
    try { return localStorage.getItem(EXPENSES_BRANCH_KEY) || '' } catch { return '' }
  })
  const [attachmentFile, setAttachmentFile] = useState(null)
  const [attachmentPreview, setAttachmentPreview] = useState(null)
  const [showRecurringModal, setShowRecurringModal] = useState(false)
  const [recurringExpenses, setRecurringExpenses] = useState([])
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [exportingCsv, setExportingCsv] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [showCategorySettingsModal, setShowCategorySettingsModal] = useState(false)
  const [editingCategoryVat, setEditingCategoryVat] = useState(null)
  const [filterNoVatOnly, setFilterNoVatOnly] = useState(false)
  const [showBulkVatModal, setShowBulkVatModal] = useState(false)
  const [selectedExpenseIds, setSelectedExpenseIds] = useState([])
  const [bulkVatSubmitting, setBulkVatSubmitting] = useState(false)
  const [quickBulkVatInterpretation, setQuickBulkVatInterpretation] = useState('add-on-top')
  const [vatReadiness, setVatReadiness] = useState(null)
  const [showVatReadiness, setShowVatReadiness] = useState(false)
  const [listError, setListError] = useState(false)
  const expensesRequest = useRequestControl()
  const startExpensesRequest = expensesRequest.start // stable (useCallback in the hook)
  const rowAction = useRowAction()
  // 44px tap targets on touch (tablets use this table), compact from xl.
  const expenseActionBtn = 'inline-flex min-h-touch min-w-touch xl:min-h-8 xl:min-w-8 items-center justify-center rounded-md hover:bg-neutral-100 disabled:opacity-50'
  const [searchDraft, setSearchDraft] = useState('')
  // Phones: secondary filters collapse behind a toggle so the ledger stays in view.
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors }
  } = useForm({
    defaultValues: { vatInclusive: true }
  })

  const watchedBranchId = watch('branchId')

  const fetchCategories = useCallback(async () => {
    try {
      const response = await expensesAPI.getExpenseCategories()
      if (response?.success && response?.data && Array.isArray(response.data)) {
        setCategories(response.data)
      } else {
        setCategories([])
      }
    } catch (error) {
      console.error('Failed to load categories:', error)
      if (!error?._handledByInterceptor) toast.error('Failed to load expense categories')
      setCategories([])
    }
  }, [])

  const categoryOptions = [
    { value: '', label: categories.length === 0 ? 'No categories – add one first' : 'Select category...' },
    ...categories.map(cat => ({
      value: String(cat.id),
      label: cat.name,
      color: cat.colorCode
    }))
  ]
  const watchedCategoryId = watch('category')
  const selectedCategory = watchedCategoryId
    ? categories.find(c => c.id === parseInt(watchedCategoryId, 10))
    : null
  const vatLockedByCategory = selectedCategory?.vatDefaultLocked === true

  const noVatExpenses = filteredExpenses.filter(e => e.vatAmount == null)
  const noVatCount = noVatExpenses.length
  const displayExpenses = filterNoVatOnly ? noVatExpenses : filteredExpenses

  // Only overwrite VAT fields from category when defaults are locked; otherwise changing category
  // would clear "Include VAT" after the user turned it on (double-save / must re-select VAT issue).
  useEffect(() => {
    if (!selectedCategory || showEditModal) return
    if (!selectedCategory.vatDefaultLocked) return
    setValue('withVat', selectedCategory.defaultVatRate > 0)
    setValue('taxType', selectedCategory.defaultTaxType || 'Standard')
    setValue('isTaxClaimable', !!selectedCategory.defaultIsTaxClaimable)
    setValue('isEntertainment', !!selectedCategory.defaultIsEntertainment)
  }, [watchedCategoryId, selectedCategory?.id, showEditModal, setValue])


  useEffect(() => {
    try { localStorage.setItem(EXPENSES_DATE_RANGE_KEY, JSON.stringify(dateRange)) } catch {}
    try { localStorage.setItem(EXPENSES_BRANCH_KEY, selectedBranchId) } catch {}
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      syncExpensesSearchParams(params, { dateRange, branchId: selectedBranchId })
      return params
    }, { replace: true })
  }, [dateRange, selectedBranchId, setSearchParams])

  useEffect(() => {
    const parsed = readExpensesStateFromParams(searchParams)
    if (parsed.dateRange) {
      setDateRange((d) => (
        d.from === parsed.dateRange.from && d.to === parsed.dateRange.to ? d : parsed.dateRange
      ))
      setPendingDateRange((d) => (
        d.from === parsed.dateRange.from && d.to === parsed.dateRange.to ? d : parsed.dateRange
      ))
    }
    setSelectedBranchId((b) => (b === parsed.branchId ? b : parsed.branchId))
  }, [searchParams])

  const fetchExpenses = useCallback(async (pageOverride) => {
    if (dateRange.from && dateRange.to && dateRange.to < dateRange.from) return
    // UI-STATES: shared request control ("Still loading… Cancel" after 3 s, timeout + Retry); latest request wins.
    const ticket = startExpensesRequest()
    try {
      if (!initialExpensesLoadDoneRef.current) setLoading(true)
      else setRefreshing(true)
      setListError(false)
      const page = pageOverride != null ? pageOverride : currentPage
      const params = {
        page,
        pageSize: 10,
        fromDate: dateRange.from,
        toDate: dateRange.to
      }
      if (selectedBranchId) params.branchId = selectedBranchId

      // Fetch aggregated view if enabled
      if (showAggregated && groupBy) {
        try {
          const aggResponse = await expensesAPI.getExpensesAggregated({
            fromDate: dateRange.from,
            toDate: dateRange.to,
            groupBy: groupBy
          })
          if (aggResponse?.success && aggResponse?.data) {
            setAggregatedData(aggResponse.data)
          } else {
            // Handle case where no data is returned
            setAggregatedData([])
            if (aggResponse?.message) {
              console.warn('Aggregated expenses warning:', aggResponse.message)
            }
          }
        } catch (error) {
          console.error('Error loading aggregated expenses:', error)
          const errorMessage = error?.response?.data?.message || 'Failed to load aggregated expenses'
          if (!error?._handledByInterceptor) toast.error(errorMessage)
          setAggregatedData([])
          // Don't fail the entire fetch if aggregated view fails
        }
      }

      let response
      if (hasLegacyArchive && activeTab === 'legacy') {
        response = await legacyAPI.getExpenses({
          page: currentPage,
          pageSize: 25,
          search: searchTermRef.current || undefined,
          fromDate: dateRange.from,
          toDate: dateRange.to
        }, { signal: ticket.signal })
      } else {
        response = await expensesAPI.getExpenses(params, { signal: ticket.signal })
      }
      if (!ticket.isCurrent()) return
      if (response?.success && response?.data) {
        const expenseList = response.data.items || []
        setExpenses(expenseList)
        setFilteredExpenses(expenseList)
        setTotalPages(response.data.totalPages || 1)

        // Category breakdown, period summary and VAT readiness are independent: fetch them together.
        const [catSettled, summarySettled, readinessSettled] = await Promise.allSettled([
          reportsAPI.getExpensesByCategory({
            fromDate: dateRange.from,
            toDate: `${dateRange.to}T23:59:59`,
            branchId: selectedBranchId ? parseInt(selectedBranchId, 10) : undefined
          }),
          expensesAPI.getExpensesSummary({
            fromDate: dateRange.from,
            toDate: dateRange.to,
            branchId: selectedBranchId || undefined
          }),
          expensesAPI.getVatReadiness({
            fromDate: dateRange.from,
            toDate: dateRange.to
          })
        ])

        let periodCategories = []
        try {
          if (catSettled.status === 'rejected') throw catSettled.reason
          const catRes = catSettled.value
          if (catRes?.success && Array.isArray(catRes.data)) {
            periodCategories = catRes.data
              .map((row, index) => ({
                id: row.categoryId ?? row.CategoryId ?? index,
                name: row.categoryName ?? row.CategoryName ?? 'Uncategorized',
                total: Number(row.totalAmount ?? row.TotalAmount ?? 0)
              }))
              .filter((row) => row.total > 0)
              .sort((a, b) => b.total - a.total)
          }
        } catch (e) {
          console.error('Failed to load expense categories:', e)
        }
        setCategoryPeriod(periodCategories)
        const categoryTotals = Object.fromEntries(periodCategories.map((row) => [row.name, row.total]))
        // Fetch accurate totals (amount, VAT, claimable VAT) for full period from backend so cards match VAT Return Box 9b
        try {
          if (summarySettled.status === 'rejected') throw summarySettled.reason
          const summaryRes = summarySettled.value
          if (summaryRes?.success && summaryRes?.data) {
            const s = summaryRes.data
            const total = Number(s.totalAmount ?? s.TotalAmount ?? 0)
            const totalVat = Number(s.totalVat ?? s.TotalVat ?? 0)
            const totalClaimableVat = Number(s.totalClaimableVat ?? s.TotalClaimableVat ?? 0)
            const daysDiff = Math.max(1, (new Date(dateRange.to) - new Date(dateRange.from)) / (1000 * 60 * 60 * 24) + 1)
            setExpenseSummary({
              total,
              totalVat,
              totalClaimableVat,
              categoryTotals,
              averagePerDay: total / daysDiff,
              topCategory: Object.keys(categoryTotals).length > 0
                ? Object.keys(categoryTotals).reduce((a, b) =>
                  categoryTotals[a] > categoryTotals[b] ? a : b
                )
                : 'N/A'
            })
          } else {
            setExpenseSummary(null)
          }
        } catch (e) {
          console.error('Failed to load expense summary:', e)
          setExpenseSummary(null)
        }

        // Fetch VAT readiness data
        try {
          if (readinessSettled.status === 'rejected') throw readinessSettled.reason
          const readinessRes = readinessSettled.value
          if (readinessRes?.success && readinessRes?.data) {
            setVatReadiness(readinessRes.data)
          }
        } catch (e) {
          console.error('Failed to load VAT readiness:', e)
        }
      } else {
        // UI-STATES: an unsuccessful answer is an error, never "no expenses"; rows already shown stay.
        setListError(true)
      }
    } catch (error) {
      if (ticket.classify(error) === 'superseded') return
      console.error('Error loading expenses')
      setListError(true)
    } finally {
      if (ticket.isCurrent()) {
        setLoading(false)
        setRefreshing(false)
        initialExpensesLoadDoneRef.current = true
      }
      ticket.finish()
    }
  }, [currentPage, dateRange, showAggregated, groupBy, selectedBranchId, startExpensesRequest, hasLegacyArchive, activeTab])

  const handleRefresh = useCallback(async () => {
    try {
      const { clearCache } = await import('../../services/api')
      clearCache('/expenses')
      clearCache('/api/expenses')
      clearCache('expenses')
    } catch (_) { /* cache clear is best-effort */ }
    await fetchExpenses()
  }, [fetchExpenses])

  const filterExpenses = useCallback(() => {
    if (!searchTerm) {
      setFilteredExpenses(expenses)
      return
    }

    const filtered = expenses.filter(expense =>
      expense.categoryName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      expense.note?.toLowerCase().includes(searchTerm.toLowerCase())
    )
    setFilteredExpenses(filtered)
  }, [expenses, searchTerm])

  const handleExportCsv = async () => {
    try {
      setExportingCsv(true)
      const params = {
        fromDate: dateRange.from,
        toDate: dateRange.to
      }
      if (selectedBranchId) params.branchId = selectedBranchId
      const blob = await expensesAPI.exportCsv(params)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `expenses_${localDateString(new Date())}.csv`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('CSV downloaded')
    } catch (err) {
      toast.error('Could not export expenses.')
    } finally {
      setExportingCsv(false)
    }
  }

  const handleExportPdf = async () => {
    try {
      setExportingPdf(true)
      const params = {
        fromDate: dateRange.from,
        toDate: dateRange.to
      }
      if (selectedBranchId) params.branchId = selectedBranchId
      const blob = await expensesAPI.exportPdf(params)
      const safeFrom = String(dateRange.from || '').replace(/[^0-9-]/g, '')
      const safeTo = String(dateRange.to || '').replace(/[^0-9-]/g, '')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `expenses_register_${safeFrom}_${safeTo}.pdf`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      toast.success('PDF downloaded')
    } catch (err) {
      toast.error('Could not export expenses.')
    } finally {
      setExportingPdf(false)
    }
  }

  // Auto-select branch if only 1 for staff (branches/routes from shared context)
  useEffect(() => {
    if (user && !isAdminOrOwner(user) && branches?.length === 1) {
      setSelectedBranchId(String(branches[0].id))
      setValue('branchId', branches[0].id)
    }
  }, [user, branches, setValue])

  // Filter routes when branch changes
  useEffect(() => {
    if (watchedBranchId) {
      const branchId = parseInt(watchedBranchId, 10)
      setSelectedBranchId(watchedBranchId)
      // Routes will be filtered in the dropdown based on selectedBranchId
    } else {
      setSelectedBranchId('')
    }
  }, [watchedBranchId])

  // Load recurring expenses for owners/admins
  useEffect(() => {
    const loadRecurringExpenses = async () => {
      if (isAdminOrOwner(user)) {
        try {
          const response = await expensesAPI.getRecurringExpenses()
          if (response?.success && response?.data) {
            setRecurringExpenses(response.data)
          }
        } catch (error) {
          console.error('Failed to load recurring expenses:', error)
        }
      }
    }
    loadRecurringExpenses()
  }, [user])

  const fetchExpensesRef = useRef(fetchExpenses)
  fetchExpensesRef.current = fetchExpenses

  useEffect(() => {
    fetchCategories()
    fetchExpenses()
  }, [fetchCategories, fetchExpenses])

  // Listen for dataUpdated events from other pages to refresh expenses
  useEffect(() => {
    const handler = async () => {
      try {
        const { clearCache } = await import('../../services/api')
        clearCache('/expenses')
        clearCache('expenses')
      } catch (_) { /* ignore */ }
      fetchExpensesRef.current()
    }
    window.addEventListener('dataUpdated', handler)
    return () => window.removeEventListener('dataUpdated', handler)
  }, [])

  useEffect(() => {
    filterExpenses()
  }, [filterExpenses])

  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(searchDraft), 300)
    return () => clearTimeout(timer)
  }, [searchDraft])

  // Pre-fill Add modal with default date (today) and first category so form is valid once user enters amount
  useEffect(() => {
    if (showAddModal && !selectedExpense) {
      const today = localDateString(new Date())
      const defaultCategory = categories.length > 0 ? String(categories[0].id) : ''
      reset({
        category: defaultCategory,
        amount: '',
        date: today,
        note: '',
        withVat: true,
        vatInclusive: true,
        taxType: 'Standard',
        isTaxClaimable: true,
        isEntertainment: false,
        partialCreditPct: 100,
        paidFrom: 'Cash',
        branchId: branches?.length > 0 ? String(branches[0].id) : '',
        routeId: '',
        recurringExpenseId: ''
      })
    }
  }, [showAddModal, selectedExpense, categories, branches, reset])

  // Backend requires decimal 0-100; never send NaN or empty string (causes JSON conversion error)
  const toPartialCreditPct = (v) => {
    if (v == null || v === '') return 100
    const n = parseFloat(v)
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 100
  }

  const createAttemptRef = useRef(null)

  const onSubmit = async (data) => {
    try {
      const catId = parseInt(data.category, 10)
      if (isNaN(catId) || catId <= 0) {
        toast.error('Please select a category')
        return
      }
      const amountFix = fixMoney(data.amount, 'Amount')
      const amt = amountFix.value
      if (!(amt > 0)) {
        toast.error('Type the amount, for example 45.50')
        return
      }
      if (amountFix.note) toast(`We fixed: ${amountFix.note}`, { duration: 7000 })
      const expenseDate = data.date ? new Date(data.date).toISOString() : new Date().toISOString()
      const noteText = String(data.note || '').trim()
      // Remember what exists before a create, so a lost answer can be told apart from a failed save.
      let idsBefore = null
      if (!selectedExpense) {
        try {
          const day = expenseDate.slice(0, 10)
          const before = await expensesAPI.getExpenses({ page: 1, pageSize: 50, fromDate: day, toDate: day })
          idsBefore = new Set((before?.data?.items || []).map(e => e.id))
        } catch (_) { /* best effort */ }
      }
      createAttemptRef.current = selectedExpense ? null : { idsBefore, catId, note: noteText, day: expenseDate.slice(0, 10) }
      const partialCreditPct = toPartialCreditPct(data.partialCreditPct)

      if (selectedExpense) {
        const response = await expensesAPI.updateExpense(selectedExpense.id, {
          branchId: data.branchId ? parseInt(data.branchId, 10) : null,
          routeId: data.routeId ? parseInt(data.routeId, 10) : null,
          categoryId: catId,
          amount: amt,
          date: expenseDate,
          note: noteText,
          withVat: !!data.withVat,
          vatInclusive: !!data.vatInclusive,
          taxType: data.taxType || 'Standard',
          isTaxClaimable: !!data.isTaxClaimable,
          isEntertainment: !!data.isEntertainment,
          partialCreditPct,
          paidFrom: data.paidFrom === 'Bank' ? 'Bank' : 'Cash'
        })

        if (response?.success !== false && response?.data?.id) {
          toast.success('Expense updated successfully!', { id: 'expense-update', duration: 4000 })
        } else {
          const reason = response?.message || response?.errors?.[0] || 'Could not save this expense.'
          toast.error(reason, { id: 'expense-update' })
          return
        }
      } else {
        let response = await expensesAPI.createExpense({
          branchId: data.branchId ? parseInt(data.branchId, 10) : null,
          routeId: data.routeId ? parseInt(data.routeId, 10) : null,
          categoryId: catId,
          amount: amt,
          date: expenseDate,
          note: noteText,
          attachmentUrl: null,
          recurringExpenseId: data.recurringExpenseId ? parseInt(data.recurringExpenseId, 10) : null,
          withVat: !!data.withVat,
          vatInclusive: !!data.vatInclusive,
          taxType: data.taxType || 'Standard',
          isTaxClaimable: !!data.isTaxClaimable,
          isEntertainment: !!data.isEntertainment,
          partialCreditPct,
          paidFrom: data.paidFrom === 'Bank' ? 'Bank' : 'Cash'
        })
        
        // Upload attachment after expense creation
        if (attachmentFile && response?.success && response?.data?.id) {
          setUploadingAttachment(true)
          try {
            const uploadResponse = await expensesAPI.uploadAttachment(response.data.id, attachmentFile)
            if (uploadResponse?.success) {
              // Update expense with attachment URL
              await expensesAPI.updateExpense(response.data.id, {
                branchId: data.branchId ? parseInt(data.branchId, 10) : null,
                routeId: data.routeId ? parseInt(data.routeId, 10) : null,
                categoryId: catId,
                amount: amt,
                date: expenseDate,
                note: data.note || '',
                attachmentUrl: uploadResponse.data,
                recurringExpenseId: data.recurringExpenseId ? parseInt(data.recurringExpenseId, 10) : null,
                withVat: !!data.withVat,
                vatInclusive: !!data.vatInclusive,
                taxType: data.taxType || 'Standard',
                isTaxClaimable: !!data.isTaxClaimable,
                isEntertainment: !!data.isEntertainment,
                partialCreditPct,
                paidFrom: data.paidFrom === 'Bank' ? 'Bank' : 'Cash'
              })
            }
          } catch (error) {
            console.error('Failed to upload attachment:', error)
            toast.error('Expense created but attachment upload failed')
          } finally {
            setUploadingAttachment(false)
          }
        }

        if (!(response?.success !== false && response?.data?.id)) {
          const attempt = createAttemptRef.current
          if (attempt?.idsBefore) {
            const after = await expensesAPI.getExpenses({ page: 1, pageSize: 50, fromDate: attempt.day, toDate: attempt.day }).catch(() => null)
            const hit = (after?.data?.items || []).find(e => !attempt.idsBefore.has(e.id) && e.categoryId === attempt.catId && (e.note || '') === attempt.note)
            if (hit?.id) response = { success: true, data: hit }
          }
        }
        if (response?.success !== false && response?.data?.id) {
          toast.success('Expense added successfully!', { id: 'expense-add', duration: 4000 })
          window.dispatchEvent(new CustomEvent('dataUpdated'))
        } else {
          const reason = response?.message || response?.errors?.[0] || 'Could not save this expense.'
          toast.error(reason, { id: 'expense-add' })
          return
        }
      }

      // Keep list filter inclusive of the saved expense date (GST calendar day from local form date).
      const expenseDay = (data.date && String(data.date).slice(0, 10)) || expenseDate.slice(0, 10)
      if (expenseDay && (expenseDay < dateRange.from || expenseDay > dateRange.to)) {
        setDateRange((prev) => ({
          from: expenseDay < prev.from ? expenseDay : prev.from,
          to: expenseDay > prev.to ? expenseDay : prev.to
        }))
      }

      reset()
      setShowAddModal(false)
      setShowEditModal(false)
      setSelectedExpense(null)
      setAttachmentFile(null)
      setAttachmentPreview(null)
      setCurrentPage(1)
      await fetchExpenses(1)
      window.dispatchEvent(new CustomEvent('dataUpdated'))
    } catch (error) {
      console.error('Error saving expense:', error)
      // The server may have saved the expense even though the answer failed or never arrived.
      const attempt = createAttemptRef.current
      if (attempt?.idsBefore && saveOutcomeIsUncertain(error)) {
        try {
          const after = await expensesAPI.getExpenses({ page: 1, pageSize: 50, fromDate: attempt.day, toDate: attempt.day })
          const hit = (after?.data?.items || []).find(e => !attempt.idsBefore.has(e.id) && e.categoryId === attempt.catId && (e.note || '') === attempt.note)
          if (hit) {
            toast.success('Expense added successfully!', { id: 'expense-add', duration: 4000 })
            reset()
            setShowAddModal(false)
            setShowEditModal(false)
            setSelectedExpense(null)
            setAttachmentFile(null)
            setAttachmentPreview(null)
            setCurrentPage(1)
            await fetchExpenses(1)
            window.dispatchEvent(new CustomEvent('dataUpdated'))
            return
          }
        } catch (_) { /* fall through to the message below */ }
      }
      const errMsg = error?.response?.data?.message
        || error?.response?.data?.errors?.[0]
        || (saveOutcomeIsUncertain(error) ? uncertainSaveMessage('expense') : error?.message)
        || 'Could not save this expense.'
      if (!error?._handledByInterceptor) toast.error(errMsg)
    }
  }

  const handleEdit = (expense) => {
    setSelectedExpense(expense)
    setValue('category', expense.categoryId != null ? String(expense.categoryId) : '')
    setValue('amount', expense.amount || 0)
    setValue('branchId', expense.branchId ? String(expense.branchId) : '')
    setValue('routeId', expense.routeId ? String(expense.routeId) : '')
    setValue('recurringExpenseId', expense.recurringExpenseId ? String(expense.recurringExpenseId) : '')
    const expenseDate = expense.date
      ? localDateString(new Date(expense.date))
      : localDateString(new Date())
    setValue('date', expenseDate)
    setValue('note', expense.note || '')
    setValue('withVat', expense.vatAmount != null || expense.VatAmount != null)
    setValue('taxType', expense.taxType || 'Standard')
    setValue('isTaxClaimable', expense.isTaxClaimable !== false)
    setValue('isEntertainment', !!expense.isEntertainment)
    setValue('partialCreditPct', expense.partialCreditPct != null ? expense.partialCreditPct : 100)
    setValue('paidFrom', (expense.paidFrom || expense.PaidFrom || 'Cash') === 'Bank' ? 'Bank' : 'Cash')
    setValue('vatInclusive', (expense.vatInclusive ?? expense.VatInclusive) === true) // use persisted flag when available; else default false for legacy
    setAttachmentPreview(null)
    const storagePath = expenseAttachmentPath(expense.attachmentUrl)
    if (storagePath) {
      api.get(storagePath, { responseType: 'blob' })
        .then((res) => {
          if (res?.data?.type?.startsWith('image/'))
            setAttachmentPreview(URL.createObjectURL(res.data))
        })
        .catch(() => setAttachmentPreview(null))
    } else if (expense.attachmentUrl) {
      setAttachmentPreview(`/uploads/${expense.attachmentUrl}`)
    }
    setShowEditModal(true)
  }
  
  const handleAttachmentChange = (e) => {
    const file = e.target.files?.[0]
    if (file) {
      // Validate file type
      const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'application/pdf']
      if (!allowedTypes.includes(file.type)) {
        toast.error('Invalid file type. Allowed: JPG, PNG, GIF, PDF')
        return
      }
      
      // Validate file size (10MB max)
      if (file.size > 10 * 1024 * 1024) {
        toast.error('File size too large. Maximum 10MB allowed.')
        return
      }
      
      setAttachmentFile(file)
      
      // Create preview for images
      if (file.type.startsWith('image/')) {
        const reader = new FileReader()
        reader.onloadend = () => {
          setAttachmentPreview(reader.result)
        }
        reader.readAsDataURL(file)
      } else {
        setAttachmentPreview(null)
      }
    }
  }
  
  // UI-STATES: one approve per expense at a time; a second tap while it runs is ignored.
  const handleApproveExpense = (expenseId) => rowAction.run(`review-${expenseId}`, () => approveExpense(expenseId))

  const approveExpense = async (expenseId) => {
    try {
      const response = await expensesAPI.approveExpense(expenseId)
      if (response?.success) {
        toast.success('Expense approved successfully!')
        await fetchExpenses()
        window.dispatchEvent(new CustomEvent('dataUpdated'))
      } else {
        toast.error(response?.message || 'Failed to approve expense')
      }
    } catch (error) {
      console.error('Failed to approve expense:', error)
      toast.error(error?.response?.data?.message || 'Failed to approve expense')
    }
  }
  
  const handleRejectExpense = async (expenseId) => {
    setDangerModal({
      isOpen: true,
      title: 'Reject Expense',
      message: 'Please provide a reason for rejecting this expense:',
      confirmLabel: 'Reject Expense',
      showInput: true,
      inputPlaceholder: 'Rejection reason',
      defaultValue: '',
      // UI-STATES: the dialog waits ("Working…"); a failure is thrown so it shows inside the dialog.
      onConfirm: async (reason) => {
        let response
        try {
          response = await expensesAPI.rejectExpense(expenseId, reason)
        } catch (error) {
          console.error('Failed to reject expense:', error)
          throw new Error(error?.response?.data?.message || 'The expense may not have been rejected. Check the list before trying again.')
        }
        if (!response?.success) throw new Error(response?.message || 'The expense was not rejected.')
        toast.success('Expense rejected')
        fetchExpenses()
        window.dispatchEvent(new CustomEvent('dataUpdated'))
      }
    })
  }
  
  const handleDownloadAttachment = async (expense) => {
    if (!expense.attachmentUrl) return
    const storagePath = expenseAttachmentPath(expense.attachmentUrl)
    if (!storagePath) {
      window.open(`/uploads/${expense.attachmentUrl}`, '_blank')
      return
    }
    try {
      const res = await api.get(storagePath, { responseType: 'blob' })
      const blobUrl = URL.createObjectURL(res.data)
      window.open(blobUrl, '_blank')
    } catch {
      toast.error('Could not open the receipt image')
    }
  }
  
  const getStatusIcon = (status) => {
    switch (status?.toLowerCase()) {
      case 'approved':
        return <CheckCircle className="h-4 w-4 text-green-500" />
      case 'rejected':
        return <XCircle className="h-4 w-4 text-red-500" />
      case 'pending':
        return <Clock className="h-4 w-4 text-yellow-500" />
      default:
        return <CheckCircle className="h-4 w-4 text-green-500" />
    }
  }
  
  const getStatusColor = (status) => {
    switch (status?.toLowerCase()) {
      case 'approved':
        return 'bg-green-100 text-green-800'
      case 'rejected':
        return 'bg-red-100 text-red-800'
      case 'pending':
        return 'bg-yellow-100 text-yellow-800'
      default:
        return 'bg-green-100 text-green-800'
    }
  }

  const handleDelete = (expenseId) => {
    const expense = expenses.find(e => e.id === expenseId)
    setDangerModal({
      isOpen: true,
      title: 'Delete Expense?',
      message: `Are you sure you want to delete this ${expense?.categoryName || ''} expense of ${formatCurrency(expense?.amount || 0)}?`,
      confirmLabel: 'Delete Expense',
      // UI-STATES: the dialog waits ("Working…"); a failure is thrown so it shows inside the dialog.
      onConfirm: async () => {
        let response
        try {
          response = await expensesAPI.deleteExpense(expenseId)
        } catch (error) {
          console.error('Error deleting expense:', error)
          throw new Error(error?.response?.data?.message || 'The expense may not have been deleted. Check the list before trying again.')
        }
        if (!response?.success) throw new Error(response?.message || 'The expense was not deleted.')
        toast.success('Expense deleted', { id: 'expense-delete', duration: 4000 })
        fetchExpenses()
        window.dispatchEvent(new CustomEvent('dataUpdated'))
      }
    })
  }

  const handleCreateCategory = async (categoryName) => {
    if (!categoryName || !categoryName.trim()) {
      toast.error('Category name is required')
      return
    }

    try {
      setCreatingCategory(true)
      const response = await expensesAPI.createCategory({
        name: categoryName.trim(),
        colorCode: '#3B82F6'
      })
      if (response?.success) {
        toast.success('Category created successfully!', { id: 'category-add', duration: 4000 })
        await fetchCategories()
        setValue('category', response.data.id.toString())
      } else {
        toast.error(response?.message || 'Failed to create category')
      }
    } catch (error) {
      console.error('Error creating category:', error)
      if (!error?._handledByInterceptor) toast.error(error?.response?.data?.message || 'Failed to create category')
    } finally {
      setCreatingCategory(false)
    }
  }

  const openCategoryPrompt = () => {
    setDangerModal({
      isOpen: true,
      title: 'New Expense Category',
      message: 'Enter the name for the new expense category:',
      confirmLabel: 'Create Category',
      showInput: true,
      inputPlaceholder: 'Category Name',
      defaultValue: '',
      onConfirm: (val) => handleCreateCategory(val)
    })
  }

  const rangeInvalid = !!(pendingDateRange.from && pendingDateRange.to && pendingDateRange.to < pendingDateRange.from)
  const applyRange = (next) => {
    setPendingDateRange(next)
    if (next.from && next.to && next.to < next.from) return
    setCurrentPage(1)
    setDateRange(next)
  }
  const [showExpenseDates, setShowExpenseDates] = useState(false)
  const presetActive = (next) => dateRange.from === next.from && dateRange.to === next.to
  const presetChip = (active) =>
    `min-h-[44px] shrink-0 rounded-md px-3 text-sm font-medium ${active ? 'bg-primary-600 text-white' : 'border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50'}`
  const todayDate = new Date()
  const quarterYear = todayDate.getFullYear()
  const presetRanges = {
    '7': (() => { const to = new Date(); const from = new Date(); from.setDate(from.getDate() - 7); return { from: localDateString(from), to: localDateString(to) } })(),
    week: (() => { const to = new Date(); const from = new Date(to); from.setDate(from.getDate() - from.getDay()); return { from: localDateString(from), to: localDateString(to) } })(),
    month: (() => { const to = new Date(); const from = new Date(to.getFullYear(), to.getMonth(), 1); return { from: localDateString(from), to: localDateString(to) } })(),
    year: (() => { const to = new Date(); const from = new Date(to.getFullYear(), 0, 1); return { from: localDateString(from), to: localDateString(to) } })()
  }
  const daysInRange = Math.max(1, (new Date(dateRange.to) - new Date(dateRange.from)) / (1000 * 60 * 60 * 24) + 1)
  const averagePerDay = expenseSummary ? expenseSummary.total / daysInRange : 0

  const expenseTotal = (expense) => (expense.totalAmount != null ? expense.totalAmount : (expense.vatAmount != null ? (Number(expense.amount) || 0) + (Number(expense.vatAmount) || 0) : expense.amount))
  const expenseStatusVariant = (s) => ({ Rejected: 'error', Pending: 'warning' }[s] || 'success')
  const toggleExpense = (id, on) => setSelectedExpenseIds((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)))
  const vatMark = (expense) => (expense.isTaxClaimable && (expense.claimableVat > 0 || expense.ClaimableVat > 0)
    ? <span title="VAT claimable (ITC)" className="text-[12px] text-neutral-500">ITC</span>
    : expense.vatAmount != null && expense.vatAmount > 0 ? <span title="Has VAT but not claimable" className="text-[12px] text-neutral-500">VAT</span>
      : <span title="No VAT data" className="text-[12px] text-warning-fg">No VAT</span>)
  const expenseColumns = [
    {
      key: 'select',
      mobile: 'leading',
      width: '3rem',
      label: (
        <label className="-m-2 flex h-10 w-10 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            aria-label="Select all expenses on this page"
            checked={displayExpenses.length > 0 && displayExpenses.every(e => selectedExpenseIds.includes(e.id))}
            onChange={(e) => {
              if (e.target.checked) setSelectedExpenseIds(displayExpenses.map(ex => ex.id))
              else setSelectedExpenseIds(prev => prev.filter(id => !displayExpenses.some(ex => ex.id === id)))
            }}
            className="h-[18px] w-[18px] rounded-[5px] border-neutral-300"
          />
        </label>
      ),
      render: (expense) => (
        <label className="-m-1 flex h-11 w-11 cursor-pointer items-center justify-center md:-m-2 md:h-10 md:w-10">
          <input type="checkbox" aria-label={`Select ${expense.categoryName || 'expense'}`} checked={selectedExpenseIds.includes(expense.id)} onChange={(e) => toggleExpense(expense.id, e.target.checked)} className="h-[18px] w-[18px] rounded-[5px] border-neutral-300" />
        </label>
      )
    },
    {
      key: 'categoryName',
      label: 'Category',
      mobile: 'title',
      render: (expense) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium text-text-primary">{expense.categoryName || 'Uncategorized'}</span>
            <span className="hidden md:inline">{vatMark(expense)}</span>
            {expense.taxType && expense.taxType !== 'Standard' && <span className="text-[12px] text-neutral-500">{expense.taxType}</span>}
          </div>
          <div className="hidden md:block"><div className="max-w-[18rem] truncate text-[13px] text-neutral-500" title={expense.note || ''}>{expense.note || 'No description'}</div></div>
        </div>
      )
    },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (e) => [e.date ? new Date(e.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '', e.note || '', e.branchName].filter(Boolean).join(' · ') },
    { key: 'branchName', label: 'Branch', hideBelow: 'lg', mobile: 'hidden', render: (e) => <span className="text-neutral-600">{e.branchName || '—'}</span> },
    { key: 'routeName', label: 'Route', hideBelow: '2xl', mobile: 'hidden', render: (e) => <span className="text-neutral-600">{e.routeName || '—'}</span> },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      hideBelow: 'xl',
      mobile: 'hidden',
      render: (expense) => {
        const incl = expense.vatInclusive ?? expense.VatInclusive
        return (
          <span className="text-neutral-700">
            <Money value={expense.amount} kind="out" />
            {expense.vatAmount != null && expense.vatAmount > 0 && (incl === true || incl === false) && <span className="ms-1 text-[12px] text-neutral-500" title={incl ? 'Amount was entered VAT-inclusive' : 'Amount was entered VAT-exclusive'}>{incl ? 'incl.' : 'excl.'}</span>}
          </span>
        )
      }
    },
    ...(showVatCols ? [
      { key: 'vatAmount', label: 'VAT', align: 'right', hideBelow: 'xl', mobile: 'hidden', render: (e) => (e.vatAmount != null && e.vatAmount !== 0 ? <span className="text-neutral-600"><Money value={e.vatAmount} /></span> : <span className="text-neutral-500">—</span>) },
      { key: 'claimableVat', label: 'Claimable', align: 'right', hideBelow: '2xl', mobile: 'hidden', render: (e) => (e.claimableVat != null || e.ClaimableVat != null ? <span className="text-neutral-600"><Money value={e.claimableVat ?? e.ClaimableVat} />{e.isEntertainment && <span className="ms-1 text-[12px] text-warning-fg" title="50% cap">50%</span>}</span> : <span className="text-neutral-500">—</span>) },
    ] : []),
    { key: 'totalAmount', label: 'Total', align: 'right', mobile: 'trailing', render: (e) => <span className="font-semibold"><Money value={expenseTotal(e)} kind="out" /></span> },
    { key: 'date', label: 'Date', mobile: 'hidden', render: (e) => <span className="whitespace-nowrap text-neutral-600">{e.date ? new Date(e.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</span> },
    { key: 'vatPeriod', label: 'VAT period', hideBelow: '2xl', mobile: 'hidden', render: (e) => <span className="text-neutral-600">{e.date ? getVatQuarter(e.date).label : '—'}</span> },
    {
      key: 'status',
      label: 'Status',
      mobile: 'trailingSub',
      render: (e) => (
        <>
          <span className="md:hidden"><Badge variant={expenseStatusVariant(e.status)} plain>{e.status || 'Approved'}</Badge></span>
          <span className="hidden md:inline-flex"><Badge variant={expenseStatusVariant(e.status)} dot size="sm">{e.status || 'Approved'}</Badge></span>
        </>
      )
    },
  ]
  const expenseMenuItems = (expense, { withReview = false } = {}) => [
    { label: 'Approve', icon: CheckCircle, hidden: !(withReview && isAdminOrOwner(user) && expense.status === 'Pending'), disabled: rowAction.isBusy(`review-${expense.id}`), onClick: () => handleApproveExpense(expense.id) },
    { label: 'Reject', icon: XCircle, hidden: !(withReview && isAdminOrOwner(user) && expense.status === 'Pending'), onClick: () => handleRejectExpense(expense.id) },
    { label: 'View receipt', icon: FileText, hidden: !expense.attachmentUrl, onClick: () => handleDownloadAttachment(expense) },
    { label: 'Edit expense', icon: Edit, hidden: !isAdminOrOwner(user), onClick: () => handleEdit(expense) },
    { label: 'Delete expense', icon: Trash2, danger: true, separatorBefore: true, hidden: !isAdminOrOwner(user), onClick: () => handleDelete(expense.id) },
  ]
  const renderExpenseActions = (expense) => (
    <div className="flex items-center justify-end gap-1">
      {isAdminOrOwner(user) && expense.status === 'Pending' && (
        <>
          <button type="button" onClick={() => handleApproveExpense(expense.id)} disabled={rowAction.isBusy(`review-${expense.id}`)} aria-busy={rowAction.isBusy(`review-${expense.id}`) || undefined} className="btn btn-secondary min-h-[32px] px-3 text-[13px] max-xl:min-h-[40px]" aria-label="Approve expense">
            {rowAction.isBusy(`review-${expense.id}`) ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            Approve
          </button>
        </>
      )}
      {expenseMenuItems(expense).some((i) => !i.hidden) || (isAdminOrOwner(user) && expense.status === 'Pending')
        ? <RowMenu label={`More actions for ${expense.categoryName || 'expense'}`} items={[{ label: 'Reject', icon: XCircle, hidden: !(isAdminOrOwner(user) && expense.status === 'Pending'), onClick: () => handleRejectExpense(expense.id) }, ...expenseMenuItems(expense)]} />
        : null}
    </div>
  )

  const periodOptions = [
    { value: '7', label: 'Last 7 days' },
    { value: 'week', label: 'This week' },
    { value: 'month', label: 'This month' },
    { value: 'year', label: 'This year' },
    ...[1, 2, 3, 4].map((q) => ({ value: `q${q}`, label: `VAT quarter ${q}` })),
  ]
  const rangeForPeriod = (v) => (v.startsWith('q') ? getVatQuarterRange(Number(v.slice(1)), quarterYear) : presetRanges[v])
  const activePeriod = periodOptions.find((o) => { const r = rangeForPeriod(o.value); return r && presetActive(r) })?.value || ''
  const branchLocked = user && !isAdminOrOwner(user) && (branches || []).length <= 1

  const expenseViewTabs = (
    <Segmented variant="tabs" label="Expense view" value={expenseView} onChange={setExpenseView} options={[{ value: 'ledger', label: 'Ledger' }, { value: 'category', label: 'By category' }]} />
  )
  const shortDay = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Any')

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-col gap-3 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 md:items-end" data-page-header>
          <div className="min-w-0">
            <h1 data-keep-size className="sr-only md:not-sr-only md:text-[28px] md:font-bold md:leading-[34px] md:tracking-[-0.022em] md:text-text-primary">Expenses</h1>
            <p className="text-[15px] text-neutral-500 md:mt-0.5">
              {user && !isAdminOrOwner(user) ? 'Totals and list are for your assigned branch(es).' : listError && !displayExpenses.length ? 'Count not available' : loading && !displayExpenses.length ? 'Loading…' : `${displayExpenses.length} expense${displayExpenses.length === 1 ? '' : 's'} on this page`}
              {isAdminOrOwner(user) && dateRange.to && (
                <>
                  <span aria-hidden className="max-md:hidden"> · </span>
                  <Link
                    to={buildDailyCloseHref({ businessDate: dateRange.to, branchId: selectedBranchId || undefined })}
                    state={{ returnTo: location.pathname + location.search }}
                    className="font-medium text-primary-600 hover:underline max-md:hidden"
                  >
                    Daily close for {shortDay(dateRange.to)}
                  </Link>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => handleRefresh()} disabled={refreshing} aria-label="Refresh" title="Refresh" className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)] disabled:opacity-40">
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'motion-safe:animate-spin' : ''}`} aria-hidden />
            </button>
            {isAdminOrOwner(user) && (
              <OverflowMenu
                label="More actions"
                items={[
                  { label: 'VAT Return', onClick: () => navigate('/vat-return') },
                  { label: exportingCsv ? 'Exporting…' : 'Export CSV', disabled: exportingCsv || exportingPdf, separatorBefore: true, onClick: handleExportCsv },
                  { label: exportingPdf ? 'Exporting…' : 'Export PDF', disabled: exportingCsv || exportingPdf, onClick: handleExportPdf },
                  { label: 'Category VAT', separatorBefore: true, onClick: () => setShowCategorySettingsModal(true) },
                  { label: 'Recurring', onClick: () => setShowRecurringModal(true) },
                ]}
              />
            )}
            <button type="button" onClick={() => setShowAddModal(true)} className="btn btn-primary max-md:min-h-[40px]">
              <Plus className="h-4 w-4" aria-hidden />
              Add expense
            </button>
          </div>
        </div>

        <ListToolbar
          search={<SearchField label="Search this page" placeholder="Search this page" value={searchDraft} onChange={setSearchDraft} />}
          filters={(
            <>
              <FilterSelect label="Expense period" value={activePeriod || 'custom'} idleValue={activePeriod || 'custom'} onChange={(v) => { if (v !== 'custom') applyRange(rangeForPeriod(v)) }} options={[...periodOptions, ...(activePeriod ? [] : [{ value: 'custom', label: 'Custom dates' }])]} />
              <FilterChip active={!activePeriod} aria-expanded={showExpenseDates} onClick={() => setShowExpenseDates((v) => !v)}>
                <CalendarDays className="h-4 w-4" aria-hidden />
                {activePeriod ? 'Dates' : `${shortDay(pendingDateRange.from)} – ${shortDay(pendingDateRange.to)}`}
              </FilterChip>
              {!branchLocked && (
                <FilterSelect
                  label="Branch"
                  value={String(selectedBranchId || '')}
                  onChange={(v) => { setCurrentPage(1); setSelectedBranchId(v) }}
                  options={[...(isAdminOrOwner(user) ? [{ value: '', label: 'All branches' }] : []), ...(branches || []).map((b) => ({ value: String(b.id), label: b.name }))]}
                />
              )}
              <FilterSelect
                label="Group by"
                value={groupBy}
                onChange={(v) => { setGroupBy(v); setShowAggregated(v !== ''); if (v !== '') setSelectedExpenseIds([]) }}
                options={[{ value: '', label: 'No grouping' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }]}
              />
              {isAdminOrOwner(user) && (
                // Below 1280 px the "need VAT" note above the table offers the same filter, so the chip only shows once it is on.
                <span className={filterNoVatOnly ? 'contents' : 'hidden xl:contents'}>
                  <FilterChip active={filterNoVatOnly} aria-pressed={filterNoVatOnly} onClick={() => setFilterNoVatOnly((prev) => !prev)}>VAT missing</FilterChip>
                </span>
              )}
            </>
          )}
          below={(showExpenseDates || rangeInvalid) ? (
            <div className="flex flex-col gap-2 rounded-2xl bg-white p-3 shadow-card sm:p-4">
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-[13px] text-neutral-500">From
                  <input type="date" value={pendingDateRange.from} aria-label="From" onChange={(e) => applyRange({ ...pendingDateRange, from: e.target.value })} className="mt-1 block h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary" />
                </label>
                <label className="text-[13px] text-neutral-500">To
                  <input type="date" value={pendingDateRange.to} aria-label="To" onChange={(e) => applyRange({ ...pendingDateRange, to: e.target.value })} className="mt-1 block h-10 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-[15px] text-text-primary" />
                </label>
                <DatePresetChips from={pendingDateRange.from} to={pendingDateRange.to} onChange={applyRange} className="lg:w-auto" />
              </div>
              {rangeInvalid && <p className="text-[13px] text-error-fg">End date is before the start date.</p>}
            </div>
          ) : null}
        />

        {expenseSummary && (
          <div className="flex flex-col gap-2">
            <StatStrip
              items={[
                { label: 'Total', value: <Money value={expenseSummary.total} kind="out" /> },
                { label: 'Average per day', value: <Money value={averagePerDay} /> },
                showVatCols && { label: 'VAT', value: <Money value={expenseSummary.totalVat || 0} /> },
                showVatCols && { label: 'Claimable VAT', value: <Money value={expenseSummary.totalClaimableVat || 0} /> },
              ]}
            />
            {expenseView === 'category' && (
              <div className="rounded-2xl bg-white shadow-card">
              <div className="border-b border-black/[0.06] px-3 sm:px-4">{expenseViewTabs}</div>
              <ul className="space-y-3 p-4">
                {categoryPeriod.length === 0 ? (
                  <li className="text-[14px] text-neutral-500">No expenses in this date range</li>
                ) : categoryPeriod.map((row) => {
                  const width = expenseSummary.total > 0 ? Math.max(4, (row.total / expenseSummary.total) * 100) : 0
                  return (
                    <li key={row.id}>
                      <div className="flex items-center justify-between gap-3 text-[14px]">
                        <span className="truncate text-text-primary">{row.name}</span>
                        <span className="shrink-0 font-semibold"><Money value={row.total} kind="out" /></span>
                      </div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-[rgba(118,118,128,0.14)]">
                        <div className="h-1.5 rounded-full bg-primary-600" style={{ width: `${width}%` }} />
                      </div>
                    </li>
                  )
                })}
              </ul>
              </div>
            )}
          </div>
        )}
        {vatReadiness && (vatReadiness.vatReturnEligible > 0 || vatReadiness.petroleum > 0 || vatReadiness.exempt > 0 || vatReadiness.pending > 0 || vatReadiness.rejected > 0) && (
          <p className="text-[13px] text-neutral-500">
            {showVatCols && vatReadiness.vatReturnEligible > 0 && <span>{vatReadiness.vatReturnEligible} eligible for VAT return. </span>}
            {vatReadiness.petroleum > 0 && <span>{vatReadiness.petroleum} petroleum, excluded from box 9b. </span>}
            {vatReadiness.exempt > 0 && <span>{vatReadiness.exempt} exempt. </span>}
            {vatReadiness.pending > 0 && <span>{vatReadiness.pending} pending. </span>}
            {vatReadiness.rejected > 0 && <span>{vatReadiness.rejected} rejected.</span>}
          </p>
        )}
      </div>

      <div className="flex flex-col flex-1 min-h-0 overflow-hidden w-full max-w-full">
        <div className="shrink-0">
        {/* Aggregated View */}
        {showAggregated && aggregatedData.length > 0 && (
          <div className="mb-3 overflow-hidden rounded-2xl bg-white shadow-card">
            {expenseView === 'ledger' && <div className="border-b border-black/[0.06] px-3 sm:px-4">{expenseViewTabs}</div>}
            <div className="p-3 border-b border-neutral-200 bg-neutral-50">
              <h3 className="text-sm font-bold text-neutral-900">
                Expenses Aggregated by {groupBy.charAt(0).toUpperCase() + groupBy.slice(1)}
              </h3>
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-neutral-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-neutral-700">Period</th>
                    <th className="px-4 py-3 text-right font-semibold text-neutral-700">Total Amount</th>
                    <th className="px-4 py-3 text-center font-semibold text-neutral-700">Count</th>
                    <th className="px-4 py-3 text-left font-semibold text-neutral-700">By Category</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {aggregatedData.map((agg, idx) => (
                    <tr key={idx} className="hover:bg-neutral-50">
                      <td className="px-4 py-4 whitespace-nowrap font-medium text-neutral-900">
                        {agg.period}
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-right font-bold text-neutral-900">
                        {formatCurrency(agg.totalAmount || 0)}
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-center text-neutral-600">
                        {agg.count || 0}
                      </td>
                      <td className="px-4 py-4">
                        <div className="space-y-1">
                          {agg.byCategory && agg.byCategory.length > 0 ? (
                            agg.byCategory.map((cat, catIdx) => (
                              <div key={catIdx} className="flex justify-between text-xs">
                                <span className="text-neutral-700">{cat.categoryName}:</span>
                                <span className="font-medium text-neutral-900 ml-2">
                                  {formatCurrency(cat.totalAmount || 0)} ({cat.count || 0})
                                </span>
                              </div>
                            ))
                          ) : (
                            <span className="text-neutral-500 text-xs">No categories</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-3 p-4">
              {aggregatedData.map((agg, idx) => (
                <div key={idx} className="rounded-2xl bg-white shadow-card p-4">
                  <div className="flex items-start justify-between mb-2">
                    <div>
                      <p className="text-sm font-semibold text-neutral-900">{agg.period}</p>
                      <p className="text-xs text-neutral-500 mt-0.5">{agg.count || 0} expense{agg.count !== 1 ? 's' : ''}</p>
                    </div>
                    <p className="text-base font-bold text-error-fg">{formatCurrency(agg.totalAmount || 0)}</p>
                  </div>
                  <div className="mt-3 pt-3 border-t border-neutral-200">
                    <p className="text-xs font-medium text-neutral-700 mb-2">By Category:</p>
                    <div className="space-y-1">
                      {agg.byCategory && agg.byCategory.length > 0 ? (
                        agg.byCategory.map((cat, catIdx) => (
                          <div key={catIdx} className="flex justify-between text-xs">
                            <span className="text-neutral-600">{cat.categoryName}:</span>
                            <span className="font-medium text-neutral-900">
                              {formatCurrency(cat.totalAmount || 0)} ({cat.count || 0})
                            </span>
                          </div>
                        ))
                      ) : (
                        <span className="text-neutral-500 text-xs">No categories</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Bulk selection bar - visible whenever any expense is selected */}
        {selectedExpenseIds.length > 0 && (() => {
          const selectedExpenses = displayExpenses.filter(e => selectedExpenseIds.includes(e.id))
          const selectedNoVatCount = selectedExpenses.filter(e => e.vatAmount == null).length
          const allSelectedAreNoVat = selectedNoVatCount === selectedExpenseIds.length && selectedNoVatCount > 0
          return (
          <div className="bg-primary-50 border border-primary-200 rounded-lg p-3 mb-4 flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium text-primary-800">{selectedExpenseIds.length} selected</span>
            {isAdminOrOwner(user) && (
              <>
                {allSelectedAreNoVat && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-neutral-600 mr-1">VAT:</span>
                    <div className="inline-flex rounded-lg border border-warning-border overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setQuickBulkVatInterpretation('add-on-top')}
                        className={`px-2.5 py-1.5 text-xs font-medium ${quickBulkVatInterpretation === 'add-on-top' ? 'bg-warning-fg text-white' : 'bg-white text-neutral-700 hover:bg-warning-bg'}`}
                        title="Amount was net; add 5% on top"
                      >
                        Add on top
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickBulkVatInterpretation('extract-from-amount')}
                        className={`px-2.5 py-1.5 text-xs font-medium ${quickBulkVatInterpretation === 'extract-from-amount' ? 'bg-warning-fg text-white' : 'bg-white text-neutral-700 hover:bg-warning-bg'}`}
                        title="Amount included VAT; extract net and VAT"
                      >
                        Extract from amount
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await expensesAPI.bulkVatUpdate({
                            expenseIds: selectedExpenseIds,
                            interpretation: quickBulkVatInterpretation,
                            vatRate: 0.05,
                            isTaxClaimable: true,
                            taxType: 'Standard',
                            isEntertainment: false
                          })
                          if (res?.success && res?.data) {
                            toast.success(`Applied 5% VAT to ${res.data.updated} expense(s)`)
                            setSelectedExpenseIds([])
                            await fetchExpenses()
                            window.dispatchEvent(new CustomEvent('dataUpdated'))
                          } else toast.error(res?.message || 'Update failed')
                        } catch (err) {
                          toast.error(err?.response?.data?.message || 'Update failed')
                        }
                      }}
                      className="btn btn-primary min-h-[36px] px-3"
                    >
                      Apply 5% VAT to selected ({selectedNoVatCount})
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await expensesAPI.bulkSetClaimable({ expenseIds: selectedExpenseIds, isTaxClaimable: true })
                      if (res?.success && res?.data) {
                        toast.success(`Updated ${res.data.updated} expense(s) as VAT claimable`)
                        setSelectedExpenseIds([])
                        fetchExpenses()
                        window.dispatchEvent(new CustomEvent('dataUpdated'))
                      } else toast.error(res?.message || 'Update failed')
                    } catch (err) {
                      toast.error(err?.response?.data?.message || 'Update failed')
                    }
                  }}
                  className="btn btn-primary min-h-[36px] px-3"
                >
                  Mark as VAT claimable
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await expensesAPI.bulkSetClaimable({ expenseIds: selectedExpenseIds, isTaxClaimable: false })
                      if (res?.success && res?.data) {
                        toast.success(`Updated ${res.data.updated} expense(s) as not claimable`)
                        setSelectedExpenseIds([])
                        fetchExpenses()
                        window.dispatchEvent(new CustomEvent('dataUpdated'))
                      } else toast.error(res?.message || 'Update failed')
                    } catch (err) {
                      toast.error(err?.response?.data?.message || 'Update failed')
                    }
                  }}
                  className="px-3 py-1.5 bg-neutral-600 text-white text-sm font-medium rounded-lg hover:bg-neutral-700"
                >
                  Mark as not claimable
                </button>
                <button
                  type="button"
                  onClick={() => setDangerModal({
                    isOpen: true,
                    title: 'Delete Selected Expenses?',
                    message: `Are you sure you want to delete ${selectedExpenseIds.length} selected expense(s)? This cannot be undone.`,
                    confirmLabel: 'Delete',
                    onConfirm: async () => {
                      try {
                        const res = await expensesAPI.bulkDeleteExpenses(selectedExpenseIds)
                        if (res?.success && res?.data) {
                          const { deleted, skipped, errors } = res.data
                          if (deleted > 0) {
                            toast.success(`Deleted ${deleted} expense(s)`, { id: 'expense-bulk-delete', duration: 4000 })
                            setSelectedExpenseIds([])
                            await fetchExpenses()
                            window.dispatchEvent(new CustomEvent('dataUpdated'))
                          }
                          if (skipped > 0) toast.warning(`${skipped} skipped (locked period or error)`)
                          if (errors?.length) toast.error(errors.slice(0, 3).join('; '))
                        } else toast.error(res?.message || 'Delete failed')
                      } catch (err) {
                        toast.error(err?.response?.data?.message || 'Delete failed')
                      }
                    }
                  })}
                  className="px-3 py-1.5 bg-error text-white text-sm font-medium rounded-lg hover:bg-red-700"
                >
                  Delete selected ({selectedExpenseIds.length})
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setSelectedExpenseIds([])}
              className="px-3 py-1.5 border border-neutral-300 rounded-lg text-sm text-neutral-700 hover:bg-neutral-100"
            >
              Clear selection
            </button>
          </div>
          )
        })()}
        </div>

        {/* Expenses Table - Tally Ledger Style — grows to fill remaining viewport */}
        {!showAggregated && expenseView === 'ledger' && (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            {!listError && <LoadStatusNotice phase={expensesRequest.phase} onCancel={expensesRequest.cancel} onRetry={() => handleRefresh()} className="shrink-0" />}
            {listError && displayExpenses.length > 0 && (
              <Alert tone="error" action={<button type="button" onClick={() => handleRefresh()} className="btn btn-secondary min-h-[36px] px-3">Try again</button>}>
                Could not refresh. Showing the last loaded expenses.
              </Alert>
            )}
            {loading && displayExpenses.length === 0 && !listError ? (
              <div aria-busy="true" aria-label="Loading expenses"><ListSkeleton count={5} /></div>
            ) : (
              <ModernTable
                fill
                stickyHeader
                mobileCards
                busy={loading && displayExpenses.length > 0}
                caption="Expenses"
                header={(
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    {expenseViewTabs}
                    {noVatCount > 0 && isAdminOrOwner(user) && (
                      <div className="flex flex-wrap items-center gap-2 py-2 text-[13px] text-neutral-600 max-sm:w-full">
                        <p className="flex items-center gap-1.5 max-sm:w-full"><AlertTriangle className="h-4 w-4 shrink-0 text-warning-fg" aria-hidden />{noVatCount} expense{noVatCount === 1 ? ' needs' : 's need'} VAT</p>
                        <button type="button" className="btn btn-secondary min-h-[36px] px-3" onClick={() => setFilterNoVatOnly(true)}>Review</button>
                        <button type="button" className="btn btn-secondary min-h-[36px] px-3" onClick={() => setShowBulkVatModal(true)}>Update VAT</button>
                      </div>
                    )}
                  </div>
                )}
                data={displayExpenses}
                columns={expenseColumns}
                actions={isAdminOrOwner(user) || displayExpenses.some((e) => e.attachmentUrl) ? renderExpenseActions : null}
                mobileActions={(e) => (expenseMenuItems(e).some((i) => !i.hidden) ? <RowMenu label={`Actions for ${e.categoryName || 'expense'}`} items={expenseMenuItems(e, { withReview: true })} /> : null)}
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={(n) => setCurrentPage(n)}
                emptyTitle={listError ? 'Expenses could not be loaded' : (user && !isAdminOrOwner(user) ? 'No expenses in your branches for this period' : 'No expenses in this period')}
                emptyDescription={listError ? 'Check your connection, then try again.' : (isAdminOrOwner(user) ? 'Record the first one with Add expense.' : 'Ask an owner or admin to add expenses.')}
                emptyAction={listError ? { label: 'Try again', onClick: () => handleRefresh() } : (isAdminOrOwner(user) ? { label: 'Add expense', icon: Plus, onClick: () => setShowAddModal(true) } : undefined)}
              />
            )}
          </div>
        )}
      </div>

      {/* Add Expense Modal - 4-col horizontal layout, minimal vertical scroll */}
      <Modal
        isOpen={showAddModal}
        onClose={() => {
          setShowAddModal(false)
          reset()
        }}
        title="Add New Expense"
        size="xl"
      >
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="max-h-[80vh] overflow-y-auto overscroll-contain">
          {/* One column on phones so no field is clipped at 360px (UX-E04). */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-neutral-700">
                  Category <span className="text-red-500">*</span>
                </label>
                {isAdminOrOwner(user) && (
                  <button
                    type="button"
                    onClick={openCategoryPrompt}
                    disabled={creatingCategory}
                    className="text-xs text-primary-600 hover:text-primary-800 font-medium flex items-center gap-1 disabled:opacity-50"
                    title="Create new category"
                  >
                    <Plus className="h-3 w-3" />
                    {creatingCategory ? 'Creating...' : 'New Category'}
                  </button>
                )}
              </div>
              <Select
                options={categoryOptions}
                required
                error={errors.category?.message}
                {...register('category', { required: 'Pick a category, for example Fuel' })}
              />
            </div>

            <Input
              label={watch('withVat') && watch('vatInclusive') ? 'Amount (incl. VAT)' : 'Amount (excl. VAT)'}
              type="number"
              step="any"
              inputMode="decimal"
              placeholder="e.g. 45.50"
              error={errors.amount?.message}
              {...register('amount', {
                required: 'Type the amount, for example 45.50',
                min: { value: 0.01, message: 'Type an amount above 0, for example 45.50' }
              })}
            />
            {watch('withVat') && Number(watch('amount')) > 0 && (() => {
              const amt = Number(watch('amount')) || 0
              const inclusive = !!watch('vatInclusive')
              const net = inclusive ? roundMoney(amt / 1.05) : amt
              const vat = inclusive ? roundMoney(amt - net) : roundMoney(amt * 0.05)
              const total = inclusive ? amt : roundMoney(amt + vat)
              return (
                <div className="rounded bg-neutral-50 border border-neutral-200 px-2 py-1 text-xs col-span-2 lg:col-span-4 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span><span className="text-neutral-600">Net:</span> <span className="font-medium">{formatCurrency(net)}</span></span>
                  <span><span className="text-neutral-600">VAT:</span> <span className="font-medium">{formatCurrency(vat)}</span></span>
                  <span><span className="text-neutral-600">Total:</span> <span className="font-semibold">{formatCurrency(total)}</span>{inclusive ? ' ✓' : ''}</span>
                </div>
              )
            })()}

            {vatLockedByCategory ? (
              <p className="text-xs text-warning-fg bg-warning-bg border border-warning-rounded-lg border-0 bg-[rgba(118,118,128,0.12)] px-2 py-1.5 col-span-2 lg:col-span-4">
                VAT from category ({selectedCategory?.defaultVatRate ? `${(selectedCategory.defaultVatRate * 100).toFixed(0)}%` : '0%'}
                {selectedCategory?.defaultIsTaxClaimable ? ', Claimable' : ''}{selectedCategory?.defaultIsEntertainment ? ', 50% cap' : ''})
              </p>
            ) : (
              <>
                <div className="flex items-center gap-2 col-span-2 lg:col-span-4">
                  <input type="checkbox" id="withVat" {...register('withVat')} className="rounded border-neutral-300" />
                  <label htmlFor="withVat" className="text-sm text-neutral-700">Include VAT (5%)</label>
                  {watch('withVat') && (
                    <span className="flex items-center gap-1.5 ml-2">
                      <input type="checkbox" id="vatInclusive" {...register('vatInclusive')} className="rounded border-neutral-300" />
                      <label htmlFor="vatInclusive" className="text-xs text-primary-700">VAT-inclusive</label>
                    </span>
                  )}
                </div>
                {watch('withVat') && (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 col-span-2 lg:col-span-4">
                    <Select label="Tax type" options={[{ value: 'Standard', label: 'Standard' }, { value: 'Petroleum', label: 'Petroleum' }, { value: 'Exempt', label: 'Exempt' }]} {...register('taxType')} />
                    <div className="flex items-center gap-1.5 self-center">
                      <input type="checkbox" id="isTaxClaimable" {...register('isTaxClaimable')} className="rounded border-neutral-300" />
                      <label htmlFor="isTaxClaimable" className="text-xs text-neutral-700">ITC claimable</label>
                    </div>
                    <div className="flex items-center gap-1.5 self-center">
                      <input type="checkbox" id="isEntertainment" {...register('isEntertainment')} className="rounded border-neutral-300" />
                      <label htmlFor="isEntertainment" className="text-xs text-neutral-700">Entertainment (50%)</label>
                    </div>
                    <Input label="Partial %" type="number" inputMode="numeric" min={0} max={100} step={1} placeholder="100" {...register('partialCreditPct')} className="py-1.5" />
                  </div>
                )}
              </>
            )}

            <Input
              label="Date"
              type="date"
              required
              error={errors.date?.message}
              {...register('date', { required: 'Date is required' })}
            />

            <Select
              label="Paid from"
              options={[
                { value: 'Cash', label: 'Cash drawer' },
                { value: 'Bank', label: 'Bank / card' }
              ]}
              {...register('paidFrom')}
            />

            {/* BRANCH/ROUTE ASSIGNMENT FIX: Add Branch and Route dropdowns */}
            <Select
              label="Branch (Optional)"
              options={[
                { value: '', label: 'Company Level (No Branch)' },
                ...branches.map(branch => ({
                  value: branch.id,
                  label: branch.name
                }))
              ]}
              error={errors.branchId?.message}
              {...register('branchId', {
                onChange: (e) => {
                  setValue('branchId', e.target.value)
                  setValue('routeId', '')
                }
              })}
            />
            {branches.length > 0 && (
              <Select
                label="Route (Optional)"
                options={[
                  { value: '', label: watchedBranchId ? 'Select route' : 'Select branch first' },
                  ...(watchedBranchId ? routes.filter(r => r.branchId === parseInt(watchedBranchId, 10)) : []).map(r => ({
                    value: r.id,
                    label: r.name
                  }))
                ]}
                error={errors.routeId?.message}
                {...register('routeId')}
              />
            )}

            <TextArea
              label="Note"
              placeholder="e.g. Diesel for delivery van"
              rows={1}
              error={errors.note?.message}
              {...register('note')}
              className="min-h-[60px]"
            />

            {/* Receipt/Attachment - inline */}
            <div className="col-span-2 lg:col-span-4">
              <div className="flex flex-wrap items-center gap-3">
                <label className="cursor-pointer inline-flex items-center px-3 py-1.5 border border-neutral-300 rounded text-sm font-medium text-neutral-700 bg-white hover:bg-neutral-50">
                  <Upload className="h-3.5 w-3.5 mr-1.5" />
                  {attachmentFile ? attachmentFile.name : 'Receipt (opt)'}
                  <input type="file" className="hidden" accept="image/*,.pdf" onChange={handleAttachmentChange} />
                </label>
                {attachmentPreview && (
                  <span className="flex items-center gap-1">
                    {attachmentFile?.type?.startsWith('image/') ? (
                      <img src={attachmentPreview} alt="" className="h-8 w-8 object-cover rounded" />
                    ) : <FileText className="h-5 w-5 text-primary-600" />}
                    <button type="button" onClick={() => { setAttachmentFile(null); setAttachmentPreview(null) }} className="text-error-fg p-0.5"><X className="h-4 w-4" /></button>
                  </span>
                )}
                <span className="text-xs text-neutral-500">JPG, PNG, PDF (10MB)</span>
              </div>
            </div>
          </div>

          {/* Sticky footer: Save and Cancel stay reachable while the form scrolls on phones. */}
          <div className="sticky bottom-0 -mx-4 mt-4 flex justify-end gap-2 border-t border-neutral-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
            <button
              type="button"
              onClick={() => {
                setShowAddModal(false)
                setAttachmentFile(null)
                setAttachmentPreview(null)
                reset()
              }}
              className="px-4 py-2 border border-neutral-200 rounded-md text-sm font-medium text-neutral-700 bg-white hover:bg-neutral-50"
            >
              Cancel
            </button>
            <LoadingButton
              type="submit"
              loading={uploadingAttachment}
              className="btn btn-primary"
            >
              <Save className="h-4 w-4 mr-2" />
              {uploadingAttachment ? 'Saving…' : 'Save expense'}
            </LoadingButton>
          </div>
        </form>
      </Modal>

      {/* Edit Expense Modal */}
      <Modal
        isOpen={showEditModal}
        onClose={() => {
          setShowEditModal(false)
          setSelectedExpense(null)
          reset()
        }}
        title="Edit Expense"
        size="md"
      >
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-6">
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-neutral-700">
                  Category <span className="text-red-500">*</span>
                </label>
                {isAdminOrOwner(user) && (
                  <button
                    type="button"
                    onClick={openCategoryPrompt}
                    disabled={creatingCategory}
                    className="text-xs text-primary-600 hover:text-primary-800 font-medium flex items-center gap-1 disabled:opacity-50"
                    title="Create new category"
                  >
                    <Plus className="h-3 w-3" />
                    {creatingCategory ? 'Creating...' : 'New Category'}
                  </button>
                )}
              </div>
              <Select
                options={categoryOptions}
                required
                error={errors.category?.message}
                {...register('category', { required: 'Pick a category, for example Fuel' })}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Amount (excl. VAT)"
                type="number"
                step="any"
                inputMode="decimal"
                placeholder="e.g. 45.50"
                error={errors.amount?.message}
                {...register('amount', {
                  required: 'Type the amount, for example 45.50',
                  min: { value: 0.01, message: 'Type an amount above 0, for example 45.50' }
                })}
              />

              <Input
                label="Date"
                type="date"
                required
                error={errors.date?.message}
                {...register('date', { required: 'Date is required' })}
              />
            </div>
            <Select
              label="Paid from"
              options={[
                { value: 'Cash', label: 'Cash drawer' },
                { value: 'Bank', label: 'Bank / card' }
              ]}
              {...register('paidFrom')}
            />
            {watch('withVat') && Number(watch('amount')) > 0 && (() => {
              const amt = Number(watch('amount')) || 0
              const inclusive = !!watch('vatInclusive')
              const net = inclusive ? roundMoney(amt / 1.05) : amt
              const vat = inclusive ? roundMoney(amt - net) : roundMoney(amt * 0.05)
              const total = inclusive ? amt : roundMoney(amt + vat)
              return (
                <div className="rounded-lg bg-neutral-50 border border-neutral-200 px-3 py-2 text-sm space-y-0.5">
                  <p><span className="text-neutral-600">Net: </span><span className="font-medium">{formatCurrency(net)}</span></p>
                  <p><span className="text-neutral-600">VAT (5%): </span><span className="font-medium">{formatCurrency(vat)}</span></p>
                  <p><span className="text-neutral-600">Total: </span><span className="font-semibold">{formatCurrency(total)}</span>{inclusive ? ' ✓' : ''}</p>
                </div>
              )
            })()}

            {selectedExpense && selectedExpense.vatAmount == null && !vatLockedByCategory && (
              <div className="rounded-sm bg-white border border-neutral-200 px-3 py-2 mb-2 flex flex-wrap items-center gap-2">
                <span className="text-sm text-warning-fg">No VAT data.</span>
                <button type="button" onClick={() => { setValue('withVat', true); setValue('taxType', 'Standard'); setValue('isTaxClaimable', true); }} className="text-sm px-2 py-1 bg-warning-fg text-white rounded hover:bg-warning-fg">Add 5% VAT</button>
                <button type="button" onClick={() => { setValue('withVat', false); }} className="text-sm px-2 py-1 border border-warning-border rounded hover:bg-warning-border">Keep as No VAT</button>
              </div>
            )}
            {vatLockedByCategory ? (
              <p className="text-sm text-neutral-800 bg-white border border-neutral-200 rounded px-3 py-2">
                VAT auto-set from category default ({selectedCategory?.defaultVatRate ? `${(selectedCategory.defaultVatRate * 100).toFixed(0)}%` : '0%'}
                {selectedCategory?.defaultIsTaxClaimable ? ', Claimable' : ', Non-claimable'}
                {selectedCategory?.defaultIsEntertainment ? ', Entertainment (50% cap)' : ''}).
              </p>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <input type="checkbox" id="editWithVat" {...register('withVat')} className="rounded border-neutral-300" />
                  <label htmlFor="editWithVat" className="text-sm text-neutral-700">Include VAT (5%)</label>
                </div>
                {watch('withVat') && (
                  <div className="mt-2 p-3 bg-primary-50 border border-primary-200 rounded-lg space-y-2">
                    <p className="text-xs text-primary-800">
                      Select whether the amount you enter is <strong>inclusive</strong> (total with VAT) or <strong>exclusive</strong> (net, VAT added on top).
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <input type="checkbox" id="editVatInclusive" {...register('vatInclusive')} className="rounded border-neutral-300" />
                      <label htmlFor="editVatInclusive" className="text-sm text-primary-800 font-medium">Amount includes VAT (VAT-inclusive)</label>
                      <span
                        className="text-primary-600 cursor-help border border-primary-400 rounded-full w-4 h-4 inline-flex items-center justify-center text-xs font-bold"
                        title="Inclusive: enter the total on the receipt (e.g. 105 AED); VAT is extracted. Exclusive: enter net only (e.g. 100 AED); 5% VAT is added."
                      >
                        ?
                      </span>
                    </div>
                  </div>
                )}
                {watch('withVat') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pl-4 border-l-2 border-neutral-200">
                    <Select
                      label="Tax type"
                      options={[
                        { value: 'Standard', label: 'Standard' },
                        { value: 'Petroleum', label: 'Petroleum (no ITC)' },
                        { value: 'Exempt', label: 'Exempt' }
                      ]}
                      {...register('taxType')}
                    />
                    <div className="flex items-center gap-2 pt-6">
                      <input type="checkbox" id="editIsTaxClaimable" {...register('isTaxClaimable')} className="rounded border-neutral-300" />
                      <label htmlFor="editIsTaxClaimable" className="text-sm text-neutral-700">Tax claimable (ITC)</label>
                    </div>
                    <div className="flex items-center gap-2">
                      <input type="checkbox" id="editIsEntertainment" {...register('isEntertainment')} className="rounded border-neutral-300" />
                      <label htmlFor="editIsEntertainment" className="text-sm text-neutral-700">Entertainment (50% cap)</label>
                    </div>
                    <Input label="Partial credit %" type="number" inputMode="numeric" min={0} max={100} step={1} placeholder="100" {...register('partialCreditPct')} />
                  </div>
                )}
              </>
            )}

            {/* BRANCH/ROUTE ASSIGNMENT FIX: Add Branch and Route dropdowns in edit modal */}
            <Select
              label="Branch (Optional)"
              options={[
                { value: '', label: 'Company Level (No Branch)' },
                ...branches.map(branch => ({
                  value: branch.id,
                  label: branch.name
                }))
              ]}
              error={errors.branchId?.message}
              {...register('branchId', {
                onChange: (e) => {
                  setValue('branchId', e.target.value)
                  setValue('routeId', '')
                }
              })}
            />
            {branches.length > 0 && (
              <Select
                label="Route (Optional)"
                options={[
                  { value: '', label: watchedBranchId ? 'Select route' : 'Select branch first' },
                  ...(watchedBranchId ? routes.filter(r => r.branchId === parseInt(watchedBranchId, 10)) : []).map(r => ({
                    value: r.id,
                    label: r.name
                  }))
                ]}
                error={errors.routeId?.message}
                {...register('routeId')}
              />
            )}

            <TextArea
              label="Note"
              placeholder="e.g. Diesel for delivery van"
              rows={3}
              error={errors.note?.message}
              {...register('note')}
            />

            {/* ATTACHMENT FIX: Add receipt/attachment upload in edit modal */}
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-1">
                Receipt/Attachment (Optional)
              </label>
              <div className="mt-1 flex items-center gap-3">
                <label className="cursor-pointer inline-flex items-center px-4 py-2 border border-neutral-300 rounded-md shadow-sm text-sm font-medium text-neutral-700 bg-white hover:bg-neutral-50">
                  <Upload className="h-4 w-4 mr-2" />
                  {attachmentFile ? attachmentFile.name : (selectedExpense?.attachmentUrl ? 'Change File' : 'Choose File')}
                  <input
                    type="file"
                    className="hidden"
                    accept="image/*,.pdf"
                    onChange={handleAttachmentChange}
                  />
                </label>
                {attachmentPreview && (
                  <div className="flex items-center gap-2">
                    {attachmentFile?.type?.startsWith('image/') ? (
                      <img src={attachmentPreview} alt="Preview" className="h-12 w-12 object-cover rounded border" />
                    ) : (
                      <FileText className="h-8 w-8 text-primary-600" />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAttachmentFile(null)
                        setAttachmentPreview(null)
                      }}
                      className="text-error-fg hover:text-red-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
                {selectedExpense?.attachmentUrl && !attachmentFile && (
                  <button
                    type="button"
                    onClick={() => handleDownloadAttachment(selectedExpense)}
                    className="text-primary-600 hover:text-primary-800 flex items-center gap-1 text-sm"
                  >
                    <Eye className="h-4 w-4" />
                    View Current
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs text-neutral-500">Supported: JPG, PNG, GIF, PDF (Max 10MB)</p>
            </div>
          </div>

          <div className="flex justify-end space-x-3">
            <button
              type="button"
              onClick={() => {
                setShowEditModal(false)
                setSelectedExpense(null)
                setAttachmentFile(null)
                setAttachmentPreview(null)
                reset()
              }}
              className="px-4 py-2 border border-neutral-200 rounded-md text-sm font-medium text-neutral-700 bg-white hover:bg-neutral-50"
            >
              Cancel
            </button>
            <LoadingButton
              type="submit"
              loading={uploadingAttachment}
              className="btn btn-primary"
            >
              <Save className="h-4 w-4 mr-2" />
              {uploadingAttachment ? 'Uploading...' : 'Update Expense'}
            </LoadingButton>
          </div>
        </form>
      </Modal>
      {/* Recurring Expenses Modal */}
      {isAdminOrOwner(user) && (
        <Modal
          isOpen={showRecurringModal}
          onClose={() => {
            setShowRecurringModal(false)
          }}
          title="Recurring Expenses"
          size="lg"
        >
          <div className="space-y-4">
            <p className="text-sm text-neutral-600 mb-4">
              Set up expenses that repeat automatically (e.g., monthly rent, weekly fuel).
            </p>
            
            {recurringExpenses.length === 0 ? (
              <div className="text-center py-8 text-neutral-500">
                <Repeat className="h-12 w-12 mx-auto mb-4 text-slate-500" />
                <EmptyState compact title="No recurring expenses configured" />
              </div>
            ) : (
              <div className="space-y-2">
                {recurringExpenses.map((recurring) => (
                  <div key={recurring.id} className="border border-neutral-200 rounded-lg p-4">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-semibold text-neutral-900">{recurring.categoryName}</p>
                        <p className="text-sm text-neutral-600">{formatCurrency(recurring.amount)}</p>
                        <p className="text-xs text-neutral-500 mt-1">
                          {recurring.frequency} • {recurring.isActive ? 'Active' : 'Inactive'}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Bulk VAT Update Modal */}
      <Modal
        isOpen={showBulkVatModal}
        onClose={() => setShowBulkVatModal(false)}
        title="Bulk VAT update"
      >
        {noVatCount === 0 ? (
          <EmptyState compact title="No expenses with missing VAT data." />
        ) : (
          <BulkVatForm
            noVatExpenses={noVatExpenses}
            onApply={async (payload) => {
              setBulkVatSubmitting(true)
              try {
                const res = await expensesAPI.bulkVatUpdate(payload)
                if (res?.success && res?.data) {
                  toast.success(`Updated ${res.data.updated} expense(s). Recalculate VAT Return if needed.`)
                  await fetchExpenses()
                  setShowBulkVatModal(false)
                  window.dispatchEvent(new CustomEvent('dataUpdated'))
                } else toast.error(res?.message || 'Update failed')
              } catch (e) {
                toast.error(e?.response?.data?.message || 'Update failed')
              } finally {
                setBulkVatSubmitting(false)
              }
            }}
            onCancel={() => setShowBulkVatModal(false)}
            submitting={bulkVatSubmitting}
          />
        )}
      </Modal>

      {/* Category VAT settings modal */}
      <Modal
        isOpen={showCategorySettingsModal}
        onClose={() => { setShowCategorySettingsModal(false); setEditingCategoryVat(null) }}
        title="Expense category VAT defaults"
      >
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {categories.map(cat => (
            <div key={cat.id} className="flex items-center justify-between py-2 border-b border-neutral-100">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-neutral-900">{cat.name}</span>
                <span className="text-xs px-2 py-0.5 rounded bg-neutral-100 text-neutral-600">
                  {cat.defaultVatRate ? `${(cat.defaultVatRate * 100).toFixed(0)}% VAT` : '0% VAT'}
                </span>
                {cat.defaultIsTaxClaimable && <span className="text-xs px-2 py-0.5 rounded bg-green-100 text-success-fg">Claimable</span>}
                {cat.defaultIsEntertainment && <span className="text-xs px-2 py-0.5 rounded bg-warning-bg text-warning-fg">Entertainment</span>}
                {cat.vatDefaultLocked && <span className="text-xs px-2 py-0.5 rounded bg-primary-100 text-primary-700">Locked</span>}
              </div>
              <button
                type="button"
                onClick={() => setEditingCategoryVat({ ...cat })}
                className="text-slate-700 hover:text-slate-700 text-sm font-medium"
              >
                Edit
              </button>
            </div>
          ))}
          {categories.length === 0 && <EmptyState compact title="No categories yet" />}
        </div>
      </Modal>

      {/* Edit category VAT defaults modal */}
      <Modal
        isOpen={!!editingCategoryVat}
        onClose={() => setEditingCategoryVat(null)}
        title={editingCategoryVat ? `VAT defaults: ${editingCategoryVat.name}` : ''}
      >
        {editingCategoryVat && (
          <CategoryVatEditInline
            category={editingCategoryVat}
            onSave={async (data) => {
              try {
                const res = await expensesAPI.updateCategory(editingCategoryVat.id, data)
                if (res?.success) {
                  toast.success('Category updated')
                  await fetchCategories()
                  setEditingCategoryVat(null)
                  setShowCategorySettingsModal(false)
                } else toast.error(res?.message || 'Update failed')
              } catch (e) {
                toast.error(e?.response?.data?.message || 'Update failed')
              }
            }}
            onCancel={() => setEditingCategoryVat(null)}
          />
        )}
      </Modal>

      <ConfirmDangerModal
        isOpen={dangerModal.isOpen}
        title={dangerModal.title}
        message={dangerModal.message}
        confirmLabel={dangerModal.confirmLabel}
        showInput={dangerModal.showInput}
        inputPlaceholder={dangerModal.inputPlaceholder}
        defaultValue={dangerModal.defaultValue}
        onConfirm={dangerModal.onConfirm}
        onClose={() => setDangerModal(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  )
}

export default ExpensesPage

