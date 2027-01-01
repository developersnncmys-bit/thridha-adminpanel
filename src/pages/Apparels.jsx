import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  apparels as api,
  categories as catApi,
  APPAREL_CATEGORIES as APPAREL_CATEGORY_FALLBACK,
  APPAREL_OCCASIONS,
  APPAREL_SIZE_OPTIONS,
  revalidateFrontend,
} from '../api/client'
import { inr, productStatusClass, productStatusLabel } from '../lib/format'
import { isImageSrc, thumb } from '../lib/image'
import { useToast } from '../context/ToastContext'
import Modal from '../components/Modal'
import ConfirmDialog from '../components/ConfirmDialog'
import Pagination from '../components/Pagination'
import ColorVariants from '../components/ColorVariants'
import ApparelColorPicker from '../components/ApparelColorPicker'
import ProductDetailsView from '../components/ProductDetailsView'
import { IconPlus, IconSearch, IconStar, IconPencil, IconTrash } from '../components/icons'

const EMPTY = {
  name: '', category: '', occasion: '', color: '', description: '',
  price: '', mrp: '', stock: 0, status: 'active', badges: [], flags: [], image: '', images: [],
  // Apparel-specific — per-size stock grid is the source of truth; `stock`
  // is the derived aggregate (sum of all `sizes[i].stock`).
  sizes: [],
  // Per-colour size grid. When non-empty this supersedes `sizes`.
  colorSizes: [],
  styleNo: '', designNo: '', weight: '',
  // Speciality
  story: '',
  // Style & Fit Tips
  styleTips: '', fitTips: '',
  // Shipping & Returns
  shippingReturns: '',
  // FAQs
  faqs: [],
}
const PAGE = 8
const SEARCH_DEBOUNCE_MS = 300

const BADGES = [
  { key: 'ready', label: 'Ready to ship' },
  { key: 'fast', label: 'Selling fast' },
  { key: 'last', label: 'Last chance' },
]

const FLAGS = [
  { key: 'bestseller', label: 'Bestseller' },
  { key: 'new_in', label: 'New in' },
  { key: 'sale', label: 'Sale' },
]

