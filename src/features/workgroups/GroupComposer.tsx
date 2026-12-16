import { memberKey } from './client'
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react'
import { ArrowUp, FileText, RotateCcw, Upload, X } from '../../components/common/Icons'
import { EngineBrandIcon } from '../../components/EngineBrandIcon'
import { TranslationSelect } from '../../components/TranslationSelect'
import type { ChatEngine, ComposerMenuOption, ComposerPreferences } from '../../components/chatTypes'
import { devwispClient, type CodexDocumentAttachment, type CodexImageAttachment } from '../../lib/devwispClient'
import { documentAttachmentAccept, documentExtensionOf, isSupportedDocumentFile, isSvgDocumentFile, maxDocumentFileSize, maxDocumentsPerTurn } from '../../lib/documentAttachmentRules'
import { maxImagesPerTurn } from '../../lib/imageAttachmentRules'
import { createId } from '../../lib/createId'
import { readDocumentAttachment } from '../../lib/documentAttachments'
import { recoverCopiedMessageTextFromImagePaste, richMessageContentFromClipboardHtml } from '../../lib/clipboard'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import { MemberPreferences } from './MemberPreferences'
import { GroupQueue } from './GroupQueue'
import { useGroupComposerQueue } from './groupComposerQueue'
import { sendMessage, type Group, type Member, type MemberReasoningCatalogs, type MemberSettings, type Round, type Submission } from './client'
import './GroupComposer.css'

type PendingAttachment = {
  id: string
  file: File
  kind: 'image' | 'document'
  status: 'processing' | 'ready' | 'failed'
  image?: CodexImageAttachment
  document?: CodexDocumentAttachment
  error?: string
  requestId: string
  localId: string
}

export const groupComposerSentEvent = 'devwisp:workgroups:message-sent'

function readImage(file: File): Promise<CodexImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`无法读取图片：${file.name}`))
    reader.onabort = () => reject(new Error(`无法读取图片：${file.name}`))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const separator = result.indexOf(',')
      const mediaType = imageMediaTypeFor(file)
      if (separator < 0 || !mediaType) {
        reject(new Error(mediaType ? `无法读取图片：${file.name}` : `只支持 PNG、JPEG、WebP 和 GIF 图片。`))
        return
      }
      resolve({ name: file.name || 'image', mediaType, data: result.slice(separator + 1) })
    }
    try { reader.readAsDataURL(file) } catch { reject(new Error(`无法读取图片：${file.name}`)) }
  })
}

const imageMediaTypesByExtension: Record<string, CodexImageAttachment['mediaType']> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
}

