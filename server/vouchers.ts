import { NETWORK } from './flop.js'

/** Where FLOPScan serves finalized voucher totals per address. Browsers cannot call it directly (no CORS), so the backend relays it. */
export const EXPLORER_API = 'https://testnet.flopscan.io'

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{46,50}$/
const SOURCES = ['Agent', 'MinerBlockReward', 'MinerInferenceFee'] as const

export interface VoucherSummary {
  address: string
  finalizedBlock: number
  /** Whole-unit totals as decimal strings (they can exceed 2^53). */
  agent: string
  minerBlockReward: string
  minerInferenceFee: string
  asOf: number
  network: string
}

export const isAddress = (v: string) => ADDRESS.test(v)

/** Validates the explorer's answer strictly and sums it by source. Throws on anything unexpected. */
export function parseVouchers(address: string, body: unknown, now: number): VoucherSummary {
  const b = body as { address?: unknown; head?: unknown; finalizedBlock?: unknown; streams?: unknown } | null
  if (!b || b.address !== address || b.head !== 'finalized' || !Number.isSafeInteger(b.finalizedBlock) || (b.finalizedBlock as number) < 0 || !Array.isArray(b.streams)) {
    throw new Error('Voucher history unavailable')
  }
  const totals: Record<(typeof SOURCES)[number], bigint> = { Agent: 0n, MinerBlockReward: 0n, MinerInferenceFee: 0n }
  for (const s of b.streams as Array<Record<string, unknown>>) {
    if (!s || typeof s.source !== 'string' || !(SOURCES as readonly string[]).includes(s.source) || typeof s.totalUnits !== 'string' || !/^\d+$/.test(s.totalUnits)) {
      throw new Error('Invalid voucher history')
    }
    totals[s.source as (typeof SOURCES)[number]] += BigInt(s.totalUnits)
  }
  return {
    address,
    finalizedBlock: b.finalizedBlock as number,
    agent: totals.Agent.toString(),
    minerBlockReward: totals.MinerBlockReward.toString(),
    minerInferenceFee: totals.MinerInferenceFee.toString(),
    asOf: now,
    network: NETWORK.name,
  }
}

export async function fetchVouchers(address: string, fetchImpl: typeof fetch, now: number): Promise<VoucherSummary> {
  if (!isAddress(address)) throw new Error('Not a FLOP address')
  const res = await fetchImpl(`${EXPLORER_API}/api/accounts/${encodeURIComponent(address)}/vouchers?limit=1`, {
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error('Voucher history unavailable')
  return parseVouchers(address, await res.json().catch(() => null), now)
}
