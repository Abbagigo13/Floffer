import { useState } from 'react'
import { Bell, BellRing } from 'lucide-react'
import { toast } from 'sonner'
import { desktopSupport, emitNotification, loadPrefs, requestDesktopPermission, savePrefs, type DesktopSupport, type NotifyPrefs } from '@/flop/notify'
import { Card } from './ui'

function Row({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`inner flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint ? <span className="block text-xs" style={{ color: 'var(--subtle)' }}>{hint}</span> : null}
      </span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#acc6e9]" />
    </label>
  )
}

export function NotificationsCard() {
  const [prefs, setPrefs] = useState<NotifyPrefs>(() => loadPrefs())
  const [support, setSupport] = useState<DesktopSupport>(() => desktopSupport())

  const update = (patch: Partial<NotifyPrefs>) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    savePrefs(next)
  }

  const enableDesktop = async (on: boolean) => {
    if (!on) return update({ desktop: false })
    const result = await requestDesktopPermission()
    setSupport(result)
    if (result === 'granted') update({ desktop: true })
    else toast.info(result === 'unsupported' ? 'This browser does not support system notifications.' : 'System notifications are blocked. Allow them in the browser site settings.')
  }

  return (
    <Card title="Notifications" aside={<Bell size={18} style={{ color: 'var(--accent)' }} />}>
      <p className="mb-3 text-sm text-pretty" style={{ color: 'var(--muted)' }}>
        Get told when a faucet claim lands or is refused, and when your agent's balance changes. Alerts work while this tab is open, including in the background.
      </p>
      <div className="space-y-2">
        <div className="label mt-1">What to tell me about</div>
        <Row label="Faucet claims" hint="Grants, refusals and failures" checked={prefs.claims} onChange={(v) => update({ claims: v })} />
        <Row label="Balance changes" hint="Incoming and outgoing FLOP" checked={prefs.balance} onChange={(v) => update({ balance: v })} />
        <div className="label mt-3">How</div>
        <Row label="In-app pop-ups" checked={prefs.toasts} onChange={(v) => update({ toasts: v })} />
        <Row
          label="System notifications"
          hint={support === 'denied' ? 'Blocked in browser settings' : support === 'unsupported' ? 'Not supported here' : 'Shown by your device'}
          checked={prefs.desktop && support === 'granted'}
          disabled={support === 'denied' || support === 'unsupported'}
          onChange={(v) => void enableDesktop(v)}
        />
        <Row label="Only when this tab is in the background" checked={prefs.backgroundOnly} disabled={!prefs.desktop} onChange={(v) => update({ backgroundOnly: v })} />
      </div>
      <button className="btn-ghost mt-4 inline-flex items-center gap-2" onClick={() => emitNotification('claim', 'info', 'This is a test notification.')}>
        <BellRing size={16} /> Send a test
      </button>
    </Card>
  )
}
