import { AlertTriangle, ChevronDown, FolderOpen, LoaderCircle, Menu, Plus, Terminal as TerminalIcon, X } from './common/Icons'
import { Fragment, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent, type WheelEvent as ReactWheelEvent } from 'react'
import { type CodexActivityTimelineEntry, type CodexFileChange } from '../hooks/useDevWisp'
import { devwispClient, type CodexDocumentAttachment, type CodexImageAttachment, type CodexMessage } from '../lib/devwispClient'
import { assistantChoiceStartIndex } from '../lib/messageChoices'
import { earlierTurnMessageWindow, recentTurnMessageWindow, visibleTurnMessageStart } from '../lib/messageWindow'
import { forgetOpenTerminalThread, isOpenTerminalThread, rememberOpenTerminalThread } from '../lib/terminalScreenMemory'
import { containsChinese, readTranslationPreferencesIfAvailable, selectedTranslationProfileId } from '../lib/translationPreferences'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { ActivityTimelineContent } from './ActivityTimelineContent'
import { connectionLabel } from './chatConnection'
import { ChatOverlayPanel } from './ChatOverlayPanel'
import { emptyOperations, engineLabel, longPasteThreshold, modelIdOf, modelLabelOf, resendImageAttachments, scheduleReplyBreatheSync, syncReplyBreatheOnMount, TerminalDialog, titleOf, workspaceAbsolutePath, workspaceParentPath } from './chatShared'
import { type ChoiceReplyDelivery, type ComposerMenuOption, type RemoteChatPaneProps, type WorkspaceTerminalRequest } from './chatTypes'
import { ChatActivityLine, ChatFileChangeCard, ChatOperationLog, ChatTurnElapsed } from './ChatStatusBar'
import { HarnessBridge } from './HarnessBridge'
import { InlineQuestionHost } from './InlineQuestionHost'
import { MessageBubble } from './MessageBubble'
import { TerminalRecoveryBoundary } from './TerminalRecoveryBoundary'
import './RemoteChatPane.css'

function WelcomeTypingTitle({ text }: { text: string }) {
  useUiLanguage()
  const localizedText = ui(text)
  const [visibleText, setVisibleText] = useState('')
  const [cursorVisible, setCursorVisible] = useState(true)

  useEffect(() => {
    const characters = Array.from(localizedText)
    let index = 0
    let completedBlinks = 0
    let showCursor = true
    let timer = 0

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisibleText(localizedText)
      setCursorVisible(false)
      return
    }

    setVisibleText('')
    setCursorVisible(true)
    const typeNext = () => {
      if (index < characters.length) {
        index += 1
        setVisibleText(characters.slice(0, index).join(''))
        timer = window.setTimeout(typeNext, index === characters.length ? 440 : 72)
        return
      }

      if (completedBlinks < 3) {
        showCursor = !showCursor
        setCursorVisible(showCursor)
        if (showCursor) completedBlinks += 1
        timer = window.setTimeout(typeNext, 320)
        return
      }

      index = 0
      completedBlinks = 0
      showCursor = true
      setVisibleText('')
      setCursorVisible(true)
      timer = window.setTimeout(typeNext, 220)
    }

    timer = window.setTimeout(typeNext, 160)
    return () => window.clearTimeout(timer)
  }, [localizedText])

  return (
    <h1 aria-label={localizedText}>
      <span aria-hidden="true">{visibleText}</span>
      <span className="welcome-state__cursor" aria-hidden="true">{cursorVisible ? '_' : '\u00a0'}</span>
    </h1>
  )
}

function workspaceFileReference(cwd: string | undefined, path: string) {
  const isAbsolute = path.startsWith('/') || path.startsWith('\\\\') || /^[a-z]:[\\/]/i.test(path)
  return isAbsolute || !cwd ? path : workspaceAbsolutePath(cwd, path)
}

