import { ExternalLink } from 'lucide-react'
import { FLOP } from '@/flop/config'
import { shortHash, timeAgo } from '@/flop/format'
import type { LogEntry } from '@/flop/useAgent'
import { Card, Dot } from './ui'

const tone = (l: LogEntry['level']) => (l === 'ok' ? 'ok' : l === 'error' ? 'bad' : l === 'warn' ? 'warn' : 'idle')

export function ActivityCard({ log }: { log: LogEntry[] }) {
  return (
    <Card title="Agent activity">
      {log.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>
          Nothing yet. Claims, wallet changes, and refusals show up here.
        </p>
      ) : (
        <ul className="max-h-80 space-y-1.5 overflow-auto">
          {log.map((e) => (
            <li key={e.id} className="inner flex items-start gap-3 px-3.5 py-2.5">
              <span className="mt-1.5">
                <Dot tone={tone(e.level)} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm text-pretty break-words">{e.text}</div>
                {e.txHash ? (
                  <a
                    className="mono mt-0.5 inline-flex items-center gap-1 text-xs"
                    style={{ color: 'var(--accent)' }}
                    href={`${FLOP.explorer}/transactions`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {shortHash(e.txHash)} <ExternalLink size={11} />
                  </a>
                ) : null}
              </div>
              <span className="shrink-0 text-xs tabular-nums" style={{ color: 'var(--subtle)' }}>
                {timeAgo(e.at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
