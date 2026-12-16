import { ui } from '../lib/uiLanguage'
import type { WebToolsPolicy } from '../lib/webToolsPolicy'
import './ComposerWebTools.css'

interface ComposerWebToolsSwitchesProps {
  policy: WebToolsPolicy
  onChange: (policy: WebToolsPolicy) => void
  searchDisabled: boolean
  fetchDisabled: boolean
}

export function ComposerWebToolsSwitches({ policy, onChange, searchDisabled, fetchDisabled }: ComposerWebToolsSwitchesProps) {
  return (
    <div className="composer-web-tools__switches" role="group" aria-label={ui('共享搜索/读取')}>
      <button
        className={`composer-web-tools__switch${policy.search ? ' composer-web-tools__switch--on' : ''}`}
        type="button"
        role="switch"
        aria-checked={policy.search}
        disabled={searchDisabled}
        onClick={() => onChange({ ...policy, search: !policy.search })}
      >
        <span className="composer-web-tools__label">{ui('共享搜索')}</span>
        <span className="composer-web-tools__state" aria-hidden="true" />
      </button>
      <button
        className={`composer-web-tools__switch${policy.fetch ? ' composer-web-tools__switch--on' : ''}`}
        type="button"
        role="switch"
        aria-checked={policy.fetch}
        disabled={fetchDisabled}
        onClick={() => onChange({ ...policy, fetch: !policy.fetch })}
      >
        <span className="composer-web-tools__label">{ui('网页读取')}</span>
        <span className="composer-web-tools__state" aria-hidden="true" />
      </button>
    </div>
  )
}
