import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createChainClient, createSigner, type Signer } from './chain.js'
import { loadConfig } from './config.js'
import { createSpender } from './spend.js'
import { openChannelCount, recoverStuckChannels } from './recover.js'
import { MemoryStore, Runner, type RunnerState, type StateStore } from './core.js'

/** Keeps state in a JSON file so a restart does not forget the last claim time. Best effort. */
export class FileStore implements StateStore {
  constructor(private path: string) {}

  load(): RunnerState | null {
    try {
      const s = JSON.parse(readFileSync(this.path, 'utf8')) as RunnerState
      return s && typeof s.startedAt === 'number' && typeof s.tasks === 'object' && Array.isArray(s.log) ? s : null
    } catch {
      return null
    }
  }

  save(state: RunnerState) {
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      writeFileSync(this.path, JSON.stringify(state))
    } catch {
      /* read-only or ephemeral disk: keep running from memory */
    }
  }
}

let singleton: Runner | null = null

/** One runner per process (or per warm serverless instance). */
export function getRunner(opts: { mode: 'server' | 'serverless'; statePath?: string }): Runner {
  if (singleton) return singleton
  const config = loadConfig(process.env)
  let signerPromise: Promise<Signer | null> | null = null
  const chain = createChainClient()
  singleton = new Runner(config, opts.statePath ? new FileStore(opts.statePath) : new MemoryStore(), {
    chain,
    spend: createSpender(chain),
    channels: {
      open: async (signer) => openChannelCount(await chain.rawApi(), signer.address),
      recover: async (signer) => {
        if (!signer.pair) return { refunded: 0, failed: 0 }
        const r = await recoverStuckChannels({ api: await chain.rawApi(), pair: signer.pair, fetchImpl: fetch })
        return { refunded: r.refunded, failed: r.failed }
      },
    },
    signer: () => {
      if (!config.mnemonic) return Promise.resolve(null)
      signerPromise ??= createSigner(config.mnemonic)
      return signerPromise
    },
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    mode: opts.mode,
  })
  return singleton
}
