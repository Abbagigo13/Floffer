import { NETWORK } from './flop.js'

export interface ChainClient {
  /** The raw polkadot-js API, for SDK calls that need it. */
  rawApi(): Promise<import('@polkadot/api').ApiPromise>
  genesisHash(): Promise<string>
  freeBalance(address: string): Promise<bigint>
  heads(): Promise<{ best: number; finalized: number }>
  close(): Promise<void>
}

export interface Signer {
  address: string
  sign(message: string): Promise<string>
  /** The signing key, for sending transactions. Never serialise or log it. */
  pair?: import('@polkadot/keyring/types').KeyringPair
}

type Api = import('@polkadot/api').ApiPromise

/** Real chain access through the public RPC. Connects lazily and reuses the connection. */
export function createChainClient(rpc: string = NETWORK.rpcWs): ChainClient {
  let apiPromise: Promise<Api> | null = null
  const api = (): Promise<Api> => {
    apiPromise ??= (async () => {
      const { ApiPromise, WsProvider } = await import('@polkadot/api')
      return ApiPromise.create({ provider: new WsProvider(rpc), noInitWarn: true })
    })()
    apiPromise.catch(() => {
      apiPromise = null
    })
    return apiPromise
  }
  return {
    rawApi: api,
    async genesisHash() {
      return (await api()).genesisHash.toHex()
    },
    async freeBalance(address) {
      const info = (await (await api()).query.system.account(address)) as unknown as { data: { free: { toBigInt(): bigint } } }
      return info.data.free.toBigInt()
    },
    async heads() {
      const a = await api()
      const [best, finalHash] = await Promise.all([a.rpc.chain.getHeader(), a.rpc.chain.getFinalizedHead()])
      const fin = await a.rpc.chain.getHeader(finalHash)
      return { best: best.number.toNumber(), finalized: fin.number.toNumber() }
    },
    async close() {
      if (!apiPromise) return
      const p = apiPromise
      apiPromise = null
      try {
        await (await p).disconnect()
      } catch {
        /* already closed */
      }
    },
  }
}

/** sr25519 signer from a recovery phrase. Throws a generic message so the phrase is never echoed. */
export async function createSigner(mnemonic: string): Promise<Signer> {
  const [{ Keyring }, util, { stringToU8a, u8aToHex }] = await Promise.all([import('@polkadot/keyring'), import('@polkadot/util-crypto'), import('@polkadot/util')])
  await util.cryptoWaitReady()
  if (!util.mnemonicValidate(mnemonic)) throw new Error('RUNNER_MNEMONIC is not a valid recovery phrase')
  const pair = new Keyring({ type: 'sr25519', ss58Format: NETWORK.ss58Format }).addFromMnemonic(mnemonic)
  return { address: pair.address, pair, sign: (m) => Promise.resolve(u8aToHex(pair.sign(stringToU8a(m)))) }
}
