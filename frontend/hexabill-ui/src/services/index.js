import api from './api'
import { toYYYYMMDD } from '../utils/dateFormat'
import { idempotencyHeaders } from './serviceErrors.js'
import { generateUUID } from '../utils/uuid.js'
import { confirmPaymentReply } from '../utils/confirmPaymentReply'

/** Normalize fromDate/toDate in params to YYYY-MM-DD for API compatibility */
const normalizeDateParams = (params = {}) => {
  const norm = { ...params }
  if (params.fromDate) norm.fromDate = toYYYYMMDD(params.fromDate)
  if (params.toDate) norm.toDate = toYYYYMMDD(params.toDate)
  return norm
}

export const authAPI = {
  login: async (credentials) => {
    const response = await api.post('/auth/login', credentials, { _skipRetry: true })
    return response.data
  },

  register: async (userData) => {
    const response = await api.post('/auth/register', userData)
    return response.data
  },

  forgotPassword: async (email) => {
    const response = await api.post('/auth/forgot', { email })
    return response.data
  },

  validateToken: async () => {
    const response = await api.get('/auth/validate')
    return response.data
  },

  getProfile: async () => {
    const response = await api.get('/auth/profile')
    return response.data
  },

  updateProfile: async (data) => {
    const response = await api.put('/auth/profile', data)
    return response.data
  },

  uploadProfilePhoto: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/auth/profile/photo', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    return response.data
  },

  changePassword: async (payload) => {
    const response = await api.put('/auth/profile/password', payload)
    return response.data
  },
}

export const productsAPI = {
  getProducts: async (params = {}, config = {}) => {
    const response = await api.get('/products', { params, ...config })
    return response.data
  },

  getProduct: async (id) => {
    const response = await api.get(`/products/${id}`)
    return response.data
  },

  createProduct: async (product) => {
    const response = await api.post('/products', product)
    return response.data
  },

  updateProduct: async (id, product) => {
    const response = await api.put(`/products/${id}`, product)
    return response.data
  },

  deleteProduct: async (id) => {
    const response = await api.delete(`/products/${id}`)
    return response.data
  },

  activateProduct: async (id) => {
    const response = await api.post(`/products/${id}/activate`)
    return response.data
  },

  adjustStock: async (id, adjustment) => {
    const response = await api.post(`/products/${id}/adjust-stock`, adjustment)
    return response.data
  },

  getStockAdjustments: async (params = {}) => {
    const response = await api.get('/products/stock-adjustments', { params })
    return response.data
  },

  getLowStockProducts: async (page = 1, pageSize = 50) => {
    const response = await api.get('/products/low-stock', { params: { page, pageSize } })
    return response.data
  },

  searchProducts: async (query, limit = 20) => {
    const response = await api.get('/products/search', { params: { q: query, limit } })
    return response.data
  },

  importExcel: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/products/import-excel', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })
    return response.data
  },

  resetAllStock: async () => {
    const response = await api.post('/products/reset-all-stock')
    return response.data
  },

  recomputeStock: async () => {
    const response = await api.post('/products/recompute-stock')
    return response.data
  },

  autoFillMissingBarcodes: async () => {
    const response = await api.post('/products/barcodes/auto-fill-missing')
    return response.data
  },

  downloadBarcodeLabelsPdf: async (body = {}) => {
    const response = await api.post('/products/barcodes/pdf', body, { responseType: 'blob' })
    return response.data
  },

  getStockMovements: async (params = {}) => {
    const response = await api.get('/products/stock-movements', { params })
    return response.data
  },

  bulkUpdatePrices: async (request) => {
    const response = await api.post('/products/bulk-update-prices', request)
    return response.data
  },

  uploadProductImage: async (productId, file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post(`/products/${productId}/upload-image`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })
    return response.data
  },
}

export const productCategoriesAPI = {
  getCategories: async () => {
    const response = await api.get('/productcategories')
    return response.data
  },

  createCategory: async (category) => {
    const response = await api.post('/productcategories', category)
    return response.data
  },

  updateCategory: async (id, category) => {
    const response = await api.put(`/productcategories/${id}`, category)
    return response.data
  },

  deleteCategory: async (id) => {
    const response = await api.delete(`/productcategories/${id}`)
    return response.data
  },
}

