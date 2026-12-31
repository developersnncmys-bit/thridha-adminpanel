import { useEffect, useRef, useState } from 'react'
import { payments as api, orders as ordApi } from '../api/client'
import { inr, payStatusClass, titleCase } from '../lib/format'
import { useToast } from '../context/ToastContext'
import Modal from '../components/Modal'
import Pagination from '../components/Pagination'
import { IconWallet, IconClock, IconRefresh, IconRupee, IconDownload, IconPlus, IconSearch } from '../components/icons'

const PAGE = 8
const METHODS = ['UPI', 'Card', 'Net Banking', 'Wallet']
const EMPTY = { orderId: '', customer: '', amount: '', method: 'UPI' }
const TABS = [{ k: 'all', l: 'All' }, { k: 'paid', l: 'Paid' }, { k: 'pending', l: 'Pending' }, { k: 'refunded', l: 'Refunded' }]
const SEARCH_DEBOUNCE_MS = 300

export default function Payments() {
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState(null)
  // Orders list for the "Link to order" dropdown in the Record Payment modal.
  // Fetched lazily the first time the admin opens the modal; the orders
  // fetch-all was previously happening on every mount and burning the same
  // bottleneck the Orders page itself was hitting.
  const [orders, setOrders] = useState([])
  const [sideLoaded, setSideLoaded] = useState(false)
  const [q, setQ] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')
  const [tab, setTab] = useState('all')
  const [recording, setRecording] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const reqIdRef = useRef(0)

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [q])

  useEffect(() => { setPage(1) }, [debouncedQ, tab])

  const load = () => {
    const id = ++reqIdRef.current
    setLoading(true)
    return api
      .list({ page, pageSize: PAGE, q: debouncedQ, status: tab })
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
  }, [page, debouncedQ, tab])

  // Load orders for the modal's "Link to order" dropdown. Kept lazy — the
  // admin rarely records a manual payment, so eagerly fetching every order
  // on page mount is wasted work.
  const ensureSideData = () => {
    if (sideLoaded) return
    setSideLoaded(true)
    ordApi.list({ pageSize: 'all' })
      .then((d) => setOrders(d?.rows || []))
      .catch(() => {})
  }

  function openRecording() { ensureSideData(); setForm(EMPTY); setRecording(true) }

  function onOrder(e) {
    const id = e.target.value
    const o = orders.find((x) => x.id === id)
    setForm((f) => ({ ...f, orderId: id, customer: o?.customer || f.customer, amount: o ? String(o.amount) : f.amount }))
  }

  async function record(e) {
    e.preventDefault()
    if (!form.customer.trim()) return toast.bad('Customer is required')
    setSaving(true)
    try {
      await api.record({ ...form, amount: Number(form.amount) || 0 })
      toast.ok('Payment recorded')
      setRecording(false); setForm(EMPTY); load()
    } catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  async function markPaid(p) {
    try { await api.markPaid(p.id); toast.ok('Marked as paid'); load() }
    catch (e) { toast.bad(e.message) }
  }

  // CSV escape: wrap in quotes and double any existing quotes so
  // commas, newlines and quotes inside cells don't break the columns.
  function csvCell(v) {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }

  // Export the currently-filtered/searched payments as a CSV. Hits the
  // server with pageSize=all so the export sees every matching row, not
  // just the visible page.
  async function exportCsv() {
    try {
      const data = await api.list({ q: debouncedQ, status: tab, pageSize: 'all' })
      const list = data?.rows || []
      if (list.length === 0) return toast.bad('Nothing to export')
      const headers = ['id', 'orderId', 'customer', 'amount', 'method', 'status', 'date']
      const lines = [headers.join(',')]
      for (const p of list) lines.push(headers.map((h) => csvCell(p[h])).join(','))
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const stamp = new Date().toISOString().slice(0, 10)
      a.href = url
      a.download = `payments-${stamp}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.ok(`Exported ${list.length} payment${list.length === 1 ? '' : 's'}`)
    } catch (e) {
      toast.bad(e.message)
    }
  }

  async function refund(p) {
    if (!confirm(`Refund ${inr(p.amount)} to ${p.customer}? The linked order will be cancelled.`)) return
    try { await api.refund(p.id); toast.ok('Payment refunded'); load() }
    catch (e) { toast.bad(e.message) }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const cards = stats ? [
    { label: 'Collected', value: inr(stats.collected), Icon: IconWallet, cls: 'c-cus' },
    { label: 'Pending', value: inr(stats.pending), Icon: IconClock, cls: 'c-ord' },
    { label: 'Refunded', value: inr(stats.refunded), Icon: IconRefresh, cls: 'c-rev' },
    { label: 'Transactions', value: stats.count, Icon: IconRupee, cls: 'c-stk' },
  ] : []

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Payments</h1>
          <p>Track transactions, settlements and refunds</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-outline" onClick={exportCsv}><IconDownload size={17} /> Export</button>
          <button className="btn btn-primary" onClick={openRecording}><IconPlus size={18} /> Record Payment</button>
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

      <div className="card">
        <div className="tab-bar">
          <div className="tabs">
            {TABS.map((t) => (
              <button key={t.k} className={`tab ${tab === t.k ? 'active' : ''}`} onClick={() => setTab(t.k)}>{t.l}</button>
            ))}
          </div>
          <div className="search-box tab-search">
            <IconSearch size={17} />
            <input placeholder="Search payments…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {rows === null ? <div className="spinner" /> : total === 0 ? (
          <div className="empty"><div className="em-ico">💳</div><p>No payments found</p></div>
        ) : (
          <>
          <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
            <table className="data">
              <thead>
                <tr><th>Payment ID</th><th>Order</th><th>Customer</th><th className="num">Amount</th><th>Method</th><th>Status</th><th>Date</th><th></th></tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="mono-sku">{p.id}</td>
                    <td style={{ fontWeight: 600 }}>{p.orderId || '—'}</td>
                    <td>
                      <div className="person">
                        <div className="avatar">{p.avatar}</div>
                        <div className="p-name">{p.customer}</div>
                      </div>
                    </td>
                    <td className="num" style={{ fontWeight: 700 }}>{inr(p.amount)}</td>
                    <td>{p.method}</td>
                    <td><span className={`badge ${payStatusClass[p.status] || 'grey'}`}>{titleCase(p.status)}</span></td>
                    <td className="p-sub">{p.date}</td>
                    <td>
                      <div className="cell-actions">
                        {p.status === 'pending' && (
                          <button className="btn btn-ghost btn-sm" onClick={() => markPaid(p)}>Mark paid</button>
                        )}
                        {p.status === 'paid' && (
                          <button className="icon-btn danger" title="Refund" onClick={() => refund(p)}><IconRefresh size={16} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="table-pager"><Pagination page={page} pageSize={PAGE} total={total} onChange={setPage} /></div>
          </>
        )}
      </div>

      {recording && (
        <Modal
          title="Record Payment"
          subtitle="Log a payment received against an order"
          onClose={() => setRecording(false)}
          footer={
            <>
              <button className="btn btn-outline" onClick={() => setRecording(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={record} disabled={saving}><IconRupee size={16} /> {saving ? 'Recording…' : 'Record Payment'}</button>
            </>
          }
        >
          <form onSubmit={record}>
            <div className="field full">
              <label>Link to order</label>
              <select value={form.orderId} onChange={onOrder}>
                <option value="">— None —</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{o.id} · {o.customer} · {inr(o.amount)}</option>)}
              </select>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Customer</label>
                <input value={form.customer} onChange={set('customer')} placeholder="Ananya Iyer" />
              </div>
              <div className="field">
                <label>Amount (₹)</label>
                <input type="number" value={form.amount} onChange={set('amount')} placeholder="18999" />
              </div>
            </div>
            <div className="field full">
              <label>Method</label>
              <select value={form.method} onChange={set('method')}>
                {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
