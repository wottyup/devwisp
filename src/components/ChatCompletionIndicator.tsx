import { LoaderCircle } from './common/Icons'
import { ui } from '../lib/uiLanguage'
import './ChatCompletionIndicator.css'

/** Selection is shown by the pane frame; green is reserved for unread replies. */
export function ChatCompletionIndicator({ unread, running = false }: { unread: boolean; running?: boolean }) {
  if (running) return <span className="chat-completion-indicator__running" role="status" aria-label={ui('正在回复')} data-tooltip={ui('正在回复')}>
    <LoaderCircle size={12} className="spin" aria-hidden="true" />
  </span>
  if (!unread) return null
  return <span className="thread-row__completion-dot" role="status" aria-label={ui('回复已完成，未读')} data-tooltip={ui('回复已完成，未读')} />
}
