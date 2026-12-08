import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** FLOP Chat's hosted relay to miners that are not publicly reachable. Used the same way the chat page's wallet-paid mode uses it. */
export const RELAY_ORIGIN = 'https://chat.flop.network'
export const MAILBOX_URL = 'https://mailbox.testnet.flop.network'

const SS58 = /^[1-9A-HJ-NP-Za-km-z]{46,50}$/
const SESSION_PATH = /^\/session\/[a-z-]+$/
const MAX_BODY = 1_000_000
const UPSTREAM_TIMEOUT_MS = 60_000

export interface RelayRoute {
  model: string
  miner: string
  expiresAt: number
  /** The miner's own minimum deposit, in raw units. 0 when the relay does not say. */
  minEscrow: bigint
}

/** Live miner routes the relay will carry. Anything malformed or expired is dropped. */
export async function listRoutes(fetchImpl: typeof fetch, now: number): Promise<RelayRoute[]> {
  const res = await fetchImpl(`${RELAY_ORIGIN}/api/miner-relay`, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error('The miner relay is unavailable')
  const body = (await res.json().catch(() => null)) as { data?: unknown } | null
  if (!Array.isArray(body?.data)) throw new Error('The miner relay returned unexpected data')
  return (body.data as Array<Record<string, unknown>>)
    .filter((r) => r && typeof r.model === 'string' && typeof r.miner === 'string' && SS58.test(r.miner) && Number.isSafeInteger(r.expiresAt) && (r.expiresAt as number) > now)
    .map((r) => ({
      model: r.model as string,
      miner: r.miner as string,
      expiresAt: r.expiresAt as number,
      minEscrow: typeof r.minEscrowRaw === 'string' && /^\d{1,40}$/.test(r.minEscrowRaw) ? BigInt(r.minEscrowRaw) : 0n,
    }))
}

/** Miners that failed recently (for example full of work). Skipped for a while so the runner does not keep paying fees to knock on them. */
export const MINER_COOLDOWN_MS = 30 * 60_000

/**
 * Relay miners worth trying for a payment, best first. Skips routes below the payment's size, miners cooling down after a
 * failure, and (when the task names one) every other miner. A named miner is tried first.
 */
export function orderCandidates(
  routes: RelayRoute[],
  opts: { model: string; maxFlopRaw: bigint; preferred?: string; cooldowns: Map<string, number>; now: number; shuffle?: <T>(items: T[]) => T[] },
): RelayRoute[] {
  const shuffle = opts.shuffle ?? (<T,>(items: T[]) => [...items].sort(() => Math.random() - 0.5))
  const usable = routes.filter((r) => r.model === opts.model && r.minEscrow <= opts.maxFlopRaw && (opts.cooldowns.get(r.miner) ?? 0) <= opts.now)
  if (opts.preferred) return usable.filter((r) => r.miner === opts.preferred)
  return shuffle(usable)
}

export function pickRoute(routes: RelayRoute[], model: string, miner: string): RelayRoute | null {
  return routes.find((r) => r.model === model && r.miner === miner) ?? null
}

const HOP_BY_HOP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade', 'accept-encoding', 'origin', 'referer', 'cookie'])

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export interface Forwarder {
  /** Loopback address to hand the SDK as the miner endpoint. */
  url: string
  close(): Promise<void>
}

/**
 * A loopback-only forwarder from `http://127.0.0.1:<port>/session/<name>` to the relay's
 * `/api/miner-session/<miner>/session/<name>`. The SDK signs the request path, so the endpoint
 * must look like the miner itself, which is why the path prefix cannot simply be put in the URL.
 * It forwards one miner, one path shape and nothing else.
 */
export async function startForwarder(miner: string, fetchImpl: typeof fetch): Promise<Forwarder> {
  if (!SS58.test(miner)) throw new Error('Not a miner address')
  const server: Server = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      if (!SESSION_PATH.test(path) || (req.method !== 'GET' && req.method !== 'POST')) {
        res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not found"}')
        return
      }
      try {
        const headers = new Headers()
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP_BY_HOP.has(k)) headers.set(k, v)
        const body = req.method === 'POST' ? await readBody(req) : undefined
        const upstream = await fetchImpl(`${RELAY_ORIGIN}/api/miner-session/${miner}${path}`, {
          method: req.method,
          headers,
          body: body ? new Uint8Array(body) : undefined,
          redirect: 'error',
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        })
        const out: Record<string, string> = {}
        upstream.headers.forEach((v, k) => {
          if (k === 'content-type' || k.startsWith('x-flop-')) out[k] = v
        })
        res.writeHead(upstream.status, out).end(Buffer.from(await upstream.arrayBuffer()))
      } catch {
        res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"error":"relay unavailable"}')
      }
    })()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
