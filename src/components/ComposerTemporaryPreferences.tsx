import { Check } from './common/Icons'
import { ui } from '../lib/uiLanguage'

interface ComposerTemporaryPreferencesProps {
  enabled: boolean
  disabled: boolean
  onChange: (enabled: boolean) => void
}

export function ComposerTemporaryPreferences({ enabled, disabled, onChange }: ComposerTemporaryPreferencesProps) {
  return (
    <button className="composer-menu__option composer-menu__temporary" type="button" role="switch"
      aria-checked={enabled} disabled={disabled}
      onPointerDown={event => event.preventDefault()}
      onClick={() => onChange(!enabled)}>
      <span className="composer-menu__option-copy">
        <strong>{ui('仅本次')}</strong>
        <small>{ui('发送后恢复原模型和思考等级')}</small>
      </span>
      {enabled ? <Check size={14} aria-hidden="true" /> : null}
    </button>
  )
}
