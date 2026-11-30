import { useCallback, useEffect, useState } from 'react'
import { FLOP } from './config'
import { STORAGE_PREFIX, lsRead, lsWrite } from './storage'

export interface MinerOffer {
  miner: string
  gnPerPromptToken: number
  gnPerCompletionToken: number
  flopPerGn: number
}

export interface MarketModel {
  id: string
  name: string
  contextLength: number
  capacityTpm: number
  modelHash: string
  offers: MinerOffer[]
}

export interface MinerEntry {
  address: string
  models: Array<{ id: string; name: string; per1MFlop: number }>
  cheapest: number
}

const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : fallback
}
const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/** FLOP charged per one million tokens at a miner's quoted rate. Display only. */
export const pricePer1M = (o: MinerOffer): number => o.flopPerGn * Math.max(o.gnPerPromptToken, o.gnPerCompletionToken) * 1_000_000

/** Parses the gateway's OpenAI-style model list. Tolerant: anything missing becomes a safe default. */
export function parseModels(payload: unknown): MarketModel[] {
  const data = obj(payload).data
  if (!Array.isArray(data)) return []
  return data
    .map((raw): MarketModel => {
      const m = obj(raw)
      const x = obj(m['x-flop'])
      const sources = Array.isArray(x.price_sources) ? x.price_sources : []
      return {
        id: text(m.id),
        name: text(m.name, text(m.id)),
        contextLength: num(m.context_length),
        capacityTpm: num(x.capacity_tpm),
        modelHash: text(x.model_hash),
        offers: sources
          .map((s) => obj(s))
          .filter((s) => typeof s.miner_address === 'string')
          .map((s) => ({
            miner: text(s.miner_address),
            gnPerPromptToken: num(s.gn_per_prompt_token),
            gnPerCompletionToken: num(s.gn_per_completion_token),
            flopPerGn: num(s.flop_per_gn),
          })),
      }
    })
    .filter((m) => m.id)
}

export function buildMinerIndex(models: MarketModel[]): MinerEntry[] {
  const map = new Map<string, MinerEntry>()
  for (const model of models) {
    for (const offer of model.offers) {
      const entry = map.get(offer.miner) ?? { address: offer.miner, models: [], cheapest: Infinity }
      const p = pricePer1M(offer)
      entry.models.push({ id: model.id, name: model.name, per1MFlop: p })
      entry.cheapest = Math.min(entry.cheapest, p)
      map.set(offer.miner, entry)
    }
  }
  return [...map.values()]
}

export function priceRange(model: MarketModel): { min: number; max: number } | null {
  if (model.offers.length === 0) return null
  const prices = model.offers.map(pricePer1M)
  return { min: Math.min(...prices), max: Math.max(...prices) }
}

export function formatPrice(v: number): string {
  if (v === 0) return '0'
  if (v >= 100) return v.toFixed(0)
  if (v >= 1) return v.toFixed(2)
  return v.toPrecision(2)
}

export interface MarketState {
  loading: boolean
  error?: string
  models: MarketModel[]
  updatedAt?: number
  refresh: () => void
}

export function useMarket(): MarketState {
  const [state, setState] = useState<Omit<MarketState, 'refresh'>>({ loading: true, models: [] })
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    const ctl = { cancelled: false }
    const load = async () => {
      try {
        const res = await fetch(`${FLOP.gateway}/v1/models`)
        if (!res.ok) throw new Error(`Gateway answered ${res.status}`)
        const models = parseModels(await res.json())
        if (!ctl.cancelled) setState({ loading: false, models, updatedAt: Date.now() })
      } catch (e) {
        if (!ctl.cancelled) setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : 'Gateway unreachable' }))
      }
    }
    void load()
    const id = setInterval(() => void load(), 60_000)
    return () => {
      ctl.cancelled = true
      clearInterval(id)
    }
  }, [tick])

  return { ...state, refresh }
}

export interface Shortlist {
  miners: string[]
  model?: string
}

export const SHORTLIST_KEY = `${STORAGE_PREFIX}shortlist-v1`

export function useShortlist() {
  const [list, setList] = useState<Shortlist>(() => {
    const saved = lsRead<Partial<Shortlist>>(SHORTLIST_KEY, {})
    return { miners: Array.isArray(saved.miners) ? saved.miners.filter((m): m is string => typeof m === 'string') : [], model: saved.model }
  })

  const commit = useCallback((next: Shortlist) => {
    setList(next)
    lsWrite(SHORTLIST_KEY, next)
  }, [])

  const toggleMiner = useCallback(
    (address: string) => commit({ ...list, miners: list.miners.includes(address) ? list.miners.filter((m) => m !== address) : [...list.miners, address].slice(-12) }),
    [list, commit],
  )
  const setModel = useCallback((id: string | undefined) => commit({ ...list, model: id }), [list, commit])

  return { list, toggleMiner, setModel }
}
