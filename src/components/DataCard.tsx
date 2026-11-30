import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, HardDrive, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { buildBackup, readHealth, requestPersist, resetAll, restoreBackup, type StorageHealth } from '@/flop/storage'
import { Card, Stat } from './ui'

export function DataCard() {
  const [health, setHealth] = useState<StorageHealth | null>(null)
  const [includePhrase, setIncludePhrase] = useState(true)
  const fileRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(() => {
    void readHealth().then(setHealth)
  }, [])
  useEffect(() => {
    refresh()
  }, [refresh])

  const exportData = () => {
    const blob = new Blob([JSON.stringify(buildBackup(includePhrase), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `flop-agent-console-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Backup downloaded')
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const n = restoreBackup(await file.text())
      toast.success(`Restored ${n} items. Reloading…`)
      setTimeout(() => window.location.reload(), 700)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Restore failed')
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  const persist = async () => {
    const ok = await requestPersist()
    toast[ok ? 'success' : 'info'](ok ? 'Storage is now protected from automatic cleanup' : 'The browser did not grant protected storage. Keep a backup.')
    refresh()
  }

  return (
    <Card title="Data and backup" aside={<HardDrive size={18} style={{ color: 'var(--accent)' }} />}>
      <p className="mb-4 text-sm text-pretty" style={{ color: 'var(--muted)' }}>
        Everything lives in this browser's local storage: wallet, activity, watchlist, claim timers. Nothing is sent to a server. Clearing site data erases it, so keep a backup.
      </p>
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Saved items" value={health?.keys ?? '—'} />
        <Stat label="Size" value={health ? `${(health.usedBytes / 1024).toFixed(1)} KB` : '—'} />
        <Stat label="Protected" value={health?.persisted === null || !health ? '—' : health.persisted ? 'Yes' : 'No'} tone={health?.persisted ? 'ok' : 'warn'} />
      </div>

      <div className="mt-4 space-y-3">
        {health?.persisted === false ? (
          <button className="btn-ghost inline-flex items-center gap-2" onClick={() => void persist()}>
            <ShieldCheck size={16} /> Ask browser to protect storage
          </button>
        ) : null}

        <label className="inner flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
          <span>Include recovery phrase in the backup</span>
          <input type="checkbox" checked={includePhrase} onChange={(e) => setIncludePhrase(e.target.checked)} className="h-5 w-5 accent-[#acc6e9]" />
        </label>
        {includePhrase ? (
          <p className="text-xs" style={{ color: 'var(--warn)' }}>The file will control your test wallet. Store it somewhere private.</p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button className="btn-primary inline-flex items-center gap-2" onClick={exportData}>
            <Download size={16} /> Export backup
          </button>
          <button className="btn-ghost inline-flex items-center gap-2" onClick={() => fileRef.current?.click()}>
            <Upload size={16} /> Import backup
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
          <button
            className="btn-ghost inline-flex items-center gap-2"
            style={{ color: 'var(--danger)' }}
            onClick={() => {
              if (window.confirm('Erase everything this console saved in this browser? Export a backup first.')) {
                resetAll()
                window.location.reload()
              }
            }}
          >
            <Trash2 size={16} /> Erase all
          </button>
        </div>
      </div>
    </Card>
  )
}
