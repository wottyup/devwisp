import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { ComposerActions } from '../src/components/ComposerActions'
import { ComposerEditor } from '../src/components/ComposerEditor'
import { ComposerNewThread } from '../src/components/ComposerNewThread'
import { ComposerPreferences } from '../src/components/ComposerPreferences'
import { ComposerQueue } from '../src/components/ComposerQueue'
import { ComposerSchedule, localDateTimeInputValue, scheduledTimeLabel } from '../src/components/ComposerSchedule'
import { ComposerTemporaryPreferences } from '../src/components/ComposerTemporaryPreferences'
import { ComposerWebToolsSwitches } from '../src/components/ComposerWebToolsSwitches'
import { EngineBrandIcon, engineLabel } from '../src/components/EngineBrandIcon'
import { X } from '../src/components/common/Icons'
import { maxComposerHeight, minComposerHeight } from '../src/lib/composerHeight'
import { composerKeyAction } from '../src/lib/composerShortcuts'
import { WEB_TOOLS_DEFAULT } from '../src/lib/webToolsPolicy'
import { draftContainsWorkspacePath, workspaceAbsolutePath } from '../src/lib/workspacePaths'
import { ui, uiFormat } from './composerLanguage.js'
import { t } from './language.js'
import { ReviewDemo } from './review.jsx'

const model = 'GPT-6.3 Astra'
const efforts = ['low', 'medium', 'high', 'xhigh'].map(value => ({ value, label: value }))
const examples = [
  '清空搜索框时取消请求。',
  '按回车时立即搜索。',
  '检查手机上的中文输入。',
  '整理今天的改动，生成日报。',
  '别让旧请求覆盖新结果。',
  '再补一组连续输入的测试。',
]
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

function exampleMessage(example, index) {
  const message = {
    id: 'example-' + index, example, model, effort: 'xhigh', images: [], documents: [], deliveryState: 'pending',
  }
  if (index === 3) {
    const evening = new Date()
    evening.setHours(18, 0, 0, 0)
    if (evening.getTime() <= Date.now()) evening.setDate(evening.getDate() + 1)
    message.scheduledAt = evening.toISOString()
  }
  return message
}

function usePreview(editor, setMessages) {
  const [visible, setVisible] = useState(false)
  const [index, setIndex] = useState(reducedMotion.matches ? examples.length : 4)
  const [characters, setCharacters] = useState(0)
  const active = index < examples.length
  const next = active ? t(examples[index]) : ''

  function stop() {
    setIndex(examples.length)
  }

  useEffect(() => {
    if (!active) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.intersectionRatio >= .5), { threshold: .5 })
    observer.observe(editor.current)
    function skipAnimation() {
      if (!reducedMotion.matches) return
      setMessages(examples.map(exampleMessage))
      stop()
    }
    reducedMotion.addEventListener('change', skipAnimation)
    return () => {
      observer.disconnect()
      reducedMotion.removeEventListener('change', skipAnimation)
    }
  }, [active, editor, setMessages])

  useEffect(() => {
    if (!visible || !active) return
    const complete = characters >= next.length
    const delay = complete ? 650 : characters ? Math.min(90, 1400 / next.length) : 450
    const timer = setTimeout(() => {
      if (!complete) setCharacters(characters + 1)
      else {
        setMessages(items => [...items, exampleMessage(examples[index], index)])
        setCharacters(0)
        setIndex(index + 1)
      }
    }, delay)
    return () => clearTimeout(timer)
  }, [active, visible, next, characters, index, setMessages])

  return { stop, text: next.slice(0, characters), next }
}

function TokenUsage() {
  return <div className="composer-token-usage">
    <span>{ui('当前对话 Token')}：<span className="composer-token-usage__value">233,408,557</span></span>
    <span className="composer-token-usage__aggregate">
      <span>{ui('今日用量')}：<span className="composer-token-usage__value">636,952,232</span></span>
      <span>{ui('总用量')}：<span className="composer-token-usage__value">5,333,601,014</span></span>
    </span>
    <span className="composer-token-usage__speed">{ui('实时速度')}：— tokens/s</span>
  </div>
}

