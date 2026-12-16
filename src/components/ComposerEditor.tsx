import type { ComponentPropsWithRef, PointerEventHandler } from 'react'
import { ui } from '../lib/uiLanguage'
import { ChevronsUpDown } from './common/Icons'

type ComposerEditorProps = ComponentPropsWithRef<'textarea'> & {
  height: number
  onResizeStart?: PointerEventHandler<HTMLButtonElement>
}

export function ComposerEditor({ height, onResizeStart, ...input }: ComposerEditorProps) {
  return (
    <div className="composer-editor" style={{ height }}>
      {onResizeStart && <button className="composer-resize" type="button" onPointerDown={onResizeStart}
        aria-label={ui('调整输入框高度')} data-tooltip={ui('上下拖动调整输入框高度')}>
        <ChevronsUpDown size={14} />
      </button>}
      <textarea data-chat-composer inputMode="text" enterKeyHint="send" {...input} />
    </div>
  )
}
