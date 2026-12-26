import { useState, useEffect } from 'react'
import { Check, Pencil, X, RefreshCw } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { formatCurrency } from '../../utils/currency'
import toast from 'react-hot-toast'
import { LoadingCard } from '../../components/Loading'
import { productsAPI } from '../../services/index'
import { ModernTable, ListPage, ListToolbar, SearchField, Money } from '../../components/ui'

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

  const editing = (p) => editingProduct === p.id
  const priceCell = (p) => (editing(p) ? (
    <input
      aria-label={`New price for ${p.nameEn}`}
      type="number"
      step="0.01"
      min="0"
      inputMode="decimal"
      className="h-10 w-28 rounded-[10px] border-0 bg-[rgba(118,118,128,0.12)] px-3 text-right text-[15px] text-text-primary"
      value={editForm.sellPrice}
      onChange={(e) => setEditForm({ ...editForm, sellPrice: e.target.value })}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Enter') handleSave(p.id); if (e.key === 'Escape') handleCancel() }}
      autoFocus
    />
  ) : <Money value={p.sellPrice} className="font-medium" />)
  const rowSteps = (p, compact = false) => (editing(p) ? (
    <div className="flex items-center justify-end gap-1">
      <button type="button" onClick={() => handleSave(p.id)} className="btn btn-primary min-h-[40px] px-3 text-[13px] xl:min-h-[32px]" aria-label="Save price">
        {compact ? <Check className="h-4 w-4" aria-hidden /> : 'Save'}
      </button>
      <button type="button" onClick={handleCancel} className="flex h-10 w-10 items-center justify-center rounded-full text-neutral-600 hover:bg-black/[0.05] xl:h-8 xl:w-8" aria-label="Cancel price edit">
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  ) : (
    compact ? (
      <button type="button" onClick={() => handleEdit(p)} className="flex h-10 w-10 items-center justify-center rounded-full text-primary-600 hover:bg-black/[0.05]" aria-label={`Edit price for ${p.nameEn}`}>
        <Pencil className="h-[18px] w-[18px]" aria-hidden />
      </button>
    ) : (
      <button type="button" onClick={() => handleEdit(p)} className="btn btn-secondary min-h-[40px] px-3 text-[13px] xl:min-h-[32px]" aria-label={`Edit price for ${p.nameEn}`}>Edit price</button>
    )
  ))
  const columns = [
    { key: 'nameEn', label: 'Product', mobile: 'title', render: (p) => (
      <div className="min-w-0">
        <div className="text-text-primary">{p.nameEn}</div>
        <div className="hidden text-[13px] text-neutral-500 md:block">{[p.sku, p.unitType].filter(Boolean).join(' · ')}</div>
      </div>
    ) },
    { key: 'phoneMeta', label: 'Details', mobile: 'meta', desktop: false, render: (p) => [p.sku, `Stock ${p.stockQty} ${p.unitType || ''}`.trim()].filter(Boolean).join(' · ') },
    { key: 'stockQty', label: 'Stock', align: 'right', mobile: 'hidden', render: (p) => <span className={`tabular-nums ${Number(p.stockQty) < 0 ? 'text-error-fg' : 'text-neutral-600'}`}>{p.stockQty} {p.unitType}</span> },
    { key: 'sellPrice', label: 'Price', align: 'right', mobile: 'trailing', render: priceCell },
  ]

  return (
    <div className="flex min-h-0 w-full max-w-full flex-1 flex-col">
      <ListPage
        fill
        title="Price List"
        count={`${products.length} products · average price ${formatCurrency(averagePrice)}`}
        actions={(
          <button type="button" onClick={loadProducts} aria-label="Refresh" title="Refresh" className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(118,118,128,0.12)] text-neutral-700 hover:bg-[rgba(118,118,128,0.18)] max-md:!px-0">
            <RefreshCw className="h-4 w-4" aria-hidden />
          </button>
        )}
        toolbar={<ListToolbar search={<SearchField label="Search by product name or SKU" placeholder="Search product name or SKU" value={searchTerm} onChange={setSearchTerm} />} />}
      >
        <ModernTable
          fill
          stickyHeader
          mobileCards
          caption="Price list"
          data={filteredProducts}
          columns={columns}
          actions={(p) => rowSteps(p)}
          mobileActions={(p) => rowSteps(p, true)}
          emptyTitle={searchTerm ? 'No products match your search' : 'No products yet'}
          emptyDescription={searchTerm ? 'Try another name or SKU.' : 'Add products to set their prices here.'}
        />
      </ListPage>
    </div>
  )
}

export default PriceList
