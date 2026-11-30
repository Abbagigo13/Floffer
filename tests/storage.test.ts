import { beforeEach, describe, expect, test } from 'bun:test'

// Minimal in-memory localStorage for the test runtime.
class MemoryStorage {
  private map = new Map<string, string>()
  get length() {
    return this.map.size
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.map.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v))
  }
  removeItem(k: string) {
    this.map.delete(k)
  }
  clear() {
    this.map.clear()
  }
}
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true })

const { appKeys, buildBackup, restoreBackup, resetAll, lsRead, lsWrite, STORAGE_PREFIX } = await import('../src/flop/storage')

const WALLET = `${STORAGE_PREFIX}wallet-v1`
const PHRASE = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk'

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(WALLET, JSON.stringify({ address: '5Test', mnemonic: PHRASE }))
  localStorage.setItem(`${STORAGE_PREFIX}log-v1`, '[]')
  localStorage.setItem('unrelated-key', 'keep me')
})

describe('storage', () => {
  test('only lists keys owned by this app', () => {
    expect(appKeys()).toEqual([`${STORAGE_PREFIX}log-v1`, WALLET])
  })

  test('lsRead falls back on missing or corrupt values', () => {
    expect(lsRead('flop-agent-missing', 7)).toBe(7)
    localStorage.setItem('flop-agent-bad', '{not json')
    expect(lsRead('flop-agent-bad', 'fallback')).toBe('fallback')
    lsWrite('flop-agent-x', { a: 1 })
    expect(lsRead('flop-agent-x', null)).toEqual({ a: 1 })
  })

  test('backup can include or strip the recovery phrase', () => {
    const withPhrase = buildBackup(true)
    expect(withPhrase.includesRecoveryPhrase).toBe(true)
    expect(withPhrase.data[WALLET]).toContain(PHRASE)

    const stripped = buildBackup(false)
    expect(stripped.data[WALLET]).not.toContain(PHRASE)
    expect(JSON.parse(stripped.data[WALLET])).toEqual({ address: '5Test' })
  })

  test('backup never includes keys the app does not own', () => {
    expect(JSON.stringify(buildBackup(true))).not.toContain('keep me')
  })

  test('restore round-trips a backup', () => {
    const text = JSON.stringify(buildBackup(true))
    localStorage.clear()
    expect(restoreBackup(text)).toBe(2)
    expect(localStorage.getItem(WALLET)).toContain(PHRASE)
  })

  test('restore rejects foreign, malformed, newer and empty files', () => {
    expect(() => restoreBackup('nope')).toThrow('valid JSON')
    expect(() => restoreBackup('{"app":"other","data":{}}')).toThrow('not an Agent Console backup')
    expect(() => restoreBackup(JSON.stringify({ app: 'flop-agent-console', version: 99, data: { [WALLET]: '{}' } }))).toThrow('newer version')
    expect(() => restoreBackup(JSON.stringify({ app: 'flop-agent-console', version: 1, data: {} }))).toThrow('empty')
  })

  test('restore ignores keys outside the app prefix', () => {
    const text = JSON.stringify({ app: 'flop-agent-console', version: 1, data: { evil: 'x', [`${STORAGE_PREFIX}ok`]: '1' } })
    expect(restoreBackup(text)).toBe(1)
    expect(localStorage.getItem('evil')).toBeNull()
  })

  test('resetAll erases only the app keys', () => {
    resetAll()
    expect(appKeys()).toEqual([])
    expect(localStorage.getItem('unrelated-key')).toBe('keep me')
  })
})