export default function Apparels() {
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState(null)
  // Categories admin has tagged as `type: 'apparel'`. Falls back to the
  // hardcoded Kurta/Lehenga/… list exported from client.js so the chips
  // and dropdown aren't empty on day one while the admin is still
  // creating real apparel categories.
  const [apparelCats, setApparelCats] = useState(APPAREL_CATEGORY_FALLBACK)
  const [q, setQ] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')
  const [catFilter, setCatFilter] = useState('all')

  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [colorGroups, setColorGroups] = useState([])
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [confirmSave, setConfirmSave] = useState(false)
  const [viewing, setViewing] = useState(null)

  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const reqIdRef = useRef(0)

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [q])

  useEffect(() => { setPage(1) }, [debouncedQ, catFilter])

  const load = () => {
    const id = ++reqIdRef.current
    setLoading(true)
    return api
      .list({ page, pageSize: PAGE, q: debouncedQ, category: catFilter })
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
  }, [page, debouncedQ, catFilter])

  useEffect(() => {
    catApi.list()
      .then((list) => {
        const apparel = (list || []).filter((c) => (c.type || 'saree') === 'apparel')
        // Only swap away from the fallback once the admin has at least
        // one real apparel category — otherwise the user sees empty
        // chips on a fresh backend.
        if (apparel.length) setApparelCats(apparel)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setForm(EMPTY)
      setEditing({})
      const next = new URLSearchParams(searchParams)
      next.delete('new')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  // Returns the distinct colour strings present in form.images.
  // These drive the per-colour size grids (one grid per colour).
  function getDistinctColors() {
    return [...new Set((form.images || []).map((img) => img.color).filter(Boolean))]
  }

  // Per-colour, per-size stock editor. Writes into form.colorSizes.
  function setSizeStockForColor(color, size, raw) {
    const num = Math.max(0, Math.floor(Number(raw) || 0))
    setForm((f) => {
      const colorSizes = [...(f.colorSizes || [])]
      const idx = colorSizes.findIndex((cs) => cs.color === color)
      const prevEntry = idx >= 0 ? colorSizes[idx] : { color, price: 0, mrp: 0, sizes: [] }
      const otherSizes = (prevEntry.sizes || []).filter((s) => s.size !== size)
      const nextSizes = num > 0 ? [...otherSizes, { size, stock: num }] : otherSizes
      nextSizes.sort((a, b) =>
        APPAREL_SIZE_OPTIONS.indexOf(a.size) - APPAREL_SIZE_OPTIONS.indexOf(b.size),
      )
      const updatedEntry = { ...prevEntry, sizes: nextSizes }
      if (idx >= 0) colorSizes[idx] = updatedEntry
      else colorSizes.push(updatedEntry)
      const filtered = colorSizes.filter((cs) => cs.sizes.length > 0)
      const total = filtered.reduce(
        (sum, cs) => sum + cs.sizes.reduce((s, sz) => s + (Number(sz.stock) || 0), 0),
        0,
      )
      return { ...f, colorSizes: filtered, stock: total }
    })
  }

  function getSizeStockForColor(color, size) {
    return (form.colorSizes || []).find((cs) => cs.color === color)?.sizes.find((s) => s.size === size)?.stock || 0
  }

  function setColorPrice(color, field, raw) {
    const num = Math.max(0, Number(raw) || 0)
    setForm((f) => {
      const colorSizes = [...(f.colorSizes || [])]
      const idx = colorSizes.findIndex((cs) => cs.color === color)
      if (idx >= 0) {
        colorSizes[idx] = { ...colorSizes[idx], [field]: num }
      } else {
        colorSizes.push({ color, price: field === 'price' ? num : 0, mrp: field === 'mrp' ? num : 0, sizes: [] })
      }
      return { ...f, colorSizes }
    })
  }

  function getColorPrice(color, field) {
    return (form.colorSizes || []).find((cs) => cs.color === color)?.[field] || ''
  }

  function getColorStock(color) {
    return (form.colorSizes || []).find((cs) => cs.color === color)?.sizes.reduce((sum, s) => sum + (Number(s.stock) || 0), 0) || 0
  }

  // Fallback global size editor — used only when no colour variants are
  // defined (plain-colour apparels that don't need per-colour stock).
  function setSizeStock(size, raw) {
    const num = Math.max(0, Math.floor(Number(raw) || 0))
    setForm((f) => {
      const others = (f.sizes || []).filter((s) => s.size !== size)
      const next = num > 0 ? [...others, { size, stock: num }] : others
      next.sort((a, b) =>
        APPAREL_SIZE_OPTIONS.indexOf(a.size) - APPAREL_SIZE_OPTIONS.indexOf(b.size),
      )
      const total = next.reduce((sum, s) => sum + (Number(s.stock) || 0), 0)
      return { ...f, sizes: next, stock: total }
    })
  }

  function getSizeStock(size) {
    return (form.sizes || []).find((s) => s.size === size)?.stock || 0
  }

  function openNew() { setForm(EMPTY); setEditing({}) }

  function hydrateForm(full) {
    const raw = Array.isArray(full.images) ? full.images.filter(Boolean) : []
    let images = raw.map((entry) =>
      typeof entry === 'string'
        ? { url: entry, color: '' }
        : { url: entry.url || '', color: entry.color || '' },
    )
    if (!images.length && full.image) {
      images = [{ url: full.image, color: full.color || '' }]
    }
    let sizes = Array.isArray(full.sizes)
      ? full.sizes
          .filter((s) => APPAREL_SIZE_OPTIONS.includes(s.size) && (Number(s.stock) || 0) > 0)
          .map((s) => ({ size: s.size, stock: Number(s.stock) || 0 }))
      : []

    // Per-colour sizes — hydrate from backend colorSizes when present.
    let colorSizes = Array.isArray(full.colorSizes)
      ? full.colorSizes
          .map((cs) => ({
            color: cs.color || '',
            price: Number(cs.price) || 0,
            mrp:   Number(cs.mrp)   || 0,
            sizes: (cs.sizes || []).filter((s) => (Number(s.stock) || 0) > 0),
          }))
          .filter((cs) => cs.color && cs.sizes.length > 0)
      : []

    // Auto-migrate: if no colorSizes saved yet but global sizes exist and
    // at least one colour is defined, seed every colour with the global
    // stock grid as a starting point (admin adjusts from there).
    const imgColors = [...new Set(images.map((img) => img.color).filter(Boolean))]
    if (colorSizes.length === 0 && sizes.length > 0 && imgColors.length > 0) {
      colorSizes = imgColors.map((color) => ({ color, price: 0, mrp: 0, sizes: sizes.map((s) => ({ ...s })) }))
    }

    const derivedStock =
      colorSizes.length > 0
        ? colorSizes.reduce((sum, cs) => sum + cs.sizes.reduce((s, sz) => s + (sz.stock || 0), 0), 0)
        : sizes.length
        ? sizes.reduce((sum, s) => sum + s.stock, 0)
        : Number(full.stock) || 0

    const soldQty = Number(full.sold) || 0
    if (soldQty > 0 && derivedStock > 0) {
      const ratio = Math.max(0, derivedStock - soldQty) / derivedStock
      if (colorSizes.length > 0) {
        colorSizes = colorSizes.map((cs) => ({
          ...cs,
          sizes: cs.sizes
            .map((sz) => ({ ...sz, stock: Math.max(0, Math.round((sz.stock || 0) * ratio)) }))
            .filter((sz) => sz.stock > 0),
        })).filter((cs) => cs.sizes.length > 0)
      } else if (sizes.length > 0) {
        sizes = sizes
          .map((s) => ({ ...s, stock: Math.max(0, Math.round(s.stock * ratio)) }))
          .filter((s) => s.stock > 0)
      }
    }
    const availableStock = Math.max(0, derivedStock - soldQty)

    const resolvedStatus =
      full.status === 'out_of_stock' && availableStock > 0 ? 'active' : (full.status || 'active')
    setForm({
      ...EMPTY,
      ...full,
      price: full.price ?? '',
      mrp: full.mrp ?? '',
      stock: availableStock,
      status: resolvedStatus,
      sizes: colorSizes.length > 0 ? [] : sizes,
      colorSizes,
      badges: Array.isArray(full.badges) ? full.badges.filter((b) => BADGES.some((x) => x.key === b)) : [],
      flags: Array.isArray(full.flags) ? full.flags.filter((f) => FLAGS.some((x) => x.key === f)) : [],
      images,
      image: images[0]?.url || full.image || '',
      faqs: Array.isArray(full.faqs) ? full.faqs.map((f) => ({ q: f.q || '', a: f.a || '' })) : [],
    })
  }

  function openEdit(p) {
    hydrateForm(p)
    setEditing(p)
    api.get(p.id)
      .then((full) => {
        if (!full) return
        hydrateForm(full)
        setEditing((cur) => (cur && cur.id === full.id ? { ...cur, ...full } : cur))
      })
      .catch(() => {})
  }

  function openView(p) {
    setViewing(p)
    api.get(p.id)
      .then((full) => {
        if (!full) return
        setViewing((cur) => (cur && cur.id === full.id ? { ...cur, ...full } : cur))
      })
      .catch(() => {})
  }

  // Derived once per render so the inline red error, the input border,
  // and the save gate below all read from the same check. We only flag
  // this when BOTH values are filled — mid-typing feedback is noisy.
  const priceNum = Number(form.price) || 0
  const mrpNum = Number(form.mrp) || 0
  const mrpInvalid = priceNum > 0 && mrpNum > 0 && mrpNum < priceNum
  const distinctColors = getDistinctColors()
  // form.stock is auto-computed from the size grids; lock status to
  // out_of_stock when it reaches 0.
  const stockIsZero = form.stock === 0
  // Hide global price/MRP/stock and show per-colour pricing when 2+ colours defined.
  const isMultiColor = distinctColors.length > 1
  const effectiveMrpInvalid = !isMultiColor && mrpInvalid

  function onSaveClick(e) {
    if (e && e.preventDefault) e.preventDefault()
    if (!form.name.trim()) return toast.bad('Apparel name is required')
    if (form.styleNo && form.styleNo.includes('-')) return toast.bad('Style number must not contain a hyphen (-). Use letters and numbers only (e.g. TDRS0005).')
    if (effectiveMrpInvalid) return toast.bad('MRP cannot be less than the selling price')
    // A colour was added and named but no photo was uploaded for it.
    // form.images never receives photoless groups (ColorVariants strips them),
    // so without this check the colour is silently discarded on save.
    const missingPhoto = colorGroups
      .filter((g) => g.colorValue && g.urls.length === 0)
      .map((g) => g.colorValue.split('|')[0].trim())
    if (missingPhoto.length > 0) {
      const label = missingPhoto.length === 1 ? `"${missingPhoto[0]}"` : missingPhoto.map((n) => `"${n}"`).join(', ')
      return toast.bad(`Upload at least one photo for colour ${label} before saving.`)
    }
    if (editing && editing.id) setConfirmSave(true)
    else doSave()
  }

  async function doSave() {
    setSaving(true)
    try {
      const images = (form.images || [])
        .map((e) => ({ url: (e?.url || '').trim(), color: (e?.color || '').trim() }))
        .filter((e) => e.url)

      // Per-colour sizes take precedence when at least one colour is stocked.
      const colorSizes = (form.colorSizes || [])
        .map((cs) => ({
          color: cs.color,
          price: Number(cs.price) || 0,
          mrp: Number(cs.mrp) || 0,
          sizes: (cs.sizes || []).filter((s) => (Number(s.stock) || 0) > 0),
        }))
        .filter((cs) => cs.color && cs.sizes.length > 0)

      // Global sizes fallback — used only when no per-colour data exists.
      const sizes = colorSizes.length > 0
        ? []
        : (form.sizes || [])
            .filter((s) => (Number(s.stock) || 0) > 0)
            .map((s) => ({ size: s.size, stock: Number(s.stock) || 0 }))

      const aggregate =
        colorSizes.length > 0
          ? colorSizes.reduce((sum, cs) => sum + cs.sizes.reduce((s, sz) => s + (sz.stock || 0), 0), 0)
          : sizes.reduce((sum, s) => sum + s.stock, 0)

      const payload = {
        ...form,
        price: Number(form.price) || 0,
        mrp: Number(form.mrp) || 0,
        stock: aggregate,
        sizes,
        colorSizes,
        images,
        image: images[0]?.url || '',
        status: aggregate === 0 ? 'out_of_stock' : form.status,
        faqs: (form.faqs || [])
          .map((f) => ({ q: (f.q || '').trim(), a: (f.a || '').trim() }))
          .filter((f) => f.q || f.a),
      }
      if (editing.id) { await api.update(editing.id, payload); toast.ok('Apparel updated') }
      else { await api.create(payload); toast.ok('Apparel added') }
      revalidateFrontend(); setEditing(null); setConfirmSave(false); load()
    } catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  function setFaq(i, key, value) {
    setForm((f) => {
      const faqs = [...(f.faqs || [])]
      faqs[i] = { ...faqs[i], [key]: value }
      return { ...f, faqs }
    })
  }
  function addFaq() { setForm((f) => ({ ...f, faqs: [...(f.faqs || []), { q: '', a: '' }] })) }
  function removeFaq(i) {
    setForm((f) => ({ ...f, faqs: (f.faqs || []).filter((_, idx) => idx !== i) }))
  }

  async function doDelete() {
    setSaving(true)
    try { await api.remove(confirm.id); revalidateFrontend(); toast.ok('Apparel deleted'); setConfirm(null); load() }
    catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const toggleBadge = (key) => setForm((f) => {
    const has = (f.badges || []).includes(key)
    return { ...f, badges: has ? f.badges.filter((b) => b !== key) : [...(f.badges || []), key] }
  })
  const toggleFlag = (key) => setForm((f) => {
    const has = (f.flags || []).includes(key)
    return { ...f, flags: has ? f.flags.filter((x) => x !== key) : [...(f.flags || []), key] }
  })
  const chips = [{ id: 'all', name: 'All' }, ...apparelCats]

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Apparels</h1>
          <p>{stats ? `${stats.total} apparels in your catalogue` : rows === null ? 'Loading catalogue…' : `${total} apparels matching`}</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={openNew}><IconPlus size={18} /> Add Apparel</button>
        </div>
      </div>

      <div className="card filter-bar">
        <div className="search-box grow">
          <IconSearch size={18} />
          <input placeholder="Search by name or SKU…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="chips">
          {chips.map((c) => (
            <button key={c.id} className={`chip ${catFilter === c.id ? 'active' : ''}`} onClick={() => setCatFilter(c.id)}>
              {c.name}
            </button>
          ))}
        </div>
      </div>

      {rows === null ? <div className="spinner" /> : total === 0 ? (
        <div className="card"><div className="empty"><div className="em-ico">👗</div><p>No apparels found</p></div></div>
      ) : (
        <>
          <div className="prod-grid" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
          {rows.map((p) => (
            <div
              className="prod-card"
              key={p.id}
              role="button"
              tabIndex={0}
              style={{ cursor: 'pointer' }}
              onClick={() => openView(p)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openView(p) } }}
              title="View details"
            >
              <div className="pc-media">
                <span className="pc-sku">{p.styleNo || p.id}</span>
                <span className={`badge ${productStatusClass[p.status] || 'grey'} pc-status`}>{productStatusLabel[p.status] || p.status}</span>
                {isImageSrc(p.image)
                  ? <img className="pc-img" src={thumb(p.image, 400)} alt={p.name} loading="lazy" />
                  : <div className="pc-emoji">{p.image || '👗'}</div>}
              </div>
              <div className="pc-body">
                <div className="pc-title">
                  <h3>{p.name}</h3>
                  <span className="rating"><IconStar size={12} /> {p.rating || '—'}</span>
                </div>
                <div className="pc-meta">{[titleCaseCategory(p.category, apparelCats), p.color].filter(Boolean).join(' · ')}</div>
                <p className="pc-desc">{p.description}</p>
                <div className="pc-price">
                  <div>
                    {(() => {
                      const firstColor = (p.colorSizes || [])[0]
                      const displayPrice = p.price || firstColor?.price || 0
                      const displayMrp = p.mrp || firstColor?.mrp || 0
                      return <>
                        <span className="pc-now">{inr(displayPrice)}</span>
                        {displayMrp > displayPrice && <span className="pc-mrp">{inr(displayMrp)}</span>}
                      </>
                    })()}
                  </div>
                  <div className="pc-stock">
                    <div className={p.stock === 0 ? 'red' : p.stock <= 5 ? 'amber' : 'green'}>{p.stock} in stock</div>
                    <div className="pc-sold">{p.sold || 0} sold</div>
                  </div>
                </div>
                <div className="pc-actions">
                  <button className="btn btn-outline pc-edit" onClick={(e) => { e.stopPropagation(); openEdit(p) }}><IconPencil size={15} /> Edit</button>
                  <button className="icon-btn danger" title="Delete" onClick={(e) => { e.stopPropagation(); setConfirm(p) }}><IconTrash size={16} /></button>
                </div>
              </div>
            </div>
          ))}
          </div>
          <Pagination page={page} pageSize={PAGE} total={total} onChange={setPage} />
        </>
      )}

      {editing && (
        <Modal
          title={editing.id ? 'Edit Apparel' : 'Add Apparel'}
          subtitle={editing.id ? (editing.styleNo || editing.id) : 'Add a new apparel to your catalogue'}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn btn-outline" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={onSaveClick} disabled={saving}>{saving ? 'Saving…' : editing.id ? 'Save changes' : 'Add Apparel'}</button>
            </>
          }
        >
          <form onSubmit={onSaveClick}>
            <div className="field full">
              <label>Colour variants &amp; images</label>
              <ColorVariants
                key={editing?.id || 'new'}
                images={form.images || []}
                onChange={(imgs) => setForm((f) => ({ ...f, images: imgs, image: imgs[0]?.url || '' }))}
                onGroupsChange={setColorGroups}
              />
              <span className="img-hint">
                Add a colour, then upload images for that colour. The first image of the first colour is the primary hero.
              </span>
            </div>

            <div className="field full">
              <label>Apparel name</label>
              <input value={form.name} onChange={set('name')} placeholder="e.g. Rani Pink Silk Kurta" autoFocus />
            </div>

            {!isMultiColor ? (
              <div className="form-grid form-grid-3">
                <div className="field">
                  <label>Selling price (₹)</label>
                  <input type="number" min="0" value={form.price} onChange={set('price')} placeholder="6900" onKeyDown={(e) => { if (e.key === '-' || e.key === 'e' || e.key === '+') e.preventDefault() }} />
                </div>
                <div className="field">
                  <label>MRP (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={form.mrp}
                    onChange={set('mrp')}
                    placeholder="8500"
                    aria-invalid={effectiveMrpInvalid}
                    style={effectiveMrpInvalid ? { borderColor: '#c62828', boxShadow: '0 0 0 1px rgba(198,40,40,0.25)' } : undefined}
                    onKeyDown={(e) => { if (e.key === '-' || e.key === 'e' || e.key === '+') e.preventDefault() }}
                  />
                  {effectiveMrpInvalid && (
                    <span
                      role="alert"
                      style={{
                        display: 'block',
                        marginTop: 4,
                        fontSize: 11,
                        fontWeight: 600,
                        color: '#c62828',
                      }}
                    >
                      MRP cannot be less than the selling price (₹{priceNum.toLocaleString('en-IN')}). Use the same value for a no-discount item.
                    </span>
                  )}
                </div>
                <div className="field">
                  <label>Total stock</label>
                  <input type="number" value={form.stock || 0} disabled readOnly title="Auto-computed from per-size stock below" />
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 12, padding: '8px 12px', background: '#f5f5f7', borderRadius: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#616373' }}>Total stock (all colours)</span>
                <span style={{ fontSize: 15, fontWeight: 700, color: '#1a1a2e' }}>{form.stock || 0}</span>
              </div>
            )}

            <div className="field full">
              <label>Sizes &amp; stock per colour</label>
              {distinctColors.length === 0 ? (
                <>
                  <div
                    className="size-grid"
                    style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 10 }}
                  >
                    {APPAREL_SIZE_OPTIONS.map((size) => {
                      const value = getSizeStock(size)
                      const active = value > 0
                      return (
                        <div
                          key={size}
                          style={{
                            border: active ? '1.5px solid #75001F' : '1px solid #e5e5ea',
                            borderRadius: 8,
                            padding: '10px 8px',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 6,
                            background: active ? 'rgba(117, 0, 31, 0.03)' : '#fff',
                            transition: 'border-color 120ms ease, background 120ms ease',
                          }}
                        >
                          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.1em', color: active ? '#75001F' : '#616373' }}>
                            {size}
                          </div>
                          <input
                            type="number"
                            min="0"
                            value={value || ''}
                            placeholder="0"
                            onChange={(e) => setSizeStock(size, e.target.value)}
                            style={{ width: '100%', textAlign: 'center', padding: '6px 4px', fontSize: 14, fontWeight: 600, border: '1px solid #e5e5ea', borderRadius: 6 }}
                          />
                        </div>
                      )
                    })}
                  </div>
                  <span className="img-hint">No colour variants defined — add colours above to set per-colour stock.</span>
                </>
              ) : (
                <>
                  {distinctColors.map((color) => {
                    const colorName = color.includes('|') ? color.split('|')[0] : color
                    const hex = color.includes('|') ? color.split('|')[1] : null
                    return (
                      <div key={color} style={{ marginBottom: 18 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                          {hex && (
                            <span style={{ width: 14, height: 14, borderRadius: '50%', background: hex, display: 'inline-block', border: '1px solid rgba(0,0,0,0.15)', flexShrink: 0 }} />
                          )}
                          <span style={{ fontSize: 13, fontWeight: 700, color: '#1a1a2e' }}>{colorName}</span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: isMultiColor ? '1fr 1fr 1fr' : '1fr 1fr', gap: 10, marginBottom: 12 }}>
                          <div>
                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: '#616373', marginBottom: 4 }}>Selling price (₹)</label>
                            <input
                              type="number"
                              min="0"
                              value={getColorPrice(color, 'price')}
                              placeholder={`Default: ₹${form.price || 0}`}
                              onChange={(e) => setColorPrice(color, 'price', e.target.value)}
                              onKeyDown={(e) => { if (e.key === '-' || e.key === 'e' || e.key === '+') e.preventDefault() }}
                              style={{ width: '100%', padding: '7px 10px', fontSize: 13, border: '1px solid #e5e5ea', borderRadius: 6 }}
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: '#616373', marginBottom: 4 }}>MRP (₹)</label>
                            <input
                              type="number"
                              min="0"
                              value={getColorPrice(color, 'mrp')}
                              placeholder={`Default: ₹${form.mrp || 0}`}
                              onChange={(e) => setColorPrice(color, 'mrp', e.target.value)}
                              onKeyDown={(e) => { if (e.key === '-' || e.key === 'e' || e.key === '+') e.preventDefault() }}
                              style={{ width: '100%', padding: '7px 10px', fontSize: 13, border: '1px solid #e5e5ea', borderRadius: 6 }}
                            />
                          </div>
                          {isMultiColor && (
                            <div>
                              <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: '#616373', marginBottom: 4 }}>Stock (this colour)</label>
                              <input
                                type="number"
                                value={getColorStock(color)}
                                disabled
                                readOnly
                                title="Auto-computed from size stock below"
                                style={{ width: '100%', padding: '7px 10px', fontSize: 13, border: '1px solid #e5e5ea', borderRadius: 6, background: '#f5f5f7', color: '#1a1a2e', fontWeight: 700 }}
                              />
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 10 }}>
                          {APPAREL_SIZE_OPTIONS.map((size) => {
                            const value = getSizeStockForColor(color, size)
                            const active = value > 0
                            return (
                              <div
                                key={size}
                                style={{
                                  border: active ? '1.5px solid #75001F' : '1px solid #e5e5ea',
                                  borderRadius: 8,
                                  padding: '10px 8px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  gap: 6,
                                  background: active ? 'rgba(117, 0, 31, 0.03)' : '#fff',
                                  transition: 'border-color 120ms ease, background 120ms ease',
                                }}
                              >
                                <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.1em', color: active ? '#75001F' : '#616373' }}>
                                  {size}
                                </div>
                                <input
                                  type="number"
                                  min="0"
                                  value={value || ''}
                                  placeholder="0"
                                  onChange={(e) => setSizeStockForColor(color, size, e.target.value)}
                                  style={{ width: '100%', textAlign: 'center', padding: '6px 4px', fontSize: 14, fontWeight: 600, border: '1px solid #e5e5ea', borderRadius: 6 }}
                                />
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                  <span className="img-hint">{isMultiColor ? 'Each colour has its own price and stock. The total shown per colour is the sum across all its sizes.' : 'Each colour has its own stock. Total stock above is the sum across all colours and sizes.'}</span>
                </>
              )}
            </div>

            <div className="field full">
              <label>Status</label>
              <select
                value={stockIsZero ? 'out_of_stock' : form.status}
                onChange={set('status')}
                disabled={stockIsZero}
              >
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                {stockIsZero && <option value="out_of_stock">Out of stock</option>}
              </select>
              {stockIsZero && (
                <span style={{ display: 'block', marginTop: 4, fontSize: 11, color: '#8a8b96' }}>
                  Automatically set to Out of stock when stock is 0.
                </span>
              )}
            </div>

            <div className="field full">
              <label>Badges</label>
              <div className="badge-picker">
                {BADGES.map((b) => {
                  const on = (form.badges || []).includes(b.key)
                  return (
                    <button
                      type="button"
                      key={b.key}
                      className={`badge-chip ${on ? 'active' : ''}`}
                      onClick={() => toggleBadge(b.key)}
                    >
                      {b.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="field full">
              <label>Featured in</label>
              <div className="badge-picker">
                {FLAGS.map((f) => {
                  const on = (form.flags || []).includes(f.key)
                  return (
                    <button
                      type="button"
                      key={f.key}
                      className={`badge-chip ${on ? 'active' : ''}`}
                      onClick={() => toggleFlag(f.key)}
                    >
                      {f.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <h4 className="form-section">Product Details</h4>

            <div className="form-grid">
              <div className="field">
                <label>Style No</label>
                <input value={form.styleNo} onChange={set('styleNo')} placeholder="e.g. TDRS0005 (no hyphens)" />
              </div>
              <div className="field">
                <label>Design No</label>
                <input value={form.designNo} onChange={set('designNo')} placeholder="e.g. AP36500" />
              </div>
              <div className="field">
                <label>Category</label>
                <select value={form.category} onChange={set('category')}>
                  <option value="">Select…</option>
                  {apparelCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Occasion</label>
                <select value={form.occasion} onChange={set('occasion')}>
                  <option value="">Select…</option>
                  {APPAREL_OCCASIONS.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Weight</label>
                <input value={form.weight} onChange={set('weight')} placeholder="e.g. 480 g" />
              </div>
            </div>

            <h4 className="form-section">Product Speciality</h4>
            <div className="field full">
              <label>Story</label>
              <textarea
                value={form.story}
                onChange={set('story')}
                placeholder="One paragraph on what makes this piece special — fabric, embroidery, occasion…"
              />
            </div>

            <h4 className="form-section">Style &amp; Fit Tips</h4>
            <div className="field full">
              <label>Style tips</label>
              <textarea
                value={form.styleTips}
                onChange={set('styleTips')}
                placeholder="Jewellery pairings, dupatta drape, footwear cues…"
              />
            </div>
            <div className="field full">
              <label>Fit tips</label>
              <textarea
                value={form.fitTips}
                onChange={set('fitTips')}
                placeholder="Size-up notes, length, lining, alteration margin…"
              />
            </div>

            <h4 className="form-section">Shipping &amp; Returns</h4>
            <div className="field full">
              <label>Shipping &amp; returns copy</label>
              <textarea
                value={form.shippingReturns}
                onChange={set('shippingReturns')}
                placeholder="Return window, condition requirements, delivery estimate… Separate paragraphs with a blank line."
                rows={5}
              />
            </div>

            <h4 className="form-section">FAQs</h4>
            <p className="form-section-hint">
              Question / answer pairs shown at the bottom of the product page.
            </p>
            <div className="faq-editor">
              {(form.faqs || []).map((faq, i) => (
                <div className="faq-row" key={i}>
                  <div className="faq-head">
                    <span className="faq-idx">#{i + 1}</span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      title="Remove FAQ"
                      onClick={() => removeFaq(i)}
                    >
                      <IconTrash size={14} />
                    </button>
                  </div>
                  <div className="field full">
                    <label>Question</label>
                    <input
                      value={faq.q}
                      onChange={(e) => setFaq(i, 'q', e.target.value)}
                      placeholder="e.g. Can I customise the dupatta?"
                    />
                  </div>
                  <div className="field full">
                    <label>Answer</label>
                    <textarea
                      value={faq.a}
                      onChange={(e) => setFaq(i, 'a', e.target.value)}
                      placeholder="Answer shown when the shopper expands this FAQ."
                    />
                  </div>
                </div>
              ))}
              <button type="button" className="btn btn-outline btn-sm" onClick={addFaq}>
                <IconPlus size={15} /> Add FAQ
              </button>
            </div>
          </form>
        </Modal>
      )}

      {viewing && (
        <Modal
          title={viewing.name || 'Apparel details'}
          subtitle={viewing.id}
          onClose={() => setViewing(null)}
          wide
          footer={
            <>
              <button className="btn btn-outline" onClick={() => setViewing(null)}>Close</button>
              <button
                className="btn btn-primary"
                onClick={() => { const p = viewing; setViewing(null); openEdit(p) }}
              >
                <IconPencil size={15} /> Edit this apparel
              </button>
            </>
          }
        >
          <ProductDetailsView p={viewing} />
        </Modal>
      )}

      {confirm && (
        <ConfirmDialog
          title="Delete apparel"
          message={`Are you sure you want to delete "${confirm.name}" (${confirm.id})? This cannot be recovered.`}
          confirmLabel="Yes, delete"
          cancelLabel="No, cancel"
          onConfirm={doDelete}
          onClose={() => setConfirm(null)}
          busy={saving}
        />
      )}

      {confirmSave && (
        <ConfirmDialog
          title="Update apparel"
          message="Are you sure you want to update this apparel?"
          confirmLabel={saving ? 'Updating…' : 'Yes, update'}
          cancelLabel="No, cancel"
          tone="primary"
          onConfirm={doSave}
          onClose={() => setConfirmSave(false)}
          busy={saving}
        />
      )}
    </>
  )
}

function titleCaseCategory(id, cats) {
  if (!id) return ''
  const found = (cats || []).find((c) => c.id === id)
  return found ? found.name : id
}
