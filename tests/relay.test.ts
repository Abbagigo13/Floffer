import { orderCandidates, type RelayRoute } from '../server/relay'
import { afterEach, describe, expect, test } from 'bun:test'
import { affordabilityProblem, classifySdkError, cooldownFor, idToHex, isMinerSpecific } from '../server/spend'
import { RELAY_ORIGIN, listRoutes, pickRoute, startForwarder, type Forwarder } from '../server/relay'

const MINER = '5EcftwcUExTmYBB7F7JF2tqiTXhaxmcq6HKogjMRd42S5cvx'
const NOW = 1_800_000_000_000
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })

describe('relay routes', () => {
  test('keeps only well-formed, unexpired routes', async () => {
    const fake = (() =>
      Promise.resolve(
        json({
          data: [
            { model: 'qwen/qwen3-4b', miner: MINER, enclaveKey: '0xaa', expiresAt: NOW + 1000 },
            { model: 'qwen/qwen3-4b', miner: MINER, expiresAt: NOW - 1 },
            { model: 'qwen/qwen3-4b', miner: 'not-an-address', expiresAt: NOW + 1000 },
            { model: 5, miner: MINER, expiresAt: NOW + 1000 },
            null,
          ],
        }),
      )) as unknown as typeof fetch
    const routes = await listRoutes(fake, NOW)
    expect(routes).toEqual([{ model: 'qwen/qwen3-4b', miner: MINER, expiresAt: NOW + 1000, minEscrow: 0n }])
    expect(pickRoute(routes, 'qwen/qwen3-4b', MINER)).not.toBeNull()
    expect(pickRoute(routes, 'qwen/qwen3-8b', MINER)).toBeNull()
    expect(pickRoute(routes, 'qwen/qwen3-4b', '5Other')).toBeNull()
  })

  test('fails cleanly on an outage or odd data', async () => {
    await expect(listRoutes((() => Promise.resolve(json({}, 503))) as unknown as typeof fetch, NOW)).rejects.toThrow('unavailable')
    await expect(listRoutes((() => Promise.resolve(json({ data: 'x' }))) as unknown as typeof fetch, NOW)).rejects.toThrow('unexpected')
  })
})

describe('session forwarder', () => {
  let fwd: Forwarder | null = null
  afterEach(async () => {
    await fwd?.close()
    fwd = null
  })

  test('forwards one miner and one path shape, keeping the signed headers', async () => {
    const seen: Array<{ url: string; method?: string; headers: Headers; body?: string }> = []
    const upstream = ((url: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(url), method: init?.method, headers: new Headers(init?.headers), body: init?.body ? new TextDecoder().decode(init.body as Uint8Array) : undefined })
      return Promise.resolve(new Response('{"ok":true}', { status: 401, headers: { 'content-type': 'application/json', 'x-flop-session-challenge': 'abc', 'set-cookie': 'nope=1', 'x-other': 'drop' } }))
    }) as unknown as typeof fetch
    fwd = await startForwarder(MINER, upstream)
    expect(fwd.url.startsWith('http://127.0.0.1:')).toBe(true)

    const res = await fetch(`${fwd.url}/session/turn`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-flop-sig': 's1', cookie: 'secret=1', origin: 'https://evil.example' }, body: '{"a":1}' })
    expect(res.status).toBe(401)
    expect(res.headers.get('x-flop-session-challenge')).toBe('abc')
    expect(res.headers.get('x-other')).toBeNull()
    expect(res.headers.get('set-cookie')).toBeNull()

    expect(seen[0].url).toBe(`${RELAY_ORIGIN}/api/miner-session/${MINER}/session/turn`)
    expect(seen[0].method).toBe('POST')
    expect(seen[0].body).toBe('{"a":1}')
    expect(seen[0].headers.get('x-flop-sig')).toBe('s1')
    expect(seen[0].headers.get('cookie')).toBeNull()
    expect(seen[0].headers.get('origin')).toBeNull()
  })

  test('refuses other paths and methods without contacting the relay', async () => {
    let calls = 0
    fwd = await startForwarder(MINER, (() => (calls++, Promise.resolve(json({})))) as unknown as typeof fetch)
    for (const path of ['/', '/other', '/session/', '/session/a/b', '/session/UPPER', '/api/miner-session/x/session/info']) {
      expect((await fetch(`${fwd.url}${path}`)).status).toBe(404)
    }
    expect((await fetch(`${fwd.url}/session/info`, { method: 'DELETE' })).status).toBe(404)
    expect(calls).toBe(0)
  })

  test('reports a relay failure as 502 and rejects bad miner addresses', async () => {
    fwd = await startForwarder(MINER, (() => Promise.reject(new Error('down'))) as unknown as typeof fetch)
    expect((await fetch(`${fwd.url}/session/info`)).status).toBe(502)
    await expect(startForwarder('../../evil', fetch)).rejects.toThrow()
  })
})

