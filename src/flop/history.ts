import { STORAGE_PREFIX, lsRead, lsWrite } from './storage'

/** One recorded balance. `free` is raw 18-decimal units as a string (bigint-safe for storage). */
export interface HistoryPoint {
  t: number
  free: string
}

export interface ChartPoint {
  t: number
  /** FLOP as a plain number. For drawing only, never for money maths. */
  v: number
}

export const MAX_POINTS = 400
const FLOP_UNIT = 1e18

export const historyKey = (address: string) => `${STORAGE_PREFIX}balhist-v1-${address}`

export function loadHistory(address: string): HistoryPoint[] {
  const raw = lsRead<unknown>(historyKey(address), [])
  if (!Array.isArray(raw)) return []
  return raw.filter((p): p is HistoryPoint => !!p && typeof (p as HistoryPoint).t === 'number' && typeof (p as HistoryPoint).free === 'string')
}

/** Records a balance only when it differs from the last one. Returns true if a point was added. */
export function appendPoint(address: string, free: bigint, now = Date.now()): boolean {
  const points = loadHistory(address)
  const last = points[points.length - 1]
  if (last && last.free === free.toString()) return false
  points.push({ t: now, free: free.toString() })
  lsWrite(historyKey(address), points.slice(-MAX_POINTS))
  return true
}

export const toFlop = (raw: string | bigint) => Number(typeof raw === 'bigint' ? raw : BigInt(raw)) / FLOP_UNIT

export const RANGES = [
  { id: '1h', label: '1h', ms: 3_600_000 },
  { id: '24h', label: '24h', ms: 86_400_000 },
  { id: '7d', label: '7d', ms: 7 * 86_400_000 },
  { id: 'all', label: 'All', ms: null },
] as const
export type RangeId = (typeof RANGES)[number]['id']

/**
 * Turns change events into a step series over a time window: a balance holds
 * its value until the next change. Pure, so it can be tested without a browser.
 */
export function buildSeries(points: HistoryPoint[], now: number, rangeMs: number | null): ChartPoint[] {
  if (points.length === 0) return []
  const sorted = [...points].sort((a, b) => a.t - b.t)
  const first = sorted[0]
  const from = rangeMs === null ? first.t : Math.max(now - rangeMs, first.t)

  let atStart = first
  for (const p of sorted) if (p.t <= from) atStart = p

  const series: ChartPoint[] = [{ t: from, v: toFlop(atStart.free) }]
  for (const p of sorted) {
    if (p.t > from && p.t <= now) {
      // draw the step: hold the previous value up to the change, then jump
      series.push({ t: p.t, v: series[series.length - 1].v })
      series.push({ t: p.t, v: toFlop(p.free) })
    }
  }
  const lastV = series[series.length - 1].v
  if (series[series.length - 1].t < now) series.push({ t: now, v: lastV })
  return series
}

/** Value the series holds at time t (step function). */
export function valueAt(series: ChartPoint[], t: number): number {
  let v = series[0]?.v ?? 0
  for (const p of series) {
    if (p.t <= t) v = p.v
    else break
  }
  return v
}
