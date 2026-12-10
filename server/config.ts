export type TaskType = 'claim' | 'webhook' | 'spend'

export interface TaskConfig {
  id: string
  type: TaskType
  everyMinutes: number
  /** claim: only claim while the balance is below this many FLOP. */
  claimBelowFlop?: number
  /** webhook: where to POST the agent's status. Never exposed by the status endpoint. */
  url?: string
  /** spend: the miner to pay, its public session endpoint, and the model to ask for. */
  miner?: string
  endpoint?: string
  model?: string
  prompt?: string
  /** spend: escrow (the payment) per run, in FLOP. The miner is paid all of it. */
  maxFlop?: number
  /** spend: ceiling on FLOP committed per UTC day. Leave it out for no daily ceiling (then `keepFlop` is the only limit). */
  dailyCapFlop?: number
  /** spend: `catalog` takes ready miners and their endpoints from the community catalog. Leave `miner` and `endpoint` out. */
  source?: 'catalog'
  /** spend: `offer` (default) opens only against a live signed offer; `force` asks the miner to acknowledge; `auto` tries offers then force. */
  via?: 'auto' | 'offer' | 'force'
  /** spend: never pay if the wallet would drop below this many FLOP. Spending resumes when the faucet refills it. */
  keepFlop?: number
}

export const MAX_SPEND_PER_RUN_FLOP = 1
export const MAX_SPEND_PER_DAY_FLOP = 5
/** A payment always leaves at least this much for fees. */
export const MIN_KEEP_FLOP = 0.1

export interface RunnerConfig {
  mnemonic?: string
  secret?: string
  webhookToken?: string
  tasks: TaskConfig[]
  /** Human-readable problems found while reading the environment. Never contain secret values. */
  errors: string[]
}

export const DEFAULT_TASKS: TaskConfig[] = [{ id: 'claim', type: 'claim', everyMinutes: 60, claimBelowFlop: 10 }]

const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/i
const MAX_TASKS = 10
const SS58 = /^[1-9A-HJ-NP-Za-km-z]{46,50}$/
const MODEL = /^[a-z0-9][a-z0-9._/-]{0,79}$/i
const MIN_SECRET = 16

function isAllowedWebhook(raw: string): boolean {
  try {
    const u = new URL(raw)
    if (u.username || u.password) return false
    if (u.protocol === 'https:') return true
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
  } catch {
    return false
  }
}

