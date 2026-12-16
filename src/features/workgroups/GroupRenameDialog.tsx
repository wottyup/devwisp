import { useRef, useState, type FormEvent, type RefObject } from 'react'
import { Drawer } from '../../components/common/Drawer'
import { ui, uiMessage } from '../../lib/uiLanguage'
import { refreshGroups, saveGroup, type Group } from './client'

export function GroupRenameDialog({ token, group, returnFocusRef, onClose }: {
  token: string
  group: Group
  returnFocusRef: RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(group.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !name.trim()) return
    if (name.trim() === group.name) { onClose(); return }
    setBusy(true)
    setError('')
    try {
      await saveGroup(token, { ...group, name: name.trim() })
      refreshGroups()
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('重命名失败，请稍后重试。'))
      refreshGroups()
    } finally {
      setBusy(false)
    }
  }

  return <Drawer open placement="center" className="wg-setup" title={ui('重命名')}
    defaultWidth={420} initialFocusRef={input} returnFocusRef={returnFocusRef} closeDisabled={busy} onClose={onClose}
    footer={<div className="wg-editor-actions">
      {error && <span role="alert">{error}</span>}
      <button className="wg-button" type="button" disabled={busy} onClick={onClose}>{ui('取消')}</button>
      <button className="wg-button wg-primary" type="submit" form="wg-rename" disabled={busy || !name.trim()}>
        {ui(busy ? '保存中' : '保存')}
      </button>
    </div>}>
    <form className="wg-editor" id="wg-rename" onSubmit={event => void submit(event)}>
      <label className="wg-group-name">{ui('群名称')}
        <input ref={input} required maxLength={80} disabled={busy} value={name}
          onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} />
      </label>
    </form>
  </Drawer>
}
