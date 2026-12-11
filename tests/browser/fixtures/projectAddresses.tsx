import { createRoot } from 'react-dom/client'
import { useCallback, useState } from 'react'
import { ProjectAddressesPanel } from '../../../src/components/ProjectAddressesPanel'
import { themeRootStyle, readThemePreferences } from '../../../src/lib/themePreferences'
import { setUiLanguage } from '../../../src/lib/uiLanguage'
import '../../../src/styles.css'

setUiLanguage('zh-CN')
function App() {
  const [open, setOpen] = useState(true)
  const close = useCallback(() => setOpen(false), [])
  return <div className="remote-shell remote-shell--theme-dark" style={themeRootStyle({ ...readThemePreferences(), theme: 'dark' })}>
    <button onClick={() => setOpen(true)}>打开项目地址</button>
    <ProjectAddressesPanel token="scroll-fixture" visible={open} onClose={close} />
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
