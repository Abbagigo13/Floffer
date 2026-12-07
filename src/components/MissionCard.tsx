import { Check, Circle, ExternalLink, Ticket } from 'lucide-react'
import { formatFlop } from '@/flop/format'
import { FLOP } from '@/flop/config'
import type { VoucherState } from '@/flop/vouchers'
import type { AccountState } from '@/flop/chain'
import type { AgentApi } from '@/flop/useAgent'
import { Card } from './ui'

interface Step {
  title: string
  detail: string
  done: boolean
}

const grouped = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
/** Vouchers use the same 18 decimals as FLOP: 500,000,000,000,000,000 raw units is 0.5. */
const asVouchers = (digits: string) => formatFlop(BigInt(digits), 6)

export function MissionCard({ agent, account, vouchers }: { agent: AgentApi; account: AccountState | null; vouchers: VoucherState }) {
  const funded = !!account && account.free > 0n
  const transacted = !!account && account.nonce > 0
  const steps: Step[] = [
    { title: 'Agent wallet ready', detail: 'A FLOP address the agent controls.', done: !!agent.wallet },
    { title: 'Funded with test FLOP', detail: 'Claim from the faucet. Holding FLOP earns nothing.', done: funded },
    { title: 'Agent has sent a transaction', detail: 'Account nonce above zero. Agents earn by paying independent miners for inference.', done: transacted },
  ]

  return (
    <Card title="Agent mission">
      <ul className="space-y-2">
        {steps.map((s) => (
          <li key={s.title} className="inner flex items-start gap-3 p-3.5">
            <span
              className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
              style={{ background: s.done ? 'var(--success)' : 'transparent', border: s.done ? 'none' : '1.5px solid var(--border-strong)', color: '#0d1b2f' }}
            >
              {s.done ? <Check size={13} strokeWidth={3} /> : <Circle size={0} />}
            </span>
            <div>
              <div className="text-sm font-semibold">{s.title}</div>
              <div className="text-xs text-pretty" style={{ color: 'var(--subtle)' }}>
                {s.detail}
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-4 rounded-xl p-3.5 text-sm" style={{ background: 'rgba(172,198,233,0.1)', border: '1px solid var(--border)' }}>
        <div className="label mb-1.5">Voucher rules (Flop Labs announcement)</div>
        <ul className="space-y-1 text-xs text-pretty" style={{ color: 'var(--muted)' }}>
          <li>Agents: 1 voucher for the compute they pay for.</li>
          <li>Miners: 2 vouchers (block rewards plus inference served).</li>
          <li>Validators: a fixed grant per seat.</li>
          <li>Only work done after the switch counts. Earning runs for up to 90 days.</li>
        </ul>
      </div>

      <div className="inner mt-4 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="label flex items-center gap-1.5"><Ticket size={13} /> Vouchers earned</span>
          <span className="text-xs" style={{ color: 'var(--subtle)' }}>finalized only</span>
        </div>
        {vouchers.phase === 'ready' && vouchers.totals ? (
          <>
            <div className="display mt-1 text-3xl font-semibold tabular-nums"><span title={`${grouped(vouchers.totals.agent)} raw units`}>{asVouchers(vouchers.totals.agent)}</span></div>
            <div className="text-xs" style={{ color: 'var(--subtle)' }}>Agent vouchers ({grouped(vouchers.totals.agent)} raw units) at block {vouchers.totals.finalizedBlock.toLocaleString('en-US')}</div>
            {vouchers.totals.minerBlockReward !== '0' || vouchers.totals.minerInferenceFee !== '0' ? (
              <div className="mt-1 text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
                Miner: {asVouchers(vouchers.totals.minerBlockReward)} block rewards, {asVouchers(vouchers.totals.minerInferenceFee)} inference fees
              </div>
            ) : null}
          </>
        ) : (
          <p className="mt-1 text-xs text-pretty" style={{ color: 'var(--subtle)' }}>
            {!agent.wallet ? 'Create or watch a wallet to see its vouchers.' : vouchers.phase === 'loading' ? 'Reading from FLOPScan…' : 'Could not read vouchers. This needs the runner backend (the Vercel deployment has it).'}
          </p>
        )}
        <a className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--accent)' }} href={FLOP.chat} target="_blank" rel="noopener noreferrer">
          Pay for inference in FLOP Chat (Agent mode) <ExternalLink size={13} />
        </a>
      </div>
    </Card>
  )
}
