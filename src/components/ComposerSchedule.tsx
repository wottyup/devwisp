import { useId, type RefObject } from 'react'
import { getUiLanguage, ui } from '../lib/uiLanguage'
import { Drawer } from './common/Drawer'

export function localDateTimeInputValue(date: Date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return localDate.toISOString().slice(0, 16)
}

export function scheduledTimeLabel(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(getUiLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

interface ComposerScheduleProps {
  open: boolean
  anchor: RefObject<HTMLButtonElement | null>
  value: string
  onChange: (value: string) => void
  onClose: () => void
  disabled: boolean
  onConfirm: () => void
  hint?: string
}

export function ComposerSchedule({ open, anchor, value, onChange, onClose, disabled, onConfirm, hint }: ComposerScheduleProps) {
  const inputId = useId()
  return (
    <Drawer open={open} placement="anchor" anchorRef={anchor} title={ui('定时发送')} returnFocusRef={anchor}
      onClose={onClose} className="app-drawer--panel" defaultWidth={284}>
      <div className="composer-schedule-panel">
        <label className="composer-schedule-panel__label" htmlFor={inputId}>{ui('发送时间')}</label>
        <input id={inputId} className="composer-schedule-panel__input" type="datetime-local" min={localDateTimeInputValue(new Date())}
          value={value} onChange={event => onChange(event.currentTarget.value)} />
        <small>{hint ?? ui('本地时间；无会话时先创建，到点自动发送。')}</small>
        <div className="composer-schedule-panel__actions">
          <button className="composer-schedule-panel__button" type="button" onClick={onClose}>{ui('取消')}</button>
          <button className="composer-schedule-panel__button composer-schedule-panel__button--primary" type="button"
            disabled={!value || disabled} onClick={onConfirm}>{ui('加入排队')}</button>
        </div>
      </div>
    </Drawer>
  )
}
