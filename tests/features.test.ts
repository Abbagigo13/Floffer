import './_shim'
import { beforeEach, describe, expect, test } from 'bun:test'
import { appendPoint, buildSeries, loadHistory, MAX_POINTS, valueAt } from '../src/flop/history'
import { buildMinerIndex, formatPrice, parseModels, pricePer1M, priceRange } from '../src/flop/market'
import { DEFAULT_PREFS, shouldNotify, shouldUseDesktop } from '../src/flop/notify'
import { buildTasksJson, normalizeRunnerUrl } from '../src/flop/runner'

const ONE = 10n ** 18n
const HOUR = 3_600_000

beforeEach(() => localStorage.clear())

describe('notifications', () => {
  test('respects the per-kind switches', () => {
    expect(shouldNotify(DEFAULT_PREFS, 'claim')).toBe(true)
    expect(shouldNotify({ ...DEFAULT_PREFS, claims: false }, 'claim')).toBe(false)
    expect(shouldNotify({ ...DEFAULT_PREFS, balance: false }, 'balance')).toBe(false)
    expect(shouldNotify({ ...DEFAULT_PREFS, balance: false }, 'claim')).toBe(true)
  })

  test('system notifications need opt-in, permission, and (by default) a hidden tab', () => {
    const on = { ...DEFAULT_PREFS, desktop: true }
    expect(shouldUseDesktop(DEFAULT_PREFS, 'granted', true)).toBe(false)
    expect(shouldUseDesktop(on, 'default', true)).toBe(false)
    expect(shouldUseDesktop(on, 'denied', true)).toBe(false)
    expect(shouldUseDesktop(on, 'unsupported', true)).toBe(false)
    expect(shouldUseDesktop(on, 'granted', false)).toBe(false)
    expect(shouldUseDesktop(on, 'granted', true)).toBe(true)
    expect(shouldUseDesktop({ ...on, backgroundOnly: false }, 'granted', false)).toBe(true)
  })
})

describe('balance history', () => {
  test('records only when the balance changes', () => {
    expect(appendPoint('5A', ONE, 1000)).toBe(true)
    expect(appendPoint('5A', ONE, 2000)).toBe(false)
    expect(appendPoint('5A', 2n * ONE, 3000)).toBe(true)
    expect(loadHistory('5A').map((p) => p.free)).toEqual([ONE.toString(), (2n * ONE).toString()])
  })

  test('keeps wallets separate and caps the stored length', () => {
    appendPoint('5A', ONE, 1)
    appendPoint('5B', 5n * ONE, 1)
    expect(loadHistory('5B')).toHaveLength(1)
    for (let i = 0; i < MAX_POINTS + 25; i++) appendPoint('5C', BigInt(i + 1) * ONE, i)
    expect(loadHistory('5C')).toHaveLength(MAX_POINTS)
  })

  test('ignores corrupt stored data', () => {
    localStorage.setItem('flop-agent-balhist-v1-5X', '{"nope":true}')
    expect(loadHistory('5X')).toEqual([])
  })

  test('builds a step series that holds each balance until the next change', () => {
    const now = 10 * HOUR
    const points = [
      { t: 1 * HOUR, free: (1n * ONE).toString() },
      { t: 4 * HOUR, free: (3n * ONE).toString() },
    ]
    const all = buildSeries(points, now, null)
    expect(all[0]).toEqual({ t: 1 * HOUR, v: 1 })
    expect(all[all.length - 1]).toEqual({ t: now, v: 3 })
    expect(valueAt(all, 2 * HOUR)).toBe(1)
    expect(valueAt(all, 5 * HOUR)).toBe(3)
  })

  test('a window starting after a change begins at the balance held at that time', () => {
    const now = 10 * HOUR
    const points = [
      { t: 1 * HOUR, free: (1n * ONE).toString() },
      { t: 4 * HOUR, free: (3n * ONE).toString() },
    ]
    const last2h = buildSeries(points, now, 2 * HOUR)
    expect(last2h[0]).toEqual({ t: 8 * HOUR, v: 3 })
    expect(last2h).toHaveLength(2)
    expect(buildSeries([], now, null)).toEqual([])
  })
})

