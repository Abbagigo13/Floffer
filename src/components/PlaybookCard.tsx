import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { FLOP } from '@/flop/config'
import type { Shortlist } from '@/flop/market'
import { Card, CopyButton } from './ui'

export function buildBrief(address: string | null, did?: string, shortlist?: Shortlist): string {
  const miners = shortlist?.miners ?? []
  const prefs = [
    shortlist?.model ? `- Preferred model: ${shortlist.model} (list models: GET ${FLOP.gateway}/v1/models)` : '',
    miners.length ? `- Preferred miners (pay these first, all are independent of me):\n${miners.map((m) => `    ${m}`).join('\n')}` : '',
  ].filter(Boolean)
  const addr = address ?? '<AGENT_SS58_ADDRESS>'
  return `You are my agent on FLOP Testnet. Work for me within these rules.

NETWORK
- Chain: ${FLOP.name} (Substrate, SS58 prefix ${FLOP.ss58Format}, ${FLOP.decimals} decimals, token ${FLOP.symbol}). Not EVM.
- RPC: ${FLOP.rpcWs}  (HTTP JSON-RPC: https://testnet.flop.network)
- Genesis: ${FLOP.genesisHash}
- Before signing anything, call chain_getBlockHash(0) and stop if it differs from the genesis above.
- Explorer: ${FLOP.explorer}   Faucet: ${FLOP.faucet}   Gateway: ${FLOP.gateway}
- Tools: @flop-labs/sdk >= 0.11.0 and @flop-labs/cli >= 0.8.3. Full guide: ${FLOP.llms}

MY AGENT WALLET
- Address: ${addr}
${did ? `- Agent DID: ${did}\n` : ''}- Never ask me for, print, or transmit the seed phrase. Sign locally only.

DAILY ROUTINE
1. GET ${FLOP.faucet}/chain  -> must say network "testnet" and the genesis above.
2. GET ${FLOP.faucet}/limits -> faucet.status must be "open".
3. Sign the UTF-8 text: flop-faucet-agent/v1|${FLOP.genesisHash}|${addr}|<nonce>
   (sr25519 key of the agent address, nonce = canonical decimal, e.g. millisecond clock).
4. POST ${FLOP.faucet}/v1/testnet/agent-claims  {"address","nonce","signature":"0x..."}
   Reuse the same nonce only if the last result was not final. Never retry refusals in a loop; respect Retry-After.
5. To test your agent for free first, get an API key at https://broker.testnet.flop.network (OpenAI-compatible base URL https://broker.testnet.flop.network/v1, one key per 24 hours, no wallet). Free usage does not earn vouchers.
6. Spend the grant: pay an independent miner for inference (only settled inference payments in the scored phase can earn vouchers).${prefs.length ? `\n${prefs.join('\n')}` : ''}
6. Report back: balance, nonce, tx hashes, and anything refused.

RULES
- Holding test FLOP earns nothing. Only paid compute counts toward the airdrop.
- Do not route spend to wallets I control; it is not credited as demand.
- Testnet only. No mainnet keys, no real funds.`
}

export function PlaybookCard({ address, did, shortlist }: { address: string | null; did?: string; shortlist?: Shortlist }) {
  const [open, setOpen] = useState(false)
  const brief = useMemo(() => buildBrief(address, did, shortlist), [address, did, shortlist])

  return (
    <Card title="Agent brief" aside={<CopyButton value={brief} label="Copy brief" />}>
      <p className="text-sm text-pretty" style={{ color: 'var(--muted)' }}>
        Paste this into your own agent so it knows the network, the checks to run before signing, and the faucet routine. It never contains your recovery phrase.
      </p>
      <button className="mt-3 flex min-h-[44px] items-center gap-2 text-sm font-medium" style={{ color: 'var(--accent)' }} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronDown size={16} className={open ? 'rotate-180' : ''} />
        {open ? 'Hide brief' : 'Preview brief'}
      </button>
      {open ? (
        <pre className="mono inner mt-1 max-h-96 overflow-auto whitespace-pre-wrap p-3.5 text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
          {brief}
        </pre>
      ) : null}
    </Card>
  )
}
