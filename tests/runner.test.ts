import { describe, expect, test } from 'bun:test'
import { FLOP } from '../src/flop/config'
import { formatFlop as clientFormat } from '../src/flop/format'
import type { ChainClient, Signer } from '../server/chain'
import { DEFAULT_TASKS, loadConfig, parseTasks } from '../server/config'
import { MemoryStore, Runner, backoffSeconds, type Deps } from '../server/core'
import { SpendError, type SpendFn } from '../server/spend'
import { NETWORK, claimMessage, flopToRaw, formatFlop } from '../server/flop'
import { handleStatus, handleTick, handleVouchers, isAuthorized } from '../server/http'
import { parseVouchers } from '../server/vouchers'

const ONE = 10n ** 18n
const MIN = 60_000

describe('server constants', () => {
  test('stay in sync with the dashboard config', () => {
    expect(NETWORK.genesisHash).toBe(FLOP.genesisHash)
    expect(NETWORK.rpcWs).toBe(FLOP.rpcWs)
    expect(NETWORK.faucet).toBe(FLOP.faucet)
    expect(NETWORK.decimals).toBe(FLOP.decimals)
    expect(NETWORK.ss58Format).toBe(FLOP.ss58Format)
  })

  test('amount helpers agree with the dashboard', () => {
    for (const raw of [0n, ONE, ONE + ONE / 3n, 12_345n * ONE]) expect(formatFlop(raw, 6)).toBe(clientFormat(raw, 6).replace(/,/g, ''))
    expect(flopToRaw(10)).toBe(10n * ONE)
    expect(flopToRaw(0.5)).toBe(ONE / 2n)
    expect(flopToRaw(-1)).toBe(0n)
    expect(claimMessage('5A', '1')).toBe(`flop-faucet-agent/v1|${FLOP.genesisHash}|5A|1`)
  })
})

describe('config', () => {
  test('defaults to a claim task', () => {
    expect(parseTasks(undefined).tasks).toEqual(DEFAULT_TASKS)
  })

  test('accepts valid tasks', () => {
    const r = parseTasks(JSON.stringify([{ id: 'claim', type: 'claim', everyMinutes: 30, claimBelowFlop: 5 }, { id: 'agent', type: 'webhook', everyMinutes: 10, url: 'https://a.example/h' }]))
    expect(r.errors).toEqual([])
    expect(r.tasks).toHaveLength(2)
  })

  test('rejects bad input without throwing', () => {
    expect(parseTasks('nope').errors[0]).toContain('JSON')
    expect(parseTasks('{}').errors[0]).toContain('array')
    const bad = parseTasks(JSON.stringify([{ id: 'x', type: 'shell', everyMinutes: 5 }, { id: 'y', type: 'claim', everyMinutes: 0 }, { id: 'z', type: 'webhook', everyMinutes: 5, url: 'http://evil.example' }, { id: 'w', type: 'webhook', everyMinutes: 5, url: 'https://u:p@a.example' }, { id: 'bad id!', type: 'claim', everyMinutes: 5 }]))
    expect(bad.tasks).toEqual([])
    expect(bad.errors).toHaveLength(5)
    expect(parseTasks(JSON.stringify([{ id: 'a', type: 'claim', everyMinutes: 5 }, { id: 'a', type: 'claim', everyMinutes: 5 }])).errors[0]).toContain('duplicate')
  })

  test('allows plain http only for localhost webhooks', () => {
    expect(parseTasks(JSON.stringify([{ id: 'a', type: 'webhook', everyMinutes: 5, url: 'http://localhost:9000/h' }])).errors).toEqual([])
  })

  test('secrets must be long enough and never show up in errors', () => {
    const c = loadConfig({ RUNNER_SECRET: 'short', RUNNER_MNEMONIC: 'a b c' })
    expect(c.secret).toBeUndefined()
    expect(c.errors.join(' ')).not.toContain('short')
    expect(loadConfig({ CRON_SECRET: 'x'.repeat(20) }).secret).toBe('x'.repeat(20))
    expect(loadConfig({ RUNNER_SECRET: `${'y'.repeat(20)}\n` }).secret).toBe('y'.repeat(20))
  })
})

// ---- Runner behaviour with fake chain, signer and network ----

interface Net {
  faucetChain?: unknown
  limits?: unknown
  claim?: { status: number; body?: unknown; headers?: Record<string, string>; throws?: boolean }
  webhook?: { status: number; throws?: boolean }
  /** What the queued-claim status poll answers. May change between polls. */
  claimStatus?: () => { status: number; body?: unknown; headers?: Record<string, string>; throws?: boolean }
}

