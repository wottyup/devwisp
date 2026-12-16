import { memberKey } from './client'
import { createContext, useContext, useEffect, useRef, useState, type ClipboardEvent, type ReactNode, type RefObject } from 'react'
import { Drawer } from '../../components/common/Drawer'
import { ComposerEditor } from '../../components/ComposerEditor'
import { ImagePreviewButton } from '../../components/ImagePreviewButton'
import { FileText, Pencil, Save, Upload, X } from '../../components/common/Icons'
import { EngineBrandIcon, engineLabel } from '../../components/EngineBrandIcon'
import type { ChatEngine, ComposerPreferences } from '../../components/chatTypes'
import { devwispClient, type CodexDocumentAttachment, type CodexImageAttachment } from '../../lib/devwispClient'
import { documentAttachmentAccept, documentExtensionOf, isSupportedDocumentFile, maxDocumentFileSize, maxDocumentsPerTurn } from '../../lib/documentAttachmentRules'
import { maxImagesPerTurn } from '../../lib/imageAttachmentRules'
import { readDocumentAttachment } from '../../lib/documentAttachments'
import { createId } from '../../lib/createId'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import type { Round } from './client'
import { useGroupComposerQueue } from './groupComposerQueue'
import { editQueuedMessage, queuedMessage, type QueuedMessage } from './queuedClient'
import './QueuedMessageEditor.css'

type EditablePreferences = ComposerPreferences & {
  model?: string | null
  effort?: string | null
  claudeModel?: string | null
  claudeEffort?: string | null
  approvalPolicy?: string | null
  claudePermissionMode?: string | null
  deepseekAgentPreset?: string | null
  deepseekPermissionMode?: string | null
  deepseekTeamEnabled?: boolean | null
  webTools?: { search: boolean; fetch: boolean } | null
}

type EditDraft = Omit<QueuedMessage, 'attachments' | 'jobs' | 'members' | 'status' | 'createdAt' | 'groupId' | 'mode' | 'id' | 'leader' | 'target' | 'paused'> & {
  settings: Record<string, EditablePreferences>
  images: CodexImageAttachment[]
  documents: CodexDocumentAttachment[]
}

type ImageType = CodexImageAttachment['mediaType']
const imageTypes: Record<string, ImageType> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
}

function imageTypeFor(file: Pick<File, 'name' | 'type'>): ImageType | null {
  if (['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) return file.type as ImageType
  return imageTypes[file.name.toLowerCase().split('.').at(-1) ?? ''] ?? null
}

function isImageFile(file: Pick<File, 'name' | 'type'>) {
  return !file.name.toLowerCase().endsWith('.svg') && (file.type.startsWith('image/') || imageTypeFor(file) !== null)
}

function readImage(file: File): Promise<CodexImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(uiFormat('无法读取图片：{0}', file.name)))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const separator = result.indexOf(',')
      const mediaType = imageTypeFor(file)
      if (separator < 0 || !mediaType) return reject(new Error(ui('只支持 PNG、JPEG、WebP 和 GIF 图片。')))
      resolve({ name: file.name || 'image', mediaType, data: result.slice(separator + 1) })
    }
    try { reader.readAsDataURL(file) } catch { reject(new Error(uiFormat('无法读取图片：{0}', file.name))) }
  })
}

function originalDocument(file: File) {
  return ['pdf', 'xls', 'xlsx', 'xlsm'].includes(documentExtensionOf(file.name)) || file.type === 'application/pdf'
}

function initialDraft(message: QueuedMessage): EditDraft {
  return {
    revision: message.revision,
    targetId: message.targetId,
    text: message.text,
    settings: Object.fromEntries(Object.entries(message.settings).map(([id, value]) => [id, { ...value }])),
    images: message.images.map(image => ({ ...image })),
    documents: message.documents.map(document => ({ ...document })),
  }
}

function editFingerprint(draft: EditDraft) {
  return JSON.stringify([draft.revision, draft.targetId, draft.text, draft.settings, draft.images, draft.documents])
}

