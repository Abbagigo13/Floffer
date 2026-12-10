/**
 * The community miner catalog (https://flop-catalog.firstset.xyz) lists ready miners with their public endpoints, so a
 * payment can go to any of hundreds of miners instead of the few that everyone knows about. It is a third-party hint, not
 * a source of truth: the chain still decides who is paid, the SDK still checks the miner's identity, and the runner still
 * takes a live signed offer from the FLOP mailbox. All the catalog can do is point at an address, so every origin is checked.
 */
export const CATALOG_URL = 'https://flop-catalog.firstset.xyz'

const SS58 = /^[1-9A-HJ-NP-Za-km-z]{46,50}$/

export interface CatalogMiner {
  account: string
  origin: string
}

/** https only, a real DNS name, no credentials or path, and nothing that points back into a private network. */
export function isSafeOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 256) return false
  let u: URL
  try {
    u = new URL(value)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return false
  const host = u.hostname.toLowerCase()
  if (!host.includes('.') || host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^[\d.]+$/.test(host)) return false
  if (/(^|\.)(localhost|local|internal|lan|home|corp|localdomain|test|invalid|example)$/.test(host)) return false
  if (u.port && !/^(443|[1-9]\d{3,4})$/.test(u.port)) return false
  return true
}

/** Ready miners for a model whose last-seen minimum deposit fits the payment, best guess first. Throws when the catalog is unreachable. */
export async function pickFromCatalog(fetchImpl: typeof fetch, model: string, maxEscrowRaw: bigint, count = 8): Promise<CatalogMiner[]> {
  const params = new URLSearchParams({ model, max_escrow: maxEscrowRaw.toString(), n: String(Math.min(Math.max(1, count), 10)) })
  const res = await fetchImpl(`${CATALOG_URL}/v1/pick?${params}`, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error('The miner catalog is unavailable')
  const body = (await res.json().catch(() => null)) as { pick?: unknown; fallbacks?: unknown } | null
  const rows = [body?.pick, ...(Array.isArray(body?.fallbacks) ? (body?.fallbacks as unknown[]) : [])]
  const seen = new Set<string>()
  const out: CatalogMiner[] = []
  for (const r of rows) {
    const row = r as { account?: unknown; origin?: unknown } | null
    if (!row || typeof row.account !== 'string' || !SS58.test(row.account) || !isSafeOrigin(row.origin) || seen.has(row.account)) continue
    seen.add(row.account)
    out.push({ account: row.account, origin: row.origin.replace(/\/$/, '') })
  }
  return out
}