function harness(opts: { net?: Net; balance?: bigint; genesis?: string; mnemonic?: string | null; tasks?: Parameters<typeof loadConfig>[0]['RUNNER_TASKS']; spend?: SpendFn; channels?: Deps['channels']; spendGraceMs?: number; balanceFn?: () => bigint } = {}) {
  let now = 1_000_000_000_000
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const net: Net = {
    faucetChain: { network: 'testnet', genesisHash: NETWORK.genesisHash },
    limits: { faucet: { status: 'open', agent: { cooldownSeconds: 86_400 } } },
    claim: { status: 200, body: { txHash: '0xabcdef1234567890' } },
    webhook: { status: 200 },
    ...opts.net,
  }
  const chain: ChainClient = {
    rawApi: () => Promise.reject(new Error('no api in tests')),
    genesisHash: () => Promise.resolve(opts.genesis ?? NETWORK.genesisHash),
    freeBalance: () => Promise.resolve(opts.balanceFn ? opts.balanceFn() : (opts.balance ?? 0n)),
    heads: () => Promise.resolve({ best: 100, finalized: 98 }),
    close: () => Promise.resolve(),
  }
  const signer: Signer = { address: '5Runner', sign: (m) => Promise.resolve(`0xsig(${m.length})`) }
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => Promise.resolve(new Response(JSON.stringify(b), { status, headers }))
    if (url.endsWith('/chain')) return json(net.faucetChain)
    if (url.endsWith('/limits')) return json(net.limits)
    if (url.endsWith('/agent-claims/status')) {
      const r = net.claimStatus?.() ?? { status: 404 }
      if (r.throws) return Promise.reject(new Error('offline'))
      return json(r.body ?? {}, r.status, r.headers)
    }
    if (url.endsWith('/agent-claims')) {
      if (net.claim?.throws) return Promise.reject(new Error('offline'))
      return json(net.claim?.body ?? {}, net.claim?.status, net.claim?.headers)
    }
    if (net.webhook?.throws) return Promise.reject(new Error('boom'))
    return json({ secret: 'agent private output' }, net.webhook?.status ?? 200)
  }) as typeof fetch
  const deps: Deps = { chain, signer: () => Promise.resolve(opts.mnemonic === null ? null : signer), fetch: fetchImpl, now: () => now, mode: 'server', spend: opts.spend, channels: opts.channels, spendGraceMs: opts.spendGraceMs }
  const config = loadConfig({ RUNNER_MNEMONIC: opts.mnemonic === null ? undefined : 'phrase', RUNNER_SECRET: 'secret-secret-123456', RUNNER_TASKS: opts.tasks })
  const runner = new Runner(config, new MemoryStore(), deps)
  return { runner, calls, advance: (ms: number) => (now += ms) }
}

const claimOnly = JSON.stringify([{ id: 'claim', type: 'claim', everyMinutes: 10, claimBelowFlop: 10 }])
const hookOnly = JSON.stringify([{ id: 'agent', type: 'webhook', everyMinutes: 10, url: 'https://agent.example/hook' }])

