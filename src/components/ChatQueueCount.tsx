import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'

/** The visible conversation's existing queue; empty queues do not add a badge. */
export function ChatQueueCount({ count }: { count: number }) {
  useUiLanguage()
  if (count <= 0) return null
  const label = uiFormat('{0} {1} 条消息', ui('排队'), count)
  return <small className="chat-queue-count" aria-label={label} data-tooltip={label}>{ui('排队')} {count}</small>
}
