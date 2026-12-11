import { ui } from '../../lib/uiLanguage'
import { LoaderCircle } from './Icons'

export function ConversationLoading() {
  return <div className="loading-state conversation-loading" role="status">
    <LoaderCircle size={48} aria-hidden="true" />
    <span>{ui('正在加载对话…')}</span>
  </div>
}