export const salesAPI = {
  /** UX-008 / P0-NUM-004: Owner/Admin invoice number correction. silent: the modal shows errors inline (one-toast rule). */
  changeInvoiceNumber: async (saleId, { newInvoiceNumber, reason }, { dryRun = true } = {}) => {
    const response = await api.put(
      `/sales/${saleId}/invoice-number`,
      { newInvoiceNumber: String(newInvoiceNumber), reason: String(reason || '').trim() },
      { params: { dryRun: dryRun ? 'true' : 'false' }, silent: true, _bypassCache: true }
    )
    return response.data
  },

  getSales: async (params = {}, config = {}) => {
    // Sales change constantly; never serve stale list from GET cache (was hiding updated payment status).
    const response = await api.get('/sales', { params, _bypassCache: true, ...config })
    return response.data
  },

  getSale: async (id) => {
    const response = await api.get(`/sales/${id}`, { _bypassCache: true })
    return response.data
  },

  createSale: async (sale) => {
    const response = await api.post('/sales', sale)
    return response.data
  },

  createSaleWithOverride: async (sale, reason) => {
    const response = await api.post('/sales/override', { saleRequest: sale, reason })
    return response.data
  },
  updateSale: async (id, sale) => {
    const response = await api.put(`/sales/${id}`, sale)
    return response.data
  },
  unlockInvoice: async (id, reason) => {
    const response = await api.post(`/sales/${id}/unlock`, { reason })
    return response.data
  },
  deleteSale: async (id) => {
    const response = await api.delete(`/sales/${id}`)
    return response.data
  },

  getInvoicePdf: async (id, options = {}) => {
    try {
      const params = {}
      if (options.format) params.format = options.format
      if (options.width) params.width = options.width
      // layout=body → print on pre-printed letterhead; layout=full → download/share with header+footer
      if (options.layout === 'body' || options.layout === 'full') params.layout = options.layout
      const response = await api.get(`/sales/${id}/pdf`, {
        responseType: 'blob',
        timeout: 120000,
        _bypassCache: true,
        ...(Object.keys(params).length > 0 && { params })
      })

      // Check content type from response headers
      const contentType = response.headers['content-type'] || ''

      // If response status is error or content-type is JSON, it's an error
      if (response.status >= 400 || contentType.includes('application/json')) {
        const text = await response.data.text()
        let errorData
        try {
          errorData = JSON.parse(text)
        } catch {
          throw new Error(`Server error: ${response.status}`)
        }
        throw new Error(errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate PDF')
      }

      // Validate it's actually a PDF blob
      if (!response.data || !(response.data instanceof Blob)) {
        throw new Error('Invalid PDF data received from server')
      }

      // Verify content type is PDF
      if (contentType && !contentType.includes('pdf') && !contentType.includes('application/octet-stream')) {
        console.warn('Unexpected content type for PDF:', contentType)
        // Still return the blob - might be valid PDF with wrong header
      }

      // Valid PDF blob
      return response.data
    } catch (error) {
      // If it's an axios error with response
      if (error.response) {
        const contentType = error.response.headers['content-type'] || ''

        // If error response is JSON (axios auto-parsed it)
        if (contentType.includes('application/json')) {
          const errorData = error.response.data
          const errorMessage = errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate PDF'
          throw new Error(errorMessage)
        }

        // If error response is blob (might be JSON error wrapped as blob)
        if (error.response.data instanceof Blob) {
          try {
            // Read blob as text to check if it's JSON error
            const text = await error.response.data.text()
            if (text.trim().startsWith('{')) {
              const errorData = JSON.parse(text)
              throw new Error(errorData.message || errorData.errors?.join(', ') || 'Failed to generate PDF')
            }
            throw new Error(`Server error: ${error.response.status}`)
          } catch (parseError) {
            if (parseError.message) {
              throw parseError
            }
            throw new Error(`Server error: ${error.response.status}`)
          }
        }
      }

      // Re-throw with message
      throw new Error(error.message || 'Failed to generate PDF')
    }
  },

  getDeliveryNotePdf: async (id, options = {}) => {
    try {
      const params = {}
      if (options.format) params.format = options.format
      // layout=body → print on letterhead; layout=full → download/view with header+footer
      if (options.layout === 'body' || options.layout === 'full') params.layout = options.layout
      else params.layout = 'full'
      const response = await api.get(`/sales/${id}/delivery-note-pdf`, {
        responseType: 'blob',
        timeout: 120000,
        _bypassCache: true,
        ...(Object.keys(params).length > 0 && { params })
      })

      const contentType = response.headers['content-type'] || ''
      if (response.status >= 400 || contentType.includes('application/json')) {
        const text = await response.data.text()
        let errorData
        try {
          errorData = JSON.parse(text)
        } catch {
          throw new Error(`Server error: ${response.status}`)
        }
        throw new Error(errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate delivery note')
      }

      if (!response.data || !(response.data instanceof Blob)) {
        throw new Error('Invalid PDF data received from server')
      }

      return response.data
    } catch (error) {
      if (error.response) {
        const contentType = error.response.headers['content-type'] || ''
        if (contentType.includes('application/json')) {
          const errorData = error.response.data
          throw new Error(errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate delivery note')
        }
        if (error.response.data instanceof Blob) {
          try {
            const text = await error.response.data.text()
            if (text.trim().startsWith('{')) {
              const errorData = JSON.parse(text)
              throw new Error(errorData.message || errorData.errors?.join(', ') || 'Failed to generate delivery note')
            }
            throw new Error(`Server error: ${error.response.status}`)
          } catch (parseError) {
            if (parseError.message) throw parseError
            throw new Error(`Server error: ${error.response.status}`)
          }
        }
      }
      throw new Error(error.message || 'Failed to generate delivery note')
    }
  },

  sendInvoiceEmail: async (id, email) => {
    const response = await api.post(`/sales/${id}/email`, { email })
    return response.data
  },

  getCombinedInvoicesPdf: async (invoiceIds) => {
    try {
      const response = await api.post(`/sales/combined-pdf`,
        { invoiceIds },
        { responseType: 'blob' }
      )

      const contentType = response.headers['content-type'] || ''

      if (response.status >= 400 || contentType.includes('application/json')) {
        const text = await response.data.text()
        try {
          const errorData = JSON.parse(text)
          const errorMessage = errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate combined PDF'
          throw new Error(errorMessage)
        } catch (parseError) {
          throw new Error(`Server error: ${response.status}`)
        }
      }

      return response.data
    } catch (error) {
      if (error.response) {
        const contentType = error.response.headers['content-type'] || ''

        if (contentType.includes('application/json')) {
          const errorData = error.response.data
          const errorMessage = errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate combined PDF'
          throw new Error(errorMessage)
        }

        if (error.response.data instanceof Blob) {
          try {
            const text = await error.response.data.text()
            if (text.trim().startsWith('{')) {
              const errorData = JSON.parse(text)
              throw new Error(errorData.message || errorData.errors?.join(', ') || 'Failed to generate combined PDF')
            }
            throw new Error(`Server error: ${error.response.status}`)
          } catch (parseError) {
            if (parseError.message) {
              throw parseError
            }
            throw new Error(`Server error: ${error.response.status}`)
          }
        }
      }

      throw new Error(error.message || 'Failed to generate combined PDF')
    }
  },

  getNextInvoiceNumber: async () => {
    const response = await api.get('/sales/next-invoice-number')
    return response.data
  },

  // Held Invoice APIs
  holdInvoice: async (name, invoiceData, roundOff = 0) => {
    const response = await api.post('/sales/held', { name, invoiceData, roundOff })
    return response.data
  },

  getHeldInvoices: async () => {
    const response = await api.get('/sales/held')
    return response.data
  },

  deleteHeldInvoice: async (id) => {
    const response = await api.delete(`/sales/held/${id}`)
    return response.data
  },

  // Repeat Last Invoice
  getLastInvoice: async () => {
    const response = await api.get('/sales/last')
    return response.data
  },

  validateInvoiceNumber: async (invoiceNumber, excludeSaleId = null) => {
    const response = await api.post('/sales/validate-invoice-number', {
      invoiceNumber,
      excludeSaleId
    })
    return response.data
  },

  // CRITICAL: Reconcile all invoice payment statuses with actual payments
  // Fixes any discrepancies between Sale.PaymentStatus and Payments table
  reconcilePaymentStatus: async () => {
    const response = await api.post('/sales/reconcile-payment-status')
    return response.data
  },
}

export const recurringInvoicesAPI = {
  getRecurringInvoices: async () => {
    const response = await api.get('/recurring-invoices')
    return response.data
  },
  createRecurringInvoice: async (data) => {
    const response = await api.post('/recurring-invoices', data)
    return response.data
  },
  deleteRecurringInvoice: async (id) => {
    const response = await api.delete(`/recurring-invoices/${id}`)
    return response.data
  },
}

export const purchasesAPI = {
  getPurchases: async (params = {}, config = {}) => {
    const response = await api.get('/purchases', { params, ...config })
    return response.data
  },

  getPurchaseAnalytics: async (params = {}) => {
    const response = await api.get('/purchases/analytics', { params })
    return response.data
  },

  getPurchasePendingSummary: async () => {
    const response = await api.get('/purchases/pending-summary')
    return response.data
  },

  getPurchase: async (id) => {
    const response = await api.get(`/purchases/${id}`)
    return response.data
  },

  createPurchase: async (purchase, idempotencyKey = null) => {
    const response = await api.post('/purchases', purchase, { headers: idempotencyHeaders(idempotencyKey) })
    return response.data
  },

  updatePurchase: async (id, purchase) => {
    const response = await api.put(`/purchases/${id}`, purchase)
    return response.data
  },

  deletePurchase: async (id) => {
    const response = await api.delete(`/purchases/${id}`)
    return response.data
  },

  exportCsv: async (params = {}) => {
    const p = { ...params }
    if (p.startDate) p.startDate = toYYYYMMDD(p.startDate)
    if (p.endDate) p.endDate = toYYYYMMDD(p.endDate)
    const response = await api.get('/purchases/export/csv', { params: p, responseType: 'blob' })
    return response.data
  },

  /** Set IsTaxClaimable = true for all purchases with VAT. Fixes legacy data for VAT Return. */
  bulkSetTaxClaimable: async () => {
    const response = await api.post('/purchases/bulk-set-tax-claimable')
    return response.data
  },
}

export const customersAPI = {
  /** Customers with open bills (live + historical), largest balance first. The page renders its own error card. */
  getPendingSummary: async (config = {}) => {
    const response = await api.get('/customers/pending-summary', { silent: true, ...config })
    return response.data
  },
  getCustomers: async (params = {}, config = {}) => {
    const response = await api.get('/customers', { params, ...config })
    return response.data
  },
  /** Tab counts (all/outstanding/active/overdue/inactive) over the same scope and search as the list. */
  getCustomerFilterCounts: async (params = {}) => {
    const response = await api.get('/customers/filter-counts', { params })
    return response.data
  },

  searchCustomers: async (query, limit = 20) => {
    const response = await api.get('/customers/search', { params: { q: query, limit } })
    return response.data
  },

  getCustomer: async (id, config = {}) => {
    const response = await api.get(`/customers/${id}`, config)
    return response.data
  },

  getCustomerItemPrices: async (customerId, productIds = []) => {
    const params = {}
    if (productIds?.length) params.productIds = productIds.join(',')
    const response = await api.get(`/customers/${customerId}/item-prices`, { params })
    return response.data
  },

  createCustomer: async (customer) => {
    const response = await api.post('/customers', customer)
    return response.data
  },

  updateCustomer: async (id, customer) => {
    const response = await api.put(`/customers/${id}`, customer)
    return response.data
  },

  deleteCustomer: async (id, forceDelete = false) => {
    const response = await api.delete(`/customers/${id}`, {
      params: { forceDelete }
    })
    return response.data
  },

  getCustomerLedger: async (id, params = {}, config = {}) => {
    const { branchId, routeId, staffId, fromDate, toDate } = params
    const query = new URLSearchParams()
    if (branchId != null) query.set('branchId', branchId)
    if (routeId != null) query.set('routeId', routeId)
    if (staffId != null) query.set('staffId', staffId)
    if (fromDate) query.set('fromDate', toYYYYMMDD(fromDate))
    if (toDate) query.set('toDate', toYYYYMMDD(toDate))
    const url = query.toString() ? `/customers/${id}/ledger?${query}` : `/customers/${id}/ledger`
    const response = await api.get(url, config)
    return response.data
  },

  // Totals only (five numbers) for the Reports tab; avoids downloading the full Starplus ledger.
  getCustomerLedgerSummary: async (id, params = {}, config = {}) => {
    const { fromDate, toDate } = params
    const query = new URLSearchParams()
    if (fromDate) query.set('fromDate', toYYYYMMDD(fromDate))
    if (toDate) query.set('toDate', toYYYYMMDD(toDate))
    const url = query.toString() ? `/customers/${id}/ledger-summary?${query}` : `/customers/${id}/ledger-summary`
    const response = await api.get(url, config)
    return response.data
  },

  getCashCustomerLedger: async (config = {}) => {
    const response = await api.get('/customers/cash-customer/ledger', config)
    return response.data
  },

  getOutstandingInvoices: async (id, config = {}) => {
    const response = await api.get(`/customers/${id}/outstanding-invoices`, config)
    return response.data
  },

  recalculateBalance: async (id) => {
    const response = await api.post(`/customers/${id}/recalculate-balance`)
    return response.data
  },

  getCustomerStatement: async (id, fromDate, toDate) => {
    const blobOpts = {
      params: {},
      responseType: 'blob',
      timeout: 120000,
      _bypassCache: true
    }
    if (fromDate) {
      blobOpts.params.fromDate =
        typeof fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : toYYYYMMDD(fromDate)
    }
    if (toDate) {
      blobOpts.params.toDate =
        typeof toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : toYYYYMMDD(toDate)
    }
    try {
      const response = await api.get(`/customers/${id}/statement`, blobOpts)
      const contentType = response.headers['content-type'] || ''
      if (response.status >= 400 || contentType.includes('application/json')) {
        const text = await response.data.text()
        let errorData
        try {
          errorData = JSON.parse(text)
        } catch {
          throw new Error(`Server error: ${response.status}`)
        }
        throw new Error(errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate statement PDF')
      }
      return response.data
    } catch (error) {
      if (error.response?.data instanceof Blob) {
        try {
          const text = await error.response.data.text()
          if (text.trim().startsWith('{')) {
            const errorData = JSON.parse(text)
            const err = new Error(
              errorData.message || errorData.errors?.join(', ') || 'Failed to generate statement PDF'
            )
            if (error._handledByInterceptor) err._handledByInterceptor = true
            throw err
          }
          const err = new Error(`Server error: ${error.response?.status || 500}`)
          if (error._handledByInterceptor) err._handledByInterceptor = true
          throw err
        } catch (parseError) {
          if (parseError instanceof Error && parseError.message) {
            if (error._handledByInterceptor) parseError._handledByInterceptor = true
            throw parseError
          }
          const err = new Error(`Server error: ${error.response?.status || 500}`)
          if (error._handledByInterceptor) err._handledByInterceptor = true
          throw err
        }
      }
      const err = new Error(error.message || 'Failed to generate statement PDF')
      if (error._handledByInterceptor) err._handledByInterceptor = true
      throw err
    }
  },

  getCustomerPendingBillsPdf: async (id, fromDate, toDate) => {
    const params = {}
    if (fromDate) {
      params.fromDate =
        typeof fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : toYYYYMMDD(fromDate)
    }
    if (toDate) {
      params.toDate = typeof toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : toYYYYMMDD(toDate)
    }
    try {
      const response = await api.get(`/customers/${id}/pending-bills-pdf`, {
        params,
        responseType: 'blob',
        timeout: 120000,
        _bypassCache: true
      })
      const contentType = response.headers['content-type'] || ''
      if (response.status >= 400 || contentType.includes('application/json')) {
        const text = await response.data.text()
        let errorData
        try {
          errorData = JSON.parse(text)
        } catch {
          throw new Error(`Server error: ${response.status}`)
        }
        throw new Error(errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate pending bills PDF')
      }
      return response.data
    } catch (error) {
      if (error.response?.data instanceof Blob) {
        try {
          const text = await error.response.data.text()
          if (text.trim().startsWith('{')) {
            const errorData = JSON.parse(text)
            const err = new Error(
              errorData.message || errorData.errors?.join(', ') || 'Failed to generate pending bills PDF'
            )
            if (error._handledByInterceptor) err._handledByInterceptor = true
            throw err
          }
          const err = new Error(`Server error: ${error.response?.status || 500}`)
          if (error._handledByInterceptor) err._handledByInterceptor = true
          throw err
        } catch (parseError) {
          if (parseError instanceof Error && parseError.message) {
            if (error._handledByInterceptor) parseError._handledByInterceptor = true
            throw parseError
          }
          const err = new Error(`Server error: ${error.response?.status || 500}`)
          if (error._handledByInterceptor) err._handledByInterceptor = true
          throw err
        }
      }
      const err = new Error(error.message || 'Failed to generate pending bills PDF')
      if (error._handledByInterceptor) err._handledByInterceptor = true
      throw err
    }
  },
}

export const dailyCloseAPI = {
  getPreview: async (businessDate, openingCash = 0, branchId = null, options = {}) => {
    const params = new URLSearchParams({ businessDate, openingCash: String(openingCash) })
    if (branchId != null) params.set('branchId', String(branchId))
    const response = await api.get(`/daily-close/preview?${params}`, options.signal ? { signal: options.signal } : undefined)
    return response.data
  },
  getStatus: async (businessDate, branchId = null) => {
    const params = new URLSearchParams({ businessDate })
    if (branchId != null) params.set('branchId', String(branchId))
    const response = await api.get(`/daily-close/status?${params}`)
    return response.data
  },
  getHistory: async (from = null, to = null, branchId = null) => {
    const params = new URLSearchParams()
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (branchId != null) params.set('branchId', String(branchId))
    const qs = params.toString()
    const response = await api.get(`/daily-close/history${qs ? `?${qs}` : ''}`)
    return response.data
  },
  save: async (payload) => {
    const response = await api.post('/daily-close', payload)
    return response.data
  },
  reopen: async (payload) => {
    const response = await api.post('/daily-close/reopen', payload)
    return response.data
  },
  getMovements: async (businessDate, branchId = null) => {
    const params = new URLSearchParams({ businessDate })
    if (branchId != null) params.set('branchId', String(branchId))
    const response = await api.get(`/daily-close/movements?${params}`)
    return response.data
  },
  createMovement: async (payload) => {
    const response = await api.post('/daily-close/movements', payload)
    return response.data
  },
  deleteMovement: async (id) => {
    const response = await api.delete(`/daily-close/movements/${id}`)
    return response.data
  }
}

export const paymentsAPI = {
  checkDuplicatePayment: async (customerId, amount, paymentDate) => {
    if (!customerId || !amount || !paymentDate) return { success: true, data: { hasDuplicate: false } }
    const response = await api.get('/payments/duplicate-check', {
      params: { customerId, amount, paymentDate }
    })
    return response.data
  },

  getPayments: async (params = {}, config = {}) => {
    const response = await api.get('/payments', { params, _bypassCache: true, ...config })
    return response.data
  },

  getPayment: async (id) => {
    const response = await api.get(`/payments/${id}`)
    return response.data
  },

  createPayment: async (payment, idempotencyKey = null) => {
    const headers = {}
    // Generate idempotency key if not provided (for duplicate prevention)
    const key = idempotencyKey || generateUUID()
    headers['Idempotency-Key'] = key

    try {
      const response = await api.post('/payments', payment, { headers })
      return await confirmPaymentReply(response.data, () => paymentsAPI.findPaymentByIdempotencyKey(key))
    } catch (error) {
      // Handle HTTP 409 Conflict (concurrent modification)
      if (error.response?.status === 409) {
        throw new Error('CONFLICT: Another user updated this invoice. Please refresh and try again.')
      }
      throw error
    }
  },

  updateChequeStatus: async (id, status) => {
    const response = await api.put(`/payments/${id}/cheque-status`, { status })
    return response.data
  },

  updatePaymentStatus: async (id, status) => {
    const response = await api.put(`/payments/${id}/status`, { status })
    return response.data
  },

  getOutstandingInvoices: async (customerId) => {
    const response = await api.get(`/payments/customers/${customerId}/outstanding-invoices`)
    return response.data
  },

  getInvoiceAmount: async (invoiceId) => {
    const response = await api.get(`/payments/invoices/${invoiceId}/amount`)
    return response.data
  },

  // Reconciliation: was the payment sent with this Idempotency-Key saved? data = saved response, or null when not saved.
  // Bypasses the disconnected read-gate (and retry/toast noise) so a payment whose response was lost can always be
  // confirmed on the server; the caller retries with the reconcile loop if this one is unclear.
  findPaymentByIdempotencyKey: async (idempotencyKey) => {
    const response = await api.get(`/payments/idempotency/${encodeURIComponent(idempotencyKey)}`, {
      silent: true, _skipRetry: true, _skipConnectionGate: true,
    })
    return response.data
  },

  allocatePayment: async (allocation, idempotencyKey = null) => {
    const key = idempotencyKey || generateUUID()
    const response = await api.post('/payments/allocate', allocation, { headers: { 'Idempotency-Key': key } })
    return confirmPaymentReply(response.data, () => paymentsAPI.findPaymentByIdempotencyKey(key))
  },

  updatePayment: async (id, paymentData) => {
    const response = await api.put(`/payments/${id}`, paymentData)
    return response.data
  },

  deletePayment: async (id) => {
    const response = await api.delete(`/payments/${id}`)
    return response.data
  },

  // Admin recovery for a cancelled payment. The server re-applies it and recalculates the invoice and balance.
  restorePayment: async (id, note = null) => {
    const response = await api.post(`/payments/${id}/restore`, null, { params: note ? { note } : undefined })
    return response.data
  },

  generateReceipt: async (paymentId) => {
    const response = await api.post(`/payments/${paymentId}/receipt`)
    return response.data
  },

  generateReceiptBatch: async (paymentIds) => {
    const response = await api.post('/payments/receipt/batch', { paymentIds })
    return response.data
  },

  // Starplus preserved history: LegacyPayments.Id, never a modern Payments.Id.
  generateLegacyReceipt: async (legacyPaymentId) => {
    const response = await api.post(`/payments/receipt/legacy/${legacyPaymentId}`)
    return response.data
  },

  getLegacyReceiptPdf: async (legacyPaymentId, expectedDocumentFingerprint) => {
    try {
      const response = await api.post('/payments/receipt/legacy/pdf', { paymentIds: [legacyPaymentId], expectedDocumentFingerprint },
        { responseType: 'blob', _bypassCache: true, _skipRetry: true })
      if (!(response.data instanceof Blob) || response.data.size === 0 ||
          !String(response.headers?.['content-type'] || response.data.type).includes('application/pdf')) {
        throw new Error('Receipt PDF was not returned. Please reopen the preview and try again.')
      }
      return response.data
    } catch (error) {
      if (error?.response?.data instanceof Blob) {
        try {
          const body = JSON.parse(await error.response.data.text())
          if (body.message) error.message = body.message
        } catch { /* Keep the transport message when the response is not JSON. */ }
      }
      throw error
    }
  },

  getInvoiceReceiptPaymentIds: async (saleId) => {
    const response = await api.get(`/payments/receipt/invoice/${saleId}/payment-ids`, { _bypassCache: true })
    return response.data
  },

  getReceiptPdf: async (paymentIds, expectedDocumentFingerprint) => {
    try {
      const response = await api.post('/payments/receipt/pdf', { paymentIds, expectedDocumentFingerprint },
        { responseType: 'blob', _bypassCache: true, _skipRetry: true })
      if (!(response.data instanceof Blob) || response.data.size === 0 ||
          !String(response.headers?.['content-type'] || response.data.type).includes('application/pdf')) {
        throw new Error('Receipt PDF was not returned. Please reopen the preview and try again.')
      }
      return response.data
    } catch (error) {
      if (error?.response?.data instanceof Blob) {
        try {
          const body = JSON.parse(await error.response.data.text())
          if (body.message) error.message = body.message
        } catch { /* Keep the transport message when the response is not JSON. */ }
      }
      throw error
    }
  },

  getReceiptByPayment: async (paymentId) => {
    const response = await api.get(`/payments/receipt/by-payment/${paymentId}`)
    return response.data
  },

  getCustomerReceipts: async (customerId) => {
    const response = await api.get(`/payments/customers/${customerId}/receipts`)
    return response.data
  },
}

export const expensesAPI = {
  getExpenses: async (params = {}, config = {}) => {
    const response = await api.get('/expenses', { params, ...config })
    return response.data
  },

  getExpensesSummary: async (params = {}) => {
    const response = await api.get('/expenses/summary', { params })
    return response.data
  },

  getVatReadiness: async (params = {}) => {
    const response = await api.get('/expenses/vat-readiness', { params })
    return response.data
  },

  getExpense: async (id) => {
    const response = await api.get(`/expenses/${id}`)
    return response.data
  },

  createExpense: async (expense, idempotencyKey = null) => {
    const response = await api.post('/expenses', expense, { headers: idempotencyHeaders(idempotencyKey) })
    // Some proxy paths historically returned 201 + Location with an empty body.
    // Recover the created expense so the UI does not soft-fail after a real save.
    if (response?.status === 201 && (response.data == null || response.data === '' || !response.data?.success)) {
      const location = response.headers?.location || response.headers?.Location
      const match = typeof location === 'string' ? location.match(/\/expenses\/(\d+)/i) : null
      if (match?.[1]) {
        const fetched = await api.get(`/expenses/${match[1]}`)
        if (fetched?.data?.success) return fetched.data
      }
    }
    return response.data
  },

  updateExpense: async (id, expense) => {
    const response = await api.put(`/expenses/${id}`, expense)
    return response.data
  },

  deleteExpense: async (id) => {
    const response = await api.delete(`/expenses/${id}`)
    return response.data
  },

  getExpenseCategories: async () => {
    const response = await api.get('/expenses/categories')
    return response.data
  },

  getExpensesAggregated: async (params = {}) => {
    const response = await api.get('/expenses/aggregated', { params })
    return response.data
  },

  exportCsv: async (params = {}) => {
    const p = { ...params }
    if (p.fromDate) p.fromDate = toYYYYMMDD(p.fromDate)
    if (p.toDate) p.toDate = toYYYYMMDD(p.toDate)
    const response = await api.get('/expenses/export/csv', { params: p, responseType: 'blob' })
    return response.data
  },

  exportPdf: async (params = {}) => {
    const p = { ...params }
    if (p.fromDate) p.fromDate = toYYYYMMDD(p.fromDate)
    if (p.toDate) p.toDate = toYYYYMMDD(p.toDate)
    const response = await api.get('/expenses/export/pdf', { params: p, responseType: 'blob' })
    return response.data
  },

  createCategory: async (categoryData) => {
    const response = await api.post('/expenses/categories', categoryData)
    return response.data
  },

  updateCategory: async (id, categoryData) => {
    const response = await api.put(`/expenses/categories/${id}`, categoryData)
    return response.data
  },

  bulkVatUpdate: async (payload) => {
    const response = await api.post('/expenses/bulk-vat-update', payload)
    return response.data
  },

  bulkSetClaimable: async (payload) => {
    const response = await api.post('/expenses/bulk-set-claimable', payload)
    return response.data
  },

  bulkDeleteExpenses: async (expenseIds) => {
    const response = await api.post('/expenses/bulk-delete', { expenseIds })
    return response.data
  },

  uploadAttachment: async (expenseId, file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post(`/expenses/${expenseId}/attachment`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })
    return response.data
  },

  approveExpense: async (expenseId) => {
    const response = await api.post(`/expenses/${expenseId}/approve`)
    return response.data
  },

  rejectExpense: async (expenseId, reason) => {
    const response = await api.post(`/expenses/${expenseId}/reject`, { rejectionReason: reason || '' })
    return response.data
  },

  getRecurringExpenses: async () => {
    const response = await api.get('/expenses/recurring')
    return response.data
  },

  createRecurringExpense: async (data) => {
    const response = await api.post('/expenses/recurring', data)
    return response.data
  },

  updateRecurringExpense: async (id, data) => {
    const response = await api.put(`/expenses/recurring/${id}`, data)
    return response.data
  },

  deleteRecurringExpense: async (id) => {
    const response = await api.delete(`/expenses/recurring/${id}`)
    return response.data
  },
}

export const reportsAPI = {
  getDashboardBatch: async (params = {}, config = {}) => {
    const response = await api.get('/dashboard/batch', { params, ...config })
    return response.data
  },

  getSetupStatus: async () => {
    const response = await api.get('/dashboard/setup-status')
    return response.data
  },

  getSummaryReport: async (params = {}, config = {}) => {
    const response = await api.get('/reports/summary', { params: normalizeDateParams(params), ...config })
    return response.data
  },

  getSalesReport: async (params = {}, config = {}) => {
    const response = await api.get('/reports/sales', { params: normalizeDateParams(params), ...config })
    return response.data
  },
  getEnhancedSalesReport: async (params = {}) => {
    const response = await api.get('/reports/sales-enhanced', { params: normalizeDateParams(params) })
    return response.data
  },
  getProductSalesReport: async (params = {}, config = {}) => {
    const response = await api.get('/reports/product-sales', { params: normalizeDateParams(params), ...config })
    return response.data
  },
  getEnhancedProductSalesReport: async (params = {}) => {
    const response = await api.get('/reports/products-enhanced', { params: normalizeDateParams(params) })
    return response.data
  },
  getOutstandingCustomers: async (params = {}, config = {}) => {
    const response = await api.get('/reports/outstanding', { params, ...config })
    return response.data
  },
  getCustomerReport: async (params = {}) => {
    const response = await api.get('/reports/customers-enhanced', { params })
    return response.data
  },
  getAgingReport: async (params = {}, config = {}) => {
    const response = await api.get('/reports/aging', { params, ...config })
    return response.data
  },
  getApAgingReport: async (params = {}, config = {}) => {
    const response = await api.get('/reports/ap-aging', { params, ...config })
    return response.data
  },
  getStockReport: async (params = {}) => {
    const response = await api.get('/reports/stock', { params })
    return response.data
  },
  getComprehensiveSalesLedger: async (params = {}, config = {}) => {
    const response = await api.get('/reports/sales-ledger', { params: normalizeDateParams(params), ...config })
    return response.data
  },

  getBranchComparison: async (params = {}, config = {}) => {
    const response = await api.get('/reports/branch-comparison', { params: normalizeDateParams(params), ...config })
    return response.data
  },
  // P1-02: per-user app activity (Owner/Admin). from/to are Dubai business dates (yyyy-MM-dd).
  getStaffActivity: async ({ from, to } = {}, config = {}) => {
    const response = await api.get('/reports/staff-activity', { params: { from, to }, ...config })
    return response.data
  },

  getStaffPerformance: async (params = {}, config = {}) => {
    const response = await api.get('/reports/staff-performance', { params: normalizeDateParams(params), ...config })
    return response.data
  },

  getChequeReport: async (params = {}, config = {}) => {
    const response = await api.get('/reports/cheque', { params: normalizeDateParams(params), ...config })
    return response.data
  },

  getAISuggestions: async (params = {}, config = {}) => {
    const response = await api.get('/reports/ai-suggestions', { params, ...config })
    return response.data
  },

  getPendingBills: async (params = {}, config = {}) => {
    const response = await api.get('/reports/pending', { params: normalizeDateParams(params), ...config })
    return response.data
  },

  getWorksheetReport: async (params = {}) => {
    const response = await api.get('/reports/worksheet', { params: normalizeDateParams(params) })
    return response.data
  },

  getVatReturn: async (params = {}) => {
    const p = {}
    if (params.from && params.to) {
      p.from = toYYYYMMDD(params.from)
      p.to = toYYYYMMDD(params.to)
    } else if (params.quarter != null && params.year != null) {
      p.quarter = params.quarter
      p.year = params.year
    }
    const response = await api.get('/reports/vat-return', { params: p })
    return response.data
  },

  getVatReturnPeriods: async () => {
    const response = await api.get('/reports/vat-return/periods')
    return response.data
  },

  getVatReturnSuggestPeriod: async () => {
    const response = await api.get('/reports/vat-return/suggest-period')
    return response.data
  },

  calculateVatReturn: async (from, to) => {
    const response = await api.post('/reports/vat-return/calculate', { from: toYYYYMMDD(from), to: toYYYYMMDD(to) }, { _skipRetry: true })
    return response.data
  },

  reviewVatReturnPeriod: async (periodId) => {
    const response = await api.post(`/reports/vat-return/periods/${periodId}/review`)
    return response.data
  },

  lockVatReturnPeriod: async (periodId) => {
    const response = await api.post(`/reports/vat-return/periods/${periodId}/lock`)
    return response.data
  },

  submitVatReturnPeriod: async (periodId) => {
    const response = await api.post(`/reports/vat-return/periods/${periodId}/submit`)
    return response.data
  },

  backfillVatScenario: async () => {
    const response = await api.post('/reports/vat-return/backfill-vat-scenario')
    return response.data
  },

  getVatReturnValidation: async (params) => {
    const p = {}
    if (params.periodId != null) p.periodId = params.periodId
    if (params.from && params.to) {
      p.from = toYYYYMMDD(params.from)
      p.to = toYYYYMMDD(params.to)
    }
    const response = await api.get('/reports/vat-return/validation', { params: p })
    return response.data
  },

  exportVatReturnExcel: async (params = {}) => {
    const p = {}
    if (params.periodId != null) p.periodId = params.periodId
    else if (params.from && params.to) {
      p.from = toYYYYMMDD(params.from)
      p.to = toYYYYMMDD(params.to)
    }
    const response = await api.get('/reports/vat-return/export/excel', { params: p, responseType: 'blob' })
    return response.data
  },

  exportVatReturnCsv: async (params = {}) => {
    const p = {}
    if (params.periodId != null) p.periodId = params.periodId
    else if (params.from && params.to) {
      p.from = toYYYYMMDD(params.from)
      p.to = toYYYYMMDD(params.to)
    }
    const response = await api.get('/reports/vat-return/export/csv', { params: p, responseType: 'blob' })
    return response.data
  },

  exportVatManagementPdf: async (params = {}) => {
    const p = {}
    if (params.periodId != null) p.periodId = params.periodId
    else if (params.from && params.to) {
      p.from = toYYYYMMDD(params.from)
      p.to = toYYYYMMDD(params.to)
    }
    const response = await api.get('/reports/vat-management/export/pdf', { params: p, responseType: 'blob' })
    return response.data
  },

  exportVatManagementExcel: async (params = {}) => {
    const p = {}
    if (params.periodId != null) p.periodId = params.periodId
    else if (params.from && params.to) { p.from = toYYYYMMDD(params.from); p.to = toYYYYMMDD(params.to) }
    const response = await api.get('/reports/vat-management/export/excel', { params: p, responseType: 'blob' })
    return response.data
  },

  exportVatManagementCsv: async (params = {}) => {
    const p = {}
    if (params.periodId != null) p.periodId = params.periodId
    else if (params.from && params.to) { p.from = toYYYYMMDD(params.from); p.to = toYYYYMMDD(params.to) }
    const response = await api.get('/reports/vat-management/export/csv', { params: p, responseType: 'blob' })
    return response.data
  },

  exportVatReturn: async (quarter = 1, year = 2026) => {
    const response = await api.get('/reports/vat-return/export', { params: { quarter, year }, responseType: 'blob' })
    return response.data
  },

  /** Track VAT workflow events (tabs, buttons, zero states) - fire-and-forget. */
  trackVatEvent: async (payload) => {
    try {
      await api.post('/reports/vat-tracking', payload)
    } catch (_) { /* non-blocking */ }
  },

  exportWorksheetPdf: async (params = {}) => {
    const response = await api.get('/reports/worksheet/export/pdf', { params: normalizeDateParams(params), responseType: 'blob' })
    return response.data
  },

  exportPendingBillsPdf: async (params = {}) => {
    const response = await api.get('/reports/pending-bills/export/pdf', { params: normalizeDateParams(params), responseType: 'blob' })
    return response.data
  },

  getExpensesByCategory: async (params = {}, config = {}) => {
    const response = await api.get('/reports/expenses', { params, ...config })
    return response.data
  },

  getSalesVsExpenses: async (params = {}) => {
    const response = await api.get('/reports/sales-vs-expenses', { params })
    return response.data
  },

  exportReportPdf: async (params = {}) => {
    const response = await api.get('/reports/export/pdf', { params: normalizeDateParams(params), responseType: 'blob' })
    return response.data
  },

  exportReportExcel: async (params = {}) => {
    const response = await api.get('/reports/export/excel', { params: normalizeDateParams(params), responseType: 'blob' })
    return response.data
  },

  exportReportCsv: async (params = {}) => {
    const response = await api.get('/reports/export/csv', { params: normalizeDateParams(params), responseType: 'blob' })
    return response.data
  },
}

// Settings API (used by OnboardingWizard and Settings page)
export const settingsAPI = {
  getSettings: async () => {
    const response = await api.get('/settings')
    return response.data
  },
  getCompanySettings: async () => {
    const response = await api.get('/settings/company')
    return response.data
  },
  updateSettings: async (settings) => {
    const response = await api.put('/settings', settings)
    return response.data
  },
  clearData: async (payload) => {
    const response = await api.post('/settings/clear-data', payload)
    return response.data
  },
  getAuditLogs: async (page = 1, pageSize = 20, filters = {}) => {
    const params = { page, pageSize }
    if (filters?.action) params.action = filters.action
    if (filters?.fromDate) params.fromDate = filters.fromDate
    if (filters?.toDate) params.toDate = filters.toDate
    if (filters?.q) params.q = filters.q
    if (filters?.userId) params.userId = filters.userId
    const response = await api.get('/settings/audit-logs', { params })
    return response.data
  },
  getAuditLog: async (id) => {
    const response = await api.get(`/settings/audit-logs/${id}`)
    return response.data
  },
  getAuditActors: async () => {
    const response = await api.get('/settings/audit-logs/actors')
    return response.data
  }
}

export const usersAPI = {
  getMyAssignedRoutes: async () => {
    const response = await api.get('/users/me/assigned-routes')
    return response.data
  },
  pingMe: async () => {
    const response = await api.patch('/users/me/ping', null, { silent: true })
    return response.data
  }
}

export const adminAPI = {
  getSettings: async () => {
    const response = await api.get('/settings')
    return response.data
  },

  updateSettings: async (settings) => {
    const response = await api.put('/settings', settings)
    return response.data
  },

  getLogo: async () => {
    const response = await api.get('/admin/logo')
    return response.data
  },

  uploadLogo: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/admin/logo/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })
    return response.data
  },

  deleteLogo: async () => {
    const response = await api.delete('/admin/logo')
    return response.data
  },

  getLogoPdfStatus: async () => {
    const response = await api.get('/admin/logo/pdf-status')
    return response.data
  },

  uploadStamp: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/admin/stamp/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    return response.data
  },

  deleteStamp: async () => {
    const response = await api.delete('/admin/stamp')
    return response.data
  },

  uploadSignature: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/admin/signature/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    return response.data
  },

  deleteSignature: async () => {
    const response = await api.delete('/admin/signature')
    return response.data
  },

  getLogoDataUri: async () => {
    const response = await api.get('/settings/logo-data-uri', { silent: true })
    return response.data
  },

  createBackup: async () => {
    const response = await api.post('/admin/backup')
    return response.data
  },

  createFullBackup: async (exportToDesktop = false) => {
    const response = await api.post(`/admin/backup/full?exportToDesktop=${exportToDesktop}`)
    return response.data
  },

  getBackups: async () => {
    const response = await api.get('/admin/backups')
    return response.data
  },

  getBackupList: async () => {
    const response = await api.get('/admin/backup/list')
    return response.data
  },

  downloadBackup: async (fileName) => {
    const response = await api.get(`/admin/backup/download/${fileName}`, { responseType: 'blob' })
    return response.data
  },

  restoreBackup: async (fileName) => {
    const response = await api.post('/admin/backup/restore', { fileName })
    return response.data
  },

  restoreBackupFromUpload: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/admin/backup/restore-upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    return response.data
  },

  deleteBackup: async (fileName) => {
    const response = await api.delete(`/admin/backup/${fileName}`)
    return response.data
  },

  emailBackup: async (fileName, email) => {
    const response = await api.post('/admin/backup/email', { fileName, email })
    return response.data
  },

  getAuditLogs: async (params = {}) => {
    const response = await api.get('/admin/audit-logs', { params })
    return response.data
  },

  getUsers: async (params = {}) => {
    const response = await api.get('/users', { params })
    return response.data
  },

  createUser: async (userData) => {
    const response = await api.post('/users', userData)
    return response.data
  },

  updateUser: async (id, userData) => {
    const response = await api.put(`/users/${id}`, userData)
    return response.data
  },

  resetPassword: async (id, passwordData) => {
    const response = await api.put(`/users/${id}/reset-password`, passwordData)
    return response.data
  },

  // P1-02: enable or disable sign-in; disabling signs the user out everywhere.
  setUserStatus: async (id, isActive) => {
    const response = await api.patch(`/users/${id}/status`, { isActive })
    return response.data
  },

  getUserActivity: async (userId, limit = 50) => {
    const response = await api.get(`/admin/users/${userId}/activity`, { params: { limit } })
    return response.data
  },

  deleteUser: async (id) => {
    const response = await api.delete(`/users/${id}`)
    return response.data
  },

  getSessions: async (limit = 100) => {
    const response = await api.get('/admin/sessions', { params: { limit } })
    return response.data
  },
}

