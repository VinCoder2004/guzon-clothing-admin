import React, { useEffect, useId, useRef, useState } from 'react'

export const PALETTE = ['#4f7cff', '#14b8a6', '#8b5cf6', '#f59e0b', '#ec4899', '#22c55e', '#94a3b8']
export const compact = v => Intl.NumberFormat('en-PH', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(v) || 0)
export const pesoCompact = v => `₱${compact(v)}`

function useWidth() {
  const ref = useRef(null)
  const [w, setW] = useState(640)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}
const niceMax = max => {
  if (max <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(max)), f = max / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
}

/* Bucket paid transactions into a trend (daily / weekly / monthly) with an aligned previous period. */
export function buildTrend(txs, { days = null, from = '', to = '' } = {}) {
  const DAY = 864e5
  const sod = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
  const end = to ? new Date(`${to}T23:59:59.999`) : new Date()
  let start
  if (from) start = sod(`${from}T00:00:00`)
  else if (days) start = sod(new Date(end.getTime() - (days - 1) * DAY))
  else {
    const ts = txs.map(t => +new Date(t.txn_datetime)).filter(Boolean)
    start = sod(ts.length ? Math.min(...ts) : end)
  }
  const span = Math.max(1, Math.round((sod(end) - start) / DAY) + 1)
  const step = span <= 45 ? 1 : span <= 180 ? 7 : 30
  const nb = Math.ceil(span / step)
  const fmt = d => d.toLocaleDateString('en-PH', { day: '2-digit', month: 'short' })
  const cur = Array.from({ length: nb }, (_, i) => {
    const a = new Date(start.getTime() + i * step * DAY), b = new Date(a.getTime() + (step - 1) * DAY)
    return { label: fmt(a), title: step === 1 ? a.toLocaleDateString('en-PH', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : `${fmt(a)} – ${fmt(b)}`, value: 0, orders: 0 }
  })
  const prev = days || from ? cur.map(() => ({ value: 0, orders: 0 })) : null
  const pStart = start.getTime() - span * DAY
  txs.forEach(t => {
    const ms = +new Date(t.txn_datetime), amt = Number(t.total_amount || 0)
    if (!ms) return
    const i = Math.floor((ms - start.getTime()) / (step * DAY))
    if (i >= 0 && i < nb && ms <= end.getTime()) { cur[i].value += amt; cur[i].orders += 1 }
    else if (prev && ms < start.getTime()) {
      const j = Math.floor((ms - pStart) / (step * DAY))
      if (j >= 0 && j < nb) { prev[j].value += amt; prev[j].orders += 1 }
    }
  })
  const sum = (arr, k) => arr.reduce((s, b) => s + b[k], 0)
  return { cur, prev, step, curTotal: sum(cur, 'value'), curOrders: sum(cur, 'orders'), prevTotal: prev ? sum(prev, 'value') : null, prevOrders: prev ? sum(prev, 'orders') : null }
}

/* Group rows into {label,value} sorted desc; keeps top N and folds the rest into "Other". */
export function groupSum(rows, keyFn, valFn, top = 6) {
  const map = {}
  rows.forEach(r => { const k = keyFn(r) || 'Unknown'; map[k] = (map[k] || 0) + Number(valFn(r) || 0) })
  const list = Object.entries(map).map(([label, value]) => ({ label, value })).filter(d => d.value > 0).sort((a, b) => b.value - a.value)
  if (list.length <= top) return list
  return [...list.slice(0, top - 1), { label: 'Other', value: list.slice(top - 1).reduce((s, d) => s + d.value, 0) }]
}

export function Delta({ cur, prev }) {
  if (prev == null) return null
  if (!prev) return cur > 0 ? <span className="delta up">New</span> : <span className="delta flat">—</span>
  const pct = (cur - prev) / prev * 100
  const cls = Math.abs(pct) < 0.05 ? 'flat' : pct > 0 ? 'up' : 'down'
  return <span className={`delta ${cls}`}>{cls === 'up' ? '▲' : cls === 'down' ? '▼' : '•'} {Math.abs(pct).toFixed(1)}%</span>
}

export function Sparkline({ values, height = 36 }) {
  const id = useId().replace(/:/g, '')
  const w = 120, max = Math.max(...values, 1), n = values.length
  if (n < 2) return null
  const pts = values.map((v, i) => [i * w / (n - 1), height - 3 - v / max * (height - 8)])
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')
  return <svg className="spark" viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity=".28" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
    <path d={`${d}L${w},${height}L0,${height}Z`} fill={`url(#${id})`} /><path d={d} fill="none" stroke="var(--accent)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
  </svg>
}

export function Kpi({ label, value, sub, cur, prev, spark }) {
  return <div className="metric kpi"><div className="metric-top">{label}</div><strong>{value}</strong>
    <div className="kpi-row"><Delta cur={cur} prev={prev} /><small>{sub}</small></div>{spark && <Sparkline values={spark} />}</div>
}

export function Seg({ options, value, onChange }) {
  return <div className="seg">{options.map(([v, l]) => <button key={v} type="button" className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}</div>
}

export function AreaChart({ data, prev, fmt = compact, axisFmt = compact, height = 270, name = 'Current', prevName = 'Previous period' }) {
  const [ref, w] = useWidth()
  const [hi, setHi] = useState(null)
  const id = useId().replace(/:/g, '')
  const pad = { l: 46, r: 14, t: 14, b: 28 }
  const iw = w - pad.l - pad.r, ih = height - pad.t - pad.b, n = data.length
  const max = niceMax(Math.max(...data.map(d => d.value), ...(prev || []).map(d => d.value), 0))
  const x = i => pad.l + (n < 2 ? iw / 2 : i * iw / (n - 1))
  const y = v => pad.t + ih - v / max * ih
  const path = arr => arr.map((d, i) => {
    if (!i) return `M${x(0)},${y(d.value)}`
    const cx = (x(i - 1) + x(i)) / 2
    return `C${cx},${y(arr[i - 1].value)} ${cx},${y(d.value)} ${x(i)},${y(d.value)}`
  }).join('')
  const line = path(data), area = `${line}L${x(n - 1)},${pad.t + ih}L${x(0)},${pad.t + ih}Z`
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 64))))
  const sig = `${n}-${data.reduce((s, d) => s + d.value, 0)}`
  const move = e => {
    const r = e.currentTarget.getBoundingClientRect()
    setHi(Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left - pad.l) / (n < 2 ? 1 : iw / (n - 1))))))
  }
  const tip = hi != null ? data[hi] : null
  const best = data.reduce((b, d, i) => d.value > data[b].value ? i : b, 0)
  return <div className="chart-wrap" ref={ref} style={{ height }}>
    <svg width={w} height={height} role="img" aria-label="Trend chart" onPointerMove={move} onPointerLeave={() => setHi(null)} onPointerDown={move}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity=".28" /><stop offset="1" stopColor="var(--accent)" stopOpacity=".02" /></linearGradient></defs>
      {[0, 1, 2, 3, 4].map(t => <g key={t}><line x1={pad.l} x2={w - pad.r} y1={y(max * t / 4)} y2={y(max * t / 4)} className={t ? 'grid-line' : 'axis-line'} />
        <text x={pad.l - 8} y={y(max * t / 4) + 4} textAnchor="end" className="axis-text">{axisFmt(max * t / 4)}</text></g>)}
      {data.map((d, i) => i % every === 0 && <text key={i} x={x(i)} y={height - 8} textAnchor="middle" className="axis-text">{d.label}</text>)}
      <path key={`a${sig}`} d={area} fill={`url(#${id})`} className="area-in" />
      {prev && <path key={`p${sig}`} d={path(prev)} fill="none" className="prev-line" />}
      <path key={`l${sig}`} d={line} fill="none" pathLength="1" className="main-line" />
      {n <= 45 && data.map((d, i) => d.value > 0 && <circle key={i} cx={x(i)} cy={y(d.value)} r={i === hi ? 5.5 : i === best ? 4 : 0} className="dot" />)}
      {hi != null && <line x1={x(hi)} x2={x(hi)} y1={pad.t} y2={pad.t + ih} className="cross" />}
    </svg>
    {tip && <div className="chart-tip" style={{ left: Math.min(Math.max(x(hi), 90), w - 90), top: Math.max(y(tip.value) - 12, 6) }}>
      <small>{tip.title || tip.label}</small><b>{fmt(tip.value)}</b>
      {prev && <span><i /> {prevName}: {fmt(prev[hi]?.value || 0)}</span>}
    </div>}
    {!data.some(d => d.value > 0) && <div className="chart-empty over">No completed sales in this period.</div>}
  </div>
}

