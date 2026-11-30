import { useEffect, useState } from 'react'
import { ExternalLink, Eye, EyeOff, KeyRound, Loader2, Trash2, Wallet, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { explorerAccountUrl } from '@/flop/config'
import { formatCountdown, formatFlop, shortAddress } from '@/flop/format'
import type { AccountState } from '@/flop/chain'
import type { FaucetState } from '@/flop/faucet'
import type { AgentApi } from '@/flop/useAgent'
import { Card, CopyButton, Dot } from './ui'

interface Props {
  agent: AgentApi
  account: AccountState | null
  loading: boolean
  faucet: FaucetState
}

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

function Setup({ agent }: { agent: AgentApi }) {
  const [mode, setMode] = useState<'home' | 'watch' | 'restore'>('home')
  const [text, setText] = useState('')
  const [working, setWorking] = useState(false)

  const run = async (fn: () => Promise<void>) => {
    setWorking(true)
    try {
      await fn()
      setText('')
      setMode('home')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setWorking(false)
    }
  }

  if (mode !== 'home') {
    const isWatch = mode === 'watch'
    return (
      <div className="space-y-3">
        <label className="label" htmlFor="setup-input">
          {isWatch ? 'FLOP address (SS58)' : 'Recovery phrase'}
        </label>
        <textarea
          id="setup-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={isWatch ? 2 : 3}
          spellCheck={false}
          autoComplete="off"
          placeholder={isWatch ? '5Grw…' : 'twelve words of a TEST wallet'}
          className="mono w-full rounded-xl border bg-transparent p-3 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
        <div className="flex gap-2">
          <button
            className="btn-primary flex-1"
            disabled={!text.trim() || working}
            onClick={() => void run(() => (isWatch ? agent.watch(text) : agent.restore(text)))}
          >
            {isWatch ? 'Watch address' : 'Restore wallet'}
          </button>
          <button className="btn-ghost" onClick={() => setMode('home')}>
            Back
          </button>
        </div>
        {!isWatch ? (
          <p className="text-xs" style={{ color: 'var(--subtle)' }}>
            Use a dedicated test wallet only. The phrase is stored in this browser.
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-pretty" style={{ color: 'var(--muted)' }}>
        Give your agent a wallet on FLOP Testnet. Create a fresh test wallet here, or watch an address you already run.
      </p>
      <button className="btn-primary flex w-full items-center justify-center gap-2" disabled={working} onClick={() => void run(agent.create)}>
        {working ? <Loader2 size={18} className="animate-spin" /> : <KeyRound size={18} />}
        Create agent wallet
      </button>
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={() => setMode('watch')}>
          Watch address
        </button>
        <button className="btn-ghost" onClick={() => setMode('restore')}>
          Restore phrase
        </button>
      </div>
    </div>
  )
}

export function AgentCard({ agent, account, loading, faucet }: Props) {
  const now = useNow()
  const [reveal, setReveal] = useState(false)
  const { wallet } = agent

  const faucetOpen = faucet.limits?.faucet?.status === 'open'
  const waitMs = agent.nextAllowedAt - now
  const ready = agent.canSign && faucetOpen && faucet.identityOk !== false && !agent.busy
  const grant = faucet.limits?.faucet?.agent?.grantFlop

  return (
    <Card
      title="Your agent"
      aside={
        wallet ? (
          <span className="flex items-center gap-2 text-xs" style={{ color: 'var(--subtle)' }}>
            <Dot tone={agent.canSign ? 'ok' : 'idle'} />
            {agent.canSign ? 'Can sign' : 'Watch only'}
          </span>
        ) : null
      }
    >
      {!wallet ? (
        <Setup agent={agent} />
      ) : (
        <div className="space-y-5">
          <div>
            <div className="label">Balance</div>
            <div className="display mt-1 flex items-baseline gap-2 text-5xl font-semibold tabular-nums">
              {account ? formatFlop(account.free) : loading ? <span style={{ color: 'var(--subtle)' }}>…</span> : '0'}
              <span className="text-lg font-medium" style={{ color: 'var(--subtle)' }}>
                FLOP
              </span>
            </div>
            <div className="mt-1 text-xs" style={{ color: 'var(--subtle)' }}>
              Test tokens, no monetary value. {account ? `${account.nonce} transaction${account.nonce === 1 ? '' : 's'} sent.` : ''}
            </div>
          </div>

          <div className="inner flex items-center justify-between gap-2 p-3">
            <div className="min-w-0">
              <div className="label">Address</div>
              <div className="mono mt-0.5 truncate text-sm" title={wallet.address}>
                {shortAddress(wallet.address)}
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <CopyButton value={wallet.address} label="Copy" />
              <a
                className="btn-ghost inline-flex items-center justify-center px-3"
                href={explorerAccountUrl(wallet.address)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open in FLOPScan"
              >
                <ExternalLink size={16} />
              </a>
            </div>
          </div>

          {agent.canSign ? (
            <div className="space-y-3">
              <button className="btn-primary flex w-full items-center justify-center gap-2" disabled={!ready || waitMs > 0} onClick={() => void agent.claim()}>
                {agent.busy ? <Loader2 size={18} className="animate-spin" /> : <Wallet size={18} />}
                {agent.busy ? 'Claiming…' : waitMs > 0 ? `Next claim in ${formatCountdown(waitMs)}` : `Claim${grant ? ` ${grant} FLOP` : ''} from faucet`}
              </button>
              {!faucetOpen && !faucet.loading ? (
                <p className="text-xs" style={{ color: 'var(--warn)' }}>
                  The faucet is not open right now, so claims are paused.
                </p>
              ) : null}
              <label className="inner flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <Zap size={16} style={{ color: 'var(--accent)' }} />
                  Auto-claim
                  <span className="text-xs font-normal" style={{ color: 'var(--subtle)' }}>
                    while this tab is open
                  </span>
                </span>
                <input type="checkbox" checked={agent.auto} onChange={(e) => agent.setAuto(e.target.checked)} className="h-5 w-5 accent-[#acc6e9]" />
              </label>
            </div>
          ) : (
            <p className="text-sm" style={{ color: 'var(--subtle)' }}>
              This address is watch-only. Restore a recovery phrase to let the agent claim from the faucet.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
            {wallet.mnemonic ? (
              <button className="btn-ghost inline-flex items-center gap-2 text-sm" onClick={() => setReveal((r) => !r)}>
                {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
                {reveal ? 'Hide phrase' : 'Back up phrase'}
              </button>
            ) : null}
            <button
              className="btn-ghost inline-flex items-center gap-2 text-sm"
              style={{ color: 'var(--danger)' }}
              onClick={() => {
                if (window.confirm('Remove this wallet from this browser? Back up the recovery phrase first.')) agent.remove()
              }}
            >
              <Trash2 size={16} />
              Remove
            </button>
          </div>
          {reveal && wallet.mnemonic ? (
            <div className="inner space-y-2 p-3">
              <p className="mono text-sm leading-relaxed">{wallet.mnemonic}</p>
              <CopyButton value={wallet.mnemonic} label="Copy phrase" />
              <p className="text-xs" style={{ color: 'var(--warn)' }}>
                Test wallet only. Anyone with this phrase controls the wallet. Never reuse it on another network.
              </p>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  )
}
