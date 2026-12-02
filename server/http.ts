import { createHash, timingSafeEqual } from 'node:crypto'
import type { Runner } from './core.js'
import { fetchVouchers, isAddress, type VoucherSummary } from './vouchers.js'

const BASE_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...BASE_HEADERS, ...extra } })
}

/** Constant-time check of "Authorization: Bearer <secret>". Fails closed when no secret is set. */
export function isAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false
  const m = /^Bearer\s+(.+)$/i.exec(header.trim())
  if (!m) return false
  const a = createHash('sha256').update(m[1]).digest()
  const b = createHash('sha256').update(secret).digest()
  return timingSafeEqual(a, b)
}

export interface HandlerOptions {
  /** Close the RPC connection afterwards (serverless functions should not hold sockets open). */
  closeAfter?: boolean
}

const cache = new WeakMap<Runner, { at: number; body: unknown }>()
const STATUS_TTL_MS = 15_000

export async function handleStatus(runner: Runner, opts: HandlerOptions = {}): Promise<Response> {
  const hit = cache.get(runner)
  const cors = { 'Access-Control-Allow-Origin': '*' }
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return json(hit.body, 200, cors)
  try {
    const body = await runner.status()
    cache.set(runner, { at: Date.now(), body })
    return json(body, 200, cors)
  } finally {
    if (opts.closeAfter) await runner.close()
  }
}

export async function handleTick(req: Request, runner: Runner, opts: HandlerOptions = {}): Promise<Response> {
  if (!runner.config.secret) return json({ ok: false, error: 'Ticks are disabled. Set RUNNER_SECRET (or CRON_SECRET) to at least 16 characters.' }, 503)
  if (!isAuthorized(req.headers.get('authorization'), runner.config.secret)) return json({ ok: false, error: 'Unauthorized' }, 401)
  if (!runner.configured) return json({ ok: false, error: 'No wallet configured. Set RUNNER_MNEMONIC.' }, 409)
  try {
    const force = new URL(req.url, 'http://localhost').searchParams.get('force') === '1'
    const results = await runner.tick(force)
    cache.delete(runner)
    return json({ ok: true, at: Date.now(), ran: results })
  } finally {
    if (opts.closeAfter) await runner.close()
  }
}

const voucherCache = new Map<string, { at: number; value: VoucherSummary }>()
const VOUCHER_TTL_MS = 30_000
const VOUCHER_CACHE_MAX = 200

/** Public, read-only relay of an address's finalized voucher totals. Fixed upstream, strict address check. */
export async function handleVouchers(req: Request, fetchImpl: typeof fetch = fetch, now: () => number = Date.now): Promise<Response> {
  const cors = { 'Access-Control-Allow-Origin': '*' }
  const address = new URL(req.url, 'http://localhost').searchParams.get('address') ?? ''
  if (!isAddress(address)) return json({ ok: false, error: 'Pass a FLOP address as ?address=' }, 400, cors)
  const hit = voucherCache.get(address)
  if (hit && now() - hit.at < VOUCHER_TTL_MS) return json({ ok: true, ...hit.value }, 200, cors)
  try {
    const value = await fetchVouchers(address, fetchImpl, now())
    if (voucherCache.size >= VOUCHER_CACHE_MAX) voucherCache.delete(voucherCache.keys().next().value as string)
    voucherCache.set(address, { at: now(), value })
    return json({ ok: true, ...value }, 200, cors)
  } catch {
    return json({ ok: false, error: 'Voucher history is unavailable right now' }, 502, cors)
  }
}

export function handleHealth(): Response {
  return json({ ok: true })
}
