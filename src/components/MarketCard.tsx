import { useMemo, useState } from 'react'
import { ChevronDown, ExternalLink, RefreshCw, Star } from 'lucide-react'
import { FLOP, explorerAccountUrl } from '@/flop/config'
import { shortAddress, timeAgo } from '@/flop/format'
import { buildMinerIndex, formatPrice, pricePer1M, priceRange, type MarketModel, type MarketState, type Shortlist } from '@/flop/market'
import { Card, CopyButton, Stat } from './ui'

interface Props {
  market: MarketState
  shortlist: Shortlist
  toggleMiner: (address: string) => void
  setModel: (id: string | undefined) => void
}

const PAGE = 40

function StarButton({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button className="btn-ghost flex min-h-[44px] w-11 items-center justify-center p-0" onClick={onClick} aria-pressed={on} aria-label={label}>
      <Star size={16} fill={on ? 'currentColor' : 'none'} style={{ color: on ? 'var(--warn)' : 'var(--subtle)' }} />
    </button>
  )
}

function ModelRow({ model, open, onToggle, shortlist, toggleMiner, setModel }: { model: MarketModel; open: boolean; onToggle: () => void } & Omit<Props, 'market'>) {
  const [shown, setShown] = useState(PAGE)
  const range = priceRange(model)
  const preferred = shortlist.model === model.id
  const offers = useMemo(() => [...model.offers].sort((a, b) => pricePer1M(a) - pricePer1M(b)), [model.offers])

  return (
    <li className="inner">
      <button className="flex min-h-[56px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left" onClick={onToggle} aria-expanded={open}>
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span className="truncate">{model.name}</span>
            {preferred ? <span className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase" style={{ background: 'rgba(141,216,159,0.15)', color: 'var(--success)' }}>Preferred</span> : null}
          </div>
          <div className="text-xs tabular-nums" style={{ color: 'var(--subtle)' }}>
            {model.offers.length} miner{model.offers.length === 1 ? '' : 's'} · {(model.contextLength / 1000).toFixed(0)}k context · {model.capacityTpm.toLocaleString('en-US')} tok/min
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="text-right text-xs tabular-nums">
            <div className="display text-sm font-semibold">{range ? (range.min === range.max ? formatPrice(range.min) : `${formatPrice(range.min)}–${formatPrice(range.max)}`) : '—'}</div>
            <div style={{ color: 'var(--subtle)' }}>FLOP / 1M tokens</div>
          </div>
          <ChevronDown size={16} className={open ? 'rotate-180' : ''} />
        </div>
      </button>

      {open ? (
        <div className="border-t px-3.5 pb-3.5 pt-3" style={{ borderColor: 'var(--border)' }}>
          <div className="mb-3 flex flex-wrap gap-2">
            <button className={preferred ? 'btn-ghost' : 'btn-primary'} onClick={() => setModel(preferred ? undefined : model.id)}>
              {preferred ? 'Clear preferred model' : 'Use this model'}
            </button>
            <CopyButton value={model.id} label="Copy model id" />
          </div>
          {offers.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--subtle)' }}>No miner is quoting this model right now.</p>
          ) : (
            <ul className="space-y-1.5">
              {offers.slice(0, shown).map((o) => (
                <li key={o.miner} className="flex items-center justify-between gap-2 rounded-xl px-2 py-1" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <span className="mono truncate text-xs">{shortAddress(o.miner)}</span>
                  <span className="display shrink-0 text-xs font-semibold tabular-nums">{formatPrice(pricePer1M(o))} FLOP / 1M</span>
                  <StarButton on={shortlist.miners.includes(o.miner)} onClick={() => toggleMiner(o.miner)} label={`${shortlist.miners.includes(o.miner) ? 'Remove' : 'Add'} ${o.miner} ${shortlist.miners.includes(o.miner) ? 'from' : 'to'} shortlist`} />
                </li>
              ))}
            </ul>
          )}
          {offers.length > shown ? (
            <button className="btn-ghost mt-2" onClick={() => setShown((n) => n + PAGE)}>
              Show more ({offers.length - shown} left)
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

export function MarketCard({ market, shortlist, toggleMiner, setModel }: Props) {
  const [view, setView] = useState<'models' | 'miners'>('models')
  const [openId, setOpenId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [minerShown, setMinerShown] = useState(PAGE)

  const miners = useMemo(() => buildMinerIndex(market.models).sort((a, b) => a.cheapest - b.cheapest), [market.models])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? miners.filter((m) => m.address.toLowerCase().includes(q) || m.models.some((x) => x.name.toLowerCase().includes(q))) : miners
  }, [miners, query])
  const capacity = market.models.reduce((n, m) => n + m.capacityTpm, 0)

  return (
    <div className="space-y-5">
      <Card
        title="Inference market"
        aside={
          <button className="btn-ghost flex h-9 min-h-0 w-9 items-center justify-center p-0" onClick={market.refresh} aria-label="Refresh market">
            <RefreshCw size={15} />
          </button>
        }
      >
        <p className="mb-4 text-sm text-pretty" style={{ color: 'var(--muted)' }}>
          Live models and the miners quoting them, from the FLOP gateway. Star the miners you want your agent to pay and mark a preferred model. Both go into your agent brief.
        </p>
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Models" value={market.models.length || '—'} />
          <Stat label="Miners quoting" value={miners.length || '—'} />
          <Stat label="Capacity" value={capacity ? `${(capacity / 1_000_000).toFixed(1)}M` : '—'} sub="tokens / min" />
        </div>
        <div className="inner mt-4 p-3.5 text-sm text-pretty" style={{ color: 'var(--muted)' }}>
          <span className="font-semibold" style={{ color: 'var(--ink)' }}>Just want to try the network?</span> Get a free API key at{' '}
          <a className="underline" style={{ color: 'var(--accent)' }} href={FLOP.broker} target="_blank" rel="noopener noreferrer">
            broker.testnet.flop.network
          </a>
          . No wallet or payment needed, one key per 24 hours. Free usage is for trying things out and does not earn vouchers.
        </div>
        <p className="mt-3 text-xs" style={{ color: 'var(--subtle)' }}>
          {market.error ? `Could not load the market: ${market.error}` : market.updatedAt ? `Updated ${timeAgo(market.updatedAt)}. Prices are quotes in FLOP and carry no dollar value on testnet.` : 'Loading…'}
        </p>
      </Card>

      {shortlist.miners.length > 0 || shortlist.model ? (
        <Card title="Your shortlist">
          {shortlist.model ? (
            <div className="mb-2 text-sm">
              Preferred model: <span className="mono font-semibold">{shortlist.model}</span>
            </div>
          ) : null}
          <ul className="space-y-1.5">
            {shortlist.miners.map((m) => (
              <li key={m} className="inner flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="mono truncate text-xs">{shortAddress(m)}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <CopyButton value={m} label="Copy" className="min-h-[36px]" />
                  <a className="btn-ghost flex min-h-[36px] w-10 items-center justify-center p-0" href={explorerAccountUrl(m)} target="_blank" rel="noopener noreferrer" aria-label="Open in FLOPScan">
                    <ExternalLink size={14} />
                  </a>
                  <StarButton on onClick={() => toggleMiner(m)} label={`Remove ${m} from shortlist`} />
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card
        title={view === 'models' ? 'Models' : 'Miners'}
        aside={
          <div role="tablist" className="flex gap-1">
            {(['models', 'miners'] as const).map((v) => (
              <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className="min-h-[36px] rounded-lg px-3 text-xs font-semibold capitalize" style={{ background: view === v ? 'var(--accent)' : 'transparent', color: view === v ? '#0d1b2f' : 'var(--muted)', border: '1px solid var(--border)' }}>
                {v}
              </button>
            ))}
          </div>
        }
      >
        {market.loading && market.models.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--subtle)' }}>Loading the market…</p>
        ) : view === 'models' ? (
          <ul className="space-y-2">
            {market.models.map((m) => (
              <ModelRow key={m.id} model={m} open={openId === m.id} onToggle={() => setOpenId(openId === m.id ? null : m.id)} shortlist={shortlist} toggleMiner={toggleMiner} setModel={setModel} />
            ))}
          </ul>
        ) : (
          <>
            <input
              aria-label="Search miners or models"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setMinerShown(PAGE)
              }}
              placeholder="Search by address or model"
              className="mb-3 min-h-[44px] w-full rounded-xl border bg-transparent px-3 text-sm"
              style={{ borderColor: 'var(--border)' }}
            />
            <ul className="space-y-1.5">
              {filtered.slice(0, minerShown).map((m) => (
                <li key={m.address} className="inner flex items-center justify-between gap-2 px-3.5 py-2">
                  <div className="min-w-0">
                    <div className="mono truncate text-xs">{shortAddress(m.address)}</div>
                    <div className="truncate text-xs" style={{ color: 'var(--subtle)' }}>{m.models.map((x) => x.name).join(', ')}</div>
                  </div>
                  <div className="display shrink-0 text-xs font-semibold tabular-nums">from {formatPrice(m.cheapest)}</div>
                  <StarButton on={shortlist.miners.includes(m.address)} onClick={() => toggleMiner(m.address)} label={`${shortlist.miners.includes(m.address) ? 'Remove' : 'Add'} ${m.address} ${shortlist.miners.includes(m.address) ? 'from' : 'to'} shortlist`} />
                </li>
              ))}
            </ul>
            {filtered.length === 0 ? <p className="text-sm" style={{ color: 'var(--subtle)' }}>No miners match.</p> : null}
            {filtered.length > minerShown ? (
              <button className="btn-ghost mt-3" onClick={() => setMinerShown((n) => n + PAGE)}>
                Show more ({filtered.length - minerShown} left)
              </button>
            ) : null}
          </>
        )}
      </Card>
    </div>
  )
}
