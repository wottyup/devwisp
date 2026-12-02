// @ts-nocheck
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DevWispPage } from './src/components/DevWispPage'
import { WebToolsSettingsCard } from './src/components/WebToolsSettingsCard'
import { readThemePreferences } from './src/lib/themePreferences'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
setUiLanguage('zh-CN')
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')
function App() {
  const [theme, setTheme] = useState({ ...readThemePreferences(), theme: 'warm' })
  const [group, setGroup] = useState(null)
  const noop = () => {}
  window.qaSetTheme = (name) => setTheme((current) => ({ ...current, theme: name }))
  return <div className="app-root"><DevWispPage token="qa" visible collaborationTasks={window.qaTasks}
    collaboration={{ visible: Boolean(group), selectedId: group, listError: '', onSelect: setGroup, onRefresh: async () => {}, onDissolved: noop, onOpenChat: noop }}
    onOpenCollaboration={setGroup} onUnauthorized={noop} onUnpair={noop} themePreferences={theme} onThemePreferencesChange={setTheme} /></div>
}

// Direct card mount for token-change scenarios: keeps the SAME WebToolsSettingsCard
// instance alive while the token prop changes (no remount), mirroring how a parent
// would swap the pairing token in place.
function DirectCard() {
  const [token, setToken] = useState('qa')
  useEffect(() => {
    window.qaSetToken = (next) => setToken(next)
  }, [])
  return <div className="app-root direct-card"><WebToolsSettingsCard token={token} /></div>
}

const params = new URLSearchParams(window.location.search)
createRoot(document.getElementById('root')!).render(params.get('mode') === 'card' ? <DirectCard /> : <App />)
