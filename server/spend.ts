import type { ChainClient, Signer } from './chain.js'
import { formatFlop } from './flop.js'
import { pickFromCatalog } from './catalog.js'
import { describeFull, evaluateCapacity, readCapacityState, type CapacityVerdict } from './capacity.js'
import { MAILBOX_URL, MINER_COOLDOWN_MS, listRoutes, orderCandidates, startForwarder } from './relay.js'

export interface SpendArgs {
  signer: Signer
  miner: string
  /** The miner's own https address. When empty, FLOP Chat's relay carries the session instead. */
  endpoint: string
  model: string
  prompt: string
  /** Escrow in raw 18-decimal units. The miner is paid all of it on cooperative settlement. */
  maxFlopRaw: bigint
  /** How to open the channel. `offer` (default) needs a live signed offer from the miner: instant, nothing to wait for. `force` asks the miner to acknowledge, which many do not. */
  via?: 'auto' | 'offer' | 'force'
  /** Take miners and their endpoints from the community catalog instead of a named miner. */
  catalog?: boolean
}

export interface SpendOutcome {
  channelId: string
  turns: number
}

/** A failed payment. `channelId` is set once a channel was opened, so the escrow may be locked until recovery or expiry. */
export class SpendError extends Error {
  constructor(
    message: string,
    readonly channelId?: string,
    /** True when the payment may have happened (for example a timeout). Treated as spent. */
    readonly uncertain = false,
  ) {
    super(message)
  }
}

/**
 * The SDK reports a half-finished payment in different ways: an error object with `channelId`, or only a message such as
 * "offer open outcome unknown ... (channel 0x...)". Any sign that a channel was involved, or that the outcome is unknown,
 * must keep the amount counted as spent. Only an error with neither is treated as "nothing happened".
 */
/** The SDK hands back channel ids as bytes. Show them the way the explorer does. */
export function idToHex(id: unknown): string {
  if (typeof id === 'string') return id
  if (id instanceof Uint8Array) return `0x${Array.from(id, (b) => b.toString(16).padStart(2, '0')).join('')}`
  return String(id)
}

export function classifySdkError(e: unknown): { message: string; channelId?: string; uncertain: boolean } {
  const message = e instanceof Error ? e.message : 'Payment failed'
  // The node refused the transaction before it entered the pool (cannot pay fees, bad signature, ...). Nothing was submitted.
  const cause = (e as { cause?: unknown } | null)?.cause
  const causeText = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
  if (/\b10\d\d\b.*(Invalid Transaction|Inability to pay|balance too low)|Inability to pay some fees/i.test(causeText)) {
    return { message: /Inability to pay|balance too low/i.test(causeText) ? 'The wallet cannot cover the network fee for opening a payment channel. Nothing was submitted.' : 'The node refused the payment transaction. Nothing was submitted.', uncertain: false }
  }
  const prop = (e as { channelId?: unknown } | null)?.channelId
  const channelId = typeof prop === 'string' ? prop : /channel (0x[0-9a-fA-F]{16,64})/.exec(message)?.[1]
  return { message, channelId, uncertain: !!channelId || /outcome unknown|reconcile|in flight|may have/i.test(message) }
}

/**
 * Network fees move with load (a congestion multiplier), and opening a channel costs several times a transfer.
 * Returns a plain message when the wallet cannot cover escrow plus fee, or null when it can.
 */
export function affordabilityProblem(free: bigint, escrow: bigint, fee: bigint): string | null {
  const need = escrow + fee + fee / 5n
  if (free >= need) return null
  return `Opening a payment channel costs about ${formatFlop(fee, 2)} FLOP in network fees right now (plus the ${formatFlop(escrow, 4)} FLOP payment), and this wallet has ${formatFlop(free, 2)}. Nothing was submitted.`
}

export type SpendFn = (args: SpendArgs) => Promise<SpendOutcome>

interface DirectSessionLike {
  runDirectSession(options: Record<string, unknown>): Promise<{ channelId: string; receipts: unknown[] }>
}

// The SDK is large, so it is an optional install: present in the Docker image, absent on Vercel.
// A computed specifier keeps bundlers from tracing it into the serverless functions.
const SDK = '@flop-labs/sdk'

