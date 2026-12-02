import { useCallback, useEffect, useState } from 'react'

export interface VoucherTotals {
  address: string
  finalizedBlock: number
  agent: string
  minerBlockReward: string
  minerInferenceFee: string
  asOf: number
}

function isTotals(v: unknown, address: string): v is VoucherTotals {
  const t = v as Partial<VoucherTotals> | null
  return !!t && t.address === address && typeof t.agent === 'string' && /^\d+$/.test(t.agent) && /^\d+$/.test(t.minerBlockReward ?? '') && /^\d+$/.test(t.minerInferenceFee ?? '') && typeof t.finalizedBlock === 'number'
}

export interface VoucherState {
  phase: 'idle' | 'loading' | 'ready' | 'unavailable'
  totals?: VoucherTotals
  refresh: () => void
}

/** Reads finalized voucher totals through the runner backend (the explorer API has no CORS). */
export function useVouchers(address: string | null, runnerUrl: string): VoucherState {
  const [result, setResult] = useState<{ key: string; totals?: VoucherTotals } | null>(null)
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])
  const key = address ? `${runnerUrl}|${address}` : ''

  useEffect(() => {
    if (!address) return
    const ctl = { cancelled: false }
    const load = async () => {
      try {
        const res = await fetch(`${runnerUrl}/api/vouchers?address=${encodeURIComponent(address)}`, { headers: { Accept: 'application/json' } })
        const body: unknown = await res.json().catch(() => null)
        if (!res.ok || !isTotals(body, address)) throw new Error('unavailable')
        if (!ctl.cancelled) setResult({ key, totals: body })
      } catch {
        if (!ctl.cancelled) setResult({ key })
      }
    }
    void load()
    const id = setInterval(() => void load(), 60_000)
    return () => {
      ctl.cancelled = true
      clearInterval(id)
    }
  }, [address, runnerUrl, key, tick])

  const current = key && result?.key === key ? result : null
  return { phase: !address ? 'idle' : !current ? 'loading' : current.totals ? 'ready' : 'unavailable', totals: current?.totals, refresh }
}
