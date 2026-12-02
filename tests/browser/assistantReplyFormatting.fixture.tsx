// @ts-nocheck
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MessageBubble } from './src/components/MessageBubble'
import { defaultTranslationPreferences } from './src/lib/translationPreferences'
import './src/styles.css'

const params = new URLSearchParams(location.search), noop = () => {}, empty = []
const engines = [['codex', 'Codex'], ['claude-code', 'Claude Code'], ['deepseek-harness', 'DeepSeek Harness'], ['antigravity', 'Antigravity']]
const sample = [
  '本次对 `/mnt/data/code/devwisp` **Web 前端的 UI 升级**一共包含以下 **5 个板块、12 个具体验收点**：', '',
  '### 1. 移动端与触屏横屏适配',
  '- **移动端严格单窗格不并发**（`mobileLayout.ts`、`paneLayout.ts`）：',
  '  - 在窄屏与手机横屏中仅显示当前激活窗格，隐藏右键菜单。',
  '    - 保留桌面端保存的 `workspacePanes`，配置不被覆盖。',
  '  - **恢复触屏横屏顶栏与手机横屏抽屉**（`styles.css`）：',
  '    1. 顶栏改为紧凑高度。',
  '    2. 保留左右抽屉侧栏，避免三栏强制挤压。', '',
  '### 2. 窄屏桌面可读性保护',
  '- **防中间聊天区过度挤压**：',
  '  - 限制侧栏宽度，保留正文的最小阅读宽度。',
  '  - 长路径 `/workspace/very-long-directory-name-without-spaces/subdirectory/another-long-segment/file.ts` 正常换行。', '',
  '这里是独立段落，重点是 **正文与层级保持清晰**。', '',
  '这是下一段，字体与页面设置保持一致。', '',
  '### 3. 验证与下载 ###',
  '3. 构建通过。',
  '4. 下载 `/workspace/build/devwisp.zip`。', '',
  '> **验证说明**：桌面与手机均需检查。',
  '> 保留代码、表格和链接。', '',
  '| 模式 | 结果 |', '| --- | --- |', '| Antigravity | **通过** |', '',
  '```text', '### 代码中的标题保持原样', '- 代码中的列表保持原样', '```', '',
  '**文档 https://example.com/docs** 和 `https://example.com/code` 仍然可点击。',
  '<script>window.untrustedMarkupExecuted = true</script>',
].join('\n')
window.replySample = sample
window.copiedReply = null
function Fixture() {
  const [text, setText] = useState(sample)
  const [streaming, setStreaming] = useState(false)
  const [timeline, setTimeline] = useState(false)
  const [translated, setTranslated] = useState(false)
  const [group, setGroup] = useState(false)
  window.updateReply = (value) => {
    if ('text' in value) setText(value.text)
    if ('streaming' in value) setStreaming(value.streaming)
    if ('timeline' in value) setTimeline(value.timeline)
    if ('translated' in value) setTranslated(value.translated)
    if ('group' in value) setGroup(value.group)
  }
  const props = { token: 'qa', cwd: '/workspace', translation: { ...defaultTranslationPreferences, enabled: translated, showTranslated: translated },
    translationRevision: 0, operations: empty, fileChanges: empty, activityTimeline: empty, showOperations: false,
    assistantModelOptions: empty, copyFeedback: null, onCopy: (_message, value) => { window.copiedReply = value },
    onResend: noop, resendingMessageId: null, canResend: false, onToggleDetails: noop, onOpenFile: noop, onOpenImage: noop }
  return <div className={`remote-shell remote-shell--theme-${params.get('theme') || 'dark'}`} style={{ display: 'block', height: '100dvh', overflow: 'auto' }}>
    <main style={{ maxWidth: 740, margin: '0 auto', padding: 10 }}>
      {engines.map(([engine, name]) => <section key={engine} data-engine={engine}>
        <MessageBubble {...props} assistantName={name} assistantEngineOverride={engine} assistantDisplayName={group ? `${name} 1` : undefined} focusLongReply={group}
          activityTimeline={timeline ? [{ type: 'message', itemId: 'native-reply', length: text.length }] : empty}
          message={{ id: `${engine}-reply`, role: 'assistant', text, streaming, replyDurationMs: 23000 }} />
      </section>)}
      <section data-user><MessageBubble {...props} assistantName="Antigravity" message={{ id: 'user', role: 'user', text: '### 用户原文\n- 原始列表\n\n**原有行内加粗**' }} /></section>
      <textarea aria-label="保留草稿" defaultValue="未发送的消息" />
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
