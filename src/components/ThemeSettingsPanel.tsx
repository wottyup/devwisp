import { Bell, BellOff, ImagePlus, Info, Keyboard, Languages, Link2, LoaderCircle, LogOut, Monitor, Palette, Search, Server, ShieldCheck, X } from './common/Icons'
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react'
import { type CPAUsageSettings } from '../lib/cpaUsageStats'
import { devwispClient, type MCPApprovalGrant } from '../lib/devwispClient'
import { readActiveSettingsSection, saveActiveSettingsSection, type SettingsSectionId } from '../lib/settingsSectionState'
import { defaultSidebarChatShortcuts, formatSidebarChatShortcut, isReservedSidebarChatShortcut, isSidebarChatShortcutModifierKey, sameSidebarChatShortcut, sidebarChatShortcutFromEvent, type SidebarChatShortcutAction, type SidebarChatShortcuts } from '../lib/sidebarChatShortcuts'
import { canRequestSystemNotifications, requestSystemNotificationPermission } from '../lib/systemNotifications'
import { isCompactThemeBackgroundImage, normalizeBackgroundPosition, normalizeBackgroundZoom, normalizeFontSizeAdjustment, normalizeHexColor, normalizeLetterSpacingPercent, normalizeModuleTransparency, normalizeTransparency, type AppTheme, type ThemePreferences } from '../lib/themePreferences'
import { type TranslationPreferences } from '../lib/translationPreferences'
import { setUiLanguage, ui, uiMessage, useUiLanguage, type UiLanguage } from '../lib/uiLanguage'
import { AntigravitySettings } from './AntigravitySettings'
import { ApprovalTypeSettingsCard } from './ApprovalTypeSettingsCard'
import { CPAUsageSettingsCard } from './CPAUsageSettingsCard'
import { DeepSeekSettings } from './DeepSeekSettings'
import { NativeEngineConfigCard } from './NativeEngineConfigCard'
import { SshMcpSettingsCard } from './SshMcpSettingsCard'
import { WebToolsSettingsCard } from './WebToolsSettingsCard'
import { MobilePairingCard } from './MobilePairingCard'
import { TranslationSelect } from './TranslationSelect'
import { TranslationSettingsCard } from './TranslationSettingsCard'
import { EngineBrandIcon } from './chatShared'

type PixelThemeIconName = 'theme' | 'display' | 'chat' | 'notification' | 'about'

function PixelThemeIcon({ name, theme }: { name: PixelThemeIconName; theme: AppTheme }) {
  if (theme === 'pixel') return <img className="pixel-theme-icon" src={`/pixel-theme/icons/${name}.png`} alt="" aria-hidden="true" />
  if (theme === 'chinese-retro') return <img className="chinese-retro-theme-icon" src={`/chinese-retro/icons/${name}-cool.png`} alt="" aria-hidden="true" />
  return null
}

const maxThemeImageUploadSize = 20 * 1024 * 1024

const maxThemeImageEdge = 1_920

function optimizeThemeBackgroundImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = document.createElement('img')
    const sourceUrl = URL.createObjectURL(file)
    image.onload = () => {
      URL.revokeObjectURL(sourceUrl)
      try {
        const longestEdge = Math.max(image.naturalWidth, image.naturalHeight)
        if (!longestEdge) throw new Error('图片尺寸无效。')
        let scale = Math.min(1, maxThemeImageEdge / longestEdge)
        let smallestResult = ''
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const width = Math.max(1, Math.round(image.naturalWidth * scale))
          const height = Math.max(1, Math.round(image.naturalHeight * scale))
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const context = canvas.getContext('2d')
          if (!context) throw new Error('浏览器不支持图片处理。')
          context.drawImage(image, 0, 0, width, height)
          for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5, 0.4]) {
            const dataUrl = canvas.toDataURL('image/webp', quality)
            if (!smallestResult || dataUrl.length < smallestResult.length) smallestResult = dataUrl
            if (isCompactThemeBackgroundImage(dataUrl)) {
              resolve(dataUrl)
              return
            }
          }
          scale *= 0.72
        }
        if (isCompactThemeBackgroundImage(smallestResult)) {
          resolve(smallestResult)
          return
        }
        throw new Error('图片无法压缩到浏览器可保存的大小。')
      } catch (reason) {
        reject(reason instanceof Error ? reason : new Error('背景图片处理失败。'))
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(sourceUrl)
      reject(new Error('背景图片读取失败。'))
    }
    image.src = sourceUrl
  })
}

