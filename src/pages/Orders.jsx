import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { orders as api, customers as custApi, products as prodApi, apparels as apparelsApi } from '../api/client'
import { inr, fmtDate, orderStatusClass, payStatusClass, titleCase } from '../lib/format'
import { useToast } from '../context/ToastContext'
import Modal from '../components/Modal'
import ConfirmDialog from '../components/ConfirmDialog'
import Pagination from '../components/Pagination'

const STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']
const PAYSTATES = ['pending', 'paid', 'refunded']
const EMPTY = { customer: '', city: '', product: '', items: '1', amount: '', status: 'pending', payment: 'pending' }

// How often we re-poll the batched tracking endpoint. 60s matches the
// server-side Shiprocket cache TTL, so a poll cycle that lands just
// after an entry expires picks up fresh data; one that lands inside
// the TTL hits the cache and is cheap.
const TRACKING_POLL_MS = 60_000

// Rows per page. Ten keeps the viewport uncluttered without burying
// pagination controls below the fold on common laptop heights.
const PAGE_SIZE = 10

// Debounce window for the search box. Each keystroke triggered a Mongo
// query otherwise — on a mature store that's a ~400ms burst between
// characters. 300ms matches typical user pause-to-read time.
const SEARCH_DEBOUNCE_MS = 300

// Forward-progress rank used to decide whether a live Shiprocket status
// should overwrite the row's stored status locally. Matches the server's
// STATUS_RANK in orderController — kept in sync so UI and persistence
// agree on which transitions count as forward motion. Cancellation is
// intentionally omitted (never auto-applied).
const STATUS_RANK = { pending: 0, processing: 1, shipped: 2, delivered: 3 }

// Throttle for the full-table background sweep. The sweep fans out one
// Shiprocket call per non-terminal order (568 in a mature store), so
// we don't want to re-run it on every remount — a reload, a nav back
// to /orders, StrictMode's double-mount in dev. Module-level so it
// survives component remounts within the same tab session.
const FULL_SWEEP_COOLDOWN_MS = 5 * 60 * 1000
let _lastFullSweepAt = 0
let _fullSweepInFlight = null

