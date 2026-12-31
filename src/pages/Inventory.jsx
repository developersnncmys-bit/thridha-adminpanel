import { useEffect, useRef, useState } from 'react'
import { products as sareesApi, apparels as apparelsApi, categories as catApi, APPAREL_CATEGORIES as APPAREL_CATEGORY_FALLBACK } from '../api/client'
import { inr, titleCase } from '../lib/format'
import { useToast } from '../context/ToastContext'
import Modal from '../components/Modal'
import ConfirmDialog from '../components/ConfirmDialog'
import Pagination from '../components/Pagination'
import ProductDetailsView from '../components/ProductDetailsView'
import { IconBox, IconAlert, IconBoxX, IconRupee, IconRefresh, IconSearch } from '../components/icons'

const LOW = 5
const PAGE = 8
const SEARCH_DEBOUNCE_MS = 300

export default function Inventory() {
  const toast = useToast()
  // Which catalogue is on-screen. Drives the API source, the category chips,
  // and the empty/restock copy. Reset filters whenever this flips so the
  // user doesn't carry over a Saree category filter into Apparels (or vv).
  const [productType, setProductType] = useState('sarees')
  const api = productType === 'apparels' ? apparelsApi : sareesApi
  const typeLabel = productType === 'apparels' ? 'apparel' : 'saree'
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState(null)
  const [cats, setCats] = useState([])
  // All products — lazy-loaded when the admin opens the Restock modal so the
  // saree dropdown has every option. Separate from `rows` (the current page).
  const [allProducts, setAllProducts] = useState([])
  const [allLoaded, setAllLoaded] = useState(false)
  const [restockRow, setRestockRow] = useState(null)
  const [qty, setQty] = useState('10')
  const [saving, setSaving] = useState(false)
  // Row-level +N quick action — holds { product, amount } while the
  // confirmation dialog is open, cleared on confirm or cancel.
  const [quickConfirm, setQuickConfirm] = useState(null)
  // Read-only product details popup — opened by clicking a table row.
  const [viewing, setViewing] = useState(null)
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')
  const [catFilter, setCatFilter] = useState('all')
  // Stock status filter — mirrors the badges in the table ('all' | 'active'
  // | 'low' | 'out') so the chip row doubles as a quick way to drill into
  // whatever needs attention first.
  const [stockFilter, setStockFilter] = useState('all')
  const [loading, setLoading] = useState(false)
  const reqIdRef = useRef(0)

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [q])

  // Reset to page 1 whenever any filter changes so the user isn't stranded
  // on an empty page after narrowing the result set.
  useEffect(() => { setPage(1) }, [debouncedQ, catFilter, stockFilter])

  // Flipping the product type is a bigger context switch than any filter —
  // reset chip state so stale selections don't survive the swap.
  useEffect(() => {
    setCatFilter('all')
    setStockFilter('all')
    setPage(1)
    setAllLoaded(false)
    setAllProducts([])
  }, [productType])

  const load = () => {
    const id = ++reqIdRef.current
    setLoading(true)
    return api
      .list({ page, pageSize: PAGE, q: debouncedQ, category: catFilter, stockStatus: stockFilter })
      .then((data) => {
        if (id !== reqIdRef.current) return
        setRows(data?.rows || [])
        setTotal(data?.total || 0)
        setStats(data?.stats || null)
      })
      .catch((e) => { if (id === reqIdRef.current) toast.bad(e.message) })
      .finally(() => { if (id === reqIdRef.current) setLoading(false) })
  }
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, debouncedQ, catFilter, stockFilter, productType])

  // Both catalogues read the same /categories endpoint; the admin tags
  // each category with a type and we filter accordingly. The hardcoded
  // apparel list stays only as a bootstrap fallback until the admin has
  // created at least one apparel-tagged category.
  useEffect(() => {
    catApi.list()
      .then((list) => {
        const all = Array.isArray(list) ? list : []
        if (productType === 'apparels') {
          const apparel = all.filter((c) => (c.type || 'saree') === 'apparel')
          setCats(apparel.length ? apparel : APPAREL_CATEGORY_FALLBACK)
        } else {
          setCats(all.filter((c) => (c.type || 'saree') === 'saree'))
        }
      })
      .catch(() => {
        if (productType === 'apparels') setCats(APPAREL_CATEGORY_FALLBACK)
        else setCats([])
      })
  }, [productType])

  // Populate the Restock modal's saree dropdown. Deferred until the modal
  // actually opens so the page mount doesn't pay for a full product fetch.
  const ensureAllProducts = () => {
    if (allLoaded) return Promise.resolve(allProducts)
    setAllLoaded(true)
    return api.list({ pageSize: 'all' })
      .then((d) => {
        const list = Array.isArray(d) ? d : d?.rows || []
        setAllProducts(list)
        return list
      })
      .catch(() => [])
  }

  async function openRestock() {
    const list = await ensureAllProducts()
    setRestockRow(list[0] || null)
    setQty('10')
  }

  async function quickRestock(p, amount) {
    setSaving(true)
    try { await api.restock(p.id, amount); toast.ok(`+${amount} added to ${p.name}`); load() }
    catch (e) { toast.bad(e.message) } finally { setSaving(false); setQuickConfirm(null) }
  }

  async function doRestock(e) {
    e.preventDefault()
    const amount = Math.floor(Number(qty))
    if (!amount || amount < 1) return toast.bad('Quantity must be 1 or more')
    setSaving(true)
    try {
      await api.restock(restockRow.id, amount)
      toast.ok('Stock updated')
      setRestockRow(null); setAllLoaded(false); load()
    } catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  const cards = stats ? [
    { label: 'Total Units', value: stats.units, Icon: IconBox, cls: 'c-cus' },
    { label: 'Low Stock', value: stats.low, Icon: IconAlert, cls: 'c-ord' },
    { label: 'Out of Stock', value: stats.out, Icon: IconBoxX, cls: 'c-rev' },
    { label: 'Stock Value', value: inr(stats.value), Icon: IconRupee, cls: 'c-stk' },
  ] : []

  const maxStock = stats?.max || 1

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Inventory</h1>
          <p>Monitor stock levels and restock alerts</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={openRestock} disabled={!stats || stats.total === 0}>
            <IconRefresh size={17} /> Restock
          </button>
        </div>
      </div>

      {stats && (
        <div className="stat-grid">
          {cards.map((c) => (
            <div className={`stat inv-stat ${c.cls}`} key={c.label}>
              <div className="st-ico"><c.Icon size={20} /></div>
              <div className="st-label">{c.label}</div>
              <div className="st-value">{c.value}</div>
            </div>
          ))}
        </div>
      )}

      {rows && (
        <div
          className="card"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            marginBottom: 12,
          }}
        >
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: '#616373',
              marginRight: 4,
            }}
          >
            Catalogue
          </span>
          <div className="chips">
            <button
              className={`chip ${productType === 'sarees' ? 'active' : ''}`}
              onClick={() => setProductType('sarees')}
            >
              Sarees
            </button>
            <button
              className={`chip ${productType === 'apparels' ? 'active' : ''}`}
              onClick={() => setProductType('apparels')}
            >
              Apparels
            </button>
          </div>
        </div>
      )}

      {rows && (
        <div className="card filter-bar">
          <div className="search-box grow">
            <IconSearch size={18} />
            <input
              placeholder={productType === 'apparels' ? 'Search by name, SKU or colour…' : 'Search by name, SKU, weave or colour…'}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="chips">
            <button
              className={`chip ${catFilter === 'all' ? 'active' : ''}`}
              onClick={() => setCatFilter('all')}
            >
              All
            </button>
            {cats.map((c) => (
              <button
                key={c.id}
                className={`chip ${catFilter === c.id ? 'active' : ''}`}
                onClick={() => setCatFilter(c.id)}
              >
                {c.name}
              </button>
            ))}
          </div>
          <div className="chips">
            {[
              { id: 'all', label: 'Any stock' },
              { id: 'active', label: 'Active' },
              { id: 'low', label: 'Low' },
              { id: 'out', label: 'Out of stock' },
            ].map((s) => (
              <button
                key={s.id}
                className={`chip ${stockFilter === s.id ? 'active' : ''}`}
                onClick={() => setStockFilter(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h3>Stock Levels</h3>
          {stats && (
            <span className="muted" style={{ fontSize: 12 }}>
              {total === stats.total
                ? `${stats.total} product${stats.total === 1 ? '' : 's'}`
                : `${total} of ${stats.total} matching`}
            </span>
          )}
        </div>
        {rows === null ? <div className="spinner" /> : total === 0 ? (
          <div className="empty">
            <div className="em-ico">{productType === 'apparels' ? '👗' : '🥻'}</div>
            <p>No {productType} match these filters</p>
          </div>
        ) : (
          <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
            <table className="data">
              <thead>
                <tr><th>SKU</th><th>{productType === 'apparels' ? 'Apparel' : 'Saree'}</th><th>Category</th><th className="num">Stock</th><th>Level</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const pct = Math.min(Math.round(((p.stock || 0) / maxStock) * 100), 100)
                  const level = p.stock === 0 ? 'red' : p.stock <= LOW ? 'amber' : p.stock <= 15 ? 'blue' : 'green'
                  return (
                    <tr
                      key={p.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setViewing(p)}
                      title={`View ${typeLabel} details`}
                    >
                      <td className="mono-sku">{p.id}</td>
                      <td style={{ fontWeight: 600, color: 'var(--ink-900)' }}>{p.name}</td>
                      <td>{titleCase(p.category)}</td>
                      <td className="num" style={{ fontWeight: 700 }}>{p.stock}</td>
                      <td>
                        <div className="level-bar"><span className={level} style={{ width: `${Math.max(pct, 4)}%` }} /></div>
                      </td>
                      <td>
                        {p.stock === 0
                          ? <span className="badge red">Out of stock</span>
                          : p.stock <= LOW
                            ? <span className="badge amber">Low</span>
                            : <span className="badge green">Active</span>}
                      </td>
                      <td className="num">
                        <button
                          className="restock-link"
                          onClick={(e) => { e.stopPropagation(); setQuickConfirm({ product: p, amount: 10 }) }}
                        >
                          +10
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="table-pager"><Pagination page={page} pageSize={PAGE} total={total} onChange={setPage} /></div>
          </div>
        )}
      </div>

      {viewing && (
        <Modal
          title={viewing.name || (productType === 'apparels' ? 'Apparel details' : 'Saree details')}
          subtitle={viewing.id}
          onClose={() => setViewing(null)}
          wide
          footer={
            <button className="btn btn-outline" onClick={() => setViewing(null)}>Close</button>
          }
        >
          <ProductDetailsView p={viewing} />
        </Modal>
      )}

      {quickConfirm && (
        <ConfirmDialog
          title="Add stock"
          message={`Are you sure you want to add ${quickConfirm.amount} units to the stock of "${quickConfirm.product.name}"?`}
          confirmLabel={saving ? 'Adding…' : `Yes, add ${quickConfirm.amount}`}
          cancelLabel="No, cancel"
          tone="primary"
          onConfirm={() => quickRestock(quickConfirm.product, quickConfirm.amount)}
          onClose={() => setQuickConfirm(null)}
          busy={saving}
        />
      )}

      {restockRow && (
        <Modal
          title="Restock"
          subtitle={restockRow.name}
          onClose={() => setRestockRow(null)}
          footer={
            <>
              <button className="btn btn-outline" onClick={() => setRestockRow(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={doRestock} disabled={saving}>{saving ? 'Adding…' : 'Add stock'}</button>
            </>
          }
        >
          <form onSubmit={doRestock}>
            <div className="field full" style={{ marginBottom: 14 }}>
              <label>{productType === 'apparels' ? 'Apparel' : 'Saree'}</label>
              <select value={restockRow.id} onChange={(e) => setRestockRow(allProducts.find((r) => r.id === e.target.value))}>
                {allProducts.map((r) => <option key={r.id} value={r.id}>{r.name} — {r.stock} in stock</option>)}
              </select>
            </div>
            <div className="field full">
              <label>Quantity to add</label>
              <input type="number" min="1" step="1" value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={(e) => { if (e.key === '-' || e.key === 'e' || e.key === '+') e.preventDefault() }} autoFocus />
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
