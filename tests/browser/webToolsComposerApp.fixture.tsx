// @ts-nocheck
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DevWispPage } from './src/components/DevWispPage'
import { readThemePreferences } from './src/lib/themePreferences'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'

setUiLanguage('zh-CN')
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')

function App() {
  const [theme, setTheme] = useState(readThemePreferences)
  const noop = () => {}
  return <div className="app-root"><DevWispPage token="qa" visible
    onUnauthorized={noop} onUnpair={noop} themePreferences={theme} onThemePreferencesChange={setTheme} /></div>
}

createRoot(document.getElementById('root')!).render(<App />)