describe('claim task', () => {
  test('claims when the balance is low and the faucet is open', async () => {
    const h = harness({ tasks: claimOnly })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(true)
    expect(r.message).toContain('grant requested')
    const post = h.calls.find((c) => c.url.endsWith('/agent-claims'))!
    const body = JSON.parse(String(post.init?.body)) as Record<string, string>
    expect(body.address).toBe('5Runner')
    expect(body.signature).toMatch(/^0xsig/)
  })

  test('skips when the balance is already high, without calling the claim endpoint', async () => {
    const h = harness({ tasks: claimOnly, balance: 50n * ONE })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(true)
    expect(r.message).toContain('no claim needed')
    expect(h.calls.some((c) => c.url.endsWith('/agent-claims'))).toBe(false)
  })

  test('waits out the cooldown after a grant instead of claiming again', async () => {
    const h = harness({ tasks: claimOnly })
    await h.runner.tick()
    h.advance(11 * MIN)
    const [r] = await h.runner.tick()
    expect(r.message).toContain('Waiting for the faucet window')
    expect(h.calls.filter((c) => c.url.endsWith('/agent-claims'))).toHaveLength(1)
  })

  test('honours Retry-After on a refusal and does not loop', async () => {
    const h = harness({ tasks: claimOnly, net: { claim: { status: 429, body: { reason: 'daily_cap' }, headers: { 'Retry-After': '1800' } } } })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('daily_cap')
    h.advance(11 * MIN)
    expect((await h.runner.tick())[0].message).toContain('Waiting for the faucet window')
    expect(h.calls.filter((c) => c.url.endsWith('/agent-claims'))).toHaveLength(1)
  })

  test('a busy faucet (503) retries with the same nonce', async () => {
    const h = harness({ tasks: claimOnly, net: { claim: { status: 503, body: { error: 'busy' } } } })
    await h.runner.tick()
    h.advance(11 * MIN)
    await h.runner.tick()
    const nonces = h.calls.filter((c) => c.url.endsWith('/agent-claims')).map((c) => (JSON.parse(String(c.init?.body)) as { nonce: string }).nonce)
    expect(nonces).toHaveLength(2)
    expect(nonces[0]).toBe(nonces[1])
  })

  test('retries a faucet outage after its short wait, not after the full interval', async () => {
    const h = harness({ tasks: JSON.stringify([{ id: 'claim', type: 'claim', everyMinutes: 60, claimBelowFlop: 10 }]), net: { claim: { status: 503, body: { reason: 'indexer_unavailable' } } } })
    expect(await h.runner.tick()).toHaveLength(1)
    h.advance(30_000)
    expect(await h.runner.tick()).toHaveLength(0)
    h.advance(31_000)
    expect(await h.runner.tick()).toHaveLength(1)
    expect(h.calls.filter((c) => c.url.endsWith('/agent-claims'))).toHaveLength(2)
  })

  test('backs off 1, 2, 4, 8, 16 minutes and then every 30 while the faucet is busy', async () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(backoffSeconds)).toEqual([60, 120, 240, 480, 960, 1800, 1800])
    const h = harness({ tasks: claimOnly, net: { claim: { status: 503, body: { reason: 'faucet_busy' } } } })
    await h.runner.tick()
    h.advance(61_000)
    await h.runner.tick()
    h.advance(61_000)
    expect(await h.runner.tick()).toHaveLength(0)
    h.advance(61_000)
    expect(await h.runner.tick()).toHaveLength(1)
    expect(h.calls.filter((c) => c.url.endsWith('/agent-claims'))).toHaveLength(3)
  })

  test('a network failure keeps the nonce for the retry', async () => {
    const h = harness({ tasks: claimOnly, net: { claim: { status: 0, throws: true } } })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('same request')
  })

  test('never signs when the RPC reports another chain', async () => {
    const h = harness({ tasks: claimOnly, genesis: '0xdeadbeef' })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('genesis')
    expect(h.calls.some((c) => c.url.endsWith('/agent-claims'))).toBe(false)
  })

  test('never claims from a faucet that serves another chain', async () => {
    const h = harness({ tasks: claimOnly, net: { faucetChain: { network: 'devnet', genesisHash: '0x00' } } })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(false)
    expect(h.calls.some((c) => c.url.endsWith('/agent-claims'))).toBe(false)
  })

  test('reports a missing wallet instead of crashing', async () => {
    const [r] = await harness({ tasks: claimOnly, mnemonic: null }).runner.tick()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('No wallet')
  })

  test('waits when the faucet is closed', async () => {
    const h = harness({ tasks: claimOnly, net: { limits: { faucet: { status: 'low_balance' } } } })
    const [r] = await h.runner.tick()
    expect(r.message).toContain('low_balance')
    expect(h.calls.some((c) => c.url.endsWith('/agent-claims'))).toBe(false)
  })
})

describe('webhook task', () => {
  test('posts status to the agent and records only the status code', async () => {
    const h = harness({ tasks: hookOnly, balance: 3n * ONE })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(true)
    expect(r.message).toBe('Agent webhook answered 200')
    const sent = JSON.parse(String(h.calls.find((c) => c.url.includes('agent.example'))!.init?.body)) as { wallet: { address: string; balanceFlop: string }; chain: { best: number } }
    expect(sent.wallet).toEqual({ address: '5Runner', balanceFlop: '3' })
    expect(sent.chain.best).toBe(100)
    expect(JSON.stringify(await h.runner.status())).not.toContain('agent private output')
  })

  test('sends the bearer token when configured and reports failures', async () => {
    const h = harness({ tasks: hookOnly, net: { webhook: { status: 500 } } })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('500')
    const down = harness({ tasks: hookOnly, net: { webhook: { status: 0, throws: true } } })
    expect((await down.runner.tick())[0].ok).toBe(false)
  })
})

