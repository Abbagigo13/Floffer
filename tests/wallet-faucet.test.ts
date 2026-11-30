import { afterEach, describe, expect, test } from 'bun:test'
import { cryptoWaitReady } from '@polkadot/util-crypto'
import { FLOP } from '../src/flop/config'
import { claimMessage, postAgentClaim } from '../src/flop/faucet'
import { describeTxError } from '../src/flop/tx'
import { createWallet, normalizeAddress, pairFromMnemonic, signText } from '../src/flop/wallet'

await cryptoWaitReady()
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

const mockFetch = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  globalThis.fetch = (() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }))) as unknown as typeof fetch
}

describe('wallet', () => {
  test('creates a wallet with an SS58 prefix-42 address that restores from its phrase', async () => {
    const { wallet, pair } = await createWallet()
    expect(wallet.address.startsWith('5')).toBe(true)
    expect(wallet.mnemonic?.split(' ')).toHaveLength(12)
    const restored = await pairFromMnemonic(wallet.mnemonic!)
    expect(restored.address).toBe(pair.address)
  })

  test('rejects an invalid recovery phrase', async () => {
    await expect(pairFromMnemonic('not a real phrase at all')).rejects.toThrow('not valid')
  })

  test('normalises valid addresses and rejects junk', async () => {
    const { wallet } = await createWallet()
    expect(await normalizeAddress(` ${wallet.address} `)).toBe(wallet.address)
    await expect(normalizeAddress('hello')).rejects.toThrow('valid FLOP')
  })

  test('signatures are 64-byte hex', async () => {
    const { pair } = await createWallet()
    expect(await signText(pair, 'x')).toMatch(/^0x[0-9a-f]{128}$/)
  })
})

describe('faucet claim', () => {
  test('claim message follows the published format', () => {
    expect(claimMessage('5Abc', '1700000000000')).toBe(`flop-faucet-agent/v1|${FLOP.genesisHash}|5Abc|1700000000000`)
  })

  test('success returns the transaction hash', async () => {
    mockFetch(200, { txHash: '0xabc' })
    const r = await postAgentClaim('5Abc', '1', '0x00')
    expect(r.ok).toBe(true)
    expect(r.txHash).toBe('0xabc')
    expect(r.retrySameNonce).toBe(false)
  })

  test('refusals expose the reason and retry time and never reuse the nonce', async () => {
    mockFetch(429, { error: 'daily cap full', reason: 'daily_cap', retryAfterSeconds: 120 })
    const r = await postAgentClaim('5Abc', '1', '0x00')
    expect(r.ok).toBe(false)
    expect(r.reason).toBe('daily_cap')
    expect(r.retryAfterSeconds).toBe(120)
    expect(r.retrySameNonce).toBe(false)
  })

  test('falls back to the Retry-After header', async () => {
    mockFetch(429, { error: 'slow down' }, { 'Retry-After': '90' })
    expect((await postAgentClaim('5Abc', '1', '0x00')).retryAfterSeconds).toBe(90)
  })

  test('a busy faucet (5xx) asks to retry with the same nonce', async () => {
    mockFetch(503, { error: 'Faucet busy; retry with the same nonce' })
    expect((await postAgentClaim('5Abc', '1', '0x00')).retrySameNonce).toBe(true)
  })

  test('a network failure asks to retry with the same nonce', async () => {
    globalThis.fetch = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch
    const r = await postAgentClaim('5Abc', '1', '0x00')
    expect(r.status).toBe(0)
    expect(r.retrySameNonce).toBe(true)
  })
})

describe('transaction errors', () => {
  test('translates common chain errors', () => {
    expect(describeTxError('agentIdentity.InsufficientStake')).toContain('stake')
    expect(describeTxError('agentIdentity.AgentAlreadyRegistered')).toContain('already')
    expect(describeTxError('1010: Invalid Transaction: Inability to pay some fees')).toContain('Not enough FLOP')
    expect(describeTxError('something else')).toBe('something else')
  })
})
