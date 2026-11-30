import { useEffect, useState } from 'react'
import { Loader2, Send } from 'lucide-react'
import { getApi, type AccountState } from '@/flop/chain'
import { formatFlop, parseFlop } from '@/flop/format'
import { describeTxError, useTx } from '@/flop/tx'
import type { AgentApi } from '@/flop/useAgent'
import { normalizeAddress } from '@/flop/wallet'
import { Card, TxStatus } from './ui'

export function SendCard({ agent, account }: { agent: AgentApi; account: AccountState | null }) {
  const [to, setTo] = useState('')
  const [amount, setAmount] = useState('')
  const [dest, setDest] = useState<{ input: string; address: string | null } | null>(null)
  const [fee, setFee] = useState<{ key: string; value: bigint } | null>(null)
  const { state, run, reset } = useTx()

  const raw = parseFlop(amount)
  const from = agent.wallet?.address

  // Validate the recipient asynchronously (the address codec loads on demand).
  useEffect(() => {
    if (!to.trim()) return
    const ctl = { cancelled: false }
    normalizeAddress(to)
      .then((a) => !ctl.cancelled && setDest({ input: to, address: a }))
      .catch(() => !ctl.cancelled && setDest({ input: to, address: null }))
    return () => {
      ctl.cancelled = true
    }
  }, [to])
  const validDest = dest?.input === to ? dest.address : null

  // Estimate the fee for the exact transfer.
  const feeKey = from && validDest && raw && raw > 0n ? `${from}|${validDest}|${raw}` : ''
  useEffect(() => {
    if (!feeKey || !from || !validDest || !raw) return
    const ctl = { cancelled: false }
    getApi()
      .then((api) => api.tx.balances.transferKeepAlive(validDest, raw).paymentInfo(from))
      .then((info) => !ctl.cancelled && setFee({ key: feeKey, value: info.partialFee.toBigInt() }))
      .catch(() => undefined)
    return () => {
      ctl.cancelled = true
    }
  }, [feeKey, from, validDest, raw])
  const feeValue = fee?.key === feeKey ? fee.value : null

  const free = account?.free ?? 0n
  const busy = state.phase === 'signing' || state.phase === 'broadcast' || state.phase === 'inBlock'
  const enough = raw !== null && raw > 0n && free >= raw + (feeValue ?? 0n)
  const canSend = !!agent.pair && !!validDest && enough && !busy && validDest !== from

  const submit = async () => {
    if (!agent.pair || !validDest || raw === null) return
    const ok = await run((api) => api.tx.balances.transferKeepAlive(validDest, raw), agent.pair)
    if (ok) {
      agent.note('ok', `Sent ${formatFlop(raw, 6)} FLOP to ${validDest}`)
      setAmount('')
    }
  }

  return (
    <Card title="Send FLOP" aside={<Send size={18} style={{ color: 'var(--accent)' }} />}>
      {!agent.pair ? (
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>A signing wallet is needed to send.</p>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="send-to">Recipient</label>
            <input
              id="send-to"
              value={to}
              onChange={(e) => {
                setTo(e.target.value)
                reset()
              }}
              spellCheck={false}
              placeholder="5Grw…"
              className="mono mt-1 w-full min-h-[44px] rounded-xl border bg-transparent px-3 text-sm"
              style={{ borderColor: validDest || !to ? 'var(--border)' : 'var(--danger)' }}
            />
            {to && dest?.input === to && !validDest ? <p className="mt-1 text-xs" style={{ color: 'var(--danger)' }}>Not a valid FLOP address.</p> : null}
            {validDest && validDest === from ? <p className="mt-1 text-xs" style={{ color: 'var(--warn)' }}>That is this wallet.</p> : null}
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="label" htmlFor="send-amount">Amount (FLOP)</label>
              <span className="text-xs tabular-nums" style={{ color: 'var(--subtle)' }}>Balance {formatFlop(free)}</span>
            </div>
            <input
              id="send-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value)
                reset()
              }}
              placeholder="0.0"
              className="display mt-1 w-full min-h-[52px] rounded-xl border bg-transparent px-3 text-2xl tabular-nums"
              style={{ borderColor: 'var(--border)' }}
            />
          </div>
          <div className="inner flex justify-between p-3 text-xs" style={{ color: 'var(--muted)' }}>
            <span>Estimated fee</span>
            <span className="tabular-nums">{feeValue === null ? '—' : `${formatFlop(feeValue, 6)} FLOP`}</span>
          </div>
          {raw !== null && raw > 0n && !enough ? <p className="text-xs" style={{ color: 'var(--warn)' }}>Not enough FLOP for the amount plus fee.</p> : null}
          <button className="btn-primary flex w-full items-center justify-center gap-2" disabled={!canSend} onClick={() => void submit()}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            {busy ? 'Sending…' : 'Send'}
          </button>
          <TxStatus state={state.phase === 'error' ? { ...state, error: describeTxError(state.error ?? '') } : state} />
          <p className="text-xs text-pretty" style={{ color: 'var(--subtle)' }}>
            Moving FLOP between wallets you control is not counted as demand for rewards. Only paid compute from independent miners is.
          </p>
        </div>
      )}
    </Card>
  )
}
