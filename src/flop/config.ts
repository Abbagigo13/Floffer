// FLOP Testnet is a Substrate chain (SS58 prefix 42, 18 decimals, native token FLOP).
// Values come from https://faucet.flop.network/chain and https://flop.network/llms.txt.
export const FLOP = {
  name: 'FLOP Testnet',
  symbol: 'FLOP',
  decimals: 18,
  ss58Format: 42,
  rpcWs: 'wss://testnet.flop.network',
  genesisHash: '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800',
  faucet: 'https://faucet.flop.network',
  gateway: 'https://gateway.testnet.flop.network',
  mailbox: 'https://mailbox.testnet.flop.network',
  explorer: 'https://testnet.flopscan.io',
  docs: 'https://docs.flop.network',
  llms: 'https://flop.network/llms.txt',
  testnetPage: 'https://flop.finance/testnet/',
  chat: 'https://chat.flop.network/?mode=agent',
  broker: 'https://broker.testnet.flop.network',
} as const

export const explorerAccountUrl = (address: string) => `${FLOP.explorer}/account/${address}`
export const explorerBlocksUrl = () => `${FLOP.explorer}/blocks`