/** Pays one named miner for one chat turn through the FLOP SDK's direct compute-channel flow. */
/** Failures that say something about one miner (full, unreachable, refusing), not about this wallet or host. */
export function isMinerSpecific(message: string): boolean {
  return !/^Opening a payment channel costs/.test(message) && !/needs the always-on runner|cannot send transactions/.test(message)
}

/** Miners that just refused, remembered for a while. Lives as long as the runner process. */
const cooldowns = new Map<string, number>()
const MAX_ATTEMPTS = 4
/** A miner that opened a channel and then never finished it. Its slot stays reserved for a while anyway. */
const SILENT_MINER_MS = 2 * 3_600_000
/** Looking at a full or offer-less miner is a few free reads, so the catalog route can afford to look at more of them per run. */
const CATALOG_ATTEMPTS = 8

/** How long to leave a full miner alone: until its next slot should open (about a second per block), within sane bounds. */
export function waitUntilFreeMs(v: CapacityVerdict): number {
  if (v.blocksUntilFree === null) return 10 * 60_000
  const ms = (Number(v.blocksUntilFree) + 40) * 1000
  return Math.min(MINER_COOLDOWN_MS, Math.max(30_000, ms))
}

/** A capacity refusal is cheap to re-check (the pre-check is a free read), so retry soon. Anything else waits longer. */
export function cooldownFor(message: string): number {
  if (/MinerCapacityFullyReserved|at full capacity/.test(message)) return 2 * 60_000
  // Offers come and go as miners republish them, so look again soon.
  if (/no live signed offer/.test(message)) return 5 * 60_000
  return MINER_COOLDOWN_MS
}

const markCooling = (miner: string, message: string) => {
  if ((cooldowns.get(miner) ?? 0) <= Date.now()) cooldowns.set(miner, Date.now() + cooldownFor(message))
}

