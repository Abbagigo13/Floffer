import { useCallback, useEffect, useState } from 'react'
import { FLOP } from './config'

export interface FaucetLimits {
  faucet?: {
    status?: string
    funded?: boolean
    balanceFlop?: string
    dailyCap?: { limitFlop?: string; usedFlop?: string; remainingFlop?: string }
    pendingGrants?: number
    agent?: {
      grantFlop?: number
      refillFlop?: number
      rolling24HourCapFlop?: number
      cooldownSeconds?: number
      claimPath?: string
      rolloverRequiresSpend?: boolean
      /** Inference spend (FLOP) a wallet must show before the 10 FLOP refill is paid. */
      minimumRefillSpendFlop?: string
      refillSpendMultiplier?: number
      rolling24HourCapFlop?: number
      chatStarter?: { available?: boolean }
    }
  }
  sponsor?: {
    miner?: { status?: string }
    validator?: { status?: string }
  }
  asOf?: string
}

export interface FaucetChain {
  network?: string
  chain?: string
  genesisHash?: string
}

export interface FaucetState {
  loading: boolean
  error?: string
  limits?: FaucetLimits
  /** True when the faucet reports the same genesis hash as this app expects. */
  identityOk: boolean | null
  refresh: () => void
}

export function useFaucet(): FaucetState {
  const [state, setState] = useState<Omit<FaucetState, 'refresh'>>({ loading: true, identityOk: null })
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const [limitsRes, chainRes] = await Promise.all([fetch(`${FLOP.faucet}/limits`), fetch(`${FLOP.faucet}/chain`)])
        if (!limitsRes.ok) throw new Error(`Faucet answered ${limitsRes.status}`)
        const limits = (await limitsRes.json()) as FaucetLimits
        const chain = chainRes.ok ? ((await chainRes.json()) as FaucetChain) : undefined
        if (!cancelled) {
          setState({
            loading: false,
            limits,
            identityOk: chain ? chain.network === 'testnet' && chain.genesisHash === FLOP.genesisHash : null,
          })
        }
      } catch (e) {
        if (!cancelled) setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : 'Faucet unreachable' }))
      }
    }
    void load()
    const id = setInterval(() => void load(), 30_000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [tick])

  return { ...state, refresh }
}

export interface ClaimResult {
  ok: boolean
  status: number
  txHash?: string
  message: string
  reason?: string
  retryAfterSeconds?: number
  /** True when the outcome is not final, so the same nonce must be reused. */
  retrySameNonce: boolean
}

export const claimMessage = (address: string, nonce: string) => `flop-faucet-agent/v1|${FLOP.genesisHash}|${address}|${nonce}`

export async function postAgentClaim(address: string, nonce: string, signature: string): Promise<ClaimResult> {
  let res: Response
  try {
    res = await fetch(`${FLOP.faucet}/v1/testnet/agent-claims`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, nonce, signature }),
    })
  } catch {
    return { ok: false, status: 0, message: 'The browser could not send this claim. The faucet only accepts browser claims from chat.flop.network, so claim from the always-on runner or from FLOP Chat instead', retrySameNonce: true }
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const headerRetry = Number(res.headers.get('Retry-After'))
  const retryAfterSeconds =
    typeof body?.retryAfterSeconds === 'number' ? body.retryAfterSeconds : Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry : undefined
  const txHash = typeof body?.txHash === 'string' ? body.txHash : undefined
  const text = (typeof body?.error === 'string' && body.error) || (typeof body?.message === 'string' && body.message) || undefined
  return {
    ok: res.ok,
    status: res.status,
    txHash,
    reason: typeof body?.reason === 'string' ? body.reason : undefined,
    retryAfterSeconds,
    message: text ?? (res.ok ? 'Claim accepted' : `Faucet refused the claim (${res.status})`),
    retrySameNonce: !res.ok && res.status >= 500,
  }
}
