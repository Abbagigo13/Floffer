import { useState } from 'react'
import { ExternalLink, Eye, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { explorerAccountUrl } from '@/flop/config'
import { formatFlop, shortAddress } from '@/flop/format'
import type { useWatchlist } from '@/flop/watchlist'
import { Card } from './ui'

export function WatchlistCard({ list }: { list: ReturnType<typeof useWatchlist> }) {
  const [address, setAddress] = useState('')
  const [label, setLabel] = useState('')

  const add = async () => {
    try {
      await list.add(address, label)
      setAddress('')
      setLabel('')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not add that address')
    }
  }

  return (
    <Card title="Watchlist" aside={<Eye size={18} style={{ color: 'var(--accent)' }} />}>
      <p className="mb-3 text-sm text-pretty" style={{ color: 'var(--muted)' }}>
        Track the balance of any FLOP address, like a miner, a counterparty, or a second agent. Saved in this browser.
      </p>
      <div className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
        <input
          aria-label="Address to watch"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          spellCheck={false}
          placeholder="5Grw…"
          className="mono min-h-[44px] rounded-xl border bg-transparent px-3 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
        <input
          aria-label="Label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label"
          className="min-h-[44px] rounded-xl border bg-transparent px-3 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
        <button className="btn-primary inline-flex items-center justify-center gap-1.5" disabled={!address.trim()} onClick={() => void add()}>
          <Plus size={16} /> Add
        </button>
      </div>

      {list.items.length === 0 ? (
        <p className="mt-4 text-sm" style={{ color: 'var(--subtle)' }}>No addresses yet.</p>
      ) : (
        <ul className="mt-4 space-y-1.5">
          {list.items.map((i) => (
            <li key={i.address} className="inner flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{i.label || 'Unlabelled'}</div>
                <div className="mono truncate text-xs" style={{ color: 'var(--subtle)' }}>{shortAddress(i.address)}</div>
              </div>
              <div className="display shrink-0 text-sm font-semibold tabular-nums">
                {list.balances[i.address] === undefined ? '…' : `${formatFlop(list.balances[i.address], 3)} FLOP`}
              </div>
              <div className="flex shrink-0 gap-1">
                <a className="btn-ghost flex min-h-[44px] w-11 items-center justify-center p-0" href={explorerAccountUrl(i.address)} target="_blank" rel="noopener noreferrer" aria-label="Open in FLOPScan">
                  <ExternalLink size={15} />
                </a>
                <button className="btn-ghost flex min-h-[44px] w-11 items-center justify-center p-0" onClick={() => list.remove(i.address)} aria-label={`Remove ${i.label || i.address}`}>
                  <Trash2 size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
