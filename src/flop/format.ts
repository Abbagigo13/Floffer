import { FLOP } from './config'

/** Format a raw 18-decimal FLOP amount. Never uses floating point. */
export function formatFlop(raw: bigint, maxFraction = 4): string {
  const base = 10n ** BigInt(FLOP.decimals)
  const whole = raw / base
  const frac = raw % base
  const wholeStr = whole.toLocaleString('en-US')
  if (maxFraction === 0 || frac === 0n) return wholeStr
  const fracStr = frac.toString().padStart(FLOP.decimals, '0').slice(0, maxFraction).replace(/0+$/, '')
  return fracStr ? `${wholeStr}.${fracStr}` : wholeStr
}

export function shortHash(hash: string, head = 6, tail = 4): string {
  return hash.length <= head + tail + 2 ? hash : `${hash.slice(0, head + 2)}…${hash.slice(-tail)}`
}

export function shortAddress(addr: string): string {
  return addr.length <= 14 ? addr : `${addr.slice(0, 6)}…${addr.slice(-6)}`
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return 'now'
  const s = Math.ceil(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${sec}s`
  return `${sec}s`
}

export function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

/** Parse a decimal FLOP string (up to 18 places) into raw units. Returns null when invalid. */
export function parseFlop(input: string): bigint | null {
  const t = input.trim()
  if (!/^\d+(\.\d{1,18})?$/.test(t)) return null
  const [w, f = ''] = t.split('.')
  return BigInt(w) * 10n ** BigInt(FLOP.decimals) + BigInt(f.padEnd(FLOP.decimals, '0'))
}
