import { createRoot } from 'react-dom/client'
import App from '../../../src/App'
import { setUiLanguage } from '../../../src/lib/uiLanguage'
import '../../../src/styles.css'
setUiLanguage('zh-CN')
createRoot(document.getElementById('root')!).render(<App />)
