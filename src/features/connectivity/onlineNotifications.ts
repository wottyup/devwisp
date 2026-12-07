import { NotificationDelivery, notificationIdentity, type NotificationAttempt, type NotificationCapability, type NotificationEvent } from './notifications'

/** The existing online bridge. Native push and external channels are not configured here. */
export function onlineNotificationCapabilities(): NotificationCapability[] {
  const android = window.DevWispAndroid
  let permission: NotificationCapability['permission'] = 'unknown'
  try { if (android?.hasNotificationPermission) permission = android.hasNotificationPermission() ? 'granted' : 'denied' } catch { /* Unknown bridge state. */ }
  return [
    { channel: 'android', support: android?.showSystemNotification ? 'supported' : 'unsupported', permission, scope: 'native-bridge-online' },
    { channel: 'browser', support: window.isSecureContext && 'Notification' in window ? 'supported' : 'unsupported',
      permission: 'Notification' in window ? Notification.permission === 'default' ? 'prompt' : Notification.permission : 'unknown', scope: 'page-online' },
    { channel: 'push', support: 'unsupported', permission: 'unknown', scope: 'unconfigured', reason: 'not-configured' },
    { channel: 'webhook', support: 'unsupported', permission: 'unknown', scope: 'unconfigured', reason: 'not-configured' },
  ]
}

export function createOnlineNotificationDelivery(open: (source: NotificationEvent['source']) => void) {
  const visible = new Map<string, Notification>()
  let storage: Storage | undefined
  try { storage = window.localStorage } catch { /* Private browsing. */ }
  return new NotificationDelivery({
    storage,
    lock: typeof navigator !== 'undefined' && navigator.locks ? async work => await navigator.locks.request('devwisp.notifications.v1', async () => await work()) : undefined,
    close: key => { visible.get(key)?.close(); visible.delete(key) },
    send: (event, content): NotificationAttempt => {
      const android = window.DevWispAndroid
      const body = content === 'summary' ? event.summary ?? '' : ''
      const key = notificationIdentity(event)
      if (android?.showSystemNotification) {
        try {
          if (android.isAppInBackground && !android.isAppInBackground()) return { status: 'suppressed', reason: 'foreground' }
          if (android.hasNotificationPermission && !android.hasNotificationPermission()) return { status: 'suppressed', reason: 'permission' }
          return android.showSystemNotification(event.title, body, event.source.threadId, key)
            ? { status: 'accepted', channel: 'android' } : { status: 'failed', reason: 'native-rejected' }
        } catch { return { status: 'unknown', reason: 'native-result-unconfirmed' } }
      }
      if (document.visibilityState !== 'hidden') return { status: 'suppressed', reason: 'foreground' }
      if (!window.isSecureContext || !('Notification' in window)) return { status: 'suppressed', reason: 'unsupported' }
      if (Notification.permission !== 'granted') return { status: 'suppressed', reason: 'permission' }
      try {
        const notification = new Notification(event.title, { body, icon: '/devwisp-mark.png', tag: key })
        visible.set(key, notification)
        notification.onclose = () => { if (visible.get(key) === notification) visible.delete(key) }
        notification.onclick = () => { window.focus(); open(event.source); notification.close() }
        return { status: 'accepted', channel: 'browser' }
      } catch { return { status: 'failed', reason: 'browser-rejected' } }
    },
  })
}