function Preferences({ theme, effort, onEffortChange, editingId, temporary, onTemporaryChange }) {
  const [open, setOpen] = useState(false)
  const [approval, setApproval] = useState('on-request')
  const [webTools, setWebTools] = useState(WEB_TOOLS_DEFAULT)
  return <div className="composer-preferences">
    <ComposerPreferences
      composerEngine="codex" showCodexPreferences canConfigure canCompose portalTheme={theme}
      keepMounted={false}
      open={open} onOpenChange={setOpen} editingQueuedMessageId={editingId}
      composerSelectedModel={model} modelOptions={[{ value: model, label: model }]}
      onModelChange={() => {}}
      composerSelectedEffort={effort} composerReasoningOptions={efforts} onEffortChange={onEffortChange}
      selectedApprovalPolicy={approval} onApprovalPolicyChange={setApproval}
      authorizationOptions={[
        { value: 'on-request', label: ui('请求批准') },
        { value: 'untrusted', label: ui('帮我批准') },
        { value: 'never', label: ui('完全访问') },
      ]}
      temporaryPreferences={temporary}
      temporaryPreferencesToggle={<ComposerTemporaryPreferences enabled={temporary} onChange={onTemporaryChange} />}
      webTools={<div className="composer-web-tools">
        <ComposerWebToolsSwitches policy={webTools} onChange={setWebTools}
          searchDisabled={Boolean(editingId)} fetchDisabled={Boolean(editingId)} />
      </div>}
    />
  </div>
}

const emptyDraft = { text: '', documents: [], effort: 'xhigh' }

