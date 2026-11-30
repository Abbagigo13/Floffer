// Everything this app remembers lives in this browser's localStorage under one prefix.
export const STORAGE_PREFIX = 'flop-agent-'
export const BACKUP_APP = 'flop-agent-console'
export const BACKUP_VERSION = 1

export const KEYS = {
  tab: `${STORAGE_PREFIX}tab-v1`,
  watch: `${STORAGE_PREFIX}watch-v1`,
  lastBalance: `${STORAGE_PREFIX}lastbal-v1`,
} as const

export function lsRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function lsWrite(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full or blocked: the app keeps working in memory */
  }
}

export function appKeys(): string[] {
  const out: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k?.startsWith(STORAGE_PREFIX)) out.push(k)
  }
  return out.sort()
}

export interface BackupFile {
  app: typeof BACKUP_APP
  version: number
  exportedAt: string
  includesRecoveryPhrase: boolean
  data: Record<string, string>
}

const WALLET_KEY = `${STORAGE_PREFIX}wallet-v1`

export function buildBackup(includePhrase: boolean): BackupFile {
  const data: Record<string, string> = {}
  for (const k of appKeys()) {
    const v = localStorage.getItem(k)
    if (v === null) continue
    if (k === WALLET_KEY && !includePhrase) {
      try {
        const w = JSON.parse(v) as { address: string }
        data[k] = JSON.stringify({ address: w.address })
      } catch {
        continue
      }
    } else {
      data[k] = v
    }
  }
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), includesRecoveryPhrase: includePhrase, data }
}

/** Validates and writes a backup. Returns the number of keys restored. */
export function restoreBackup(text: string): number {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON')
  }
  const b = parsed as Partial<BackupFile> | null
  if (!b || b.app !== BACKUP_APP || typeof b.data !== 'object' || b.data === null) throw new Error('That is not an Agent Console backup')
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) throw new Error('This backup comes from a newer version of the console')
  const entries = Object.entries(b.data).filter(([k, v]) => k.startsWith(STORAGE_PREFIX) && typeof v === 'string')
  if (entries.length === 0) throw new Error('The backup is empty')
  for (const [k, v] of entries) localStorage.setItem(k, v)
  return entries.length
}

export function resetAll() {
  for (const k of appKeys()) localStorage.removeItem(k)
}

export interface StorageHealth {
  persisted: boolean | null
  usedBytes: number
  keys: number
}

export async function readHealth(): Promise<StorageHealth> {
  let persisted: boolean | null = null
  try {
    persisted = (await navigator.storage?.persisted?.()) ?? null
  } catch {
    persisted = null
  }
  let usedBytes = 0
  const keys = appKeys()
  for (const k of keys) usedBytes += k.length + (localStorage.getItem(k)?.length ?? 0)
  return { persisted, usedBytes: usedBytes * 2, keys: keys.length }
}

/** Ask the browser not to evict this origin's storage. May be refused silently. */
export async function requestPersist(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false
  } catch {
    return false
  }
}
