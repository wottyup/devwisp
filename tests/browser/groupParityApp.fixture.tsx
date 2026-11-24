// @ts-nocheck
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DevWispPage } from './src/components/DevWispPage'
import { readThemePreferences } from './src/lib/themePreferences'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
setUiLanguage('zh-CN')
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')
function App() {
  const [theme, setTheme] = useState({ ...readThemePreferences(), theme: 'warm' })
  const [group, setGroup] = useState(null)
  const noop = () => {}
  return <div className="app-root"><DevWispPage token="qa" visible collaborationTasks={window.qaTasks}
    collaboration={{ visible: Boolean(group), selectedId: group, listError: '', onSelect: setGroup, onRefresh: async () => {}, onDissolved: noop, onOpenChat: noop }}
    onOpenCollaboration={setGroup} onUnauthorized={noop} onUnpair={noop} themePreferences={theme} onThemePreferencesChange={setTheme} /></div>
}
createRoot(document.getElementById('root')!).render(<App />)