describe('scheduling and status', () => {
  test('runs only tasks that are due, unless forced', async () => {
    const h = harness({ tasks: hookOnly })
    expect(await h.runner.tick()).toHaveLength(1)
    expect(await h.runner.tick()).toHaveLength(0)
    h.advance(10 * MIN)
    expect(await h.runner.tick()).toHaveLength(1)
    expect(await h.runner.tick(true)).toHaveLength(1)
  })

  test('status is public-safe', async () => {
    const h = harness({ tasks: hookOnly })
    await h.runner.tick()
    const text = JSON.stringify(await h.runner.status())
    expect(text).not.toContain('agent.example')
    expect(text).not.toContain('phrase')
    expect(text).not.toContain('secret-secret')
    const s = await h.runner.status()
    expect(s.address).toBe('5Runner')
    expect(s.tasks[0].runs).toBe(1)
    expect(s.tasks[0].nextRunAt).toBe(s.tasks[0].lastRunAt! + 10 * MIN)
  })
})

describe('http layer', () => {
  test('bearer check is strict and fails closed', () => {
    expect(isAuthorized('Bearer abc', 'abc')).toBe(true)
    expect(isAuthorized('bearer abc', 'abc')).toBe(true)
    expect(isAuthorized('Bearer abd', 'abc')).toBe(false)
    expect(isAuthorized('abc', 'abc')).toBe(false)
    expect(isAuthorized(null, 'abc')).toBe(false)
    expect(isAuthorized('Bearer abc', undefined)).toBe(false)
  })

  test('tick requires the secret and a wallet', async () => {
    const h = harness({ tasks: hookOnly })
    const req = (auth?: string) => new Request('http://x/api/tick', { headers: auth ? { Authorization: auth } : {} })
    expect((await handleTick(req(), h.runner)).status).toBe(401)
    expect((await handleTick(req('Bearer wrong'), h.runner)).status).toBe(401)
    const ok = await handleTick(req('Bearer secret-secret-123456'), h.runner)
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { ran: unknown[] }).ran).toHaveLength(1)

    const noSecret = harness({ tasks: hookOnly })
    const bare = new Runner(loadConfig({ RUNNER_MNEMONIC: 'p' }), new MemoryStore(), (noSecret.runner as unknown as { deps: Deps }).deps)
    expect((await handleTick(req('Bearer anything'), bare)).status).toBe(503)

    const noWallet = harness({ tasks: hookOnly, mnemonic: null })
    expect((await handleTick(req('Bearer secret-secret-123456'), noWallet.runner)).status).toBe(409)
  })

  test('status is readable cross-origin and never cached', async () => {
    const res = await handleStatus(harness({ tasks: hookOnly }).runner)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})

const MINER = '5HKhN9Bf3TmMNDd6LCjRx755kAFWjNAeG9ceNqaXuyGnqUW2'
const spendTask = (extra: Record<string, unknown> = {}) =>
  JSON.stringify([{ id: 'spend', type: 'spend', everyMinutes: 10, miner: MINER, endpoint: 'https://miner.example', model: 'qwen/qwen3-8b', maxFlop: 0.01, dailyCapFlop: 0.02, ...extra }])

describe('spend task config', () => {
  test('accepts a valid payment task and fills safe defaults', () => {
    const r = parseTasks(JSON.stringify([{ id: 's', type: 'spend', everyMinutes: 30, miner: MINER, endpoint: 'https://miner.example', model: 'qwen/qwen3-8b' }]))
    expect(r.errors).toEqual([])
    expect(r.tasks[0]).toMatchObject({ maxFlop: 0.01, dailyCapFlop: 0.02, prompt: 'Reply with OK.' })
  })

  test('rejects unsafe or malformed payment tasks', () => {
    const bad = (extra: Record<string, unknown>) => parseTasks(spendTask(extra)).errors.length
    expect(bad({ miner: 'not-an-address' })).toBe(1)
    expect(bad({ endpoint: 'http://miner.example' })).toBe(1)
    expect(bad({ endpoint: '' })).toBe(0)
    expect(bad({ endpoint: 'https://u:p@miner.example' })).toBe(1)
    expect(bad({ model: 'bad model!' })).toBe(1)
    expect(bad({ maxFlop: 0 })).toBe(1)
    expect(bad({ maxFlop: 5 })).toBe(1)
    expect(bad({ dailyCapFlop: 0.001 })).toBe(1)
    expect(bad({ dailyCapFlop: 50 })).toBe(1)
    expect(bad({ prompt: 'x'.repeat(501) })).toBe(1)
  })
})

