import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { customers as api } from '../api/client'
import { inr, inrK, segmentClass } from '../lib/format'
import { useToast } from '../context/ToastContext'
import Modal from '../components/Modal'
import ConfirmDialog from '../components/ConfirmDialog'
import Pagination from '../components/Pagination'
import { IconUsers, IconStar, IconRupee, IconBag, IconUserPlus, IconSearch, IconMail, IconPhone, IconMapPin, IconPencil, IconTrash } from '../components/icons'

const SEGMENTS = ['New', 'Loyal', 'VIP']
const EMPTY = { name: '', email: '', phone: '', city: '', segment: 'New' }
const PAGE = 6
const SEARCH_DEBOUNCE_MS = 300

export default function Customers() {
  const toast = useToast()
  const [searchParams] = useSearchParams()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState(null)
  const [q, setQ] = useState(() => searchParams.get('q') || '')
  const [debouncedQ, setDebouncedQ] = useState(() => searchParams.get('q') || '')
  const [segFilter, setSegFilter] = useState('all')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const reqIdRef = useRef(0)

  // Debounce `q` so a letter-by-letter typer doesn't hit Mongo 10× per word.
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

  useEffect(() => { setPage(1) }, [debouncedQ, segFilter])

  const load = () => {
    const id = ++reqIdRef.current
    setLoading(true)
    return api
      .list({ page, pageSize: PAGE, q: debouncedQ, segment: segFilter })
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
  }, [page, debouncedQ, segFilter])

  function openNew() { setForm(EMPTY); setEditing({}) }
  function openEdit(c) { setForm({ ...EMPTY, ...c }); setEditing(c) }

  async function save(e) {
    e.preventDefault()
    if (!form.name.trim()) return toast.bad('Name is required')
    setSaving(true)
    try {
      if (editing.id) { await api.update(editing.id, form); toast.ok('Customer updated') }
      else { await api.create(form); toast.ok('Customer added') }
      setEditing(null); load()
    } catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  async function doDelete() {
    setSaving(true)
    try { await api.remove(confirm.id); toast.ok('Customer deleted'); setConfirm(null); load() }
    catch (e) { toast.bad(e.message) } finally { setSaving(false) }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const cards = stats ? [
    { label: 'Total Customers', value: stats.total, Icon: IconUsers, cls: 'c-rev' },
    { label: 'VIP Customers', value: stats.vip, Icon: IconStar, cls: 'c-ord' },
    { label: 'Lifetime Value', value: inrK(stats.ltv), Icon: IconRupee, cls: 'c-cus' },
    { label: 'Avg. Order Value', value: inr(stats.aov), Icon: IconBag, cls: 'c-stk' },
  ] : []
  const chips = [
    { k: 'all', l: 'All' },
    { k: 'VIP', l: 'VIP' },
    { k: 'Loyal', l: 'Loyal' },
    { k: 'New', l: 'New' },
    { k: 'registered', l: 'Registered' },
  ]

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Customers</h1>
          <p>Your customer relationships in one place</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={openNew}><IconUserPlus size={18} /> Add Customer</button>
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

      <div className="card filter-bar">
        <div className="search-box grow">
          <IconSearch size={18} />
          <input placeholder="Search customers…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="chips">
          {chips.map((c) => (
            <button key={c.k} className={`chip ${segFilter === c.k ? 'active' : ''}`} onClick={() => setSegFilter(c.k)}>{c.l}</button>
          ))}
        </div>
      </div>

      {rows === null ? <div className="spinner" /> : total === 0 ? (
        <div className="card"><div className="empty"><div className="em-ico">👥</div><p>No customers found</p></div></div>
      ) : (
        <>
          <div className="prod-grid" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
          {rows.map((c) => (
            <div className="cust-card" key={c.id}>
              <div className="cc-top">
                <div className="cc-id">
                  <div className="avatar cc-av">{c.avatar}</div>
                  <div>
                    <div className="cc-name">{c.name}</div>
                    <div className="cc-sub">{c.id}</div>
                  </div>
                </div>
                {c.source === 'registered' ? (
                  <span className="badge grey" title="Signed up on the storefront, no orders yet">Registered</span>
                ) : (
                  <span className={`badge ${segmentClass[c.segment] || 'grey'}`}>{c.segment}</span>
                )}
              </div>

              <div className="cc-info">
                <div className="cc-row"><IconMail size={15} /> <span>{c.email || '—'}</span></div>
                <div className="cc-row"><IconPhone size={15} /> <span>{c.phone || '—'}</span></div>
                <div className="cc-row"><IconMapPin size={15} /> <span>{c.city || '—'}</span></div>
              </div>

              <div className="cc-foot">
                <div className="cc-orders"><IconBag size={15} /> <b>{c.orders || 0}</b> orders</div>
                <div className="cc-spent">
                  <div className="cc-spent-l">Total spent</div>
                  <div className="cc-spent-v">{inr(c.spent)}</div>
                </div>
              </div>

              <div className="cc-actions">
                <button className="btn btn-outline btn-sm" onClick={() => openEdit(c)}><IconPencil size={14} /> Edit</button>
                <button className="icon-btn danger" title={c.source === 'registered' ? 'Remove storefront account' : 'Delete'} onClick={() => setConfirm(c)}><IconTrash size={15} /></button>
              </div>
            </div>
          ))}
          </div>
          <Pagination page={page} pageSize={PAGE} total={total} onChange={setPage} />
        </>
      )}

      {editing && (
        <Modal
          title={editing.id ? 'Edit Customer' : 'Add Customer'}
          subtitle={
            editing.id
              ? editing.source === 'registered'
                ? 'Storefront account — name, email and phone sync to their login'
                : editing.id
              : 'Add a new patron to your CRM'
          }
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn btn-outline" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : editing.id ? 'Save changes' : 'Add Customer'}</button>
            </>
          }
        >
          <form onSubmit={save}>
            <div className="field full">
              <label>Full name</label>
              <input value={form.name} onChange={set('name')} placeholder="e.g. Ananya Iyer" autoFocus />
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Email</label>
                <input type="email" value={form.email} onChange={set('email')} placeholder="ananya@gmail.com" />
              </div>
              <div className="field">
                <label>Phone</label>
                <input value={form.phone} onChange={set('phone')} placeholder="+91 98765 43210" />
              </div>
              <div className="field">
                <label>City</label>
                <input value={form.city} onChange={set('city')} placeholder="Chennai" />
              </div>
              <div className="field">
                <label>Segment</label>
                <select value={form.segment} onChange={set('segment')}>
                  {SEGMENTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.source === 'registered' ? 'Remove storefront account' : 'Delete customer'}
          message={
            confirm.source === 'registered'
              ? `This will delete "${confirm.name}"'s storefront login. Any orders they placed will remain. Continue?`
              : `Delete "${confirm.name}" (${confirm.id})?`
          }
          onConfirm={doDelete}
          onClose={() => setConfirm(null)}
          busy={saving}
        />
      )}
    </>
  )
}
