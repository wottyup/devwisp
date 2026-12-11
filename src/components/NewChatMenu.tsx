import { Plus } from './common/Icons'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import './NewChatMenu.css'

export function NewChatMenu({ open, onOpenChange, disabled, controlsId }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  disabled: boolean
  controlsId: string
}) {
  useUiLanguage()
  const label = open ? ui('取消选择新会话模式') : ui('新建对话')
  return <button className={`icon-button sidebar-new-button new-chat-menu__trigger${open ? ' new-chat-menu__trigger--open' : ''}`}
    type="button" aria-label={label} data-tooltip={label} aria-expanded={open} aria-controls={open ? controlsId : undefined}
    disabled={disabled} onClick={() => onOpenChange(!open)}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        event.preventDefault()
        event.stopPropagation()
        onOpenChange(false)
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      if (!open) onOpenChange(true)
      const focusLast = event.key === 'ArrowUp'
      requestAnimationFrame(() => {
        const choices = document.getElementById(controlsId)?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        const choice = focusLast ? choices?.[choices.length - 1] : choices?.[0]
        choice?.focus({ preventScroll: true })
      })
    }}>
    <Plus size={16} aria-hidden="true" />
  </button>
}
