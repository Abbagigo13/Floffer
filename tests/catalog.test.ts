import { describe, expect, test } from 'bun:test'
import { isSafeOrigin, pickFromCatalog } from '../server/catalog'
import { parseTasks } from '../server/config'

const A = '5FkEZn3AVi7GMmD9qXqofzhWcjKHhbm2HBqHL3mZBKAbyu5M'
const B = '5Da5gFFy5AuLjRVGX4wm3hq23Rx5yXvbuGXnTVrcjpStfQxD'

describe('catalog origins', () => {
  test('accepts a plain https host, with or without a normal port', () => {
    expect(isSafeOrigin('https://edge-15.f.tensormesh.app')).toBe(true)
    expect(isSafeOrigin('https://m01-flop.quantnode.xyz:8443')).toBe(true)
    expect(isSafeOrigin('https://flop.leccaventures.com/')).toBe(true)
  })

  test('refuses anything that could point back into a private network or smuggle in more', () => {
    for (const bad of [
      'http://miner.example.com',
      'https://localhost',
      'https://127.0.0.1',
      'https://10.0.0.5:8443',
      'https://169.254.169.254',
      'https://[::1]',
      'https://miner',
      'https://printer.local',
      'https://svc.internal',
      'https://user:pass@miner.example.org',
      'https://miner.example.org/path',
      'https://miner.example.org?x=1',
      'https://miner.example.org:22',
      'ftp://miner.example.org',
      'not a url',
      '',
      42,
      null,
    ]) {
      expect(isSafeOrigin(bad)).toBe(false)
    }
  })
})

describe('asking the catalog', () => {
  const reply = (body: unknown, status = 200) => (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch

  test('returns the pick then the fallbacks, de-duplicated, with only safe origins', async () => {
    const f = reply({
      pick: { account: A, origin: 'https://edge.example.org/' },
      fallbacks: [
        { account: B, origin: 'https://s1.example.org:8443' },
        { account: A, origin: 'https://dup.example.org' },
        { account: 'short', origin: 'https://x.example.org' },
        { account: B.replace('5D', '5E'), origin: 'http://insecure.example.org' },
      ],
    })
    expect(await pickFromCatalog(f, 'qwen/qwen3-14b', 5n * 10n ** 17n)).toEqual([
      { account: A, origin: 'https://edge.example.org' },
      { account: B, origin: 'https://s1.example.org:8443' },
    ])
  })

  test('asks for at most 10 miners and passes the payment size as the budget', async () => {
    let url = ''
    const f = ((input: RequestInfo | URL) => {
      url = String(input)
      return Promise.resolve(new Response(JSON.stringify({ pick: null, fallbacks: [] })))
    }) as typeof fetch
    expect(await pickFromCatalog(f, 'qwen/qwen3-14b', 123n, 50)).toEqual([])
    const q = new URL(url).searchParams
    expect(q.get('n')).toBe('10')
    expect(q.get('max_escrow')).toBe('123')
    expect(q.get('model')).toBe('qwen/qwen3-14b')
  })

  test('an outage or odd answer is a clean error or an empty list', async () => {
    await expect(pickFromCatalog(reply({ error: 'x' }, 500), 'm', 1n)).rejects.toThrow('unavailable')
    expect(await pickFromCatalog(reply('nonsense'), 'm', 1n)).toEqual([])
  })
})

describe('catalog source in the task settings', () => {
  const base = { id: 'spend', type: 'spend', everyMinutes: 1, model: 'qwen/qwen3-14b', maxFlop: 0.5, keepFlop: 1 }

  test('works without a miner or endpoint', () => {
    const r = parseTasks(JSON.stringify([{ ...base, source: 'catalog' }]))
    expect(r.errors).toEqual([])
    expect(r.tasks[0].source).toBe('catalog')
  })

  test('refuses a named miner or an unknown source', () => {
    expect(parseTasks(JSON.stringify([{ ...base, source: 'catalog', miner: A }])).errors.join()).toContain('leave miner and endpoint out')
    expect(parseTasks(JSON.stringify([{ ...base, source: 'somewhere' }])).errors.join()).toContain('catalog')
  })
})