const effortOptions = ['', 'low', 'medium', 'high', 'xhigh', 'max']
const permissionModes = ['default', 'manual', 'acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'plan']
const deepseekModes = ['read-only', 'workspace-write', 'full-access-ask', 'danger-full-access', 'plan']
const agentPresets = ['standard', 'ptc', 'minimal', 'cordis', 'legacy']

type QueueEdit = { round: Round; trigger: RefObject<HTMLButtonElement | null> }
const OpenQueueEditor = createContext<((edit: QueueEdit) => void) | null>(null)

// Keep a pending edit bound to its original group when the shared input changes target.
export function SharedQueueEditor({ token, children }: { token: string; children: ReactNode }) {
  const [edit, setEdit] = useState<QueueEdit>()
  return <OpenQueueEditor.Provider value={setEdit}>
    {children}
    {edit && <ActiveQueueEditor key={edit.round.id} token={token} edit={edit} onClose={() => setEdit(undefined)} />}
  </OpenQueueEditor.Provider>
}

function ActiveQueueEditor({ token, edit, onClose }: { token: string; edit: QueueEdit; onClose: () => void }) {
  const rounds = useGroupComposerQueue(token, edit.round.groupId)
  const round = rounds.find(item => item.id === edit.round.id) ?? edit.round
  return <QueuedMessageEditor token={token} round={round} trigger={edit.trigger} onClose={onClose} />
}

export function QueuedRoundActions({ token, round }: { token: string; round: Round }) {
  useUiLanguage()
  const openShared = useContext(OpenQueueEditor)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    {round.status === 'queued' && <button ref={trigger} type="button" className="wg-queued-edit-trigger"
      onClick={() => {
        const event = new CustomEvent('devwisp:workgroups:edit-queued', { cancelable: true, detail: round })
        if (!window.dispatchEvent(event)) return
        if (openShared) openShared({ round, trigger })
        else setOpen(true)
      }}>
      <Pencil size={13} />{ui('编辑排队消息')}
    </button>}
    {open && <QueuedMessageEditor token={token} round={round} trigger={trigger} onClose={() => setOpen(false)} />}
  </>
}

function QueuedMessageEditor({ token, round, trigger, onClose }: QueueEdit & { token: string; onClose: () => void }) {
  useUiLanguage()
  const [message, setMessage] = useState<QueuedMessage>()
  const [draft, setDraft] = useState<EditDraft>()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [processingFiles, setProcessingFiles] = useState(false)
  const [error, setError] = useState('')
  const [fileError, setFileError] = useState('')
  const [remoteRevision, setRemoteRevision] = useState<number>()
  const filePicker = useRef<HTMLInputElement>(null)
  const uploadInstances = useRef(new Map<string, string>())
  const pendingSave = useRef<{ fingerprint: string; requestId: string } | undefined>(undefined)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setRemoteRevision(undefined)
    void queuedMessage(token, round, controller.signal).then(value => {
      if (controller.signal.aborted) return
      setMessage(value)
      setDraft(initialDraft(value))
      setFileError('')
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? uiMessage(reason.message) : ui('读取排队消息失败'))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [token, round.id])

  useEffect(() => {
    if (!draft) return
    if (round.status !== 'queued' || round.revision > draft.revision) {
      setRemoteRevision(current => Math.max(current ?? draft.revision, round.revision))
    }
  }, [draft?.revision, round.revision, round.status])

  function updateDraft(change: Partial<EditDraft>) {
    setDraft(current => current ? { ...current, ...change } : current)
  }

  function updatePreference(memberId: string, key: keyof EditablePreferences, value: string | boolean | { search: boolean; fetch: boolean } | null) {
    setDraft(current => {
      if (!current) return current
      const previous = current.settings[memberId] ?? {}
      const settings = { ...current.settings, [memberId]: { ...previous, [key]: value } }
      return { ...current, settings }
    })
  }

  async function addFiles(files: File[]) {
    if (!files.length || !draft || saving || processingFiles) return
    setFileError('')
    setProcessingFiles(true)
    let images = [...draft.images]
    let documents = [...draft.documents]
    const failures: string[] = []
    for (const file of files) {
      try {
        if (isImageFile(file)) {
          if (!imageTypeFor(file)) throw new Error(ui('只支持 PNG、JPEG、WebP 和 GIF 图片。'))
          if (file.size > 8 * 1024 * 1024) throw new Error(ui('单张图片不能超过 8 MB。'))
          if (images.length >= maxImagesPerTurn) throw new Error(uiFormat('单条消息最多附加 {0} 张图片。', maxImagesPerTurn))
          if (images.reduce((sum, image) => sum + Math.ceil(image.data.length * .75), 0) + file.size > 24 * 1024 * 1024) {
            throw new Error(ui('图片总大小不能超过 24 MB。'))
          }
          images.push(await readImage(file))
          setDraft(current => current ? { ...current, images: [...images] } : current)
          continue
        }
        if (!isSupportedDocumentFile(file)) throw new Error(ui('暂不支持这个文件格式。'))
        if (file.size > maxDocumentFileSize) throw new Error(ui('单个文档不能超过 20 MB。'))
        if (documents.length >= maxDocumentsPerTurn) throw new Error(uiFormat('单条消息最多附加 {0} 个文档。', maxDocumentsPerTurn))
        let attachment: CodexDocumentAttachment
        if (originalDocument(file)) {
          const uploadId = createId()
          const uploaded = await devwispClient.uploadPdfAttachment(token, file, uploadId,
            uploadInstances.current.get(uploadId), async instance => {
              uploadInstances.current.set(uploadId, instance)
              return true
            })
          attachment = { name: uploaded.name, content: '', sourceFileId: uploaded.attachment_id }
        } else {
          const parsed = await readDocumentAttachment(file)
          attachment = { name: parsed.name, content: parsed.content }
        }
        documents = [...documents, attachment]
        setDraft(current => current ? { ...current, documents: [...documents] } : current)
      } catch (reason) {
        failures.push(reason instanceof Error ? reason.message : ui('附件处理失败。'))
      }
    }
    if (failures.length) setFileError([...new Set(failures)].map(uiMessage).join(' '))
    setProcessingFiles(false)
  }

  function pasteFiles(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...event.clipboardData.files]
    if (!files.length) return
    if (!event.clipboardData.getData('text/plain')) event.preventDefault()
    void addFiles(files)
  }

  function removeImage(index: number) {
    if (!draft) return
    updateDraft({ images: draft.images.filter((_, itemIndex) => itemIndex !== index) })
  }

  function removeDocument(index: number) {
    if (!draft) return
    updateDraft({ documents: draft.documents.filter((_, itemIndex) => itemIndex !== index) })
  }

  async function save() {
    if (!draft || !message || saving || processingFiles || round.status !== 'queued') return
    if (!draft.text.trim() && !draft.images.length && !draft.documents.length) {
      setError(ui('请输入消息正文，或至少保留一个附件。'))
      return
    }
    const signature = editFingerprint(draft)
    if (pendingSave.current?.fingerprint !== signature) pendingSave.current = { fingerprint: signature, requestId: createId() }
    setSaving(true)
    setError('')
    try {
      const saved = await editQueuedMessage(token, round, { ...draft, requestId: pendingSave.current.requestId })
      setMessage(saved)
      setDraft(initialDraft(saved))
      pendingSave.current = undefined
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('保存失败，草稿仍保留。'))
    } finally {
      setSaving(false)
    }
  }

  const recipients = draft && message ? (message.mode === 'chat'
    ? [{ value: '', label: ui('全体成员') }, ...message.members.map(member => ({ value: memberKey(member), label: member.name }))]
    : [{ value: '', label: uiFormat('{0} 分工', message.members[message.leader - 1]?.name ?? ui('负责人')) },
      ...message.members.filter((_, index) => index + 1 !== message.leader)
        .map(member => ({ value: memberKey(member), label: member.name }))]) : []

  function renderMemberSettings(engine: ChatEngine, memberId: string) {
    const current = (draft?.settings[memberId] ?? {}) as EditablePreferences
    const isClaude = engine === 'claude-code'
    const modelKey = isClaude ? 'claudeModel' : 'model'
    const effortKey = isClaude ? 'claudeEffort' : 'effort'
    return <>
      <label className="wg-queued-field">
        <span>{ui('模型')}</span>
        <input value={current[modelKey] ?? ''} maxLength={200} placeholder={ui('跟随会话设置')}
          onChange={event => updatePreference(memberId, modelKey, event.currentTarget.value || null)} />
      </label>
      <label className="wg-queued-field">
        <span>{ui('思考等级')}</span>
        <select value={current[effortKey] ?? ''} onChange={event => updatePreference(memberId, effortKey, event.currentTarget.value || null)}>
          {effortOptions.map(value => <option key={value} value={value}>{value || ui('跟随会话设置')}</option>)}
        </select>
      </label>
      {engine === 'codex' && <label className="wg-queued-field">
        <span>{ui('审批方式')}</span>
        <select value={current.approvalPolicy ?? 'on-request'} onChange={event => updatePreference(memberId, 'approvalPolicy', event.currentTarget.value)}>
          <option value="on-request">{ui('按需确认')}</option><option value="never">{ui('不请求确认')}</option>
        </select>
      </label>}
      {engine === 'claude-code' && <label className="wg-queued-field">
        <span>{ui('权限模式')}</span>
        <select value={current.claudePermissionMode ?? 'default'} onChange={event => updatePreference(memberId, 'claudePermissionMode', event.currentTarget.value)}>
          {permissionModes.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>}
      {engine === 'deepseek-harness' && <>
        <label className="wg-queued-field">
          <span>{ui('代理预设')}</span>
          <select value={current.deepseekAgentPreset ?? ''} onChange={event => updatePreference(memberId, 'deepseekAgentPreset', event.currentTarget.value || null)}>
            <option value="">{ui('自动')}</option>{agentPresets.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="wg-queued-field">
          <span>{ui('权限模式')}</span>
          <select value={current.deepseekPermissionMode ?? ''} onChange={event => updatePreference(memberId, 'deepseekPermissionMode', event.currentTarget.value || null)}>
            <option value="">{ui('跟随会话设置')}</option>{deepseekModes.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="wg-queued-toggle"><input type="checkbox" checked={Boolean(current.deepseekTeamEnabled)}
          onChange={event => updatePreference(memberId, 'deepseekTeamEnabled', event.currentTarget.checked)} />{ui('启用团队模式')}</label>
      </>}
      {current.webTools && <fieldset className="wg-queued-tools"><legend>{ui('网页工具')}</legend>
        <label><input type="checkbox" checked={current.webTools.search} onChange={event => updatePreference(memberId, 'webTools', { ...current.webTools!, search: event.currentTarget.checked })} />{ui('搜索')}</label>
        <label><input type="checkbox" checked={current.webTools.fetch} onChange={event => updatePreference(memberId, 'webTools', { ...current.webTools!, fetch: event.currentTarget.checked })} />{ui('读取网页')}</label>
      </fieldset>}
    </>
  }

  return <Drawer open title={ui('编辑排队消息')} onClose={onClose} onEscape={onClose}
      placement="right" defaultWidth={620} maximizable triggerRef={trigger} returnFocusRef={trigger} className="wg-queued-editor"
      footer={<>{draft && round.status === 'queued' && error && <span className="wg-queued-error" role="alert">{error}</span>}
        <button type="button" className="wg-button" disabled={saving || processingFiles} onClick={onClose}>{ui('取消')}</button>
        <button type="button" className="wg-button wg-queued-save" disabled={loading || saving || processingFiles || !draft || round.status !== 'queued'}
          onClick={() => void save()}><Save size={14} />{saving ? ui('正在保存…') : ui('保存修改')}</button></>}>
      <div className="wg-queued-editor-body">
        {loading && <p>{ui('正在读取排队消息…')}</p>}
        {!loading && error && !draft && <p role="alert">{error}</p>}
        {!loading && draft && message && <>
          <p className="wg-queued-hint">{ui('只可编辑尚未开始的消息。保存后会保留原队列位置和任务编号。')}</p>
          {remoteRevision !== undefined && <p className="wg-queued-conflict" role="alert">
            {round.status !== 'queued'
              ? ui('这条群消息已开始，无法编辑；本地草稿仍保留。')
              : uiFormat('群消息已更新到版本 {0}。本地草稿和基准版本 {1} 已保留；保存时会提示版本冲突。', remoteRevision, draft.revision)}
          </p>}
          <label className="wg-queued-field">
            <span>{ui('接收成员')}</span>
            <select value={draft.targetId ?? ''} onChange={event => updateDraft({ targetId: event.currentTarget.value || null })}>
              {recipients.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="wg-queued-message-field">
            <span>{ui('消息正文')}</span>
            <ComposerEditor height={130} value={draft.text} maxLength={30_000} rows={6} enterKeyHint="enter"
              onPaste={pasteFiles} onChange={event => updateDraft({ text: event.currentTarget.value })} />
          </label>
          <section className="wg-queued-attachments" aria-label={ui('附件')}>
            <header><strong>{ui('附件')}</strong><button type="button" className="wg-attach" disabled={processingFiles || saving}
              onClick={() => filePicker.current?.click()}><Upload size={15} />{ui('添加文件')}</button>
              <input ref={filePicker} className="wg-file-picker" type="file" multiple accept={`image/*,${documentAttachmentAccept}`}
                aria-label={ui('添加附件')} onChange={event => {
                  const files = [...(event.currentTarget.files ?? [])]
                  event.currentTarget.value = ''
                  void addFiles(files)
                }} />
            </header>
            {(draft.images.length > 0 || draft.documents.length > 0) ? <ul>{[
              ...draft.images.map((attachment, index) => ({ key: `image-${index}`, name: attachment.name, kind: 'image' as const, index })),
              ...draft.documents.map((attachment, index) => ({ key: `document-${index}`, name: attachment.name, kind: 'document' as const, index })),
            ].map(attachment => <li key={attachment.key}>{attachment.kind === 'image'
              ? <ImagePreviewButton className="composer-queue__image" name={attachment.name} imageIndex={attachment.index}
                src={`data:${draft.images[attachment.index].mediaType};base64,${draft.images[attachment.index].data}`}
                gallery={draft.images.map(image => ({ name: image.name, src: `data:${image.mediaType};base64,${image.data}` }))} />
              : <FileText size={15} />}<span>{attachment.name}</span>
              <button type="button" aria-label={uiFormat('移除 {0}', attachment.name)} disabled={saving}
                onClick={() => attachment.kind === 'image' ? removeImage(attachment.index) : removeDocument(attachment.index)}><X size={14} /></button></li>)}</ul>
              : <p>{ui('没有附件')}</p>}
            {processingFiles && <small>{ui('正在处理附件…')}</small>}
            {fileError && <p className="wg-queued-error" role="alert">{fileError}</p>}
          </section>
          <section className="wg-queued-member-settings">
            <h3>{ui('模型和推理参数')}</h3>
            {message.members.map((member, index) => <fieldset key={memberKey(member)}>
              <legend><EngineBrandIcon engine={member.engine} size={17} /><span>{member.name}</span>
                {index + 1 === message.leader && <small>{ui('负责人')}</small>}<small>{engineLabel(member.engine)}</small>
              </legend>
              <div className="wg-queued-member-fields">{member.engine === 'external-agent' ? ui('模型由外部 Agent 管理') : renderMemberSettings(member.engine, memberKey(member))}</div>
            </fieldset>)}
          </section>
        </>}
      </div>
    </Drawer>
}