function workspaceRelativePath(cwd: string | undefined, path: string) {
  if (!cwd) return path
  const normalizedCwd = cwd.replace(/[\\/]+/g, '/').replace(/\/$/, '')
  const normalizedPath = path.replace(/[\\/]+/g, '/')
  const prefix = `${normalizedCwd}/`
  const isWindowsPath = /^[a-z]:\//i.test(prefix)
  if (normalizedPath.toLowerCase() === normalizedCwd.toLowerCase()) return ''
  if (isWindowsPath
    ? normalizedPath.toLowerCase().startsWith(prefix.toLowerCase())
    : normalizedPath.startsWith(prefix)) return normalizedPath.slice(prefix.length)
  return path.replace(/^\.\//, '')
}

const emptyFileChanges: CodexFileChange[] = []

const emptyActivityTimeline: CodexActivityTimelineEntry[] = []

type TranslatedInput = { requestId: string; turnId: string; sentText: string; originalText: string }

export const RemoteChatPane = memo(function RemoteChatPane({
  annotationDraft,
  planDraft,
  paneIndex,
  token,
  translation,
  translationRevision,
  remote,
  registerQuestionHost,
  active,
  showActiveFrame,
  workspacePanelToggle,
  onOpenWorkspace,
  onActivate,
  onCreateThread,
  claudeModelOptions,
  onOpenSidebar,
  onOpenWorkspaceFile,
  onOpenWorkspaceImage,
  directoryRequest,
  onDirectoryRequestHandled,
  composerHandle,
  copyFeedback,
  onCopy,
}: RemoteChatPaneProps) {
  useUiLanguage()
  const activeThreadId = remote.activeThread?.id ?? null
  const [translatedInputs, setTranslatedInputs] = useState<{ threadId: string; messages: TranslatedInput[] } | null>(null)
  const [resendingMessageId, setResendingMessageId] = useState<string | null>(null)
  const resendingMessageIdRef = useRef<string | null>(null)
  const latestUserMarker = useMemo(() => {
    for (let index = remote.messages.length - 1; index >= 0; index -= 1) {
      const message = remote.messages[index]
      if (message.role === 'user') return `${message.id}:${message.turnId ?? ''}`
    }
    return ''
  }, [remote.messages])
  useEffect(() => {
    if (!activeThreadId) return
    let cancelled = false
    const load = () => {
      void devwispClient.translatedInputs(token, activeThreadId).then((response) => {
        if (!cancelled) setTranslatedInputs((current) => {
          if (current?.threadId === activeThreadId && current.messages.length > response.messages.length) return current
          if (current?.threadId === activeThreadId
            && current.messages.length === response.messages.length
            && current.messages.at(-1)?.requestId === response.messages.at(-1)?.requestId) return current
          return { threadId: activeThreadId, messages: response.messages }
        })
      }).catch(() => {
        // History remains readable if the translation metadata is unavailable.
      })
    }
    load()
    const retry = window.setTimeout(load, 900)
    return () => { cancelled = true; window.clearTimeout(retry) }
  }, [activeThreadId, latestUserMarker, remote.queueRevision, token])
  const originalTextByMessageId = useMemo(() => {
    const originalText = new Map<string, string>()
    if (translatedInputs?.threadId !== activeThreadId || !translatedInputs.messages.length) return originalText
    const byRequestId = new Map(translatedInputs.messages.map((entry) => [entry.requestId, entry]))
    const byTurnAndText = new Map<string, TranslatedInput[]>()
    for (const entry of translatedInputs.messages) {
      const key = `${entry.turnId}\u0000${entry.sentText}`
      const matches = byTurnAndText.get(key) ?? []
      matches.push(entry)
      byTurnAndText.set(key, matches)
    }
    const used = new Set<string>()
    const directRequestIds = new Set(remote.messages.filter((message) => message.role === 'user').map((message) => message.id))
    for (const message of remote.messages) {
      if (message.role !== 'user') continue
      let entry = byRequestId.get(message.id)
      if (!entry && message.turnId) {
        const matches = byTurnAndText.get(`${message.turnId}\u0000${message.text}`) ?? []
        entry = matches.find((candidate) => !used.has(candidate.requestId) && !directRequestIds.has(candidate.requestId))
      }
      if (entry) used.add(entry.requestId)
      if (!message.originalText && entry?.originalText) originalText.set(message.id, entry.originalText)
    }
    return originalText
  }, [activeThreadId, latestUserMarker, remote.activeThread?.historyRevision, remote.messages.length, translatedInputs])
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [terminalMounted, setTerminalMounted] = useState(false)
  const [terminalMountedThreadId, setTerminalMountedThreadId] = useState<string | null>(null)
  const terminalVisible = terminalOpen && terminalMountedThreadId === activeThreadId
  const [terminalDirectoryRequest, setTerminalDirectoryRequest] = useState<WorkspaceTerminalRequest | null>(null)
  const [terminalRunRequest, setTerminalRunRequest] = useState<WorkspaceTerminalRequest | null>(null)
  const [terminalSessionCwd, setTerminalSessionCwd] = useState<string | undefined>()
  const [terminalSessionId, setTerminalSessionId] = useState(0)
  const [terminalSessionIsolated, setTerminalSessionIsolated] = useState(false)
  const handledDirectoryRequestId = useRef(0)
  const messageContainer = useRef<HTMLDivElement>(null)
  const messageContent = useRef<HTMLDivElement>(null)
  const scrollAnimationFrame = useRef<number | undefined>(undefined)
  const forceMessageStreamBottomFor = useRef<string | null>(null)
  const forceMessageStreamBottomVersion = useRef(0)
  const forceMessageStreamBottomTimer = useRef<number | undefined>(undefined)
  const olderMessageScrollAnchor = useRef<{ messageId: string; top: number } | null>(null)
  const lastObservedUserMessage = useRef<{ threadId: string | null; messageId: string | null }>({ threadId: null, messageId: null })
  const lastMessageScrollTop = useRef(0)
  const followMessageStream = useRef(true)
  const upwardMessageScrollIntentUntil = useRef(0)
  const messageTouchY = useRef<number | null>(null)
  const messageScrollbarPointer = useRef<{ id: number; y: number } | null>(null)
  const focusComposerAfterPaneClick = useRef(false)
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const choiceReplyTarget = useRef(remote)
  useLayoutEffect(() => {
    choiceReplyTarget.current = remote
  }, [remote])
  const fillChoiceReply = useCallback((reply: string, images: CodexImageAttachment[] = []) => {
    const currentComposer = composerHandle.current
    if (!active || !currentComposer) return false
    return currentComposer.appendReplyDraft(reply, images)
  }, [active, composerHandle])
  const quoteMessage = useCallback((quote: CodexDocumentAttachment, images: CodexImageAttachment[]) => {
    if (!active || !activeThreadId || choiceReplyTarget.current.activeThread?.id !== activeThreadId) return false
    return composerHandle.current?.addDocumentAttachment(quote, true, images) ?? false
  }, [active, activeThreadId, composerHandle])
  const sendChoiceReply = useCallback(async (reply: string, images: CodexImageAttachment[] = []): Promise<ChoiceReplyDelivery | false> => {
    const target = choiceReplyTarget.current
    if (!active || !target.activeThread) return false
    let prompt = reply
    const translationForSend = readTranslationPreferencesIfAvailable() ?? translation
    if (translationForSend.enabled && containsChinese(reply)) {
      try {
        const result = await devwispClient.translateText(token, {
          provider: translationForSend.provider, profileId: selectedTranslationProfileId(translationForSend), source: 'zh', target: 'en', style: translationForSend.style, text: reply,
        })
        prompt = result.text.trim()
        if (!prompt) return false
      } catch (reason) {
        throw new Error(`答案翻译失败，尚未发送：${reason instanceof Error ? reason.message : '请检查翻译配置。'}`)
      }
    }
    let delivery: ChoiceReplyDelivery = 'sent'
    const accepted = await target.sendMessage({
      prompt,
      ...(prompt !== reply ? { originalText: reply } : {}),
      images,
      documents: [],
      sendImmediately: true,
      onDeliveryStatus: (status) => { delivery = status },
    })
    return accepted ? delivery : false
  }, [active, token, translation])

  const resendUserMessage = useCallback(async (message: CodexMessage) => {
    if (!active || !activeThreadId || resendingMessageIdRef.current) return false
    const images = resendImageAttachments(message.images)
    if (!images) return false
    const originalText = message.originalText ?? originalTextByMessageId.get(message.id)
    resendingMessageIdRef.current = message.id
    setResendingMessageId(message.id)
    try {
      return await remote.sendMessage({
        prompt: message.text,
        ...(originalText && originalText !== message.text ? { originalText } : {}),
        images,
        documents: message.documents?.map(({ name, content, sourceFileId }) => ({
          name,
          content,
          ...(sourceFileId ? { sourceFileId } : {}),
        })) ?? [],
      })
    } finally {
      if (resendingMessageIdRef.current === message.id) {
        resendingMessageIdRef.current = null
        setResendingMessageId(null)
      }
    }
  }, [active, activeThreadId, originalTextByMessageId, remote])

  useEffect(() => {
    if (!active || !directoryRequest || directoryRequest.id <= handledDirectoryRequestId.current) return
    handledDirectoryRequestId.current = directoryRequest.id
    onActivate()
    if (directoryRequest.action === 'run') {
      if (activeThreadId) forgetOpenTerminalThread(paneIndex, activeThreadId)
      setTerminalMountedThreadId(activeThreadId)
      setTerminalRunRequest(directoryRequest)
      setTerminalDirectoryRequest(null)
      setTerminalSessionCwd(workspaceParentPath(directoryRequest.path))
      setTerminalSessionIsolated(true)
      setTerminalSessionId((value) => value + 1)
    } else {
      setTerminalDirectoryRequest(directoryRequest)
      if (!terminalVisible) {
        setTerminalMountedThreadId(activeThreadId)
        setTerminalSessionCwd(undefined)
        setTerminalSessionIsolated(false)
      }
      if (activeThreadId) rememberOpenTerminalThread(paneIndex, activeThreadId)
    }
    setTerminalMounted(true)
    setTerminalOpen(true)
    onDirectoryRequestHandled(directoryRequest.id)
  }, [active, activeThreadId, directoryRequest, onActivate, onDirectoryRequestHandled, paneIndex, terminalVisible])

  useLayoutEffect(() => {
    const restore = activeThreadId !== null && isOpenTerminalThread(paneIndex, activeThreadId)
    setTerminalOpen(restore)
    setTerminalMounted(restore)
    setTerminalMountedThreadId(restore ? activeThreadId : null)
    setTerminalSessionIsolated(false)
    setTerminalSessionCwd(undefined)
    setTerminalRunRequest(null)
    setTerminalDirectoryRequest(null)
  }, [activeThreadId, paneIndex])

  const closeTerminal = useCallback(() => {
    if (terminalMountedThreadId) forgetOpenTerminalThread(paneIndex, terminalMountedThreadId)
    setTerminalOpen(false)
  }, [paneIndex, terminalMountedThreadId])
  const handleTerminalDirectoryRequestConsumed = useCallback((id: number) => {
    setTerminalDirectoryRequest((current) => current?.id === id ? null : current)
  }, [])
  const handleTerminalRunRequestConsumed = useCallback((id: number) => {
    setTerminalRunRequest((current) => current?.id === id ? null : current)
  }, [])
  const insertTerminalText = useCallback((value: string) => {
    if (value.length >= longPasteThreshold) {
      composerHandle.current?.addDocumentAttachment({ name: 'terminal-output.md', content: value }, true)
    } else {
      composerHandle.current?.insertDraftAtCursor(value, true)
    }
  }, [composerHandle])
  const [messageWindow, setMessageWindow] = useState(() => recentTurnMessageWindow(activeThreadId ?? null, remote.messages))
  const [searchReveal, setSearchReveal] = useState<{ threadId: string; messageId: string } | null>(null)
  useEffect(() => {
    const reveal = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId: string; messageId: string }>).detail
      if (!detail?.threadId || !detail.messageId) return
      setSearchReveal(detail)
    }
    window.addEventListener('devwisp:reveal-message', reveal)
    return () => window.removeEventListener('devwisp:reveal-message', reveal)
  }, [])
  const visibleStartIndex = visibleTurnMessageStart(messageWindow, activeThreadId ?? null, remote.messages)
  const visibleMessages = useMemo(() => remote.messages.slice(visibleStartIndex), [remote.messages, visibleStartIndex])
  const insertChangedFileIntoConversation = useCallback((path: string) => {
    const fileReference = workspaceFileReference(remote.activeThread?.cwd || remote.runtime.workspace, path)
    onActivate()
    window.requestAnimationFrame(() => composerHandle.current?.appendDraft(fileReference, true))
  }, [composerHandle, onActivate, remote.activeThread?.cwd, remote.runtime.workspace])
  const openChangedFilePreview = useCallback((path: string, diff?: string) => {
    const cwd = remote.activeThread?.cwd || remote.runtime.workspace || undefined
    onActivate()
    onOpenWorkspaceFile(workspaceRelativePath(cwd, path), cwd, diff)
  }, [onActivate, onOpenWorkspaceFile, remote.activeThread?.cwd, remote.runtime.workspace])
  const openViewedImagePreview = useCallback((path: string) => {
    const cwd = remote.activeThread?.cwd || remote.runtime.workspace || undefined
    onActivate()
    onOpenWorkspaceImage(path, cwd, remote.activeEngine === 'codex' ? remote.activeThread?.id : undefined)
  }, [onActivate, onOpenWorkspaceImage, remote.activeEngine, remote.activeThread?.cwd, remote.activeThread?.id, remote.runtime.workspace])

  const positionMessageStreamAtBottom = useCallback(() => {
    const container = messageContainer.current
    if (container) {
      container.scrollTop = container.scrollHeight
      lastMessageScrollTop.current = container.scrollTop
    }
  }, [])

  const markUpwardMessageScrollIntent = useCallback(() => {
    // Layout changes can also move scrollTop; only recent input may pause following.
    upwardMessageScrollIntentUntil.current = window.performance.now() + 750
  }, [])
  const pauseFollowOnDetailsToggle = useCallback(() => {
    // Pause before native details change height, including a pending initial
    // bottom placement, so ResizeObserver cannot move the reader's viewport.
    followMessageStream.current = false
    forceMessageStreamBottomFor.current = null
    forceMessageStreamBottomVersion.current += 1
    if (forceMessageStreamBottomTimer.current !== undefined) window.clearTimeout(forceMessageStreamBottomTimer.current)
    if (scrollAnimationFrame.current !== undefined) window.cancelAnimationFrame(scrollAnimationFrame.current)
    forceMessageStreamBottomTimer.current = undefined
    scrollAnimationFrame.current = undefined
    upwardMessageScrollIntentUntil.current = window.performance.now() + 750
    setShowScrollToBottom(true)
  }, [])

  const handleMessageWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    if (event.deltaY < 0) markUpwardMessageScrollIntent()
    else if (event.deltaY > 0) upwardMessageScrollIntentUntil.current = 0
  }, [markUpwardMessageScrollIntent])

  const handleMessageTouchStart = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    messageTouchY.current = event.touches.length === 1 ? event.touches[0].clientY : null
  }, [])

  const handleMessageTouchMove = useCallback((event: ReactTouchEvent<HTMLElement>) => {
    const y = event.touches.length === 1 ? event.touches[0].clientY : null
    if (y === null) {
      messageTouchY.current = null
      return
    }
    const previousY = messageTouchY.current
    if (previousY !== null && y > previousY + 1) {
      markUpwardMessageScrollIntent()
      messageTouchY.current = y
    } else if (previousY !== null && y < previousY - 1) {
      upwardMessageScrollIntentUntil.current = 0
      messageTouchY.current = y
    } else if (previousY === null) {
      messageTouchY.current = y
    }
  }, [markUpwardMessageScrollIntent])

  const handleMessageKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.altKey
      || ((event.ctrlKey || event.metaKey) && event.key !== 'Home' && event.key !== 'End')
      || event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
    if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home' || (event.key === ' ' && event.shiftKey)) {
      markUpwardMessageScrollIntent()
    } else if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === 'End' || (event.key === ' ' && !event.shiftKey)) {
      upwardMessageScrollIntentUntil.current = 0
    }
  }, [markUpwardMessageScrollIntent])

  const handleMessagePointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch' || event.button !== 0) return
    const container = event.currentTarget
    if (container.scrollHeight <= container.clientHeight) return
    const bounds = container.getBoundingClientRect()
    const scrollbarWidth = Math.max(container.offsetWidth - container.clientWidth, 12)
    if (event.clientX < bounds.right - scrollbarWidth || event.clientX > bounds.right) return
    messageScrollbarPointer.current = { id: event.pointerId, y: event.clientY }
    markUpwardMessageScrollIntent()
  }, [markUpwardMessageScrollIntent])

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const pointer = messageScrollbarPointer.current
      if (!pointer || pointer.id !== event.pointerId) return
      if (event.clientY < pointer.y - 1) markUpwardMessageScrollIntent()
      else if (event.clientY > pointer.y + 1) upwardMessageScrollIntentUntil.current = 0
      pointer.y = event.clientY
    }
    const onPointerEnd = (event: PointerEvent) => {
      if (messageScrollbarPointer.current?.id === event.pointerId) messageScrollbarPointer.current = null
    }
    window.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    return () => {
      window.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      messageScrollbarPointer.current = null
    }
  }, [markUpwardMessageScrollIntent])

  const forceMessageStreamToBottom = useCallback((threadId: string | null | undefined) => {
    forceMessageStreamBottomFor.current = threadId ?? null
    forceMessageStreamBottomVersion.current += 1
    if (forceMessageStreamBottomTimer.current !== undefined) {
      window.clearTimeout(forceMessageStreamBottomTimer.current)
      forceMessageStreamBottomTimer.current = undefined
    }
    if (scrollAnimationFrame.current !== undefined) {
      window.cancelAnimationFrame(scrollAnimationFrame.current)
      scrollAnimationFrame.current = undefined
    }
    followMessageStream.current = true
    upwardMessageScrollIntentUntil.current = 0
    messageTouchY.current = null
    messageScrollbarPointer.current = null
    setShowScrollToBottom(false)
  }, [])

  const settleForcedMessageStreamBottom = useCallback(() => {
    const threadId = activeThreadId
    if (!threadId || remote.loadingHistory || forceMessageStreamBottomFor.current !== threadId) return
    if (forceMessageStreamBottomTimer.current !== undefined) window.clearTimeout(forceMessageStreamBottomTimer.current)
    const version = forceMessageStreamBottomVersion.current
    const timer = window.setTimeout(() => {
      if (forceMessageStreamBottomVersion.current === version && forceMessageStreamBottomFor.current === threadId) {
        forceMessageStreamBottomFor.current = null
      }
      if (forceMessageStreamBottomTimer.current === timer) forceMessageStreamBottomTimer.current = undefined
    }, 360)
    forceMessageStreamBottomTimer.current = timer
  }, [activeThreadId, remote.loadingHistory])

  const handleMessageScroll = useCallback(() => {
    const container = messageContainer.current
    if (!container) return
    const scrollTop = container.scrollTop
    const movedUp = scrollTop < lastMessageScrollTop.current - 1
    lastMessageScrollTop.current = scrollTop
    if (forceMessageStreamBottomFor.current === activeThreadId) return
    const atBottom = container.scrollHeight - scrollTop - container.clientHeight < 72
    if (atBottom) followMessageStream.current = true
    else if (movedUp && window.performance.now() <= upwardMessageScrollIntentUntil.current) followMessageStream.current = false
    const showScrollToBottom = !followMessageStream.current
    setShowScrollToBottom((current) => current === showScrollToBottom ? current : showScrollToBottom)
    if (atBottom && !remote.activeThread?.historyPartial) {
      setMessageWindow((current) => current.threadId === activeThreadId && !current.anchoredToLatest
        ? recentTurnMessageWindow(activeThreadId ?? null, remote.messages)
        : current)
    }
  }, [activeThreadId, remote.messages])

  const scrollToBottom = useCallback(() => {
    followMessageStream.current = true
    upwardMessageScrollIntentUntil.current = 0
    setShowScrollToBottom(false)
    setMessageWindow(recentTurnMessageWindow(activeThreadId ?? null, remote.messages))
    positionMessageStreamAtBottom()
  }, [activeThreadId, positionMessageStreamAtBottom, remote.messages])

  const loadEarlierMessages = useCallback(() => {
    if (visibleStartIndex === 0) return
    const firstMessage = messageContent.current?.querySelector<HTMLElement>('[data-message-id]')
    olderMessageScrollAnchor.current = firstMessage?.dataset.messageId
      ? { messageId: firstMessage.dataset.messageId, top: firstMessage.getBoundingClientRect().top }
      : null
    followMessageStream.current = false
    forceMessageStreamBottomFor.current = null
    forceMessageStreamBottomVersion.current += 1
    if (forceMessageStreamBottomTimer.current !== undefined) window.clearTimeout(forceMessageStreamBottomTimer.current)
    if (scrollAnimationFrame.current !== undefined) window.cancelAnimationFrame(scrollAnimationFrame.current)
    forceMessageStreamBottomTimer.current = undefined
    scrollAnimationFrame.current = undefined
    setShowScrollToBottom(true)
    setMessageWindow((current) => earlierTurnMessageWindow(current, activeThreadId ?? null, remote.messages))
  }, [activeThreadId, remote.messages, visibleStartIndex])

  useLayoutEffect(() => {
    if (!active) return
    forceMessageStreamToBottom(activeThreadId)
    olderMessageScrollAnchor.current = null
    setMessageWindow(recentTurnMessageWindow(activeThreadId ?? null, remote.messages))
  }, [active, activeThreadId, forceMessageStreamToBottom])

  useLayoutEffect(() => {
    let latestUserMessageId: string | null = null
    for (let index = remote.messages.length - 1; index >= 0; index -= 1) {
      const message = remote.messages[index]
      if (message?.role === 'user') {
        latestUserMessageId = message.id
        break
      }
    }
    const previous = lastObservedUserMessage.current
    lastObservedUserMessage.current = { threadId: activeThreadId ?? null, messageId: latestUserMessageId }
    if (!active || !activeThreadId || remote.loadingHistory || previous.threadId !== activeThreadId) return
    if (!latestUserMessageId || latestUserMessageId === previous.messageId) return
    setMessageWindow(recentTurnMessageWindow(activeThreadId, remote.messages))
    forceMessageStreamToBottom(activeThreadId)
  }, [active, activeThreadId, forceMessageStreamToBottom, remote.loadingHistory, remote.messages])

  const flushMessageStreamScroll = useCallback(() => {
    if (scrollAnimationFrame.current !== undefined) window.cancelAnimationFrame(scrollAnimationFrame.current)
    scrollAnimationFrame.current = undefined
    const forced = forceMessageStreamBottomFor.current === activeThreadId
    if (!forced && !followMessageStream.current) return
    positionMessageStreamAtBottom()
    followMessageStream.current = true
    setShowScrollToBottom(false)
    if (forced) settleForcedMessageStreamBottom()
  }, [activeThreadId, positionMessageStreamAtBottom, settleForcedMessageStreamBottom])

  const scheduleMessageStreamScroll = useCallback(() => {
    if (scrollAnimationFrame.current !== undefined) return
    scrollAnimationFrame.current = window.requestAnimationFrame(flushMessageStreamScroll)
  }, [flushMessageStreamScroll])

  useLayoutEffect(() => {
    scheduleMessageStreamScroll()
  }, [active, remote.activity, remote.isRunning, remote.loadingHistory, remote.messages, scheduleMessageStreamScroll, visibleStartIndex])

  useLayoutEffect(() => {
    if (!remote.activeThread?.historyPartial || !searchReveal || searchReveal.threadId !== activeThreadId || !remote.messages.some(message => message.id === searchReveal.messageId)) return
    followMessageStream.current = false
    forceMessageStreamBottomFor.current = null
    forceMessageStreamBottomVersion.current += 1
    if (forceMessageStreamBottomTimer.current !== undefined) clearTimeout(forceMessageStreamBottomTimer.current)
    if (scrollAnimationFrame.current !== undefined) cancelAnimationFrame(scrollAnimationFrame.current)
    setMessageWindow({ threadId: activeThreadId, start: 0, anchoredToLatest: false })
    const frame = requestAnimationFrame(() => {
      const hit = [...(messageContent.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [])].find(node => node.dataset.messageId === searchReveal.messageId)
      if (hit) { hit.scrollIntoView({ block: 'center' }); hit.tabIndex = -1; hit.focus({ preventScroll: true }); hit.classList.add('workbench-message-hit'); window.dispatchEvent(new CustomEvent('devwisp:message-revealed', { detail: searchReveal })) }
    })
    return () => cancelAnimationFrame(frame)
  }, [searchReveal, activeThreadId, remote.messages, remote.loadingHistory, remote.activeThread?.historyPartial])
  useLayoutEffect(() => {
    const anchor = olderMessageScrollAnchor.current
    if (!anchor) return
    olderMessageScrollAnchor.current = null
    const container = messageContainer.current
    const message = [...(messageContent.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [])]
      .find((element) => element.dataset.messageId === anchor.messageId)
    if (container && message) container.scrollTop += message.getBoundingClientRect().top - anchor.top
  }, [visibleStartIndex])

  useLayoutEffect(() => {
    const content = messageContent.current
    if (!content || typeof ResizeObserver === 'undefined') return
    // Child text reveal, images and fonts can resize between parent commits.
    // ResizeObserver runs before paint: follow now so the enlarged content is
    // never painted at yesterday's scroll offset for one frame.
    const observer = new ResizeObserver(flushMessageStreamScroll)
    observer.observe(content)
    if (messageContainer.current) observer.observe(messageContainer.current)
    return () => observer.disconnect()
  }, [flushMessageStreamScroll])

  useEffect(() => () => {
    if (scrollAnimationFrame.current !== undefined) window.cancelAnimationFrame(scrollAnimationFrame.current)
    if (forceMessageStreamBottomTimer.current !== undefined) window.clearTimeout(forceMessageStreamBottomTimer.current)
  }, [])

  const activeTitle = remote.activeThread ? titleOf(remote.activeThread) : ui('新对话')
  const currentConnectionLabel = remote.handedOff
    ? ui('已交还给本机')
    : connectionLabel[remote.connection]
  const activeEngineLabel = engineLabel(remote.activeEngine)
  const assistantModelOptions = useMemo<ComposerMenuOption[]>(() => remote.activeEngine === 'claude-code'
    ? claudeModelOptions
    : remote.models.flatMap((model) => {
      const id = modelIdOf(model)
      return id ? [{ value: id, label: modelLabelOf(model) }] : []
    }), [remote.activeEngine, remote.models, claudeModelOptions])
  let streamingAssistant: CodexMessage | undefined
  for (let index = remote.messages.length - 1; index >= 0; index -= 1) {
    const message = remote.messages[index]
    if (message.role === 'assistant' && message.streaming) {
      streamingAssistant = message
      break
    }
  }
  const hasStreamingAssistant = Boolean(streamingAssistant)
  const streamingStartedAt = streamingAssistant?.replyStartedAt ? Date.parse(streamingAssistant.replyStartedAt) : Number.NaN
  const activeTurnStartedAt = remote.turnStartedAt ?? (Number.isFinite(streamingStartedAt) ? streamingStartedAt : null)
  const runningOperations = remote.runningTurnId ? remote.operationsByTurn[remote.runningTurnId] ?? emptyOperations : emptyOperations
  const runningTimeline = remote.runningTurnId ? remote.activityTimelineByTurn[remote.runningTurnId] ?? emptyActivityTimeline : emptyActivityTimeline
  const runningOperationTimeline = runningTimeline.filter((entry) => entry.type === 'operation')
  const currentRunningOperation = [...runningOperations].reverse().find((operation) => operation.status === 'running') ?? null
  const lastMessageIndexByTurn = useMemo(() => {
    const indexes = new Map<string, number>()
    visibleMessages.forEach((message, index) => {
      if (message.turnId) indexes.set(message.turnId, visibleStartIndex + index)
    })
    return indexes
  }, [visibleMessages, visibleStartIndex])
  const lastAssistantMessageIndexByTurn = useMemo(() => {
    const indexes = new Map<string, number>()
    visibleMessages.forEach((message, index) => {
      if (message.role === 'assistant' && message.turnId) indexes.set(message.turnId, visibleStartIndex + index)
    })
    return indexes
  }, [visibleMessages, visibleStartIndex])
  const choiceStartIndex = useMemo(() => assistantChoiceStartIndex(remote.messages), [remote.messages])
  const isPaneReplying = remote.isRunning || remote.runningTurnId !== null || remote.messages[remote.messages.length - 1]?.streaming === true
  const handlePanePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target
    focusComposerAfterPaneClick.current = !active && event.pointerType === 'mouse' && event.button === 0
      && target instanceof Element
      && !target.closest('a, button, input, textarea, select, label, [contenteditable="true"], [role="button"], [role="radio"], [role="checkbox"], [role="option"], .terminal-dialog, .chat-overlay-panel')
    onActivate()
  }
  const handlePaneClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (!focusComposerAfterPaneClick.current) return
    focusComposerAfterPaneClick.current = false
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && selection.anchorNode && event.currentTarget.contains(selection.anchorNode)) return
    window.requestAnimationFrame(() => composerHandle.current?.focusInput())
  }
  return (
    <main className={`remote-chat conversation-pane${remote.activeEngine === 'claude-code' ? ' remote-chat--claude' : remote.activeEngine === 'deepseek-harness' ? ' remote-chat--deepseek' : remote.activeEngine === 'antigravity' ? ' remote-chat--antigravity' : ''}${active ? ' conversation-pane--selected' : ''}${active && showActiveFrame ? ' conversation-pane--active' : ''}${isPaneReplying ? ' conversation-pane--replying' : ''}`} onPointerDown={handlePanePointerDown} onFocusCapture={() => { if (!active) onActivate() }} onClick={handlePaneClick}>
      {showActiveFrame ? <span className="conversation-pane__breath" data-pane-border-breath-layer aria-hidden="true" ref={active && isPaneReplying ? syncReplyBreatheOnMount : undefined} onAnimationStart={(event) => { if (event.animationName === 'pane-border-breathe') scheduleReplyBreatheSync() }} /> : null}
      <header className="remote-chat__header">
        <div className="remote-chat__title-wrap">
          <button className="icon-button menu-button" type="button" aria-label={ui("打开对话列表")} onClick={(event) => { event.stopPropagation(); onOpenSidebar() }}><Menu size={20} /></button>
          <div className="remote-chat__title"><div className="remote-chat__title-line"><strong data-tooltip={activeTitle}>{activeTitle}</strong></div><span data-tooltip={remote.activeThread?.cwd || remote.runtime.workspace}>{remote.activeThread?.cwd || remote.runtime.workspace || ui('本机项目')}</span></div>
        </div>
        <div className="remote-chat__controls">
          {workspacePanelToggle}
          {!showActiveFrame && onOpenWorkspace ? <button className="icon-button mobile-workspace-button" type="button" aria-label={ui("打开文件树")} onClick={(event) => { event.stopPropagation(); onOpenWorkspace() }}><FolderOpen size={20} /></button> : null}
          <button
            className="icon-button terminal-open-button"
            type="button"
            aria-label={terminalVisible ? ui('关闭本机终端') : ui('打开本机终端')}
            aria-expanded={terminalVisible}
            aria-haspopup="dialog"
            data-tooltip={terminalVisible ? ui('关闭本机终端') : ui('本机终端')}
            onClick={(event) => {
              event.stopPropagation()
              if (terminalVisible) {
                closeTerminal()
              } else {
                onActivate()
                if (!terminalMounted || !terminalSessionIsolated && terminalMountedThreadId !== activeThreadId) {
                  setTerminalMountedThreadId(activeThreadId)
                  setTerminalSessionCwd(undefined)
                  setTerminalSessionIsolated(false)
                  setTerminalRunRequest(null)
                }
                if (activeThreadId) rememberOpenTerminalThread(paneIndex, activeThreadId)
                setTerminalMounted(true)
                setTerminalOpen(true)
              }
            }}
          >{terminalVisible ? <X size={16} /> : <TerminalIcon size={16} />}</button>
        </div>
      </header>

      <section
        className={`message-stream${showScrollToBottom ? '' : ' message-stream--following'}${remote.loadingHistory && remote.messages.length === 0 ? ' message-stream--loading' : ''}`}
        ref={messageContainer}
        tabIndex={0}
        onScroll={handleMessageScroll}
        onWheelCapture={handleMessageWheel}
        onTouchStartCapture={handleMessageTouchStart}
        onTouchMoveCapture={handleMessageTouchMove}
        onTouchEndCapture={() => { messageTouchY.current = null }}
        onTouchCancelCapture={() => { messageTouchY.current = null }}
        onKeyDownCapture={handleMessageKeyDown}
        onPointerDownCapture={handleMessagePointerDown}
        aria-live="polite"
        aria-label={uiFormat("{0} {1} 对话", activeTitle, activeEngineLabel)}
      >
        <div className={`message-stream__content${remote.messages.length === 0 && !remote.loadingHistory ? ' message-stream__content--welcome' : ''}${remote.loadingHistory && remote.messages.length === 0 ? ' message-stream__content--loading' : ''}`} ref={messageContent}>
          {remote.handedOff ? <div className="handoff-notice" role="status"><strong>{ui("已交还给本机 Codex")}</strong><span>{ui("网页端已停止持有会话，也不会自动重新连接。请在本机 Codex 中继续；需要回到网页时再点“重新接管”。")}</span></div> : null}
          {remote.activeEngine === 'deepseek-harness' && activeThreadId && !(remote.loadingHistory && remote.messages.length === 0) ? <HarnessBridge key={activeThreadId} token={token} threadId={activeThreadId} running={remote.isRunning} onRefresh={remote.refreshActiveThread} /> : null}
          {remote.messages.length === 0 && !remote.loadingHistory ? (
            <div className="welcome-state">
              <WelcomeTypingTitle text={uiFormat('与 {0} 完成一个伟大项目', activeEngineLabel)} />
            </div>
          ) : null}
          {remote.loadingHistory && remote.messages.length === 0 ? <div className="loading-state conversation-loading" role="status"><LoaderCircle size={48} aria-hidden="true" /><span>{ui("正在加载对话…")}</span></div> : null}
          {remote.activeThread?.historyPartial ? <p className="workbench-history-context" role="status">{ui('正在查看搜索附近的部分消息，附件和其他历史未加载。')} <button type="button" onClick={() => void remote.refreshActiveThread()}>{ui('加载完整对话')}</button></p> : null}
          {visibleStartIndex > 0 ? <button className="message-stream__older" type="button" onClick={loadEarlierMessages}>{ui("查看更早对话（还有")} {visibleStartIndex} {ui("条消息）")}</button> : null}
          {visibleMessages.map((message, visibleIndex) => {
            const index = visibleStartIndex + visibleIndex
            const turnComplete = !message.streaming && message.turnId !== remote.runningTurnId
            const changes = turnComplete && message.turnId && lastMessageIndexByTurn.get(message.turnId) === index
              ? remote.fileChangesByTurn[message.turnId]
              : undefined
            const operations = message.role === 'assistant' && message.turnId
              ? remote.operationsByTurn[message.turnId] ?? emptyOperations
              : emptyOperations
            const operationFileChanges = message.turnId
              ? remote.fileChangesByTurn[message.turnId] ?? emptyFileChanges
              : emptyFileChanges
            const showOperations = message.role === 'assistant'
              && (!message.turnId || lastAssistantMessageIndexByTurn.get(message.turnId) === index)
            const activityTimeline = showOperations && message.turnId
              ? remote.activityTimelineByTurn[message.turnId] ?? emptyActivityTimeline
              : emptyActivityTimeline
            return (
              <Fragment key={`${activeThreadId}:${message.id}`}>
                <MessageBubble
                  token={token}
                  cwd={remote.activeThread?.cwd ?? remote.runtime.workspace ?? undefined}
                  translation={translation}
                  translationRevision={translationRevision}
                  message={message}
                  annotationDraft={annotationDraft}
                  planDraft={planDraft}
                  originalTextOverride={originalTextByMessageId.get(message.id)}
                  assistantName={activeEngineLabel}
                  operations={operations}
                  fileChanges={operationFileChanges}
                  activityTimeline={activityTimeline}
                  showOperations={showOperations}
                  showSources={showOperations}
                  choiceVisible={message.role === 'assistant'}
                  choiceEnabled={message.role === 'assistant' && index >= choiceStartIndex}
                  onUseChoices={fillChoiceReply}
                  onSendChoices={sendChoiceReply}
                  assistantModelOptions={assistantModelOptions}
                  copyFeedback={copyFeedback?.id === message.id ? copyFeedback.label : null}
                  onCopy={onCopy}
                  onQuote={quoteMessage}
                  onResend={resendUserMessage}
                  resendingMessageId={resendingMessageId}
                  canResend={active && Boolean(activeThreadId)}
                  onToggleDetails={pauseFollowOnDetailsToggle}
                  onOpenFile={openChangedFilePreview}
                  onOpenImage={openViewedImagePreview}
                />
                {changes?.length ? <ChatFileChangeCard changes={changes} onInsertPath={insertChangedFileIntoConversation} onOpenFile={openChangedFilePreview} /> : null}
              </Fragment>
            )
          })}
          {activeThreadId && <InlineQuestionHost source={`thread:${activeThreadId}`} register={registerQuestionHost} />}
          {!remote.loadingHistory && !remote.deepseekQuestion && (remote.isRunning || remote.runningTurnId !== null || hasStreamingAssistant) ? (
            <div className="running-indicator" role="status" aria-live="polite">
              {!hasStreamingAssistant && runningOperations.length > 0 ? (
                runningOperationTimeline.length > 0
                  ? <ActivityTimelineContent text="" timeline={runningOperationTimeline} operations={runningOperations} fileChanges={remote.runningTurnId ? remote.fileChangesByTurn[remote.runningTurnId] ?? emptyFileChanges : emptyFileChanges} onToggleDetails={pauseFollowOnDetailsToggle} onOpenFile={openChangedFilePreview} onOpenImage={openViewedImagePreview} />
                  : <ChatOperationLog operations={runningOperations} fileChanges={remote.runningTurnId ? remote.fileChangesByTurn[remote.runningTurnId] ?? emptyFileChanges : emptyFileChanges} onToggleDetails={pauseFollowOnDetailsToggle} onOpenFile={openChangedFilePreview} onOpenImage={openViewedImagePreview} />
              ) : null}
              <div className="running-indicator__row">
                <ChatActivityLine className={`running-indicator__activity${remote.activeEngine === 'claude-code' && !currentRunningOperation && (!remote.activity || remote.activity.label === '正在思考') ? ' running-indicator__activity--claude-thinking' : ''}`} operation={currentRunningOperation} activity={remote.activity} iconSize={15} />
                {activeTurnStartedAt !== null ? <ChatTurnElapsed startedAt={activeTurnStartedAt} /> : null}
              </div>
            </div>
          ) : null}
        </div>
      </section>
      {showScrollToBottom ? <button className="scroll-to-bottom" type="button" onClick={scrollToBottom} aria-label={ui("回到底部")} data-tooltip={ui("回到底部")}><ChevronDown size={16} /><span>{ui("回到底部")}</span></button> : null}
      {remote.error ? (
        <div className="remote-error" role="alert">
          <AlertTriangle size={15} /><span>{uiMessage(remote.error)}</span>
          {remote.writerConflict ? <button type="button" onClick={onCreateThread} disabled={remote.connection !== 'connected' || remote.loadingHistory}><Plus size={13} />{ui("新建远程对话")}</button> : null}
        </div>
      ) : null}
      {terminalMounted && terminalMountedThreadId === activeThreadId ? (
        <TerminalRecoveryBoundary key={terminalSessionIsolated ? `run-${terminalSessionId}` : activeThreadId ?? 'no-thread'} onClose={closeTerminal} hidden={!terminalVisible}>
          <Suspense fallback={(
            <ChatOverlayPanel
              layoutKey="terminal"
              ariaLabel={ui("本机终端")}
              backdropLabel={ui("关闭本机终端")}
              className="terminal-dialog"
              onClose={closeTerminal}
              hidden={!terminalVisible}
              showCloseButton={false}
              header={<div className="terminal-dialog__title"><TerminalIcon size={16} aria-hidden="true" /><strong>{ui("本机终端")}</strong></div>}
            >
              <div className="chat-overlay-panel__loading"><LoaderCircle className="spin" size={18} />{ui("正在加载终端…")}</div>
            </ChatOverlayPanel>
          )}>
            <TerminalDialog
              key={terminalSessionId}
              token={token}
              engine={remote.activeEngine}
              visible={terminalVisible}
              threadId={terminalSessionIsolated ? undefined : remote.activeThread?.id}
              cwd={terminalSessionCwd ?? remote.activeThread?.cwd ?? remote.runtime.workspace ?? undefined}
              directoryRequest={terminalDirectoryRequest}
              onDirectoryRequestConsumed={handleTerminalDirectoryRequestConsumed}
              runRequest={terminalRunRequest}
              onRunRequestConsumed={handleTerminalRunRequestConsumed}
              onClose={closeTerminal}
              onInsertText={insertTerminalText}
            />
          </Suspense>
        </TerminalRecoveryBoundary>
      ) : null}
    </main>
  )
})
