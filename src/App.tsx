import { useCallback, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { useAccount, useFlopChain } from '@/flop/chain'
import { FLOP } from '@/flop/config'
import { useFaucet } from '@/flop/faucet'
import { flopAgentDid } from '@/flop/did'
import { formatFlop } from '@/flop/format'
import { useMarket, useShortlist } from '@/flop/market'
import { useRunner } from '@/flop/runner'
import { useVouchers } from '@/flop/vouchers'
import { useOnchainAgents } from '@/flop/identity'
import { KEYS, lsRead, lsWrite } from '@/flop/storage'
import { useAgent } from '@/flop/useAgent'
import { useWatchlist } from '@/flop/watchlist'
import { ActivityCard } from '@/components/ActivityCard'
import { AgentCard } from '@/components/AgentCard'
import { FaucetCard } from '@/components/FaucetCard'
import { MissionCard } from '@/components/MissionCard'
import { MarketCard } from '@/components/MarketCard'
import { NetworkCard } from '@/components/NetworkCard'
import { PlaybookCard } from '@/components/PlaybookCard'
import { BalanceHistoryCard } from '@/components/BalanceHistoryCard'
import { DataCard } from '@/components/DataCard'
import { NotificationsCard } from '@/components/NotificationsCard'
import { OnchainIdentityCard } from '@/components/OnchainIdentityCard'
import { PortableDidCard } from '@/components/PortableDidCard'
import { RunnerSetupCard } from '@/components/RunnerSetupCard'
import { RunnerStatusCard } from '@/components/RunnerStatusCard'
import { SendCard } from '@/components/SendCard'
import { Tabs } from '@/components/Tabs'
import { WatchlistCard } from '@/components/WatchlistCard'
import { Dot } from '@/components/ui'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'identity', label: 'Identity' },
  { id: 'market', label: 'Market' },
  { id: 'runner', label: 'Runner' },
  { id: 'tools', label: 'Tools' },
  { id: 'data', label: 'Data' },
] as const
type TabId = (typeof TABS)[number]['id']

export default function App() {
  const chain = useFlopChain()
  const faucet = useFaucet()
  const agent = useAgent(faucet)
  const note = agent.note
  const onDelta = useCallback(
    (delta: bigint, free: bigint) => {
      const abs = delta < 0n ? -delta : delta
      note(delta > 0n ? 'ok' : 'info', `Balance ${delta > 0n ? 'up' : 'down'} ${formatFlop(abs, 6)} FLOP, now ${formatFlop(free, 6)}`, undefined, 'balance')
    },
    [note],
  )
  const { account, loading } = useAccount(agent.wallet?.address ?? null, onDelta)
  const identity = useOnchainAgents(agent.wallet?.address ?? null)
  const watchlist = useWatchlist()
  const market = useMarket()
  const shortlist = useShortlist()
  const runner = useRunner()
  const vouchers = useVouchers(agent.wallet?.address ?? null, runner.url)
  const [tab, setTabState] = useState<TabId>(() => {
    const saved = lsRead<string>(KEYS.tab, 'overview')
    return TABS.some((t) => t.id === saved) ? (saved as TabId) : 'overview'
  })
  const setTab = (t: TabId) => {
    setTabState(t)
    lsWrite(KEYS.tab, t)
  }
  const flopDid = identity.agents[0] ? flopAgentDid(identity.agents[0].agentId) : undefined

  const tone = chain.status === 'live' ? 'ok' : chain.status === 'error' ? 'bad' : 'idle'

  return (
    <div className="min-h-dvh px-4 pb-24 pt-6 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase" style={{ letterSpacing: '0.1em', color: 'var(--subtle)' }}>
              <Dot tone={tone} />
              {FLOP.name}
            </div>
            <h1 className="display mt-1 text-3xl font-semibold text-balance sm:text-4xl">Agent console</h1>
            <p className="mt-1 max-w-xl text-sm text-pretty" style={{ color: 'var(--muted)' }}>
              Fund your agent, watch the network, and keep the airdrop routine running.
            </p>
          </div>
          <nav className="flex flex-wrap gap-2 text-sm">
            {[
              ['Explorer', FLOP.explorer],
              ['Faucet', FLOP.faucet],
              ['Docs', FLOP.docs],
            ].map(([label, href]) => (
              <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="btn-ghost inline-flex items-center gap-1.5">
                {label} <ExternalLink size={14} />
              </a>
            ))}
          </nav>
        </header>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="space-y-5 lg:sticky lg:top-6 lg:self-start">
            <AgentCard agent={agent} account={account} loading={loading} faucet={faucet} />
            <MissionCard agent={agent} account={account} vouchers={vouchers} />
          </div>
          <div className="space-y-5">
            <Tabs tabs={TABS} value={tab} onChange={setTab} />
            {tab === 'overview' ? (
              <>
                <BalanceHistoryCard address={agent.wallet?.address ?? null} balanceKey={account ? account.free.toString() : ''} />
                <NetworkCard chain={chain} />
                <FaucetCard faucet={faucet} />
                <ActivityCard log={agent.log} />
              </>
            ) : null}
            {tab === 'identity' ? (
              <>
                <OnchainIdentityCard agent={agent} account={account} records={identity.agents} loading={identity.loading} onRegistered={identity.refresh} />
                <PortableDidCard agent={agent} flopDid={flopDid} />
                <PlaybookCard address={agent.wallet?.address ?? null} did={flopDid} shortlist={shortlist.list} />
              </>
            ) : null}
            {tab === 'market' ? <MarketCard market={market} shortlist={shortlist.list} toggleMiner={shortlist.toggleMiner} setModel={shortlist.setModel} /> : null}
            {tab === 'runner' ? (
              <>
                <RunnerStatusCard runner={runner} walletAddress={agent.wallet?.address ?? null} />
                <RunnerSetupCard runner={runner} shortlist={shortlist.list} />
              </>
            ) : null}
            {tab === 'tools' ? (
              <>
                <SendCard agent={agent} account={account} />
                <WatchlistCard list={watchlist} />
                <NotificationsCard />
              </>
            ) : null}
            {tab === 'data' ? <DataCard /> : null}
          </div>
        </div>
      </div>
    </div>
  )
}