describe('market', () => {
  const payload = {
    data: [
      {
        id: 'qwen/qwen3-4b',
        name: 'Qwen3-4B',
        context_length: 40960,
        'x-flop': {
          capacity_tpm: 1000,
          model_hash: '0xabc',
          price_sources: [
            { miner_address: '5Cheap', flop_per_gn: '0.00000002', gn_per_prompt_token: '4', gn_per_completion_token: '4' },
            { miner_address: '5Pricey', flop_per_gn: '0.00000002', gn_per_prompt_token: '30', gn_per_completion_token: '30' },
            { nope: true },
          ],
        },
      },
      { id: 'qwen/qwen3-8b', name: 'Qwen3-8B', 'x-flop': { price_sources: [{ miner_address: '5Cheap', flop_per_gn: '0.00000002', gn_per_prompt_token: '16', gn_per_completion_token: '16' }] } },
      { name: 'no id, dropped' },
    ],
  }

  test('parses the gateway list and tolerates missing fields', () => {
    const models = parseModels(payload)
    expect(models.map((m) => m.id)).toEqual(['qwen/qwen3-4b', 'qwen/qwen3-8b'])
    expect(models[0].offers).toHaveLength(2)
    expect(models[1].contextLength).toBe(0)
    expect(parseModels(null)).toEqual([])
    expect(parseModels({ data: 'x' })).toEqual([])
  })

  test('prices are FLOP per million tokens', () => {
    const [m] = parseModels(payload)
    expect(pricePer1M(m.offers[0])).toBeCloseTo(0.08, 6)
    expect(pricePer1M(m.offers[1])).toBeCloseTo(0.6, 6)
    expect(priceRange(m)).toEqual({ min: pricePer1M(m.offers[0]), max: pricePer1M(m.offers[1]) })
    expect(formatPrice(0.08)).toBe('0.080')
    expect(formatPrice(0.6)).toBe('0.60')
    expect(formatPrice(12.345)).toBe('12.35')
  })

  test('indexes miners across models', () => {
    const miners = buildMinerIndex(parseModels(payload))
    const cheap = miners.find((m) => m.address === '5Cheap')!
    expect(cheap.models.map((x) => x.id).sort()).toEqual(['qwen/qwen3-4b', 'qwen/qwen3-8b'])
    expect(cheap.cheapest).toBeCloseTo(0.08, 6)
    expect(miners).toHaveLength(2)
  })
})

describe('runner client helpers', () => {
  test('runner addresses must be https, or http on localhost', () => {
    expect(normalizeRunnerUrl('')).toBe('')
    expect(normalizeRunnerUrl(' https://my-runner.onrender.com/ ')).toBe('https://my-runner.onrender.com')
    expect(normalizeRunnerUrl('http://localhost:3001')).toBe('http://localhost:3001')
    expect(normalizeRunnerUrl('http://example.com')).toBeNull()
    expect(normalizeRunnerUrl('https://user:pw@example.com')).toBeNull()
    expect(normalizeRunnerUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeRunnerUrl('not a url')).toBeNull()
  })

  test('builds a payment task and enforces the spending limits', () => {
    const base = { claim: { enabled: false, everyMinutes: 60, belowFlop: 10 }, webhook: { enabled: false, everyMinutes: 15, url: '' } }
    const spend = { enabled: true, everyMinutes: 60, miner: '5HKhN9Bf3TmMNDd6LCjRx755kAFWjNAeG9ceNqaXuyGnqUW2', endpoint: 'https://miner.example', model: 'qwen/qwen3-8b', maxFlop: 0.01, dailyCapFlop: 0.02 }
    const ok = buildTasksJson({ ...base, spend })
    expect(ok.problems).toEqual([])
    expect(JSON.parse(ok.json)[0]).toMatchObject({ id: 'spend', type: 'spend', maxFlop: 0.01, dailyCapFlop: 0.02 })
    const relay = buildTasksJson({ ...base, spend: { ...spend, endpoint: '' } })
    expect(relay.problems).toEqual([])
    expect(JSON.parse(relay.json)[0]).not.toHaveProperty('endpoint')
    for (const bad of [{ miner: 'nope' }, { endpoint: 'http://miner.example' }, { model: 'a b' }, { maxFlop: 2 }, { maxFlop: 0 }, { dailyCapFlop: 0.001 }, { dailyCapFlop: 9 }]) {
      expect(buildTasksJson({ ...base, spend: { ...spend, ...bad } }).problems.length).toBeGreaterThan(0)
    }
  })

  test('builds RUNNER_TASKS from the form and reports problems', () => {
    const ok = buildTasksJson({ claim: { enabled: true, everyMinutes: 60, belowFlop: 10 }, webhook: { enabled: true, everyMinutes: 15, url: 'https://agent.example/hook' } })
    expect(ok.problems).toEqual([])
    expect(JSON.parse(ok.json)).toEqual([
      { id: 'claim', type: 'claim', everyMinutes: 60, claimBelowFlop: 10 },
      { id: 'agent', type: 'webhook', everyMinutes: 15, url: 'https://agent.example/hook' },
    ])
    expect(buildTasksJson({ claim: { enabled: false, everyMinutes: 60, belowFlop: 10 }, webhook: { enabled: false, everyMinutes: 15, url: '' } }).problems).toHaveLength(1)
    expect(buildTasksJson({ claim: { enabled: true, everyMinutes: 0, belowFlop: 10 }, webhook: { enabled: true, everyMinutes: 15, url: 'http://bad.example' } }).problems).toHaveLength(2)
  })
})
