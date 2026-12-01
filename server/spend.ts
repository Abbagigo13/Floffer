import type { ChainClient, Signer } from './chain.js'

export interface SpendArgs {
  signer: Signer
  miner: string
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
    const TIMEOUT_MS = 120_000
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SpendError('The payment took too long, so its outcome is unknown', undefined, true)), TIMEOUT_MS)
    })
    try {
      const result = await Promise.race([
        sdk.runDirectSession({
        api: await chain.rawApi(),
        signer: args.signer.pair,
        miner: args.miner,
        model: args.model,
        prompt: args.prompt,
        endpoint: args.endpoint,
        maxFlop: args.maxFlopRaw,
        maxTokens: 64,
        via: 'auto',
        }),
        timeout,
      ])
      return { channelId: result.channelId, turns: result.receipts.length }
    } catch (e) {
      if (e instanceof SpendError) throw e
      const channelId = (e as { channelId?: unknown }).channelId
      throw new SpendError(e instanceof Error ? e.message : 'Payment failed', typeof channelId === 'string' ? channelId : undefined)
    } finally {
      clearTimeout(timer)
    }
  }
}
