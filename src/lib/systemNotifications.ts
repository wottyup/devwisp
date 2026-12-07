import { createOnlineNotificationDelivery } from '../features/connectivity/onlineNotifications'

export interface AndroidNotificationBridge {
  changeEndpoint?: () => void
  copyToClipboard?: (text: string) => boolean
  readClipboardText?: () => string | null
  getComposerBottomInsetDp?: () => number
  getExpectedKeyboardInsetDp?: () => number
  getKeyboardInsetDp?: () => number
  getStatusBarInsetDp?: () => number
  requestNotificationPermission?: () => void
  hasNotificationPermission?: () => boolean
  isAppInBackground?: () => boolean
  showSystemNotification?: (title: string, body: string, threadId: string, eventKey: string) => boolean
  consumeNotificationThreadId?: () => string | null
  setStatusBarDarkIcons?: (darkIcons: boolean) => void
  showKeyboard?: () => void
}

declare global {
  interface Window {
    DevWispAndroid?: AndroidNotificationBridge
    DevWispOpenThread?: (threadId: string) => void
    __devwispPendingThreadId?: string
  }
}

const permissionResultEvent = 'devwisp-notification-permission'

export function canRequestSystemNotifications() {
  const android = window.DevWispAndroid
  if (android?.requestNotificationPermission && android.showSystemNotification) return true
  return window.isSecureContext && 'Notification' in window
}

export async function requestSystemNotificationPermission(): Promise<boolean> {
  const android = window.DevWispAndroid
  if (android?.requestNotificationPermission && android.showSystemNotification) {
    try {
      if (android.hasNotificationPermission?.()) return true
    } catch {
      return false
    }

    return new Promise((resolve) => {
      let settled = false
      let timeout = 0
      const finish = (granted: boolean) => {
        if (settled) return
        settled = true
        window.clearTimeout(timeout)
        window.removeEventListener(permissionResultEvent, handlePermissionResult)
        resolve(granted)
      }
      const handlePermissionResult = (event: Event) => {
        const detail = (event as CustomEvent<{ granted?: boolean }>).detail
        finish(detail?.granted === true)
      }
      timeout = window.setTimeout(() => finish(false), 120_000)
      window.addEventListener(permissionResultEvent, handlePermissionResult)
      try {
        android.requestNotificationPermission?.()
      } catch {
        finish(false)
      }
    })
  }

  if (!window.isSecureContext || !('Notification' in window)) return false
  if (Notification.permission === 'granted') return true
  try {
    return await Notification.requestPermission() === 'granted'
  } catch {
    return false
  }
}

let onlineDelivery: ReturnType<typeof createOnlineNotificationDelivery> | undefined

/** Compatibility for existing callers; new sources use NotificationDelivery.notify. */
export function sendSystemNotification(title: string, body: string, threadId: string, eventKey: string) {
  onlineDelivery ??= createOnlineNotificationDelivery(source => notifyThreadOpenedBySystem(source.threadId))
  return onlineDelivery.deliver({
    id: eventKey, dedupeKey: eventKey, kind: 'legacy', occurredAt: Date.now(), title, summary: body,
    source: { connectionId: window.location.origin, threadId },
  }, { enabled: true, content: 'summary' }).status === 'accepted'
}

export function notifyThreadOpenedBySystem(threadId: string) {
  if (!threadId) return
  if (window.DevWispOpenThread) window.DevWispOpenThread(threadId)
  else window.__devwispPendingThreadId = threadId
}