export function createSpender(chain: ChainClient): SpendFn {
  const payOne = async (sdk: DirectSessionLike, args: SpendArgs, miner: string, endpoint: string) => {
    // The SDK waits out a channel's deadline and refunds it on its own when a miner stays silent (about 20 minutes), so
    // give it longer than that before giving up on it.
    // A miner takes only a few channels at once. Look before opening: a refused open still costs a fee.
    try {
      const verdict = evaluateCapacity(await readCapacityState(await chain.rawApi(), miner))
      if (!verdict.fits) {
        cooldowns.set(miner, Date.now() + waitUntilFreeMs(verdict))
        throw new SpendError(`Miner ${miner.slice(0, 8)}… ${describeFull(verdict)}. Nothing was submitted`)
      }
    } catch (e) {
      if (e instanceof SpendError) throw e
      // Storage missing or the read failed: let the chain decide.
    }
    const TIMEOUT_MS = 40 * 60_000
    let stage = 'opening the channel'
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SpendError(`The payment took too long while ${stage}, so its outcome is unknown`, undefined, true)), TIMEOUT_MS)
    })
    try {
      const result = await Promise.race([
        sdk.runDirectSession({
          api: await chain.rawApi(),
          signer: args.signer.pair,
          miner,
          model: args.model,
          prompt: args.prompt,
          endpoint,
          indexerUrl: MAILBOX_URL,
          // Runs before anything is submitted: price the exact opening call and stop if the wallet cannot cover it.
          beforeOpen: async (method: string, callArgs: unknown[]) => {
            const api = await chain.rawApi()
            const address = args.signer.address
            const ex = (api.tx.computeChannel as unknown as Record<string, (...a: unknown[]) => { paymentInfo(a: string): Promise<{ partialFee: { toBigInt(): bigint } }> }>)[method](...callArgs)
            const [info, account] = await Promise.all([ex.paymentInfo(address), api.query.system.account(address)])
            const free = (account as unknown as { data: { free: { toBigInt(): bigint } } }).data.free.toBigInt()
            const problem = affordabilityProblem(free, args.maxFlopRaw, info.partialFee.toBigInt())
            if (problem) throw new SpendError(problem)
            stage = 'waiting for the channel to open and the miner to answer'
          },
          onVerified: async () => {
            stage = 'settling after the miner answered'
          },
          maxFlop: args.maxFlopRaw,
          maxTokens: 64,
          via: args.via ?? 'offer',
        }),
        timeout,
      ])
      return { channelId: idToHex(result.channelId), turns: result.receipts.length }
    } catch (e) {
      if (e instanceof SpendError) {
        // A payment that did not finish cleanly: leave that miner alone for a good while.
        if (e.uncertain || e.channelId) cooldowns.set(miner, Date.now() + SILENT_MINER_MS)
        throw e
      }
      const c = classifySdkError(e)
      if (c.uncertain || c.channelId) cooldowns.set(miner, Date.now() + SILENT_MINER_MS)
      throw new SpendError(c.message, c.channelId, c.uncertain)
    } finally {
      clearTimeout(timer)
    }
  }

  return async (args) => {
    if (!args.signer.pair) throw new SpendError('This signer cannot send transactions')
    let sdk: DirectSessionLike
    try {
      sdk = (await import(/* @vite-ignore */ SDK)) as DirectSessionLike
    } catch {
      throw new SpendError('Paying miners needs the always-on runner (Docker). The FLOP SDK is not installed on this host.')
    }
    // Catalog mode: ready miners with their own endpoints, tried one by one until a payment goes through.
    if (args.catalog) {
      let found
      try {
        found = (await pickFromCatalog(fetch, args.model, args.maxFlopRaw, 10)).filter((m) => (cooldowns.get(m.account) ?? 0) <= Date.now())
      } catch (e) {
        throw new SpendError(e instanceof Error ? e.message : 'The miner catalog is unavailable')
      }
      if (found.length === 0) throw new SpendError('The catalog has no ready miner for this model at this payment size right now')
      let lastFailure: SpendError | undefined
      for (const m of found.slice(0, CATALOG_ATTEMPTS)) {
        try {
          return await payOne(sdk, args, m.account, m.origin)
        } catch (e) {
          if (e instanceof SpendError && !e.channelId && !e.uncertain && isMinerSpecific(e.message)) {
            markCooling(m.account, e.message)
            lastFailure = new SpendError(e.message)
            continue
          }
          throw e
        }
      }
      throw lastFailure ?? new SpendError('No catalog miner could take the payment')
    }
    // The miner's own address was given: pay it directly.
    if (args.endpoint) {
      const waitUntil = cooldowns.get(args.miner) ?? 0
      if (waitUntil > Date.now()) {
        throw new SpendError(`Miner ${args.miner.slice(0, 8)}… is full or refused recently. Checking again in ${Math.max(1, Math.ceil((waitUntil - Date.now()) / 60_000))} min. Nothing was submitted`)
      }
      try {
        return await payOne(sdk, args, args.miner, args.endpoint)
      } catch (e) {
        if (e instanceof SpendError && !e.channelId && !e.uncertain && isMinerSpecific(e.message)) markCooling(args.miner, e.message)
        throw e
      }
    }

    // Otherwise go through FLOP Chat's relay, the way its wallet-paid mode does, and try live miners until one takes the payment.
    let candidates
    try {
      candidates = orderCandidates(await listRoutes(fetch, Date.now()), {
        model: args.model,
        maxFlopRaw: args.maxFlopRaw,
        preferred: args.miner || undefined,
        cooldowns,
        now: Date.now(),
      })
    } catch (e) {
      throw new SpendError(e instanceof Error ? e.message : 'The miner relay is unavailable')
    }
    if (candidates.length === 0) {
      throw new SpendError(args.miner ? 'The relay has no live route for that miner and model right now' : 'No live relay miner for this model takes a payment of this size right now')
    }
    let last: SpendError | undefined
    for (const route of candidates.slice(0, MAX_ATTEMPTS)) {
      const forwarder = await startForwarder(route.miner, fetch)
      try {
        return await payOne(sdk, args, route.miner, forwarder.url)
      } catch (e) {
        if (e instanceof SpendError && !e.channelId && !e.uncertain && isMinerSpecific(e.message)) {
          markCooling(route.miner, e.message)
          last = new SpendError(`${route.miner.slice(0, 8)}…: ${e.message}`)
          continue
        }
        throw e
      } finally {
        await forwarder.close()
      }
    }
    throw last ?? new SpendError('No miner could take the payment')
  }
}
