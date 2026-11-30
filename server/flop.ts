// Self-contained FLOP Testnet constants for the runner backend.
// The backend deploys on its own (Vercel functions or a Docker image), so it does not import from src/.
// tests/runner.test.ts asserts these stay in sync with src/flop/config.ts.
export const NETWORK = {
  name: 'FLOP Testnet',
  symbol: 'FLOP',
  decimals: 18,
  ss58Format: 42,
  rpcWs: 'wss://testnet.flop.network',
  genesisHash: '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800',
  faucet: 'https://faucet.flop.network',
} as const

const UNIT = 10n ** BigInt(NETWORK.decimals)

/** Format raw 18-decimal units without floating point. */
export function formatFlop(raw: bigint, maxFraction = 4): string {
  const whole = raw / UNIT
  const frac = raw % UNIT
  const w = whole.toString()
  if (maxFraction === 0 || frac === 0n) return w
  const f = frac.toString().padStart(NETWORK.decimals, '0').slice(0, maxFraction).replace(/0+$/, '')
  return f ? `${w}.${f}` : w
}

/** Whole or fractional FLOP number (from config) into raw units. */
export function flopToRaw(amount: number): bigint {
  if (!Number.isFinite(amount) || amount < 0) return 0n
  const [w, f = ''] = amount.toFixed(NETWORK.decimals).split('.')
  return BigInt(w) * UNIT + BigInt(f.padEnd(NETWORK.decimals, '0').slice(0, NETWORK.decimals))
}

export const claimMessage = (address: string, nonce: string) => `flop-faucet-agent/v1|${NETWORK.genesisHash}|${address}|${nonce}`
