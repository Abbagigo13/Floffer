import { useCallback, useEffect, useState } from 'react'
import { STORAGE_PREFIX, lsRead, lsWrite } from './storage'

export const RUNNER_URL_KEY = `${STORAGE_PREFIX}runner-url-v1`

/**
 * Where the runner backend lives. Empty means "same site as this page" (Vercel, or the dev proxy).
 * Returns null for anything that is not a safe http(s) address.
 */
export function normalizeRunnerUrl(input: string): string | null {
  const t = input.trim()
  if (!t) return ''
  try {
    const u = new URL(t)
    if (u.username || u.password) return null
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null
    return u.origin
  } catch {
    return null
  }
}

export interface RunnerTaskStatus {
  id: string
  type: 'claim' | 'webhook' | 'spend'
  everyMinutes: number
  runs: number
  lastRunAt: number | null
  nextRunAt: number | null
  lastOk: boolean | null
  lastMessage: string | null
}

export interface RunnerStatus {
  ok: true
  mode: 'server' | 'serverless'
  now: number
  startedAt: number
  configured: boolean
  tickEnabled: boolean
  address: string | null
  balanceFlop: string | null
  chain: { best: number; finalized: number } | null
  problems: string[]
  tasks: RunnerTaskStatus[]
  log: Array<{ at: number; taskId: string; level: 'ok' | 'info' | 'warn' | 'error'; text: string }>
}

function isStatus(v: unknown): v is RunnerStatus {
  const s = v as Partial<RunnerStatus> | null
  return !!s && s.ok === true && Array.isArray(s.tasks) && Array.isArray(s.log) && typeof s.configured === 'boolean'
}

export interface RunnerState {
  url: string
  setUrl: (u: string) => void
  phase: 'loading' | 'ready' | 'unreachable'
  status?: RunnerStatus
  error?: string
  refresh: () => void
}

export function useRunner(): RunnerState {
  const [url, setUrlState] = useState(() => lsRead<string>(RUNNER_URL_KEY, ''))
  const [result, setResult] = useState<{ url: string; status?: RunnerStatus; error?: string } | null>(null)
  const [tick, setTick] = useState(0)

  const setUrl = useCallback((u: string) => {
    setUrlState(u)
    lsWrite(RUNNER_URL_KEY, u)
  }, [])
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    const ctl = { cancelled: false }
    const load = async () => {
      try {
        const res = await fetch(`${url}/api/status`, { headers: { Accept: 'application/json' } })
        const body: unknown = await res.json().catch(() => null)
        if (!isStatus(body)) throw new Error(res.ok ? 'No runner answered at this address' : `Runner answered ${res.status}`)
        if (!ctl.cancelled) setResult({ url, status: body })
      } catch (e) {
        if (!ctl.cancelled) setResult({ url, error: e instanceof Error ? e.message : 'Runner unreachable' })
      }
    }
    void load()
    const id = setInterval(() => void load(), 20_000)
    return () => {
      ctl.cancelled = true
      clearInterval(id)
    }
  }, [url, tick])

  const current = result?.url === url ? result : null
  return { url, setUrl, phase: !current ? 'loading' : current.status ? 'ready' : 'unreachable', status: current?.status, error: current?.error, refresh }
}

export interface TaskPlan {
  claim: { enabled: boolean; everyMinutes: number; belowFlop: number }
  webhook: { enabled: boolean; everyMinutes: number; url: string }
  spend?: { enabled: boolean; everyMinutes: number; miner: string; endpoint: string; model: string; maxFlop: number; dailyCapFlop: number | null; keepFlop?: number }
}

export const SPEND_LIMITS = { perRun: 1, perDay: 5 } as const
const SS58 = /^[1-9A-HJ-NP-Za-km-z]{46,50}$/
const MODEL = /^[a-z0-9][a-z0-9._/-]{0,79}$/i

/** Builds the RUNNER_TASKS value from the form. Returns the JSON text and any problems. */
export function buildTasksJson(plan: TaskPlan): { json: string; problems: string[] } {
  const problems: string[] = []
  const tasks: Array<Record<string, unknown>> = []
  const minutesOk = (n: number) => Number.isInteger(n) && n >= 1 && n <= 10_080
  if (plan.claim.enabled) {
    if (!minutesOk(plan.claim.everyMinutes)) problems.push('Claim interval must be a whole number of minutes from 1 to 10080.')
    if (!(plan.claim.belowFlop >= 0)) problems.push('"Claim below" must be 0 or more.')
    tasks.push({ id: 'claim', type: 'claim', everyMinutes: plan.claim.everyMinutes, claimBelowFlop: plan.claim.belowFlop })
  }
  if (plan.webhook.enabled) {
    if (!minutesOk(plan.webhook.everyMinutes)) problems.push('Agent interval must be a whole number of minutes from 1 to 10080.')
    const u = normalizeRunnerUrl(plan.webhook.url)
    if (!u) problems.push('The agent URL must be https (http only for localhost).')
    tasks.push({ id: 'agent', type: 'webhook', everyMinutes: plan.webhook.everyMinutes, url: plan.webhook.url.trim() })
  }
  const sp = plan.spend
  if (sp?.enabled) {
    if (!minutesOk(sp.everyMinutes)) problems.push('Payment interval must be a whole number of minutes from 1 to 10080.')
    if ((sp.miner.trim() || sp.endpoint.trim()) && !SS58.test(sp.miner.trim())) problems.push('The miner must be a FLOP address. Leave it empty (with no endpoint) to let the runner pick a live miner.')
    if (sp.endpoint.trim() && (!normalizeRunnerUrl(sp.endpoint) || !sp.endpoint.trim().startsWith('https://'))) problems.push('The miner endpoint must be an https address, or left empty to use the FLOP Chat relay.')
    if (!MODEL.test(sp.model.trim())) problems.push('Enter a model id such as qwen/qwen3-8b.')
    if (!(sp.maxFlop > 0 && sp.maxFlop <= SPEND_LIMITS.perRun)) problems.push(`Payment per run must be above 0 and at most ${SPEND_LIMITS.perRun} FLOP.`)
    const keep = sp.keepFlop ?? 0.1
    if (sp.dailyCapFlop !== null && !(sp.dailyCapFlop >= sp.maxFlop && sp.dailyCapFlop <= SPEND_LIMITS.perDay)) problems.push(`Daily limit must be at least the payment per run and at most ${SPEND_LIMITS.perDay} FLOP, or empty for none.`)
    if (!(keep >= 0.1)) problems.push('Keep at least 0.1 FLOP in the wallet.')
    if (sp.dailyCapFlop === null && keep < 0.5) problems.push('With no daily limit, keep at least 0.5 FLOP in the wallet.')
    tasks.push({ id: 'spend', type: 'spend', everyMinutes: sp.everyMinutes, ...(sp.miner.trim() ? { miner: sp.miner.trim() } : {}), ...(sp.endpoint.trim() ? { endpoint: sp.endpoint.trim() } : {}), model: sp.model.trim(), maxFlop: sp.maxFlop, ...(sp.dailyCapFlop === null ? {} : { dailyCapFlop: sp.dailyCapFlop }), ...(sp.keepFlop === undefined ? {} : { keepFlop: sp.keepFlop }) })
  }
  if (tasks.length === 0) problems.push('Turn on at least one task.')
  return { json: JSON.stringify(tasks), problems }
}
