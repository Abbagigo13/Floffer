import type { ChainClient, Signer } from './chain.js'
import { formatFlop } from './flop.js'
import { MAILBOX_URL, listRoutes, pickRoute, startForwarder } from './relay.js'

export interface SpendArgs {
  signer: Signer
  miner: string
  /** The miner's own https address. When empty, FLOP Chat's relay carries the session instead. */
  endpoint: string
  model: string
  prompt: string
  /** Escrow in raw 18-decimal units. The miner is paid all of it on cooperative settlement. */
  maxFlopRaw: bigint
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
export function createSpender(chain: ChainClient): SpendFn {
  return async (args) => {
    if (!args.signer.pair) throw new SpendError('This signer cannot send transactions')
    let sdk: DirectSessionLike
    try {
      sdk = (await import(/* @vite-ignore */ SDK)) as DirectSessionLike
    } catch {
      throw new SpendError('Paying miners needs the always-on runner (Docker). The FLOP SDK is not installed on this host.')
    }
    // No endpoint given: route through FLOP Chat's relay, the same way its wallet-paid mode does.
    let endpoint = args.endpoint
    let forwarder: Awaited<ReturnType<typeof startForwarder>> | null = null
    if (!endpoint) {
      let route
      try {
        route = pickRoute(await listRoutes(fetch, Date.now()), args.model, args.miner)
      } catch (e) {
        throw new SpendError(e instanceof Error ? e.message : 'The miner relay is unavailable')
      }
      if (!route) throw new SpendError('The relay has no live route for that miner and model right now')
      forwarder = await startForwarder(args.miner, fetch)
      endpoint = forwarder.url
    }
    // The SDK waits out a channel's deadline and refunds it on its own when a miner stays silent (about 20 minutes), so
    // give it longer than that before giving up on it.
    const TIMEOUT_MS = 40 * 60_000
    let stage = 'opening the channel'
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new SpendError(`The payment took too long while ${stage}, so its outcome is unknown`, undefined, true)),
        TIMEOUT_MS,
      )
    })
    try {
      const result = await Promise.race([
        sdk.runDirectSession({
          api: await chain.rawApi(),
          signer: args.signer.pair,
          miner: args.miner,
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
          via: 'auto',
        }),
        timeout,
      ])
      return { channelId: idToHex(result.channelId), turns: result.receipts.length }
    } catch (e) {
      if (e instanceof SpendError) throw e
      const c = classifySdkError(e)
      throw new SpendError(c.message, c.channelId, c.uncertain)
    } finally {
      clearTimeout(timer)
      await forwarder?.close()
    }
  }
}
