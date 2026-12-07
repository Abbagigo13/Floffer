import type { ApiPromise } from '@polkadot/api'
import type { KeyringPair } from '@polkadot/keyring/types'
import { EXPLORER_API } from './vouchers.js'

/** What the runner needs to know about one payment channel to decide how to get its escrow back. */
export interface ChannelView {
  state: string
  ackDeadline?: number
  openedAt?: number
  maxDuration?: number
}

export type RecoveryAction = 'expireForceOpen' | 'timeout' | 'wait' | 'none'

const num = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string') {
    const n = Number(v.replace(/,/g, ''))
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

/** Reads the chain's channel record (toJSON or toHuman shaped) into the few fields recovery needs. */
export function parseChannel(raw: unknown): ChannelView | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  const state = c.state
  let name = ''
  let ackDeadline: number | undefined
  if (typeof state === 'string') name = state
  else if (state && typeof state === 'object') {
    const [k, v] = Object.entries(state as Record<string, unknown>)[0] ?? []
    name = k ?? ''
    if (v && typeof v === 'object') ackDeadline = num((v as Record<string, unknown>).ackDeadline)
  }
  if (!name) return null
  const sla = (c.sla ?? {}) as Record<string, unknown>
  return {
    state: name.toLowerCase(),
    ackDeadline,
    openedAt: num(c.openedAt),
    maxDuration: num(sla.maxDuration),
  }
}

/**
 * A force-open nobody acknowledged is refunded in full once its ack window passes. An open channel that never settled
 * is refunded once its maximum duration passes. Anything else is left alone.
 */
export function decideRecovery(c: ChannelView | null, head: number): RecoveryAction {
  if (!c) return 'none'
  if (c.state === 'pendingack') {
    if (c.ackDeadline === undefined) return 'wait'
    return head > c.ackDeadline ? 'expireForceOpen' : 'wait'
  }
  if (c.state === 'open') {
    if (c.openedAt === undefined || c.maxDuration === undefined) return 'wait'
    return head > c.openedAt + c.maxDuration ? 'timeout' : 'wait'
  }
  return 'none'
}

export interface RecoveryReport {
  found: number
  refunded: number
  waiting: number
  failed: number
  notes: string[]
}

interface ExplorerTx {
  section?: string
  method?: string
  blockHash?: string
  success?: boolean
}

type Hex32 = `0x${string}`
const isHex32 = (v: unknown): v is Hex32 => typeof v === 'string' && /^0x[0-9a-f]{64}$/i.test(v)

/** Channel ids the wallet has opened recently, read from the force-open events of its own transactions. */
export async function findChannelIds(api: ApiPromise, address: string, fetchImpl: typeof fetch, limit = 12): Promise<Hex32[]> {
  const res = await fetchImpl(`${EXPLORER_API}/api/accounts/${address}/transactions?limit=${limit}`, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`explorer ${res.status}`)
  const txs = (await res.json()) as ExplorerTx[]
  const ids: Hex32[] = []
  for (const tx of Array.isArray(txs) ? txs : []) {
    if (tx.section !== 'computeChannel' || !/^(forceOpen|openChannel\w*)$/.test(tx.method ?? '') || !tx.success || !isHex32(tx.blockHash)) continue
    const at = await api.at(tx.blockHash)
    const events = (await at.query.system.events()) as unknown as { event: { section: string; method: string; data: { toJSON(): unknown } } }[]
    for (const e of events) {
      if (e.event.section !== 'computeChannel' || (e.event.method !== 'ForceOpenRequested' && e.event.method !== 'ChannelOpened')) continue
      const data = e.event.data.toJSON()
      const d = (Array.isArray(data) ? data : Object.values((data ?? {}) as Record<string, unknown>)) as unknown[]
      const asObj = (data && !Array.isArray(data) ? data : {}) as Record<string, unknown>
      const agent = asObj.agent ?? d[1]
      const channelId = asObj.channelId ?? d[0]
      if (agent === address && isHex32(channelId) && !ids.includes(channelId)) ids.push(channelId)
    }
  }
  return ids
}

type Call = (id: Hex32) => { signAndSend(pair: KeyringPair, cb: (r: { status: { isInBlock: boolean; isFinalized: boolean }; dispatchError?: { isModule: boolean; asModule: unknown; toString(): string } }) => void): Promise<() => void> }

async function submit(api: ApiPromise, pair: KeyringPair, method: 'expireForceOpen' | 'timeout', id: Hex32): Promise<void> {
  const call = (api.tx.computeChannel as unknown as Record<string, Call>)[method]
  if (!call) throw new Error(`${method} is not available on this runtime`)
  await new Promise<void>((resolve, reject) => {
    const stop = setTimeout(() => reject(new Error('timed out waiting for inclusion')), 90_000)
    call(id)
      .signAndSend(pair, (r) => {
        if (r.dispatchError) {
          clearTimeout(stop)
          let text = r.dispatchError.toString()
          if (r.dispatchError.isModule) {
            try {
              const m = api.registry.findMetaError(r.dispatchError.asModule as never)
              text = `${m.section}.${m.name}`
            } catch {
              /* keep the generic text */
            }
          }
          reject(new Error(text))
        } else if (r.status.isInBlock || r.status.isFinalized) {
          clearTimeout(stop)
          resolve()
        }
      })
      .catch((e: unknown) => {
        clearTimeout(stop)
        reject(e instanceof Error ? e : new Error(String(e)))
      })
  })
}

/** How many payment channels this wallet still has reserved. */
export async function openChannelCount(api: ApiPromise, address: string): Promise<number> {
  const q = api.query.computeChannel as unknown as Record<string, (a: string) => Promise<{ toString(): string }>>
  const raw = await q.activeReservationCount?.(address)
  const n = Number(raw?.toString() ?? '0')
  return Number.isFinite(n) ? n : 0
}

/**
 * Gets escrow back from this wallet's own stuck channels. Only fee-priced refund calls are made, and only when the
 * chain's own deadlines have passed. With `dryRun` it reports what it would do and sends nothing.
 */
export async function recoverStuckChannels(opts: { api: ApiPromise; pair: KeyringPair; fetchImpl: typeof fetch; dryRun?: boolean }): Promise<RecoveryReport> {
  const { api, pair, fetchImpl } = opts
  const report: RecoveryReport = { found: 0, refunded: 0, waiting: 0, failed: 0, notes: [] }
  const ids = await findChannelIds(api, pair.address, fetchImpl)
  report.found = ids.length
  const head = (await api.rpc.chain.getHeader()).number.toNumber()
  const q = api.query.computeChannel as unknown as Record<string, (id: string) => Promise<{ isSome: boolean; unwrap(): { toJSON(): unknown } }>>
  for (const id of ids) {
    const opt = await q.channels(id)
    const view = opt.isSome ? parseChannel(opt.unwrap().toJSON()) : null
    const action = decideRecovery(view, head)
    if (action === 'none') continue
    if (action === 'wait') {
      report.waiting++
      continue
    }
    if (opts.dryRun) {
      report.notes.push(`${id.slice(0, 10)}… would ${action}`)
      continue
    }
    try {
      await submit(api, pair, action, id)
      report.refunded++
    } catch (e) {
      report.failed++
      report.notes.push(`${id.slice(0, 10)}… ${action} failed: ${e instanceof Error ? e.message.slice(0, 120) : 'unknown error'}`)
    }
  }
  return report
}