export function parseTasks(raw: string | undefined): { tasks: TaskConfig[]; errors: string[] } {
  if (!raw || !raw.trim()) return { tasks: DEFAULT_TASKS, errors: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { tasks: [], errors: ['RUNNER_TASKS is not valid JSON'] }
  }
  if (!Array.isArray(parsed)) return { tasks: [], errors: ['RUNNER_TASKS must be a JSON array'] }
  if (parsed.length > MAX_TASKS) return { tasks: [], errors: [`RUNNER_TASKS allows at most ${MAX_TASKS} tasks`] }

  const errors: string[] = []
  const tasks: TaskConfig[] = []
  const seen = new Set<string>()
  parsed.forEach((item, i) => {
    const t = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const label = `task ${i + 1}`
    const id = typeof t.id === 'string' ? t.id : ''
    if (!ID.test(id)) return void errors.push(`${label}: id must be 1-32 letters, digits, "-" or "_"`)
    if (seen.has(id)) return void errors.push(`${label}: duplicate id "${id}"`)
    const type = t.type
    if (type !== 'claim' && type !== 'webhook' && type !== 'spend') return void errors.push(`${label}: type must be "claim", "webhook" or "spend"`)
    const every = Number(t.everyMinutes)
    if (!Number.isInteger(every) || every < 1 || every > 10_080) return void errors.push(`${label}: everyMinutes must be a whole number from 1 to 10080`)
    seen.add(id)
    if (type === 'claim') {
      const below = t.claimBelowFlop === undefined ? 10 : Number(t.claimBelowFlop)
      if (!Number.isFinite(below) || below < 0) return void errors.push(`${label}: claimBelowFlop must be 0 or more`)
      tasks.push({ id, type, everyMinutes: every, claimBelowFlop: below })
    } else if (type === 'spend') {
      const miner = typeof t.miner === 'string' ? t.miner.trim() : ''
      const endpoint = typeof t.endpoint === 'string' ? t.endpoint.trim() : ''
      const model = typeof t.model === 'string' ? t.model.trim() : ''
      const prompt = typeof t.prompt === 'string' && t.prompt.trim() ? t.prompt.trim() : 'Reply with OK.'
      const maxFlop = Number(t.maxFlop ?? 0.01)
      const capGiven = t.dailyCapFlop !== undefined && t.dailyCapFlop !== null
      const keepGiven = t.keepFlop !== undefined && t.keepFlop !== null
      // Neither given: the old default of twice the payment. A reserve alone (no daily limit) is a deliberate choice.
      const dailyCapFlop = capGiven ? Number(t.dailyCapFlop) : keepGiven ? undefined : maxFlop * 2
      const keepFlop = keepGiven ? Number(t.keepFlop) : 0.1
      const via = t.via === undefined ? undefined : t.via
      const source = t.source === undefined ? undefined : t.source
      if (source !== undefined && source !== 'catalog') return void errors.push(`${label}: source can only be catalog`)
      if (source === 'catalog' && (miner || endpoint)) return void errors.push(`${label}: leave miner and endpoint out when source is catalog`)
      if (via !== undefined && via !== 'auto' && via !== 'offer' && via !== 'force') return void errors.push(`${label}: via must be offer, force or auto`)
      // Without an endpoint the runner can pick a live miner from FLOP Chat's relay by itself, so the miner is optional there.
      if ((endpoint || miner) && !SS58.test(miner)) return void errors.push(`${label}: miner must be a FLOP address (leave it out to let the runner pick a live miner)`)
      if (endpoint && !isAllowedWebhook(endpoint)) return void errors.push(`${label}: endpoint must be the miner's https address (or leave it out to use the FLOP Chat relay)`)
      if (!MODEL.test(model)) return void errors.push(`${label}: model must be a model id such as qwen/qwen3-8b`)
      if (prompt.length > 500) return void errors.push(`${label}: prompt must be 500 characters or fewer`)
      if (!(maxFlop > 0 && maxFlop <= MAX_SPEND_PER_RUN_FLOP)) return void errors.push(`${label}: maxFlop must be above 0 and at most ${MAX_SPEND_PER_RUN_FLOP}`)
      if (dailyCapFlop !== undefined && !(dailyCapFlop >= maxFlop && dailyCapFlop <= MAX_SPEND_PER_DAY_FLOP)) return void errors.push(`${label}: dailyCapFlop must be at least maxFlop and at most ${MAX_SPEND_PER_DAY_FLOP} (or left out for no daily ceiling)`)
      if (!(Number.isFinite(keepFlop) && keepFlop >= MIN_KEEP_FLOP && keepFlop <= 1_000_000)) return void errors.push(`${label}: keepFlop must be at least ${MIN_KEEP_FLOP}`)
      // Without a daily ceiling the wallet reserve is the only brake, so it has to be a real one.
      if (dailyCapFlop === undefined && keepFlop < 0.5) return void errors.push(`${label}: with no dailyCapFlop, set keepFlop to at least 0.5 so the wallet is never emptied`)
      tasks.push({ id, type, everyMinutes: every, miner, endpoint, model, prompt, maxFlop, ...(dailyCapFlop === undefined ? {} : { dailyCapFlop }), keepFlop, ...(via ? { via } : {}), ...(source ? { source } : {}) })
    } else {
      const url = typeof t.url === 'string' ? t.url : ''
      if (!isAllowedWebhook(url)) return void errors.push(`${label}: url must be https (no credentials in the URL)`)
      tasks.push({ id, type, everyMinutes: every, url })
    }
  })
  return { tasks, errors }
}

export type Env = Record<string, string | undefined>

export function loadConfig(env: Env): RunnerConfig {
  const { tasks, errors } = parseTasks(env.RUNNER_TASKS)
  // Pasted values often carry a trailing newline; trim so the check below matches what a scheduler sends.
  const secret = (env.RUNNER_SECRET || env.CRON_SECRET)?.trim()
  if (secret && secret.length < MIN_SECRET) errors.push(`The runner secret must be at least ${MIN_SECRET} characters`)
  return {
    mnemonic: env.RUNNER_MNEMONIC?.trim() || undefined,
    secret: secret && secret.length >= MIN_SECRET ? secret : undefined,
    webhookToken: env.AGENT_WEBHOOK_TOKEN?.trim() || undefined,
    tasks,
    errors,
  }
}
