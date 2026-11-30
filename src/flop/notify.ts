import { toast } from 'sonner'
import { STORAGE_PREFIX, lsRead, lsWrite } from './storage'

export type NotifyKind = 'claim' | 'balance'
export type NotifyLevel = 'ok' | 'info' | 'warn' | 'error'

export interface NotifyPrefs {
  /** Show an in-app toast. */
  toasts: boolean
  /** Also use system notifications (needs browser permission). */
  desktop: boolean
  /** Only send system notifications while this tab is in the background. */
  backgroundOnly: boolean
  claims: boolean
  balance: boolean
}

export const NOTIFY_KEY = `${STORAGE_PREFIX}notify-v1`

export const DEFAULT_PREFS: NotifyPrefs = { toasts: true, desktop: false, backgroundOnly: true, claims: true, balance: true }

export function loadPrefs(): NotifyPrefs {
  return { ...DEFAULT_PREFS, ...lsRead<Partial<NotifyPrefs>>(NOTIFY_KEY, {}) }
}

export function savePrefs(p: NotifyPrefs) {
  lsWrite(NOTIFY_KEY, p)
}

export type DesktopSupport = 'unsupported' | NotificationPermission

export function desktopSupport(): DesktopSupport {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

export async function requestDesktopPermission(): Promise<DesktopSupport> {
  if (typeof Notification === 'undefined') return 'unsupported'
  try {
    return await Notification.requestPermission()
  } catch {
    return Notification.permission
  }
}

const TITLES: Record<NotifyKind, string> = { claim: 'Faucet claim', balance: 'Balance changed' }

/** Decide whether a message passes the user's settings. Pure, so it is easy to test. */
export function shouldNotify(prefs: NotifyPrefs, kind: NotifyKind): boolean {
  return kind === 'claim' ? prefs.claims : prefs.balance
}

export function shouldUseDesktop(prefs: NotifyPrefs, permission: DesktopSupport, tabHidden: boolean): boolean {
  return prefs.desktop && permission === 'granted' && (!prefs.backgroundOnly || tabHidden)
}

export function emitNotification(kind: NotifyKind, level: NotifyLevel, text: string) {
  const prefs = loadPrefs()
  if (!shouldNotify(prefs, kind)) return

  if (prefs.toasts) {
    const show = level === 'ok' ? toast.success : level === 'warn' ? toast.warning : level === 'error' ? toast.error : toast.info
    show(`${TITLES[kind]}: ${text}`)
  }
  if (shouldUseDesktop(prefs, desktopSupport(), typeof document !== 'undefined' && document.hidden)) {
    try {
      new Notification(TITLES[kind], { body: text, tag: `flop-agent-${kind}` })
    } catch {
      /* some embedded browsers block system notifications */
    }
  }
}
