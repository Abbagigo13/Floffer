import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { toast } from 'sonner'

export function CopyButton({ value, label = 'Copy', className = '' }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false)
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    } catch {
      toast.error('Copy failed. Select the text and copy it manually.')
    }
  }
  return (
    <button type="button" onClick={() => void onCopy()} aria-label={label} className={`btn-ghost inline-flex items-center gap-2 text-sm ${className}`}>
      {done ? <Check size={16} /> : <Copy size={16} />}
      {done ? 'Copied' : label}
    </button>
  )
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'bad' | 'warn' }) {
  const color = tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : tone === 'warn' ? 'var(--warn)' : 'var(--ink)'
  return (
    <div className="inner p-3.5">
      <div className="label">{label}</div>
      <div className="display mt-1 text-xl font-semibold tabular-nums" style={{ color }}>
        {value}
      </div>
      {sub ? <div className="mt-0.5 text-xs" style={{ color: 'var(--subtle)' }}>{sub}</div> : null}
    </div>
  )
}

export function Dot({ tone }: { tone: 'ok' | 'bad' | 'warn' | 'idle' }) {
  const c = tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : tone === 'warn' ? 'var(--warn)' : 'var(--subtle)'
  return <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: c }} aria-hidden />
}

export function Card({ title, aside, children, className = '' }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card p-5 sm:p-6 ${className}`}>
      {title ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="display text-base font-semibold">{title}</h2>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  )
}

export function TxStatus({ state }: { state: import('@/flop/tx').TxState }) {
  if (state.phase === 'idle') return null
  const steps = { signing: 'Signing', broadcast: 'Broadcast', inBlock: 'In a block', finalized: 'Finalized', error: 'Failed' } as const
  const color = state.phase === 'error' ? 'var(--danger)' : state.phase === 'finalized' ? 'var(--success)' : 'var(--accent)'
  return (
    <div role="status" className="inner mt-3 p-3 text-sm" style={{ color }}>
      <div className="font-semibold">{steps[state.phase]}</div>
      {state.error ? <div className="mt-0.5 text-xs text-pretty break-words">{state.error}</div> : null}
      {state.txHash ? <div className="mono mt-0.5 break-all text-xs" style={{ color: 'var(--subtle)' }}>{state.txHash}</div> : null}
    </div>
  )
}