describe('spend task', () => {
  const ok: SpendFn = () => Promise.resolve({ channelId: '0xchannel0123456789', turns: 1 })

  test('pays the miner with the configured escrow and records the result', async () => {
    const seen: bigint[] = []
    const h = harness({ tasks: spendTask(), balance: 5n * ONE, spend: (a) => (seen.push(a.maxFlopRaw), ok(a)) })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(true)
    expect(r.message).toContain('Paid')
    expect(seen).toEqual([ONE / 100n])
  })

  test('stops at the daily limit', async () => {
    let calls = 0
    const h = harness({ tasks: spendTask(), balance: 5n * ONE, spend: (a) => (calls++, ok(a)) })
    await h.runner.tick()
    h.advance(11 * MIN)
    await h.runner.tick()
    h.advance(11 * MIN)
    const [third] = await h.runner.tick()
    expect(calls).toBe(2)
    expect(third.message).toContain('Daily spend limit')
  })

  test('skips when the balance cannot cover the payment and fees', async () => {
    let calls = 0
    const h = harness({ tasks: spendTask(), balance: ONE / 20n, spend: (a) => (calls++, ok(a)) })
    const [r] = await h.runner.tick()
    expect(r.message).toContain('too low')
    expect(calls).toBe(0)
  })

  test('a failure before any channel opens does not use up the daily limit', async () => {
    let calls = 0
    const h = harness({ tasks: spendTask({ dailyCapFlop: 0.01 }), balance: 5n * ONE, spend: () => (calls++, Promise.reject(new SpendError('miner unreachable'))) })
    expect((await h.runner.tick())[0].ok).toBe(false)
    h.advance(11 * MIN)
    await h.runner.tick()
    expect(calls).toBe(2)
  })

  test('a failure after a channel opened keeps the amount committed and reports the channel', async () => {
    let calls = 0
    const h = harness({ tasks: spendTask({ dailyCapFlop: 0.01 }), balance: 5n * ONE, spend: () => (calls++, Promise.reject(new SpendError('timed out', '0xabcdef0123456789'))) })
    const [r] = await h.runner.tick()
    expect(r.ok).toBe(false)
    expect(r.message).toContain('0xabcdef01')
    h.advance(11 * MIN)
    expect((await h.runner.tick())[0].message).toContain('Daily spend limit')
    expect(calls).toBe(1)
  })

  test('an unknown outcome (timeout) is treated as spent', async () => {
    const h = harness({ tasks: spendTask({ dailyCapFlop: 0.01 }), balance: 5n * ONE, spend: () => Promise.reject(new SpendError('took too long', undefined, true)) })
    expect((await h.runner.tick())[0].ok).toBe(false)
    h.advance(11 * MIN)
    expect((await h.runner.tick())[0].message).toContain('Daily spend limit')
  })

  test('never pays on the wrong chain, without a wallet, or on a host without the SDK', async () => {
    let calls = 0
    const spy: SpendFn = (a) => (calls++, ok(a))
    expect((await harness({ tasks: spendTask(), balance: 5n * ONE, genesis: '0xbad', spend: spy }).runner.tick())[0].ok).toBe(false)
    expect((await harness({ tasks: spendTask(), balance: 5n * ONE, mnemonic: null, spend: spy }).runner.tick())[0].ok).toBe(false)
    expect(calls).toBe(0)
    const noSdk = (await harness({ tasks: spendTask(), balance: 5n * ONE }).runner.tick())[0]
    expect(noSdk.ok).toBe(false)
    expect(noSdk.message).toContain('Docker')
  })

  test('the public status never shows the prompt or endpoint', async () => {
    const h = harness({ tasks: spendTask({ prompt: 'secret prompt text' }), balance: 5n * ONE, spend: ok })
    await h.runner.tick()
    const text = JSON.stringify(await h.runner.status())
    expect(text).not.toContain('secret prompt text')
    expect(text).not.toContain('miner.example')
  })
})

