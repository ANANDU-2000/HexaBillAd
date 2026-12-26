import { useState, useEffect } from 'react'
import { 
  Search, 
  Edit, 
  Save, 
  X, 
  DollarSign,
  RefreshCw,
  TrendingUp
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { formatCurrency } from '../../utils/currency'
import toast from 'react-hot-toast'
import { LoadingCard } from '../../components/Loading'
import { productsAPI } from '../../services/index'

const PriceList = () => {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [products, setProducts] = useState([])
  const [filteredProducts, setFilteredProducts] = useState([])
  const [searchTerm, setSearchTerm] = useState('')
  const [editingProduct, setEditingProduct] = useState(null)
  const [editForm, setEditForm] = useState({ sellPrice: '', vatPercent: 5 })
  
  useEffect(() => {
    loadProducts()
  }, [])

  useEffect(() => {
    filterProducts()
  }, [searchTerm, products])

  const loadProducts = async () => {
    try {
      setLoading(true)
      const response = await productsAPI.getProducts({ pageSize: 100 })
      if (response.success) {
        setProducts(response.data.items || [])
      }
    } catch (error) {
      toast.error('Failed to load products')
    } finally {
      setLoading(false)
    }
  }

  const filterProducts = () => {
    if (!searchTerm) {
      setFilteredProducts(products)
      return
    }
    
    const filtered = products.filter(product =>
      product.nameEn?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      product.sku?.toLowerCase().includes(searchTerm.toLowerCase())
    )
    setFilteredProducts(filtered)
  }

  const handleEdit = (product) => {
    setEditingProduct(product.id)
    setEditForm({
      sellPrice: product.sellPrice,
      vatPercent: 5
    })
  }

  const handleCancel = () => {
    setEditingProduct(null)
    setEditForm({ sellPrice: '', vatPercent: 5 })
  }

  const handleSave = async (productId) => {
    try {
      const newPrice = parseFloat(editForm.sellPrice)
      if (isNaN(newPrice) || newPrice < 0) {
        toast.error('Invalid price')
        return
      }

      // Update product price
      const response = await productsAPI.updateProduct(productId, {
        sellPrice: newPrice
      })

      if (response.success) {
        toast.success('Price updated successfully!')
        await loadProducts()
        setEditingProduct(null)
      } else {
        toast.error(response.message || 'Failed to update price')
      }
    } catch (error) {
      toast.error('Failed to update price')
    }
  }

  const role = user?.role?.toLowerCase()
  if (role !== 'admin' && role !== 'owner') {
    return (
      <div className="p-6">
        <h2 className="text-base font-semibold text-neutral-900">Access denied</h2>
        <p className="mt-1 text-sm text-neutral-600">Only an owner or administrator can open the price list.</p>
      </div>
    )
  }

  if (loading) {
    return <LoadingCard message="Loading price list..." />
  }

  const averagePrice = products.length > 0
    ? products.reduce((sum, p) => sum + p.sellPrice, 0) / products.length
    : 0

  return (
    <div className="bg-neutral-50 pb-8">
      {/* Top Bar */}
      <div className="bg-white border-b border-neutral-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-neutral-900">Price List Management</h1>
            <div className="text-xs text-neutral-600">
              Manage all product prices from one place
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={loadProducts}
              className="px-3 py-1 text-xs font-medium bg-white border border-primary-300 rounded hover:bg-primary-50"
            >
              <RefreshCw className="h-4 w-4 inline mr-1" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="p-4">
        {/* Summary Cards */}
        <div className="grid grid-cols-3 gap-2 sm:gap-4 mb-4 sm:mb-6">
          <div className="bg-white rounded-2xl shadow-card px-3 py-3 sm:p-4">
            <div className="flex items-center min-w-0">
              <DollarSign className="hidden sm:block h-8 w-8 shrink-0 text-success" />
              <div className="min-w-0 sm:ml-4">
                <p className="truncate text-[13px] font-medium text-neutral-500 sm:text-sm">Total Products</p>
                <p className="truncate text-[17px] font-semibold tracking-tight text-neutral-900 sm:text-2xl">{products.length}</p>
              </div>
            </div>
          </div>
          
          <div className="bg-white rounded-2xl shadow-card px-3 py-3 sm:p-4">
            <div className="flex items-center min-w-0">
              <TrendingUp className="hidden sm:block h-8 w-8 shrink-0 text-primary-600" />
              <div className="min-w-0 sm:ml-4">
                <p className="truncate text-[13px] font-medium text-neutral-500 sm:text-sm">Average Price</p>
                <p className="truncate text-[17px] font-semibold tracking-tight text-neutral-900 sm:text-2xl">
                  {formatCurrency(averagePrice)}
                </p>
              </div>
            </div>
          </div>
          
          <div className="bg-white rounded-2xl shadow-card px-3 py-3 sm:p-4">
            <div className="flex items-center min-w-0">
              <Search className="hidden sm:block h-8 w-8 shrink-0 text-slate-700" />
              <div className="min-w-0 sm:ml-4">
                <p className="truncate text-[13px] font-medium text-neutral-500 sm:text-sm">Search Results</p>
                <p className="truncate text-[17px] font-semibold tracking-tight text-neutral-900 sm:text-2xl">{filteredProducts.length}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Search Bar */}
        <div className="bg-white rounded-lg border border-neutral-200 shadow-sm p-4 mb-6">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-slate-500" />
            <input aria-label="Search by product name or SKU"
              type="text"
              placeholder="Search by product name or SKU..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 pr-4 py-2 w-full border border-neutral-200 rounded-md focus:ring-2 focus:ring-neutral-300 focus:border-neutral-300 text-sm"
            />
          </div>
        </div>

        {/* Products Table */}
        <div className="bg-white rounded-lg border border-neutral-200 shadow-sm overflow-hidden">
          <div className="p-3 border-b-2 border-neutral-300 bg-neutral-50">
            <h3 className="text-sm font-bold text-neutral-900">Price List</h3>
          </div>
          {/* Phone: one card per product so the name stays next to the price and the edit control (UX-02) */}
          <ul className="md:hidden divide-y divide-neutral-200" aria-label="Price list">
            {filteredProducts.length === 0 ? (
              <li className="px-4 py-8 text-center text-sm text-neutral-500">
                {searchTerm ? 'No products found matching your search' : 'No products available'}
              </li>
            ) : (
              filteredProducts.map((product) => (
                <li key={product.id} className="px-3 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-neutral-900">{product.nameEn}</p>
                      <p className="text-xs text-neutral-500">SKU {product.sku} · {product.unitType} · Stock {product.stockQty}</p>
                    </div>
                    {editingProduct !== product.id && (
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-semibold tabular-nums text-neutral-900">{formatCurrency(product.sellPrice)}</p>
                        <button
                          type="button"
                          onClick={() => handleEdit(product)}
                          className="mt-1 inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md border border-neutral-300 px-3 text-sm text-primary-700"
                          aria-label={`Edit price for ${product.nameEn}`}
                        >
                          <Edit className="h-4 w-4" aria-hidden /> Edit
                        </button>
                      </div>
                    )}
                  </div>
                  {editingProduct === product.id && (
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        aria-label={`New price for ${product.nameEn}`}
                        className="min-h-11 w-full rounded-md border border-neutral-300 px-3 text-base"
                        value={editForm.sellPrice}
                        onChange={(e) => setEditForm({ ...editForm, sellPrice: e.target.value })}
                      />
                      <button type="button" onClick={() => handleSave(product.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-primary-600 text-white" aria-label="Save price">
                        <Save className="h-5 w-5" aria-hidden />
                      </button>
                      <button type="button" onClick={handleCancel} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-neutral-300 text-error" aria-label="Cancel price edit">
                        <X className="h-5 w-5" aria-hidden />
                      </button>
                    </div>
                  )}
                </li>
              ))
            )}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="bg-neutral-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-neutral-700 border-r border-neutral-200">SL</th>
                  <th className="px-4 py-3 text-left font-semibold text-neutral-700 border-r border-neutral-200">Product Name</th>
                  <th className="px-4 py-3 text-left font-semibold text-neutral-700 border-r border-neutral-200">SKU</th>
                  <th className="px-4 py-3 text-left font-semibold text-neutral-700 border-r border-neutral-200">Unit</th>
                  <th className="px-4 py-3 text-right font-semibold text-neutral-700 border-r border-neutral-200">Current Price</th>
                  <th className="px-4 py-3 text-right font-semibold text-neutral-700 border-r border-neutral-200">Stock</th>
                  <th className="px-4 py-3 text-center font-semibold text-neutral-700">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-6 py-8 text-center text-neutral-500">
                      {searchTerm ? 'No products found matching your search' : 'No products available'}
                    </td>
                  </tr>
                ) : (
                  filteredProducts.map((product, index) => (
                    <tr key={product.id} className="hover:bg-neutral-50">
                      <td className="px-4 py-4 text-center border-r border-neutral-200">{index + 1}</td>
                      <td className="px-4 py-4 whitespace-nowrap border-r border-neutral-200">
                        <div className="font-medium text-neutral-900">{product.nameEn}</div>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap border-r border-neutral-200">
                        <div className="text-neutral-600">{product.sku}</div>
                      </td>
                      <td className="px-4 py-4 text-center border-r border-neutral-200">
                        <div className="text-neutral-900">{product.unitType}</div>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-right border-r border-neutral-200">
                        {editingProduct === product.id ? (
                          <div className="flex items-center space-x-2 justify-end">
                            <input aria-label="Number"
                              type="number"
                              step="0.01"
                              min="0"
                              className="w-24 px-2 py-1 border border-neutral-200 rounded text-xs"
                              value={editForm.sellPrice}
                              onChange={(e) => setEditForm({ ...editForm, sellPrice: e.target.value })}
                              autoFocus
                            />
                            <button
                              onClick={() => handleSave(product.id)}
                              className="text-success hover:text-green-800"
                            >
                              <Save className="h-4 w-4" />
                            </button>
                            <button
                              onClick={handleCancel}
                              className="text-error hover:text-red-800"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="font-medium text-neutral-900">
                            {formatCurrency(product.sellPrice)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-right border-r border-neutral-200">
                        <div className="text-neutral-600">
                          {product.stockQty} {product.unitType}
                        </div>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-center">
                        {editingProduct !== product.id && (
                          <button
                            onClick={() => handleEdit(product)}
                            className="text-slate-700 hover:text-slate-700"
                            title="Edit Price"
                          >
                            <Edit className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Info Box */}
        <div className="mt-6 bg-primary-50 border-primary-400 p-4 rounded">
          <div className="flex">
            <div className="flex-shrink-0">
              <DollarSign className="h-5 w-5 text-primary-400" />
            </div>
            <div className="ml-3">
              <p className="text-sm text-primary-700">
                <strong>Price Update Note:</strong> Prices updated here will be immediately reflected in the POS system. 
                All price changes are logged in the audit log for security.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default PriceList


