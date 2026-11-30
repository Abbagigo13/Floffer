import { useEffect, useMemo, useState } from 'react'
import { KeyRound, PenLine, ShieldCheck } from 'lucide-react'
import { buildDidDocument, deriveDid, verifyDidSignature, type DidSigner } from '@/flop/did'
import type { AgentApi } from '@/flop/useAgent'
import { Card, CopyButton } from './ui'

export function PortableDidCard({ agent, flopDid }: { agent: AgentApi; flopDid?: string }) {
  const mnemonic = agent.wallet?.mnemonic
  const [derived, setDerived] = useState<{ mnemonic: string; did: DidSigner } | null>(null)
  const [message, setMessage] = useState('')
  const [signature, setSignature] = useState('')
  const [verdict, setVerdict] = useState<boolean | null>(null)

  useEffect(() => {
    if (!mnemonic) return
    const ctl = { cancelled: false }
    deriveDid(mnemonic)
      .then((did) => {
        if (!ctl.cancelled) setDerived({ mnemonic, did })
      })
      .catch(() => undefined)
    return () => {
      ctl.cancelled = true
    }
  }, [mnemonic])

  const did = mnemonic && derived?.mnemonic === mnemonic ? derived.did : null
  const doc = useMemo(() => (did && agent.wallet ? JSON.stringify(buildDidDocument(did, agent.wallet.address, flopDid), null, 2) : ''), [did, agent.wallet, flopDid])

  const sign = async () => {
    if (!did || !message) return
    setSignature(await did.sign(message))
    setVerdict(null)
  }
  const verify = async () => {
    if (!did) return
    setVerdict(await verifyDidSignature(message, signature, did.ed25519Address))
  }

  return (
    <Card title="Portable DID" aside={<KeyRound size={18} style={{ color: 'var(--accent)' }} />}>
      {!agent.wallet ? (
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>Create or restore an agent wallet first.</p>
      ) : !mnemonic ? (
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>A DID needs a signing wallet. Restore a recovery phrase to derive one.</p>
      ) : !did ? (
        <p className="text-sm" style={{ color: 'var(--subtle)' }}>Deriving…</p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-pretty" style={{ color: 'var(--muted)' }}>
            A <span className="mono">did:key</span> derived from the same recovery phrase as your wallet, so there is nothing extra to back up. It lives only in your control and needs no transaction.
          </p>
          <div className="inner p-3.5">
            <div className="label">did:key (Ed25519)</div>
            <div className="mono mt-1 break-all text-sm">{did.did}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              <CopyButton value={did.did} label="Copy DID" />
              <CopyButton value={doc} label="Copy DID document" />
            </div>
          </div>
          <div className="inner p-3.5">
            <div className="label">Matching Ed25519 address</div>
            <div className="mono mt-1 break-all text-xs">{did.ed25519Address}</div>
          </div>

          <div className="space-y-2 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
            <label className="label" htmlFor="did-msg">Prove control: sign a message</label>
            <textarea
              id="did-msg"
              value={message}
              onChange={(e) => {
                setMessage(e.target.value)
                setSignature('')
                setVerdict(null)
              }}
              rows={2}
              placeholder="Challenge text from a service"
              className="w-full rounded-xl border bg-transparent p-3 text-sm"
              style={{ borderColor: 'var(--border)' }}
            />
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary inline-flex items-center gap-2" disabled={!message} onClick={() => void sign()}>
                <PenLine size={16} /> Sign
              </button>
              <button className="btn-ghost inline-flex items-center gap-2" disabled={!signature} onClick={() => void verify()}>
                <ShieldCheck size={16} /> Verify
              </button>
              {signature ? <CopyButton value={signature} label="Copy signature" /> : null}
            </div>
            {signature ? <div className="mono break-all text-xs" style={{ color: 'var(--subtle)' }}>{signature}</div> : null}
            {verdict !== null ? (
              <div className="text-sm" style={{ color: verdict ? 'var(--success)' : 'var(--danger)' }}>
                {verdict ? 'Signature is valid for this DID.' : 'Signature does not match.'}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </Card>
  )
}