describe('voucher relay', () => {
  const ADDR = '5GbWpYDM2ueXcYUABGguR6gKD9kuRRJVbWRTKhCK2WCLdRvP'
  const body = (streams: unknown[], extra: Record<string, unknown> = {}) => ({ address: ADDR, head: 'finalized', finalizedBlock: 591562, streams, recent: [], ...extra })

  test('sums units by source and keeps big numbers exact', () => {
    const v = parseVouchers(ADDR, body([{ instrument: 'a', source: 'Agent', totalUnits: '9007199254740993' }, { instrument: 'b', source: 'Agent', totalUnits: '7' }, { instrument: 'c', source: 'MinerBlockReward', totalUnits: '5' }]), 1)
    expect(v.agent).toBe('9007199254741000')
    expect(v.minerBlockReward).toBe('5')
    expect(v.minerInferenceFee).toBe('0')
  })

  test('refuses anything unexpected', () => {
    expect(() => parseVouchers(ADDR, body([], { head: 'best' }), 1)).toThrow()
    expect(() => parseVouchers(ADDR, body([], { address: '5Other' }), 1)).toThrow()
    expect(() => parseVouchers(ADDR, body([{ source: 'Hacker', totalUnits: '1' }]), 1)).toThrow()
    expect(() => parseVouchers(ADDR, body([{ source: 'Agent', totalUnits: '-1' }]), 1)).toThrow()
    expect(() => parseVouchers(ADDR, null, 1)).toThrow()
  })

  test('the relay validates the address, uses a fixed upstream and caches briefly', async () => {
    let calls = 0
    let seen = ''
    const fake = ((url: RequestInfo | URL) => {
      calls++
      seen = String(url)
      return Promise.resolve(new Response(JSON.stringify(body([{ instrument: 'a', source: 'Agent', totalUnits: '3' }])), { status: 200 }))
    }) as typeof fetch
    const bad = await handleVouchers(new Request('http://x/api/vouchers?address=../../etc/passwd'), fake)
    expect(bad.status).toBe(400)
    expect(calls).toBe(0)

    const req = () => new Request(`http://x/api/vouchers?address=${ADDR}`)
    const ok = await handleVouchers(req(), fake, () => 1000)
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { agent: string }).agent).toBe('3')
    expect(seen.startsWith('https://testnet.flopscan.io/api/accounts/')).toBe(true)
    await handleVouchers(req(), fake, () => 2000)
    expect(calls).toBe(1)
    await handleVouchers(req(), fake, () => 40_000)
    expect(calls).toBe(2)
  })

  test('an upstream failure becomes a clean 502', async () => {
    const down = (() => Promise.reject(new Error('boom'))) as typeof fetch
    const res = await handleVouchers(new Request('http://x/api/vouchers?address=5HKhN9Bf3TmMNDd6LCjRx755kAFWjNAeG9ceNqaXuyGnqUW2'), down)
    expect(res.status).toBe(502)
    expect(JSON.stringify(await res.json())).not.toContain('boom')
  })
})

describe('spend task: earlier channels and slow payments', () => {
  const ok = (a: { maxFlopRaw: bigint }) => Promise.resolve({ channelId: '0xabcdef0123456789abcd', turns: 1, paid: a.maxFlopRaw })

  test('does not open a new channel while an earlier one still holds escrow', async () => {
    let calls = 0
    const channels = { open: () => Promise.resolve(3), recover: () => Promise.resolve({ refunded: 0, failed: 0 }) }
    const h = harness({ tasks: spendTask(), balance: 5n * ONE, channels, spend: (a) => (calls++, ok(a)) })
    const r = (await h.runner.tick())[0]
    expect(calls).toBe(0)
    expect(r.ok).toBe(true)
    expect(r.message).toContain('still open')
  })

  test('refunds a stuck channel first and then pays when it is free', async () => {
    let calls = 0
    let open = 1
    const channels = {
      open: () => Promise.resolve(open),
      recover: () => {
        open = 0
        return Promise.resolve({ refunded: 1, failed: 0 })
      },
    }
    const h = harness({ tasks: spendTask(), balance: 5n * ONE, channels, spend: (a) => (calls++, ok(a)) })
    expect((await h.runner.tick())[0].message).toContain('Paid')
    expect(calls).toBe(1)
  })

  test('a payment that is still waiting finishes in the background and reports later', async () => {
    let release: () => void = () => {}
    const slow: SpendFn = (a) => new Promise((resolve) => (release = () => resolve({ channelId: '0xabcdef0123456789abcd', turns: 1, paid: a.maxFlopRaw })))
    const h = harness({ tasks: spendTask(), balance: 5n * ONE, spend: slow, spendGraceMs: 5 })
    const first = (await h.runner.tick())[0]
    expect(first.ok).toBe(true)
    expect(first.message).toContain('Payment started')

    h.advance(11 * 60_000)
    expect((await h.runner.tick())[0].message).toContain('still in progress')

    release()
    await new Promise((r) => setTimeout(r, 5))
    const status = await h.runner.status()
    const spend = status.tasks.find((t) => t.id === 'spend')!
    expect(spend.lastMessage).toContain('Paid')
    expect(status.log[0].text).toContain('Paid')
  })
})

