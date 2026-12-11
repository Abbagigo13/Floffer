import type { ChainClient, Signer } from './chain.js'
import { MIN_KEEP_FLOP, type RunnerConfig, type TaskConfig } from './config.js'
import { NETWORK, claimMessage, flopToRaw, formatFlop } from './flop.js'
import { SpendError, type SpendFn } from './spend.js'

export type Level = 'ok' | 'info' | 'warn' | 'error'

export interface LogLine {
  at: number
  taskId: string
  level: Level
  text: string
}

export interface TaskState {
  runs: number
  lastRunAt?: number
  lastOk?: boolean
  lastMessage?: string
  /** claim: earliest time the next faucet attempt is allowed. */
  nextClaimAt?: number
  /** claim: nonce of a request that has not reached a final result. */
  pendingNonce?: string
  /** claim: token for a queued (async) request. A secret for that one request, so it is never logged or exposed by the status endpoint. */
  receipt?: string
  /** claim: consecutive busy/unreachable answers, used for backoff. */
  retryCount?: number
  /** spend: FLOP committed today (raw units, string) and the UTC day it belongs to. */
  spentDay?: string
  spentRaw?: string
  /** spend: channel of the last payment that did not finish cleanly, kept for recovery. */
  lastChannelId?: string
}

export interface RunnerState {
  startedAt: number
  tasks: Record<string, TaskState>
  log: LogLine[]
}

export interface StateStore {
  load(): RunnerState | null
  save(state: RunnerState): void
}

export interface Deps {
  chain: ChainClient
  /** Resolves the signer lazily so a missing or bad phrase only affects tasks that need it. */
  signer: () => Promise<Signer | null>
  fetch: typeof fetch
  now: () => number
  mode: 'server' | 'serverless'
  /** Pays a miner for inference. Absent on hosts without the FLOP SDK. */
  spend?: SpendFn
  /** Looks up and refunds this wallet's own stuck payment channels. Absent in tests and on hosts without the SDK. */
  channels?: {
    open(signer: Signer): Promise<number>
    recover(signer: Signer): Promise<{ refunded: number; failed: number }>
  }
  /** How long a tick waits for a payment before letting it finish in the background. */
  spendGraceMs?: number
}

export interface TaskResult {
  id: string
  ok: boolean
  message: string
}

const MAX_LOG = 60
const FAUCET_COOLDOWN_MS = 24 * 3_600_000
/** Channels that may be open at the same time. A silent miner holds its slot until the chain's deadline. */
export const MAX_OPEN_CHANNELS = 3
const RECOVER_EVERY_MS = 2 * 60_000
const WEBHOOK_TIMEOUT_MS = 10_000

/** Wait before retrying a busy faucet: 1, 2, 4, 8, 16 minutes, then every 30. Keeps a long outage from becoming a hammer. */
export function backoffSeconds(attempt: number): number {
  return Math.min(60 * 2 ** Math.max(0, attempt), 1800)
}

/** The wait a faucet answer asks for, from the body or the Retry-After header. */
export function retryAfterSeconds(res: Response, body: Record<string, unknown> | null): number | undefined {
  if (typeof body?.retryAfterSeconds === 'number' && body.retryAfterSeconds > 0) return body.retryAfterSeconds
  const header = Number(res.headers.get('Retry-After'))
  return Number.isFinite(header) && header > 0 ? header : undefined
}

