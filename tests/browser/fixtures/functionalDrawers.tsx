import { createRoot } from 'react-dom/client'
import { useRef, useState } from 'react'
import { Drawer } from '../../../src/components/common/Drawer'
import { ChatOverlayPanel } from '../../../src/components/ChatOverlayPanel'
import { WorkspaceBrowserPanel } from '../../../src/components/WorkspaceBrowserPanel'
import { ImagePreviewButton } from '../../../src/components/ImagePreviewButton'
import { AttachmentPreview } from '../../../src/features/composer/attachments/AttachmentPreview'
import { CommandPalette } from '../../../src/features/navigation/CommandPalette'
import { WorkbenchTools } from '../../../src/integration/WorkbenchTools'
import { OverlayComposer } from './overlayComposer'
import { themeRootStyle, readThemePreferences, type ThemePreferences } from '../../../src/lib/themePreferences'
import { setUiLanguage } from '../../../src/lib/uiLanguage'
import '../../../src/styles.css'
import '../../../src/features/composer/attachments/AttachmentJobs.css'
setUiLanguage('zh-CN')
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l5sAAAAASUVORK5CYII='
function App() {
  const [theme, setTheme] = useState<ThemePreferences['theme']>('dark')
  const [browser, setBrowser] = useState(false), [preview, setPreview] = useState(false), [terminal, setTerminal] = useState(false)
  const [addresses, setAddresses] = useState(false), [tools, setTools] = useState(false), [search, setSearch] = useState(false)
  const [nestedSearch, setNestedSearch] = useState(false), [draft, setDraft] = useState('initial'), [floating, setFloating] = useState(true)
  const host = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null)
  const closePreview = () => { if (draft !== 'initial' && !window.confirm('Discard changes?')) return; setPreview(false) }
  const toolHost = { error: '', current: null, targets: {}, append: async () => {}, validate: async () => true } as unknown as Parameters<typeof WorkbenchTools>[0]['host']
  return <div ref={host} className={'drawer-qa remote-shell remote-shell--theme-' + theme} style={{ ...themeRootStyle({ ...readThemePreferences(), theme }), display: 'block', height: '100dvh', padding: 24 }}>
    <style>{'.drawer-qa button{margin:2px}.drawer-qa .chat-overlay-panel__body{overflow:auto}.drawer-qa .chat-overlay-panel__body textarea{box-sizing:border-box;width:100%;min-height:160px}.drawer-qa .terminal-dialog__screen{height:100%;min-height:100px}'}</style>
    <label>主题<select aria-label="测试主题" value={theme} onChange={event => setTheme(event.target.value as ThemePreferences['theme'])}>{['light', 'dark', 'warm', 'pixel', 'retro', 'chinese-retro', 'custom'].map(value => <option key={value}>{value}</option>)}</select></label>
    <input aria-label="浮窗外部输入" placeholder="外部输入" />
    <button ref={trigger} onClick={() => setBrowser(true)}>打开文件区</button>
    <button onClick={() => setTerminal(true)}>打开终端</button><button onClick={() => setAddresses(true)}>打开地址</button>
    <button onClick={() => setTools(true)}>打开工具</button><button onClick={() => setSearch(true)}>打开搜索</button>
    <AttachmentPreview token="qa" attachment={{ name: 'notes.txt', content: 'Attachment content stays readable' }} />
    <WorkspaceBrowserPanel floating={floating} hidden={!browser} containerRef={host} onClose={() => setBrowser(false)} onEscape={() => setBrowser(false)}>
      <button onClick={() => setPreview(true)}>打开嵌套文件</button>
      <button onClick={() => setFloating(value => !value)}>切换固定侧栏</button><input aria-label="目录搜索" placeholder="search" />
    </WorkspaceBrowserPanel>
    <ChatOverlayPanel layoutKey="file-preview" ariaLabel="工作区文件预览" backdropLabel="关闭文件预览" header={<strong>File: example.ts</strong>} hidden={!preview} onClose={closePreview}
      onEscape={() => { if (nestedSearch) setNestedSearch(false); else closePreview() }} footer={<span>File footer</span>}>
      <div><button onClick={() => setNestedSearch(true)}>查找文件内容</button>{nestedSearch ? <input aria-label="文件内容搜索" /> : null}
      <textarea aria-label="文件编辑器" value={draft} onChange={event => setDraft(event.target.value)} />
      <ImagePreviewButton name="qa.png" src={image} /></div>
    </ChatOverlayPanel>
    <ChatOverlayPanel layoutKey="terminal" ariaLabel="本机终端" backdropLabel="关闭本机终端" header={<strong>Terminal status</strong>} hidden={!terminal} onClose={() => setTerminal(false)} footer={<button>Terminal shortcut</button>} className="terminal-dialog">
      <div className="terminal-dialog__screen">Terminal content</div>
    </ChatOverlayPanel>
    <ChatOverlayPanel layoutKey="project-addresses" initialPlacement="right" ariaLabel="项目地址" backdropLabel="关闭项目地址" header={<strong>Address table</strong>} hidden={!addresses} onClose={() => setAddresses(false)}><textarea aria-label="地址内容" /></ChatOverlayPanel>
    <WorkbenchTools token="qa" host={toolHost} open={tools} onClose={() => setTools(false)} changes={{}} turnOrder={[]} onOpenFile={() => {}} />
    <CommandPalette open={search} onClose={() => setSearch(false)} context={{ connectionId: null, cwd: '/qa' }} threads={[]} commands={[{ id: 'test', label: 'Test command', run: () => { setSearch(false) } }]} navigate={() => ({ status: 'opened' })} />
    <OverlayComposer theme={theme} themeStyle={themeRootStyle({ ...readThemePreferences(), theme })} />
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
