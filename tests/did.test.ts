import { describe, expect, test } from 'bun:test'
import { cryptoWaitReady, mnemonicGenerate } from '@polkadot/util-crypto'
import { buildDidDocument, deriveDid, FLOP_CAIP2, flopAgentDid, verifyDidSignature } from '../src/flop/did'
import { FLOP } from '../src/flop/config'

await cryptoWaitReady()
const phrase = mnemonicGenerate(12)

describe('portable DID', () => {
  test('derives a did:key with the Ed25519 multicodec prefix', async () => {
    const d = await deriveDid(phrase)
    expect(d.did).toBe(`did:key:${d.fragment}`)
    expect(d.fragment.startsWith('z6Mk')).toBe(true)
    expect(d.publicKeyHex).toMatch(/^0x[0-9a-f]{64}$/)
  })

  test('is deterministic for a phrase and differs between phrases', async () => {
    const a = await deriveDid(phrase)
    const b = await deriveDid(phrase)
    const c = await deriveDid(mnemonicGenerate(12))
    expect(a.did).toBe(b.did)
    expect(a.did).not.toBe(c.did)
  })

  test('signatures verify only for the signed message and key', async () => {
    const a = await deriveDid(phrase)
    const other = await deriveDid(mnemonicGenerate(12))
    const sig = await a.sign('challenge-123')
    expect(await verifyDidSignature('challenge-123', sig, a.ed25519Address)).toBe(true)
    expect(await verifyDidSignature('challenge-124', sig, a.ed25519Address)).toBe(false)
    expect(await verifyDidSignature('challenge-123', sig, other.ed25519Address)).toBe(false)
    expect(await verifyDidSignature('challenge-123', 'not-a-signature', a.ed25519Address)).toBe(false)
  })

  test('builds a DID document that links the wallet and the onchain DID', async () => {
    const d = await deriveDid(phrase)
    const doc = buildDidDocument(d, '5Wallet', flopAgentDid('0xabc'))
    expect(doc.id).toBe(d.did)
    expect(doc.verificationMethod[0].publicKeyMultibase).toBe(d.fragment)
    expect(doc.authentication).toEqual([`${d.did}#${d.fragment}`])
    expect(doc.alsoKnownAs).toContain(`${FLOP_CAIP2}:5Wallet`)
    expect(doc.alsoKnownAs).toContain('did:flop:agent:0xabc')
  })

  test('CAIP-2 id matches the faucet-published value', () => {
    expect(FLOP_CAIP2).toBe('polkadot:918abd58fb16306b30ef3886514cfaeb')
    expect(FLOP.genesisHash.startsWith('0x918abd58fb16306b30ef3886514cfaeb')).toBe(true)
  })
})