export function MCPApprovalsCard({ token }: { token: string }) {
  useUiLanguage()
  const [approvals, setApprovals] = useState<MCPApprovalGrant[]>([])
  const [loading, setLoading] = useState(true)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setMessage(null)
    void devwispClient.mcpApprovals(token).then(({ approvals: next }) => {
      if (!cancelled) setApprovals(next)
    }).catch((reason) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : '读取 MCP 授权失败。')
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [token])

  async function revoke(grant: MCPApprovalGrant) {
    setRevokingId(grant.id)
    setError(null)
    setMessage(null)
    try {
      await devwispClient.revokeMCPApproval(token, grant.id)
      setApprovals((current) => current.filter((item) => item.id !== grant.id))
      setMessage('已撤销；下一次匹配的调用会重新询问。')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '撤销失败。')
    } finally {
      setRevokingId(null)
    }
  }

  return <section className="theme-settings-card theme-settings-card--page mcp-approvals-card" aria-label={ui("MCP 自动批准")}>
    <div className="theme-settings-card__heading">
      <div><h2><ShieldCheck size={17} />{ui("MCP 自动批准")}</h2><p>{ui("这里保存了你在聊天弹窗中选择的「始终允许」。")}</p></div>
    </div>
    <div className="mcp-approvals-body">
      {loading ? <p className="mcp-approvals-empty" role="status">{ui("正在读取授权…")}</p> : null}
      {!loading && approvals.length === 0 && !error ? <p className="mcp-approvals-empty">{ui("还没有「始终允许」的 MCP 授权。")}</p> : null}
      {approvals.map((grant) => <div className="mcp-approvals-grant" key={grant.id}>
        <div className="mcp-approvals-grant__info">
          <strong>{grant.serverName}{grant.scope === 'tool' ? ` · ${grant.toolName ?? ''}` : ''}</strong>
          <small>{grant.scope === 'tool' ? ui('仅此工具') : ui('该 MCP 服务器的所有工具')}</small>
        </div>
        <div className="mcp-approvals-actions"><button type="button" disabled={revokingId !== null} onClick={() => void revoke(grant)}>{revokingId === grant.id ? ui('撤销中…') : ui('撤销授权')}</button></div>
      </div>)}
      {message ? <p className="mcp-approvals-feedback" role="status">{uiMessage(message)}</p> : null}
      {error ? <p className="mcp-approvals-feedback mcp-approvals-feedback--error" role="alert">{uiMessage(error)}</p> : null}
      <p className="mcp-approvals-note">{ui("自动批准仅跳过 MCP 工具调用确认，工具自身的权限限制仍然生效。")}</p>
    </div>
  </section>
}

