import { createContext, useContext, useState, type CSSProperties, type ReactNode } from 'react'
import { appendComposerImageDraft } from '../../../lib/composerImageDrafts'
import type { CodexImageAttachment } from '../../../lib/devwispClient'
import { createId } from '../../../lib/createId'
import { ImageAnnotationEditor, type ImageAnnotationTarget } from './ImageAnnotationEditor'

export interface HistoryImageAnnotationSource {
  messageId: string
  imageIndex: number
  src: string
  name: string
}

/** Supplied by S0 from the source pane, never from the currently focused composer. */
export interface HistoryImageAnnotationDraft {
  scope: string
  /** Opaque host identity/version including the connection and source pane. */
  identity: string
  /** Must accept inactive targets and reject removed targets or revoked permission. */
  validate: () => boolean | Promise<boolean>
  appendImage?: (image: CodexImageAttachment, requestId: string) => Promise<void>
}

export async function annotationFileAttachment(file: File): Promise<CodexImageAttachment> {
  if (file.type !== 'image/png' || file.size > 8 * 1024 * 1024) throw new Error('标注图片必须是 8 MB 以内的 PNG，原草稿未修改。')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取标注结果失败，编辑内容仍保留。'))
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : ''
      const data = value.startsWith('data:image/png;base64,') ? value.slice(value.indexOf(',') + 1) : ''
      if (!data) reject(new Error('读取标注结果失败，编辑内容仍保留。'))
      else resolve({ name: file.name, mediaType: 'image/png', data })
    }
    reader.readAsDataURL(file)
  })
}

export function bindHistoryImageAnnotation(source: HistoryImageAnnotationSource, draft: HistoryImageAnnotationDraft, trigger?: HTMLElement | null): ImageAnnotationTarget {
  // Copy identity fields now; later mutations to host props cannot retarget a save.
  const scope = draft.scope
  const identity = draft.identity
  const validate = draft.validate
  const appendImage = draft.appendImage
  const requestId = createId()
  let save: Promise<void> | null = null
  return { src: source.src, name: source.name,
    restoreFocus: () => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }) },
    save(file) {
      if (save) return save
      save = (async () => {
        const image = await annotationFileAttachment(file)
        if (!scope || !identity || !await validate()) throw new Error('原目标草稿已不可用，标注仍保留。请恢复目标后重试。')
        if (appendImage) await appendImage(image, requestId)
        else await appendComposerImageDraft(scope, image)
      })().catch((reason: unknown) => { save = null; throw reason })
      return save
    },
  }
}

interface HistoryAnnotationHost {
  open: (source: HistoryImageAnnotationSource, trigger: HTMLElement | null, draft?: HistoryImageAnnotationDraft) => void
  captureDraft?: (source: HistoryImageAnnotationSource) => HistoryImageAnnotationDraft
}
const HistoryAnnotationContext = createContext<HistoryAnnotationHost | null>(null)

/** Mount once above pane/thread switches so a pending editor and failures survive navigation. */
export function HistoryImageAnnotationProvider({ children, captureDraft, theme, themeStyle }: {
  children: ReactNode
  /** Optional host adapter. Source-specific MessageBubble.annotationDraft takes precedence. */
  captureDraft?: HistoryAnnotationHost['captureDraft']
  theme?: string
  themeStyle?: CSSProperties
}) {
  const [session, setSession] = useState<ImageAnnotationTarget | null>(null)
  const host: HistoryAnnotationHost = { captureDraft, open(source, trigger, draft) {
    const captured = draft ?? captureDraft?.(source)
    if (!captured || session) return
    setSession(bindHistoryImageAnnotation(source, captured, trigger))
  } }
  return <HistoryAnnotationContext.Provider value={host}>
    {children}
    {session ? <ImageAnnotationEditor target={session} theme={theme} themeStyle={themeStyle} onClose={() => setSession(null)} /> : null}
  </HistoryAnnotationContext.Provider>
}

export function useHistoryImageAnnotation(draft?: HistoryImageAnnotationDraft) {
  const host = useContext(HistoryAnnotationContext)
  if (!host || (!draft && !host.captureDraft)) return undefined
  return (source: HistoryImageAnnotationSource, trigger: HTMLElement | null) => host.open(source, trigger, draft)
}
