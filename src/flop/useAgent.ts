import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyringPair } from '@polkadot/keyring/types'
import { emitNotification, type NotifyKind } from './notify'
import { claimMessage, postAgentClaim, type FaucetState } from './faucet'
import { createWallet, loadWallet, normalizeAddress, pairFromMnemonic, saveWallet, signText, type StoredWallet } from './wallet'

export interface LogEntry {
  id: string
  at: number
  level: 'ok' | 'info' | 'warn' | 'error'
  kind?: NotifyKind
  text: string
  txHash?: string
}

interface ClaimMeta {
  nextAllowedAt: number
  pendingNonce?: string
}

const LOG_KEY = 'flop-agent-log-v1'
const META_KEY = 'flop-agent-claim-v1'
const AUTO_KEY = 'flop-agent-auto-v1'

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export interface AgentApi {
  wallet: StoredWallet | null
  canSign: boolean
  /** Signing key for the active wallet (null when watch-only). */
  pair: KeyringPair | null
  note: (level: LogEntry['level'], text: string, txHash?: string, kind?: NotifyKind) => void
  log: LogEntry[]
  auto: boolean
  setAuto: (v: boolean) => void
  busy: boolean
  nextAllowedAt: number
  create: () => Promise<void>
  watch: (address: string) => Promise<void>
  restore: (mnemonic: string) => Promise<void>
  remove: () => void
  claim: () => Promise<void>
}

export function useAgent(faucet: FaucetState): AgentApi {
  const [wallet, setWallet] = useState<StoredWallet | null>(() => loadWallet())
  const [log, setLog] = useState<LogEntry[]>(() => read<LogEntry[]>(LOG_KEY, []))
  const [meta, setMeta] = useState<ClaimMeta>(() => read<ClaimMeta>(META_KEY, { nextAllowedAt: 0 }))
  const [auto, setAutoState] = useState<boolean>(() => read<boolean>(AUTO_KEY, false))
  const [busy, setBusy] = useState(false)
  const [signer, setSigner] = useState<{ mnemonic: string; pair: KeyringPair } | null>(null)
  const pair = wallet?.mnemonic && signer?.mnemonic === wallet.mnemonic ? signer.pair : null
  const canSign = pair !== null
  const inFlight = useRef(false)

  const push = useCallback((level: LogEntry['level'], text: string, txHash?: string, kind?: NotifyKind) => {
    setLog((l) => {
      const next = [{ id: crypto.randomUUID(), at: Date.now(), level, text, txHash, kind }, ...l].slice(0, 40)
      localStorage.setItem(LOG_KEY, JSON.stringify(next))
      return next
    })
    // Side effects stay outside the state updater so StrictMode cannot fire them twice.
    if (kind) emitNotification(kind, level, text)
  }, [])

  const updateMeta = useCallback((m: ClaimMeta) => {
    setMeta(m)
    localStorage.setItem(META_KEY, JSON.stringify(m))
  }, [])

  // Rebuild the signer from a stored recovery phrase.
  const mnemonic = wallet?.mnemonic
  useEffect(() => {
    if (!mnemonic) return
    const ctl = { cancelled: false }
    pairFromMnemonic(mnemonic)
      .then((p) => {
        if (!ctl.cancelled) setSigner({ mnemonic, pair: p })
      })
      .catch(() => push('error', 'Stored recovery phrase could not be loaded'))
    return () => {
      ctl.cancelled = true
    }
  }, [mnemonic, push])

  const setAuto = useCallback((v: boolean) => {
    setAutoState(v)
    localStorage.setItem(AUTO_KEY, JSON.stringify(v))
    push('info', v ? 'Auto-claim on: the agent claims when the faucet allows, while this tab is open' : 'Auto-claim off')
  }, [push])

  const adopt = useCallback(
    (w: StoredWallet | null) => {
      saveWallet(w)
      setWallet(w)
      updateMeta({ nextAllowedAt: 0 })
    },
    [updateMeta],
  )

  const create = useCallback(async () => {
    const { wallet: w, pair: p } = await createWallet()
    if (w.mnemonic) setSigner({ mnemonic: w.mnemonic, pair: p })
    adopt(w)
    push('ok', `Created test agent wallet ${w.address}`)
  }, [adopt, push])

  const watch = useCallback(
    async (address: string) => {
      const addr = await normalizeAddress(address)
      adopt({ address: addr })
      push('info', `Watching ${addr} (read-only, cannot claim)`)
    },
    [adopt, push],
  )

  const restore = useCallback(
    async (mnemonic: string) => {
      const p = await pairFromMnemonic(mnemonic)
      adopt({ address: p.address, mnemonic: mnemonic.trim().split(/\s+/).join(' ') })
      push('ok', `Restored agent wallet ${p.address}`)
    },
    [adopt, push],
  )

  const remove = useCallback(() => {
    adopt(null)
    push('info', 'Removed the agent wallet from this browser')
  }, [adopt, push])

  const claim = useCallback(async () => {
    if (!wallet || !pair || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      // Never sign before the faucet proves it serves the expected chain.
      if (faucet.identityOk === false) {
        push('error', 'Faucet reports a different genesis hash than FLOP Testnet. Claim blocked.', undefined, 'claim')
        updateMeta({ ...meta, nextAllowedAt: Date.now() + 3_600_000 })
        return
      }
      const nonce = meta.pendingNonce ?? String(Date.now())
      const signature = await signText(pair, claimMessage(wallet.address, nonce))
      push('info', 'Signed faucet claim, sending')
      const res = await postAgentClaim(wallet.address, nonce, signature)
      const cooldown = (faucet.limits?.faucet?.agent?.cooldownSeconds ?? 86_400) * 1000
      if (res.ok) {
        push('ok', res.message === 'Claim accepted' ? `Faucet grant sent` : res.message, res.txHash, 'claim')
        updateMeta({ nextAllowedAt: Date.now() + cooldown })
      } else {
        const wait = (res.retryAfterSeconds ?? (res.status === 0 ? 1800 : res.status >= 500 ? 60 : 3600)) * 1000
        push(res.retrySameNonce ? 'warn' : 'error', `${res.message}${res.reason ? ` (${res.reason})` : ''}`, undefined, 'claim')
        updateMeta({ nextAllowedAt: Date.now() + wait, pendingNonce: res.retrySameNonce ? nonce : undefined })
      }
    } catch (e) {
      push('error', e instanceof Error ? e.message : 'Claim failed', undefined, 'claim')
      updateMeta({ ...meta, nextAllowedAt: Date.now() + 60_000 })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [wallet, pair, faucet.identityOk, faucet.limits, meta, push, updateMeta])

  // Auto-claim: at most one attempt per allowed window, never a retry loop.
  const claimRef = useRef(claim)
  useEffect(() => {
    claimRef.current = claim
  })
  const faucetOpen = faucet.limits?.faucet?.status === 'open'
  useEffect(() => {
    if (!auto || !canSign || !faucetOpen) return
    const id = setInterval(() => {
      if (Date.now() >= meta.nextAllowedAt) void claimRef.current()
    }, 15_000)
    if (Date.now() >= meta.nextAllowedAt) void claimRef.current()
    return () => clearInterval(id)
  }, [auto, canSign, faucetOpen, meta.nextAllowedAt])

  return { wallet, canSign, pair, note: push, log, auto, setAuto, busy, nextAllowedAt: meta.nextAllowedAt, create, watch, restore, remove, claim }
}
