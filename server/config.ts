export type TaskType = 'claim' | 'webhook'

export interface TaskConfig {
  id: string
  type: TaskType
  everyMinutes: number
  /** claim: only claim while the balance is below this many FLOP. */
  claimBelowFlop?: number
  /** webhook: where to POST the agent's status. Never exposed by the status endpoint. */
  url?: string
}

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
    if (type !== 'claim' && type !== 'webhook') return void errors.push(`${label}: type must be "claim" or "webhook"`)
    const every = Number(t.everyMinutes)
    if (!Number.isInteger(every) || every < 1 || every > 10_080) return void errors.push(`${label}: everyMinutes must be a whole number from 1 to 10080`)
    seen.add(id)
    if (type === 'claim') {
      const below = t.claimBelowFlop === undefined ? 10 : Number(t.claimBelowFlop)
      if (!Number.isFinite(below) || below < 0) return void errors.push(`${label}: claimBelowFlop must be 0 or more`)
      tasks.push({ id, type, everyMinutes: every, claimBelowFlop: below })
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