export default function Orders() {
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [byStatus, setByStatus] = useState({})
  const [allTotal, setAllTotal] = useState(0)

  // Modal autocomplete lists — fetched lazily the first time the New Order
  // modal opens. Loading them up-front added two fetch-all requests to the
  // hot path on every page mount.
  const [custs, setCusts] = useState([])
  const [prods, setProds] = useState([])
  const [sideLoaded, setSideLoaded] = useState(false)

  const [searchParams] = useSearchParams()
  const [q, setQ] = useState(() => searchParams.get('q') || '')
  const [statusFilter, setStatusFilter] = useState('all')

  // Debounced search needle — `q` updates on each keystroke, `debouncedQ`
  // lags by SEARCH_DEBOUNCE_MS so we don't re-hit Mongo on every letter.
  const [debouncedQ, setDebouncedQ] = useState(() => searchParams.get('q') || '')

  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [cancelOrder, setCancelOrder] = useState(null)
  const [tracking, setTracking] = useState({})
  const [trackingLoading, setTrackingLoading] = useState(false)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)

  // Monotonic request id — a slow earlier request landing after a faster
  // later one would clobber the UI with stale rows. We ignore any response
  // whose id is less than the latest one we've issued.
  const reqIdRef = useRef(0)

  // Debounce `q` → `debouncedQ`
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [q])

  // Sync search when navigated here from the topbar global search
  useEffect(() => {
    const urlQ = searchParams.get('q') || ''
    setQ(urlQ)
    setDebouncedQ(urlQ)
  }, [searchParams])

  // Reset to page 1 whenever the user narrows the result set — otherwise
  // changing the filter while on page 5 can leave the table empty.
  useEffect(() => { setPage(1) }, [debouncedQ, statusFilter])

  // Fetch the current page from the server. `page`, `debouncedQ`, and
  // `statusFilter` make up the query key; any change triggers a reload.
  const load = () => {
    const id = ++reqIdRef.current
    setLoading(true)
    return api
      .list({ page, pageSize: PAGE_SIZE, q: debouncedQ, status: statusFilter })
      .then((data) => {
        if (id !== reqIdRef.current) return
        setRows(data?.rows || [])
        setTotal(data?.total || 0)
        setByStatus(data?.stats?.byStatus || {})
        setAllTotal(data?.stats?.all || 0)
      })
      .catch((e) => { if (id === reqIdRef.current) toast.bad(e.message) })
      .finally(() => { if (id === reqIdRef.current) setLoading(false) })
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, debouncedQ, statusFilter])

  // Autocomplete lists for the New Order modal — only needed when the admin
  // opens the modal, so defer the two fetch-all calls until then.
  const ensureSideData = () => {
    if (sideLoaded) return
    setSideLoaded(true)
    custApi.list({ pageSize: 'all' })
      .then((d) => setCusts(d?.rows || []))
      .catch(() => {})
    Promise.all([
      prodApi.list().then((d) => Array.isArray(d) ? d : d?.rows || []).catch(() => []),
      apparelsApi.list().then((d) => Array.isArray(d) ? d : d?.rows || []).catch(() => []),
    ]).then(([p, a]) => setProds([...p, ...a]))
  }

  // Background full-table sweep. Chip counts come from the aggregation now,
  // so the primary purpose here is persisting Shiprocket-driven forward
  // transitions into Mongo for the orders the admin hasn't opened yet.
  // Still gated by a 5-minute cooldown + a shared in-flight promise so a
  // reload or /orders-navigation doesn't re-fire the sweep.
  useEffect(() => {
    if (!rows) return
    const now = Date.now()
    if (now - _lastFullSweepAt < FULL_SWEEP_COOLDOWN_MS) return

    let cancelled = false
    const sweep = _fullSweepInFlight || (_fullSweepInFlight = api
      .tracking()
      .finally(() => {
        _lastFullSweepAt = Date.now()
        _fullSweepInFlight = null
      })
    )

    sweep
      .then((data) => {
        if (cancelled) return
        const trackingMap = data?.tracking || {}
        setTracking((prev) => ({ ...prev, ...trackingMap }))
        setRows((prev) => {
          if (!prev) return prev
          let changed = false
          const next = prev.map((o) => {
            const t = trackingMap[o.id]
            if (!t?.internalStatus) return o
            const oldRank = STATUS_RANK[o.status]
            const newRank = STATUS_RANK[t.internalStatus]
            if (
              t.internalStatus !== 'cancelled' &&
              Number.isInteger(oldRank) &&
              Number.isInteger(newRank) &&
              newRank > oldRank
            ) {
              changed = true
              return { ...o, status: t.internalStatus }
            }
            return o
          })
          return changed ? next : prev
        })
      })
      .catch((e) => console.warn('[orders] full tracking sweep failed', e?.message || e))

    return () => { cancelled = true }
    // Run once after rows first loads; subsequent page/filter changes don't
    // re-fire it (the cooldown would block them anyway).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows !== null])

  // Pick the effective status for an order — the live Shiprocket entry if
  // we've got one, otherwise the stored internal field.
  const effectiveStatus = (o) => {
    const t = tracking[o.id]
    if (t?.internalStatus) return t.internalStatus
    return o.status || 'pending'
  }

  // Comma-joined ids of the currently-visible page. Used as the effect key
  // so a page change triggers a fresh tracking pull instead of waiting out
  // the 60s interval.
  const pagedIdsKey = (rows || []).map((o) => o.id).join(',')

  useEffect(() => {
    if (!pagedIdsKey) return
    const ids = pagedIdsKey.split(',')
    let cancelled = false
    let first = true

    const pull = async () => {
      if (first) setTrackingLoading(true)
      try {
        const data = await api.tracking(ids)
        if (!cancelled) {
          const trackingMap = data?.tracking || {}
          setTracking((prev) => ({ ...prev, ...trackingMap }))
          setRows((prev) => {
            if (!prev) return prev
            let changed = false
            const next = prev.map((o) => {
              const t = trackingMap[o.id]
              if (!t?.internalStatus) return o
              const oldRank = STATUS_RANK[o.status]
              const newRank = STATUS_RANK[t.internalStatus]
              if (
                t.internalStatus !== 'cancelled' &&
                Number.isInteger(oldRank) &&
                Number.isInteger(newRank) &&
                newRank > oldRank
              ) {
                changed = true
                return { ...o, status: t.internalStatus }
              }
              return o
            })
            return changed ? next : prev
          })
        }
      } catch (e) {
        console.warn('[orders] tracking fetch failed', e?.message || e)
      } finally {
        if (first && !cancelled) setTrackingLoading(false)
        first = false
      }
    }

    pull()
    const t = setInterval(pull, TRACKING_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [pagedIdsKey])

  function openNew() { ensureSideData(); setForm(EMPTY); setEditing({}) }
  function openEdit(o) {
    ensureSideData()
    setForm({ ...EMPTY, ...o, items: String(o.items ?? 1), amount: o.amount ?? '' })
    setEditing(o)
    // Fetch the full order (address, phone, email excluded from the list response)
    api.get(o.id)
      .then((full) => setEditing((prev) => prev?.id === o.id ? { ...prev, ...full } : prev))
      .catch(() => {})
  }

  // when a customer is picked on a new order, prefill their city
  function onCustomer(e) {
    const name = e.target.value
    const c = custs.find((x) => x.name === name)
    setForm((f) => ({ ...f, customer: name, city: c?.city || f.city }))
  }
  function onProduct(e) {
    const name = e.target.value
    const p = prods.find((x) => x.name === name)
    setForm((f) => ({ ...f, product: name, amount: p ? String((p.price || 0) * (Number(f.items) || 1)) : f.amount }))
  }

  async function save(e) {
    e.preventDefault()
    if (!form.customer.trim()) return toast.bad('Customer is required')
    setSaving(true)
    try {
      const payload = { ...form, items: Number(form.items) || 1, amount: Number(form.amount) || 0 }
      if (editing.id) { await api.update(editing.id, payload); toast.ok('Order updated') }
      else { await api.create(payload); toast.ok('Order created') }
      setEditing(null); load()
    } catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  async function doDelete() {
    setSaving(true)
    try { await api.remove(confirm.id); toast.ok('Order deleted'); setConfirm(null); load() }
    catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  async function doCancelOrder() {
    if (!cancelOrder) return
    setSaving(true)
    try {
      await api.update(cancelOrder.id, { status: 'cancelled' })
      toast.ok(`Order ${cancelOrder.id} cancelled`)
      setCancelOrder(null)
      if (editing && editing.id === cancelOrder.id) setEditing(null)
      load()
    } catch (e) {
      toast.bad(e.message)
    } finally {
      setSaving(false)
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  // Shape consumed by the row badge renderer below.
  function resolveRowStatus(o) {
    const t = tracking[o.id]
    const internal = effectiveStatus(o)
    if (t) {
      const raw = (t.currentStatus || '').trim()
      const isNumericCode = /^\d+$/.test(raw)
      return {
        text: raw && !isNumericCode ? raw : titleCase(internal),
        internal,
        source: t.source || 'shiprocket',
        courier: t.courier || '',
        awb: t.awbCode || '',
      }
    }
    return {
      text: titleCase(internal),
      internal,
      source: 'internal',
      courier: o?.shiprocket?.courier || '',
      awb: o?.shiprocket?.awbCode || '',
    }
  }

  // Chip counts come from the server aggregation (all orders, by status).
  // Fall back to zero for buckets the server didn't send so the UI doesn't
  // flash NaN.
  const counts = {
    all: allTotal,
    pending: byStatus.pending || 0,
    processing: byStatus.processing || 0,
    shipped: byStatus.shipped || 0,
    delivered: byStatus.delivered || 0,
    cancelled: byStatus.cancelled || 0,
  }

  return (
    <>
      <div className="toolbar">
        <div className="chips">
          {['all', ...STATUSES].map((s) => (
            <button key={s} className={`chip ${statusFilter === s ? 'active' : ''}`} onClick={() => setStatusFilter(s)}>
              {s === 'all' ? 'All' : titleCase(s)} {counts[s] ? <span style={{ opacity: 0.7 }}>· {counts[s]}</span> : ''}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <div className="search-box">
          <span>🔍</span>
          <input placeholder="Search orders…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="btn btn-primary" onClick={openNew}>＋ New order</button>
      </div>

      <div className="card">
        {rows === null ? <div className="spinner" /> : total === 0 ? (
          <div className="empty"><div className="em-ico">🧾</div><p>No orders found</p></div>
        ) : (
          <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Order</th><th>Customer</th><th>Product</th><th className="num">Items</th>
                  <th className="num">Amount</th><th>Payment</th><th>Status</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td><div style={{ fontWeight: 700 }}>{o.id}</div><div className="p-sub">{fmtDate(o.date)}</div></td>
                    <td>
                      <div className="person">
                        <div className="avatar">{o.avatar}</div>
                        <div><div className="p-name">{o.customer}</div><div className="p-sub">{o.city || '—'}</div></div>
                      </div>
                    </td>
                    <td style={{ maxWidth: 220 }}>
                      {Array.isArray(o.lineItems) && o.lineItems.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          {o.lineItems.map((it, i) => (
                            <div key={i}>
                              <div style={{ fontWeight: 500 }}>{it.name || it.productId}</div>
                              {(it.size || it.colorId || it.color) && (
                                <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>
                                  {[it.size, it.colorId || it.color].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (o.product || '—')}
                    </td>
                    <td className="num">{o.items}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{inr(o.amount)}</td>
                    <td><span className={`badge ${payStatusClass[o.payment] || 'grey'}`}>{titleCase(o.payment)}</span></td>
                    <td>
                      {(() => {
                        const r = resolveRowStatus(o)
                        const live = r.source === 'shiprocket'
                        const title = live
                          ? `Live Shiprocket status${r.courier ? ` · ${r.courier}` : ''}${r.awb ? ` · AWB ${r.awb}` : ''}`
                          : trackingLoading
                            ? 'Fetching live status…'
                            : 'No Shiprocket shipment yet — showing internal status'
                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span
                              className={`badge ${orderStatusClass[r.internal] || 'grey'}`}
                              title={title}
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                            >
                              {live && (
                                <span
                                  aria-hidden
                                  title="Live from Shiprocket"
                                  style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: '50%',
                                    background: '#22c55e',
                                    boxShadow: '0 0 0 2px rgba(34,197,94,0.2)',
                                  }}
                                />
                              )}
                              {r.text}
                            </span>
                            {(r.courier || r.awb) && (
                              <span className="p-sub" style={{ fontSize: 11, fontFamily: 'monospace' }}>
                                {r.courier}{r.courier && r.awb ? ' · ' : ''}{r.awb}
                              </span>
                            )}
                          </div>
                        )
                      })()}
                    </td>
                    <td>
                      <div className="cell-actions">
                        <button className="icon-btn" title="Edit" onClick={() => openEdit(o)}>✏️</button>
                        <button className="icon-btn danger" title="Delete" onClick={() => setConfirm(o)}>🗑</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              onChange={setPage}
            />
          </div>
        )}
      </div>

      {editing && (
        <Modal
          title={editing.id ? `Edit ${editing.id}` : 'Create order'}
          onClose={() => setEditing(null)}
          wide
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save order'}</button>
            </>
          }
        >
          <form className="form-grid" onSubmit={save}>
            <div className="field">
              <label>Customer</label>
              <input list="cust-list" value={form.customer} onChange={onCustomer} placeholder="Ananya Iyer" />
              <datalist id="cust-list">{custs.map((c) => <option key={c.id} value={c.name} />)}</datalist>
            </div>
            <div className="field">
              <label>City</label>
              <input value={form.city} onChange={set('city')} placeholder="Chennai" />
            </div>
            <div className="field full">
              <label>Product</label>
              <input list="prod-list" value={form.product} onChange={onProduct} placeholder="Royal Kanjivaram Silk" />
              <datalist id="prod-list">{prods.map((p) => <option key={p.id} value={p.name} />)}</datalist>
            </div>
            <div className="field">
              <label>Items</label>
              <input type="number" value={form.items} onChange={set('items')} min="1" />
            </div>
            <div className="field">
              <label>Amount (₹)</label>
              <input type="number" value={form.amount} onChange={set('amount')} placeholder="18999" />
            </div>
            <div className="field">
              <label>Payment</label>
              <select value={form.payment} onChange={set('payment')}>
                {PAYSTATES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
              </select>
            </div>
          </form>
          {!editing.id && (
            <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 6 }}>
              A matching entry is automatically added to the Payments ledger.
            </p>
          )}
          {editing.id && Array.isArray(editing.lineItems) && editing.lineItems.length > 0 && (
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--line, #eee)' }}>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Order lines</div>
              <table style={{ width: '100%', fontSize: 12.5, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ color: 'var(--ink-soft)', textAlign: 'left' }}>
                    <th style={{ padding: '4px 8px 4px 0' }}>Product</th>
                    <th style={{ padding: '4px 8px' }}>Size</th>
                    <th style={{ padding: '4px 8px' }}>Colour</th>
                    <th style={{ padding: '4px 8px', textAlign: 'right' }}>Qty</th>
                    <th style={{ padding: '4px 0 4px 8px', textAlign: 'right' }}>Unit price</th>
                  </tr>
                </thead>
                <tbody>
                  {editing.lineItems.map((it, i) => (
                    <tr key={i} style={{ borderTop: '1px solid var(--line, #eee)' }}>
                      <td style={{ padding: '5px 8px 5px 0' }}>
                        <div style={{ fontWeight: 500 }}>{it.name || it.productId}</div>
                        <div style={{ color: 'var(--ink-soft)', fontSize: 11 }}>{it.productId}</div>
                      </td>
                      <td style={{ padding: '5px 8px' }}>
                        {it.size ? <span style={{ background: 'var(--bg-soft, #f5f5f5)', padding: '2px 6px', borderRadius: 3, fontWeight: 600 }}>{it.size}</span> : <span style={{ color: 'var(--ink-soft)' }}>—</span>}
                      </td>
                      <td style={{ padding: '5px 8px' }}>
                        {(it.colorId || it.color) ? <span style={{ background: 'var(--bg-soft, #f5f5f5)', padding: '2px 6px', borderRadius: 3, fontWeight: 600 }}>{it.colorId || it.color}</span> : <span style={{ color: 'var(--ink-soft)' }}>—</span>}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'right' }}>{it.qty}</td>
                      <td style={{ padding: '5px 0 5px 8px', textAlign: 'right' }}>{inr(it.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {editing.id && (editing.address || editing.phone || editing.email) && (
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--line, #eee)' }}>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Delivery details</div>
              <div style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--ink)' }}>
                {editing.address?.line1 && <div>{editing.address.line1}</div>}
                {editing.address?.line2 && <div>{editing.address.line2}</div>}
                {(editing.address?.city || editing.address?.state || editing.address?.pincode) && (
                  <div>
                    {[editing.address.city, editing.address.state, editing.address.pincode].filter(Boolean).join(', ')}
                  </div>
                )}
                {editing.address?.country && editing.address.country !== 'India' && <div>{editing.address.country}</div>}
                {editing.phone && <div style={{ marginTop: 4 }}>📞 {editing.phone}</div>}
                {editing.email && <div>✉ {editing.email}</div>}
              </div>
            </div>
          )}
          {editing.id && editing.status !== 'cancelled' && (
            <div
              style={{
                marginTop: 16,
                paddingTop: 16,
                borderTop: '1px solid var(--line, #eee)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Cancel this order</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>
                  Restores stock and cancels the Shiprocket shipment. This can&apos;t be undone.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => setCancelOrder(editing)}
                disabled={saving}
              >
                Cancel order
              </button>
            </div>
          )}
        </Modal>
      )}

      {confirm && (
        <ConfirmDialog
          title="Delete order"
          message={`Delete order ${confirm.id} for ${confirm.customer}?`}
          onConfirm={doDelete}
          onClose={() => setConfirm(null)}
          busy={saving}
        />
      )}

      {cancelOrder && (
        <ConfirmDialog
          title="Cancel order"
          message={`Cancel order ${cancelOrder.id} for ${cancelOrder.customer}? Stock will be restored and the Shiprocket shipment will be cancelled.`}
          confirmLabel={saving ? 'Cancelling…' : 'Yes, cancel order'}
          cancelLabel="No, keep it"
          tone="danger"
          onConfirm={doCancelOrder}
          onClose={() => setCancelOrder(null)}
          busy={saving}
        />
      )}

    </>
  )
}
