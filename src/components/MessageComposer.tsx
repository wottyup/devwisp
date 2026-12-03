import { Check, ChevronDown, ChevronsUpDown, FileText, LoaderCircle, Menu, MessageSquarePlus, ShieldCheck, X } from 'lucide-react'
import { forwardRef, memo, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type ClipboardEvent, type CSSProperties, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { type QueuedMessageSendMode, type QueuedTurnMessage } from '../hooks/useDevWisp'
import { recoverCopiedMessageTextFromImagePaste, richMessageContentFromClipboardHtml } from '../lib/clipboard'
import { clipboardTableToMarkdown } from '../lib/clipboardTable'
import { ComposerDraftRecoveries, mergeComposerDocuments, prependComposerDraft, type ComposerDraftRecovery } from '../lib/composerDraftRecovery'
import { compactLandscapeComposerHeight, defaultComposerHeight, maxComposerHeight, minComposerHeight } from '../lib/composerHeight'
import { forgetComposerImageDraftTarget, moveComposerImageDraft, pendingComposerImageDraftTarget, readComposerImageDraft, rememberComposerImageDraftTarget, saveComposerImageDraft, subscribeToComposerImageDraft } from '../lib/composerImageDrafts'
import { composerKeyAction } from '../lib/composerShortcuts'
import { devwispClient, type CodexDocumentAttachment, type CodexImageAttachment, type DeepSeekAgentPreset, type QueuedTranslationConfig } from '../lib/devwispClient'
import { documentExtensionOf, isSupportedDocumentFile, isSvgDocumentFile, maxDocumentFileSize, maxDocumentsPerTurn } from '../lib/documentAttachmentRules'
import { maxImagesPerTurn } from '../lib/imageAttachmentRules'
import { isCompactLandscape, isMobileLayout, mobileLayoutChangedEvent, mobileLayoutMediaQuery } from '../lib/mobileLayout'
import { containsChinese, readTranslationPreferencesIfAvailable, selectedTranslationProfileId } from '../lib/translationPreferences'
import { getUiLanguage, ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { isWorkspaceSelectionDocument, numberWorkspaceSelectionDocument, sameWorkspaceSelectionDocument } from '../lib/workspaceSelection'
import { composerDraftScopeForThread, composerTableDraftStorageKeyFor, deletedTableDraftScopes, EngineBrandIcon, engineLabel, longPasteThreshold, maxComposerTableDraftStorageLength, newThreadComposerDraftScope, readComposerDraft, saveComposerDraft, saveComposerTableDraft, scheduleReplyBreatheSync, syncReplyBreatheOnMount, workspacePathsMissingFromDraft } from './chatShared'
import { type ComposerHandle, type MessageComposerProps, type QueuedMessageEditPreferences } from './chatTypes'
import { ComposerActions } from './ComposerActions'
import { ComposerAttachments } from './ComposerAttachments'
import { ComposerFileList } from './ComposerFileList'
import { useComposerFloatingPosition } from './ComposerMenu'
import { ComposerPreferences } from './ComposerPreferences'
import { ComposerQueue } from './ComposerQueue'
import { ComposerTokenUsage } from './ComposerTokenUsage'
import { ComposerWebTools, type WebToolsAvailability } from './ComposerWebTools'
import { type WebToolsPolicy } from '../lib/webToolsPolicy'

const imageTypes = new Set<CodexImageAttachment['mediaType']>(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

const imageMediaTypesByExtension: Record<string, CodexImageAttachment['mediaType']> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

const maxImageSize = 8 * 1024 * 1024

const composerFocusRestoreStorageKey = 'devwisp.composer-focus-restore'

function readComposerTableDraft(scope: string): CodexDocumentAttachment[] {
  if (typeof window === 'undefined' || deletedTableDraftScopes.has(scope)) return []
  try {
    const raw = window.localStorage.getItem(composerTableDraftStorageKeyFor(scope))
    if (!raw || raw.length > maxComposerTableDraftStorageLength) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is CodexDocumentAttachment => item !== null
      && typeof item === 'object'
      && item.name === 'pasted-table.md'
      && typeof item.content === 'string'
      && !item.sourceFileId).slice(0, maxDocumentsPerTurn)
  } catch {
    return []
  }
}

const composerDraftRecoveries = new ComposerDraftRecoveries({
  readDraft: readComposerDraft,
  saveDraft: saveComposerDraft,
  readTables: readComposerTableDraft,
  saveTables: saveComposerTableDraft,
})

interface ComposerFocusRestoreState {
  scope: string
  selectionStart: number
  selectionEnd: number
}

function imageMediaTypeFor(file: Pick<File, 'name' | 'type'>): CodexImageAttachment['mediaType'] | null {
  if (imageTypes.has(file.type as CodexImageAttachment['mediaType'])) return file.type as CodexImageAttachment['mediaType']
  const extension = file.name.toLowerCase().split('.').at(-1) ?? ''
  return imageMediaTypesByExtension[extension] ?? null
}

function isImageAttachmentFile(file: Pick<File, 'name' | 'type'>) {
  if (isSvgDocumentFile(file)) return false
  return file.type.startsWith('image/') || imageMediaTypeFor(file) !== null
}

function readImage(file: File): Promise<CodexImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`无法读取图片：${file.name}`))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const separator = result.indexOf(',')
      if (separator < 0) {
        reject(new Error(`无法读取图片：${file.name}`))
        return
      }
      const mediaType = imageMediaTypeFor(file)
      if (!mediaType) {
        reject(new Error(`不支持的图片格式：${file.name}`))
        return
      }
      resolve({ name: file.name || 'image', mediaType, data: result.slice(separator + 1) })
    }
    reader.readAsDataURL(file)
  })
}

function localDateTimeInputValue(date: Date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return localDate.toISOString().slice(0, 16)
}