// Import API - Sales Ledger (Excel/CSV from old app)
export const importAPI = {
  parseSalesLedger: async (file, maxRows = 500) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post(`/import/sales-ledger/parse?maxRows=${maxRows}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    return response.data
  },
  applySalesLedger: async (body) => {
    const response = await api.post('/import/sales-ledger/apply', body)
    return response.data
  }
}

// Alerts API
export const alertsAPI = {
  getAlerts: async (params = {}) => {
    const response = await api.get('/alerts', { params })
    return response.data
  },
  getUnreadCount: async () => {
    const response = await api.get('/alerts/unread-count')
    return response.data
  },
  markAsRead: async (id) => {
    const response = await api.post(`/alerts/${id}/read`)
    return response.data
  },
  markAsResolved: async (id) => {
    const response = await api.post(`/alerts/${id}/resolve`)
    return response.data
  },
  markAllAsRead: async () => {
    const response = await api.post('/alerts/mark-all-read')
    return response.data
  },
  markAllAsResolved: async () => {
    const response = await api.post('/alerts/resolve-all')
    return response.data
  },
  clearResolved: async () => {
    const response = await api.post('/alerts/clear-resolved')
    return response.data
  }
}

// Validation API (Admin only)
export const validationAPI = {
  validateCustomer: async (customerId) => {
    const response = await api.get(`/validation/customer/${customerId}`)
    return response.data
  },
  detectMismatches: async () => {
    const response = await api.get('/validation/detect-mismatches')
    return response.data
  },
  fixCustomer: async (customerId) => {
    const response = await api.post(`/validation/fix-customer/${customerId}`)
    return response.data
  },
  fixAll: async () => {
    const response = await api.post('/validation/fix-all')
    return response.data
  },
  recalculateCustomer: async (customerId) => {
    const response = await api.post(`/validation/recalculate/${customerId}`)
    return response.data
  }
}

// Returns API
export const returnsAPI = {
  createSaleReturn: async (data, idempotencyKey = null) => {
    const response = await api.post('/returns/sales', data, { headers: idempotencyHeaders(idempotencyKey) })
    return response.data
  },
  createPurchaseReturn: async (data, idempotencyKey = null) => {
    const response = await api.post('/returns/purchases', data, { headers: idempotencyHeaders(idempotencyKey) })
    return response.data
  },
  getSaleReturns: async (saleId = null, reportParams = null) => {
    const params = { ...(saleId ? { saleId } : {}), ...(reportParams || {}) }
    const response = await api.get('/returns/sales', { params })
    return response.data
  },
  getSaleReturnsPaged: async (params = {}, config = {}) => {
    const response = await api.get('/returns/sales', { params, ...config })
    return response.data
  },
  getCreditNotes: async (params = {}, config = {}) => {
    const response = await api.get('/returns/credit-notes', { params, ...config })
    return response.data
  },
  getDamageReport: async (params = {}, config = {}) => {
    const response = await api.get('/returns/damage-report', { params, ...config })
    return response.data
  },
  getDamageCategories: async (config = {}) => {
    const response = await api.get('/returns/damage-categories', config)
    return response.data
  },
  getFeatureFlags: async (config = {}) => {
    const response = await api.get('/returns/feature-flags', config)
    return response.data
  },
  approveSaleReturn: async (id) => {
    const response = await api.patch(`/returns/sales/${id}/approve`)
    return response.data
  },
  rejectSaleReturn: async (id) => {
    const response = await api.patch(`/returns/sales/${id}/reject`)
    return response.data
  },
  deleteSaleReturn: async (id) => {
    const response = await api.delete(`/returns/sales/${id}`)
    return response.data
  },
  applyCreditNote: async (creditNoteId, body) => {
    const response = await api.post(`/returns/credit-notes/${creditNoteId}/apply`, body)
    return response.data
  },
  refundCreditNote: async (creditNoteId) => {
    const response = await api.post(`/returns/credit-notes/${creditNoteId}/refund`)
    return response.data
  },
  getReturnBillPdf: async (returnId) => {
    try {
      const response = await api.get(`/returns/sales/${returnId}/pdf`, { responseType: 'blob' })
      const contentType = response.headers['content-type'] || ''
      if (response.status >= 400 || contentType.includes('application/json')) {
        const text = await response.data.text()
        try {
          const errorData = JSON.parse(text)
          throw new Error(errorData?.message || errorData?.errors?.join(', ') || 'Failed to generate return bill PDF')
        } catch (parseError) {
          throw new Error(`Server error: ${response.status}`)
        }
      }
      return response.data
    } catch (error) {
      if (error.response?.data instanceof Blob) {
        try {
          const text = await error.response.data.text()
          if (text.trim().startsWith('{')) {
            const errorData = JSON.parse(text)
            throw new Error(errorData.message || errorData.errors?.join(', ') || 'Failed to generate return bill PDF')
          }
          throw new Error(`Server error: ${error.response?.status || 500}`)
        } catch (parseError) {
          if (parseError.message) throw parseError
          throw new Error(`Server error: ${error.response?.status || 500}`)
        }
      }
      throw new Error(error.message || 'Failed to generate return bill PDF')
    }
  },
  getPurchaseReturns: async (purchaseId = null) => {
    const params = purchaseId ? { purchaseId } : {}
    const response = await api.get('/returns/purchases', { params })
    return response.data
  }
}

// Profit API
export const profitAPI = {
  getProfitReport: async (fromDate, toDate, config = {}) => {
    const response = await api.get('/profit/report', {
      params: { fromDate, toDate },
      ...config
    })
    return response.data
  },
  getProductProfit: async (fromDate, toDate) => {
    const response = await api.get('/profit/products', {
      params: { fromDate, toDate }
    })
    return response.data
  },
  getDailyProfit: async (date) => {
    const response = await api.get('/profit/daily', {
      params: { date }
    })
    return response.data
  },
  getBranchProfit: async (fromDate, toDate, config = {}) => {
    const response = await api.get('/profit/branch-breakdown', {
      params: { fromDate, toDate },
      ...config
    })
    return response.data
  },
  /** Profit & Margin Inspector: summary, daily trend and invoice -> line cost drill-down. Dates are Dubai business dates (YYYY-MM-DD). */
  getBreakdown: async (params) => {
    const response = await api.get('/profit/breakdown', { params })
    return response.data
  },
  /** Re-sync sale cost snapshots in the range from the latest verified purchase cost (audited). */
  recalculateCosts: async (fromDate, toDate) => {
    const response = await api.post('/profit/recalculate-costs', null, { params: { fromDate, toDate } })
    return response.data
  },
  /** Export P&L as PDF for accountant (#58). Returns blob; caller creates download. */
  exportProfitLossPdf: async (fromDate, toDate) => {
    const response = await api.get('/profit/export/pdf', {
      params: { fromDate, toDate },
      responseType: 'blob'
    })
    return response.data
  }
}

// Stock Adjustments API
export const stockAdjustmentsAPI = {
  createAdjustment: async (data) => {
    const response = await api.post('/stockadjustments', data)
    return response.data
  },
  getAdjustments: async (productId = null, fromDate = null, toDate = null) => {
    const params = {}
    if (productId) params.productId = productId
    if (fromDate) params.fromDate = fromDate
    if (toDate) params.toDate = toDate
    const response = await api.get('/stockadjustments', { params })
    return response.data
  }
}

// Suppliers API
export const suppliersAPI = {
  getSupplierBalance: async (supplierName) => {
    const response = await api.get(`/suppliers/balance/${encodeURIComponent(supplierName)}`)
    return response.data
  },
  getSupplierTransactions: async (supplierName, fromDate = null, toDate = null) => {
    const params = {}
    if (fromDate) params.fromDate = fromDate
    if (toDate) params.toDate = toDate
    const response = await api.get(`/suppliers/transactions/${encodeURIComponent(supplierName)}`, { params })
    return response.data
  },
  // Deactivated suppliers are returned only when asked for ("Include deactivated" on the Suppliers page).
  getAllSuppliersSummary: async ({ includeInactive = false } = {}, config = {}) => {
    const response = await api.get('/suppliers/summary', { params: includeInactive ? { includeInactive: true } : {}, ...config })
    return response.data
  },
  searchSuppliers: async (query, limit = 20) => {
    const response = await api.get('/suppliers/search', { params: { q: query, limit } })
    return response.data
  },
  recordPayment: async (supplierName, data) => {
    const response = await api.post(`/suppliers/${encodeURIComponent(supplierName)}/payments`, data)
    return response.data
  },
  createLedgerCredit: async (supplierName, data) => {
    const response = await api.post(`/suppliers/${encodeURIComponent(supplierName)}/ledger-credits`, data)
    return response.data
  },
  updatePayment: async (supplierName, paymentId, data) => {
    const response = await api.put(`/suppliers/${encodeURIComponent(supplierName)}/payments/${paymentId}`, data)
    return response.data
  },
  deletePayment: async (supplierName, paymentId) => {
    const response = await api.delete(`/suppliers/${encodeURIComponent(supplierName)}/payments/${paymentId}`)
    return response.data
  },
  createSupplier: async (data) => {
    const response = await api.post('/suppliers', data)
    return response.data
  },
  getSupplier: async (supplierName, options = {}) => {
    const response = await api.get(`/suppliers/by-name/${encodeURIComponent(supplierName)}`, {
      ...(options.bypassCache ? { _bypassCache: true } : {})
    })
    return response.data
  },
  updateSupplier: async (supplierName, data) => {
    const response = await api.put(`/suppliers/${encodeURIComponent(supplierName)}`, data)
    return response.data
  },
  deleteSupplier: async (supplierName) => {
    const response = await api.delete(`/suppliers/${encodeURIComponent(supplierName)}`)
    return response.data
  },
  getSupplierStatement: async (supplierName, fromDate, toDate) => {
    const blobOpts = {
      params: {},
      responseType: 'blob',
      timeout: 120000,
      _bypassCache: true
    }
    if (fromDate) blobOpts.params.fromDate = fromDate
    if (toDate) blobOpts.params.toDate = toDate
    try {
      const response = await api.get(`/suppliers/${encodeURIComponent(supplierName)}/statement`, blobOpts)
      const contentType = response.headers['content-type'] || ''
      if (response.status >= 400 || contentType.includes('application/json')) {
        const text = await response.data.text()
        let errorData
        try { errorData = JSON.parse(text) } catch { throw new Error('Could not generate the statement.') }
        throw new Error(errorData?.message || 'Could not generate the statement.')
      }
      return response.data
    } catch (error) {
      if (error.response?.data instanceof Blob) {
        try {
          const text = await error.response.data.text()
          const errorData = text.trim().startsWith('{') ? JSON.parse(text) : null
          const err = new Error(errorData?.message || 'Could not generate the statement.')
          if (error._handledByInterceptor) err._handledByInterceptor = true
          throw err
        } catch (parseError) {
          if (parseError instanceof Error && parseError.message && parseError.message !== 'Could not generate the statement.') throw parseError
          const err = parseError instanceof Error ? parseError : new Error('Could not generate the statement.')
          if (error._handledByInterceptor) err._handledByInterceptor = true
          throw err
        }
      }
      if (error._handledByInterceptor && error instanceof Error) throw error
      const err = new Error(error.message || 'Could not generate the statement.')
      if (error._handledByInterceptor) err._handledByInterceptor = true
      throw err
    }
  }
}

// Backup API
export const backupAPI = {
  createBackup: async (downloadToBrowser = false, uploadToGoogleDrive = false, sendEmail = false, includeInvoicePdfs = false) => {
    const response = await api.post('/backup/create', null, {
      params: { downloadToBrowser, uploadToGoogleDrive, sendEmail, includeInvoicePdfs },
      responseType: downloadToBrowser ? 'blob' : 'json'
    })
    if (downloadToBrowser && response.data instanceof Blob) {
      // Handle blob download
      const url = window.URL.createObjectURL(response.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `HexaBill_Backup_${new Date().toISOString().replace(/[:.]/g, '-')}.zip`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
      return { success: true, message: 'Backup downloaded' }
    }
    return response.data
  },
  createFullBackup: async (downloadToBrowser = false, includeInvoicePdfs = false) => {
    const response = await api.post('/backup/create', null, {
      params: { downloadToBrowser, uploadToGoogleDrive: false, sendEmail: false, includeInvoicePdfs },
      responseType: downloadToBrowser ? 'blob' : 'json'
    })
    if (downloadToBrowser && response.data instanceof Blob) {
      // Handle blob download
      const url = window.URL.createObjectURL(response.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `HexaBill_FullBackup_${new Date().toISOString().replace(/[:.]/g, '-')}.zip`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
      return { success: true, message: 'Full backup downloaded' }
    }
    return response.data
  },
  getBackups: async () => {
    const response = await api.get('/backup/list')  // FIXED: Use backup endpoint not admin
    return response.data
  },
  getSchedule: async () => {
    const response = await api.get('/backup/schedule')
    return response.data
  },
  saveSchedule: async (dto) => {
    const response = await api.post('/backup/schedule', dto)
    return response.data
  },
  restoreBackup: async (fileName, uploadedFilePath = null) => {
    const response = await api.post('/backup/restore', {
      fileName,
      uploadedFilePath
    })
    return response.data
  },
  restoreBackupFromFile: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/backup/restore-upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })
    return response.data
  },
  deleteBackup: async (fileName) => {
    const response = await api.delete(`/backup/${encodeURIComponent(fileName)}`)
    return response.data
  },
  downloadBackup: async (fileName) => {
    const response = await api.get(`/backup/download/${encodeURIComponent(fileName)}`, {
      responseType: 'blob'
    })
    return response.data
  },
  getLocalStatus: async () => {
    const response = await api.get('/backup/local/status')
    return response.data
  },
  createPairingCode: async () => {
    const response = await api.post('/backup/devices/pairing')
    return response.data
  },
  saveDeviceSchedule: async (deviceId, dto) => {
    const response = await api.put(`/backup/devices/${deviceId}/schedule`, dto)
    return response.data
  },
  revokeDevice: async (deviceId) => {
    const response = await api.post(`/backup/devices/${deviceId}/revoke`)
    return response.data
  },
  previewBackup: async (fileName) => {
    const response = await api.post('/backup/preview', { fileName })
    return response.data
  },
  previewBackupUpload: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post('/backup/preview-upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    return response.data
  }
}

// Seed demo data (100 customers, 20 products, 50 sales) - for testing
export const seedAPI = {
  seedDemo: async () => {
    const response = await api.post('/seed/demo')
    return response.data
  }
}

// Subscription API
export const subscriptionAPI = {
  getPlans: async () => {
    const response = await api.get('/subscription/plans')
    return response.data
  },

  getPlan: async (id) => {
    const response = await api.get(`/subscription/plans/${id}`)
    return response.data
  },

  getCurrentSubscription: async () => {
    const response = await api.get('/subscription/current')
    return response.data
  },

  /** Create Stripe Checkout Session; returns { url, sessionId }. If gateway not configured, use createSubscription for trial. */
  createCheckoutSession: async (planId, billingCycle = 'Monthly', successUrl, cancelUrl) => {
    const response = await api.post('/subscription/checkout-session', {
      planId,
      billingCycle,
      successUrl: successUrl || `${window.location.origin}/subscription-plans?success=1`,
      cancelUrl: cancelUrl || `${window.location.origin}/subscription-plans?cancel=1`
    })
    return response.data
  },

  createSubscription: async (planId, billingCycle = 'Monthly') => {
    const response = await api.post('/subscription', {
      planId,
      billingCycle
    })
    return response.data
  },

  updateSubscription: async (id, planId, billingCycle) => {
    const response = await api.put(`/subscription/${id}`, {
      planId,
      billingCycle
    })
    return response.data
  },

  cancelSubscription: async (id, reason) => {
    const response = await api.post(`/subscription/${id}/cancel`, { reason })
    return response.data
  },

  renewSubscription: async (id) => {
    const response = await api.post(`/subscription/${id}/renew`)
    return response.data
  },

  getLimits: async () => {
    const response = await api.get('/subscription/limits')
    return response.data
  },

  checkFeature: async (feature) => {
    const response = await api.get(`/subscription/features/${feature}`)
    return response.data
  },

  getMetrics: async () => {
    const response = await api.get('/subscription/metrics')
    return response.data
  }
}

// Reset API
export const resetAPI = {
  getSystemSummary: async () => {
    const response = await api.get('/reset/summary')
    return response.data
  },
  getOwnerSummary: async () => {
    const response = await api.get('/reset/owner-summary')
    return response.data
  },
  executeReset: async (createBackup, clearAuditLogs, confirmationText) => {
    const response = await api.post('/reset/execute', {
      createBackup,
      clearAuditLogs,
      confirmationText
    })
    return response.data
  },
  resetOwnerData: async (confirmationText) => {
    const response = await api.post('/reset/owner-reset', {
      confirmationText
    })
    return response.data
  }
}

// Super Admin Tenant Management API
export const superAdminAPI = {
  getPlatformDashboard: async () => {
    const response = await api.get('/superadmin/tenant/dashboard')
    return response.data
  },

  getTenantActivity: async () => {
    const response = await api.get('/superadmin/tenant-activity')
    return response.data
  },

  /** Global search across all tenants (invoices + customers). SystemAdmin only. #44 */
  globalSearch: async (q, limit = 25) => {
    const response = await api.get('/superadmin/globalsearch', { params: { q: q || undefined, limit } })
    return response.data
  },

  getTenants: async (params = {}) => {
    const response = await api.get('/superadmin/tenant', { params })
    return response.data
  },

  getTenant: async (id) => {
    const response = await api.get(`/superadmin/tenant/${id}`)
    return response.data
  },

  getTenantDetail: async (id) => {
    const response = await api.get(`/superadmin/tenant/${id}`)
    return response.data
  },

  /** Tenant invoices (read-only, no impersonation). #50 */
  getTenantInvoices: async (tenantId, page = 1, pageSize = 20) => {
    const response = await api.get(`/superadmin/tenant/${tenantId}/invoices`, { params: { page, pageSize } })
    return response.data
  },

  /** Tenant subscription/payment history. #51 */
  getTenantPaymentHistory: async (tenantId) => {
    const response = await api.get(`/superadmin/tenant/${tenantId}/payment-history`)
    return response.data
  },

  /** Export tenant data (invoices, customers, products) as ZIP. #52. Returns blob; use downloadTenantExport for download. */
  getTenantExport: async (tenantId) => {
    const response = await api.get(`/superadmin/tenant/${tenantId}/export`, { responseType: 'blob' })
    return response
  },

  createTenant: async (tenantData) => {
    const response = await api.post('/superadmin/tenant', tenantData)
    return response.data
  },

  updateTenant: async (id, tenantData) => {
    const response = await api.put(`/superadmin/tenant/${id}`, tenantData)
    return response.data
  },

  /** SystemAdmin: set VAT profit-form basis with audited effective-dated history. */
  updateTenantVatCalculationBasis: async (tenantId, { basis, effectiveFrom }) => {
    const response = await api.put(`/superadmin/tenant/${tenantId}/vat-calculation-basis`, {
      basis,
      effectiveFrom: effectiveFrom || undefined
    })
    return response.data
  },

  suspendTenant: async (id, reason) => {
    const response = await api.put(`/superadmin/tenant/${id}/suspend`, { reason })
    return response.data
  },

  activateTenant: async (id) => {
    const response = await api.put(`/superadmin/tenant/${id}/activate`)
    return response.data
  },

  clearTenantData: async (id) => {
    const response = await api.post(`/superadmin/tenant/${id}/clear-data`, {})
    return response.data
  },

  updateTenantSubscription: async (id, data) => {
    const response = await api.put(`/superadmin/tenant/${id}/subscription`, data)
    return response.data
  },

  getSubscriptionPlans: async () => {
    const response = await api.get('/subscription/plans')
    return response.data
  },

  /** Platform revenue report: MRR trend, new signups, churn. SystemAdmin only. #45 */
  getRevenueReport: async () => {
    const response = await api.get('/subscription/revenue-report')
    return response.data
  },

  /** Tenant onboarding tracker: completion steps per tenant; optional incomplete-only. SystemAdmin only. #46 */
  getOnboardingReport: async (incompleteOnly = false) => {
    const response = await api.get('/superadmin/onboarding-report', { params: { incompleteOnly } })
    return response.data
  },

  /** Read-only SQL console. SELECT only; 30s timeout, 1000 row limit. SystemAdmin only. #47 */
  executeSql: async (query) => {
    const response = await api.post('/superadmin/sql-console', { query })
    return response.data
  },

  /** Bulk tenant actions: extend_trial (days), send_announcement (title, message). SystemAdmin only. #48 */
  bulkAction: async (payload) => {
    const response = await api.post('/superadmin/tenant/bulk-actions', payload)
    return response.data
  },

  getTenantUsage: async (id) => {
    const response = await api.get(`/superadmin/tenant/${id}/usage`)
    return response.data
  },

  getTenantHealth: async (id) => {
    const response = await api.get(`/superadmin/tenant/${id}/health`)
    return response.data
  },

  /** This tenant's API request count (last 60 min). For usage/rate visibility. */
  getTenantRequestUsage: async (tenantId) => {
    const response = await api.get(`/superadmin/tenant/${tenantId}/activity`)
    return response.data
  },

  getTenantLimits: async (id) => {
    const response = await api.get(`/superadmin/tenant/${id}/limits`)
    return response.data
  },

  updateTenantLimits: async (id, data) => {
    const response = await api.put(`/superadmin/tenant/${id}/limits`, data)
    return response.data
  },

  getTenantFeatures: async (tenantId) => {
    const response = await api.get(`/superadmin/tenant/${tenantId}/features`)
    return response.data
  },

  updateTenantFeatures: async (tenantId, features) => {
    // Convert object to array if needed
    // Backend expects List<string> of enabled feature keys
    const featuresArray = Array.isArray(features) 
      ? features 
      : Object.entries(features)
          .filter(([_, enabled]) => enabled)
          .map(([key, _]) => {
            // Map frontend keys to backend keys
            const keyMap = {
              invoicing: 'invoicing',
              pos: 'pos',
              inventory: 'inventory',
              purchases: 'purchases',
              expenses: 'expenses',
              reports: 'reports',
              customers: 'customers',
              multiCurrency: 'multi_currency',
              staffLogin: 'staff_login',
              branchManagement: 'branch_management',
              routeManagement: 'route_management',
              dataImport: 'data_import',
              backup: 'backup',
              salesLedger: 'sales_ledger',
              priceList: 'price_list',
              localBackupAgent: 'localBackupAgent',
              sharedLegalWorkspace: 'shared_legal_workspace',
    receiptSnapshots: 'receipt_snapshots',
              settlementAdjustments: 'settlement_adjustments',
              dailyClose: 'daily_close',
              saleCostSnapshots: 'sale_cost_snapshots',
              purchaseCostSnapshots: 'purchase_cost_snapshots',
              vatBasisEffectiveDating: 'vat_basis_effective_dating',
              stockLock: 'stock_lock',
              invoiceDeleteOwnerOnly: 'invoice_delete_owner_only'
            }
            return keyMap[key] || key
          })
    
    const response = await api.put(`/superadmin/tenant/${tenantId}/features`, featuresArray)
    return response.data
  },

  updateTenantFeature: async (tenantId, key, enabled) => {
    // Get current features, toggle one, save
    const current = await superAdminAPI.getTenantFeatures(tenantId)
    const currentArray = current?.data?.features || []
    const newArray = enabled
      ? [...currentArray.filter(k => k !== key), key] // Add if not already present
      : currentArray.filter(k => k !== key) // Remove
    return superAdminAPI.updateTenantFeatures(tenantId, newArray)
  },

  deleteTenant: async (id) => {
    const response = await api.delete(`/superadmin/tenant/${id}`)
    return response.data
  },

  unlockLogin: async (email) => {
    const response = await api.post('/superadmin/unlock-login', { email })
    return response.data
  },

  lockLogin: async (email, durationMinutes = 15) => {
    const response = await api.post('/superadmin/lock-login', { email, durationMinutes })
    return response.data
  },

  addTenantUser: async (tenantId, userData) => {
    const response = await api.post(`/superadmin/tenant/${tenantId}/users`, userData)
    return response.data
  },

  updateTenantUser: async (tenantId, userId, userData) => {
    const response = await api.put(`/superadmin/tenant/${tenantId}/users/${userId}`, userData)
    return response.data
  },

  deleteTenantUser: async (tenantId, userId) => {
    const response = await api.delete(`/superadmin/tenant/${tenantId}/users/${userId}`)
    return response.data
  },

  resetTenantUserPassword: async (tenantId, userId, passwordData) => {
    const response = await api.put(`/superadmin/tenant/${tenantId}/users/${userId}/reset-password`, passwordData)
    return response.data
  },

  forceLogoutTenantUser: async (tenantId, userId) => {
    const response = await api.post(`/superadmin/tenant/${tenantId}/users/${userId}/force-logout`)
    return response.data
  },

  getDuplicateDataPreview: async (targetTenantId, sourceTenantId, dataTypes) => {
    const types = Array.isArray(dataTypes) ? dataTypes.join(',') : (dataTypes || 'Products,Settings')
    const response = await api.get(`/superadmin/tenant/${targetTenantId}/duplicate-data/preview`, { params: { sourceTenantId, dataTypes: types } })
    return response.data
  },

  duplicateDataToTenant: async (targetTenantId, sourceTenantId, dataTypes) => {
    const response = await api.post(`/superadmin/tenant/${targetTenantId}/duplicate-data`, { sourceTenantId, dataTypes })
    return response.data
  },

  getPlatformHealth: async () => {
    const response = await api.get('/superadmin/platform-health')
    return response.data
  },

  getErrorLogs: async (limit = 100, includeResolved = false) => {
    const response = await api.get('/error-logs', { params: { limit, includeResolved } })
    return response.data
  },

  /** Alert summary for Super Admin bell: unresolved count, last 24h/1h, recent items. #49 */
  getAlertSummary: async () => {
    const response = await api.get('/superadmin/alert-summary')
    return response.data
  },

  // Grouped errors for the platform owner: list, close, weekly report and its web address.
  getErrorGroups: async (days = 7, resolved = false) => (await api.get('/superadmin/errors', { params: { days, resolved } })).data,
  resolveErrorGroup: async (key, days) => (await api.post('/superadmin/errors/resolve', { key, days })).data,
  getErrorReport: async (days = 7) => (await api.get('/superadmin/errors/report', { params: { days } })).data,
  getErrorWebhook: async () => (await api.get('/superadmin/errors/webhook')).data,
  saveErrorWebhook: async (url) => (await api.put('/superadmin/errors/webhook', { url })).data,
  sendErrorWebhook: async () => (await api.post('/superadmin/errors/webhook/send')).data,

  resolveErrorLog: async (id) => {
    const response = await api.patch(`/error-logs/${id}/resolve`)
    return response.data
  },

  getAuditLogs: async (page = 1, pageSize = 20, filters = {}) => {
    const params = { page, pageSize, ...filters }
    if (filters.fromDate) params.fromDate = filters.fromDate instanceof Date ? filters.fromDate.toISOString() : filters.fromDate
    if (filters.toDate) params.toDate = filters.toDate instanceof Date ? filters.toDate.toISOString() : filters.toDate
    const response = await api.get('/superadmin/audit-logs', { params })
    return response.data
  },

  getPlatformSettings: async () => {
    const response = await api.get('/superadmin/platform-settings')
    return response.data
  },

  // AI control (platform administrator only). Keys live in the server environment and are never sent here.
  getAiProviders: async () => (await api.get('/superadmin/ai/providers')).data,
  testAiProvider: async (key) => (await api.post(`/superadmin/ai/providers/${encodeURIComponent(key)}/test`)).data,
  saveAiRuntime: async (body) => (await api.put('/superadmin/ai/runtime', body)).data,
  resetAiRuntime: async () => (await api.delete('/superadmin/ai/runtime')).data,
  getOpenRouterModels: async (freeOnly = true) => (await api.get('/superadmin/ai/openrouter/models', { params: { freeOnly } })).data,
  getAiUsage: async () => (await api.get('/superadmin/ai/usage')).data,

  updatePlatformSettings: async (data) => {
    const response = await api.put('/superadmin/platform-settings', data)
    return response.data
  },

  applyMigrations: async () => {
    const response = await api.post('/migrate')
    return response.data
  },

  impersonateEnter: async (tenantId) => {
    const response = await api.post('/superadmin/tenant/impersonate/enter', { tenantId })
    return response.data
  },

  impersonateExit: async (tenantId, tenantName) => {
    const response = await api.post('/superadmin/tenant/impersonate/exit', { tenantId, tenantName })
    return response.data
  },

  acceptInvite: async (token, newPassword) => {
    const response = await api.post('/auth/invite/accept', { token, newPassword }, { _skipRetry: true })
    return response.data
  },

  startSupportSession: async (tenantId, reason) => {
    const response = await api.post('/superadmin/support-sessions', { tenantId, reason })
    return response.data
  },

  endSupportSession: async (sessionId) => {
    const response = await api.delete(`/superadmin/support-sessions/${sessionId}`)
    return response.data
  }
}

// Branches and Routes API (branch/route architecture)
export const branchesAPI = {
  getBranches: async () => {
    const response = await api.get('/branches')
    return response.data
  },
  getBranch: async (id) => {
    const response = await api.get(`/branches/${id}`)
    return response.data
  },
  getBranchSummary: async (id, fromDate = null, toDate = null) => {
    const params = {}
    if (fromDate) params.fromDate = fromDate
    if (toDate) params.toDate = toDate
    const response = await api.get(`/branches/${id}/summary`, { params })
    return response.data
  },
  createBranch: async (data) => {
    const response = await api.post('/branches', data)
    return response.data
  },
  updateBranch: async (id, data) => {
    const response = await api.put(`/branches/${id}`, data)
    return response.data
  },
  deleteBranch: async (id) => {
    const response = await api.delete(`/branches/${id}`)
    return response.data
  },
}

export const documentsAPI = {
  list: async () => (await api.get('/tenant-documents')).data,
  upload: async (formData, onProgress) => (await api.post('/tenant-documents', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
    onUploadProgress: (e) => onProgress?.(e.total ? Math.min(100, Math.round((e.loaded * 100) / e.total)) : null),
  })).data,
  approve: async (id, versionId) => (await api.post(`/tenant-documents/${id}/versions/${versionId}/approve`)).data,
  reindex: async (id) => (await api.post(`/tenant-documents/${id}/reindex`)).data,
  remove: async (id) => (await api.delete(`/tenant-documents/${id}`)).data,
  download: async (id, versionId) => (await api.get(`/tenant-documents/${id}/download`, { params: versionId ? { versionId } : {}, responseType: 'blob' })).data,
}

export const routesAPI = {
  getRoutes: async (branchId = null) => {
    const params = branchId != null ? { branchId } : {}
    const response = await api.get('/routes', { params })
    return response.data
  },
  getRoute: async (id) => {
    const response = await api.get(`/routes/${id}`)
    return response.data
  },
  getRouteSummary: async (id, fromDate = null, toDate = null) => {
    const params = {}
    if (fromDate) params.fromDate = fromDate
    if (toDate) params.toDate = toDate
    const response = await api.get(`/routes/${id}/summary`, { params })
    return response.data
  },
  getRouteCollectionSheet: async (routeId, date = null) => {
    const params = date ? { date } : {}
    const response = await api.get(`/routes/${routeId}/collection-sheet`, { params })
    return response.data
  },
  createRoute: async (data) => {
    const response = await api.post('/routes', data)
    return response.data
  },
  updateRoute: async (id, data) => {
    const response = await api.put(`/routes/${id}`, data)
    return response.data
  },
  deleteRoute: async (id) => {
    const response = await api.delete(`/routes/${id}`)
    return response.data
  },
  assignCustomer: async (routeId, customerId) => {
    const response = await api.post(`/routes/${routeId}/customers/${customerId}`)
    return response.data
  },
  unassignCustomer: async (routeId, customerId) => {
    const response = await api.delete(`/routes/${routeId}/customers/${customerId}`)
    return response.data
  },
  assignStaff: async (routeId, userId) => {
    const response = await api.post(`/routes/${routeId}/staff/${userId}`)
    return response.data
  },
  unassignStaff: async (routeId, userId) => {
    const response = await api.delete(`/routes/${routeId}/staff/${userId}`)
    return response.data
  },
  getRouteExpenses: async (routeId, fromDate = null, toDate = null) => {
    const params = {}
    if (fromDate) params.fromDate = fromDate
    if (toDate) params.toDate = toDate
    const response = await api.get(`/routes/${routeId}/expenses`, { params })
    return response.data
  },
  createRouteExpense: async (routeId, data) => {
    const response = await api.post(`/routes/${routeId}/expenses`, data)
    return response.data
  },
  updateRouteExpense: async (routeId, expenseId, data) => {
    const response = await api.put(`/routes/${routeId}/expenses/${expenseId}`, data)
    return response.data
  },
  deleteRouteExpense: async (routeId, expenseId) => {
    const response = await api.delete(`/routes/${routeId}/expenses/${expenseId}`)
    return response.data
  },
  updateCustomerVisit: async (routeId, customerId, visitData) => {
    const response = await api.put(`/routes/${routeId}/visits/${customerId}`, visitData)
    return response.data
  },
  getCustomerVisits: async (routeId, date = null) => {
    const params = date ? { date } : {}
    const response = await api.get(`/routes/${routeId}/visits`, { params })
    return response.data
  },
  getStopsMap: async (routeId, date = null) => {
    const params = date ? { date } : {}
    const response = await api.get(`/routes/${routeId}/stops-map`, { params })
    return response.data
  },
  /** Stops with balance, overdue days and last payment for the Route Map. */
  getMapStops: async (routeId, date = null) => {
    const params = date ? { date } : {}
    const response = await api.get(`/routes/${routeId}/map-stops`, { params })
    return response.data
  },
  /** One summary per route the caller may see (stops, visited, outstanding, overdue). */
  getMapOverview: async (date = null) => {
    const params = date ? { date } : {}
    const response = await api.get('/route-map/overview', { params })
    return response.data
  },
  /** Save a driver's visit fix as the customer's shop pin (owner, admin or the route's manager). `overwrite` is required to replace a saved pin. */
  confirmPinFromVisit: async (routeId, customerId, visitId, overwrite = false) => {
    const response = await api.post(`/routes/${routeId}/customers/${customerId}/pin-from-visit`, { visitId, overwrite })
    return response.data
  },
  getStopLocationFeatureFlag: async () => {
    const response = await api.get('/routes/feature-flags/stop-location')
    return response.data
  },
  /** Set the visiting order: customerIds in the order they should be visited. */
  reorderStops: async (routeId, customerIds) => {
    const response = await api.put(`/routes/${routeId}/stops/order`, { customerIds })
    return response.data
  },
  getLiveLocationFeatureFlag: async () => {
    const response = await api.get('/routes/feature-flags/live-location')
    return response.data
  },
  /** Driver shares their position (needs an open run and consent in the body). */
  shareLocation: async (routeId, body) => {
    const response = await api.post(`/routes/${routeId}/location`, body)
    return response.data
  },
  stopSharingLocation: async (routeId) => {
    const response = await api.delete(`/routes/${routeId}/location`)
    return response.data
  },
  /** Current positions: everyone for owners and managers of the route, only the caller's own for a driver. */
  getLiveLocations: async (routeId) => {
    const response = await api.get(`/routes/${routeId}/location`)
    return response.data
  },
  /** { current: open run with live counts | null, last: last finished run | null } */
  getRun: async (routeId) => {
    const response = await api.get(`/routes/${routeId}/run`)
    return response.data
  },
  startRun: async (routeId, date = null) => {
    const response = await api.post(`/routes/${routeId}/run/start`, date ? { date } : {})
    return response.data
  },
  endRun: async (routeId, note = '') => {
    const response = await api.post(`/routes/${routeId}/run/end`, { note })
    return response.data
  },
}

// Demo Request API (public + SuperAdmin)
export const demoRequestAPI = {
  create: async (data) => {
    const response = await api.post('/demorequest', data)
    return response.data
  },

  getAll: async (params = {}) => {
    const response = await api.get('/demorequest', { params })
    return response.data
  },

  getById: async (id) => {
    const response = await api.get(`/demorequest/${id}`)
    return response.data
  },

  approve: async (id, planId, trialDays) => {
    const response = await api.post(`/demorequest/${id}/approve`, { planId, trialDays })
    return response.data
  },

  reject: async (id, reason) => {
    const response = await api.post(`/demorequest/${id}/reject`, { reason })
    return response.data
  },

  convertToTenant: async (id) => {
    const response = await api.post(`/demorequest/${id}/convert`)
    return response.data
  }
}

export { quotationsAPI, agreementsAPI, salaryCertificatesAPI } from './documentsApi'
export { legacyAPI, openLegacyInvoicePdf, legacyPdfErrorMessage } from './legacyApi'
