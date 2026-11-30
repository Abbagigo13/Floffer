import { useEffect, useRef, useState } from 'react'
import { LineChart } from 'lucide-react'
import { RANGES, buildSeries, loadHistory, valueAt, type RangeId } from '@/flop/history'
import { Card } from './ui'

const W = 600
const H = 190
const PAD = { l: 8, r: 8, t: 14, b: 22 }

const fmt = (v: number) => (v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(3) : v.toFixed(4)).replace(/\.?0+$/, '') || '0'

function timeLabel(t: number, spanMs: number) {
  const d = new Date(t)
  return spanMs > 36 * 3_600_000 ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

interface Props {
  address: string | null
  /** Changes whenever the live balance does, so the chart redraws with the new point. */
  balanceKey: string
}

export function BalanceHistoryCard({ address, balanceKey }: Props) {
  void balanceKey
  const [range, setRange] = useState<RangeId>('24h')
  const [now, setNow] = useState(() => Date.now())
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const rangeMs = RANGES.find((r) => r.id === range)?.ms ?? null
  // Re-read on every render: the parent re-renders when the balance changes (see balanceKey), and 400 points is cheap.
  const series = address ? buildSeries(loadHistory(address), now, rangeMs) : []

  if (!address) {
    return (
      <Card title="Balance history" aside={<LineChart size={18} style={{ color: 'var(--accent)' }} />}>
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>Create or watch a wallet to start recording its balance.</p>
      </Card>
    )
  }

  const t0 = series[0]?.t ?? now
  const t1 = series[series.length - 1]?.t ?? now
  const span = Math.max(t1 - t0, 1)
  const vals = series.map((p) => p.v)
  const maxV = Math.max(...vals, 0)
  const minV = Math.min(...vals, maxV)
  const lo = minV === maxV ? Math.max(0, minV - 1) : minV
  const hi = minV === maxV ? maxV + 1 : maxV
  const x = (t: number) => PAD.l + ((t - t0) / span) * (W - PAD.l - PAD.r)
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b)

  const line = series.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')
  const area = series.length ? `${line} L${x(t1).toFixed(1)},${H - PAD.b} L${x(t0).toFixed(1)},${H - PAD.b} Z` : ''
  const startV = series[0]?.v ?? 0
  const endV = series[series.length - 1]?.v ?? 0
  const diff = endV - startV
  const changes = Math.max(0, Math.floor((series.length - 2) / 2))

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    setHover(t0 + ratio * span)
  }
  const hoverV = hover === null ? null : valueAt(series, hover)

  return (
    <Card
      title="Balance history"
      aside={
        <div role="group" aria-label="Time range" className="flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r.id}
              aria-pressed={range === r.id}
              onClick={() => setRange(r.id)}
              className="min-h-[36px] min-w-[44px] rounded-lg px-2.5 text-xs font-semibold"
              style={{ background: range === r.id ? 'var(--accent)' : 'transparent', color: range === r.id ? '#0d1b2f' : 'var(--muted)', border: '1px solid var(--border)' }}
            >
              {r.label}
            </button>
          ))}
        </div>
      }
    >
      {series.length === 0 ? (
        <p className="text-sm text-pretty" style={{ color: 'var(--subtle)' }}>
          Nothing recorded yet. The chart starts as soon as this wallet's balance is read, then adds a point every time it changes.
        </p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <div className="display text-2xl font-semibold tabular-nums">{fmt(hoverV ?? endV)} <span className="text-sm font-medium" style={{ color: 'var(--subtle)' }}>FLOP</span></div>
            <div className="text-xs tabular-nums" style={{ color: diff === 0 ? 'var(--subtle)' : diff > 0 ? 'var(--success)' : 'var(--danger)' }}>
              {hover !== null ? new Date(hover).toLocaleString() : `${diff > 0 ? '+' : ''}${fmt(diff)} over this range, ${changes} change${changes === 1 ? '' : 's'}`}
            </div>
          </div>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Balance history. Now ${fmt(endV)} FLOP, ${diff >= 0 ? 'up' : 'down'} ${fmt(Math.abs(diff))} over the selected range.`}
            className="w-full touch-pan-y select-none"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <linearGradient id="bh-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#acc6e9" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#acc6e9" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + f * (H - PAD.t - PAD.b)} y2={PAD.t + f * (H - PAD.t - PAD.b)} stroke="rgba(255,255,255,0.08)" />
                <text x={W - PAD.r} y={PAD.t + f * (H - PAD.t - PAD.b) - 3} textAnchor="end" fontSize="10" fill="#94a3b8">
                  {fmt(hi - f * (hi - lo))}
                </text>
              </g>
            ))}
            <path d={area} fill="url(#bh-fill)" />
            <path d={line} fill="none" stroke="#acc6e9" strokeWidth="2" strokeLinejoin="round" />
            {hover !== null ? (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(255,255,255,0.35)" />
                <circle cx={x(hover)} cy={y(hoverV ?? 0)} r="4" fill="#acc6e9" />
              </g>
            ) : null}
            <text x={PAD.l} y={H - 6} fontSize="10" fill="#94a3b8">{timeLabel(t0, span)}</text>
            <text x={W - PAD.r} y={H - 6} textAnchor="end" fontSize="10" fill="#94a3b8">{timeLabel(t1, span)}</text>
          </svg>
          {series.length <= 2 ? (
            <p className="mt-1 text-xs" style={{ color: 'var(--subtle)' }}>Flat so far. New points appear when the balance changes.</p>
          ) : null}
        </>
      )}
    </Card>
  )
}
