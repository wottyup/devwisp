import { StrictMode, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { Tooltip, TooltipProvider } from '../../src/components/common/Tooltip'
import { ComposerMenu } from '../../src/components/ComposerMenu'
import { ComposerActions } from '../../src/components/ComposerActions'
import { themeRootStyle, type AppTheme } from '../../src/lib/themePreferences'
import '../../src/styles.css'

const theme = new URLSearchParams(location.search).get('theme') || 'dark'
const custom = themeRootStyle({ theme: 'custom', customBackgroundColor: '#223344', customModuleColor: '#334455', customModuleTransparency: 70, customTextColor: '#f2e7d0', customBackgroundTransparency: 0, customBackgroundPositionX: 50, customBackgroundPositionY: 50, customBackgroundZoom: 100, fontSizeAdjustment: 2, letterSpacingPercent: 2, systemNotificationsEnabled: false })
function Fixture() {
  const [content, setContent] = useState('初始提示')
  const [removed, setRemoved] = useState(false)
  const [clicks, setClicks] = useState(0)
  const [adjacentClicks, setAdjacentClicks] = useState(0)
  const scheduleButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const switchPane = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      document.getElementById(event.key === 'ArrowRight' ? 'composer-b' : 'composer-a')?.focus()
    }
    window.addEventListener('keydown', switchPane)
    return () => window.removeEventListener('keydown', switchPane)
  }, [])
  return <div className={`remote-shell remote-shell--theme-${theme}`} data-theme={theme} style={{ ...custom, display: 'block', padding: 32, fontFamily: 'monospace' } as CSSProperties}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20 }}>
      <Tooltip content="复制完整说明" description="Ctrl+C"><button id="copy" style={{ position: 'fixed', zIndex: 2, top: 350, left: 100 }} aria-label="复制" aria-describedby="existing" onClick={() => setClicks(value => value + 1)}><span>复制</span></button></Tooltip>
      <button id="adjacent" style={{ position: 'fixed', top: 390, left: 100 }} onClick={() => setAdjacentClicks(value => value + 1)}>邻近操作</button><output id="adjacent-clicks">{adjacentClicks}</output>
      <span id="existing" hidden>已有说明</span><output id="clicks">{clicks}</output>
      <button id="disabled" disabled data-tooltip="暂不可用的原因">禁用按钮</button>
      <span id="plain" data-tooltip={'/长路径'.repeat(100)}>文件名称</span>
      <button id="legacy" title="动态第三方原生提示">第三方</button>
      <button id="dynamic" data-tooltip={content} onClick={() => setContent('更新后的说明')}>动态说明</button>
      <button id="change" onClick={() => setContent('更新后的说明')}>更新说明</button>
      <button id="nested" data-tooltip="外层说明">外层<span id="inner" data-tooltip="内层说明">内层</span><span id="empty" data-tooltip="">无提示</span></button>
      {!removed && <button id="removable" data-tooltip="移除后关闭">待移除</button>}
      <button id="remove" onClick={() => setRemoved(true)}>移除</button>
      <button id="open-modal" onClick={() => document.querySelector('dialog')!.showModal()}>打开原生对话框</button>
      <dialog><button id="modal-trigger" data-tooltip="对话框内部提示">对话框按钮</button></dialog>
      <div style={{ overflow: 'hidden', width: 40, height: 35 }}><button id="clipped" data-tooltip="超出裁剪仍可见">裁剪</button></div>
    </div>
    <section id="composer-fixture" style={{ marginTop: 20 }}>
      <textarea id="composer-a" aria-label="窗口一输入框" data-tooltip="旧版发送快捷键说明" aria-description="Ctrl+Enter 立即发送；Ctrl+←/→ 切换并发窗口" />
      <textarea id="composer-b" aria-label="窗口二输入框" data-tooltip="旧版发送快捷键说明" />
      <input id="text-field" aria-label="搜索" title="旧版输入提示" />
      <select id="select-field" aria-label="选项" data-tooltip="重复选项提示"><option>当前选项</option></select>
      <div id="editor" contentEditable role="textbox" aria-label="编辑器" data-tooltip="重复编辑提示" />
      <div id="model-menu"><ComposerMenu label="模型" value="codex" options={[{ value: 'codex', label: 'Codex' }]} emptyLabel="选择模型" open={false} onOpenChange={() => {}} onChange={() => {}} portalTheme={theme as AppTheme} portalThemeStyle={{}} /></div>
      <div id="disabled-menu"><ComposerMenu label="模型" value="codex" options={[{ value: 'codex', label: 'Codex' }]} emptyLabel="选择模型" open={false} disabled hint="当前模型不可用" onOpenChange={() => {}} onChange={() => {}} portalTheme={theme as AppTheme} portalThemeStyle={{}} /></div>
      <ComposerActions attachSelectedFiles={async () => {}} canAttachFiles canCompose canContinue={false} canSend composerEngine="codex" continuationLabel={undefined} continueWithSendButton={false} editingQueuedMessageId={null} imagesReady isInterrupting={false} isRunning={false} mobileLayout={false} onContinue={() => {}} onInterrupt={() => {}} onRefresh={() => {}} readingDocuments={false} readingImages={false} scheduleButton={scheduleButton} sending={false} showCodexPreferences stopWithSendButton={false} toggleSchedulePanel={() => {}} writerConflict={false} />
    </section>
    {(['top', 'bottom', 'left', 'right'] as const).map((side, index) => <button key={side} id={`edge-${side}`} data-tooltip={'边缘长说明'.repeat(20)} data-tooltip-placement={side} style={{ position: 'fixed', ...([{ left: 2, top: 2 }, { right: 2, bottom: 2 }, { left: 2, top: '50%' }, { right: 2, top: '50%' }][index]) }}>边缘</button>)}
    {createPortal(<button id="portal" data-tooltip="Portal 提示" style={{ position: 'fixed', bottom: 40, left: '50%' }}>Portal</button>, document.body)}
  </div>
}
createRoot(document.getElementById('root')!).render(<StrictMode><TooltipProvider><Fixture /></TooltipProvider></StrictMode>)