describe('payment error classification', () => {
  const CH = '0x778ebbec2fd5842c1ff93eb5327e40b928054df11245f34a5339b3ec71a729c1'

  test('an SDK message that names a channel counts as an opened channel', () => {
    const c = classifySdkError(new Error(`offer open outcome unknown; reconcile this channel at finality before retrying (channel ${CH})`))
    expect(c.channelId).toBe(CH)
    expect(c.uncertain).toBe(true)
  })

  test('an error property wins, and unknown outcomes are uncertain even without an id', () => {
    expect(classifySdkError(Object.assign(new Error('x'), { channelId: '0xabc' })).channelId).toBe('0xabc')
    expect(classifySdkError(new Error('the result is unknown, outcome unknown')).uncertain).toBe(true)
  })

  test('a plain pre-open failure is certain and releases the amount', () => {
    const c = classifySdkError(new Error('miner /session/info → 502'))
    expect(c).toEqual({ message: 'miner /session/info → 502', channelId: undefined, uncertain: false })
    expect(classifySdkError('weird').uncertain).toBe(false)
  })
})

describe('fee affordability and rejected submissions', () => {
  const ONE = 10n ** 18n

  test('stops before submitting when the fee plus payment exceed the balance', () => {
    const msg = affordabilityProblem(ONE, ONE / 100n, (645n * ONE) / 100n)
    expect(msg).toContain('6.45')
    expect(msg).toContain('Nothing was submitted')
    expect(affordabilityProblem(10n * ONE, ONE / 100n, (645n * ONE) / 100n)).toBeNull()
  })

  test('keeps a 20 percent margin over the quoted fee', () => {
    const fee = 5n * ONE
    expect(affordabilityProblem(6n * ONE, 0n, fee)).toBeNull()
    expect(affordabilityProblem(6n * ONE - 1n, 0n, fee)).not.toBeNull()
  })

  test('a node rejection for fees is certain: nothing was submitted, so the amount is released', () => {
    const e = Object.assign(new Error('open submission outcome unknown; retain the original intent and reconcile before retrying'), {
      channelId: '0x6fde230e2eca2b24afa94b674c679b1668b843bcc48686644b168b1fb28',
      cause: new Error('1010: Invalid Transaction: Inability to pay some fees , e.g. account balance too low'),
    })
    const c = classifySdkError(e)
    expect(c.uncertain).toBe(false)
    expect(c.channelId).toBeUndefined()
    expect(c.message).toContain('Nothing was submitted')
  })

  test('without that cause an unknown outcome still counts as spent', () => {
    const e = Object.assign(new Error('open submission outcome unknown (channel 0xabcdef0123456789abcd)'), { cause: new Error('connection reset') })
    expect(classifySdkError(e).uncertain).toBe(true)
  })
})

describe('channel ids', () => {
  test('bytes become the 0x hex string the explorer shows, strings pass through', () => {
    expect(idToHex(Uint8Array.from([0x84, 0x6f, 0xa3, 0x00]))).toBe('0x846fa300')
    expect(idToHex('0xabc')).toBe('0xabc')
  })
})

describe('picking a relay miner', () => {
  const route = (miner: string, model: string, min: number): RelayRoute => ({ model, miner, expiresAt: 9e15, minEscrow: BigInt(Math.round(min * 1e18)) })
  const routes = [route('5A', 'qwen/qwen3-4b', 0.01), route('5B', 'qwen/qwen3-4b', 0.8), route('5C', 'qwen/qwen3-14b', 0.01), route('5D', 'qwen/qwen3-4b', 0.5)]
  const keep = <T,>(items: T[]) => items
  const base = { model: 'qwen/qwen3-4b', maxFlopRaw: 5n * 10n ** 17n, cooldowns: new Map<string, number>(), now: 1000, shuffle: keep }

  test('keeps only miners for the model whose minimum deposit fits the payment', () => {
    expect(orderCandidates(routes, base).map((r) => r.miner)).toEqual(['5A', '5D'])
  })

  test('skips miners that failed recently until their cooldown ends', () => {
    const cooldowns = new Map([['5A', 2000]])
    expect(orderCandidates(routes, { ...base, cooldowns }).map((r) => r.miner)).toEqual(['5D'])
    expect(orderCandidates(routes, { ...base, cooldowns, now: 2000 }).map((r) => r.miner)).toEqual(['5A', '5D'])
  })

  test('a named miner is the only candidate, and only when it is eligible', () => {
    expect(orderCandidates(routes, { ...base, preferred: '5D' }).map((r) => r.miner)).toEqual(['5D'])
    expect(orderCandidates(routes, { ...base, preferred: '5B' })).toEqual([])
  })

  test('only miner-specific failures move on to the next miner', () => {
    expect(isMinerSpecific('computeChannel.MinerCapacityFullyReserved: D-0542: the miner\'s live capacity')).toBe(true)
    expect(isMinerSpecific('Opening a payment channel costs about 2 FLOP in network fees right now')).toBe(false)
    expect(isMinerSpecific('This signer cannot send transactions')).toBe(false)
  })
})

describe('how long to leave a miner alone', () => {
  test('capacity refusals are rechecked soon, missing offers a little later, anything else after half an hour', () => {
    expect(cooldownFor('Miner 5EyJ7VAw… is at full capacity (1 of 1 reserved). Nothing was submitted')).toBe(2 * 60_000)
    expect(cooldownFor("computeChannel.MinerCapacityFullyReserved: D-0542: the miner's live capacity")).toBe(2 * 60_000)
    expect(cooldownFor('no live signed offer matches the miner, model, escrow and duration; No channel was submitted')).toBe(5 * 60_000)
    expect(cooldownFor('something else')).toBe(30 * 60_000)
  })

  test('a miner without a live offer is a miner-specific failure, so the runner moves on without opening anything', () => {
    expect(isMinerSpecific('no live signed offer matches the miner, model, escrow and duration; No channel was submitted')).toBe(true)
  })
})
