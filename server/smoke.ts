/**
 * Runs the real payment path with a brand-new, unfunded wallet. Nothing is spent. It proves the SDK accepts our options,
 * reaches the miner and prices the opening transaction before it would submit anything.
 *
 *   cd server && bun install && bun run smoke.ts [miner] [endpoint] [model]
 */
import { mnemonicGenerate } from '@polkadot/util-crypto'
import { createChainClient, createSigner } from './chain.js'
import { createSpender } from './spend.js'

const argv = process.argv.slice(2)
// `bun run smoke.ts catalog qwen/qwen3-14b` tries the community catalog route.
const catalog = argv[0] === 'catalog'
const [miner = '5Fc2KWr4XbBZ8p4obbDcHqtDcwFfqtnexvFNTzufWefRG2yW', endpoint = 'https://legendbtc.trade', model = 'qwen/qwen3-4b'] = catalog ? ['', '', argv[1] ?? 'qwen/qwen3-14b'] : argv
const chain = createChainClient()
const signer = await createSigner(mnemonicGenerate(12))
try {
  await createSpender(chain)({ signer, miner, endpoint, model, prompt: 'Reply OK.', maxFlopRaw: 5n * 10n ** 17n, catalog })
  console.log('UNEXPECTED: a payment went through with an unfunded wallet')
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e)
  // Either the fee check or the capacity check stopped it before anything was submitted.
  const expected = /costs about .* FLOP in network fees|full capacity .* Nothing was submitted|no live signed offer/.test(msg)
  console.log(expected ? 'OK (stopped before submitting):' : 'CHECK THIS:', msg)
  process.exitCode = expected ? 0 : 1
}
await chain.close()
process.exit()
