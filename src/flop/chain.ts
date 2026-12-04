import { useEffect, useRef, useState } from 'react'
import type { ApiPromise } from '@polkadot/api'
import { FLOP } from './config'
import { appendPoint } from './history'
import { KEYS, lsRead, lsWrite } from './storage'

let apiPromise: Promise<ApiPromise> | null = null

/** One shared connection to the public FLOP Testnet RPC (loaded lazily, polkadot-js is large). */
export function getApi(): Promise<ApiPromise> {
  if (!apiPromise) {
    apiPromise = (async () => {
      const { ApiPromise, WsProvider } = await import('@polkadot/api')
      return ApiPromise.create({ provider: new WsProvider(FLOP.rpcWs), noInitWarn: true })
    })()
    apiPromise.catch(() => {
      apiPromise = null
    })
  }
  return apiPromise
}

export interface BlockItem {
  number: number
  hash: string
  seenAt: number
}

export interface NetworkStats {
  validators?: number
  miners?: number
  models?: number
  agentWallets?: number
  activeGrants?: number
  activeChannels?: number
  /** Congestion multiplier on transaction fees. 1 is normal. */
  feeMultiplier?: number
}

export interface ChainState {
  status: 'connecting' | 'live' | 'error'
  error?: string
  genesisOk: boolean | null
  specVersion?: number
  best?: number
  finalized?: number
  peers?: number
  syncing?: boolean
  blocks: BlockItem[]
  stats: NetworkStats
}

type QueryFn = (...args: unknown[]) => Promise<{ toString(): string; length?: number }>
type QueryMap = Record<string, Record<string, QueryFn | undefined> | undefined>

async function readStats(api: ApiPromise): Promise<NetworkStats> {
  const q = api.query as unknown as QueryMap
  const num = async (pallet: string, item: string): Promise<number | undefined> => {
    try {
      const fn = q[pallet]?.[item]
      if (!fn) return undefined
      const n = Number((await fn()).toString())
      return Number.isFinite(n) ? n : undefined
    } catch {
      return undefined
    }
  }
  const validators = async () => {
    try {
      return (await q.session?.validators?.())?.length
    } catch {
      return undefined
    }
  }
  const fee = async () => {
    try {
      const raw = await q.transactionPayment?.nextFeeMultiplier?.()
      if (!raw) return undefined
      const x = Number(BigInt(raw.toString()) / 10n ** 15n) / 1000
      return Number.isFinite(x) ? x : undefined
    } catch {
      return undefined
    }
  }
  const [v, miners, models, agentWallets, activeGrants, activeChannels, feeMultiplier] = await Promise.all([
    validators(),
    num('minerStaking', 'totalMiners'),
    num('modelRegistry', 'modelCount'),
    num('agentWallet', 'walletCount'),
    num('airdropVesting', 'activeGrantCount'),
    num('computeChannel', 'activeReservationCount'),
    fee(),
  ])
  return { validators: v, miners, models, agentWallets, activeGrants, activeChannels, feeMultiplier }
}

const INITIAL: ChainState = { status: 'connecting', genesisOk: null, blocks: [], stats: {} }

export function useFlopChain(): ChainState {
  const [state, setState] = useState<ChainState>(INITIAL)

  useEffect(() => {
    let cancelled = false
    const unsubs: Array<() => void> = []
    const timers: Array<ReturnType<typeof setInterval>> = []

    const patch = (p: Partial<ChainState>) => {
      if (!cancelled) setState((s) => ({ ...s, ...p }))
    }

    getApi()
      .then(async (api) => {
        if (cancelled) return
        patch({
          status: 'live',
          error: undefined,
          genesisOk: api.genesisHash.toHex() === FLOP.genesisHash,
          specVersion: api.runtimeVersion.specVersion.toNumber(),
        })

        const unHeads = await api.rpc.chain.subscribeNewHeads((h) => {
          const item: BlockItem = { number: h.number.toNumber(), hash: h.hash.toHex(), seenAt: Date.now() }
          if (cancelled) return
          setState((s) => ({
            ...s,
            best: item.number,
            blocks: [item, ...s.blocks.filter((b) => b.number !== item.number)].slice(0, 8),
          }))
        })
        unsubs.push(unHeads)

        const unFin = await api.rpc.chain.subscribeFinalizedHeads((h) => patch({ finalized: h.number.toNumber() }))
        unsubs.push(unFin)

        const refreshHealth = async () => {
          try {
            const h = await api.rpc.system.health()
            patch({ peers: h.peers.toNumber(), syncing: h.isSyncing.isTrue })
          } catch {
            /* transient */
          }
        }
        const refreshStats = async () => patch({ stats: await readStats(api) })
        void refreshHealth()
        void refreshStats()
        timers.push(setInterval(() => void refreshHealth(), 15_000))
        timers.push(setInterval(() => void refreshStats(), 45_000))
      })
      .catch((e: unknown) => patch({ status: 'error', error: e instanceof Error ? e.message : 'Could not reach the FLOP RPC' }))

    return () => {
      cancelled = true
      unsubs.forEach((u) => u())
      timers.forEach(clearInterval)
    }
  }, [])

  return state
}

export interface AccountState {
  free: bigint
  reserved: bigint
  nonce: number
}

/** Live account balance, updated when the account changes onchain. */
export function useAccount(
  address: string | null,
  onDelta?: (delta: bigint, free: bigint) => void,
): { account: AccountState | null; loading: boolean } {
  const [result, setResult] = useState<{ address: string; account: AccountState } | null>(null)
  const deltaRef = useRef(onDelta)
  useEffect(() => {
    deltaRef.current = onDelta
  })

  useEffect(() => {
    if (!address) return
    const ctl: { cancelled: boolean; off?: () => void } = { cancelled: false }
    getApi()
      .then(async (api) => {
        const off = (await api.query.system.account(address, (info: unknown) => {
          if (ctl.cancelled) return
          const d = info as {
            data: { free: { toBigInt(): bigint }; reserved: { toBigInt(): bigint } }
            nonce: { toNumber(): number }
          }
          const free = d.data.free.toBigInt()
          // Remember the last balance per address so changes while the tab was closed are logged too.
          const last = lsRead<{ address: string; free: string } | null>(KEYS.lastBalance, null)
          if (last?.address === address) {
            const delta = free - BigInt(last.free)
            if (delta !== 0n) deltaRef.current?.(delta, free)
          }
          lsWrite(KEYS.lastBalance, { address, free: free.toString() })
          appendPoint(address, free)
          setResult({ address, account: { free, reserved: d.data.reserved.toBigInt(), nonce: d.nonce.toNumber() } })
        })) as unknown as () => void
        if (ctl.cancelled) off()
        else ctl.off = off
      })
      .catch(() => undefined)
    return () => {
      ctl.cancelled = true
      ctl.off?.()
    }
  }, [address])

  const account = address && result?.address === address ? result.account : null
  return { account, loading: !!address && !account }
}