function QueueDemo({ theme }) {
  const [messages, setMessages] = useState(() => examples.slice(0, reducedMotion.matches ? examples.length : 4).map(exampleMessage))
  const [expanded, setExpanded] = useState(true)
  const [status, setStatus] = useState('running')
  const running = status === 'running'
  const [question, setQuestion] = useState(null)
  const [engine, setEngine] = useState('codex')
  const [draft, setDraft] = useState(emptyDraft)
  const [temporaryEffort, setTemporaryEffort] = useState(null)
  const [edit, setEdit] = useState(null)
  const [height, setHeight] = useState(105)
  const [schedule, setSchedule] = useState(null)
  const editor = useRef(null)
  const scheduleButton = useRef(null)
  const composing = useRef(false)
  const nextId = useRef(0)
  const preview = usePreview(editor, setMessages)
  const canSend = Boolean(draft.text.trim() || draft.documents.length || preview.text)
  const scheduleValid = new Date(schedule).getTime() > Date.now()
  const queued = messages.map(item => item.example ? { ...item, text: t(item.example) } : item)
  const lastId = queued.at(-1)?.id

  useLayoutEffect(() => {
    const list = document.getElementById('composer-queue-list')
    if (list && expanded) list.scrollTop = list.scrollHeight
  }, [expanded, lastId])

  function focusEditor() {
    editor.current.focus({ preventScroll: true })
  }

  function insertPath(path) {
    preview.stop()
    const reference = workspaceAbsolutePath('/workspace/maple-web', path)
    if (!draftContainsWorkspacePath(draft.text, reference)) {
      const separator = draft.text && !/\s$/.test(draft.text) ? '  ' : ''
      setDraft({ ...draft, text: draft.text + separator + reference })
    }
    requestAnimationFrame(() => {
      editor.current?.focus()
      editor.current?.scrollIntoView({ block: 'nearest' })
    })
  }

  function takeOver(event) {
    if (preview.text && event.target.closest('.send-button, .composer-schedule-toggle')) {
      setDraft({ ...draft, text: preview.next })
    }
    preview.stop()
  }

  function resize(event) {
    event.preventDefault()
    const handle = event.currentTarget
    const start = event.clientY
    handle.setPointerCapture(event.pointerId)
    handle.onpointermove = move => {
      setHeight(Math.min(maxComposerHeight, Math.max(minComposerHeight, height + start - move.clientY)))
    }
    handle.onlostpointercapture = () => { handle.onpointermove = null }
  }

  function move(id, adjacentId) {
    const items = [...messages]
    const from = items.findIndex(item => item.id === id)
    const to = items.findIndex(item => item.id === adjacentId)
    const [item] = items.splice(from, 1)
    items.splice(to, 0, item)
    setMessages(items)
    requestAnimationFrame(() => {
      document.querySelectorAll('.composer-queue__item')[to]?.scrollIntoView({ block: 'nearest' })
    })
  }

  function beginEdit(item) {
    setEdit({ id: item.id, previous: draft, scheduledAt: item.scheduledAt })
    setDraft({ text: item.text, documents: item.documents, effort: item.effort })
    focusEditor()
  }

  function finishEdit() {
    setDraft(edit.previous)
    setEdit(null)
    focusEditor()
  }

  function remove(id) {
    if (!draft.text && !draft.documents.length) {
      const item = queued.find(message => message.id === id)
      setDraft({ text: item.text, documents: item.documents, effort: item.effort })
    }
    setMessages(messages.filter(item => item.id !== id))
    focusEditor()
  }

  function showMessage(item) {
    setQuestion(item)
    setStatus('running')
  }

  function submit(direct = false) {
    if (!canSend || (schedule !== null && !scheduleValid)) return
    const item = {
      ...draft, text: draft.text.trim(), id: edit?.id ?? 'draft-' + ++nextId.current,
      model: engine === 'codex' ? model : engineLabel(engine), images: [], deliveryState: 'pending',
      scheduledAt: schedule ? new Date(schedule).toISOString() : edit?.scheduledAt,
    }
    if (edit) {
      setMessages(messages.map(message => message.id === edit.id ? item : message))
      finishEdit()
      return
    }
    if (schedule || (running && !direct)) {
      setMessages([...messages, item])
      setExpanded(true)
    } else showMessage(item)
    setDraft({ ...emptyDraft, effort: temporaryEffort ?? draft.effort })
    setTemporaryEffort(null)
    setSchedule(null)
    focusEditor()
  }

  function handleKey(event) {
    if (event.key === 'Escape' && edit) return finishEdit()
    if (event.ctrlKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      setExpanded(event.key === 'ArrowUp')
      return
    }
    const action = composerKeyAction(event.nativeEvent, composing.current)
    if (!action) return
    event.preventDefault()
    if (action === 'send' || (action === 'direct' && !edit)) submit(action === 'direct')
  }

  const reply = question ? '正在处理你的消息…' : '正在给搜索框加上 300 ms 防抖…'
  return <>
    {status !== 'new' && <p className="queue-question">{question
      ? (question.example ? t(question.example) : question.text || question.documents.map(file => file.name).join(', '))
      : t('搜索请求太频繁了，能优化一下吗？')}</p>}
    <p className="queue-reply">
      <EngineBrandIcon engine={engine} size={20} />
      <strong>{engineLabel(engine)}</strong>
      <span>{status === 'new' ? ui('新建对话') : t(running ? reply : '回复已暂停')}</span>
    </p>
    <div className={'remote-shell remote-shell--theme-' + theme}>
      {status !== 'new' && !question && <ReviewDemo theme={theme} onInsertPath={insertPath} />}
      <form className={'message-composer' + (running ? ' message-composer--running' : '')}
        onSubmit={event => { event.preventDefault(); submit() }}
        onFocusCapture={takeOver} onClickCapture={takeOver}>
        <span className="message-composer__breath" aria-hidden="true" />
        {edit && <div className="composer-edit-bar">
          <span>{ui('正在修改排队消息')}</span>
          <button className="composer-edit-cancel" type="button" onClick={finishEdit} aria-label={ui('取消修改排队消息')}><X size={15} /></button>
        </div>}
        {draft.documents.map((file, index) => <div className="composer-file" key={index}>
          <span>{file.name}</span>
          <button type="button" aria-label={uiFormat('移除附件 {0}', file.name)}
            onClick={() => setDraft({ ...draft, documents: draft.documents.filter((_, i) => i !== index) })}>
            <X size={13} />
          </button>
        </div>)}
        <div className="composer-input-stack">
          <div className="composer-input-stack__body">
            {queued.length > 0 && <ComposerQueue
              activeTranslation={{ enabled: false }} composerEngine={engine} showCodexPreferences
              modelOptions={[]} reasoningOptions={efforts} queuedMessages={queued}
              queuedMessagesExpanded={expanded} setQueuedMessagesExpanded={setExpanded}
              isRunning={running} editingQueuedMessageId={edit?.id}
              beginQueuedEdit={beginEdit} moveQueuedMessage={move} onRemoveQueued={remove}
              scheduledTimeLabel={scheduledTimeLabel}
              sendQueuedNow={id => {
                showMessage(queued.find(item => item.id === id))
                setMessages(messages.filter(item => item.id !== id))
              }}
            />}
            <ComposerEditor ref={editor} height={height} onResizeStart={resize}
              aria-label={edit ? ui('编辑排队消息') : t('输入排队消息')}
              placeholder={edit ? ui('编辑排队消息…') : uiFormat('给{0}发送消息…', ' ' + engineLabel(engine))}
              value={preview.text || draft.text} onKeyDown={handleKey}
              onCompositionStart={() => { composing.current = true }}
              onCompositionEnd={() => { composing.current = false }}
              onBlur={() => { composing.current = false }}
              onChange={event => { preview.stop(); setDraft({ ...draft, text: event.target.value }) }} />
          </div>
        </div>
        <div className="message-composer__footer">
          <div className="composer-footer-start">
            <ComposerNewThread engine={engine} theme={theme} title={ui('新建对话')} disabled={Boolean(edit)}
              contextKey={engine} onCreate={choice => {
                setEngine(choice)
                setQuestion(null)
                setMessages([])
                setStatus('new')
                focusEditor()
              }} />
            {engine === 'codex' && <Preferences theme={theme} effort={draft.effort} editingId={edit?.id}
              onEffortChange={effort => setDraft({ ...draft, effort })}
              temporary={temporaryEffort !== null}
              onTemporaryChange={enabled => setTemporaryEffort(enabled ? draft.effort : null)} />}
          </div>
          <ComposerActions
            composerEngine={engine} showCodexPreferences={engine === 'codex'}
            canCompose canSend={canSend} canContinue imagesReady isRunning={running}
            editingQueuedMessageId={edit?.id}
            canAttachFiles
            attachSelectedFiles={files => setDraft({ ...draft, documents: [...draft.documents, ...files] })}
            stopWithSendButton={running && !canSend && !edit}
            continueWithSendButton={status === 'paused' && !canSend && !edit}
            onInterrupt={() => setStatus('paused')} onContinue={() => setStatus('running')}
            scheduleButton={scheduleButton}
            toggleSchedulePanel={() => setSchedule(localDateTimeInputValue(new Date(Date.now() + 300_000)))}
          />
        </div>
      </form>
      <TokenUsage />
    </div>
    {createPortal(<div className={'composer-portal-theme remote-shell--theme-' + theme}>
      <ComposerSchedule open={schedule !== null} anchor={scheduleButton} value={schedule ?? ''}
        onChange={setSchedule} disabled={!canSend || !scheduleValid} onClose={() => setSchedule(null)}
        hint={t(scheduleValid ? '本地时间，仅用于演示' : '请选择未来的时间')} onConfirm={() => submit()} />
    </div>, document.body)}
  </>
}

const root = createRoot(document.getElementById('composer-demo'))
export function refreshQueue(night) {
  root.render(<QueueDemo theme={night ? 'dark' : 'light'} />)
}
