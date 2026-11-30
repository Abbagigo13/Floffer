import { FLOP } from './config'

/** CAIP-2 chain id for FLOP Testnet, as published by the faucet's /chain endpoint. */
export const FLOP_CAIP2 = `polkadot:${FLOP.genesisHash.slice(2, 34)}`

export interface PortableDid {
  did: string
  fragment: string
  publicKeyHex: string
  /** The Ed25519 key as a FLOP SS58 address (what agent chat bots recognise). */
  ed25519Address: string
}

export interface DidSigner extends PortableDid {
  sign(message: string): Promise<string>
}

/**
 * Derive a did:key (Ed25519) from the wallet's recovery phrase. Same phrase, different key type,
 * so there is nothing extra to back up.
 */
export async function deriveDid(mnemonic: string): Promise<DidSigner> {
  const [{ Keyring }, util] = await Promise.all([import('@polkadot/keyring'), import('@polkadot/util-crypto')])
  await util.cryptoWaitReady()
  const pair = new Keyring({ type: 'ed25519', ss58Format: FLOP.ss58Format }).addFromMnemonic(mnemonic)
  const { u8aToHex, stringToU8a } = await import('@polkadot/util')

  // multicodec ed25519-pub (0xed) as an unsigned varint is 0xed 0x01
  const prefixed = new Uint8Array(2 + pair.publicKey.length)
  prefixed.set([0xed, 0x01])
  prefixed.set(pair.publicKey, 2)
  const fragment = util.base58Encode(prefixed, true)
  return {
    did: `did:key:${fragment}`,
    fragment,
    publicKeyHex: u8aToHex(pair.publicKey),
    ed25519Address: pair.address,
    sign: (message: string) => Promise.resolve(u8aToHex(pair.sign(stringToU8a(message)))),
  }
}

export async function verifyDidSignature(message: string, signatureHex: string, ed25519Address: string): Promise<boolean> {
  const [{ signatureVerify }, { stringToU8a }] = await Promise.all([import('@polkadot/util-crypto'), import('@polkadot/util')])
  try {
    return signatureVerify(stringToU8a(message), signatureHex.trim(), ed25519Address).isValid
  } catch {
    return false
  }
}

export function buildDidDocument(d: PortableDid, walletAddress: string, flopAgentDid?: string) {
  const keyId = `${d.did}#${d.fragment}`
  return {
    '@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/suites/ed25519-2020/v1'],
    id: d.did,
    alsoKnownAs: [`${FLOP_CAIP2}:${walletAddress}`, ...(flopAgentDid ? [flopAgentDid] : [])],
    verificationMethod: [{ id: keyId, type: 'Ed25519VerificationKey2020', controller: d.did, publicKeyMultibase: d.fragment }],
    authentication: [keyId],
    assertionMethod: [keyId],
  }
}

export const flopAgentDid = (agentId: string) => `did:flop:agent:${agentId}`
