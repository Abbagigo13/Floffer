import { useState } from 'react'
import { BadgeCheck, Fingerprint, Loader2 } from 'lucide-react'
import { flopAgentDid } from '@/flop/did'
import { formatFlop, parseFlop } from '@/flop/format'
import { AGENT_TYPES, CAPABILITIES, type AgentRecord } from '@/flop/identity'
import { describeTxError, useTx } from '@/flop/tx'
import type { AccountState } from '@/flop/chain'
import type { AgentApi } from '@/flop/useAgent'
import { Card, CopyButton, Stat, TxStatus } from './ui'

const MIN_STAKE = '10'
const FEE_BUFFER = 1n * 10n ** 17n // keep 0.1 FLOP for the fee

interface Props {
  agent: AgentApi
  account: AccountState | null
  records: AgentRecord[]
  loading: boolean
  onRegistered: () => void
}

function Registered({ rec }: { rec: AgentRecord }) {
  const did = flopAgentDid(rec.agentId)
  return (
    <div className="space-y-4">
      <div className="inner p-3.5">
        <div className="label">Your agent DID</div>
        <div className="mono mt-1 break-all text-sm">{did}</div>
        <div className="mt-2">
          <CopyButton value={did} label="Copy DID" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Status" value={rec.status} tone={rec.status === 'Active' ? 'ok' : 'warn'} sub={rec.verified ? 'Verified' : 'Not verified yet'} />
        <Stat label="Staked" value={`${formatFlop(rec.stake)}`} sub="FLOP" />
        <Stat label="Reputation" value={rec.reputation} />
        <Stat label="Tasks done" value={rec.tasks} sub={`${formatFlop(rec.volume)} FLOP volume`} />
      </div>
      <div className="text-sm" style={{ color: 'var(--muted)' }}>
        <span className="font-semibold" style={{ color: 'var(--ink)' }}>{rec.name}</span> · {rec.agentType}
        {rec.capabilities.length ? ` · ${rec.capabilities.join(', ')}` : ''}
      </div>
    </div>
  )
}

export function OnchainIdentityCard({ agent, account, records, loading, onRegistered }: Props) {
  const [name, setName] = useState('')
  const [type, setType] = useState<(typeof AGENT_TYPES)[number]>('Autonomous')
  const [caps, setCaps] = useState<string[]>(['TextGeneration'])
  const [endpoint, setEndpoint] = useState('')
  const [uri, setUri] = useState('')
  const [stake, setStake] = useState(MIN_STAKE)
  const { state, run, reset } = useTx()

  const stakeRaw = parseFlop(stake)
  const minRaw = parseFlop(MIN_STAKE) ?? 0n
  const free = account?.free ?? 0n
  const enough = stakeRaw !== null && stakeRaw >= minRaw && free >= stakeRaw + FEE_BUFFER
  const busy = state.phase === 'signing' || state.phase === 'broadcast' || state.phase === 'inBlock'
  const nameOk = name.trim().length >= 3 && name.trim().length <= 48
  const canSubmit = !!agent.pair && nameOk && caps.length > 0 && enough && !busy

  const toggleCap = (c: string) => setCaps((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : cur.length < 6 ? [...cur, c] : cur))

  const submit = async () => {
    if (!agent.pair || stakeRaw === null) return
    const endpoints = endpoint.trim() ? [endpoint.trim()] : []
    const ok = await run(
      (api) =>
        api.tx.agentIdentity.registerAgent(
          name.trim(),
          type,
          caps.map((c) => ({ [c]: null })),
          endpoints,
          uri.trim(),
          stakeRaw,
        ),
      agent.pair,
    )
    if (ok) {
      agent.note('ok', `Registered onchain agent "${name.trim()}"`)
      onRegistered()
      reset()
    } else {
      agent.note('error', 'Agent registration failed')
    }
  }

  const rec = records[0]

  return (
    <Card title="Onchain agent identity" aside={<Fingerprint size={18} style={{ color: 'var(--accent)' }} />}>
      {!agent.wallet ? (
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>Create or restore an agent wallet first.</p>
      ) : loading ? (
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>Reading the registry…</p>
      ) : rec ? (
        <Registered rec={rec} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-pretty" style={{ color: 'var(--muted)' }}>
            Registering writes your agent to the FLOP identity registry and gives it a DID of the form <span className="mono">did:flop:agent:&lt;id&gt;</span>.
            It locks a stake of test FLOP (agents on the network stake 10) plus a small fee.
          </p>
          <div>
            <label className="label" htmlFor="agent-name">Agent name</label>
            <input
              id="agent-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={48}
              placeholder="my-research-agent"
              className="mt-1 w-full min-h-[44px] rounded-xl border bg-transparent px-3 text-sm"
              style={{ borderColor: 'var(--border)' }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="agent-type">Autonomy</label>
              <select
                id="agent-type"
                value={type}
                onChange={(e) => setType(e.target.value as (typeof AGENT_TYPES)[number])}
                className="mt-1 w-full min-h-[44px] rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)', color: 'var(--ink)' }}
              >
                {AGENT_TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="agent-stake">Stake (FLOP)</label>
              <input
                id="agent-stake"
                inputMode="decimal"
                value={stake}
                onChange={(e) => setStake(e.target.value)}
                className="mono mt-1 w-full min-h-[44px] rounded-xl border bg-transparent px-3 text-sm tabular-nums"
                style={{ borderColor: 'var(--border)' }}
              />
            </div>
          </div>
          <div>
            <div className="label mb-1.5">Capabilities (up to 6)</div>
            <div className="flex flex-wrap gap-1.5">
              {CAPABILITIES.map((c) => {
                const on = caps.includes(c)
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleCap(c)}
                    className="min-h-[36px] rounded-full border px-3 text-xs font-medium"
                    style={{ borderColor: on ? 'var(--accent)' : 'var(--border)', background: on ? 'rgba(172,198,233,0.18)' : 'transparent', color: on ? 'var(--ink)' : 'var(--muted)' }}
                  >
                    {c}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="agent-endpoint">Endpoint (optional)</label>
              <input id="agent-endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://my-agent.example/api" className="mt-1 w-full min-h-[44px] rounded-xl border bg-transparent px-3 text-sm" style={{ borderColor: 'var(--border)' }} />
            </div>
            <div>
              <label className="label" htmlFor="agent-uri">Metadata URI (optional)</label>
              <input id="agent-uri" value={uri} onChange={(e) => setUri(e.target.value)} placeholder="ipfs://…" className="mt-1 w-full min-h-[44px] rounded-xl border bg-transparent px-3 text-sm" style={{ borderColor: 'var(--border)' }} />
            </div>
          </div>

          {!agent.pair ? (
            <p className="text-xs" style={{ color: 'var(--warn)' }}>This wallet is watch-only, so it cannot register.</p>
          ) : !enough && stakeRaw !== null ? (
            <p className="text-xs" style={{ color: 'var(--warn)' }}>
              {stakeRaw < minRaw ? `The stake must be at least ${MIN_STAKE} FLOP.` : `You need about ${formatFlop(stakeRaw + FEE_BUFFER)} FLOP (stake plus fee). This wallet has ${formatFlop(free)}.`}
            </p>
          ) : null}

          <button className="btn-primary flex w-full items-center justify-center gap-2" disabled={!canSubmit} onClick={() => void submit()}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <BadgeCheck size={18} />}
            {busy ? 'Registering…' : 'Register agent and get DID'}
          </button>
          <TxStatus state={state.phase === 'error' ? { ...state, error: describeTxError(state.error ?? '') } : state} />
        </div>
      )}
    </Card>
  )
}