export function Donut({ data, fmt = pesoCompact, label = 'Total', size = 176 }) {
  const [a, setA] = useState(null)
  const tot = data.reduce((s, d) => s + d.value, 0)
  if (!tot) return <div className="chart-empty">No data for this period.</div>
  const r = size / 2 - 14, C = 2 * Math.PI * r
  let off = 0
  const segs = data.map((d, i) => { const len = d.value / tot * C, s = { ...d, color: d.color || PALETTE[i % PALETTE.length], len, off, i }; off += len; return s })
  const act = a != null ? segs[a] : null
  return <div className="donut-wrap">
    <div className="donut" style={{ width: size, height: size }}>
      <svg width={size} height={size} role="img" aria-label={`${label} breakdown`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border-soft)" strokeWidth="18" />
        {segs.map(s => <circle key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={a === s.i ? 23 : 18}
          strokeDasharray={`${Math.max(s.len - 2, 0.5)} ${C}`} strokeDashoffset={-s.off} transform={`rotate(-90 ${size / 2} ${size / 2})`}
          className="donut-seg" style={{ opacity: a == null || a === s.i ? 1 : .28 }} onMouseEnter={() => setA(s.i)} onMouseLeave={() => setA(null)} />)}
      </svg>
      <div className="donut-center"><b>{fmt(act ? act.value : tot)}</b><span>{act ? act.label : label}</span></div>
    </div>
    <ul className="legend">{segs.map(s => <li key={s.label} className={a === s.i ? 'on' : ''} onMouseEnter={() => setA(s.i)} onMouseLeave={() => setA(null)}>
      <i style={{ background: s.color }} /><span title={s.label}>{s.label}</span><b>{fmt(s.value)}</b><em>{Math.round(s.value / tot * 100)}%</em></li>)}</ul>
  </div>
}

export function HBars({ data, fmt = compact, color }) {
  const [on, setOn] = useState(false)
  useEffect(() => { const t = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(t) }, [])
  const max = Math.max(...data.map(d => d.value), 0)
  if (!data.length || !max) return <div className="chart-empty">No data for this period.</div>
  return <div className="hb">{data.map((d, i) => <div className="hb-row" key={d.label}>
    <span className="hb-label" title={d.label}>{d.label}</span>
    <div className="hb-track"><div className="hb-fill" style={{ width: on ? `${Math.max(d.value / max * 100, 2)}%` : 0, background: color || PALETTE[i % PALETTE.length], transitionDelay: `${i * 45}ms` }} /></div>
    <b>{fmt(d.value)}</b>{d.sub && <small>{d.sub}</small>}</div>)}</div>
}