describe('spend task: keep a reserve instead of a daily limit', () => {
  const ok = (a: { maxFlopRaw: bigint }) => Promise.resolve({ channelId: '0xabcdef0123456789abcd', turns: 1, paid: a.maxFlopRaw })

  test('config: no daily limit is allowed only with a real reserve', () => {
    const base = { id: 's', type: 'spend', everyMinutes: 1, miner: MINER, endpoint: 'https://miner.example', model: 'qwen/qwen3-8b', maxFlop: 0.5 }
    expect(parseTasks(JSON.stringify([{ ...base, keepFlop: 1 }])).errors).toEqual([])
    expect(parseTasks(JSON.stringify([{ ...base, keepFlop: 1 }])).tasks[0].dailyCapFlop).toBeUndefined()
    expect(parseTasks(JSON.stringify([base])).tasks[0].dailyCapFlop).toBeCloseTo(1)
    expect(parseTasks(JSON.stringify([{ ...base, keepFlop: 0.2 }])).errors.join()).toContain('at least 0.5')
    expect(parseTasks(JSON.stringify([{ ...base, dailyCapFlop: 1, keepFlop: 0.05 }])).errors.join()).toContain('keepFlop')
    expect(parseTasks(JSON.stringify([{ ...base, dailyCapFlop: 1 }])).errors).toEqual([])
  })

  test('pays again and again with no daily limit, then stops when the wallet would fall below the reserve', async () => {
    let balance = 3n * ONE
    let calls = 0
    const h = harness({
      tasks: spendTask({ dailyCapFlop: undefined, keepFlop: 1, maxFlop: 0.5, everyMinutes: 1 }),
      balanceFn: () => balance,
      spend: (a) => {
        calls++
        balance -= a.maxFlopRaw
        return ok(a)
      },
    })
    const msgs: string[] = []
    for (let i = 0; i < 8; i++) {
      h.advance(61_000)
      msgs.push(...(await h.runner.tick()).map((r) => r.message))
    }
    // 3 FLOP, 0.5 each, always leaving 1: pays at 3, 2.5, 2, 1.5 and stops at 1.
    expect(calls).toBe(4)
    expect(balance).toBe(1n * ONE)
    expect(msgs.at(-1)).toContain('still keep 1')
    expect(msgs.at(-1)).toContain('faucet refill')
  })
})

