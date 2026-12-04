import { useEffect, useState } from 'react'
import { ExternalLink, ShieldAlert, ShieldCheck } from 'lucide-react'
import { explorerBlocksUrl, FLOP } from '@/flop/config'
import { shortHash, timeAgo } from '@/flop/format'
import type { ChainState } from '@/flop/chain'
import { Card, Dot, Stat } from './ui'

const n = (v?: number) => (v === undefined ? '—' : v.toLocaleString('en-US'))

export function NetworkCard({ chain }: { chain: ChainState }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000)
    return () => clearInterval(id)
  }, [])

  const lag = chain.best !== undefined && chain.finalized !== undefined ? chain.best - chain.finalized : undefined
  const tone = chain.status === 'live' ? (chain.syncing ? 'warn' : 'ok') : chain.status === 'error' ? 'bad' : 'idle'

  return (
    <Card
      title="Network"
      aside={
        <a
          className="flex items-center gap-1.5 text-xs font-medium"
          style={{ color: 'var(--accent)' }}
          href={explorerBlocksUrl()}
          target="_blank"
          rel="noopener noreferrer"
        >
          FLOPScan <ExternalLink size={13} />
        </a>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Best block" value={n(chain.best)} sub={<span className="flex items-center gap-1.5"><Dot tone={tone} />{chain.status === 'live' ? (chain.syncing ? 'Syncing' : 'Live') : chain.status === 'error' ? 'Offline' : 'Connecting'}</span>} />
        <Stat label="Finalized" value={n(chain.finalized)} sub={lag === undefined ? undefined : `${lag} block${lag === 1 ? '' : 's'} behind head`} />
        <Stat label="Peers" value={n(chain.peers)} sub="RPC node" />
        <Stat label="Validators" value={n(chain.stats.validators)} sub={chain.specVersion ? `Runtime v${chain.specVersion}` : undefined} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Miners" value={n(chain.stats.miners)} />
        <Stat label="Models" value={n(chain.stats.models)} />
        <Stat label="Agent wallets" value={n(chain.stats.agentWallets)} />
        <Stat label="Open channels" value={n(chain.stats.activeChannels)} sub="Reserved compute" />
      </div>

      {chain.stats.feeMultiplier !== undefined ? (
        <div className="inner mt-3 flex items-start justify-between gap-3 p-3.5 text-sm">
          <div>
            <div className="label">Network fee level</div>
            <div className="mt-0.5 text-xs text-pretty" style={{ color: 'var(--muted)' }}>
              {chain.stats.feeMultiplier > 20
                ? 'Very busy. Opening a payment channel can cost several FLOP, more than a starter grant. Paying a miner may have to wait.'
                : chain.stats.feeMultiplier > 3
                  ? 'Busy. Fees are above normal.'
                  : 'Normal. Fees are low.'}
            </div>
          </div>
          <div className="display shrink-0 text-2xl font-semibold tabular-nums" style={{ color: chain.stats.feeMultiplier > 20 ? 'var(--warn)' : 'var(--ink)' }}>
            {chain.stats.feeMultiplier >= 10 ? Math.round(chain.stats.feeMultiplier) : chain.stats.feeMultiplier.toFixed(1)}x
          </div>
        </div>
      ) : null}

      <div
        className="mt-4 flex items-start gap-2.5 rounded-xl p-3 text-sm"
        style={{ background: 'rgba(255,255,255,0.05)', color: chain.genesisOk === false ? 'var(--danger)' : 'var(--muted)' }}
      >
        {chain.genesisOk === false ? <ShieldAlert size={18} className="mt-0.5 shrink-0" /> : <ShieldCheck size={18} className="mt-0.5 shrink-0" style={{ color: chain.genesisOk ? 'var(--success)' : 'var(--subtle)' }} />}
        <div className="min-w-0">
          {chain.genesisOk === null ? 'Checking the genesis hash…' : chain.genesisOk ? 'Genesis hash matches FLOP Testnet. Safe to sign.' : 'Genesis hash does NOT match FLOP Testnet. Do not sign anything.'}
          <div className="mono mt-0.5 break-all text-xs" style={{ color: 'var(--subtle)' }}>
            {FLOP.genesisHash}
          </div>
        </div>
      </div>

      <div className="mt-5">
        <div className="label mb-2">Latest blocks</div>
        {chain.blocks.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--subtle)' }}>
            {chain.status === 'error' ? chain.error : 'Waiting for the next block…'}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {chain.blocks.map((b) => (
              <li key={b.hash} className="inner flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                <span className="display font-semibold tabular-nums">#{b.number.toLocaleString('en-US')}</span>
                <span className="mono truncate text-xs" style={{ color: 'var(--subtle)' }}>
                  {shortHash(b.hash)}
                </span>
                <span className="shrink-0 text-xs tabular-nums" style={{ color: 'var(--subtle)' }}>
                  {timeAgo(b.seenAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}