function scheduledTimeLabel(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(getUiLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

const queuedEditReleaseWarning = '已返回输入框，但队列解除暂停尚未确认；联网后请点“解除编辑”。'

const savedQueuedEditReleaseWarning = '修改已保存，但队列解除暂停尚未确认；请点“解除编辑”重试。'

export const MessageComposer = memo(forwardRef<ComposerHandle, MessageComposerProps>(function MessageComposer({
  usageConversations,
  token,
  threadId,
  translation,
  translationRevision,
  portalTheme,
  portalThemeStyle,
  draftScope,
  onDraftChange,
  composerHeightStore,
  connection,
  isRunning,
  isReplying,
  canInterrupt,
  fileChangeSummary,
  fileChangeSummaryKey,
  onOpenChangedFile,
  reserveFileChangeSummarySpace,
  stableQueueHeight,
  composerEngine,
  showCodexPreferences,
  isInterrupting,
  writerConflict,
  modelSupportsImages,
  selectedModel,
  selectedEffort,
  selectedApprovalPolicy,
  selectedDeepseekAgentPreset,
  deepseekAgentPresetLocked,
  deepseekAgentPresetsAvailable,
  selectedDeepseekPermissionMode,
  selectedClaudePermissionMode,
  temporaryPreferences,
  onTemporaryPreferencesChange,
  modelOptions,
  reasoningOptions,
  reasoningOptionsByModel,
  authorizationOptions,
  claudeModelOptions,
  claudeEffortOptions,
  claudePermissionModeOptions,
  onModelChange,
  onEffortChange,
  onApprovalPolicyChange,
  onDeepseekAgentPresetChange,
  onDeepseekPermissionModeChange,
  onClaudePermissionModeChange,
  approvalPolicyUpdating = false,
  onUploadPdf,
  onSend,
  queuedMessages,
  onSendQueuedNow,
  onRetryQueuedTranslation,
  onBeginQueuedEdit,
  onUpdateQueuedMessage,
  onEndQueuedEdit,
  onRemoveQueued,
  onMoveQueued,
  onInterrupt,
  onContinue,
  canContinue,
  continuationPending,
  continuationLabel,
  continuationHint,
  webTools,
  onWebToolsChange,
  submissionTarget,
  acceptedWebTools,
  acceptedWebToolsContext,
  onRefresh,
  onCreateThread,
  createThreadDisabled,
  createThreadTitle,
  showModelPreferences = true,
  activePane = true,
  targetLabel,
  targetEngine,
  onFocusTarget,
}, ref) {
  useUiLanguage()
  const activeTranslation = readTranslationPreferencesIfAvailable() ?? translation
  const translationProfileId = selectedTranslationProfileId(activeTranslation)
  const sharedComposerHeight = useSyncExternalStore(composerHeightStore.subscribe, composerHeightStore.getSnapshot)
  const [draft, setDraft] = useState(() => readComposerDraft(draftScope))

  const [translationPreview, setTranslationPreview] = useState<{ key: string; text?: string; error?: string; loading: boolean } | null>(null)
  const [sending, setSending] = useState(false)
  const [webToolsAvailability, setWebToolsAvailability] = useState<WebToolsAvailability | null>(null)
  const sendingRef = useRef(false)
  const [attachedImages, setAttachedImages] = useState<CodexImageAttachment[]>([])
  const [imagesReady, setImagesReady] = useState(false)
  const [readingImages, setReadingImages] = useState(false)
  const [attachedDocuments, setAttachedDocuments] = useState<CodexDocumentAttachment[]>(() => readComposerTableDraft(draftScope))
  const [readingDocuments, setReadingDocuments] = useState(false)
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [compactLandscape, setCompactLandscape] = useState(() => typeof window !== 'undefined' && isCompactLandscape())
  const [mobileLayout, setMobileLayout] = useState(() => typeof window !== 'undefined' && (
    isMobileLayout() || Boolean(window.DevWispAndroid?.changeEndpoint)
  ))
  const [expandedFileChangesKey, setExpandedFileChangesKey] = useState<string | null>(null)
  const fileChangeFilesId = useId()
  const fileChangeAnchor = useRef<HTMLButtonElement>(null)
  const fileChangePanel = useRef<HTMLDivElement>(null)
  const fileChangeSummaryExpanded = Boolean(
    activePane && fileChangeSummary?.files.length && expandedFileChangesKey === (fileChangeSummaryKey ?? fileChangeFilesId),
  )
  const fileChangePosition = useComposerFloatingPosition(fileChangeSummaryExpanded, fileChangeAnchor, fileChangePanel, mobileLayout ? 0.9 : undefined)
  useLayoutEffect(() => setExpandedFileChangesKey(null), [activePane, draftScope, fileChangeSummaryKey])
  useEffect(() => {
    if (!fileChangeSummary?.files.length) setExpandedFileChangesKey(null)
  }, [fileChangeSummary?.files.length])
  useEffect(() => {
    if (!fileChangeSummaryExpanded) return
    const outside = (event: globalThis.PointerEvent) => {
      const target = event.target
      if (target instanceof Node && !fileChangeAnchor.current?.contains(target) && !fileChangePanel.current?.contains(target)) setExpandedFileChangesKey(null)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      event.stopPropagation()
      setExpandedFileChangesKey(null)
      fileChangeAnchor.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [fileChangeSummaryExpanded])
  const [automaticComposerHeight, setAutomaticComposerHeight] = useState(() => {
    if (typeof window === 'undefined') return defaultComposerHeight
    return isCompactLandscape() ? compactLandscapeComposerHeight : defaultComposerHeight
  })
  const composerHeight = sharedComposerHeight ?? automaticComposerHeight
  const [queuedMessagesExpanded, setQueuedMessagesExpanded] = useState(false)
  const [sendingQueuedId, setSendingQueuedId] = useState<string | null>(null)
  const [movingQueuedId, setMovingQueuedId] = useState<string | null>(null)
  const movingQueuedRef = useRef(false)
  const [editingQueuedMessageId, setEditingQueuedMessageId] = useState<string | null>(null)
  const [endingQueuedMessageId, setEndingQueuedMessageId] = useState<string | null>(null)
  const [editingQueuedPreferences, setEditingQueuedPreferences] = useState<QueuedMessageEditPreferences | null>(null)
  const [openMenu, setOpenMenu] = useState<'model' | 'effort' | 'approval' | 'agent' | 'members' | null>(null)
  const [mobileSettingsExpanded, setMobileSettingsExpanded] = useState(false)
  const mobileSettingsExpandedRef = useRef(false)
  const mobileSettingsRoot = useRef<HTMLDivElement>(null)
  const mobileSettingsToggle = useRef<HTMLButtonElement>(null)
  const mobileSettingsPanel = useRef<HTMLDivElement>(null)
  const mobileSettingsPosition = useComposerFloatingPosition(mobileLayout && mobileSettingsExpanded, mobileSettingsToggle, mobileSettingsPanel)
  const [schedulePanelOpen, setSchedulePanelOpen] = useState(false)
  const [scheduleDateTime, setScheduleDateTime] = useState('')
  const scheduleButton = useRef<HTMLButtonElement>(null)
  const schedulePanel = useRef<HTMLDivElement>(null)
  const schedulePanelPosition = useComposerFloatingPosition(schedulePanelOpen, scheduleButton, schedulePanel)
  const mobileSettingsOwner = useId()
  const scheduleDateTimeInputId = useId()
  mobileSettingsExpandedRef.current = mobileSettingsExpanded
  const composer = useRef<HTMLTextAreaElement>(null)
  const composerMounted = useRef(false)
  const draftRef = useRef(draft)
  const draftScopeRef = useRef(draftScope)
  draftScopeRef.current = draftScope
  const submissionContext = useRef({ scope: draftScope, target: submissionTarget, token, generation: 0 })
  if (submissionContext.current.scope !== draftScope || submissionContext.current.target !== submissionTarget || submissionContext.current.token !== token) {
    submissionContext.current = { scope: draftScope, target: submissionTarget, token, generation: submissionContext.current.generation + 1 }
  }
  const attachedImagesRef = useRef(attachedImages)
  attachedImagesRef.current = attachedImages
  const attachedDocumentsRef = useRef(attachedDocuments)
  attachedDocumentsRef.current = attachedDocuments
  const editingQueuedMessageIdRef = useRef<string | null>(null)
  const endingQueuedMessageIdRef = useRef<string | null>(null)
  const endQueuedEditRef = useRef(onEndQueuedEdit)
  endQueuedEditRef.current = onEndQueuedEdit
  const openMenuRef = useRef<'model' | 'effort' | 'approval' | 'agent' | 'members' | null>(null)
  const draftSaveTimer = useRef<number | undefined>(undefined)
  const tableDraftSaveTimer = useRef<number | undefined>(undefined)
  const focusRestoreAttempted = useRef(false)
  const resizeState = useRef<{ startY: number; startHeight: number } | null>(null)
  const inputIsComposing = useRef(false)
  const keyboardFallbackTimer = useRef<number | undefined>(undefined)
  const requestComposerKeyboard = useCallback(() => {
    if (!window.DevWispAndroid?.showKeyboard) return
    if (keyboardFallbackTimer.current !== undefined) window.clearTimeout(keyboardFallbackTimer.current)
    const beforeHeight = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight)
    // Let the normal WebView focus open the IME first. The native fallback
    // restarts the input connection, so only use it if focus did not open it.
    keyboardFallbackTimer.current = window.setTimeout(() => {
      keyboardFallbackTimer.current = undefined
      if (document.activeElement !== composer.current) return
      if ((window.DevWispAndroid?.getKeyboardInsetDp?.() ?? 0) > 0) return
      const height = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight)
      if (beforeHeight - height > 80) return
      window.DevWispAndroid?.showKeyboard?.()
    }, 500)
  }, [])
  useEffect(() => () => {
    if (keyboardFallbackTimer.current !== undefined) window.clearTimeout(keyboardFallbackTimer.current)
  }, [])
  const editingDraftSnapshot = useRef<{
    draft: string
    images: CodexImageAttachment[]
    documents: CodexDocumentAttachment[]
    attachmentError: string | null
  } | null>(null)

  useLayoutEffect(() => {
    const mediaQuery = window.matchMedia('(pointer: coarse)')
    const syncComposerHeight = () => {
      const landscape = isCompactLandscape()
      setCompactLandscape(landscape)
      setAutomaticComposerHeight(landscape ? compactLandscapeComposerHeight : defaultComposerHeight)
    }
    syncComposerHeight()
    if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', syncComposerHeight)
    else mediaQuery.addListener(syncComposerHeight)
    window.addEventListener(mobileLayoutChangedEvent, syncComposerHeight)
    return () => {
      window.removeEventListener(mobileLayoutChangedEvent, syncComposerHeight)
      if (typeof mediaQuery.removeEventListener === 'function') mediaQuery.removeEventListener('change', syncComposerHeight)
      else mediaQuery.removeListener(syncComposerHeight)
    }
  }, [])

  useEffect(() => {
    const mediaQuery = window.matchMedia(mobileLayoutMediaQuery)
    const syncMobileLayout = () => {
      setMobileLayout(isMobileLayout() || Boolean(window.DevWispAndroid?.changeEndpoint))
    }
    syncMobileLayout()
    if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', syncMobileLayout)
    else mediaQuery.addListener(syncMobileLayout)
    window.addEventListener(mobileLayoutChangedEvent, syncMobileLayout)
    return () => {
      window.removeEventListener(mobileLayoutChangedEvent, syncMobileLayout)
      if (typeof mediaQuery.removeEventListener === 'function') mediaQuery.removeEventListener('change', syncMobileLayout)
      else mediaQuery.removeListener(syncMobileLayout)
    }
  }, [])

  const submittingQueuedMessageId = queuedMessages.find((message) => message.deliveryState === 'submitting')?.id

  useEffect(() => {
    if (queuedMessages.length === 0) setQueuedMessagesExpanded(false)
  }, [queuedMessages.length])

  useLayoutEffect(() => {
    if (!activePane || !compactLandscape || sharedComposerHeight !== null) return
    const textarea = composer.current
    if (!textarea) return
    const measureComposerHeight = () => {
      if (!textarea.clientWidth) return
      const previousHeight = textarea.style.height
      textarea.style.height = '0px'
      // A placeholder must not grow an otherwise empty editor.
      const contentHeight = draft ? textarea.scrollHeight : compactLandscapeComposerHeight
      textarea.style.height = previousHeight
      const nextHeight = Math.min(maxComposerHeight, Math.max(minComposerHeight, contentHeight))
      setAutomaticComposerHeight((current) => current === nextHeight ? current : nextHeight)
    }
    measureComposerHeight()
    window.addEventListener('resize', measureComposerHeight)
    return () => window.removeEventListener('resize', measureComposerHeight)
  }, [activePane, compactLandscape, sharedComposerHeight, draft, attachedDocuments.length, attachedImages.length])

  const changeOpenMenu = useCallback((next: 'model' | 'effort' | 'approval' | 'agent' | 'members' | null) => {
    openMenuRef.current = next
    setOpenMenu(next)
  }, [])
  const closeMobileSettings = useCallback(() => {
    mobileSettingsExpandedRef.current = false
    setMobileSettingsExpanded(false)
    changeOpenMenu(null)
  }, [changeOpenMenu])
  const toggleMobileSettings = useCallback(() => {
    setSchedulePanelOpen(false)
    if (mobileSettingsExpandedRef.current) closeMobileSettings()
    else {
      mobileSettingsExpandedRef.current = true
      setMobileSettingsExpanded(true)
    }
  }, [closeMobileSettings])

  const toggleSchedulePanel = useCallback(() => {
    closeMobileSettings()
    if (schedulePanelOpen) {
      setSchedulePanelOpen(false)
      return
    }
    setScheduleDateTime((current) => current || localDateTimeInputValue(new Date(Date.now() + 5 * 60_000)))
    setSchedulePanelOpen(true)
  }, [closeMobileSettings, schedulePanelOpen])

  useEffect(() => {
    if (!schedulePanelOpen) return
    const closeOnOutside = (event: globalThis.PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || schedulePanel.current?.contains(target) || scheduleButton.current?.contains(target)) return
      setSchedulePanelOpen(false)
    }
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      setSchedulePanelOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [schedulePanelOpen])

  useEffect(() => {
    if (!mobileLayout || !mobileSettingsExpanded) return
    const closeOnOutside = (event: globalThis.PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || mobileSettingsRoot.current?.contains(target)) return
      const ownMenuPopover = Array.from(document.querySelectorAll<HTMLElement>('[data-mobile-settings-owner]'))
        .some((popover) => popover.dataset.mobileSettingsOwner === mobileSettingsOwner && popover.contains(target))
      if (!ownMenuPopover) closeMobileSettings()
    }
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || openMenuRef.current) return
      event.preventDefault()
      closeMobileSettings()
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [closeMobileSettings, mobileLayout, mobileSettingsExpanded, mobileSettingsOwner])

  useEffect(() => {
    if (!mobileLayout && mobileSettingsExpandedRef.current) closeMobileSettings()
  }, [closeMobileSettings, mobileLayout])

  const updateDraft = useCallback((next: string | ((current: string) => string)) => {
    const value = typeof next === 'function' ? next(draftRef.current) : next
    draftRef.current = value
    setDraft(value)
  }, [])

  useLayoutEffect(() => {
    composerMounted.current = true
    const restore = (detail: ComposerDraftRecovery) => {
      const snapshot = editingDraftSnapshot.current
      if (snapshot) {
        snapshot.draft = prependComposerDraft(detail.draft, snapshot.draft)
        snapshot.documents = mergeComposerDocuments(detail.documents, snapshot.documents)
        snapshot.attachmentError ??= detail.attachmentError
        saveComposerDraft(draftScope, snapshot.draft)
        saveComposerTableDraft(draftScope, snapshot.documents)
        return
      }
      if (detail.draft) {
        const restored = prependComposerDraft(detail.draft, draftRef.current)
        updateDraft(restored)
        saveComposerDraft(draftScope, restored)
      }
      if (detail.documents.length) {
        const restored = mergeComposerDocuments(detail.documents, attachedDocumentsRef.current)
        attachedDocumentsRef.current = restored
        setAttachedDocuments(restored)
        saveComposerTableDraft(draftScope, restored)
      }
      if (detail.attachmentError) setAttachmentError((current) => current ?? detail.attachmentError)
    }
    const unsubscribe = composerDraftRecoveries.subscribe(draftScope, restore)
    return () => {
      composerMounted.current = false
      unsubscribe()
    }
  }, [draftScope, updateDraft])

  const updateAttachedImages = useCallback((next: CodexImageAttachment[], persist = true) => {
    const images = next.slice(0, maxImagesPerTurn)
    attachedImagesRef.current = images
    setAttachedImages(images)
    if (persist && !editingQueuedMessageIdRef.current) {
      void saveComposerImageDraft(draftScope, images).catch((reason: unknown) => {
        if (draftScopeRef.current !== draftScope) return
        setAttachmentError(reason instanceof Error
          ? `图片草稿暂未保存：${reason.message} 刷新后可能无法恢复。`
          : '图片草稿暂未保存，刷新后可能无法恢复。')
      })
    }
  }, [draftScope])

  useEffect(() => {
    let active = true
    let imageDraftRevision = 0
    setImagesReady(false)
    const unsubscribe = subscribeToComposerImageDraft(draftScope, (images) => {
      if (!active || editingQueuedMessageIdRef.current) return
      imageDraftRevision += 1
      attachedImagesRef.current = images
      setAttachedImages(images)
      setImagesReady(true)
    })
    const readRevision = imageDraftRevision
    void readComposerImageDraft(draftScope).then((images) => {
      if (!active || imageDraftRevision !== readRevision || editingQueuedMessageIdRef.current) return
      attachedImagesRef.current = images
      setAttachedImages(images)
    }).catch((reason: unknown) => {
      if (!active) return
      setAttachmentError(reason instanceof Error
        ? `待发送图片恢复失败：${reason.message}`
        : '待发送图片恢复失败。')
    }).finally(() => {
      if (active) setImagesReady(true)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [draftScope])

  useEffect(() => {
    const source = draft.trim()
    const key = `${translationRevision}:${activeTranslation.provider}:${translationProfileId ?? 'default'}:${activeTranslation.style}:${source}`
    if (!activeTranslation.enabled || !containsChinese(source)) {
      setTranslationPreview(null)
      return
    }
    if (source.length > 30_000) {
      setTranslationPreview({ key, error: '内容超过 30000 字符，无法翻译。', loading: false })
      return
    }
    const controller = new AbortController()
    setTranslationPreview({ key, loading: true })
    const timer = window.setTimeout(() => {
      void devwispClient.translateText(token, { provider: activeTranslation.provider, profileId: translationProfileId, source: 'zh', target: 'en', style: activeTranslation.style, text: source }, controller.signal)
        .then((result) => { if (!controller.signal.aborted) setTranslationPreview({ key, text: result.text, loading: false }) })
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) setTranslationPreview({ key, error: reason instanceof Error ? reason.message : '翻译失败。', loading: false })
        })
    }, 700)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [draft, token, activeTranslation.enabled, activeTranslation.provider, translationProfileId, activeTranslation.style, translationRevision])

  useLayoutEffect(() => onDraftChange(draft), [draft, onDraftChange])

  useLayoutEffect(() => {
    if (focusRestoreAttempted.current) return
    focusRestoreAttempted.current = true

    const navigation = window.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    let restoreState: ComposerFocusRestoreState | null = null
    try {
      const stored = window.sessionStorage.getItem(composerFocusRestoreStorageKey)
      window.sessionStorage.removeItem(composerFocusRestoreStorageKey)
      if (stored) {
        const parsed: unknown = JSON.parse(stored)
        if (parsed && typeof parsed === 'object') {
          const candidate = parsed as Record<string, unknown>
          if (typeof candidate.scope === 'string'
            && typeof candidate.selectionStart === 'number'
            && typeof candidate.selectionEnd === 'number') {
            restoreState = {
              scope: candidate.scope,
              selectionStart: candidate.selectionStart,
              selectionEnd: candidate.selectionEnd,
            }
          }
        }
      }
    } catch {
      // Ignore browser storage restrictions; the composer still works normally.
    }
    if (navigation?.type !== 'reload' || restoreState?.scope !== draftScope) return
    const savedFocus = restoreState

    window.requestAnimationFrame(() => {
      const textarea = composer.current
      if (!textarea) return
      textarea.focus({ preventScroll: true })
      const selectionStart = Math.max(0, Math.min(savedFocus.selectionStart, textarea.value.length))
      const selectionEnd = Math.max(selectionStart, Math.min(savedFocus.selectionEnd, textarea.value.length))
      textarea.setSelectionRange(selectionStart, selectionEnd)
    })
  }, [draftScope])

  useEffect(() => () => {
    const messageId = editingQueuedMessageIdRef.current
    // Parent renders may replace this callback while the editor stays open.
    // Only an actual unmount should release its edit lease.
    if (messageId) void Promise.resolve().then(() => endQueuedEditRef.current(messageId)).catch(() => { })
  }, [])

  useImperativeHandle(ref, () => ({
    focusInput() {
      const textarea = composer.current
      if (!textarea) return
      textarea.focus({ preventScroll: true })
      const cursor = textarea.value.length
      textarea.setSelectionRange(cursor, cursor)
    },
    replaceDraft(value) {
      updateDraft(value)
      window.requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
    },
    appendReplyDraft(value, images = []) {
      if (editingQueuedMessageIdRef.current || sendingRef.current) return false
      if (attachedImagesRef.current.length + images.length > maxImagesPerTurn) return false
      if ([...attachedImagesRef.current, ...images].reduce((sum, image) => sum + Math.ceil(image.data.length * 3 / 4), 0) > 24 * 1024 * 1024) return false
      const current = draftRef.current
      const separator = current.trim() ? current.endsWith('\n') ? '\n' : '\n\n' : ''
      const next = `${current}${separator}${value}`
      updateDraft(next)
      if (images.length) updateAttachedImages([...attachedImagesRef.current, ...images])
      window.requestAnimationFrame(() => {
        const textarea = composer.current
        if (!textarea) return
        textarea.focus({ preventScroll: true })
        textarea.setSelectionRange(next.length, next.length)
      })
      return true
    },
    appendDraft(value, focus = true) {
      const current = draftRef.current
      const additions = workspacePathsMissingFromDraft(current, value.split(/\r?\n/))
      if (additions.length === 0) {
        if (focus) window.requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
        return
      }
      const separator = current && !/\s$/.test(current) ? '  ' : ''
      updateDraft(`${current}${separator}${additions.join('\n')}`)
      if (focus) window.requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
    },
    insertDraftAtCursor(value, focus = true) {
      const textarea = composer.current
      const current = draftRef.current
      const start = textarea?.selectionStart ?? current.length
      const end = textarea?.selectionEnd ?? start
      const next = `${current.slice(0, start)}${value}${current.slice(end)}`
      updateDraft(next)
      if (focus) {
        window.requestAnimationFrame(() => {
          const activeTextarea = composer.current
          if (!activeTextarea) return
          activeTextarea.focus({ preventScroll: true })
          const cursor = start + value.length
          activeTextarea.setSelectionRange(cursor, cursor)
        })
      }
    },
    addDocumentAttachment(document, focus = true) {
      const added = appendDocument(document)
      if (focus) window.requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
      return added
    },
    adoptUnassignedDraft(threadId, includeImages = true) {
      const targetScope = composerDraftScopeForThread(threadId)
      const unassignedDraft = draftScope === newThreadComposerDraftScope
        ? draftRef.current
        : readComposerDraft(newThreadComposerDraftScope)
      if (includeImages
        && targetScope !== newThreadComposerDraftScope
        && (attachedImagesRef.current.length > 0 || !imagesReady)) {
        void moveComposerImageDraft(newThreadComposerDraftScope, targetScope).then((images) => {
          if (draftScopeRef.current === targetScope) updateAttachedImages(images, false)
        }).catch((reason: unknown) => {
          if (draftScopeRef.current === targetScope) {
            setAttachmentError(reason instanceof Error
              ? `图片草稿转移失败：${reason.message}`
              : '图片草稿转移失败。')
          }
        })
      } else if (targetScope !== newThreadComposerDraftScope) {
        rememberComposerImageDraftTarget(newThreadComposerDraftScope, targetScope)
      }
      if (!unassignedDraft) return
      saveComposerDraft(targetScope, unassignedDraft)
      // The old keyed composer may unmount immediately after this callback.
      // Keep its cleanup from restoring the transferred text to the new-chat scope.
      if (draftScope === newThreadComposerDraftScope) {
        if (draftSaveTimer.current !== undefined) window.clearTimeout(draftSaveTimer.current)
        draftSaveTimer.current = undefined
        draftRef.current = ''
      }
      saveComposerDraft(newThreadComposerDraftScope, '')
      if (draftScope === targetScope) updateDraft(unassignedDraft)
    },
    closeOpenMenu() {
      if (!openMenuRef.current && !mobileSettingsExpandedRef.current && !schedulePanelOpen && !fileChangeSummaryExpanded) return false
      setExpandedFileChangesKey(null)
      setSchedulePanelOpen(false)
      closeMobileSettings()
      return true
    },
    cancelQueuedEdit() {
      if (!editingQueuedMessageIdRef.current) return false
      if (!sendingRef.current) void finishQueuedEdit()
      return true
    },
  }), [closeMobileSettings, draftScope, fileChangeSummaryExpanded, onEndQueuedEdit, schedulePanelOpen, updateAttachedImages, updateDraft])

  useEffect(() => {
    if (draftSaveTimer.current !== undefined) window.clearTimeout(draftSaveTimer.current)
    const snapshot = editingDraftSnapshot.current
    if (snapshot) {
      saveComposerDraft(draftScope, snapshot.draft)
      draftSaveTimer.current = undefined
      return
    }
    const timer = window.setTimeout(() => saveComposerDraft(draftScope, draft), 260)
    draftSaveTimer.current = timer
    return () => {
      if (draftSaveTimer.current !== timer) return
      window.clearTimeout(timer)
      draftSaveTimer.current = undefined
    }
  }, [draft, draftScope, editingQueuedMessageId])

  useLayoutEffect(() => {
    const persistDraft = () => saveComposerDraft(draftScope, editingDraftSnapshot.current?.draft ?? draftRef.current)
    window.addEventListener('pagehide', persistDraft)
    return () => {
      window.removeEventListener('pagehide', persistDraft)
      persistDraft()
    }
  }, [draftScope])

  useEffect(() => {
    if (tableDraftSaveTimer.current !== undefined) window.clearTimeout(tableDraftSaveTimer.current)
    const documents = editingDraftSnapshot.current?.documents ?? attachedDocuments
    const timer = window.setTimeout(() => {
      if (!saveComposerTableDraft(draftScope, documents) && documents.some((item) => item.name === 'pasted-table.md')) {
        setAttachmentError((current) => current ?? '表格草稿暂未保存，刷新页面后可能无法恢复。')
      }
    }, 260)
    tableDraftSaveTimer.current = timer
    return () => {
      if (tableDraftSaveTimer.current !== timer) return
      window.clearTimeout(timer)
      tableDraftSaveTimer.current = undefined
    }
  }, [attachedDocuments, draftScope, editingQueuedMessageId])

  useLayoutEffect(() => {
    const persistTables = () => saveComposerTableDraft(draftScope, editingDraftSnapshot.current?.documents ?? attachedDocumentsRef.current)
    window.addEventListener('pagehide', persistTables)
    return () => {
      window.removeEventListener('pagehide', persistTables)
      persistTables()
    }
  }, [draftScope])

  useEffect(() => {
    const rememberComposerFocus = () => {
      const textarea = composer.current
      try {
        if (!textarea || document.activeElement !== textarea) {
          window.sessionStorage.removeItem(composerFocusRestoreStorageKey)
          return
        }
        window.sessionStorage.setItem(composerFocusRestoreStorageKey, JSON.stringify({
          scope: draftScope,
          selectionStart: textarea.selectionStart,
          selectionEnd: textarea.selectionEnd,
        } satisfies ComposerFocusRestoreState))
      } catch {
        // The page reload remains safe even when session storage is disabled.
      }
    }
    window.addEventListener('pagehide', rememberComposerFocus)
    return () => window.removeEventListener('pagehide', rememberComposerFocus)
  }, [draftScope])

  useEffect(() => {
    const moveResize = (event: globalThis.PointerEvent) => {
      const resize = resizeState.current
      if (!resize) return
      const nextHeight = resize.startHeight + resize.startY - event.clientY
      composerHeightStore.resize(nextHeight)
    }
    const endResize = () => {
      resizeState.current = null
      document.body.style.removeProperty('cursor')
      document.body.style.removeProperty('user-select')
    }
    window.addEventListener('pointermove', moveResize)
    window.addEventListener('pointerup', endResize)
    window.addEventListener('pointercancel', endResize)
    return () => {
      window.removeEventListener('pointermove', moveResize)
      window.removeEventListener('pointerup', endResize)
      window.removeEventListener('pointercancel', endResize)
      endResize()
    }
  }, [composerHeightStore])

  const canCompose = !sending && !writerConflict && connection === 'connected'
  const canConfigure = canCompose
  const canSend = (draft.trim().length > 0 || attachedDocuments.length > 0 || attachedImages.length > 0)
    && !readingDocuments
    && !readingImages
    && imagesReady
    && (editingQueuedMessageId ? !sending : canCompose)
  const canAttachFiles = (editingQueuedMessageId ? !sending : canCompose) && !readingDocuments && !readingImages
  const stopWithSendButton = isRunning && canInterrupt && !writerConflict && !editingQueuedMessageId
  const continueWithSendButton = continuationPending && !isRunning && !writerConflict && !editingQueuedMessageId
    && !draft.trim() && attachedDocuments.length === 0 && attachedImages.length === 0
  const temporaryPreferencesToggle = (
    <button className="composer-menu__option composer-menu__temporary" type="button" role="switch"
      aria-checked={temporaryPreferences} disabled={!canConfigure}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => onTemporaryPreferencesChange(!temporaryPreferences)}>
      <span className="composer-menu__option-copy"><strong>{ui("仅本次")}</strong><small>{ui("发送后恢复原模型和思考等级")}</small></span>
      {temporaryPreferences ? <Check size={14} aria-hidden="true" /> : null}
    </button>
  )
  const composerSelectedModel = editingQueuedMessageId
    ? showCodexPreferences ? editingQueuedPreferences?.model ?? selectedModel : editingQueuedPreferences?.claudeModel ?? 'default'
    : selectedModel
  const composerSelectedEffort = editingQueuedMessageId
    ? showCodexPreferences ? editingQueuedPreferences?.effort ?? selectedEffort : editingQueuedPreferences?.claudeEffort ?? 'default'
    : selectedEffort
  const composerReasoningOptions = showCodexPreferences
    ? editingQueuedMessageId ? reasoningOptionsByModel[composerSelectedModel]?.options ?? reasoningOptions : reasoningOptions
    : claudeEffortOptions
  const nextPermissionMenu = canConfigure && !editingQueuedMessageId && (showCodexPreferences
    ? !approvalPolicyUpdating && authorizationOptions.length > 0
    : claudePermissionModeOptions.length > 0) ? 'approval' : null
  const changeComposerModel = useCallback((model: string) => {
    if (!editingQueuedMessageIdRef.current) {
      onModelChange(model)
      return
    }
    if (!showCodexPreferences) {
      setEditingQueuedPreferences((current) => ({ ...current, claudeModel: model }))
      return
    }
    const modelReasoning = reasoningOptionsByModel[model]
    setEditingQueuedPreferences((current) => {
      const currentEffort = current?.effort ?? selectedEffort
      if (!modelReasoning) return { ...current, model }
      const effort = modelReasoning.options.some((option) => option.value === currentEffort)
        ? currentEffort
        : modelReasoning.defaultEffort ?? modelReasoning.options[0]?.value
      return { ...current, model, effort }
    })
  }, [onModelChange, reasoningOptionsByModel, selectedEffort, showCodexPreferences])
  const selectComposerModel = useCallback((model: string) => {
    changeComposerModel(model)
    const nextReasoningOptions = showCodexPreferences
      ? reasoningOptionsByModel[model]?.options ?? reasoningOptions
      : claudeEffortOptions
    changeOpenMenu(nextReasoningOptions.length > 0 ? 'effort' : nextPermissionMenu)
  }, [changeComposerModel, changeOpenMenu, claudeEffortOptions, nextPermissionMenu, reasoningOptions, reasoningOptionsByModel, showCodexPreferences])
  const changeComposerEffort = useCallback((effort: string) => {
    if (!editingQueuedMessageIdRef.current) {
      onEffortChange(effort)
      return
    }
    setEditingQueuedPreferences((current) => showCodexPreferences
      ? { ...current, effort }
      : { ...current, claudeEffort: effort })
  }, [onEffortChange, showCodexPreferences])
  const selectComposerEffort = useCallback((effort: string) => {
    changeComposerEffort(effort)
    changeOpenMenu(nextPermissionMenu)
  }, [changeComposerEffort, changeOpenMenu, nextPermissionMenu])
  const selectComposerAgent = useCallback((preset: DeepSeekAgentPreset) => {
    onDeepseekAgentPresetChange(preset)
    changeOpenMenu(modelOptions.length > 0 ? 'model' : composerReasoningOptions.length > 0 ? 'effort' : nextPermissionMenu)
  }, [changeOpenMenu, composerReasoningOptions.length, modelOptions.length, nextPermissionMenu, onDeepseekAgentPresetChange])
  const fileChangeSummaryTotals = fileChangeSummary ? (
    <>
      <FileText size={12} aria-hidden="true" />
      <span>{fileChangeSummary.files.length} {ui(fileChangeSummary.pendingLineStats ? '个文件已编辑' : '个文件已更改')}</span>
      {fileChangeSummary.pendingLineStats ? <span title={uiFormat('{0} 个文件增删行数待统计', fileChangeSummary.pendingLineStats)}>{ui('行数待统计')}</span> : fileChangeSummary.additions > 0 || fileChangeSummary.deletions > 0 ? (
        <span className="composer-file-change-summary__stats"><i>+{fileChangeSummary.additions}</i><em>-{fileChangeSummary.deletions}</em></span>
      ) : null}
    </>
  ) : null

  async function attachImages(files: File[]): Promise<string | null> {
    if (files.length === 0) return null
    if (!imagesReady) {
      const message = '正在恢复待发送图片，请稍后再添加图片。'
      setAttachmentError(message)
      return message
    }
    if (readingImages) {
      const message = '图片仍在处理中，请稍后再添加。'
      setAttachmentError(message)
      return message
    }
    if (!modelSupportsImages) {
      const message = '当前模型不支持图片输入，请选择支持图片的模型。'
      setAttachmentError(message)
      return message
    }
    const unsupported = files.find((file) => !imageMediaTypeFor(file))
    if (unsupported) {
      const message = '只支持 PNG、JPEG、WebP 和 GIF 图片。'
      setAttachmentError(message)
      return message
    }
    const oversized = files.find((file) => file.size > maxImageSize)
    if (oversized) {
      const message = '单张图片不能超过 8 MB。'
      setAttachmentError(message)
      return message
    }
    const remaining = maxImagesPerTurn - attachedImagesRef.current.length
    if (remaining <= 0) {
      const message = `单条消息最多附加 ${maxImagesPerTurn} 张图片。`
      setAttachmentError(message)
      return message
    }
    const chosen = files.slice(0, remaining)
    setReadingImages(true)
    try {
      const next = await Promise.all(chosen.map(readImage))
      updateAttachedImages([...attachedImagesRef.current, ...next])
      const message = files.length > remaining ? `单条消息最多附加 ${maxImagesPerTurn} 张图片，其余图片未添加。` : null
      setAttachmentError(message)
      return message
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '图片读取失败。'
      setAttachmentError(message)
      return message
    } finally {
      setReadingImages(false)
    }
  }

  async function attachDocuments(files: File[]): Promise<string | null> {
    if (files.length === 0) return null
    if (readingDocuments) {
      const message = '文档仍在处理中，请稍后再添加。'
      setAttachmentError(message)
      return message
    }
    const availableSlots = maxDocumentsPerTurn - attachedDocumentsRef.current.length
    if (availableSlots <= 0) {
      const message = `单条消息最多附加 ${maxDocumentsPerTurn} 个文档。`
      setAttachmentError(message)
      return message
    }
    setReadingDocuments(true)
    const parsed: CodexDocumentAttachment[] = []
    const notices: string[] = files.length > availableSlots
      ? [`单条消息最多附加 ${maxDocumentsPerTurn} 个文档，其余文件未添加。`]
      : []
    try {
      const { readDocumentAttachment } = await import('../lib/documentAttachments')
      for (const file of files.slice(0, availableSlots)) {
        try {
          if (!isSupportedDocumentFile(file)) throw new Error('暂不支持这个文件格式。')
          if (file.size > maxDocumentFileSize) throw new Error('单个文档不能超过 20 MB。')
          if (['pdf', 'xls', 'xlsx', 'xlsm'].includes(documentExtensionOf(file.name)) || file.type === 'application/pdf') {
            const uploaded = await onUploadPdf(file)
            parsed.push({ name: uploaded.name, content: '', sourceFileId: uploaded.attachment_id })
            continue
          }
          const result = await readDocumentAttachment(file)
          parsed.push({ name: result.name, content: result.content })
          if (result.truncated) notices.push(`${file.name} 内容较多，受文件解析范围限制，部分内容未提取。`)
        } catch (reason) {
          notices.push(`${file.name || '文件'}：${reason instanceof Error ? reason.message : '读取失败。'}`)
        }
      }

      let nextDocuments = [...attachedDocumentsRef.current]
      for (const item of parsed) {
        if (nextDocuments.some((current) => item.sourceFileId
          ? current.sourceFileId === item.sourceFileId
          : !current.sourceFileId && current.name === item.name && current.content === item.content)) continue
        if (nextDocuments.length >= maxDocumentsPerTurn) {
          notices.push(`单条消息最多附加 ${maxDocumentsPerTurn} 个文档，其余文件未添加。`)
          break
        }
        if (item.sourceFileId) {
          nextDocuments.push(item)
          continue
        }
        nextDocuments.push(item)
      }
      if (nextDocuments !== attachedDocumentsRef.current) {
        attachedDocumentsRef.current = nextDocuments
        setAttachedDocuments(nextDocuments)
      }
      const message = notices.length > 0 ? notices.slice(0, 4).join(' ') : null
      setAttachmentError(message)
      return message
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '无法加载文档解析器，请刷新页面后重试。'
      setAttachmentError(message)
      return message
    } finally {
      setReadingDocuments(false)
    }
  }

  async function attachSelectedFiles(files: File[]) {
    if (!mobileLayout) {
      await attachDocuments(files)
      return
    }

    const imageFiles = files.filter(isImageAttachmentFile)
    const documentFiles = files.filter((file) => !isImageAttachmentFile(file))
    const notices: string[] = []
    if (imageFiles.length > 0) {
      const notice = await attachImages(imageFiles)
      if (notice) notices.push(notice)
    }
    if (documentFiles.length > 0) {
      const notice = await attachDocuments(documentFiles)
      if (notice) notices.push(notice)
    }
    setAttachmentError(notices.length > 0 ? notices.join(' ') : null)
  }

  async function send(event?: FormEvent<HTMLFormElement>, scheduledAt?: string, sendDirectly = false) {
    event?.preventDefault()
    if (sendingRef.current) return
    if (readingDocuments || readingImages || !imagesReady) return
    if (scheduledAt && (!Number.isFinite(Date.parse(scheduledAt)) || Date.parse(scheduledAt) <= Date.now())) {
      setAttachmentError('请选择一个未来的发送时间。')
      return
    }
    if (!scheduledAt) setSchedulePanelOpen(false)
    if (editingQueuedMessageId) {
      if (sendDirectly) {
        setAttachmentError('请先保存或取消排队消息编辑，再使用 Ctrl+Enter。')
        return
      }
      void confirmQueuedEdit()
      return
    }
    // A second submit can arrive before React commits the cleared draft.
    // Read the synchronously updated values so it cannot resend stale input.
    const prompt = draftRef.current.trim()
    if ((!prompt && attachedImagesRef.current.length === 0 && attachedDocumentsRef.current.length === 0) || !canCompose) return
    // Copy the shared-tool policy before any async work so a later toggle (or
    // another window) can never change what this submission requested.
    const webToolsSnapshot: WebToolsPolicy = composerEngine === 'deepseek-harness' || composerEngine === 'claude-code'
      ? { search: false, fetch: false }
      : { search: webTools.search, fetch: webTools.fetch }
    const submittedContext = submissionContext.current
    if (composerEngine !== 'codex'
      && (webToolsSnapshot.search || webToolsSnapshot.fetch)
      && (webToolsAvailability?.engine !== composerEngine || webToolsAvailability.token !== token
        || (webToolsSnapshot.search && !webToolsAvailability.search)
        || (webToolsSnapshot.fetch && !webToolsAvailability.fetch))) {
      setAttachmentError('已选择的共享工具当前不可用，请关闭相应开关或恢复配置后重试。')
      return
    }
    if (!modelSupportsImages && attachedImagesRef.current.length > 0) {
      setAttachmentError('当前模型不支持图片输入，请选择支持图片的模型。')
      return
    }
    let outgoingPrompt = prompt
    let backgroundTranslation: QueuedTranslationConfig | undefined
    const translationForSend = readTranslationPreferencesIfAvailable() ?? translation
    const activeProfileId = selectedTranslationProfileId(translationForSend)
    const previewKey = `${translationRevision}:${translationForSend.provider}:${activeProfileId ?? 'default'}:${translationForSend.style}:${prompt}`
    const readyPreview = translationPreview?.key === previewKey && translationPreview.text
      ? translationPreview.text.trim()
      : ''
    const wantsChineseTranslation = translationForSend.enabled && containsChinese(prompt)
    const shouldTranslateInQueue = wantsChineseTranslation
      && prompt.length <= 30_000
      && !sendDirectly
      && (isReplying || queuedMessages.length > 0 || Boolean(scheduledAt))
      && !readyPreview
    if (shouldTranslateInQueue) {
      backgroundTranslation = {
        provider: translationForSend.provider,
        ...(activeProfileId ? { profileId: activeProfileId } : {}),
        style: translationForSend.style,
      }
    } else if (wantsChineseTranslation) {
      sendingRef.current = true
      setSending(true)
      try {
        outgoingPrompt = (readyPreview
          ? readyPreview
          : (await devwispClient.translateText(token, {
            provider: translationForSend.provider, profileId: activeProfileId, source: 'zh', target: 'en', style: translationForSend.style, text: prompt,
          })).text).trim()
        if (!outgoingPrompt) throw new Error('翻译结果为空，消息没有发送。')
      } catch (reason) {
        setAttachmentError(reason instanceof Error ? reason.message : '翻译失败，消息没有发送。')
        sendingRef.current = false
        setSending(false)
        return
      }
      if (draftRef.current.trim() !== prompt) {
        setAttachmentError('翻译时输入内容发生变化，请重新发送最新内容。')
        sendingRef.current = false
        setSending(false)
        return
      }
    }
    // A translated draft belongs to the pane, engine, and thread where it was
    // submitted. Never clear or deliver it after that context has changed.
    if (!composerMounted.current || submissionContext.current.generation !== submittedContext.generation) {
      sendingRef.current = false
      if (composerMounted.current) {
        setSending(false)
        setAttachmentError('对话已切换，原草稿未发送。')
      }
      return
    }
    const previousDraft = draftRef.current
    const previousImages = attachedImagesRef.current
    const previousDocuments = attachedDocumentsRef.current
    const previousAttachmentError = attachmentError
    const pendingImageDraftClear = draftScope === newThreadComposerDraftScope
      ? null
      : saveComposerImageDraft(draftScope, []).then(
        () => ({ ok: true as const }),
        (reason: unknown) => ({ ok: false as const, reason }),
      )
    sendingRef.current = true
    setSending(true)
    updateDraft('')
    saveComposerDraft(draftScope, '')
    updateAttachedImages([], false)
    attachedDocumentsRef.current = []
    setAttachedDocuments([])
    setAttachmentError(null)
    let sent = false
    try {
      sent = await onSend({
        prompt: outgoingPrompt,
        ...(outgoingPrompt !== prompt ? { originalText: prompt } : {}),
        ...(backgroundTranslation ? { translation: backgroundTranslation, translationStatus: 'pending' as const } : {}),
        images: previousImages,
        documents: previousDocuments,
        model: showCodexPreferences ? selectedModel || undefined : undefined,
        effort: showCodexPreferences ? selectedEffort || undefined : undefined,
        deepseekAgentPreset: composerEngine === 'deepseek-harness' ? selectedDeepseekAgentPreset : undefined,
        deepseekPermissionMode: composerEngine === 'deepseek-harness' ? selectedDeepseekPermissionMode : undefined,
        approvalPolicy: showCodexPreferences ? selectedApprovalPolicy : undefined,
        claudeModel: !showCodexPreferences && selectedModel !== 'default' ? selectedModel : undefined,
        claudeEffort: !showCodexPreferences && selectedEffort !== 'default' ? selectedEffort : undefined,
        claudePermissionMode: showCodexPreferences ? undefined : selectedClaudePermissionMode,
        ...(composerEngine !== 'codex' ? { webTools: webToolsSnapshot } : {}),
        submitScope: draftScope,
        submitTarget: submittedContext.target,
        ...(sendDirectly ? { sendDirectly: true } : {}),
        scheduledAt,
      })
    } catch (reason) {
      setAttachmentError(reason instanceof Error ? reason.message : '发送失败，草稿已恢复。')
    }
    if (!sent) {
      const transferredImageTarget = pendingComposerImageDraftTarget(draftScope)
      let imagesMovedToNewThread = false
      if (transferredImageTarget) {
        try {
          await moveComposerImageDraft(draftScope, transferredImageTarget)
          forgetComposerImageDraftTarget(draftScope)
          imagesMovedToNewThread = true
        } catch (reason) {
          forgetComposerImageDraftTarget(draftScope)
          setAttachmentError(reason instanceof Error
            ? `发送失败，图片仍保留在原草稿：${reason.message}`
            : '发送失败，图片仍保留在原草稿。')
        }
      }
      const sameSubmissionContext = composerMounted.current
        && submissionContext.current.generation === submittedContext.generation
      const restoreScope = transferredImageTarget ?? (!sameSubmissionContext ? draftScope : null)
      if (restoreScope) composerDraftRecoveries.recover(restoreScope, {
        draft: previousDraft, documents: previousDocuments, attachmentError: previousAttachmentError,
      })
      else updateDraft((current) => prependComposerDraft(previousDraft, current))
      let persistedImages: CodexImageAttachment[] = []
      if (pendingImageDraftClear && !imagesMovedToNewThread) {
        try {
          persistedImages = await readComposerImageDraft(draftScope)
        } catch {
          // Keep the in-memory images when browser storage is unavailable.
        }
      }
      const restoredImages = [...previousImages, ...(sameSubmissionContext ? attachedImagesRef.current : []), ...persistedImages]
        .filter((image, index, images) => images.findIndex((candidate) => candidate.name === image.name && candidate.data === image.data) === index)
      if (sameSubmissionContext) updateAttachedImages(restoredImages, !imagesMovedToNewThread)
      else if (!imagesMovedToNewThread) {
        try { await saveComposerImageDraft(draftScope, restoredImages) } catch { /* Preserve the original in-memory draft when storage is unavailable. */ }
      }
      if (!restoreScope) {
        const restoredDocuments = mergeComposerDocuments(previousDocuments, attachedDocumentsRef.current)
        attachedDocumentsRef.current = restoredDocuments
        setAttachedDocuments(restoredDocuments)
        setAttachmentError((current) => current ?? previousAttachmentError)
      }
    } else {
      forgetComposerImageDraftTarget(draftScope)
      if (scheduledAt) {
        setSchedulePanelOpen(false)
        setScheduleDateTime('')
      }
      try {
        if (pendingImageDraftClear) {
          const result = await pendingImageDraftClear
          if (!result.ok) throw result.reason
        } else {
          await saveComposerImageDraft(draftScope, [])
        }
      } catch (reason) {
        if (draftScopeRef.current === draftScope) {
          setAttachmentError(reason instanceof Error
            ? `消息已发送，但清除图片草稿失败：${reason.message}`
            : '消息已发送，但清除图片草稿失败。')
        }
      }
    }
    sendingRef.current = false
    setSending(false)
  }

  function submitScheduledMessage() {
    const scheduledTime = new Date(scheduleDateTime)
    if (!scheduleDateTime || Number.isNaN(scheduledTime.getTime()) || scheduledTime.getTime() <= Date.now()) {
      setAttachmentError('请选择一个未来的发送时间。')
      return
    }
    setSchedulePanelOpen(false)
    void send(undefined, scheduledTime.toISOString())
  }

  function restoreDraftAfterQueuedEdit() {
    const snapshot = editingDraftSnapshot.current
    editingDraftSnapshot.current = null
    if (!snapshot) return
    updateDraft(snapshot.draft)
    updateAttachedImages(snapshot.images)
    attachedDocumentsRef.current = snapshot.documents
    setAttachedDocuments(snapshot.documents)
    setAttachmentError(snapshot.attachmentError)
  }

  async function beginQueuedEdit(message: QueuedTurnMessage) {
    if (editingQueuedMessageIdRef.current || endingQueuedMessageIdRef.current || sendingRef.current || sendingQueuedId) return
    if (!imagesReady) {
      setAttachmentError('图片草稿恢复完成后再编辑排队消息。')
      return
    }
    sendingRef.current = true
    setSending(true)
    try {
      if (!await onBeginQueuedEdit(message.id)) {
        setAttachmentError('这条排队消息正在处理中，请稍后再试。')
        return
      }
      editingDraftSnapshot.current = {
        draft: draftRef.current,
        images: attachedImagesRef.current,
        documents: attachedDocuments,
        attachmentError,
      }
      setEditingQueuedPreferences(showCodexPreferences
        ? { model: message.model ?? selectedModel, effort: message.effort ?? selectedEffort }
        : { claudeModel: message.claudeModel ?? 'default', claudeEffort: message.claudeEffort ?? 'default' })
      editingQueuedMessageIdRef.current = message.id
      setEditingQueuedMessageId(message.id)
      updateDraft(message.originalText ?? message.text)
      updateAttachedImages(message.images, false)
      attachedDocumentsRef.current = message.documents ?? []
      setAttachedDocuments(message.documents ?? [])
      setAttachmentError(null)
      window.requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
    } catch (reason) {
      setAttachmentError(reason instanceof Error ? reason.message : '这条排队消息正在处理中，请稍后再试。')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  async function releaseQueuedEdit(messageId: string, saved = false) {
    if (endingQueuedMessageIdRef.current) return false
    endingQueuedMessageIdRef.current = messageId
    setEndingQueuedMessageId(messageId)
    try {
      if (await endQueuedEditRef.current(messageId) === false) throw new Error('Edit release unconfirmed')
      if (composerMounted.current) setAttachmentError((current) =>
        current === queuedEditReleaseWarning || current === savedQueuedEditReleaseWarning ? null : current)
      return true
    } catch {
      if (composerMounted.current) setAttachmentError(saved ? savedQueuedEditReleaseWarning : queuedEditReleaseWarning)
      return false
    } finally {
      endingQueuedMessageIdRef.current = null
      if (composerMounted.current) setEndingQueuedMessageId(null)
    }
  }

  function finishQueuedEdit(saved = false) {
    const messageId = editingQueuedMessageIdRef.current
    if (!messageId) return
    editingQueuedMessageIdRef.current = null
    setEditingQueuedMessageId(null)
    setEditingQueuedPreferences(null)
    restoreDraftAfterQueuedEdit()
    // Returning to the draft must not depend on a network acknowledgement.
    // The queue keeps its pause until release is confirmed or explicitly retried.
    void releaseQueuedEdit(messageId, saved)
  }

  async function confirmQueuedEdit() {
    const messageId = editingQueuedMessageIdRef.current
    if (!messageId || sendingRef.current) return
    const prompt = draftRef.current.trim()
    if (!prompt && attachedImages.length === 0 && attachedDocuments.length === 0) {
      setAttachmentError('消息内容和附件不能同时为空。')
      return
    }
    sendingRef.current = true
    setSending(true)
    try {
      let outgoingPrompt = prompt
      const translationForSend = readTranslationPreferencesIfAvailable() ?? translation
      if (translationForSend.enabled && containsChinese(prompt)) {
        const result = await devwispClient.translateText(token, {
          provider: translationForSend.provider, profileId: selectedTranslationProfileId(translationForSend), source: 'zh', target: 'en', style: translationForSend.style, text: prompt,
        })
        if (draftRef.current.trim() !== prompt) throw new Error('翻译时输入内容发生变化，请重新确认最新内容。')
        outgoingPrompt = result.text.trim()
        if (!outgoingPrompt) throw new Error('翻译结果为空，排队消息没有更新。')
      }
      if (!await onUpdateQueuedMessage(messageId, {
        prompt: outgoingPrompt,
        ...(outgoingPrompt !== prompt ? { originalText: prompt } : {}),
        images: attachedImages,
        documents: attachedDocuments,
        model: showCodexPreferences ? editingQueuedPreferences?.model || undefined : undefined,
        effort: showCodexPreferences ? editingQueuedPreferences?.effort || undefined : undefined,
        claudeModel: !showCodexPreferences && editingQueuedPreferences?.claudeModel !== 'default'
          ? editingQueuedPreferences?.claudeModel
          : undefined,
        claudeEffort: !showCodexPreferences && editingQueuedPreferences?.claudeEffort !== 'default'
          ? editingQueuedPreferences?.claudeEffort
          : undefined,
      })) {
        setAttachmentError('修改未确认保存，内容仍在输入框中。请重试确认，或取消编辑返回原草稿。')
        return
      }
      finishQueuedEdit(true)
    } catch (reason) {
      setAttachmentError(reason instanceof Error ? reason.message : '翻译失败，排队消息没有更新。')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  function cancelQueuedEdit() {
    if (!editingQueuedMessageIdRef.current) return
    void finishQueuedEdit()
  }

  async function sendQueuedNow(messageId: string, mode: QueuedMessageSendMode) {
    if (sendingQueuedId) return
    setSendingQueuedId(messageId)
    try {
      if (await onSendQueuedNow(messageId, mode)) {
        setAttachmentError(null)
      } else {
        setAttachmentError(mode === 'steer'
          ? '插队发送未确认成功，消息仍在队列中；请查看错误提示或核对聊天记录。'
          : '消息仍在队列中，将在前面的回复结束后按它保存的模型和思考等级发送。')
      }
    } finally {
      setSendingQueuedId((current) => current === messageId ? null : current)
    }
  }

  async function moveQueuedMessage(messageId: string, adjacentMessageId: string, direction: 'up' | 'down') {
    if (movingQueuedRef.current) return
    movingQueuedRef.current = true
    setMovingQueuedId(messageId)
    try {
      await onMoveQueued(messageId, adjacentMessageId, direction)
    } finally {
      movingQueuedRef.current = false
      setMovingQueuedId(null)
    }
  }

  function handleInputKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    const action = composerKeyAction(event.nativeEvent, inputIsComposing.current)
    if (!action) return
    if (action !== 'send') {
      event.preventDefault()
      event.stopPropagation()
      if (action === 'direct' && canSend) void send(undefined, undefined, true)
      return
    }
    if (!canSend) return
    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }

  function handleQueueKeyboardShortcut(event: KeyboardEvent<HTMLFormElement>) {
    if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    if (queuedMessages.length === 0 || inputIsComposing.current || event.nativeEvent.isComposing) return

    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target !== composer.current && target.closest('input, select, textarea, [contenteditable="true"]')) return
    if (target === composer.current && draftRef.current.length > 0) return

    event.preventDefault()
    event.stopPropagation()
    setQueuedMessagesExpanded(event.key === 'ArrowUp')
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (readingDocuments) return
    const pastedText = event.clipboardData.getData('text/plain')
    const html = event.clipboardData.getData('text/html')
    const pastedTable = clipboardTableToMarkdown(html, pastedText)
    const insertPastedText = (value: string, asBlock: boolean) => {
      const textarea = composer.current
      const current = draftRef.current
      const start = textarea?.selectionStart ?? current.length
      const end = textarea?.selectionEnd ?? start
      const before = current.slice(0, start)
      const after = current.slice(end)
      const prefix = !asBlock || before.length === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
      const suffix = !asBlock || after.length === 0 || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
      updateDraft(`${before}${prefix}${value}${suffix}${after}`)
      window.requestAnimationFrame(() => {
        const activeTextarea = composer.current
        if (!activeTextarea) return
        const cursor = before.length + prefix.length + value.length
        activeTextarea.focus({ preventScroll: true })
        activeTextarea.setSelectionRange(cursor, cursor)
      })
    }
    const appendPastedTable = (value: string) => {
      if (attachedDocumentsRef.current.length >= maxDocumentsPerTurn) {
        insertPastedText(value, true)
        return
      }
      appendDocument({ name: 'pasted-table.md', content: value })
    }
    const directFiles = Array.from(event.clipboardData.files)
    const itemFiles = Array.from(event.clipboardData.items)
      .map((item) => item.kind === 'file' ? item.getAsFile() : null)
      .filter((file): file is File => file !== null)
    const clipboardFiles = directFiles.length > 0 ? directFiles : itemFiles
    const fileImages = clipboardFiles.filter(isImageAttachmentFile)
    const fileDocuments = clipboardFiles.filter(isSvgDocumentFile)
    const { text: copiedMessageText, images: embeddedImages } = richMessageContentFromClipboardHtml(html)
    const images = embeddedImages.length > fileImages.length ? embeddedImages : fileImages
    if (images.length > 0 || fileDocuments.length > 0) {
      event.preventDefault()
      if (images.length > 0) void attachImages(images)
      if (fileDocuments.length > 0) void attachDocuments(fileDocuments)
      const labels = images.map((image) => `[图片：${image.name}]`).join('\n\n')
      const plainText = labels && pastedText === labels
        ? ''
        : labels && pastedText.endsWith(`\n\n${labels}`)
          ? pastedText.slice(0, -(labels.length + 2))
          : pastedText
      const text = copiedMessageText ?? recoverCopiedMessageTextFromImagePaste(pastedText, images) ?? plainText
      if (pastedTable) appendPastedTable(pastedTable)
      else if (text) insertPastedText(text, false)
      return
    }
    if (copiedMessageText !== null) {
      event.preventDefault()
      const copiedTable = clipboardTableToMarkdown('', copiedMessageText)
      if (copiedTable) appendPastedTable(copiedTable)
      else if (copiedMessageText.length >= longPasteThreshold) appendDocument({ name: 'pasted-content.md', content: copiedMessageText })
      else if (copiedMessageText) insertPastedText(copiedMessageText, false)
      return
    }
    if (pastedTable) {
      event.preventDefault()
      appendPastedTable(pastedTable)
      return
    }
    if (pastedText.length < longPasteThreshold) return
    event.preventDefault()
    appendDocument({ name: 'pasted-content.md', content: pastedText })
  }

  function startComposerResize(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault()
    composerHeightStore.resize(composerHeight)
    resizeState.current = { startY: event.clientY, startHeight: composerHeight }
    document.body.style.cursor = 'ns-resize'
    document.body.style.userSelect = 'none'
  }

  function appendDocument(document: CodexDocumentAttachment) {
    const current = attachedDocumentsRef.current
    const isSelection = isWorkspaceSelectionDocument(document)
    if (current.some((item) => document.sourceFileId
      ? item.sourceFileId === document.sourceFileId
      : !item.sourceFileId && (isSelection
        ? sameWorkspaceSelectionDocument(item, document)
        : item.name === document.name && item.content === document.content))) return false
    if (current.length >= maxDocumentsPerTurn) {
      setAttachmentError(`单条消息最多附加 ${maxDocumentsPerTurn} 个文档。`)
      return false
    }
    const numberedCurrent = current.reduce<CodexDocumentAttachment[]>((documents, item) => {
      documents.push(isWorkspaceSelectionDocument(item) ? numberWorkspaceSelectionDocument(item, documents) : item)
      return documents
    }, [])
    const nextDocument = isSelection ? numberWorkspaceSelectionDocument(document, numberedCurrent) : document
    if (document.sourceFileId) {
      const next = [...numberedCurrent, nextDocument]
      attachedDocumentsRef.current = next
      setAttachedDocuments(next)
      setAttachmentError(null)
      return true
    }
    const next = [...numberedCurrent, nextDocument]
    attachedDocumentsRef.current = next
    setAttachedDocuments(next)
    setAttachmentError(null)
    return true
  }

  const agentOptions = [
    { value: 'standard', label: 'Standard', description: ui('标准开发工具、技能与工作流') },
    { value: 'ptc', label: 'PTC', description: ui('通过代码编排工具调用') },
    { value: 'minimal', label: 'Minimal', description: ui('精简工具与原生终端') },
    { value: 'cordis', label: 'Creator', description: ui('Cordis 插件开发与运行时检查') },
    ...(selectedDeepseekAgentPreset === 'legacy' ? [{ value: 'legacy', label: ui('旧版 SDK') }] : []),
  ]
  const preferenceMenus = <ComposerPreferences {...{
    agentOptions,
    approvalPolicyUpdating,
    authorizationOptions,
    canCompose,
    canConfigure,
    changeOpenMenu,
    claudeModelOptions,
    claudePermissionModeOptions,
    composerEngine,
    composerReasoningOptions,
    composerSelectedEffort,
    composerSelectedModel,
    deepseekAgentPresetLocked,
    deepseekAgentPresetsAvailable,
    editingQueuedMessageId,
    mobileLayout,
    mobileSettingsExpanded,
    mobileSettingsOwner,
    modelOptions,
    onApprovalPolicyChange,
    onClaudePermissionModeChange,
    onDeepseekPermissionModeChange,
    openMenu,
    portalTheme,
    portalThemeStyle,
    selectComposerAgent,
    selectComposerEffort,
    selectComposerModel,
    selectedApprovalPolicy,
    selectedClaudePermissionMode,
    selectedDeepseekAgentPreset,
    selectedDeepseekPermissionMode,
    showCodexPreferences,
    temporaryPreferences,
    temporaryPreferencesToggle,
  }} />

  const settingsMenus = <>

    {showModelPreferences ? preferenceMenus : null}
  </>

  const hasFileChanges = Boolean(fileChangeSummary && fileChangeSummary.files.length > 0)
  return (
    <div className="composer-dock">
      {(targetLabel || hasFileChanges) ? (
        <div className={`composer-target-bar${targetLabel ? ' composer-target-bar--multi' : ''}`}>
          {targetLabel ? (
            <button type="button" className="composer-target-pill" onClick={onFocusTarget} title={uiFormat('当前发送目标：{0}', targetLabel)}>
              {targetEngine ? <EngineBrandIcon engine={targetEngine} size={12} /> : null}
              <span>{ui('发送到')}</span>
              <strong>{targetLabel}</strong>
            </button>
          ) : null}

          {hasFileChanges ? (
            <div className={`composer-file-change-summary${fileChangeSummaryExpanded ? ' composer-file-change-summary--expanded' : ''}`} aria-live="polite" aria-label={fileChangeSummary!.pendingLineStats ? uiFormat('{0} 个文件已编辑，{1} 个文件增删行数待统计', fileChangeSummary!.files.length, fileChangeSummary!.pendingLineStats) : uiFormat("{0} 个文件已更改，新增 {1} 行，删除 {2} 行", fileChangeSummary!.files.length, fileChangeSummary!.additions, fileChangeSummary!.deletions)}>
              <button
                ref={fileChangeAnchor}
                className="composer-file-change-summary__toggle"
                type="button"
                aria-expanded={fileChangeSummaryExpanded}
                aria-haspopup="dialog"
                aria-controls={fileChangeFilesId}
                aria-label={uiFormat("{0} 个文件已更改，{1}文件明细", fileChangeSummary!.files.length, fileChangeSummaryExpanded ? ui('收起') : ui('展开'))}
                title={fileChangeSummaryExpanded ? ui('收起文件明细') : ui('查看文件明细')}
                onClick={(event) => {
                  changeOpenMenu(null)
                  setSchedulePanelOpen(false)
                  closeMobileSettings()
                  setExpandedFileChangesKey(fileChangeSummaryExpanded ? null : fileChangeSummaryKey ?? fileChangeFilesId)
                  if (!fileChangeSummaryExpanded && event.detail === 0) requestAnimationFrame(() => fileChangePanel.current?.focus({ preventScroll: true }))
                }}
              >
                {fileChangeSummaryTotals}
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {fileChangeSummaryExpanded ? createPortal(
                <div className={`composer-portal-theme remote-shell--theme-${portalTheme}`} style={{ ...portalThemeStyle, display: 'contents', font: fileChangeAnchor.current ? getComputedStyle(fileChangeAnchor.current).font : undefined, '--chat-font-size': fileChangeAnchor.current ? getComputedStyle(fileChangeAnchor.current).fontSize : undefined } as CSSProperties}>
                  <div id={fileChangeFilesId} ref={fileChangePanel} className="composer-menu__popover composer-menu__popover--floating composer-file-change-popover" role="dialog" aria-modal="false" aria-labelledby={`${fileChangeFilesId}-title`} tabIndex={-1} style={fileChangePosition ?? { visibility: 'hidden' }}>
                    <header className="composer-file-change-popover__heading">
                      <strong id={`${fileChangeFilesId}-title`}>{uiFormat('本次已编辑 {0} 个文件', fileChangeSummary!.files.length)}</strong>
                      <button type="button" aria-label={ui('收起文件明细')} onClick={() => { setExpandedFileChangesKey(null); fileChangeAnchor.current?.focus({ preventScroll: true }) }}><X size={15} aria-hidden="true" /></button>
                    </header>
                    <div className="composer-file-change-summary__files" aria-label={ui('各文件增删行数')}>
                      <ComposerFileList key={fileChangeSummaryKey ?? fileChangeFilesId} files={fileChangeSummary!.files} onOpenFile={onOpenChangedFile ? (file) => { setExpandedFileChangesKey(null); onOpenChangedFile(file.path, file.diff, file.cwd) } : undefined} />
                    </div>
                  </div>
                </div>, document.body,
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <form
        className={`message-composer${isReplying ? ' message-composer--running' : ''}`}
        ref={isReplying ? syncReplyBreatheOnMount : undefined}
        onKeyDownCapture={handleQueueKeyboardShortcut}
        onAnimationStart={(event) => { if (event.animationName === 'composer-fill-breathe') scheduleReplyBreatheSync() }}
        onSubmit={(event) => void send(event)}
      >
        <span className="message-composer__breath" data-reply-breath-layer aria-hidden="true" />
        {editingQueuedMessageId ? (
          <div className="composer-edit-bar">
            <span>{ui("正在修改排队消息")}</span>
            <button className="composer-edit-cancel" type="button" onClick={cancelQueuedEdit} disabled={sending} aria-label={ui("取消修改排队消息")} title={ui("取消修改排队消息")}><X size={15} /></button>
          </div>
        ) : null}
        <ComposerAttachments {...{
          attachedDocuments,
          attachedDocumentsRef,
          attachedImages,
          attachedImagesRef,
          attachmentError,
          editingQueuedMessageId,
          readingDocuments,
          readingImages,
          sending,
          setAttachedDocuments,
          updateAttachedImages,
        }} /><div className={`composer-input-stack${stableQueueHeight ? ' composer-input-stack--stable' : ''}`}>
          {stableQueueHeight ? (
            <div className="composer-input-stack__sizer" aria-hidden="true">
              <div className="composer-queue composer-queue--collapsed">
                <div className="composer-queue__heading"><span>{ui("已排队 1 条")}</span><ChevronDown size={14} /></div>
              </div>
              <div className="composer-editor" style={{ height: `${composerHeight}px` }} />
            </div>
          ) : null}
          <div className="composer-input-stack__body">
            {queuedMessages.length > 0 ? (
              <ComposerQueue {...{
                activeTranslation,
                beginQueuedEdit,
                claudeEffortOptions,
                claudeModelOptions,
                composerEngine,
                continuationPending,
                editingQueuedMessageId,
                endingQueuedMessageId,
                isRunning,
                modelOptions,
                moveQueuedMessage,
                movingQueuedId,
                onRemoveQueued,
                onRetryQueuedTranslation,
                queuedMessages,
                queuedMessagesExpanded,
                reasoningOptions,
                releaseQueuedEdit,
                scheduledTimeLabel,
                sendQueuedNow,
                sending,
                sendingQueuedId,
                setQueuedMessagesExpanded,
                showCodexPreferences,
                submittingQueuedMessageId,
              }} />
            ) : null}
            {activeTranslation.enabled && containsChinese(draft) ? <div className="composer-translation-preview" aria-live="polite">
              <strong>{ui("英文发送预览")}</strong>
              {translationPreview?.key === `${translationRevision}:${activeTranslation.provider}:${translationProfileId ?? 'default'}:${activeTranslation.style}:${draft.trim()}` && translationPreview.text
                ? <p>{translationPreview.text}</p>
                : translationPreview?.key === `${translationRevision}:${activeTranslation.provider}:${translationProfileId ?? 'default'}:${activeTranslation.style}:${draft.trim()}` && translationPreview.error
                  ? <p className="composer-translation-preview__error">{uiMessage(translationPreview.error)}</p>
                  : <p>{ui("正在翻译最新内容…")}</p>}
            </div> : null}
            <div className="composer-editor" style={{ height: `${composerHeight}px` }}>
              <button className="composer-resize" type="button" onPointerDown={startComposerResize} aria-label={ui("调整输入框高度")} title={ui("上下拖动调整输入框高度")}><ChevronsUpDown size={14} /></button>
              <textarea
                ref={composer}
                data-chat-composer
                value={draft}
                onChange={(event) => { updateDraft(event.target.value) }}
                onCompositionStart={() => { inputIsComposing.current = true }}
                onCompositionEnd={() => { inputIsComposing.current = false }}
                onBlur={() => { inputIsComposing.current = false }}
                onKeyDownCapture={(event) => {
                  if (inputIsComposing.current && event.key === 'Escape') event.stopPropagation()
                }}
                onKeyDown={handleInputKey}
                onPaste={handlePaste}
                onFocus={requestComposerKeyboard}
                onPointerDown={(event) => {
                  if (document.activeElement === event.currentTarget) {
                    requestComposerKeyboard()
                  }
                }}
                placeholder={editingQueuedMessageId ? ui('编辑排队消息…') : uiFormat("给{0}发送消息…", ` ${engineLabel(composerEngine)}`)}
                aria-label={editingQueuedMessageId ? ui('编辑排队消息') : uiFormat("发送消息给{0}", ` ${engineLabel(composerEngine)}`)}
                aria-keyshortcuts={[
                  stableQueueHeight ? 'Control+ArrowLeft Control+ArrowRight' : '',
                  editingQueuedMessageId ? '' : 'Control+Enter',
                ].filter(Boolean).join(' ') || undefined}
                title={`${editingQueuedMessageId ? ui('Enter 确认编辑；请先结束编辑再使用 Ctrl+Enter') : composerEngine === 'deepseek-harness' ? ui('回复结束后依次发送；Ctrl+Enter 追加到当前任务') : showCodexPreferences ? ui('Ctrl+Enter 立即发送；回复时插队') : ui('Ctrl+Enter 提交到当前 Claude 会话；当前回复结束后处理')}${stableQueueHeight ? ui('；Ctrl+←/→ 切换并发窗口') : ''}`}
                inputMode="text"
                enterKeyHint="send"
              />
            </div>
          </div>
        </div>
        <div className="message-composer__footer">
          <div className="composer-footer-start">
            <button className="composer-new-thread-button" type="button" onClick={onCreateThread} disabled={createThreadDisabled} aria-label={createThreadTitle} title={createThreadTitle}><MessageSquarePlus size={17} aria-hidden="true" /></button>
            <div className={`composer-preferences${mobileLayout ? ' composer-preferences--mobile' : ''}`} ref={mobileSettingsRoot}>
              {!showModelPreferences ? null : mobileLayout ? <>
                <button ref={mobileSettingsToggle} className="composer-new-thread-button composer-settings-toggle" type="button" onClick={toggleMobileSettings} aria-label={mobileSettingsExpanded ? ui('关闭对话设置') : ui('打开对话设置')} aria-expanded={mobileSettingsExpanded}>
                  {mobileSettingsExpanded ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
                </button>
                {mobileSettingsExpanded ? createPortal(
                  <div className={`composer-portal-theme remote-shell--theme-${portalTheme}`} style={{ ...portalThemeStyle, display: 'contents' }}>
                    <div ref={mobileSettingsPanel} className="composer-menu__popover composer-menu__popover--floating composer-preferences__mobile-panel" role="group" aria-label={ui("对话设置")} data-mobile-settings-owner={mobileSettingsOwner} style={mobileSettingsPosition ?? { visibility: 'hidden' }}>
                      <div className="composer-preferences__controls">{settingsMenus}</div>
                    </div>
                  </div>,
                  document.body,
                ) : null}
              </> : <div className="composer-preferences__controls">{settingsMenus}</div>}
              <span className="composer-hint">{imagesReady ? <ShieldCheck size={14} /> : <LoaderCircle className="spin" size={14} />}{!imagesReady ? ui('正在恢复待发送图片…') : editingQueuedMessageId ? ui('Enter 确定 · Shift+Enter 换行') : continuationPending ? (continuationHint ?? ui('继续会另起一轮；再次 Esc 取消续接')) : ui('Enter 发送 · Shift+Enter 换行')}</span>
            </div>
            <ComposerWebTools token={token} engine={composerEngine} harnessPreset={composerEngine === 'deepseek-harness' ? selectedDeepseekAgentPreset : undefined} policy={webTools} onChange={onWebToolsChange} onAvailabilityChange={setWebToolsAvailability} acceptedWebTools={acceptedWebTools} acceptedWebToolsContext={acceptedWebToolsContext} disabled={Boolean(editingQueuedMessageId)} continuationPending={continuationPending} />
          </div>
          <ComposerActions {...{
            attachSelectedFiles,
            canAttachFiles,
            canCompose,
            canContinue,
            canSend,
            composerEngine,
            continuationLabel,
            continueWithSendButton,
            editingQueuedMessageId,
            imagesReady,
            isInterrupting,
            isRunning,
            mobileLayout,
            onContinue,
            onInterrupt,
            onRefresh,
            readingDocuments,
            readingImages,
            scheduleButton,
            sending,
            showCodexPreferences,
            stopWithSendButton,
            toggleSchedulePanel,
            writerConflict,
          }} />
        </div>
        {schedulePanelOpen ? createPortal(
          <div className={`composer-portal-theme remote-shell--theme-${portalTheme}`} style={{ ...portalThemeStyle, display: 'contents' }}>
            <div ref={schedulePanel} className="composer-menu__popover composer-menu__popover--floating composer-schedule-panel" role="dialog" aria-label={ui("定时发送")} style={schedulePanelPosition ?? { visibility: 'hidden' }}>
              <label className="composer-schedule-panel__label" htmlFor={scheduleDateTimeInputId}>{ui("发送时间")}</label>
              <input id={scheduleDateTimeInputId} className="composer-schedule-panel__input" type="datetime-local" min={localDateTimeInputValue(new Date())} value={scheduleDateTime} onChange={(event) => setScheduleDateTime(event.currentTarget.value)} />
              <small>{ui("本地时间；无会话时先创建，到点自动发送。")}</small>
              <div className="composer-schedule-panel__actions">
                <button className="composer-schedule-panel__button" type="button" onClick={() => setSchedulePanelOpen(false)}>{ui("取消")}</button>
                <button className="composer-schedule-panel__button composer-schedule-panel__button--primary" type="button" disabled={!scheduleDateTime || !canCompose || !canSend || Boolean(editingQueuedMessageId) || readingImages || readingDocuments || !imagesReady} onClick={submitScheduledMessage}>{ui("加入排队")}</button>
              </div>
            </div>
          </div>,
          document.body,
        ) : null}
      </form>
      <ComposerTokenUsage token={token} threadId={threadId} engine={composerEngine} isRunning={isReplying} conversations={usageConversations} />
    </div>
  )
}))