function imageMediaTypeFor(file: Pick<File, 'name' | 'type'>): CodexImageAttachment['mediaType'] | null {
  if (['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    return file.type as CodexImageAttachment['mediaType']
  }
  return imageMediaTypesByExtension[file.name.toLowerCase().split('.').at(-1) ?? ''] ?? null
}

function isGroupImage(file: Pick<File, 'name' | 'type'>) {
  if (isSvgDocumentFile(file)) return false
  return file.type.startsWith('image/') || imageMediaTypeFor(file) !== null
}

function clipboardFileKey(file: File) {
  return `${file.name}\u0000${file.type.toLowerCase()}\u0000${file.size}\u0000${file.lastModified}`
}

async function clipboardImageKey(file: File) {
  if (!imageMediaTypeFor(file) || file.size > 8 * 1024 * 1024) return `file:${clipboardFileKey(file)}`
  try {
    const image = await readImage(file)
    return `image:${image.mediaType}\u0000${image.data}`
  } catch {
    return `file:${clipboardFileKey(file)}`
  }
}

async function uniqueClipboardImages(files: readonly File[], existing: readonly PendingAttachment[]) {
  const seen = new Set<string>()
  for (const attachment of existing) {
    if (attachment.kind !== 'image') continue
    const key = attachment.image
      ? `image:${attachment.image.mediaType}\u0000${attachment.image.data}`
      : await clipboardImageKey(attachment.file)
    seen.add(key)
  }

  const unique: File[] = []
  for (const file of files) {
    if (!isGroupImage(file)) continue
    const key = await clipboardImageKey(file)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(file)
  }
  return unique
}

function isOriginalDocument(file: File) {
  return ['pdf', 'xls', 'xlsx', 'xlsm'].includes(documentExtensionOf(file.name)) || file.type === 'application/pdf'
}

function preferenceModel(member: Member, preferences: ComposerPreferences) {
  return member.engine === 'claude-code' ? preferences.claudeModel : preferences.model
}

function preferenceEffort(member: Member, preferences: ComposerPreferences) {
  return member.engine === 'claude-code' ? preferences.claudeEffort : preferences.effort
}

export function GroupComposer({ group, token, settings, models, reasoning, onSent }: {
  group: Group
  token: string
  settings: MemberSettings
  models: Record<ChatEngine, ComposerMenuOption[]>
  reasoning: MemberReasoningCatalogs
  onSent: () => void
}) {
  useUiLanguage()
  const rounds = useGroupComposerQueue(token, group.id)
  const [activeGroup, setActiveGroup] = useState(group)
  const [mode, setMode] = useState<Round['mode']>('chat')
  const [recipient, setRecipient] = useState<string>()
  const draftKey = 'devwisp.workgroups.draft.' + group.id
  const [text, setText] = useState(() => {
    try { return sessionStorage.getItem(draftKey) ?? '' } catch { return '' }
  })
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const attachmentRef = useRef(attachments)
  attachmentRef.current = attachments
  const [clipboardProcessing, setClipboardProcessing] = useState(false)
  const clipboardQueue = useRef<Promise<void>>(Promise.resolve())
  const clipboardQueueCount = useRef(0)
  const uploadInstances = useRef(new Map<string, string>())
  const filePicker = useRef<HTMLInputElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<{ signature: string; submission: Submission } | null>(null)
  const [savingPreferences, setSavingPreferences] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fileError, setFileError] = useState('')
  const develop = mode === 'develop'
  const choices = activeGroup.members.filter(member => !develop || memberKey(member) !== activeGroup.leaderId)
  const target = recipient ?? (mode === 'chat' ? activeGroup.leaderId ?? '' : '')
  const valid = !target || choices.some(member => memberKey(member) === target)
  const readyAttachments = attachments.filter(item => item.status === 'ready')
  const hasAttachment = readyAttachments.length > 0
  const pendingAttachments = attachments.some(item => item.status === 'processing')
  const failedAttachments = attachments.some(item => item.status === 'failed')
  const canSend = Boolean((text.trim() || hasAttachment) && valid && choices.length && !pendingAttachments
    && !failedAttachments && !busy && !savingPreferences && !clipboardProcessing)

  useEffect(() => {
    setActiveGroup(group)
    setRecipient(current => current && group.members.some(member => memberKey(member) === current) ? current : undefined)
  }, [group.revision])

  function setDraft(value: string) {
    setText(value)
    try {
      if (value) sessionStorage.setItem(draftKey, value)
      else sessionStorage.removeItem(draftKey)
    } catch { /* Keep the in-memory draft if session storage is unavailable. */ }
  }

  function updateAttachment(id: string, changes: Partial<PendingAttachment>) {
    const next = attachmentRef.current.map(item => item.id === id ? { ...item, ...changes } : item)
    attachmentRef.current = next
    setAttachments(next)
  }

  async function processAttachment(item: PendingAttachment) {
    updateAttachment(item.id, { status: 'processing', error: undefined })
    try {
      if (item.kind === 'image') {
        const image = await readImage(item.file)
        const duplicate = attachmentRef.current.some(candidate => candidate.id !== item.id
          && candidate.kind === 'image' && candidate.status === 'ready'
          && candidate.image?.mediaType === image.mediaType && candidate.image.data === image.data)
        if (duplicate) {
          const next = attachmentRef.current.filter(candidate => candidate.id !== item.id)
          attachmentRef.current = next
          setAttachments(next)
          return
        }
        updateAttachment(item.id, { status: 'ready', image })
        return
      }
      if (!isSupportedDocumentFile(item.file)) throw new Error('暂不支持这个文件格式。')
      if (item.file.size > maxDocumentFileSize) throw new Error('单个文档不能超过 20 MB。')
      let document: CodexDocumentAttachment
      if (isOriginalDocument(item.file)) {
        const uploaded = await devwispClient.uploadPdfAttachment(token, item.file, item.requestId,
          uploadInstances.current.get(item.id), async instance => {
            uploadInstances.current.set(item.id, instance)
            return true
          })
        document = { name: uploaded.name, content: '', sourceFileId: uploaded.attachment_id, localId: item.localId }
      } else {
        const parsed = await readDocumentAttachment(item.file)
        document = { name: parsed.name, content: parsed.content, localId: item.localId }
      }
      updateAttachment(item.id, { status: 'ready', document })
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '附件处理失败。'
      updateAttachment(item.id, { status: 'failed', error: message })
    }
  }

  function addFiles(files: readonly File[]) {
    if (!files.length) return
    setFileError('')
    const next = [...attachmentRef.current]
    const accepted: PendingAttachment[] = []
    let imageCount = next.filter(item => item.kind === 'image').length
    let documentCount = next.filter(item => item.kind === 'document').length
    let imageBytes = next.filter(item => item.kind === 'image').reduce((total, item) => total + item.file.size, 0)
    const failures: string[] = []
    for (const file of files) {
      const image = isGroupImage(file)
      if (image) {
        if (!imageMediaTypeFor(file)) { failures.push(`只支持 PNG、JPEG、WebP 和 GIF 图片。`); continue }
        if (file.size > 8 * 1024 * 1024) { failures.push('单张图片不能超过 8 MB。'); continue }
        if (imageCount >= maxImagesPerTurn) { failures.push(uiFormat('单条消息最多附加 {0} 张图片。', maxImagesPerTurn)); continue }
        if (imageBytes + file.size > 24 * 1024 * 1024) { failures.push('图片总大小不能超过 24 MB'); continue }
        imageCount += 1
        imageBytes += file.size
      } else {
        if (!isSupportedDocumentFile(file)) { failures.push('暂不支持这个文件格式。'); continue }
        if (file.size > maxDocumentFileSize) { failures.push('单个文档不能超过 20 MB。'); continue }
        if (documentCount >= maxDocumentsPerTurn) { failures.push(uiFormat('单条消息最多附加 {0} 个文档。', maxDocumentsPerTurn)); continue }
        documentCount += 1
      }
      accepted.push({
        id: createId(), file, kind: image ? 'image' : 'document', status: 'processing',
        requestId: createId(), localId: createId().replaceAll('-', ''),
      })
    }
    if (accepted.length) {
      const combined = [...next, ...accepted]
      attachmentRef.current = combined
      setAttachments(combined)
      for (const item of accepted) void processAttachment(item)
    }
    if (failures.length) setFileError([...new Set(failures)].map(uiMessage).join(' '))
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const clipboard = event.clipboardData
    const directFiles = Array.from(clipboard.files)
    const itemFiles = Array.from(clipboard.items)
      .flatMap(item => item.kind === 'file' ? [item.getAsFile()].filter((file): file is File => file !== null) : [])
    const fileImages = [...directFiles, ...itemFiles].filter(isGroupImage)
    const html = clipboard.getData('text/html')
    const pastedText = clipboard.getData('text/plain')
    const { text: copiedMessageText, images: embeddedImages } = richMessageContentFromClipboardHtml(html, fileImages.length)
    const images = [...fileImages, ...embeddedImages]
    if (!images.length) return

    event.preventDefault()
    setFileError('')
    clipboardQueueCount.current += 1
    setClipboardProcessing(true)
    clipboardQueue.current = clipboardQueue.current.then(async () => {
      const uniqueImages = await uniqueClipboardImages(images, attachmentRef.current)
      addFiles(uniqueImages)
    }).catch(reason => {
      setFileError(reason instanceof Error ? uiMessage(reason.message) : ui('无法读取图片'))
    }).finally(() => {
      clipboardQueueCount.current -= 1
      setClipboardProcessing(clipboardQueueCount.current > 0)
    })

    const labels = [...new Set(images.map(image => image.name))].map(name => `[图片：${name}]`).join('\n\n')
    const plainText = labels && pastedText === labels
      ? ''
      : labels && pastedText.endsWith(`\n\n${labels}`)
        ? pastedText.slice(0, -(labels.length + 2))
        : pastedText
    const textToInsert = copiedMessageText ?? recoverCopiedMessageTextFromImagePaste(pastedText, images) ?? plainText
    if (!textToInsert) return

    const textarea = editor.current
    const current = textarea?.value ?? text
    const start = textarea?.selectionStart ?? current.length
    const end = textarea?.selectionEnd ?? start
    const maxInsertLength = Math.max(0, 30000 - (current.length - (end - start)))
    const inserted = textToInsert.slice(0, maxInsertLength)
    if (!inserted) return
    setDraft(`${current.slice(0, start)}${inserted}${current.slice(end)}`)
    window.requestAnimationFrame(() => {
      const activeTextarea = editor.current
      if (!activeTextarea) return
      const cursor = start + inserted.length
      activeTextarea.focus({ preventScroll: true })
      activeTextarea.setSelectionRange(cursor, cursor)
    })
  }

  function removeAttachment(id: string) {
    if (busy) return
    const next = attachmentRef.current.filter(item => item.id !== id)
    attachmentRef.current = next
    setAttachments(next)
    uploadInstances.current.delete(id)
  }

  function retryAttachment(item: PendingAttachment) {
    if (busy || item.status !== 'failed') return
    setFileError('')
    void processAttachment(item)
  }

  async function send() {
    if (!canSend) return
    setError('')
    const targetId = target || null
    const memberSettings = Object.fromEntries(activeGroup.members.map(member => {
      if (member.engine === 'external-agent') return [memberKey(member), {}]
      const preferences = { ...settings(member) }
      const modelKey = member.engine === 'claude-code' ? 'claudeModel' : 'model'
      const effortKey = member.engine === 'claude-code' ? 'claudeEffort' : 'effort'
      const model = member.model ?? preferences[modelKey] ?? reasoning[member.engine].defaultModel
      const capability = model ? reasoning[member.engine].models[model] : undefined
      const selectedEffort = member.effort ?? preferences[effortKey]
      const compatibleMemberEffort = capability && member.effort
        ? capability.options.some(option => option.value === member.effort)
          ? member.effort
          : capability.options.some(option => option.value === capability.defaultEffort)
            ? capability.defaultEffort ?? null
            : capability.options[0]?.value ?? null
        : member.effort
      if (capability && selectedEffort && !capability.options.some(option => option.value === selectedEffort)) {
        preferences[effortKey] = capability.options.some(option => option.value === capability.defaultEffort)
          ? capability.defaultEffort
          : capability.options[0]?.value
      }
      return [memberKey(member), { ...preferences,
        ...(member.effort !== undefined && member.effort !== null ? { memberEffort: compatibleMemberEffort } : {}),
      }]
    }))
    const images = attachments.flatMap(item => item.image ? [item.image] : [])
    const documents = attachments.flatMap(item => item.document ? [{
      name: item.document.name, content: item.document.content, sourceFileId: item.document.sourceFileId,
    }] : [])
    const signature = JSON.stringify([activeGroup.revision, mode, targetId, text, memberSettings,
      attachments.map(item => item.id)])
    const submission = pending.current?.signature === signature ? pending.current.submission : {
      id: createId(), revision: activeGroup.revision, mode, text, targetId,
      settings: memberSettings, images, documents,
    }
    pending.current = { signature, submission }
    setBusy(true)
    try {
      await sendMessage(token, activeGroup.id, submission)
      pending.current = null
      setDraft('')
      attachmentRef.current = []
      setAttachments([])
      setFileError('')
      onSent()
      window.dispatchEvent(new CustomEvent(groupComposerSentEvent, { detail: { groupId: activeGroup.id } }))
      window.requestAnimationFrame(() => editor.current?.focus())
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('发送失败'))
    } finally {
      setBusy(false)
    }
  }

  function memberSaved(saved: Group) {
    setActiveGroup(saved)
  }

  return <footer className="wg-composer">
    {!valid && <p role="alert">{ui('被 @ 的成员已不在群里，请编辑消息重新选择。')}</p>}
    {!choices.length && <p>{ui('请先在群聊设置中添加执行成员。')}</p>}
    {error && <p className="wg-composer-error" role="alert">{error}</p>}
    {fileError && <p className="wg-composer-error" role="alert">{fileError}</p>}
    {clipboardProcessing && <p role="status">{ui('正在处理剪贴板图片…')}</p>}
    {attachments.length > 0 && <div className="wg-attachments" aria-label={ui('待处理附件')}>
      {attachments.map(item => <div className="wg-attachment" key={item.id}>
        {item.image ? <img src={`data:${item.image.mediaType};base64,${item.image.data}`} alt={item.file.name} />
          : <FileText size={17} aria-hidden="true" />}
        <span className="wg-attachment-name">
          <strong>{item.file.name}</strong>
          <small>{item.status === 'processing'
            ? ui(isOriginalDocument(item.file) ? '上传中' : item.kind === 'image' ? '正在读取图片…' : '解析中')
            : item.status === 'ready'
              ? item.document?.sourceFileId ? ui('原始文件 · 群成员将读取原件') : ui('已准备就绪')
              : uiMessage(item.error ?? '处理失败')}</small>
        </span>
        {item.status === 'failed' && <button type="button" className="wg-attachment-retry" onClick={() => retryAttachment(item)}
          aria-label={uiFormat('重试附件 {0}', item.file.name)}><RotateCcw size={13} /></button>}
        <button type="button" disabled={busy || clipboardProcessing || item.status === 'processing'} onClick={() => removeAttachment(item.id)}
          aria-label={uiFormat('移除附件 {0}', item.file.name)}><X size={13} /></button>
      </div>)}
    </div>}
    <div className="wg-compose-box">
      <GroupQueue token={token} rounds={rounds} />
      <textarea ref={editor} value={text} maxLength={30000} rows={2} disabled={busy}
        aria-label={ui('群消息')} placeholder={ui(develop ? '描述开发目标和验收条件…' : '发消息给群里的助手…')}
        onPaste={handlePaste}
        onChange={event => setDraft(event.currentTarget.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) {
            event.preventDefault()
            void send()
          }
        }} />
      <div className="wg-compose-actions">
        <div className="wg-modes">{(['chat', 'develop'] as const).map(value => <button type="button" key={value}
          aria-pressed={mode === value} disabled={busy} onClick={() => {
            if (mode !== value) { setMode(value); setRecipient(undefined) }
          }}>{ui(value === 'chat' ? '群聊' : '派任务')}</button>)}</div>
        <TranslationSelect label={ui('消息接收人')} hideLabel className={`wg-recipient-select${!target ? ' wg-recipient-select--default' : ''}`} value={target}
          disabled={busy || savingPreferences} options={[
            { value: '', label: ui(develop ? '负责人分工' : '@全体成员') },
            ...choices.map(member => ({ value: memberKey(member), label: `@${member.name}` })),
          ]} onChange={setRecipient} menuWidth={240} />
        <button type="button" className="wg-attach" aria-label={ui('添加附件')} title={ui('添加附件')} disabled={busy || savingPreferences} onClick={() => filePicker.current?.click()}>
          <Upload size={15} /><span>{ui('添加附件')}</span>
        </button>
        <input ref={filePicker} className="wg-file-picker" type="file" multiple
          accept={`${documentAttachmentAccept},image/png,image/jpeg,image/webp,image/gif`} disabled={busy || savingPreferences}
          onChange={event => {
            const files = [...(event.currentTarget.files ?? [])]
            event.currentTarget.value = ''
            addFiles(files)
          }} aria-label={ui('添加附件')} />
        <MemberPreferences group={activeGroup} token={token} settings={settings} models={models} reasoning={reasoning}
          onSaved={memberSaved} onSavingChange={setSavingPreferences} />
        <button type="button" className="wg-send wg-primary" aria-label={ui('发送群消息')} title={ui('发送群消息')}
          disabled={!canSend} onClick={() => void send()}><ArrowUp size={17} /></button>
      </div>
    </div>
  </footer>
}
