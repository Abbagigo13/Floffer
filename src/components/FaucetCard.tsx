import { ExternalLink, RefreshCw } from 'lucide-react'
import { FLOP } from '@/flop/config'
import type { FaucetState } from '@/flop/faucet'
import { Card, Dot, Stat } from './ui'

const flop = (v?: string) => {
  if (!v) return '—'
  const num = Number(v)
  return Number.isFinite(num) ? num.toLocaleString('en-US') : v
}

export function FaucetCard({ faucet }: { faucet: FaucetState }) {
  const f = faucet.limits?.faucet
  const status = f?.status
  const tone = faucet.error ? 'bad' : status === 'open' ? 'ok' : status ? 'warn' : 'idle'
  const used = Number(f?.dailyCap?.usedFlop ?? 0)
  const cap = Number(f?.dailyCap?.limitFlop ?? 0)
  const pct = cap > 0 ? Math.min(100, (used / cap) * 100) : 0
  const sponsor = faucet.limits?.sponsor

  return (
    <Card
      title="Faucet"
      aside={
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
            <Dot tone={tone} />
            {faucet.error ? 'Unreachable' : status ? status.replace(/_/g, ' ') : 'Checking'}
          </span>
          <button className="btn-ghost flex h-9 min-h-0 w-9 items-center justify-center p-0" onClick={faucet.refresh} aria-label="Refresh faucet status">
            <RefreshCw size={15} />
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Agent grant" value={`${f?.agent?.grantFlop ?? '—'} FLOP`} sub={`Refill ${f?.agent?.refillFlop ?? '—'} per 24h`} />
        <Stat label="Pending grants" value={f?.pendingGrants ?? '—'} sub="In the queue" />
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex justify-between text-xs" style={{ color: 'var(--subtle)' }}>
          <span>Shared 24h cap used</span>
          <span className="tabular-nums">
            {flop(f?.dailyCap?.usedFlop)} / {flop(f?.dailyCap?.limitFlop)}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full" style={{ background: 'rgba(255,255,255,0.08)' }}>
          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--accent)' }} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs" style={{ color: 'var(--subtle)' }}>
        <span>Miner sponsorship: {sponsor?.miner?.status?.replace(/_/g, ' ') ?? '—'}</span>
        <span>Validator sponsorship: {sponsor?.validator?.status?.replace(/_/g, ' ') ?? '—'}</span>
      </div>

      <p className="mt-3 text-xs text-pretty" style={{ color: 'var(--muted)' }}>
        Claims are limited on purpose to keep bots out, so a refusal is normal. The daily limit was raised this week. The runner keeps retrying on its own, so keep trying.
      </p>

      {f?.agent?.minimumRefillSpendFlop ? (
        <p className="mt-3 text-xs text-pretty" style={{ color: 'var(--muted)' }}>
          The first grant is {f.agent.grantFlop ?? 1} FLOP. A refill is paid only after your wallet has spent at least {f.agent.minimumRefillSpendFlop} FLOP on inference.{f.agent.refillSpendMultiplier ? ` It is ${f.agent.refillSpendMultiplier}x what you spent on finalized inference since the last grant, at least ${f.agent.refillFlop ?? 10} FLOP and up to ${(f.agent.rolling24HourCapFlop ?? 0).toLocaleString('en-US')} FLOP per 24 hours.` : ''}
          {f.agent.chatStarter?.available ? (
            <>
              {' '}If the API queue is busy, FLOP Chat has its own starter pool behind a quick human check:{' '}
              <a className="underline" style={{ color: 'var(--accent)' }} href={FLOP.chat} target="_blank" rel="noopener noreferrer">open FLOP Chat</a>.
            </>
          ) : null}
        </p>
      ) : null}

      {f?.agent?.rolloverRequiresSpend ? (
        <p className="mt-3 text-xs text-pretty" style={{ color: 'var(--muted)' }}>
          Repeat grants may require your agent to have spent the previous one on compute.
        </p>
      ) : null}
      {faucet.identityOk === false ? (
        <p className="mt-3 text-sm" style={{ color: 'var(--danger)' }}>
          This faucet reports a different genesis hash. Do not claim from it.
        </p>
      ) : null}

      <a className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--accent)' }} href={FLOP.faucet} target="_blank" rel="noopener noreferrer">
        Open faucet.flop.network <ExternalLink size={13} />
      </a>
    </Card>
  )
}