export const ThemeSettingsPanel = memo(function ThemeSettingsPanel({ token, preferences, onChange, onClose, onUnpair, chatShortcuts, onChatShortcutsChange, cpaUsageSettings, onCPAUsageSettingsChange, translation, onTranslationChange, onTranslationConfigSaved }: {
  token: string
  preferences: ThemePreferences
  onChange: (next: ThemePreferences) => void
  onClose: () => void
  onUnpair: () => void | Promise<void>
  chatShortcuts: SidebarChatShortcuts
  onChatShortcutsChange: (next: SidebarChatShortcuts) => void
  cpaUsageSettings: CPAUsageSettings
  onCPAUsageSettingsChange: (next: CPAUsageSettings) => void
  translation: TranslationPreferences
  onTranslationChange: (next: TranslationPreferences) => void
  onTranslationConfigSaved: () => void
}) {
  const uiLanguage = useUiLanguage()
  const [imageError, setImageError] = useState<string | null>(null)
  const [imageProcessing, setImageProcessing] = useState(false)
  const [notificationError, setNotificationError] = useState<string | null>(null)
  const [notificationRequestPending, setNotificationRequestPending] = useState(false)
  const [recordingShortcut, setRecordingShortcut] = useState<SidebarChatShortcutAction | null>(null)
  const [shortcutMessage, setShortcutMessage] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(readActiveSettingsSection)
  const [nativeConfigDirty, setNativeConfigDirty] = useState(false)
  const settingsNavRef = useRef<HTMLElement>(null)
  const settingsContentRef = useRef<HTMLDivElement>(null)
  const backgroundCropDrag = useRef<{
    pointerId: number
    clientX: number
    clientY: number
    width: number
    height: number
    positionX: number
    positionY: number
  } | null>(null)
  const fontSizeAdjustment = normalizeFontSizeAdjustment(preferences.fontSizeAdjustment)
  const letterSpacingPercent = normalizeLetterSpacingPercent(preferences.letterSpacingPercent)
  const themeOptions: Array<{ value: AppTheme; label: string; description: string; previewClass: string }> = [
    { value: 'light', label: ui('白色'), description: ui('清爽明亮'), previewClass: 'theme-option__preview--light' },
    { value: 'dark', label: ui('黑色'), description: ui('低光阅读'), previewClass: 'theme-option__preview--dark' },
    { value: 'warm', label: ui('暖色'), description: ui('柔和纸感'), previewClass: 'theme-option__preview--warm' },
    { value: 'chinese-retro', label: ui('中国复古'), description: ui('青黛山水与冷白灰青纹样'), previewClass: 'theme-option__preview--chinese-retro' },
    { value: 'retro', label: ui('旧网页'), description: ui('早期 WWW 文档'), previewClass: 'theme-option__preview--retro' },
    { value: 'pixel', label: ui('像素风'), description: ui('8-bit 像素界面'), previewClass: 'theme-option__preview--pixel' },
    { value: 'custom', label: ui('自定义主题'), description: ui('颜色、图片与透明度'), previewClass: 'theme-option__preview--custom' },
  ]
  const shortcutReferenceGroups = [
    {
      title: '消息与导航', shortcuts: [
        { label: '发送消息', description: '在消息输入框中按 Enter 发送，Shift+Enter 换行。', keys: ['Enter', 'Shift+Enter'] },
        { label: '立即发送或插队', description: '排队消息编辑时请先结束编辑；Ctrl+Enter 在 Codex 模式立即发送或插队，Claude Code 模式提交到当前会话并在当前回复结束后处理。', keys: ['Ctrl+Enter'] },
        { label: '展开或收起排队消息', description: '有排队消息且输入框为空时使用。', keys: ['Ctrl+↑', 'Ctrl+↓'] },
        { label: '切换并发窗口', description: '打开多个并发窗口时，在窗口之间切换。', keys: ['Ctrl+←', 'Ctrl+→'] },
        { label: '多选聊天', description: '按住 Ctrl/⌘ 单击左侧聊天标题进行多选，再次单击可取消选中。', keys: ['Ctrl/⌘+单击'] },
        { label: '删除选中聊天', description: '焦点位于左侧栏且已选中聊天时打开删除确认；Esc 退出多选。', keys: ['Delete', 'Esc'] },
        { label: '提交自定义回答', description: '在需要 AI 回答的文本框中提交；Shift+Enter 换行。', keys: ['Enter', 'Shift+Enter'] },
        { label: '关闭或中断当前操作', description: '关闭菜单或浮层、取消编辑；审批弹窗中会拒绝请求，回复进行中时会暂停回复。', keys: ['Esc'] },
      ]
    },
    {
      title: '文件编辑', shortcuts: [
        { label: '保存文件修改', description: '文件预览处于编辑状态时保存修改。', keys: ['Ctrl/⌘+S'] },
        { label: '插入缩进', description: '在文件预览编辑器中插入两个空格。', keys: ['Tab'] },
      ]
    },
    {
      title: '上下文菜单', shortcuts: [
        { label: '执行菜单项', description: '菜单打开且焦点不在输入框时，按项目旁显示的数字；Delete 执行删除。', keys: ['1–9', '0', 'Delete'] },
        { label: '复制选中文本', description: '选中文本的操作菜单打开时，复制选中内容。', keys: ['Ctrl/⌘+C'] },
      ]
    },
    {
      title: '下拉菜单与取景', shortcuts: [
        { label: '浏览下拉选项', description: '聚焦自定义下拉框后打开并浏览选项；Home/End 跳到首尾，Esc 关闭。', keys: ['↑/↓', 'Home/End', 'Enter/Space', 'Esc'] },
        { label: '微调背景取景', description: '上传背景图片后，先聚焦预览图；方向键移动 2%，Shift+方向键移动 10%。', keys: ['方向键', 'Shift+方向键'] },
      ]
    },
    {
      title: '面板尺寸', shortcuts: [
        { label: '调整文件区宽度', description: '先聚焦右侧文件区分隔条；Home/End 调到最窄或最宽。', keys: ['←/→', 'Home', 'End'] },
        { label: '调整浮层高度', description: '先聚焦浮层底部手柄；Shift 加大步幅，Home/End 调到最小或最大。', keys: ['↑/↓', 'Shift+↑/↓', 'Home/End'] },
      ]
    },
  ] as const
  const mobilePairingNavigation = { id: 'connections' as const, label: ui('连接管理'), icon: <Link2 size={17} />, keywords: 'connection pairing qr qrcode mobile phone network address 配对 匹配码 扫码 二维码 手机 局域网 内网穿透' }
  const navigationGroups: Array<{ label: string; items: Array<{ id: SettingsSectionId; label: string; icon: ReactNode }> }> = [
    {
      label: ui('外观'), items: [
        { id: 'theme', label: ui('主题'), icon: <Palette size={17} /> },
        { id: 'display', label: ui('显示'), icon: <Monitor size={17} /> },
      ]
    },
    {
      label: ui('聊天'), items: [
        { id: 'translation', label: ui('聊天翻译'), icon: <Languages size={17} /> },
        { id: 'chat-shortcuts', label: ui('快捷键'), icon: <Keyboard size={17} /> },
      ]
    },
    {
      label: ui('连接'), items: [
        mobilePairingNavigation,
        { id: 'codex-config', label: 'Codex API', icon: <EngineBrandIcon engine="codex" size={17} /> },
        { id: 'claude-config', label: 'Claude Code API', icon: <EngineBrandIcon engine="claude-code" size={17} /> },
        { id: 'deepseek-config', label: 'DeepSeek API', icon: <EngineBrandIcon engine="deepseek-harness" size={17} /> },
        { id: 'antigravity-config', label: 'Antigravity', icon: <EngineBrandIcon engine="antigravity" size={17} /> },
        { id: 'cpa-manager', label: ui('token使用量查询'), icon: <Link2 size={17} /> },
        { id: 'ssh-mcp', label: ui('SSH MCP 服务器'), icon: <Server size={17} /> },
        { id: 'web-tools', label: ui('共享网页工具'), icon: <Search size={17} /> },
        { id: 'mcp-approvals', label: ui('自动批准'), icon: <ShieldCheck size={17} /> },
      ]
    },
    {
      label: ui('其他'), items: [
        { id: 'system-notifications', label: ui('系统通知'), icon: <Bell size={17} /> },
        { id: 'about', label: ui('关于'), icon: <Info size={17} /> },
      ]
    },
  ]

  useLayoutEffect(() => {
    const nav = settingsNavRef.current
    const selected = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !selected) return

    const navBounds = nav.getBoundingClientRect()
    const selectedBounds = selected.getBoundingClientRect()
    if (selectedBounds.left < navBounds.left) nav.scrollLeft -= navBounds.left - selectedBounds.left + 12
    if (selectedBounds.right > navBounds.right) nav.scrollLeft += selectedBounds.right - navBounds.right + 12
    if (selectedBounds.top < navBounds.top) nav.scrollTop -= navBounds.top - selectedBounds.top + 12
    if (selectedBounds.bottom > navBounds.bottom) nav.scrollTop += selectedBounds.bottom - navBounds.bottom + 12
  }, [activeSection])

  function selectSection(sectionId: SettingsSectionId) {
    if (sectionId === activeSection) return
    if (nativeConfigDirty && !window.confirm(ui('未保存的 API 配置会丢失，继续切换吗？'))) return
    if (activeSection === 'chat-shortcuts' && recordingShortcut) {
      setRecordingShortcut(null)
      setShortcutMessage('已取消录制。')
    }
    const engineConfigSections: readonly SettingsSectionId[] = ['codex-config', 'claude-config', 'deepseek-config']
    const switchingEngineConfig = engineConfigSections.includes(activeSection) && engineConfigSections.includes(sectionId)
    setActiveSection(sectionId)
    saveActiveSettingsSection(sectionId)
    if (!switchingEngineConfig) settingsContentRef.current?.scrollTo({ top: 0 })
  }

  function closeWithConfigCheck() {
    if (nativeConfigDirty && !window.confirm(ui('未保存的 API 配置会丢失，继续离开吗？'))) return
    onClose()
  }

  function unpairWithConfigCheck() {
    if (nativeConfigDirty && !window.confirm(ui('未保存的 API 配置会丢失，继续退出吗？'))) return
    void onUnpair()
  }

  useEffect(() => {
    if (!recordingShortcut) return
    const handleShortcutRecording = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      event.stopPropagation()

      if (event.key === 'Escape') {
        event.stopImmediatePropagation()
        setRecordingShortcut(null)
        setShortcutMessage('已取消录制。')
        return
      }
      if (isSidebarChatShortcutModifierKey(event.key)) return
      if (isReservedSidebarChatShortcut(event)) {
        setShortcutMessage('这个组合键已被占用或由浏览器保留，请换一个。')
        return
      }

      const recordedShortcut = sidebarChatShortcutFromEvent(event)
      if (!recordedShortcut) {
        setShortcutMessage('请同时按住 Ctrl、Alt、Shift 或 ⌘，再按一个按键。')
        return
      }
      const otherAction = recordingShortcut === 'previous' ? 'next' : 'previous'
      if (sameSidebarChatShortcut(recordedShortcut, chatShortcuts[otherAction])) {
        setShortcutMessage('这个快捷键已分配给另一个方向，请换一个。')
        return
      }

      onChatShortcutsChange({ ...chatShortcuts, [recordingShortcut]: recordedShortcut })
      setRecordingShortcut(null)
      setShortcutMessage(`${recordingShortcut === 'previous' ? '上一条' : '下一条'}快捷键已更新为 ${formatSidebarChatShortcut(recordedShortcut)}。`)
    }

    window.addEventListener('keydown', handleShortcutRecording, true)
    return () => window.removeEventListener('keydown', handleShortcutRecording, true)
  }, [chatShortcuts, onChatShortcutsChange, recordingShortcut])

  function toggleShortcutRecording(action: SidebarChatShortcutAction) {
    if (recordingShortcut === action) {
      setRecordingShortcut(null)
      setShortcutMessage('已取消录制。')
      return
    }
    setRecordingShortcut(action)
    setShortcutMessage(`正在录制${action === 'previous' ? '上一条' : '下一条'}快捷键；按下组合键，Esc 取消。`)
  }

  function resetChatShortcuts() {
    setRecordingShortcut(null)
    onChatShortcutsChange({
      previous: { ...defaultSidebarChatShortcuts.previous },
      next: { ...defaultSidebarChatShortcuts.next },
    })
    setShortcutMessage('已恢复默认快捷键。')
  }

  async function updateBackgroundImage(file: File | undefined) {
    setImageError(null)
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setImageError('请选择图片文件。')
      return
    }
    if (file.size > maxThemeImageUploadSize) {
      setImageError('背景原图不能超过 20 MB。')
      return
    }
    setImageProcessing(true)
    try {
      const customBackgroundImage = await optimizeThemeBackgroundImage(file)
      onChange({
        ...preferences,
        customBackgroundImage,
        customBackgroundPositionX: 50,
        customBackgroundPositionY: 50,
        customBackgroundZoom: 100,
      })
    } catch (reason) {
      setImageError(reason instanceof Error ? reason.message : '背景图片处理失败。')
    } finally {
      setImageProcessing(false)
    }
  }

  async function updateSystemNotifications(enabled: boolean) {
    setNotificationError(null)
    if (!enabled) {
      onChange({ ...preferences, systemNotificationsEnabled: false })
      return
    }
    if (!canRequestSystemNotifications()) {
      setNotificationError('系统通知需要安装 Android 应用，或通过 HTTPS 安全连接打开网页。')
      return
    }
    setNotificationRequestPending(true)
    try {
      const granted = await requestSystemNotificationPermission()
      if (granted) onChange({ ...preferences, systemNotificationsEnabled: true })
      else setNotificationError('没有获得通知权限。请在系统设置中允许 Dev Wisp 发送通知后重试。')
    } catch {
      setNotificationError('请求通知权限失败，请重试。')
    } finally {
      setNotificationRequestPending(false)
    }
  }

  function updateBackgroundPosition(positionX: number, positionY: number) {
    onChange({
      ...preferences,
      customBackgroundPositionX: normalizeBackgroundPosition(positionX),
      customBackgroundPositionY: normalizeBackgroundPosition(positionY),
    })
  }

  function handleBackgroundPreviewPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!preferences.customBackgroundImage) return
    const bounds = event.currentTarget.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    backgroundCropDrag.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      width: bounds.width,
      height: bounds.height,
      positionX: normalizeBackgroundPosition(preferences.customBackgroundPositionX),
      positionY: normalizeBackgroundPosition(preferences.customBackgroundPositionY),
    }
  }

  function handleBackgroundPreviewPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = backgroundCropDrag.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateBackgroundPosition(
      drag.positionX - ((event.clientX - drag.clientX) / drag.width) * 100,
      drag.positionY - ((event.clientY - drag.clientY) / drag.height) * 100,
    )
  }

  function endBackgroundPreviewPointer(event: ReactPointerEvent<HTMLButtonElement>) {
    if (backgroundCropDrag.current?.pointerId !== event.pointerId) return
    backgroundCropDrag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return (
    <main className="theme-settings-panel theme-settings-panel--navigation" aria-label={ui("设置")}>
      <header className="theme-settings-panel__header">
        <h1>{ui("设置")}</h1>
        <button className="icon-button theme-settings-panel__close" type="button" aria-label={ui("返回对话")} onClick={closeWithConfigCheck}><X size={18} /></button>
      </header>

      <div className="theme-settings-panel__layout">
        <nav className="theme-settings-panel__nav" ref={settingsNavRef} aria-label={ui("设置分类")}>
          {navigationGroups.map((group) => <div className="theme-settings-panel__nav-group" key={group.label}>
            <h2>{group.label}</h2>
            {group.items.map((item) => <button
              className={`theme-settings-panel__nav-item${activeSection === item.id ? ' theme-settings-panel__nav-item--active' : ''}`}
              key={item.id}
              type="button"
              aria-current={activeSection === item.id ? 'page' : undefined}
              aria-controls={`settings-section-${item.id}`}
              onClick={() => selectSection(item.id)}
            >{item.icon}<span>{item.label}</span></button>)}
          </div>)}
          <div className="theme-settings-panel__session">
            <button className="theme-settings-panel__nav-item" type="button" onClick={unpairWithConfigCheck} data-tooltip={ui("退出当前设备的配对")}>
              <LogOut size={17} /><span>{ui("退出配对")}</span>
            </button>
          </div>
        </nav>
        <div className="theme-settings-panel__content" ref={settingsContentRef}>
          <div id="settings-section-connections" className="theme-settings-panel__section" hidden={activeSection !== 'connections'}>
            {activeSection === 'connections' ? <MobilePairingCard token={token} /> : null}
          </div>
          <div id="settings-section-codex-config" className="theme-settings-panel__section" hidden={activeSection !== 'codex-config'}>
            {activeSection === 'codex-config' ? <NativeEngineConfigCard token={token} engine="codex" onDirtyChange={setNativeConfigDirty} /> : null}
          </div>
          <div id="settings-section-antigravity-config" className="theme-settings-panel__section" hidden={activeSection !== 'antigravity-config'}>
            {activeSection === 'antigravity-config' ? <AntigravitySettings token={token} /> : null}
          </div>
          <div id="settings-section-deepseek-config" className="theme-settings-panel__section" hidden={activeSection !== 'deepseek-config'}>
            {activeSection === 'deepseek-config' ? <DeepSeekSettings token={token} onDirtyChange={setNativeConfigDirty} /> : null}
          </div>
          <div id="settings-section-claude-config" className="theme-settings-panel__section" hidden={activeSection !== 'claude-config'}>
            {activeSection === 'claude-config' ? <NativeEngineConfigCard token={token} engine="claude" onDirtyChange={setNativeConfigDirty} /> : null}
          </div>
          <div id="settings-section-mcp-approvals" className="theme-settings-panel__section" hidden={activeSection !== 'mcp-approvals'}>
            <ApprovalTypeSettingsCard />
            <MCPApprovalsCard token={token} />
          </div>
          <div id="settings-section-ssh-mcp" className="theme-settings-panel__section" hidden={activeSection !== 'ssh-mcp'}>
            {activeSection === 'ssh-mcp' ? <SshMcpSettingsCard token={token} /> : null}
          </div>
          <div id="settings-section-web-tools" className="theme-settings-panel__section" hidden={activeSection !== 'web-tools'}>
            {activeSection === 'web-tools' ? <WebToolsSettingsCard token={token} /> : null}
          </div>
          <div id="settings-section-cpa-manager" className="theme-settings-panel__section" hidden={activeSection !== 'cpa-manager'}>
            <CPAUsageSettingsCard settings={cpaUsageSettings} token={token} onChange={onCPAUsageSettingsChange} />
          </div>
          <div id="settings-section-translation" className="theme-settings-panel__section" hidden={activeSection !== 'translation'}>
            <TranslationSettingsCard token={token} preferences={translation} onChange={onTranslationChange} onConfigSaved={onTranslationConfigSaved} />
          </div>
          <div id="settings-section-theme" className="theme-settings-panel__section" hidden={activeSection !== 'theme'}>

            <section className="theme-settings-card theme-settings-card--page" aria-label={ui("主题")}>
              <div className="theme-settings-card__heading">
                <div><h2><PixelThemeIcon name="theme" theme={preferences.theme} />{ui("主题")}</h2><p>{ui("选择工作区的基础色彩。")}</p></div>
                <span className="theme-settings-card__badge">{ui("即时预览")}</span>
              </div>
              <div className="theme-options" role="radiogroup" aria-label={ui("界面主题")}>
                {themeOptions.map((option) => (
                  <button
                    className={`theme-option${preferences.theme === option.value ? ' theme-option--active' : ''}`}
                    type="button"
                    role="radio"
                    aria-checked={preferences.theme === option.value}
                    key={option.value}
                    onClick={() => onChange({ ...preferences, theme: option.value })}
                  >
                    <span
                      className={`theme-option__preview ${option.previewClass}`}
                      style={option.value === 'custom' ? {
                        backgroundColor: preferences.customBackgroundColor,
                        opacity: (100 - preferences.customBackgroundTransparency) / 100,
                      } : undefined}
                      aria-hidden="true"
                    >
                      {option.value === 'custom' && preferences.customBackgroundImage ? (
                        <span
                          className="theme-option__preview-image"
                          style={{
                            backgroundImage: `linear-gradient(rgba(0, 0, 0, .2), rgba(0, 0, 0, .2)), url("${preferences.customBackgroundImage}")`,
                            backgroundPosition: `${normalizeBackgroundPosition(preferences.customBackgroundPositionX)}% ${normalizeBackgroundPosition(preferences.customBackgroundPositionY)}%`,
                            transform: `scale(${normalizeBackgroundZoom(preferences.customBackgroundZoom) / 100})`,
                          }}
                        />
                      ) : null}
                    </span>
                    <span><strong>{option.label}</strong><small>{option.description}</small></span>
                  </button>
                ))}
              </div>

              {preferences.theme === 'custom' ? (
                <div className="theme-custom-controls">
                  <label className="theme-control-row">
                    <span><strong>{ui("背景颜色")}</strong><small>{ui("作为半透明面板背后的底色。")}</small></span>
                    <span className="theme-color-input"><input type="color" value={preferences.customBackgroundColor} onChange={(event) => onChange({ ...preferences, customBackgroundColor: normalizeHexColor(event.target.value, preferences.customBackgroundColor) })} aria-label={ui("自定义背景颜色")} /><code>{preferences.customBackgroundColor}</code></span>
                  </label>
                  <div className="theme-control-row">
                    <span><strong>{ui("模块颜色")}</strong><small>{ui("应用于侧栏、输入框、卡片和菜单。")}</small></span>
                    <span className="theme-color-input">
                      <input type="color" value={preferences.customModuleColor ?? preferences.customBackgroundColor} onChange={(event) => onChange({ ...preferences, customModuleColor: normalizeHexColor(event.target.value, preferences.customModuleColor ?? preferences.customBackgroundColor) })} aria-label={ui("自定义模块颜色")} />
                      <code>{preferences.customModuleColor ?? preferences.customBackgroundColor}</code>
                      {preferences.customModuleColor ? <button className="theme-image-clear" type="button" onClick={() => onChange({ ...preferences, customModuleColor: undefined })}>{ui("跟随背景")}</button> : <small>{ui("跟随背景")}</small>}
                    </span>
                  </div>
                  <label className="theme-control-row theme-control-row--stacked">
                    <span><strong>{ui("模块透明度")}</strong><small>{ui("调整界面模块的透明程度，0% 为实色。")}</small></span>
                    <span className="theme-range-input"><input type="range" min="0" max="100" step="1" value={preferences.customModuleTransparency} onChange={(event) => onChange({ ...preferences, customModuleTransparency: normalizeModuleTransparency(Number(event.target.value)) })} aria-label={ui("自定义模块透明度")} /><output>{preferences.customModuleTransparency}%</output></span>
                  </label>
                  <label className="theme-control-row">
                    <span><strong>{ui("字体颜色")}</strong><small>{ui("应用于工作区界面文字和控件。")}</small></span>
                    <span className="theme-color-input"><input type="color" value={preferences.customTextColor} onChange={(event) => onChange({ ...preferences, customTextColor: normalizeHexColor(event.target.value, preferences.customTextColor) })} aria-label={ui("自定义字体颜色")} /><code>{preferences.customTextColor}</code></span>
                  </label>
                  <label className="theme-control-row theme-control-row--stacked">
                    <span><strong>{ui("背景透明度")}</strong><small>{ui("数值越高，全局背景图片和底色越透明；界面面板不变。")}</small></span>
                    <span className="theme-range-input"><input type="range" min="0" max="100" step="1" value={preferences.customBackgroundTransparency} onChange={(event) => onChange({ ...preferences, customBackgroundTransparency: normalizeTransparency(Number(event.target.value)) })} aria-label={ui("自定义背景透明度")} /><output>{preferences.customBackgroundTransparency}%</output></span>
                  </label>
                  <div className="theme-control-row theme-image-row">
                    <span><strong>{ui("背景图片")}</strong><small>{ui("原图最大 20 MB，上传后自动压缩保存。")}</small></span>
                    <span className="theme-image-input">
                      <span className={`theme-image-preview${preferences.customBackgroundImage ? '' : ' theme-image-preview--empty'}`}>
                        {preferences.customBackgroundImage ? <img src={preferences.customBackgroundImage} alt={ui("当前背景图片预览")} /> : <span>{ui("未设置")}</span>}
                      </span>
                      <span className="theme-image-actions">
                        <label className="theme-image-upload">
                          {imageProcessing ? <LoaderCircle className="spin" size={14} /> : <ImagePlus size={14} />}
                          <span>{imageProcessing ? ui('正在压缩…') : ui('选择图片')}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            disabled={imageProcessing}
                            onChange={(event) => {
                              const file = event.currentTarget.files?.[0]
                              event.currentTarget.value = ''
                              void updateBackgroundImage(file)
                            }}
                            aria-label={ui("上传背景图片")}
                          />
                        </label>
                        {preferences.customBackgroundImage ? <button className="theme-image-clear" type="button" disabled={imageProcessing} onClick={() => { setImageError(null); onChange({ ...preferences, customBackgroundImage: undefined, customBackgroundPositionX: 50, customBackgroundPositionY: 50, customBackgroundZoom: 100 }) }}><X size={13} />{ui("清除")}</button> : null}
                      </span>
                    </span>
                  </div>
                  {preferences.customBackgroundImage ? (
                    <section className="theme-background-framing" aria-label={ui("背景图片取景调整")}>
                      <div className="theme-background-framing__heading">
                        <span><strong>{ui("调整背景区域")}</strong><small>{ui("拖动图片调整位置，也可以用滑块微调。")}</small></span>
                        <button
                          className="theme-background-framing__reset"
                          type="button"
                          onClick={() => onChange({ ...preferences, customBackgroundPositionX: 50, customBackgroundPositionY: 50, customBackgroundZoom: 100 })}
                        >{ui("重置取景")}</button>
                      </div>
                      <button
                        className="theme-background-framing__preview"
                        type="button"
                        aria-label={ui("拖动图片调整背景位置")}
                        onPointerDown={handleBackgroundPreviewPointerDown}
                        onPointerMove={handleBackgroundPreviewPointerMove}
                        onPointerUp={endBackgroundPreviewPointer}
                        onPointerCancel={endBackgroundPreviewPointer}
                        onLostPointerCapture={() => { backgroundCropDrag.current = null }}
                        onKeyDown={(event) => {
                          const step = event.shiftKey ? 10 : 2
                          if (event.key === 'ArrowLeft') updateBackgroundPosition(preferences.customBackgroundPositionX + step, preferences.customBackgroundPositionY)
                          else if (event.key === 'ArrowRight') updateBackgroundPosition(preferences.customBackgroundPositionX - step, preferences.customBackgroundPositionY)
                          else if (event.key === 'ArrowUp') updateBackgroundPosition(preferences.customBackgroundPositionX, preferences.customBackgroundPositionY + step)
                          else if (event.key === 'ArrowDown') updateBackgroundPosition(preferences.customBackgroundPositionX, preferences.customBackgroundPositionY - step)
                          else return
                          event.preventDefault()
                        }}
                      >
                        <span
                          className="theme-background-framing__image"
                          style={{
                            backgroundImage: `linear-gradient(rgba(0, 0, 0, .2), rgba(0, 0, 0, .2)), url("${preferences.customBackgroundImage}")`,
                            backgroundPosition: `${normalizeBackgroundPosition(preferences.customBackgroundPositionX)}% ${normalizeBackgroundPosition(preferences.customBackgroundPositionY)}%`,
                            transform: `scale(${normalizeBackgroundZoom(preferences.customBackgroundZoom) / 100})`,
                          }}
                          aria-hidden="true"
                        />
                        <span className="theme-background-framing__hint">{ui("拖动调整取景")}</span>
                      </button>
                      <div className="theme-background-framing__controls">
                        <label className="theme-background-framing__control">
                          <span><strong>{ui("水平位置")}</strong><output>{normalizeBackgroundPosition(preferences.customBackgroundPositionX)}%</output></span>
                          <input type="range" min="0" max="100" step="1" value={normalizeBackgroundPosition(preferences.customBackgroundPositionX)} onChange={(event) => updateBackgroundPosition(Number(event.target.value), preferences.customBackgroundPositionY)} aria-label={ui("背景图片水平位置")} />
                        </label>
                        <label className="theme-background-framing__control">
                          <span><strong>{ui("垂直位置")}</strong><output>{normalizeBackgroundPosition(preferences.customBackgroundPositionY)}%</output></span>
                          <input type="range" min="0" max="100" step="1" value={normalizeBackgroundPosition(preferences.customBackgroundPositionY)} onChange={(event) => updateBackgroundPosition(preferences.customBackgroundPositionX, Number(event.target.value))} aria-label={ui("背景图片垂直位置")} />
                        </label>
                        <label className="theme-background-framing__control">
                          <span><strong>{ui("缩放")}</strong><output>{normalizeBackgroundZoom(preferences.customBackgroundZoom)}%</output></span>
                          <input type="range" min="100" max="250" step="1" value={normalizeBackgroundZoom(preferences.customBackgroundZoom)} onChange={(event) => onChange({ ...preferences, customBackgroundZoom: normalizeBackgroundZoom(Number(event.target.value)) })} aria-label={ui("背景图片缩放")} />
                        </label>
                      </div>
                    </section>
                  ) : null}
                  {imageError ? <p className="theme-image-error" role="alert">{uiMessage(imageError)}</p> : null}
                </div>
              ) : <p className="theme-settings-hint">{ui("切换主题后会立即应用到侧边栏、聊天区和输入框。")}</p>}
            </section>
          </div>

          <div id="settings-section-display" className="theme-settings-panel__section" hidden={activeSection !== 'display'}>
            <section className="theme-settings-card theme-settings-card--page" aria-label={ui("显示")}>
              <div className="theme-settings-card__heading">
                <div><h2><PixelThemeIcon name="display" theme={preferences.theme} />{ui("显示")}</h2><p>{ui("调整当前浏览器中的界面阅读大小。")}</p></div>
                <span className="theme-settings-card__badge">{ui("即时预览")}</span>
              </div>
              <div className="theme-display-controls theme-display-controls--typography">
                <div className="theme-control-row">
                  <span><strong>{ui('语言')}</strong><small>{ui('选择网页界面使用的语言；聊天和文件内容保持原文。')}</small></span>
                  <TranslationSelect
                    className="theme-language-select"
                    label={ui('语言')}
                    hideLabel
                    value={uiLanguage}
                    onChange={(value) => setUiLanguage(value as UiLanguage)}
                    options={[{ value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }]}
                  />
                </div>
                <label className="theme-control-row theme-control-row--stacked">
                  <span><strong>{ui("字体大小")}</strong><small>{ui("同时调整聊天、输入框、侧栏、文件区和设置页。")}</small></span>
                  <span className="theme-range-input"><input type="range" min="-3" max="6" step="1" value={fontSizeAdjustment} onChange={(event) => onChange({ ...preferences, fontSizeAdjustment: normalizeFontSizeAdjustment(Number(event.target.value)) })} aria-label={ui("全局字体大小")} /><output>{fontSizeAdjustment === 0 ? ui('标准') : `${fontSizeAdjustment > 0 ? '+' : ''}${fontSizeAdjustment} px`}</output></span>
                </label>
                <label className="theme-control-row theme-control-row--stacked">
                  <span><strong>{ui("字间距")}</strong><small>{ui("同时调整聊天、输入框、侧栏、文件区和设置页的普通文字。")}</small></span>
                  <span className="theme-range-input"><input type="range" min="0" max="8" step="1" value={letterSpacingPercent} onChange={(event) => onChange({ ...preferences, letterSpacingPercent: normalizeLetterSpacingPercent(Number(event.target.value)) })} aria-label={ui("全局字间距")} /><output>{letterSpacingPercent}%</output></span>
                </label>
              </div>
            </section>
          </div>

          <div id="settings-section-chat-shortcuts" className="theme-settings-panel__section" hidden={activeSection !== 'chat-shortcuts'}>
            <section className="theme-settings-card theme-settings-card--page" aria-label={ui("快捷键")}>
              <div className="theme-settings-card__heading">
                <div><h2><PixelThemeIcon name="chat" theme={preferences.theme} />{ui("快捷键")}</h2><p>{ui("查看应用内快捷键，并自定义聊天切换组合键。")}</p></div>
              </div>
              <div className="theme-display-controls sidebar-chat-shortcut-controls">
                <div className="sidebar-chat-shortcut-actions"><button className="theme-notification-toggle sidebar-chat-shortcut-reset" type="button" onClick={resetChatShortcuts}>{ui("恢复默认")}</button></div>
                {(['previous', 'next'] as const).map((action) => {
                  const label = action === 'previous' ? ui('上一条聊天') : ui('下一条聊天')
                  const isRecording = recordingShortcut === action
                  return (
                    <div className="theme-control-row sidebar-chat-shortcut-row" key={action}>
                      <span><strong>{label}</strong><small>{action === 'previous' ? ui('切换到列表中的上一条聊天。') : ui('切换到列表中的下一条聊天。')}</small></span>
                      <kbd className="sidebar-chat-shortcut-key">{formatSidebarChatShortcut(chatShortcuts[action])}</kbd>
                      <button
                        className={`theme-notification-toggle${isRecording ? ' theme-notification-toggle--enabled' : ''}`}
                        type="button"
                        aria-pressed={isRecording}
                        onClick={() => toggleShortcutRecording(action)}
                      >{isRecording ? ui('按下组合键…') : ui('录制')}</button>
                    </div>
                  )
                })}
                <div className="sidebar-chat-shortcut-reference">
                  <h3>{ui('其他快捷键')}</h3>
                  {shortcutReferenceGroups.map((group) => (
                    <section className="sidebar-chat-shortcut-reference__group" key={group.title}>
                      <h4>{ui(group.title)}</h4>
                      {group.shortcuts.map((shortcut) => (
                        <div className="theme-control-row sidebar-chat-shortcut-reference__row" key={shortcut.label}>
                          <span><strong>{ui(shortcut.label)}</strong><small>{ui(shortcut.description)}</small></span>
                          <span className="sidebar-chat-shortcut-reference__keys">{shortcut.keys.map((key) => <kbd className="sidebar-chat-shortcut-key" key={key}>{ui(key)}</kbd>)}</span>
                        </div>
                      ))}
                    </section>
                  ))}
                </div>
              </div>
              <p className="theme-settings-hint">{ui("设置保存在当前浏览器。录制需要至少一个修饰键；浏览器保留的组合键无法使用，按 Esc 取消。")}</p>
              {shortcutMessage ? <p className="theme-settings-hint sidebar-chat-shortcut-message" role="status" aria-live="polite">{uiMessage(shortcutMessage)}</p> : null}
            </section>
          </div>

          <div id="settings-section-system-notifications" className="theme-settings-panel__section" hidden={activeSection !== 'system-notifications'}>
            <section className="theme-settings-card theme-settings-card--page" aria-label={ui("系统通知")}>
              <div className="theme-settings-card__heading">
                <div><h2><PixelThemeIcon name="notification" theme={preferences.theme} />{ui("系统通知")}</h2><p>{ui("应用在后台且连接在线时，提醒回复完成和待批准操作。")}</p></div>
              </div>
              <div className="theme-display-controls">
                <div className="theme-control-row">
                  <span><strong>{ui("回复与审批提醒")}</strong><small>{ui("通知不包含聊天正文或命令内容。")}</small></span>
                  <button
                    className={`theme-notification-toggle${preferences.systemNotificationsEnabled ? ' theme-notification-toggle--enabled' : ''}`}
                    type="button"
                    aria-pressed={preferences.systemNotificationsEnabled}
                    disabled={notificationRequestPending}
                    onClick={() => { void updateSystemNotifications(!preferences.systemNotificationsEnabled) }}
                  >
                    {notificationRequestPending ? <LoaderCircle className="spin" size={14} /> : preferences.systemNotificationsEnabled ? <Bell size={14} /> : <BellOff size={14} />}
                    {notificationRequestPending ? ui('正在请求权限…') : preferences.systemNotificationsEnabled ? ui('已开启') : ui('开启通知')}
                  </button>
                </div>
                {notificationError ? <p className="theme-notification-error" role="alert">{uiMessage(notificationError)}</p> : null}
              </div>
            </section>
          </div>

          <div id="settings-section-about" className="theme-settings-panel__section" hidden={activeSection !== 'about'}>
            <section className="theme-settings-card theme-settings-card--page theme-about-card" aria-label={ui("关于")}>
              <div className="theme-settings-card__heading">
                <div><h2><PixelThemeIcon name="about" theme={preferences.theme} />{ui("关于")}</h2><p>{ui("项目介绍、源代码与更新。")}</p></div>
              </div>
              <div className="theme-about-card__body">
                <img className="theme-about-card__logo" src="/devwisp-mark.png" alt="Dev Wisp logo" />
                <strong className="theme-about-card__name">Dev Wisp</strong>
                <p className="theme-about-card__description">{ui("在浏览器里完成构建、部署你的伟大项目。")}</p>
                <a className="theme-about-card__link" href="https://github.com/wottyup/devwisp" target="_blank" rel="noopener noreferrer">
                  <strong>{ui("GitHub 项目地址")}</strong>
                  <span>https://github.com/wottyup/devwisp</span>
                </a>
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  )
})