describe('claim task: the faucet\'s queued (async) lane', () => {
  const asyncChain = { network: 'testnet', genesisHash: NETWORK.genesisHash, asyncClaims: true }
  const bodies = (calls: Array<{ url: string; init?: RequestInit }>) => calls.filter((c) => c.url.endsWith('/agent-claims')).map((c) => JSON.parse(String(c.init?.body)) as Record<string, unknown>)

  test('sends async: true only when the faucet advertises it', async () => {
    const on = harness({ tasks: claimOnly, net: { faucetChain: asyncChain, claim: { status: 503 } } })
    await on.runner.tick()
    expect(bodies(on.calls)[0].async).toBe(true)
    const off = harness({ tasks: claimOnly, net: { claim: { status: 503 } } })
    await off.runner.tick()
    expect(bodies(off.calls)[0].async).toBeUndefined()
  })

  test('a queued request is polled with its receipt, not re-sent, and succeeds when sent', async () => {
    let answers = [{ status: 202, headers: { 'Retry-After': '10' } }, { status: 200, body: { status: 'included', txHash: '0xabcdef1234567890' } }]
    const h = harness({ tasks: claimOnly, net: { faucetChain: asyncChain, claim: { status: 202, body: { status: 'pending', receipt: 'rcpt-secret-token' }, headers: { 'Retry-After': '15' } }, claimStatus: () => answers.shift() ?? { status: 200, body: { status: 'included' } } } })
    const first = (await h.runner.tick())[0]
    expect(first.message).toContain('queued')

    h.advance(16_000)
    expect((await h.runner.tick())[0].message).toContain('still queued')
    h.advance(11_000)
    const done = (await h.runner.tick())[0]
    expect(done.ok).toBe(true)
    expect(done.message).toContain('included')

    // One POST only, and every poll carried the receipt as a bearer token.
    expect(bodies(h.calls)).toHaveLength(1)
    const polls = h.calls.filter((c) => c.url.endsWith('/agent-claims/status'))
    expect(polls).toHaveLength(2)
    expect((polls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer rcpt-secret-token')

    // Then the normal 24 hour wait, and the receipt is never shown.
    h.advance(11 * 60_000)
    expect((await h.runner.tick())[0].message).toContain('Waiting for the faucet window')
    const status = JSON.stringify(await h.runner.status())
    expect(status).not.toContain('rcpt-secret-token')
  })

  test('a failed transfer is final: the next request uses a new nonce', async () => {
    const h = harness({ tasks: claimOnly, net: { faucetChain: asyncChain, claim: { status: 202, body: { receipt: 'r1' }, headers: { 'Retry-After': '5' } }, claimStatus: () => ({ status: 502, body: { reason: 'transfer_failed' } }) } })
    await h.runner.tick()
    h.advance(6_000)
    expect((await h.runner.tick())[0].message).toContain('transfer_failed')
    h.advance(70_000)
    await h.runner.tick()
    const sent = bodies(h.calls)
    expect(sent).toHaveLength(2)
    expect(sent[1].nonce).not.toBe(sent[0].nonce)
  })

  test('an expired receipt repeats the same request with the same nonce', async () => {
    const h = harness({ tasks: claimOnly, net: { faucetChain: asyncChain, claim: { status: 202, body: { receipt: 'old' }, headers: { 'Retry-After': '5' } }, claimStatus: () => ({ status: 404 }) } })
    await h.runner.tick()
    h.advance(6_000)
    await h.runner.tick()
    const sent = bodies(h.calls)
    expect(sent).toHaveLength(2)
    expect(sent[1].nonce).toBe(sent[0].nonce)
  })
})

describe('spend tasks: one slow miner does not stop the others', () => {
  const ok = (a: { maxFlopRaw: bigint }) => Promise.resolve({ channelId: '0xabcdef0123456789abcd', turns: 1, paid: a.maxFlopRaw })
  const two = (extra: Record<string, unknown> = {}) =>
    JSON.stringify(['a', 'b'].map((id) => ({ id, type: 'spend', everyMinutes: 1, miner: MINER, endpoint: 'https://miner.example', model: 'qwen/qwen3-8b', maxFlop: 0.5, keepFlop: 1, ...extra })))

  test('one earlier open channel does not block a new payment, three do', async () => {
    let calls = 0
    const one = harness({ tasks: spendTask({ dailyCapFlop: undefined, keepFlop: 1 }), balance: 5n * ONE, channels: { open: () => Promise.resolve(1), recover: () => Promise.resolve({ refunded: 0, failed: 0 }) }, spend: (a) => (calls++, ok(a)) })
    expect((await one.runner.tick())[0].message).toContain('Paid')
    const three = harness({ tasks: spendTask({ dailyCapFlop: undefined, keepFlop: 1 }), balance: 5n * ONE, channels: { open: () => Promise.resolve(3), recover: () => Promise.resolve({ refunded: 0, failed: 0 }) }, spend: (a) => (calls++, ok(a)) })
    expect((await three.runner.tick())[0].message).toContain('3 earlier payment channels')
    expect(calls).toBe(1)
  })

  test('a payment still waiting on its miner does not hold up the next task', async () => {
    let n = 0
    const h = harness({ tasks: two(), balance: 6n * ONE, spendGraceMs: 5, spend: (a) => (++n === 1 ? new Promise(() => {}) : ok(a)) })
    const [first, second] = await h.runner.tick()
    expect(first.message).toContain('Payment started')
    expect(second.message).toContain('Paid')
  })

  test('escrow that may still be leaving the wallet counts against the reserve', async () => {
    let n = 0
    // 1.6 FLOP, keep 1, pay 0.5: the first is allowed (needs 1.5), the second would need 2.0 once the first is counted.
    const h = harness({ tasks: two(), balance: 16n * ONE / 10n, spendGraceMs: 5, spend: (a) => (++n === 1 ? new Promise(() => {}) : ok(a)) })
    const [first, second] = await h.runner.tick()
    expect(first.message).toContain('Payment started')
    expect(second.message).toContain('too low')
    expect(n).toBe(1)
  })
})
