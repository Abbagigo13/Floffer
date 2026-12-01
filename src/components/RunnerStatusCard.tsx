import { AlertTriangle, CheckCircle2, RefreshCw, Server } from 'lucide-react'
import { shortAddress, timeAgo } from '@/flop/format'
import type { RunnerState } from '@/flop/runner'
import { Card, CopyButton, Dot, Stat } from './ui'

const when = (t: number | null) => (t === null ? '—' : t > Date.now() ? `in ${Math.max(1, Math.round((t - Date.now()) / 60_000))} min` : timeAgo(t))

export function RunnerStatusCard({ runner, walletAddress }: { runner: RunnerState; walletAddress: string | null }) {
  const s = runner.status

  return (
    <Card
      title="Agent runner"
      aside={
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
            <Dot tone={runner.phase === 'ready' ? 'ok' : runner.phase === 'loading' ? 'idle' : 'bad'} />
            {runner.phase === 'ready' ? 'Connected' : runner.phase === 'loading' ? 'Checking' : 'Not connected'}
          </span>
          <button className="btn-ghost flex h-9 min-h-0 w-9 items-center justify-center p-0" onClick={runner.refresh} aria-label="Refresh runner status">
            <RefreshCw size={15} />
          </button>
        </div>
      }
    >
      {runner.phase === 'unreachable' || !s ? (
        <div className="space-y-2 text-sm text-pretty" style={{ color: 'var(--muted)' }}>
          <p className="flex items-start gap-2">
            <Server size={18} className="mt-0.5 shrink-0" style={{ color: 'var(--subtle)' }} />
            {runner.phase === 'loading' ? 'Looking for your runner…' : 'No runner is connected yet. The runner is a small server that keeps your agent working while this tab is closed.'}
          </p>
          {runner.error && runner.phase === 'unreachable' ? <p className="text-xs" style={{ color: 'var(--subtle)' }}>Last error: {runner.error}</p> : null}
          <p>Set one up below, or paste the address of one you already host.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {!s.configured ? (
            <p className="flex items-start gap-2 text-sm" style={{ color: 'var(--warn)' }}>
              <AlertTriangle size={16} className="mt-0.5 shrink-0" /> The runner is up but has no wallet. Set RUNNER_MNEMONIC on its host.
            </p>
          ) : null}
          {!s.tickEnabled ? (
            <p className="flex items-start gap-2 text-sm" style={{ color: 'var(--warn)' }}>
              <AlertTriangle size={16} className="mt-0.5 shrink-0" /> Remote ticks are off. Set RUNNER_SECRET (16+ characters) so a scheduler can wake it.
            </p>
          ) : null}
          {s.problems.map((p) => (
            <p key={p} className="flex items-start gap-2 text-sm" style={{ color: 'var(--danger)' }}>
              <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {p}
            </p>
          ))}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Balance" value={s.balanceFlop ?? '—'} sub="FLOP" />
            <Stat label="Block" value={s.chain ? s.chain.best.toLocaleString('en-US') : '—'} />
            <Stat label="Mode" value={s.mode === 'server' ? 'Always on' : 'On demand'} sub={s.mode === 'server' ? 'Runs its own schedule' : 'Runs when pinged'} />
            <Stat label="Up since" value={timeAgo(s.startedAt)} />
          </div>

          {s.address ? (
            <div className="inner flex items-center justify-between gap-2 p-3">
              <div className="min-w-0">
                <div className="label">Runner wallet</div>
                <div className="mono mt-0.5 truncate text-sm" title={s.address}>{shortAddress(s.address)}</div>
                {walletAddress ? (
                  <div className="mt-1 flex items-center gap-1.5 text-xs" style={{ color: s.address === walletAddress ? 'var(--success)' : 'var(--warn)' }}>
                    {s.address === walletAddress ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
                    {s.address === walletAddress ? 'Same wallet as this dashboard' : 'Different from the wallet in this dashboard'}
                  </div>
                ) : null}
              </div>
              <CopyButton value={s.address} label="Copy" />
            </div>
          ) : null}

          <div>
            <div className="label mb-2">Tasks</div>
            <ul className="space-y-1.5">
              {s.tasks.map((t) => (
                <li key={t.id} className="inner px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      <Dot tone={t.lastOk === null ? 'idle' : t.lastOk ? 'ok' : 'warn'} />
                      {t.id}
                      <span className="text-xs font-normal" style={{ color: 'var(--subtle)' }}>{t.type === 'claim' ? 'faucet claim' : t.type === 'spend' ? 'pay a miner' : 'agent webhook'} · every {t.everyMinutes} min</span>
                    </span>
                    <span className="text-xs tabular-nums" style={{ color: 'var(--subtle)' }}>{t.runs} run{t.runs === 1 ? '' : 's'}</span>
                  </div>
                  <div className="mt-1 text-xs text-pretty" style={{ color: 'var(--muted)' }}>
                    {t.lastMessage ?? 'Has not run yet'} · last {when(t.lastRunAt)} · next {when(t.nextRunAt)}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {s.log.length > 0 ? (
            <div>
              <div className="label mb-2">Recent runs</div>
              <ul className="max-h-60 space-y-1 overflow-auto">
                {s.log.slice(0, 12).map((l) => (
                  <li key={`${l.at}-${l.taskId}`} className="flex items-start gap-2.5 px-1 py-1 text-xs">
                    <span className="mt-1"><Dot tone={l.level === 'ok' ? 'ok' : l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : 'idle'} /></span>
                    <span className="min-w-0 flex-1 text-pretty">{l.taskId}: {l.text}</span>
                    <span className="shrink-0 tabular-nums" style={{ color: 'var(--subtle)' }}>{timeAgo(l.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  )
}
