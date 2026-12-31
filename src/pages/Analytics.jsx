import { useEffect, useState } from 'react'
import { dashboard as dashboardApi } from '../api/client'
import { inr } from '../lib/format'
import { IconRupee, IconBag, IconRefresh, IconUsers, IconTrendUp, IconTrendDown } from '../components/icons'

function niceMax(v) {
  const step = Math.pow(10, Math.floor(Math.log10(v || 1)))
  return Math.max(Math.ceil(v / step) * step, 1)
}

function BarChart({ data, valueFormat }) {
  const w = 560, h = 240, pad = 44
  const max = niceMax(Math.max(...data.map((d) => d.value), 1))
  const bw = (w - pad) / (data.length || 1)
  const ticks = 4
  return (
    <div className="chart-box">
      <svg viewBox={`0 0 ${w} ${h + 20}`} className="chart-svg">
        {Array.from({ length: ticks + 1 }).map((_, i) => {
          const y = (i / ticks) * h
          const val = Math.round(max - (i / ticks) * max)
          return (
            <g key={i}>
              <line x1={pad} y1={y} x2={w} y2={y} stroke="#e2e2e6" strokeDasharray="3 4" />
              <text x={pad - 8} y={y + 4} textAnchor="end" className="axis-t">
                {valueFormat ? valueFormat(val) : val}
              </text>
            </g>
          )
        })}
        {data.map((d, i) => {
          const bh = (d.value / max) * h
          return (
            <g key={d.label + i}>
              <rect x={pad + i * bw + bw * 0.22} y={h - bh} width={bw * 0.56} height={Math.max(bh, 2)} rx="5"
                fill="url(#barfill)" />
              <text x={pad + i * bw + bw / 2} y={h + 16} textAnchor="middle" className="axis-t">{d.label}</text>
            </g>
          )
        })}
        <defs>
          <linearGradient id="barfill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c12a55" /><stop offset="100%" stopColor="#a21c45" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  )
}

function linePath(vals, w, h, pad, max) {
  const n = vals.length
  if (n === 0) return ''
  const x = (i) => pad + (n === 1 ? (w - pad) / 2 : (i / (n - 1)) * (w - pad))
  const y = (v) => (1 - v / max) * h
  const pts = vals.map((v, i) => [x(i), y(v)])
  let d = `M ${pts[0][0]} ${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]
    const cx = (x0 + x1) / 2
    d += ` C ${cx} ${y0} ${cx} ${y1} ${x1} ${y1}`
  }
  return d
}

function LineChart({ series, labels, valueFormat }) {
  const w = 560, h = 220, pad = 52
  const allVals = series.flatMap((s) => s.values)
  const max = niceMax(Math.max(...allVals, 1))
  const ticks = 4
  return (
    <div className="chart-box">
      <svg viewBox={`0 0 ${w} ${h + 24}`} className="chart-svg">
        {Array.from({ length: ticks + 1 }).map((_, i) => {
          const y = (i / ticks) * h
          const val = Math.round(max - (i / ticks) * max)
          return (
            <g key={i}>
              <line x1={pad} y1={y} x2={w} y2={y} stroke="#e2e2e6" strokeDasharray="3 4" />
              <text x={pad - 8} y={y + 4} textAnchor="end" className="axis-t">
                {valueFormat ? valueFormat(val) : val}
              </text>
            </g>
          )
        })}
        {series.map((s) => (
          <path key={s.label} d={linePath(s.values, w, h, pad, max)} fill="none" stroke={s.color} strokeWidth="2.5" />
        ))}
        {labels.map((d, i) => (
          <text
            key={d + i}
            x={pad + (labels.length === 1 ? (w - pad) / 2 : (i / (labels.length - 1)) * (w - pad))}
            y={h + 18}
            textAnchor="middle"
            className="axis-t"
          >
            {d}
          </text>
        ))}
      </svg>
      {series.length > 1 && (
        <div className="chart-legend">
          {series.map((s) => (
            <span key={s.label}><i style={{ background: s.color }} /> {s.label}</span>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Analytics() {
  // The payload is pre-computed server-side (see dashboardController
  // `buildAnalytics`): totals, 30-day deltas, 6-month order series,
  // 7-day revenue series, repeat-customer %, top-5 revenue products.
  // Shipping a few hundred bytes of JSON instead of four full tables.
  const [s, setS] = useState(null)

  useEffect(() => {
    let active = true
    dashboardApi.analytics()
      .then((payload) => { if (active) setS(payload) })
      .catch(() => {})
    return () => { active = false }
  }, [])

  if (!s) return <div className="spinner" />

  const cards = [
    { label: 'Total Revenue', value: inr(s.totalRevenue), Icon: IconRupee, delta: s.deltaRev, cls: 'c-rev' },
    { label: 'Avg. Order Value', value: inr(s.aov), Icon: IconBag, delta: s.deltaAov, cls: 'c-ord' },
    { label: 'Total Orders', value: s.totalOrders, Icon: IconRefresh, delta: s.deltaOrders, cls: 'c-cus' },
    { label: 'Repeat Customers', value: `${s.repeatPct.toFixed(1)}%`, Icon: IconUsers, delta: null, cls: 'c-stk' },
  ]

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Analytics</h1>
          <p>Deep insights into store performance</p>
        </div>
      </div>

      <div className="stat-grid">
        {cards.map((c) => {
          const up = (c.delta ?? 0) >= 0
          return (
            <div className={`stat ${c.cls}`} key={c.label}>
              <div className="stat-top">
                <div className="st-ico"><c.Icon size={20} /></div>
                {c.delta !== null && (
                  <span className={`delta-pill ${up ? 'up' : 'down'}`}>
                    {up ? <IconTrendUp size={13} /> : <IconTrendDown size={13} />}
                    {Math.abs(c.delta).toFixed(1)}%
                  </span>
                )}
              </div>
              <div className="st-label">{c.label}</div>
              <div className="st-value">{c.value}</div>
            </div>
          )
        })}
      </div>

      <div className="grid-2b" style={{ marginBottom: 20 }}>
        <div className="card">
          <div className="card-head"><div><h3>Orders per Month</h3><div className="hint">Order count across the last six months</div></div></div>
          <div className="card-pad"><BarChart data={s.monthly} /></div>
        </div>
        <div className="card">
          <div className="card-head"><div><h3>Daily Revenue &amp; Orders</h3><div className="hint">Last seven days</div></div></div>
          <div className="card-pad">
            <LineChart
              labels={s.weekly.map((w) => w.label)}
              series={[
                { label: 'Revenue (₹)', color: '#a21c45', values: s.weekly.map((w) => w.revenue) },
                { label: 'Orders', color: '#c79a2c', values: s.weekly.map((w) => w.orders) },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><div><h3>Top Revenue Generators</h3><div className="hint">Products ranked by revenue (price × units sold)</div></div></div>
        <div className="card-pad">
          {s.topRev.length === 0 ? (
            <div className="empty" style={{ padding: 24 }}>
              <p>No sold products yet — top-revenue chart will populate as orders land.</p>
            </div>
          ) : (
            s.topRev.map((t) => (
              <div className="rev-row" key={t.name}>
                <div className="rev-top">
                  <span className="rev-name">{t.name}</span>
                  <span className="rev-val">{inr(t.rev)}</span>
                </div>
                <div className="progress"><span style={{ width: `${(t.rev / s.maxRev) * 100}%`, background: 'linear-gradient(90deg,var(--maroon-500),var(--maroon-700))' }} /></div>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  )
}
