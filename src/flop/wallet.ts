import type { KeyringPair } from '@polkadot/keyring/types'
import { FLOP } from './config'

const WALLET_KEY = 'flop-agent-wallet-v1'

/** Stored in this browser only. Test wallets only: FLOP Testnet tokens have no value. */
export interface StoredWallet {
  address: string
  /** Present for a signing wallet, absent for a watch-only address. */
  mnemonic?: string
}

export function loadWallet(): StoredWallet | null {
  try {
    const raw = localStorage.getItem(WALLET_KEY)
    return raw ? (JSON.parse(raw) as StoredWallet) : null
  } catch {
    return null
  }
}

export function saveWallet(w: StoredWallet | null) {
  if (w) localStorage.setItem(WALLET_KEY, JSON.stringify(w))
  else localStorage.removeItem(WALLET_KEY)
}

async function keyring() {
  const [{ Keyring }, { cryptoWaitReady }] = await Promise.all([import('@polkadot/keyring'), import('@polkadot/util-crypto')])
  await cryptoWaitReady()
  return new Keyring({ type: 'sr25519', ss58Format: FLOP.ss58Format })
}

export async function createWallet(): Promise<{ wallet: StoredWallet; pair: KeyringPair }> {
  const { mnemonicGenerate } = await import('@polkadot/util-crypto')
  const mnemonic = mnemonicGenerate(12)
  const pair = (await keyring()).addFromMnemonic(mnemonic)
  return { wallet: { address: pair.address, mnemonic }, pair }
}

export async function pairFromMnemonic(mnemonic: string): Promise<KeyringPair> {
  const { mnemonicValidate } = await import('@polkadot/util-crypto')
  const clean = mnemonic.trim().split(/\s+/).join(' ')
  await (await import('@polkadot/util-crypto')).cryptoWaitReady()
  if (!mnemonicValidate(clean)) throw new Error('That recovery phrase is not valid')
  return (await keyring()).addFromMnemonic(clean)
}

/** Validate and normalise any SS58 address to the FLOP prefix (42). */
export async function normalizeAddress(input: string): Promise<string> {
  const { decodeAddress, encodeAddress } = await import('@polkadot/util-crypto')
  try {
    return encodeAddress(decodeAddress(input.trim()), FLOP.ss58Format)
  } catch {
    throw new Error('That is not a valid FLOP (SS58) address')
  }
}

export async function signText(pair: KeyringPair, text: string): Promise<string> {
  const { stringToU8a, u8aToHex } = await import('@polkadot/util')
  return u8aToHex(pair.sign(stringToU8a(text)))
}