export class MemoryStore implements StateStore {
  private state: RunnerState | null = null
  load() {
    return this.state
  }
  save(s: RunnerState) {
    this.state = s
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error').slice(0, 160)

export class Runner {
  private state: RunnerState
  private running: Promise<TaskResult[]> | null = null

  constructor(
    readonly config: RunnerConfig,
    private store: StateStore,
    private deps: Deps,
  ) {
    this.state = store.load() ?? { startedAt: deps.now(), tasks: {}, log: [] }
  }

  private log(taskId: string, level: Level, text: string) {
    const last = this.state.log[0]
    // The same line again from the same task only refreshes the time, so a task polling for a free slot does not push real news out of the log.
    if (last && last.taskId === taskId && last.text === text && last.level === level) {
      this.state.log = [{ ...last, at: this.deps.now() }, ...this.state.log.slice(1)]
      return
    }
    this.state.log = [{ at: this.deps.now(), taskId, level, text }, ...this.state.log].slice(0, MAX_LOG)
  }

  get configured(): boolean {
    return !!this.config.mnemonic
  }

  /** Runs every task that is due (or all of them when forced). Concurrent calls share one run. */
  tick(force = false): Promise<TaskResult[]> {
    this.running ??= this.runDue(force).finally(() => {
      this.running = null
    })
    return this.running
  }

  private async runDue(force: boolean): Promise<TaskResult[]> {
    const results: TaskResult[] = []
    for (const task of this.config.tasks) {
      const st = (this.state.tasks[task.id] ??= { runs: 0 })
      const now = this.deps.now()
      // A claim that hit a faucet outage (5xx) or a network error keeps its nonce and is retried as soon as its short
      // wait is over, instead of waiting for the full interval.
      const retryDue = task.type === 'claim' && (!!st.pendingNonce || (st.retryCount ?? 0) > 0) && st.nextClaimAt !== undefined && now >= st.nextClaimAt
      const due = force || retryDue || st.lastRunAt === undefined || now - st.lastRunAt >= task.everyMinutes * 60_000
      if (!due) continue
      let outcome: { ok: boolean; level: Level; message: string }
      try {
        outcome = task.type === 'claim' ? await this.runClaim(task, st) : task.type === 'spend' ? await this.runSpend(task, st) : await this.runWebhook(task)
      } catch (e) {
        outcome = { ok: false, level: 'error', message: errText(e) }
      }
      st.lastRunAt = this.deps.now()
      st.lastOk = outcome.ok
      st.lastMessage = outcome.message
      st.runs += 1
      this.log(task.id, outcome.level, outcome.message)
      results.push({ id: task.id, ok: outcome.ok, message: outcome.message })
    }
    this.store.save(this.state)
    return results
  }

  /** Payments still being waited on, by task, with the escrow each may already have taken out of the wallet. */
  private spendInflight = new Map<string, bigint>()
  private lastRecoverAt = 0

  private async requireReady(): Promise<{ signer: Signer } | { error: string }> {
    const genesis = await this.deps.chain.genesisHash()
    // Never act for a chain other than FLOP Testnet.
    if (genesis !== NETWORK.genesisHash) return { error: 'RPC genesis hash does not match FLOP Testnet. Nothing was signed.' }
    const signer = await this.deps.signer()
    if (!signer) return { error: 'No wallet configured (set RUNNER_MNEMONIC).' }
    return { signer }
  }

  /** Result of a queued faucet request. Returns null when the receipt is no longer usable, so the caller sends the request again. */
  private async pollClaim(st: TaskState, now: number): Promise<{ ok: boolean; level: Level; message: string } | null> {
    let res: Response
    try {
      res = await this.deps.fetch(`${NETWORK.faucet}/v1/testnet/agent-claims/status`, { headers: { Authorization: `Bearer ${st.receipt}` } })
    } catch {
      st.nextClaimAt = now + 20_000
      return { ok: false, level: 'warn' as Level, message: 'Could not reach the faucet to check the queued grant, will check again' }
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (res.status === 200 && (body?.status === 'included' || body?.status === 'finalized')) {
      st.receipt = undefined
      st.pendingNonce = undefined
      st.retryCount = 0
      st.nextClaimAt = now + FAUCET_COOLDOWN_MS
      return { ok: true, level: 'ok' as Level, message: `Faucet grant ${String(body.status)}${typeof body.txHash === 'string' ? ` (tx ${body.txHash.slice(0, 10)}…)` : ''}` }
    }
    if (res.status === 202 || (res.status === 200 && body?.status === 'pending')) {
      st.nextClaimAt = now + Math.min(Math.max(retryAfterSeconds(res, body) ?? 15, 5), 300) * 1000
      return { ok: true, level: 'info' as Level, message: 'Faucet grant is still queued' }
    }
    if (res.status === 502) {
      // transfer_failed is final and unpaid: the next request needs a higher nonce.
      st.receipt = undefined
      st.pendingNonce = undefined
      st.retryCount = 1 // ask again as soon as the wait is over, not at the next full interval
      st.nextClaimAt = now + Math.min(Math.max(retryAfterSeconds(res, body) ?? 60, 30), 3600) * 1000
      return { ok: false, level: 'warn' as Level, message: 'Faucet could not send the grant (transfer_failed), will ask again with a new request' }
    }
    if (res.status >= 500 || res.status === 429) {
      st.nextClaimAt = now + Math.min(Math.max(retryAfterSeconds(res, body) ?? 30, 10), 300) * 1000
      return { ok: false, level: 'warn' as Level, message: `Faucet is busy (${res.status}), will check the queued grant again` }
    }
    // Expired or unknown receipt: repeat the same request (same nonce) to learn its outcome.
    st.receipt = undefined
    return null
  }

  private async runClaim(task: TaskConfig, st: TaskState) {
    const now = this.deps.now()
    if (st.nextClaimAt && now < st.nextClaimAt) {
      return { ok: true, level: 'info' as Level, message: `Waiting for the faucet window (${Math.ceil((st.nextClaimAt - now) / 60_000)} min left)` }
    }
    const ready = await this.requireReady()
    if ('error' in ready) return { ok: false, level: 'error' as Level, message: ready.error }
    const { signer } = ready

    // A request the faucet already queued: ask how it went instead of sending a new one.
    if (st.receipt) {
      const polled = await this.pollClaim(st, now)
      if (polled) return polled
    }

    const [chainRes, limitsRes] = await Promise.all([this.deps.fetch(`${NETWORK.faucet}/chain`), this.deps.fetch(`${NETWORK.faucet}/limits`)])
    const faucetChain = (await chainRes.json().catch(() => null)) as { network?: string; genesisHash?: string; asyncClaims?: boolean } | null
    if (faucetChain?.genesisHash !== NETWORK.genesisHash || faucetChain.network !== 'testnet') {
      st.nextClaimAt = now + 3_600_000
      return { ok: false, level: 'error' as Level, message: 'Faucet reports a different chain. Claim blocked.' }
    }
    const limits = (await limitsRes.json().catch(() => null)) as { faucet?: { status?: string; agent?: { cooldownSeconds?: number } } } | null
    if (limits?.faucet?.status !== 'open') {
      st.nextClaimAt = now + 10 * 60_000
      return { ok: true, level: 'warn' as Level, message: `Faucet is ${limits?.faucet?.status ?? 'unavailable'}, will retry later` }
    }

    const balance = await this.deps.chain.freeBalance(signer.address)
    const threshold = flopToRaw(task.claimBelowFlop ?? 10)
    if (balance >= threshold) {
      return { ok: true, level: 'info' as Level, message: `Balance ${formatFlop(balance)} FLOP is at or above ${task.claimBelowFlop ?? 10}, no claim needed` }
    }

    const nonce = st.pendingNonce ?? String(now)
    const signature = await signer.sign(claimMessage(signer.address, nonce))
    let res: Response
    try {
      res = await this.deps.fetch(`${NETWORK.faucet}/v1/testnet/agent-claims`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: signer.address, nonce, signature, ...(faucetChain.asyncClaims === true ? { async: true } : {}) }),
      })
    } catch {
      // Not final: keep the nonce so a retry cannot pay twice.
      st.pendingNonce = nonce
      st.nextClaimAt = now + backoffSeconds(st.retryCount ?? 0) * 1000
      st.retryCount = (st.retryCount ?? 0) + 1
      return { ok: false, level: 'warn' as Level, message: 'Could not reach the faucet, will retry with the same request' }
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    // 202: the faucet reserved the grant and queued it. Keep the receipt and the nonce, and come back for the result.
    if (res.status === 202 && typeof body?.receipt === 'string' && body.receipt.length > 0) {
      const wait = retryAfterSeconds(res, body) ?? 20
      st.receipt = body.receipt
      st.pendingNonce = nonce
      st.retryCount = 0
      st.nextClaimAt = now + Math.min(Math.max(wait, 5), 300) * 1000
      return { ok: true, level: 'info' as Level, message: 'Faucet queued the request. Waiting for the grant to be sent' }
    }
    if (res.ok) {
      st.pendingNonce = undefined
      st.retryCount = 0
      st.nextClaimAt = now + (limits?.faucet?.agent?.cooldownSeconds ?? FAUCET_COOLDOWN_MS / 1000) * 1000
      return { ok: true, level: 'ok' as Level, message: `Faucet grant requested${typeof body?.txHash === 'string' ? ` (tx ${body.txHash.slice(0, 10)}…)` : ''}` }
    }
    const retry = retryAfterSeconds(res, body)
    const retrySame = res.status >= 500
    st.pendingNonce = retrySame ? nonce : undefined
    st.nextClaimAt = now + (retry ?? (retrySame ? backoffSeconds(st.retryCount ?? 0) : 3600)) * 1000
    st.retryCount = retrySame ? (st.retryCount ?? 0) + 1 : 0
    const reason = typeof body?.reason === 'string' ? ` (${body.reason})` : ''
    return { ok: false, level: 'warn' as Level, message: `Faucet refused: ${res.status}${reason}` }
  }

  private async runSpend(task: TaskConfig, st: TaskState) {
    if (!this.deps.spend) return { ok: false, level: 'warn' as Level, message: 'Paying miners needs the always-on runner (Docker). This host cannot do it.' }
    const ready = await this.requireReady()
    if ('error' in ready) return { ok: false, level: 'error' as Level, message: ready.error }
    const { signer } = ready

    if (this.spendInflight.has(task.id)) {
      return { ok: true, level: 'info' as Level, message: 'A payment is still in progress. Waiting for the miner.' }
    }
    // A few channels may be open at once (one silent miner must not stop the rest), but never a pile of them.
    // Refund what the chain's deadlines allow, at most every couple of minutes.
    if (this.deps.channels) {
      const count = async () => this.deps.channels!.open(signer).catch(() => 0)
      let open = await count()
      let refunded = 0
      if (open > 0 && this.deps.now() - this.lastRecoverAt >= RECOVER_EVERY_MS) {
        this.lastRecoverAt = this.deps.now()
        const r = await this.deps.channels.recover(signer).catch(() => ({ refunded: 0, failed: 0 }))
        refunded = r.refunded
        if (refunded > 0) open = await count()
      }
      if (open >= MAX_OPEN_CHANNELS) {
        return {
          ok: true,
          level: 'info' as Level,
          message: `${open} earlier payment channels are still open or waiting to refund${refunded ? ` (${refunded} refund sent)` : ''}, so no new payment was started`,
        }
      }
    }

    const perRun = flopToRaw(task.maxFlop ?? 0)
    const dailyCap = task.dailyCapFlop === undefined ? null : flopToRaw(task.dailyCapFlop)
    const keep = flopToRaw(Math.max(task.keepFlop ?? MIN_KEEP_FLOP, MIN_KEEP_FLOP))
    const day = new Date(this.deps.now()).toISOString().slice(0, 10)
    if (st.spentDay !== day) {
      st.spentDay = day
      st.spentRaw = '0'
    }
    const spent = BigInt(st.spentRaw ?? '0')
    if (dailyCap !== null && spent + perRun > dailyCap) {
      return { ok: true, level: 'info' as Level, message: `Daily spend limit reached (${formatFlop(spent)} of ${formatFlop(dailyCap)} FLOP committed today)` }
    }
    // Payments that are still opening may not have left the wallet yet, so count what they could take.
    let others = 0n
    for (const [id, raw] of this.spendInflight) if (id !== task.id) others += raw
    const balance = (await this.deps.chain.freeBalance(signer.address)) - others
    if (balance < perRun + keep) {
      return { ok: true, level: 'info' as Level, message: `Balance ${formatFlop(balance)} FLOP is too low to pay ${formatFlop(perRun)} and still keep ${formatFlop(keep)}. Waiting for the faucet refill` }
    }

    // Commit the amount before the attempt so a crash mid-payment can never exceed the daily limit.
    st.spentRaw = (spent + perRun).toString()
    const settled: Promise<{ ok: boolean; level: Level; message: string }> = this.deps
      .spend({ signer, miner: task.miner ?? '', endpoint: task.endpoint ?? '', model: task.model ?? '', prompt: task.prompt ?? 'Reply with OK.', maxFlopRaw: perRun, via: task.via, catalog: task.source === 'catalog' })
      .then(
        (done) => {
          st.lastChannelId = undefined
          return { ok: true, level: 'ok' as Level, message: `Paid ${task.miner?.slice(0, 8)}… ${formatFlop(perRun)} FLOP for ${done.turns} turn(s) (channel ${done.channelId.slice(0, 10)}…)` }
        },
        (e: unknown) => {
          const channelId = e instanceof SpendError ? e.channelId : undefined
          if (channelId || (e instanceof SpendError && e.uncertain)) {
            // A channel was opened, so the escrow may be locked until recovery or expiry. Keep it counted.
            st.lastChannelId = channelId
            return { ok: false, level: 'error' as Level, message: `Payment did not finish: ${errText(e)}${channelId ? ` (channel ${channelId.slice(0, 10)}… may need recovery)` : ''}` }
          }
          // Nothing was opened, so nothing was committed.
          st.spentRaw = spent.toString()
          return { ok: false, level: 'warn' as Level, message: `Could not pay: ${errText(e)}` }
        },
      )

    // A payment can legitimately take minutes (finality, the miner's turn, a refund wait). Report quickly and let it
    // finish in the background instead of holding the whole run.
    let timer: ReturnType<typeof setTimeout> | undefined
    const pending = Symbol('pending')
    const first = await Promise.race([
      settled,
      new Promise<typeof pending>((resolve) => {
        timer = setTimeout(() => resolve(pending), this.deps.spendGraceMs ?? 20_000)
      }),
    ])
    clearTimeout(timer)
    if (first !== pending) return first

    this.spendInflight.set(task.id, perRun)
    void settled.then((outcome) => {
      this.spendInflight.delete(task.id)
      st.lastRunAt = this.deps.now()
      st.lastOk = outcome.ok
      st.lastMessage = outcome.message
      this.log(task.id, outcome.level, outcome.message)
      this.store.save(this.state)
    })
    return { ok: true, level: 'info' as Level, message: 'Payment started. The miner has not answered yet. The runner keeps waiting in the background and will report the result here.' }
  }

  private async runWebhook(task: TaskConfig) {
    if (!task.url) return { ok: false, level: 'error' as Level, message: 'No webhook URL configured' }
    const signer = await this.deps.signer().catch(() => null)
    let balanceFlop: string | null = null
    let heads: { best: number; finalized: number } | null = null
    try {
      if (signer) balanceFlop = formatFlop(await this.deps.chain.freeBalance(signer.address), 6)
      heads = await this.deps.chain.heads()
    } catch {
      /* the agent still gets a tick, with whatever we could read */
    }
    const payload = {
      event: 'runner.tick',
      task: task.id,
      time: new Date(this.deps.now()).toISOString(),
      network: { name: NETWORK.name, genesisHash: NETWORK.genesisHash },
      wallet: signer ? { address: signer.address, balanceFlop } : null,
      chain: heads,
    }
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), WEBHOOK_TIMEOUT_MS)
    try {
      const res = await this.deps.fetch(task.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(this.config.webhookToken ? { Authorization: `Bearer ${this.config.webhookToken}` } : {}) },
        body: JSON.stringify(payload),
        signal: ctl.signal,
      })
      // The response body can contain private agent output, so only the status is recorded.
      return { ok: res.ok, level: (res.ok ? 'ok' : 'warn') as Level, message: `Agent webhook answered ${res.status}` }
    } catch (e) {
      return { ok: false, level: 'warn' as Level, message: ctl.signal.aborted ? 'Agent webhook timed out' : `Agent webhook failed: ${errText(e)}` }
    } finally {
      clearTimeout(timer)
    }
  }

  /** Public, secret-free snapshot for the dashboard. */
  async status() {
    const now = this.deps.now()
    let address: string | null = null
    let balanceFlop: string | null = null
    let heads: { best: number; finalized: number } | null = null
    let signerError: string | null = null
    try {
      const signer = await this.deps.signer()
      address = signer?.address ?? null
    } catch (e) {
      signerError = errText(e)
    }
    try {
      if (address) balanceFlop = formatFlop(await this.deps.chain.freeBalance(address), 6)
      heads = await this.deps.chain.heads()
    } catch {
      /* chain unreachable right now */
    }
    return {
      ok: true as const,
      mode: this.deps.mode,
      now,
      startedAt: this.state.startedAt,
      network: { name: NETWORK.name, genesisHash: NETWORK.genesisHash },
      configured: this.configured,
      tickEnabled: !!this.config.secret,
      address,
      balanceFlop,
      chain: heads,
      problems: [...this.config.errors, ...(signerError ? [signerError] : [])],
      tasks: this.config.tasks.map((t) => {
        const st = this.state.tasks[t.id]
        return {
          id: t.id,
          type: t.type,
          everyMinutes: t.everyMinutes,
          runs: st?.runs ?? 0,
          lastRunAt: st?.lastRunAt ?? null,
          nextRunAt: st?.lastRunAt ? st.lastRunAt + t.everyMinutes * 60_000 : null,
          lastOk: st?.lastOk ?? null,
          lastMessage: st?.lastMessage ?? null,
        }
      }),
      log: this.state.log.slice(0, 30),
    }
  }

  async close() {
    await this.deps.chain.close()
  }
}
