// Prints a brand-new test wallet for the runner. Nothing is saved to disk.
//   bun run runner:keygen
import { Keyring } from '@polkadot/keyring'
import { cryptoWaitReady, mnemonicGenerate } from '@polkadot/util-crypto'

await cryptoWaitReady()
const mnemonic = mnemonicGenerate(12)
const pair = new Keyring({ type: 'sr25519', ss58Format: 42 }).addFromMnemonic(mnemonic)
console.log('FLOP Testnet runner wallet (test funds only)\n')
console.log(`Address:  ${pair.address}`)
console.log(`Phrase:   ${mnemonic}\n`)
console.log('Put the phrase in RUNNER_MNEMONIC on your host. Never commit it or share it.')
