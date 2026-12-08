import type { ApiPromise } from '@polkadot/api'

/**
 * A miner can only take a new channel while its live capacity reservations plus the rate one more channel reserves stay
 * within its calibrated cap. The chain refuses the open otherwise (`MinerCapacityFullyReserved`), and a refused open still
 * costs a fee. This mirrors the chain's own rule so the runner can look first and skip a full miner for free.
 */
export interface CapacityState {
  block: bigint
  /** Calibrated capacity in Gn/s while the calibration lease is live, 0 when it has lapsed. */
  cap: bigint
  /** What one new channel reserves. The whole cap when the miner has not set a rate. */
  rate: bigint
  reservations: Array<{ rateGnPerSec: bigint; lapsesAt: bigint }>
  maxReservations?: number
}

export interface CapacityVerdict {
  fits: boolean
  reason?: 'no_cap' | 'fully_reserved' | 'too_many_reservations'
  reserved: bigint
  cap: bigint
  /** Blocks until enough reservations lapse for one more channel. 0 when it already fits. */
  blocksUntilFree: bigint | null
}

const INCLUSION_MARGIN = 30n

export function evaluateCapacity(state: CapacityState, margin = INCLUSION_MARGIN): CapacityVerdict {
  const live = state.reservations.filter((r) => r.lapsesAt > state.block + margin)
  const reserved = live.reduce((sum, r) => sum + r.rateGnPerSec, 0n)
  const { cap } = state
  const rate = state.rate > 0n ? state.rate : cap
  if (cap === 0n || rate === 0n) return { fits: false, reason: 'no_cap', reserved, cap, blocksUntilFree: null }
  const fitsWith = (list: typeof live) => list.reduce((s, r) => s + r.rateGnPerSec, 0n) + rate <= cap && (state.maxReservations === undefined || list.length < state.maxReservations)
  if (fitsWith(live)) return { fits: true, reserved, cap, blocksUntilFree: 0n }
  // Reservations lapse one by one. Find the first lapse after which a new channel fits.
  const byLapse = [...live].sort((a, b) => (a.lapsesAt < b.lapsesAt ? -1 : a.lapsesAt > b.lapsesAt ? 1 : 0))
  let remaining = byLapse
  for (const r of byLapse) {
    remaining = remaining.filter((x) => x.lapsesAt > r.lapsesAt)
    if (fitsWith(remaining)) return { fits: false, reason: reserved + rate > cap ? 'fully_reserved' : 'too_many_reservations', reserved, cap, blocksUntilFree: r.lapsesAt - state.block }
  }
  return { fits: false, reason: 'fully_reserved', reserved, cap, blocksUntilFree: null }
}

const big = (v: { toString(): string } | undefined | null): bigint => BigInt((v ?? 0).toString())

type Pick = Record<string, unknown>
const field = (o: Pick | undefined, camel: string, snake: string) => (o ? (o[camel] ?? o[snake]) : undefined) as { toString(): string } | undefined

/** Reads the same storage the chain checks, at the finalized head. Throws when the runtime has no such storage. */
export async function readCapacityState(api: ApiPromise, miner: string): Promise<CapacityState> {
  const hash = await api.rpc.chain.getFinalizedHead()
  const at = await api.at(hash)
  const q = at.query as unknown as {
    hwCalibration?: { benchmarkBurstCaps?: (m: string) => Promise<{ isSome: boolean; unwrap(): Pick }> }
    computeChannel?: {
      minerCapacityReservationRate?: (m: string) => Promise<{ isSome: boolean; unwrap(): { toString(): string } }>
      minerCapacityReservations?: (m: string) => Promise<Iterable<Pick>>
    }
  }
  const consts = at.consts as unknown as { hwCalibration?: { calibrationLeaseBlocks?: { toString(): string } }; computeChannel?: { maxCapacityReservationsPerMiner?: { toString(): string } } }
  if (!q.hwCalibration?.benchmarkBurstCaps || !q.computeChannel?.minerCapacityReservationRate || !q.computeChannel.minerCapacityReservations || !consts.hwCalibration?.calibrationLeaseBlocks) {
    throw new Error('capacity storage is not available on this runtime')
  }
  const [header, capRaw, rateRaw, list] = await Promise.all([
    api.rpc.chain.getHeader(hash),
    q.hwCalibration.benchmarkBurstCaps(miner),
    q.computeChannel.minerCapacityReservationRate(miner),
    q.computeChannel.minerCapacityReservations(miner),
  ])
  const block = big(header.number)
  const stored = capRaw.isSome ? capRaw.unwrap() : undefined
  const lease = big(consts.hwCalibration.calibrationLeaseBlocks)
  const acceptedAt = stored ? big(field(stored, 'acceptedAt', 'accepted_at')) : 0n
  const capLive = stored !== undefined && (block + INCLUSION_MARGIN > acceptedAt ? block + INCLUSION_MARGIN - acceptedAt : 0n) < lease
  const max = consts.computeChannel?.maxCapacityReservationsPerMiner
  return {
    block,
    cap: capLive && stored ? big(field(stored, 'capGflopsPerSec', 'cap_gflops_per_sec')) : 0n,
    rate: rateRaw.isSome ? big(rateRaw.unwrap()) : 0n,
    reservations: [...list].map((e) => ({ rateGnPerSec: big(field(e, 'rateGnPerSec', 'rate_gn_per_sec')), lapsesAt: big(field(e, 'lapsesAt', 'lapses_at')) })),
    ...(max ? { maxReservations: Number(max.toString()) } : {}),
  }
}

/** A plain-words reason, with a wait estimate (blocks are roughly a second apart). */
export function describeFull(v: CapacityVerdict): string {
  if (v.reason === 'no_cap') return 'has no live capacity calibration'
  const wait = v.blocksUntilFree === null ? 'at an unknown time' : `in about ${Math.max(1, Math.ceil(Number(v.blocksUntilFree) / 60))} min`
  return `is at full capacity (${v.reserved} of ${v.cap} reserved); room opens ${wait}`
}
