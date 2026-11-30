import { Check, Circle } from 'lucide-react'
import type { AccountState } from '@/flop/chain'
import type { AgentApi } from '@/flop/useAgent'
import { Card } from './ui'

interface Step {
  title: string
  detail: string
  done: boolean
}

export function MissionCard({ agent, account }: { agent: AgentApi; account: AccountState | null }) {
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
        <p className="mt-2 text-xs text-pretty" style={{ color: 'var(--subtle)' }}>
          This dashboard cannot read your voucher balance. The FLOP docs I read still listed the activation block as unannounced, so confirm the exact block with Flop Labs before relying on it.
        </p>
      </div>
    </Card>
  )
}
