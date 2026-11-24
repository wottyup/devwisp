import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { LoaderCircle } from 'lucide-react'
import { ui, uiMessage, useUiLanguage } from '../lib/uiLanguage'

interface Props {
  busy: boolean
  error: string
  onConfirm: (name: string) => Promise<void>
  onClose: () => void
  onChange: () => void
}

export function GroupNameDialog({ busy, error, onConfirm, onClose, onChange }: Props) {
  useUiLanguage()
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState('')
  const name = draft.trim().replace(/\s+/g, ' ')
  const invalid = name.length > 72 || /[\x00-\x1f\x7f]/.test(name)

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!busy && name && !invalid) void onConfirm(name)
  }

  return (
    <dialog ref={dialog} className="group-name-dialog" aria-labelledby="group-name-title" aria-busy={busy}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault()
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault()
          event.stopPropagation()
          if (!busy) onClose()
        }
      }}
      onClick={(event) => {
        if (busy || event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose()
      }}>
      <form className="thread-rename-dialog" onSubmit={submit}>
        <div className="thread-rename-dialog__heading"><h2 id="group-name-title">{ui('新建协同群')}</h2></div>
        <label htmlFor="group-name-input">{ui('群名称')}</label>
        <input id="group-name-input" type="text" value={draft} maxLength={72} autoComplete="off" autoFocus
          placeholder={ui('请输入群名称')} disabled={busy} aria-describedby={error ? 'group-name-error' : undefined}
          onChange={(event) => { setDraft(event.target.value); onChange() }} />
        {error ? <p className="thread-rename-dialog__error" id="group-name-error" role="alert">{uiMessage(error)}</p> : null}
        <div className="thread-rename-dialog__actions">
          <button type="button" disabled={busy} onClick={onClose}>{ui('取消')}</button>
          <button type="submit" disabled={busy || !name || invalid}>{busy ? <><LoaderCircle className="spin" size={14} />{ui('正在创建…')}</> : ui('创建群聊')}</button>
        </div>
      </form>
    </dialog>
  )
}
