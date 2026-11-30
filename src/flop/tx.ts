import { useCallback, useState } from 'react'
import type { ApiPromise } from '@polkadot/api'
import type { SubmittableExtrinsic } from '@polkadot/api/types'
import type { KeyringPair } from '@polkadot/keyring/types'
import { getApi } from './chain'
import { FLOP } from './config'

export type TxPhase = 'idle' | 'signing' | 'broadcast' | 'inBlock' | 'finalized' | 'error'

export interface TxState {
  phase: TxPhase
  txHash?: string
  blockHash?: string
  error?: string
}

type Build = (api: ApiPromise) => SubmittableExtrinsic<'promise'>

export function useTx() {
  const [state, setState] = useState<TxState>({ phase: 'idle' })

  const reset = useCallback(() => setState({ phase: 'idle' }), [])

  /** Signs with the given key and follows the transaction to finalization. Resolves true on success. */
  const run = useCallback(
    (build: Build, pair: KeyringPair): Promise<boolean> =>
      new Promise((resolve) => {
        const fail = (error: string) => {
          setState((s) => ({ ...s, phase: 'error', error }))
          resolve(false)
        }
        setState({ phase: 'signing' })
        getApi()
          .then(async (api) => {
            // Never sign for a chain whose genesis hash differs from FLOP Testnet.
            if (api.genesisHash.toHex() !== FLOP.genesisHash) throw new Error('The RPC reports a different genesis hash than FLOP Testnet. Nothing was signed.')
            const extrinsic = build(api)
            const unsub = await extrinsic.signAndSend(pair, (result) => {
              const txHash = result.txHash.toHex()
              if (result.dispatchError) {
                let msg = result.dispatchError.toString()
                if (result.dispatchError.isModule) {
                  const meta = api.registry.findMetaError(result.dispatchError.asModule)
                  msg = `${meta.section}.${meta.name}`
                }
                unsub()
                setState({ phase: 'error', txHash, error: msg })
                resolve(false)
                return
              }
              if (result.status.isBroadcast || result.status.isReady) setState({ phase: 'broadcast', txHash })
              if (result.status.isInBlock) setState({ phase: 'inBlock', txHash, blockHash: result.status.asInBlock.toHex() })
              if (result.status.isFinalized) {
                setState({ phase: 'finalized', txHash, blockHash: result.status.asFinalized.toHex() })
                unsub()
                resolve(true)
              }
              if (result.status.isDropped || result.status.isInvalid || result.status.isUsurped) {
                unsub()
                fail(`Transaction ${result.status.type.toLowerCase()}`)
              }
            })
          })
          .catch((e: unknown) => fail(e instanceof Error ? e.message : 'Transaction failed'))
      }),
    [],
  )

  return { state, run, reset }
}

export function describeTxError(message: string): string {
  if (/balances|1010|Inability to pay|Payment/i.test(message)) return 'Not enough FLOP to cover the amount and the fee.'
  if (/InsufficientStake/.test(message)) return 'The stake is below the minimum the chain requires.'
  if (/AgentAlreadyRegistered/.test(message)) return 'This wallet already has a registered agent.'
  if (/Priority is too low|1014/.test(message)) return 'A transaction is already pending for this wallet. Wait a few seconds and try again.'
  return message
}
