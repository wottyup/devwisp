import { AlertTriangle, ArrowUp, Check, ChevronDown, ChevronRight, ClipboardPaste, Copy, Download, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, LayoutGrid, List, LoaderCircle, PanelsTopLeft, Pencil, Play, Plus, RefreshCw, ReplaceAll, RotateCcw, Scissors, Search, Terminal as TerminalIcon, Trash2, Upload, X } from './common/Icons'
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { copyTextToClipboard } from '../lib/clipboard'
import type { WorkspaceSearchMatch } from '../lib/devwispClient'
import { devwispClient, RemoteApiError, type CodexWorkspaceEntry, type CodexWorkspaceFile, type CodexWorkspaceImage, type CodexWorkspaceTree } from '../lib/devwispClient'
import { isMobileLayout, mobileLayoutChangedEvent } from '../lib/mobileLayout'
import { beginOverlayInteraction } from '../lib/overlayInteraction'
import { isRunnableScriptPath } from '../lib/terminalPathCommand'
import { letterSpacingStyle, themeRootStyle } from '../lib/themePreferences'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { workspaceFileType } from '../lib/workspaceFileTypes'
import { createWorkspaceSelectionDocument, workspaceSelectionMenuPosition, workspaceTextSelectionLineRange, type WorkspaceSelectionBounds } from '../lib/workspaceSelection'
import { ChatOverlayPanel } from './ChatOverlayPanel'
import { numberDiffLines } from './ChatStatusBar'
import { WorkspaceFileEditor, type WorkspaceFileEditorSearchHandle } from './WorkspaceFileEditor'
import { WorkspaceFileTypeIcon } from './WorkspaceFileTypeIcon'
import { WorkspaceBrowserPanel } from './WorkspaceBrowserPanel'
import { WorkspaceSearch, type WorkspaceSearchMode } from './WorkspaceSearch'
import { WorkspaceFolderUpload, type WorkspaceFolderUploadHandle } from './WorkspaceFolderUpload'
import { WorkspaceUploadResult, type WorkspaceUploadFailure } from './WorkspaceUploadResult'
import './WorkspaceExplorer.css'
import { desktopWorkspacePreviewAvailable, draftContainsWorkspacePath, EngineBrandIcon, readWorkspacePreference, saveWorkspacePreference, ShortcutContextMenuButton, useContextMenuShortcuts, workspaceAbsolutePath, workspaceParentPath, workspacePathsMissingFromDraft } from './chatShared'
import { type WorkspaceExplorerProps } from './chatTypes'

const workspaceExplorerRootStorageKey = 'devwisp.workspace-explorer-root'

function readWorkspaceExplorerRoot() {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(workspaceExplorerRootStorageKey)?.trim() || null
  } catch {
    return null
  }
}

function workspaceRelativeParentPath(path: string) {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const separator = normalized.lastIndexOf('/')
  return separator < 0 ? '' : normalized.slice(0, separator)
}

function workspaceRelativeChildPath(parent: string, name: string) {
  return parent ? `${parent.replace(/\/+$/, '')}/${name}` : name
}

function workspacePathIsWithin(path: string, parent: string) {
  const normalizedPath = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const normalizedParent = parent.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalizedPath === normalizedParent || normalizedPath.startsWith(`${normalizedParent}/`)
}

interface WorkspaceExplorerViewState {
  directories: Record<string, CodexWorkspaceTree>
  expanded: Record<string, boolean>
  selectedPaths: string[]
  scrollTop: number
}

interface WorkspaceSelectionContextMenu {
  path: string
  startLine: number
  endLine: number
  content: string
  note: string
  anchorX: number
  anchorY: number
  mobile: boolean
  selectionBounds: WorkspaceSelectionBounds | null
  maxHeight: number
  x: number
  y: number
}

interface WorkspaceEntryContextMenu {
  entry: CodexWorkspaceEntry
  paths: string[]
  x: number
  y: number
  root?: boolean
  uploadOnly?: boolean
}

interface WorkspaceClipboard {
  mode: 'copy' | 'move'
  paths: string[]
}

type WorkspaceMutationDialog =
  | { action: 'create'; kind: CodexWorkspaceEntry['kind']; parentPath: string; value: string }
  | { action: 'rename'; entry: CodexWorkspaceEntry; value: string }
  | { action: 'delete'; paths: string[] }

function selectedCodeFromPreview(root: HTMLElement) {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null

  const selectedText: string[] = []
  const selectedLineNumbers: number[] = []
  for (const line of root.querySelectorAll<HTMLElement>('.workspace-file-preview__line')) {
    const lineContent = line.querySelector<HTMLElement>('.workspace-file-preview__line-content')
    if (!lineContent || !range.intersectsNode(lineContent)) continue

    const lineRange = document.createRange()
    lineRange.selectNodeContents(lineContent)
    if (range.compareBoundaryPoints(Range.START_TO_START, lineRange) > 0) {
      lineRange.setStart(range.startContainer, range.startOffset)
    }
    if (range.compareBoundaryPoints(Range.END_TO_END, lineRange) < 0) {
      lineRange.setEnd(range.endContainer, range.endOffset)
    }

    const kind = line.dataset.diffKind
    const prefix = kind === 'added' ? '+' : kind === 'deleted' ? '-' : root.dataset.diffPreview === 'true' ? ' ' : ''
    selectedText.push(`${prefix}${lineRange.toString()}`)
    const lineNumber = Number(line.dataset.fileLine)
    if (Number.isInteger(lineNumber) && lineNumber > 0) selectedLineNumbers.push(lineNumber)
  }

  const content = selectedText.join('\n')
  if (!content.trim() || selectedLineNumbers.length === 0) return null
  return {
    content,
    startLine: Math.min(...selectedLineNumbers),
    endLine: Math.max(...selectedLineNumbers),
  }
}

function selectedCodeBoundsFromPreview(root: HTMLElement): WorkspaceSelectionBounds | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  const rectangles = Array.from(range.getClientRects()).filter((rect) => rect.height > 0)
  if (rectangles.length === 0) return null
  return {
    top: Math.min(...rectangles.map((rect) => rect.top)),
    bottom: Math.max(...rectangles.map((rect) => rect.bottom)),
  }
}

function selectedCodeBoundsFromEditor(editor: HTMLTextAreaElement, startLine: number, endLine: number): WorkspaceSelectionBounds {
  const editorRect = editor.getBoundingClientRect()
  const editorStyle = window.getComputedStyle(editor)
  const lineHeight = Number.parseFloat(editorStyle.lineHeight) || 18
  const paddingTop = Number.parseFloat(editorStyle.paddingTop) || 0
  const firstLineTop = editorRect.top + paddingTop - editor.scrollTop
  return {
    top: firstLineTop + (startLine - 1) * lineHeight,
    bottom: firstLineTop + endLine * lineHeight,
  }
}

function selectedCodeFromEditor(editor: HTMLTextAreaElement) {
  const start = editor.selectionStart
  const end = editor.selectionEnd
  if (start === end) return null
  const lineRange = workspaceTextSelectionLineRange(editor.value, start, end)
  const content = editor.value.slice(start, end)
  if (!lineRange || !content.trim()) return null
  return { ...lineRange, content }
}

function useDesktopWorkspaceWindow() {
  const available = () => desktopWorkspacePreviewAvailable() && window.matchMedia('(pointer: fine)').matches
  const [desktop, setDesktop] = useState(available)
  useEffect(() => {
    const update = () => setDesktop(available())
    const query = window.matchMedia('(pointer: fine)')
    window.addEventListener('resize', update)
    window.addEventListener(mobileLayoutChangedEvent, update)
    query.addEventListener('change', update)
    return () => { window.removeEventListener('resize', update); window.removeEventListener(mobileLayoutChangedEvent, update); query.removeEventListener('change', update) }
  }, [])
  return desktop
}

export const WorkspaceExplorer = memo(function WorkspaceExplorer({ token, eyebrow = '当前窗口', theme, themePreferences, engine, cwd, threadId, conversationKey = threadId ?? 'new', canBindThreadWorkspace, bindDirectoryDisabledReason, onBindDirectory, previewRequest, previewContainerRef, triggerRef, onPreviewStateChange, draft, onInsertPath, onAddToTerminal, onRunInTerminal, onAddDocument, mobileOpen, mobileDragging, onOpenMobile, onCloseMobile, panelRef, presentation, onPresentationChange, collapsed, onCloseDesktop }: WorkspaceExplorerProps) {
  useUiLanguage()
  const desktop = useDesktopWorkspaceWindow()
  const floating = desktop && presentation === 'floating'
  const [view, setView] = useState<'list' | 'grid'>(() => readWorkspacePreference('view', 'list') === 'grid' ? 'grid' : 'list')
  const [gridColumns, setGridColumns] = useState(1)
  const [gridDirectory, setGridDirectory] = useState('')
  useEffect(() => saveWorkspacePreference('view', view), [view])
  const [manualRoot, setManualRoot] = useState<string | null>(readWorkspaceExplorerRoot)
  const [rootInput, setRootInput] = useState(() => readWorkspaceExplorerRoot() ?? cwd ?? '')
  const [directories, setDirectories] = useState<Record<string, CodexWorkspaceTree>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({})
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [contextMenu, setContextMenu] = useState<WorkspaceEntryContextMenu | null>(null)
  const downloadInProgress = useRef(false)
  const [selectionContextMenu, setSelectionContextMenu] = useState<WorkspaceSelectionContextMenu | null>(null)
  const selectionContextMenuElement = useRef<HTMLDivElement>(null)
  const contextMenuElement = useRef<HTMLDivElement>(null)
  useContextMenuShortcuts(contextMenuElement, contextMenu)
  const [workspaceClipboard, setWorkspaceClipboard] = useState<WorkspaceClipboard | null>(null)
  const [mutationDialog, setMutationDialog] = useState<WorkspaceMutationDialog | null>(null)
  const [mutationSaving, setMutationSaving] = useState(false)
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploadProgress, setUploadProgress] = useState<{ completed: number; total: number; name: string; loaded: number; size: number; confirming: boolean } | null>(null)
  const [uploadNotice, setUploadNotice] = useState<string | null>(null)
  const [uploadFailures, setUploadFailures] = useState<WorkspaceUploadFailure[]>([])
  const [uploadFailuresOpen, setUploadFailuresOpen] = useState(false)
  const uploadInput = useRef<HTMLInputElement>(null)
  const folderUpload = useRef<WorkspaceFolderUploadHandle>(null)
  const uploadTarget = useRef<{ root: string; path: string; scopeKey: string } | null>(null)
  const uploadInProgress = useRef(false)
  const [previewPath, setPreviewPath] = useState<string | null>(null)
  const [previewCwd, setPreviewCwd] = useState<string | undefined>(undefined)
  const [previewViewedByCodexThreadId, setPreviewViewedByCodexThreadId] = useState<string | null>(null)
  const [previewDiff, setPreviewDiff] = useState<string | null>(null)
  const [previewKind, setPreviewKind] = useState<'text' | 'image'>('text')
  const [mobilePreviewDialog, setMobilePreviewDialog] = useState(false)
  const [previewFile, setPreviewFile] = useState<CodexWorkspaceFile | null>(null)
  const [previewImage, setPreviewImage] = useState<CodexWorkspaceImage | null>(null)
  const [previewEditContent, setPreviewEditContent] = useState<string | null>(null)
  const [previewSaving, setPreviewSaving] = useState(false)
  const [workspaceSearchMode, setWorkspaceSearchMode] = useState<WorkspaceSearchMode>(null)
  const [workspaceReplacing, setWorkspaceReplacing] = useState(false)
  const [previewSearchTarget, setPreviewSearchTarget] = useState<WorkspaceSearchMatch | null>(null)
  const [highlightedPreview, setHighlightedPreview] = useState<{ file: CodexWorkspaceFile; lines: Array<Array<{ text: string; className: string }>> } | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewCopied, setPreviewCopied] = useState(false)
  const previewCloseButton = useRef<HTMLButtonElement>(null)
  const previewEditor = useRef<HTMLTextAreaElement>(null)
  const previewEditorSearch = useRef<WorkspaceFileEditorSearchHandle | null>(null)
  const previewOpenedFromSearch = useRef(false)
  const previewReturnFocus = useRef<HTMLElement | null>(null)
  const requestGeneration = useRef(0)
  const previewRequestGeneration = useRef(0)
  const handledPreviewRequest = useRef(0)
  const previousScopeKey = useRef<string | null>(null)
  const pendingPreviewScopeReset = useRef(false)
  const restoreMobilePanelAfterPreview = useRef(false)
  const treeElement = useRef<HTMLDivElement>(null)
  const treeScrollIdleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const treeScrollRelease = useRef<(() => void) | null>(null)
  const viewStateCache = useRef(new Map<string, WorkspaceExplorerViewState>())
  const pendingScrollRestore = useRef<number | null>(null)
  const browsingRoot = manualRoot || cwd
  const currentDirectory = view === 'grid' ? gridDirectory : ''
  const portalThemeStyle = theme === 'custom'
    ? themeRootStyle(themePreferences)
    : letterSpacingStyle(themePreferences)
  const activeConversationKey = useRef(conversationKey)
  activeConversationKey.current = conversationKey
  const scopeKey = `${conversationKey}:${cwd ?? ''}:${browsingRoot ?? ''}`
  const activeScopeKey = useRef(scopeKey)
  activeScopeKey.current = scopeKey
  const previewDirty = previewEditContent !== null && previewFile !== null && previewEditContent !== previewFile.content
  const currentViewState = useRef({ directories, expanded, selectedPaths })
  currentViewState.current = { directories, expanded, selectedPaths }

  useEffect(() => {
    if (!manualRoot) setRootInput(cwd ?? '')
  }, [cwd, manualRoot])

  const finishTreeScroll = useCallback(() => {
    if (treeScrollIdleTimer.current !== null) clearTimeout(treeScrollIdleTimer.current)
    treeScrollIdleTimer.current = null
    treeElement.current?.removeAttribute('data-scrolling')
    const release = treeScrollRelease.current
    treeScrollRelease.current = null
    release?.()
  }, [])
  // A hidden, replaced or unmounted tree must not leave reply presentation held.
  useEffect(() => finishTreeScroll, [scopeKey, view, floating, collapsed, mobileOpen, workspaceSearchMode, finishTreeScroll])

  const measureTreeGroups = useCallback(() => {
    const tree = treeElement.current
    if (!tree || !tree.getClientRects().length) return
    const grid = tree.querySelector<HTMLElement>('.workspace-explorer__grid')
    if (grid) {
      const columns = getComputedStyle(grid).gridTemplateColumns.split(/\s+/).length
      if (columns !== gridColumns) { setGridColumns(columns); return }
    }
    if (!CSS.supports('content-visibility', 'auto')) return
    const groups = Array.from(tree.querySelectorAll<HTMLElement>('.workspace-explorer__row-group'))
    // Measure natural heights in one batch. Guessed heights shift scroll positions in
    // themes with different fonts, and one auto-visibility boundary per file is costly.
    for (const group of groups) group.removeAttribute('data-measured')
    const heights = groups.map((group) => group.getBoundingClientRect().height)
    groups.forEach((group, index) => {
      group.style.setProperty('--workspace-tree-group-height', `${heights[index]}px`)
      group.setAttribute('data-measured', '')
    })
  }, [gridColumns])

  const treeDraftLayout = theme === 'retro' && isMobileLayout() ? draft : ''
  useLayoutEffect(() => {
    measureTreeGroups()
  }, [directories, expanded, loadingPaths, themePreferences, mobileOpen, workspaceSearchMode, treeDraftLayout, view, floating, measureTreeGroups])

  useEffect(() => {
    const tree = treeElement.current
    if (!tree) return
    let frame = 0
    let previousWidth = tree.clientWidth
    const scheduleMeasurement = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measureTreeGroups()
      })
    }
    const observer = new ResizeObserver(() => {
      const width = tree.clientWidth
      if (width === previousWidth) return
      previousWidth = width
      scheduleMeasurement()
    })
    observer.observe(tree)
    window.addEventListener('resize', scheduleMeasurement)
    document.fonts.addEventListener('loadingdone', scheduleMeasurement)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', scheduleMeasurement)
      document.fonts.removeEventListener('loadingdone', scheduleMeasurement)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [measureTreeGroups])

  const directoryKey = (path: string) => path || '.'
  const rememberViewState = useCallback((key: string, state: WorkspaceExplorerViewState) => {
    viewStateCache.current.delete(key)
    viewStateCache.current.set(key, state)
    while (viewStateCache.current.size > 16) {
      const oldestKey = viewStateCache.current.keys().next().value
      if (oldestKey === undefined) break
      viewStateCache.current.delete(oldestKey)
    }
  }, [])
  const clearPreview = useCallback(() => {
    const shouldRestoreMobilePanel = restoreMobilePanelAfterPreview.current
    restoreMobilePanelAfterPreview.current = false
    previewRequestGeneration.current += 1
    setPreviewPath(null)
    setPreviewCwd(undefined)
    setPreviewViewedByCodexThreadId(null)
    setPreviewDiff(null)
    setPreviewKind('text')
    setMobilePreviewDialog(false)
    setPreviewFile(null)
    setPreviewImage(null)
    setPreviewLoading(false)
    setPreviewError(null)
    setPreviewCopied(false)
    setPreviewEditContent(null)
    setPreviewSearchTarget(null)
    onPreviewStateChange(false)
    if (shouldRestoreMobilePanel) onOpenMobile()
  }, [onOpenMobile, onPreviewStateChange])
  const closePreview = useCallback(() => {
    if (previewSaving || workspaceReplacing) return
    if (previewDirty && !window.confirm(ui('文件有未保存的修改，确定放弃并关闭吗？'))) return
    clearPreview()
  }, [clearPreview, previewDirty, previewSaving, workspaceReplacing])
  const forceClosePreview = useCallback(() => {
    if (previewSaving) return
    clearPreview()
  }, [clearPreview, previewSaving])

  const loadDirectory = useCallback(async (path: string, offset = 0) => {
    if (!browsingRoot) return
    const generation = requestGeneration.current
    const key = directoryKey(path)
    setLoadingPaths((current) => ({ ...current, [key]: true }))
    try {
      const tree = await devwispClient.workspaceTree(token, browsingRoot, path, offset)
      if (generation !== requestGeneration.current) return
      setDirectories((current) => {
        const entries = offset > 0 && current[key]
          ? [...current[key].entries, ...tree.entries]
          : tree.entries
        return { ...current, [key]: { ...tree, entries } }
      })
      setError(null)
    } catch (reason) {
      if (generation !== requestGeneration.current) return
      setError(reason instanceof Error ? reason.message : '无法读取文件目录')
    } finally {
      if (generation === requestGeneration.current) {
        setLoadingPaths((current) => ({ ...current, [key]: false }))
      }
    }
  }, [browsingRoot, token])

  const loadPreview = useCallback(async (path: string, requestedCwd: string | undefined, diff?: string, kind: 'text' | 'image' = 'text', viewedByCodexThreadId?: string, autoEdit = false, searchTarget?: WorkspaceSearchMatch & { revision: string }) => {
    if (previewSaving) return
    if (previewDirty && !window.confirm(ui('文件有未保存的修改，继续操作会放弃这些修改。确定继续吗？'))) return
    if (!previewReturnFocus.current && document.activeElement instanceof HTMLElement) {
      previewReturnFocus.current = document.activeElement
    }
    pendingPreviewScopeReset.current = false
    const generation = ++previewRequestGeneration.current
    previewOpenedFromSearch.current = Boolean(searchTarget)
    const mobileDialog = !desktopWorkspacePreviewAvailable()
    if (mobileDialog && mobileOpen) {
      restoreMobilePanelAfterPreview.current = true
      onCloseMobile()
    }
    // Keep the conversation's cwd: external paths are resolved by the read-only
    // preview endpoint, never by rebinding their parent as an editable root.
    onPreviewStateChange(true, closePreview)
    setPreviewPath(path)
    setPreviewCwd(requestedCwd)
    setPreviewViewedByCodexThreadId(viewedByCodexThreadId ?? null)
    setPreviewDiff(kind === 'text' ? diff ?? null : null)
    setPreviewKind(kind)
    setMobilePreviewDialog(mobileDialog)
    setPreviewFile(null)
    setPreviewImage(null)
    setPreviewEditContent(null)
    setPreviewSearchTarget(null)
    setPreviewError(null)
    setPreviewCopied(false)
    setPreviewLoading(true)
    try {
      if (kind === 'image') {
        const image = viewedByCodexThreadId
          ? await devwispClient.codexViewedImage(token, viewedByCodexThreadId, path)
          : await devwispClient.workspaceImage(token, requestedCwd, path)
        if (generation !== previewRequestGeneration.current) return
        setPreviewImage(image)
      } else {
        const file = await devwispClient.workspaceFile(token, requestedCwd, path)
        if (generation !== previewRequestGeneration.current) return
        setPreviewFile(file)
        if (autoEdit && !file.readOnly) setPreviewEditContent(file.content)
        if (searchTarget) {
          if (searchTarget.revision === file.revision) setPreviewSearchTarget(searchTarget)
          else setPreviewError('文件已变化，请重新查找后定位。')
        }
      }
    } catch (reason) {
      if (generation !== previewRequestGeneration.current) return
      if (!diff) setPreviewError(reason instanceof Error ? reason.message : '无法读取文件')
    } finally {
      if (generation === previewRequestGeneration.current) setPreviewLoading(false)
    }
  }, [closePreview, mobileOpen, onCloseMobile, onPreviewStateChange, previewDirty, previewSaving, token])

  async function savePreviewEdits() {
    if (!previewFile || previewFile.readOnly || previewEditContent === null || !previewDirty || previewSaving || workspaceReplacing) return
    const fileBeingSaved = previewFile
    const contentBeingSaved = previewEditContent
    setPreviewSaving(true)
    setPreviewError(null)
    try {
      const savedFile = await devwispClient.saveWorkspaceFile(
        token,
        previewCwd,
        fileBeingSaved.path,
        contentBeingSaved,
        fileBeingSaved.revision,
      )
      setPreviewFile(savedFile)
      setPreviewEditContent(null)
      setPreviewDiff(null)
      const fileDirectory = savedFile.path.split(/[\\/]/).slice(0, -1).join('/')
      if ((previewCwd ?? '') === (browsingRoot ?? '')) void loadDirectory(fileDirectory)
    } catch (reason) {
      setPreviewError(reason instanceof Error ? reason.message : '保存失败，文件内容仍保留在编辑器中。')
    } finally {
      setPreviewSaving(false)
    }
  }

  function beginPreviewEditing() {
    if (!previewFile || previewFile.readOnly || previewLoading || previewSaving || workspaceReplacing) return
    setPreviewEditContent(previewFile.content)
    setPreviewError(null)
    window.requestAnimationFrame(() => previewEditor.current?.focus())
  }

  function cancelPreviewEditing() {
    if (previewSaving || workspaceReplacing) return
    if (previewDirty && !window.confirm(ui('确定放弃当前未保存的修改吗？'))) return
    setPreviewEditContent(null)
    setPreviewError(null)
  }

  function bindRoot(path = rootInput) {
    if (workspaceReplacing) return
    const nextRoot = path.trim()
    if (!nextRoot) return
    setManualRoot(nextRoot)
    setRootInput(nextRoot)
    setError(null)
    try {
      window.localStorage.setItem(workspaceExplorerRootStorageKey, nextRoot)
    } catch {
      // Keep the selected root for this page even when browser storage is unavailable.
    }
  }

  function goToParentDirectory() {
    if (view === 'grid' && gridDirectory) { navigateGrid(workspaceRelativeParentPath(gridDirectory)); return }
    if (!browsingRoot) return
    const parent = workspaceParentPath(browsingRoot)
    if (parent !== browsingRoot) bindRoot(parent)
  }

  function followChatDirectory(nextCwd = cwd ?? '') {
    setGridDirectory('')
    setManualRoot(null)
    setRootInput(nextCwd)
    try {
      window.localStorage.removeItem(workspaceExplorerRootStorageKey)
    } catch {
      // The current page can still return to the chat directory.
    }
  }

  useEffect(() => {
    const scopeChanged = previousScopeKey.current !== scopeKey
    if (scopeChanged) {
      restoreMobilePanelAfterPreview.current = false
      const previousKey = previousScopeKey.current
      if (previousKey) {
        rememberViewState(previousKey, {
          ...currentViewState.current,
          scrollTop: treeElement.current?.scrollTop ?? viewStateCache.current.get(previousKey)?.scrollTop ?? 0,
        })
      }
      previousScopeKey.current = scopeKey
      requestGeneration.current += 1
      previewRequestGeneration.current += 1
      const restoredView = viewStateCache.current.get(scopeKey)
      pendingScrollRestore.current = restoredView?.scrollTop ?? null
      setDirectories(restoredView?.directories ?? {})
      setExpanded(restoredView?.expanded ?? {})
      setLoadingPaths({})
      setSelectedPaths(restoredView?.selectedPaths ?? [])
      setGridDirectory('')
      setContextMenu(null)
      setWorkspaceClipboard(null)
      setMutationDialog(null)
      setMutationError(null)
      setError(null)
      setUploadNotice(null)
      setUploadFailures([])
      setUploadFailuresOpen(false)
      if (browsingRoot) void loadDirectory('')
      if (previewDirty) pendingPreviewScopeReset.current = true
    }
    if (!scopeChanged && !(pendingPreviewScopeReset.current && !previewDirty)) return
    if (previewDirty) return
    setPreviewPath(null)
    setPreviewCwd(undefined)
    setPreviewViewedByCodexThreadId(null)
    setPreviewDiff(null)
    setPreviewKind('text')
    setMobilePreviewDialog(false)
    setPreviewFile(null)
    setPreviewImage(null)
    setPreviewEditContent(null)
    setPreviewLoading(false)
    setPreviewError(null)
    setPreviewCopied(false)
    pendingPreviewScopeReset.current = false
    onPreviewStateChange(false)
  }, [browsingRoot, loadDirectory, onPreviewStateChange, previewDirty, rememberViewState, scopeKey])

  useLayoutEffect(() => {
    if (!mobileOpen && (!desktop || collapsed)) return
    const tree = treeElement.current
    const restoredView = viewStateCache.current.get(scopeKey)
    const scrollTop = pendingScrollRestore.current ?? restoredView?.scrollTop
    if (!tree || scrollTop === undefined) return
    tree.scrollTop = scrollTop
    pendingScrollRestore.current = null
  }, [directories, mobileOpen, desktop, collapsed, floating, scopeKey])

  useEffect(() => {
    if (!manualRoot) setRootInput(cwd ?? '')
  }, [cwd, manualRoot])

  useEffect(() => {
    if (!previewRequest || previewRequest.id === handledPreviewRequest.current) return
    if ((previewRequest.contextCwd ?? previewRequest.cwd ?? '') !== (cwd ?? '')) return
    handledPreviewRequest.current = previewRequest.id
    void loadPreview(previewRequest.path, previewRequest.cwd, previewRequest.diff, previewRequest.kind, previewRequest.viewedByCodexThreadId, false, previewRequest.line && previewRequest.column && previewRequest.revision ? { line: previewRequest.line, column: previewRequest.column, revision: previewRequest.revision, text: '', before: '', after: '' } : undefined)
  }, [cwd, loadPreview, previewRequest])

  useEffect(() => {
    if (!contextMenu && !selectionContextMenu) return
    const closeMenu = () => {
      setContextMenu(null)
      setSelectionContextMenu(null)
    }
    const handleMenuKeyboard = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.isComposing) return
        closeMenu()
        return
      }
      if (selectionContextMenu && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
        const target = event.target
        if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable="true"]')) return
        event.preventDefault()
        void copyTextToClipboard(selectionContextMenu.content).then(setPreviewCopied)
      }
    }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', handleMenuKeyboard)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', handleMenuKeyboard)
    }
  }, [contextMenu, selectionContextMenu])

  useEffect(() => {
    if (!mutationDialog) return
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || mutationSaving) return
      setMutationDialog(null)
      setMutationError(null)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [mutationDialog, mutationSaving])

  useLayoutEffect(() => {
    const current = selectionContextMenu
    const menu = selectionContextMenuElement.current
    if (!current?.mobile || !menu) return
    const menuBounds = menu.getBoundingClientRect()
    if (menuBounds.width <= 0 || menuBounds.height <= 0) return
    const position = workspaceSelectionMenuPosition({
      anchorX: current.anchorX,
      anchorY: current.anchorY,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      menuWidth: menuBounds.width,
      menuHeight: menuBounds.height,
      selectionBounds: current.selectionBounds,
    })
    if (Math.abs(current.x - position.x) < 1
      && Math.abs(current.y - position.y) < 1
      && Math.abs(current.maxHeight - position.maxHeight) < 1) return
    setSelectionContextMenu((latest) => {
      if (!latest || latest.anchorX !== current.anchorX || latest.anchorY !== current.anchorY) return latest
      return { ...latest, ...position }
    })
  }, [selectionContextMenu])

  useLayoutEffect(() => {
    const current = contextMenu
    const menu = contextMenuElement.current
    if (!current || !menu) return

    const keepMenuInViewport = () => {
      const bounds = menu.getBoundingClientRect()
      if (bounds.width <= 0 || bounds.height <= 0) return
      const x = Math.max(8, Math.min(current.x, window.innerWidth - bounds.width - 8))
      const y = Math.max(8, Math.min(current.y, window.innerHeight - bounds.height - 8))
      if (Math.abs(current.x - x) < 1 && Math.abs(current.y - y) < 1) return
      setContextMenu((latest) => latest === current ? { ...latest, x, y } : latest)
    }

    keepMenuInViewport()
    window.addEventListener('resize', keepMenuInViewport)
    return () => window.removeEventListener('resize', keepMenuInViewport)
  }, [contextMenu])

  function toggleDirectory(path: string) {
    const nextExpanded = !expanded[path]
    setExpanded((current) => ({ ...current, [path]: nextExpanded }))
    if (nextExpanded && !directories[directoryKey(path)]) void loadDirectory(path)
  }

  function openEntryContextMenu(event: ReactMouseEvent<HTMLButtonElement>, entry: CodexWorkspaceEntry) {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    const menuWidth = Math.min(theme === 'retro' ? 292 : 244, Math.max(0, window.innerWidth - 16))
    const menuHeight = theme === 'retro'
      ? Math.min(entry.kind === 'directory' ? 480 : 352, Math.max(0, window.innerHeight - 16))
      : entry.kind === 'directory' ? 390 : 296
    const x = Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8))
    const y = Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8))
    const paths = selectedPaths.includes(entry.path) ? selectedPaths : [entry.path]
    setSelectedPaths(paths)
    setSelectionContextMenu(null)
    setContextMenu({ entry, paths, x, y })
  }

  function openRootContextMenu(clientX: number, clientY: number, uploadOnly = false) {
    if (!browsingRoot) return
    const menuWidth = Math.min(theme === 'retro' ? 292 : 244, Math.max(0, window.innerWidth - 16))
    const menuHeight = theme === 'retro'
      ? Math.min(uploadOnly ? 130 : 320, Math.max(0, window.innerHeight - 16))
      : uploadOnly ? 112 : 260
    const x = Math.max(8, Math.min(clientX, window.innerWidth - menuWidth - 8))
    const y = Math.max(8, Math.min(clientY, window.innerHeight - menuHeight - 8))
    const directory = workspaceAbsolutePath(browsingRoot, currentDirectory)
    const name = directory.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || directory
    setSelectedPaths([])
    setSelectionContextMenu(null)
    setContextMenu({ entry: { name, path: currentDirectory, kind: 'directory' }, paths: [], x, y, root: true, uploadOnly })
  }

  function handleRootContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest('.workspace-explorer__entry')) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    openRootContextMenu(event.clientX, event.clientY)
  }

  function openRootMenuFromButton(event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    const bounds = event.currentTarget.getBoundingClientRect()
    openRootContextMenu(bounds.right, bounds.bottom + 4)
  }

  function startWorkspaceCreate(kind: CodexWorkspaceEntry['kind']) {
    if (!contextMenu || contextMenu.entry.kind !== 'directory') return
    setMutationDialog({ action: 'create', kind, parentPath: contextMenu.entry.path, value: '' })
    setMutationError(null)
    setContextMenu(null)
  }

  function startWorkspaceRename() {
    if (!contextMenu || contextMenu.root || contextMenu.paths.length !== 1) return
    setMutationDialog({ action: 'rename', entry: contextMenu.entry, value: contextMenu.entry.name })
    setMutationError(null)
    setContextMenu(null)
  }

  function startWorkspaceDelete() {
    if (!contextMenu || contextMenu.root || contextMenu.paths.length === 0) return
    setMutationDialog({ action: 'delete', paths: contextMenu.paths })
    setMutationError(null)
    setContextMenu(null)
  }

  async function downloadWorkspaceFile() {
    const menu = contextMenu
    if (!menu || menu.entry.kind !== 'file' || menu.paths.length !== 1 || !browsingRoot || downloadInProgress.current) return
    downloadInProgress.current = true
    setContextMenu(null)
    setError(null)
    try {
      const { url } = await devwispClient.prepareWorkspaceDownload(token, browsingRoot, menu.entry.path)
      if (!url.startsWith('/api/v1/codex/workspace/download/')) throw new Error('下载地址无效')
      const link = document.createElement('a')
      link.href = url
      link.download = menu.entry.name
      link.hidden = true
      document.body.append(link)
      link.click()
      link.remove()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '文件下载失败')
    } finally {
      downloadInProgress.current = false
    }
  }

  function closeWorkspaceMutation() {
    if (mutationSaving) return
    setMutationDialog(null)
    setMutationError(null)
  }

  function rememberWorkspaceEntries(mode: WorkspaceClipboard['mode']) {
    if (!contextMenu || contextMenu.root || contextMenu.paths.length === 0) return
    setWorkspaceClipboard({ mode, paths: contextMenu.paths })
    setContextMenu(null)
    setError(null)
  }

  function pruneWorkspacePaths(paths: string[]) {
    const affected = (path: string) => paths.some((parent) => workspacePathIsWithin(path, parent))
    setExpanded((current) => Object.fromEntries(Object.entries(current).filter(([path]) => !affected(path))))
    setDirectories((current) => Object.fromEntries(Object.entries(current).filter(([path]) => path === '.' || !affected(path))))
    setSelectedPaths((current) => current.filter((path) => !affected(path)))
  }

  function previewUsesWorkspacePath(paths: string[]) {
    return Boolean(previewPath
      && (previewCwd ?? browsingRoot) === browsingRoot
      && paths.some((path) => workspacePathIsWithin(previewPath, path)))
  }

  async function refreshWorkspaceDirectories(paths: string[]) {
    await Promise.all([...new Set(paths)].map((path) => loadDirectory(path)))
  }

  function chooseWorkspaceUpload(path: string, folder = false) {
    if (!browsingRoot || uploadInProgress.current) return
    if (folder) {
      setError(null)
      setUploadNotice(null)
      setContextMenu(null)
      folderUpload.current?.choose({ root: browsingRoot, path, scopeKey })
      return
    }
    const input = uploadInput.current
    if (!input) return
    uploadTarget.current = { root: browsingRoot, path, scopeKey }
    setContextMenu(null)
    input.click()
  }

  async function uploadLocalFiles(files: File[], target: { root: string; path: string; scopeKey: string }) {
    if (files.length === 0 || uploadInProgress.current) return
    uploadInProgress.current = true
    setUploadNotice(null)
    setUploadFailures([])
    setUploadFailuresOpen(false)
    setError(null)
    const uploaded: CodexWorkspaceEntry[] = []
    const failures: WorkspaceUploadFailure[] = []
    const selected = new Set<string>()
    const preparedDirectories = new Map<string, Promise<void>>()
    let createdDirectory = false
    const prepareDirectory = (path: string) => {
      let pending = preparedDirectories.get(path)
      if (!pending) {
        pending = (async () => {
          try {
            await devwispClient.createWorkspaceEntry(token, target.root, path, 'directory')
            createdDirectory = true
          } catch (reason) {
            if (!(reason instanceof RemoteApiError) || reason.status !== 409) throw reason
            // Only merge into an existing directory. A same-name file or
            // inaccessible path must fail without overwriting anything.
            await devwispClient.workspaceTree(token, target.root, path)
          }
        })()
        preparedDirectories.set(path, pending)
      }
      return pending
    }
    try {
      for (const [index, file] of files.entries()) {
        const relativePath = file.webkitRelativePath || file.name
        setUploadProgress({ completed: index, total: files.length, name: relativePath, loaded: 0, size: file.size, confirming: false })
        try {
          const parts = relativePath.split('/')
          if (parts.at(-1) !== file.name || parts.some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f:]/.test(part))) {
            throw new Error('上传文件的相对路径无效。')
          }
          let destination = target.path
          for (const part of parts.slice(0, -1)) {
            destination = workspaceRelativeChildPath(destination, part)
            await prepareDirectory(destination)
          }
          uploaded.push(await devwispClient.uploadWorkspaceFile(token, target.root, destination, file, (progress) => {
            setUploadProgress((current) => current?.completed === index
              ? { ...current, loaded: progress.loaded, size: progress.total, confirming: progress.confirming }
              : current)
          }))
          selected.add(parts.length > 1 ? workspaceRelativeChildPath(target.path, parts[0]) : workspaceRelativeChildPath(target.path, file.name))
        } catch (reason) {
          failures.push({ path: relativePath, reason: reason instanceof Error ? reason.message : '上传失败' })
        }
      }
      if (target.scopeKey !== activeScopeKey.current) return
      if (uploaded.length > 0 || createdDirectory) {
        if (target.path) setExpanded((current) => ({ ...current, [target.path]: true }))
        await refreshWorkspaceDirectories([target.path, ...[...preparedDirectories.keys()].filter(path => directories[directoryKey(path)])])
        if (selected.size > 0) setSelectedPaths([...selected])
      }
      const summary = `已上传 ${uploaded.length}/${files.length} 个文件到 ${target.path || '当前根目录'}`
      setUploadNotice(failures.length > 0 ? `${summary} · ${failures.length} 个失败` : summary)
      setUploadFailures(failures)
      setUploadFailuresOpen(failures.length > 0)
    } finally {
      uploadInProgress.current = false
      setUploadProgress(null)
    }
  }

  function handleWorkspacePaste(event: ClipboardEvent<HTMLDivElement>) {
    if (!browsingRoot) return
    const files = Array.from(event.clipboardData.files)
    if (files.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    if (uploadInProgress.current) {
      setError('文件正在上传，请等当前上传结束后再粘贴')
      return
    }
    const selectedPath = selectedPaths.at(-1)
    const selectedEntry = selectedPath
      ? Object.values(directories).flatMap((tree) => tree.entries).find((entry) => entry.path === selectedPath)
      : undefined
    const destination = contextMenu?.entry.kind === 'directory'
      ? contextMenu.entry.path
      : selectedPath && selectedEntry?.kind === 'directory'
        ? selectedPath
        : selectedPath ? workspaceRelativeParentPath(selectedPath) : currentDirectory
    setContextMenu(null)
    void uploadLocalFiles(files, { root: browsingRoot, path: destination, scopeKey })
  }

  function handleWorkspaceUploadSelection(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    const target = uploadTarget.current
    uploadTarget.current = null
    if (target && files.length > 0) void uploadLocalFiles(files, target)
  }

  function refreshVisibleDirectories() {
    const { directories: loaded, expanded: open } = currentViewState.current
    const paths = Object.keys(open).filter((path) => open[path] && loaded[path])
    void refreshWorkspaceDirectories(['', currentDirectory, ...paths])
  }

  async function submitWorkspaceMutation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!mutationDialog || mutationSaving || !browsingRoot) return
    const affectedPreviewPaths = mutationDialog.action === 'rename'
      ? [mutationDialog.entry.path]
      : mutationDialog.action === 'delete' ? mutationDialog.paths : []
    if (affectedPreviewPaths.length > 0 && previewUsesWorkspacePath(affectedPreviewPaths)) {
      if (previewSaving) {
        setMutationError('文件正在保存，请稍后再操作')
        return
      }
      if (previewDirty && !window.confirm(ui('当前预览有未保存修改，继续会放弃这些修改。确定继续吗？'))) return
    }
    setMutationSaving(true)
    setMutationError(null)
    try {
      if (mutationDialog.action === 'create') {
        const name = mutationDialog.value.trim()
        if (!name) throw new Error('请填写名称')
        const entry = await devwispClient.createWorkspaceEntry(
          token,
          browsingRoot,
          workspaceRelativeChildPath(mutationDialog.parentPath, name),
          mutationDialog.kind,
        )
        await refreshWorkspaceDirectories([mutationDialog.parentPath])
        setSelectedPaths([entry.path])
      } else if (mutationDialog.action === 'rename') {
        const name = mutationDialog.value.trim()
        if (!name) throw new Error('请填写新名称')
        const result = await devwispClient.renameWorkspaceEntry(token, browsingRoot, mutationDialog.entry.path, name)
        const oldPath = result.oldPath
        if (previewUsesWorkspacePath([oldPath])) forceClosePreview()
        pruneWorkspacePaths([oldPath])
        if (workspaceClipboard?.paths.some((path) => workspacePathIsWithin(path, oldPath))) setWorkspaceClipboard(null)
        await refreshWorkspaceDirectories([workspaceRelativeParentPath(oldPath)])
        setSelectedPaths([result.entry.path])
      } else {
        const paths = mutationDialog.paths
        await devwispClient.deleteWorkspaceEntries(token, browsingRoot, paths)
        if (previewUsesWorkspacePath(paths)) forceClosePreview()
        pruneWorkspacePaths(paths)
        if (workspaceClipboard?.paths.some((path) => paths.some((parent) => workspacePathIsWithin(path, parent)))) setWorkspaceClipboard(null)
        await refreshWorkspaceDirectories(paths.map(workspaceRelativeParentPath))
      }
      setMutationDialog(null)
      setError(null)
    } catch (reason) {
      setMutationError(reason instanceof Error ? reason.message : '文件操作失败')
    } finally {
      setMutationSaving(false)
    }
  }

  async function pasteWorkspaceEntries() {
    if (!contextMenu || contextMenu.entry.kind !== 'directory' || !workspaceClipboard || !browsingRoot) return
    const destination = contextMenu.entry.path
    const clipboard = workspaceClipboard
    if (clipboard.mode === 'move' && previewUsesWorkspacePath(clipboard.paths)) {
      if (previewSaving) {
        setContextMenu(null)
        setError('文件正在保存，请稍后再移动')
        return
      }
      if (previewDirty && !window.confirm(ui('当前预览有未保存修改，移动会放弃这些修改。确定继续吗？'))) return
    }
    setContextMenu(null)
    setError(null)
    try {
      const result = await devwispClient.pasteWorkspaceEntries(token, browsingRoot, clipboard.paths, destination, clipboard.mode)
      const changedPaths = result.changedPaths ?? clipboard.paths
      if (clipboard.mode === 'move') {
        if (previewUsesWorkspacePath(changedPaths)) forceClosePreview()
        pruneWorkspacePaths(changedPaths)
        setWorkspaceClipboard(null)
      }
      await refreshWorkspaceDirectories([
        destination,
        ...(clipboard.mode === 'move' ? changedPaths.map(workspaceRelativeParentPath) : []),
      ])
      setSelectedPaths(result.entries.map((entry) => entry.path))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '粘贴失败')
    }
  }

  async function bindDirectoryToCurrentThread() {
    if (!contextMenu || contextMenu.entry.kind !== 'directory' || bindDirectoryDisabledReason) return
    const nextCwd = workspaceAbsolutePath(browsingRoot, contextMenu.entry.path)
    const targetConversation = conversationKey
    setContextMenu(null)
    try {
      if (await onBindDirectory(nextCwd) && activeConversationKey.current === targetConversation) {
        followChatDirectory(nextCwd)
        setError(null)
      }
    } catch (reason) {
      if (activeConversationKey.current === targetConversation) setError(reason instanceof Error ? reason.message : '无法绑定当前聊天到该目录')
    }
  }

  function openSelectionContextMenu(event: ReactMouseEvent<HTMLPreElement | HTMLTextAreaElement>) {
    if (!previewFile) return
    const editor = event.currentTarget instanceof HTMLTextAreaElement ? event.currentTarget : null
    const selected = editor
      ? selectedCodeFromEditor(editor)
      : selectedCodeFromPreview(event.currentTarget)
    if (!selected) return

    event.preventDefault()
    setContextMenu(null)
    const isMobile = isMobileLayout() || Boolean(window.DevWispAndroid?.changeEndpoint)
    const menuWidth = Math.min(300, window.innerWidth - 16)
    const menuHeight = isMobile ? 132 : 240
    const selectionBounds = isMobile
      ? editor
        ? selectedCodeBoundsFromEditor(editor, selected.startLine, selected.endLine)
        : selectedCodeBoundsFromPreview(event.currentTarget)
      : null
    const position = workspaceSelectionMenuPosition({
      anchorX: event.clientX,
      anchorY: event.clientY,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      menuWidth,
      menuHeight,
      selectionBounds,
    })
    setSelectionContextMenu({
      ...selected,
      path: previewFile.readOnly ? previewFile.path : workspaceAbsolutePath(previewCwd ?? browsingRoot, previewFile.path),
      note: '',
      anchorX: event.clientX,
      anchorY: event.clientY,
      mobile: isMobile,
      selectionBounds,
      ...position,
    })
  }

  function addSelectedCodeAsDocument() {
    if (!selectionContextMenu) return
    const { path, startLine, endLine, content, note } = selectionContextMenu
    setSelectionContextMenu(null)
    onAddDocument(createWorkspaceSelectionDocument(path, startLine, endLine, content, note), !mobileOpen)
  }

  function handleEntryClick(event: ReactMouseEvent<HTMLButtonElement>, entry: CodexWorkspaceEntry) {
    if (event.ctrlKey || event.metaKey) {
      setSelectedPaths((current) => current.includes(entry.path)
        ? current.filter((path) => path !== entry.path)
        : [...current, entry.path])
      return
    }
    if (event.detail > 1 && entry.kind === 'file' && isRunnableScriptPath(entry.path)) return
    setSelectedPaths([entry.path])
    if (entry.kind === 'directory') {
      if (view === 'grid') navigateGrid(entry.path)
      else toggleDirectory(entry.path)
    }
    else void loadPreview(entry.path, browsingRoot, undefined, workspaceFileType(entry.path).tone === 'image' ? 'image' : 'text', undefined, true)
  }

  function handleEntryDoubleClick(event: ReactMouseEvent<HTMLButtonElement>, entry: CodexWorkspaceEntry) {
    if (entry.kind !== 'file' || !isRunnableScriptPath(entry.path)
      || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    setContextMenu(null)
    setSelectionContextMenu(null)
    setSelectedPaths([entry.path])
    onRunInTerminal(entryAbsolutePath(entry))
  }

  async function copyPreview() {
    if (!previewFile) return
    setPreviewCopied(await copyTextToClipboard(previewEditContent ?? previewFile.content))
  }

  function entryAbsolutePath(entry: CodexWorkspaceEntry) {
    return workspaceAbsolutePath(browsingRoot, entry.path)
  }

  function navigateGrid(path: string) {
    if (desktop) treeElement.current?.focus({ preventScroll: true })
    setGridDirectory(path)
    setSelectedPaths([])
    setContextMenu(null)
    if (treeElement.current) treeElement.current.scrollTop = 0
    if (!directories[directoryKey(path)]) void loadDirectory(path)
  }

  function sizeLabel(size: number | null | undefined) {
    if (size === undefined || size === null) return ''
    if (size < 1_024) return `${size} B`
    if (size < 1_024 * 1_024) return `${Math.ceil(size / 1_024)} KB`
    return `${(size / (1_024 * 1_024)).toFixed(1)} MB`
  }

  function renderEntryRow(entry: CodexWorkspaceEntry, depth: number, grid = false) {
    const isDirectory = entry.kind === 'directory'
    const isOpen = Boolean(expanded[entry.path])
    const absolutePath = entryAbsolutePath(entry)
    const alreadyAdded = draftContainsWorkspacePath(draft, absolutePath)
    return <div className="workspace-explorer__entry-row" key={entry.path}>
      <button
        className={`workspace-explorer__entry workspace-explorer__entry--${entry.kind}${isOpen ? ' workspace-explorer__entry--open' : ''}${selectedPaths.includes(entry.path) ? ' workspace-explorer__entry--selected' : ''}${workspaceClipboard?.mode === 'move' && workspaceClipboard.paths.some((path) => workspacePathIsWithin(entry.path, path)) ? ' workspace-explorer__entry--cut' : ''}`}
        type="button"
        style={grid ? undefined : { paddingLeft: `${10 + depth * 14}px` }}
        aria-label={entry.name}
        data-workspace-directory={isDirectory ? entry.path : undefined}
        data-tooltip={!isDirectory && isRunnableScriptPath(entry.path) ? `${entry.path}\n${ui('双击在终端运行')}` : entry.path}
        onClick={(event) => handleEntryClick(event, entry)}
        onDoubleClick={(event) => handleEntryDoubleClick(event, entry)}
        onContextMenuCapture={(event) => openEntryContextMenu(event, entry)}
      >
        {!grid && (isDirectory ? <ChevronRight className={`workspace-explorer__chevron${isOpen ? ' workspace-explorer__chevron--open' : ''}`} size={13} /> : <span className="workspace-explorer__chevron-spacer" />)}
        {isDirectory ? (isOpen && !grid ? <FolderOpen size={15} /> : <Folder size={grid ? 36 : 15} />) : <WorkspaceFileTypeIcon path={entry.path} size={grid ? 32 : 16} />}
        <span className="workspace-explorer__entry-name">{entry.name}</span>
        {!isDirectory ? <small>{sizeLabel(entry.size)}</small> : null}
      </button>
      {!alreadyAdded ? <button className="workspace-explorer__add" type="button" onClick={(event) => { event.stopPropagation(); onInsertPath(absolutePath, !mobileOpen) }} aria-label={uiFormat("加入输入框 {0}", entry.name)} data-tooltip={ui("加入输入框")}><Plus size={14} /></button> : null}
    </div>
  }
  function renderDirectory(path: string, depth: number): ReactNode[] {
    const tree = directories[directoryKey(path)]
    if (!tree) return []
    const rows = tree.entries.map((entry) => {
      const isDirectory = entry.kind === 'directory'
      const isOpen = Boolean(expanded[entry.path])
      return <Fragment key={entry.path}>
        {renderEntryRow(entry, depth)}
        {isDirectory && isOpen ? (
          loadingPaths[directoryKey(entry.path)]
            ? <div className="workspace-explorer__loading" style={{ paddingLeft: `${37 + depth * 14}px` }}><LoaderCircle className="spin" size={12} />{ui("读取中…")}</div>
            : renderDirectory(entry.path, depth + 1)
        ) : null}
      </Fragment>
    })
    if (tree.nextOffset !== null) {
      rows.push(
        <button
          className="workspace-explorer__load-more"
          key={`${directoryKey(path)}:load-more`}
          type="button"
          style={{ paddingLeft: `${10 + depth * 14}px` }}
          disabled={Boolean(loadingPaths[directoryKey(path)])}
          onClick={() => void loadDirectory(path, tree.nextOffset ?? 0)}
        >
          {loadingPaths[directoryKey(path)] ? <LoaderCircle className="spin" size={12} /> : <ChevronDown size={12} />}
          {loadingPaths[directoryKey(path)] ? ui('继续读取…') : ui('加载更多')}
        </button>,
      )
    }
    // Group siblings within each directory so expanding a folder preserves the
    // DOM and keyboard focus of the other directories' entries.
    const groups: ReactNode[] = []
    for (let offset = 0; offset < rows.length; offset += 16) {
      groups.push(<div className="workspace-explorer__row-group" key={`${directoryKey(path)}:${offset}`}>{rows.slice(offset, offset + 16)}</div>)
    }
    return groups
  }

  function renderGridEntries(tree: CodexWorkspaceTree) {
    const groups: ReactNode[] = []
    // Align visibility boundaries with complete rows, including after resizing.
    const groupSize = gridColumns * 4
    for (let offset = 0; offset < tree.entries.length; offset += groupSize) {
      groups.push(<div className="workspace-explorer__row-group workspace-explorer__grid-group" key={offset} style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}>
        {tree.entries.slice(offset, offset + groupSize).map(entry => renderEntryRow(entry, 0, true))}
      </div>)
    }
    return groups
  }

  const rootLoading = loadingPaths['.']
  const gridTree = directories[directoryKey(gridDirectory)]
  const previewLines = useMemo(() => {
    if (!previewFile) return []
    const lines = previewFile.content.split(/\r\n|\n|\r/)
    if (lines.length > 1 && lines.at(-1) === '' && /(?:\r\n|\n|\r)$/.test(previewFile.content)) lines.pop()
    return lines
  }, [previewFile])
  const previewDiffLines = useMemo(() => {
    if (!previewDiff) return null
    const lines = numberDiffLines(previewDiff).filter(({ line, kind }) => (
      kind !== 'context' || !/^(?:diff --git |index |--- |\+\+\+ )/.test(line)
    ))
    return lines.length > 0 ? lines : null
  }, [previewDiff])
  const previewDiffStats = useMemo(() => previewDiffLines ? {
    additions: previewDiffLines.filter(({ kind }) => kind === 'added').length,
    deletions: previewDiffLines.filter(({ kind }) => kind === 'deleted').length,
  } : null, [previewDiffLines])
  useEffect(() => {
    if (!previewFile) {
      setHighlightedPreview(null)
      return
    }
    let cancelled = false
    void import('../lib/codeHighlight').then(async ({ highlightCodeLines }) => {
      const lines = await highlightCodeLines(previewFile.path, previewFile.content)
      if (!cancelled) setHighlightedPreview({ file: previewFile, lines })
    }).catch(() => {
      if (!cancelled) setHighlightedPreview(null)
    })
    return () => {
      cancelled = true
    }
  }, [previewFile])
  const highlightedPreviewLines = highlightedPreview?.file === previewFile ? highlightedPreview.lines : []
  useLayoutEffect(() => {
    if (!previewSearchTarget || !previewFile || previewEditContent !== null) return
    const frame = requestAnimationFrame(() => {
      const line = document.querySelector<HTMLElement>(`.workspace-file-preview__line[data-file-line="${previewSearchTarget.line}"]`)
      if (line) { line.scrollIntoView({ block: 'center' }); line.classList.add('workbench-file-hit') }
    })
    return () => cancelAnimationFrame(frame)
  }, [previewSearchTarget, previewFile, previewEditContent, highlightedPreview])
  useLayoutEffect(() => {
    if (!previewSearchTarget || previewEditContent === null || !previewEditorSearch.current) return
    const lines = previewEditContent.replace(/\r\n?/g, '\n').split('\n')
    const lineIndex = Math.min(previewSearchTarget.line - 1, lines.length - 1)
    let offset = 0
    for (let index = 0; index < lineIndex; index += 1) offset += lines[index].length + 1
    offset += Array.from(lines[lineIndex]).slice(0, previewSearchTarget.column - 1).join('').length
    previewEditorSearch.current.reveal(previewSearchTarget.text, offset)
    previewEditor.current?.focus({ preventScroll: true })
    setPreviewSearchTarget(null)
  }, [previewSearchTarget, previewEditContent])
  useEffect(() => {
    if (!previewPath || previewOpenedFromSearch.current) return
    const frame = window.requestAnimationFrame(() => previewCloseButton.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [previewPath])
  useEffect(() => {
    if (previewPath) return
    const returnFocus = previewReturnFocus.current
    previewReturnFocus.current = null
    if (!returnFocus) return
    const frame = window.requestAnimationFrame(() => {
      if (returnFocus.isConnected) returnFocus.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [previewPath])
  const previewPortalTarget = previewContainerRef.current
  const contextMenuMissingDraftPaths = contextMenu
    ? workspacePathsMissingFromDraft(draft, contextMenu.paths.map((path) => workspaceAbsolutePath(browsingRoot, path)))
    : []
  const contextMenuCanBind = Boolean(contextMenu && contextMenu.entry.kind === 'directory' && canBindThreadWorkspace)
  const contextMenuCanOpenTerminal = Boolean(contextMenu && contextMenu.entry.kind === 'directory' && !contextMenu.root && contextMenu.paths.length === 1)
  const contextMenuCanRunInTerminal = Boolean(contextMenu && contextMenu.entry.kind === 'file' && contextMenu.paths.length === 1 && isRunnableScriptPath(contextMenu.entry.path))
  const contextMenuCanCreate = contextMenu?.entry.kind === 'directory'
  const contextMenuCanRename = Boolean(contextMenu && !contextMenu.root && contextMenu.paths.length === 1)
  const contextMenuCanCopy = Boolean(contextMenu && !contextMenu.root && contextMenu.paths.length > 0)
  const contextMenuCanCut = Boolean(contextMenu && !contextMenu.root && contextMenu.paths.length > 0)
  const contextMenuCanDownload = Boolean(contextMenu && contextMenu.entry.kind === 'file' && contextMenu.paths.length === 1)
  const contextMenuCanPaste = Boolean(contextMenu && !contextMenu.uploadOnly && contextMenu.entry.kind === 'directory' && workspaceClipboard)
  const contextMenuCanUpload = contextMenu?.entry.kind === 'directory'
  const contextMenuCanDelete = Boolean(contextMenu && !contextMenu.root && contextMenu.paths.length > 0)
  const contextMenuHasQuickActions = contextMenuCanBind || contextMenuCanOpenTerminal || contextMenuCanRunInTerminal || contextMenuMissingDraftPaths.length > 0
  const contextMenuHasFileActions = contextMenuCanRename || contextMenuCanCopy || contextMenuCanCut || contextMenuCanDownload || contextMenuCanPaste || contextMenuCanUpload
  const uploadPercent = uploadProgress
    ? uploadProgress.size > 0
      ? Math.min(100, Math.floor(uploadProgress.loaded / uploadProgress.size * 100))
      : uploadProgress.confirming ? 100 : 0
    : 0
  return (
    <>
      <WorkspaceBrowserPanel floating={floating} hidden={desktop && collapsed} containerRef={previewContainerRef} triggerRef={triggerRef}
        onClose={onCloseDesktop}
        onEscape={() => {
          if (previewPath || mutationDialog) return
          if (contextMenu || selectionContextMenu) { setContextMenu(null); setSelectionContextMenu(null); return }
          if (workspaceSearchMode) { setWorkspaceSearchMode(null); return }
          onCloseDesktop()
        }}>
        <aside id="workspace-explorer-panel" ref={panelRef} className={`workspace-explorer${mobileOpen || mobileDragging ? ' workspace-explorer--mobile-open' : ''}${mobileDragging ? ' workspace-explorer--dragging' : ''}${uploadProgress ? ' workspace-explorer--uploading' : ''}`} aria-label={ui("工作区文件资源管理器")} onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy' } }} onDrop={(event) => {
          if (!browsingRoot || !event.dataTransfer.types.includes('Files')) return
          const directory = event.target instanceof Element ? event.target.closest('[data-workspace-directory]')?.getAttribute('data-workspace-directory') : null
          folderUpload.current?.drop(event, { root: browsingRoot, path: directory ?? currentDirectory, scopeKey })
        }} onKeyDown={(event) => {
          if (desktop && event.key === 'Backspace' && !event.defaultPrevented && !event.repeat
            && !event.nativeEvent.isComposing && event.keyCode !== 229
            && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
            && !workspaceReplacing && !mutationDialog && !contextMenu && !selectionContextMenu
            && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]'))) {
            event.preventDefault()
            event.stopPropagation()
            goToParentDirectory()
            treeElement.current?.focus({ preventScroll: true })
            return
          }
          if (!event.nativeEvent.isComposing && !event.altKey && event.shiftKey && (event.ctrlKey || event.metaKey) && !workspaceReplacing) {
            const key = event.key.toLowerCase()
            if (key === 'f' || key === 'h') { event.preventDefault(); event.stopPropagation(); setWorkspaceSearchMode(key === 'h' ? 'replace' : 'find') }
          }
        }} onTransitionEnd={(event) => { if (event.target === event.currentTarget && event.propertyName === 'transform' && !mobileDragging) event.currentTarget.style.removeProperty('--workspace-drag-offset') }}>
          <input ref={uploadInput} className="workspace-explorer__upload-input" type="file" multiple onChange={handleWorkspaceUploadSelection} aria-label={ui("选择要上传到工作区的本机文件")} />
          <header className="workspace-explorer__header">
            <div className="workspace-explorer__header-title"><span className="workspace-explorer__eyebrow">{ui(eyebrow)}</span><strong>{ui("文件")}</strong>
              <div className="workspace-explorer__views" role="group" aria-label={ui('文件显示方式')}>
                <button className="icon-button" type="button" onClick={() => setView('list')} aria-label={ui('列表布局')} data-tooltip={ui('列表布局')} aria-pressed={view === 'list'}><List size={15} /></button>
                <button className="icon-button" type="button" onClick={() => setView('grid')} aria-label={ui('网格布局')} data-tooltip={ui('网格布局')} aria-pressed={view === 'grid'}><LayoutGrid size={15} /></button>
                {desktop && !floating && <button className="icon-button" type="button" disabled={workspaceReplacing} onClick={() => onPresentationChange('floating')} aria-label={ui('在浮窗中打开文件区')} data-tooltip={ui('在浮窗中打开文件区')}><PanelsTopLeft size={15} /></button>}
              </div>
            </div>
            <div className="workspace-explorer__header-actions">
              <button className="icon-button" type="button" disabled={!browsingRoot || workspaceReplacing} onClick={() => setWorkspaceSearchMode((current) => current === 'find' ? null : 'find')} aria-label={ui('在目录中查找')} data-tooltip={ui('在目录中查找（Ctrl/⌘+Shift+F）')} aria-pressed={workspaceSearchMode === 'find'}><Search size={15} /></button>
              <button className="icon-button" type="button" disabled={!browsingRoot || workspaceReplacing} onClick={() => setWorkspaceSearchMode((current) => current === 'replace' ? null : 'replace')} aria-label={ui('在目录中替换')} data-tooltip={ui('在目录中替换（Ctrl/⌘+Shift+H）')} aria-pressed={workspaceSearchMode === 'replace'}><ReplaceAll size={15} /></button>
              <button className="icon-button" type="button" onClick={openRootMenuFromButton} disabled={workspaceReplacing || !browsingRoot} aria-label={ui("新建或管理文件")} data-tooltip={ui("新建或管理文件")}><FilePlus2 size={15} /></button>
              <button className="icon-button" type="button" onClick={(event) => { event.stopPropagation(); const bounds = event.currentTarget.getBoundingClientRect(); openRootContextMenu(bounds.right, bounds.bottom + 4, true) }} disabled={workspaceReplacing || !browsingRoot || Boolean(uploadProgress)} aria-label={ui('上传文件或文件夹')} aria-haspopup="menu" aria-expanded={Boolean(contextMenu?.uploadOnly)} data-tooltip={ui('上传文件或文件夹到当前目录')}><Upload size={15} /></button>
              <button className="icon-button" type="button" onClick={refreshVisibleDirectories} disabled={workspaceReplacing || !browsingRoot || rootLoading} aria-label={ui("刷新文件目录")} data-tooltip={ui("刷新当前目录和已展开文件夹")}><RefreshCw className={rootLoading ? 'spin' : undefined} size={14} /></button>
              <button className="icon-button workspace-explorer__close" type="button" onClick={onCloseMobile} aria-label={ui("关闭文件窗口")} data-tooltip={ui("关闭文件窗口")}><X size={16} /></button>
            </div>
          </header>
          <div className="workspace-explorer__root">
            <form className="workspace-explorer__root-form" onSubmit={(event) => { event.preventDefault(); bindRoot() }}>
              <input
                aria-label={ui("服务端目录路径")}
                data-tooltip={browsingRoot ?? ui('输入后端主机上的目录路径')}
                value={rootInput}
                onChange={(event) => setRootInput(event.currentTarget.value)}
                placeholder={ui("输入服务端目录路径")}
                spellCheck={false}
                disabled={workspaceReplacing}
              />
              <button className="workspace-explorer__root-open" type="submit" disabled={workspaceReplacing} data-tooltip={ui("绑定并打开目录")}><FolderOpen size={13} /><span>{ui("打开")}</span></button>
            </form>
            <div className="workspace-explorer__root-actions">
              <button type="button" onClick={goToParentDirectory} disabled={workspaceReplacing || !browsingRoot || !currentDirectory && workspaceParentPath(browsingRoot) === browsingRoot} data-tooltip={desktop ? `${ui("浏览上级目录")} (Backspace)` : ui("浏览上级目录")} aria-keyshortcuts={desktop ? 'Backspace' : undefined}><ArrowUp size={12} />{ui("上级")}</button>
              {view === 'grid' && <span className="workspace-explorer__grid-location" data-tooltip={workspaceAbsolutePath(browsingRoot, gridDirectory)}>{gridDirectory || ui('根目录')}</span>}
              <button type="button" onClick={() => followChatDirectory()} disabled={workspaceReplacing || !manualRoot && !currentDirectory} data-tooltip={ui("恢复跟随当前聊天的工作目录")}><RotateCcw size={12} />{ui("跟随聊天")}</button>
            </div>
          </div>
          <WorkspaceFolderUpload ref={folderUpload} scopeKey={scopeKey} disabled={Boolean(uploadProgress)} onUpload={(files, target) => void uploadLocalFiles(files, target)} />
          <div className="workspace-explorer__body">
            {uploadFailuresOpen && uploadFailures.length > 0 ? <WorkspaceUploadResult failures={uploadFailures} onClose={() => setUploadFailuresOpen(false)} /> : null}
            <WorkspaceSearch
              key={scopeKey}
              token={token}
              root={browsingRoot}
              mode={workspaceSearchMode}
              onModeChange={setWorkspaceSearchMode}
              onBusyChange={setWorkspaceReplacing}
              onOpenResult={(file, match) => loadPreview(file.path, browsingRoot, undefined, 'text', undefined, true, { ...match, revision: file.revision })}
              beforeReplace={(paths) => previewSaving ? '文件正在保存，请稍候再替换。' : previewDirty && previewFile && previewCwd === browsingRoot && (paths === null || paths.includes(previewFile.path)) ? '当前文件有未保存修改，请先保存或取消编辑再替换。' : null}
              onReplaced={async (paths) => {
                if (activeScopeKey.current !== scopeKey) return
                refreshVisibleDirectories()
                if (previewFile && previewCwd === browsingRoot && paths.includes(previewFile.path)) {
                  await loadPreview(previewFile.path, previewCwd, undefined, 'text', undefined, previewEditContent !== null)
                }
              }}
            />
            <div
              ref={treeElement}
              className="workspace-explorer__tree"
              hidden={workspaceSearchMode !== null}
              tabIndex={0}
              onContextMenu={handleRootContextMenu}
              onPaste={handleWorkspacePaste}
              onScroll={(event) => {
                const tree = event.currentTarget
                const scrollTop = tree.scrollTop
                // Pause background reply work once per gesture. Native file-row
                // hover stays responsive even before the scroll idle timer expires.
                // Read the position before invalidating styles.
                if (!tree.hasAttribute('data-scrolling')) {
                  tree.setAttribute('data-scrolling', '')
                  treeScrollRelease.current ??= beginOverlayInteraction()
                }
                if (treeScrollIdleTimer.current !== null) clearTimeout(treeScrollIdleTimer.current)
                treeScrollIdleTimer.current = setTimeout(finishTreeScroll, 150)
                rememberViewState(scopeKey, {
                  ...currentViewState.current,
                  scrollTop,
                })
              }}
            >
              {!browsingRoot ? <p className="workspace-explorer__empty">{ui("还没有聊天工作目录，可以输入服务端路径打开文件夹。")}</p> : null}
              {view === 'list' && rootLoading && !directories['.'] ? <div className="workspace-explorer__loading"><LoaderCircle className="spin" size={13} />{ui("读取文件目录…")}</div> : null}
              {error ? <p className="workspace-explorer__error" role="alert">{uiMessage(error)}</p> : null}
              {view === 'grid' ? <>
                {loadingPaths[directoryKey(gridDirectory)] && !gridTree && <div className="workspace-explorer__loading"><LoaderCircle className="spin" size={13} />{ui('读取文件目录…')}</div>}
                {gridTree && <div className="workspace-explorer__grid" aria-label={ui('文件网格')}>{renderGridEntries(gridTree)}</div>}
                {gridTree?.entries.length === 0 && <p className="workspace-explorer__empty">{ui('此文件夹为空')}</p>}
                {gridTree && gridTree.nextOffset !== null && <button className="workspace-explorer__load-more" type="button" disabled={Boolean(loadingPaths[directoryKey(gridDirectory)])} onClick={() => void loadDirectory(gridDirectory, gridTree.nextOffset ?? 0)}>{ui('加载更多')}</button>}
              </> : browsingRoot && directories['.'] ? renderDirectory('', 0) : null}
              {browsingRoot && (view === 'grid' ? gridTree : directories['.'])?.truncated ? <p className="workspace-explorer__hint">{ui("此目录条目较多，可在列表底部继续加载。")}</p> : null}
            </div>
          </div>
          <footer className={`workspace-explorer__footer${uploadProgress ? ' workspace-explorer__footer--uploading' : ''}`} aria-live={uploadProgress ? 'off' : 'polite'} data-tooltip={uploadProgress?.name ?? (uploadNotice ? uiMessage(uploadNotice) : ui('可拖入多个文件夹，或通过上传按钮选择；Ctrl/⌘+V 可粘贴文件'))}>{uploadProgress ? <>
            <div className="workspace-explorer__upload-heading"><span>{ui("上传")} {uploadProgress.completed + 1}/{uploadProgress.total} · {uploadProgress.name}</span><strong>{uploadPercent}%</strong></div>
            <div className="workspace-explorer__upload-detail">{uploadProgress.confirming ? ui('已发送，等待服务器确认…') : uiFormat("已发送 {0} / {1}", sizeLabel(uploadProgress.loaded), sizeLabel(uploadProgress.size))}</div>
            <div className="workspace-explorer__upload-track" role="progressbar" aria-label={uiFormat("{0} 上传进度", uploadProgress.name)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadPercent} aria-valuetext={uploadProgress.confirming ? ui('已发送，等待服务器确认') : uiFormat("已发送 {0} / {1}", sizeLabel(uploadProgress.loaded), sizeLabel(uploadProgress.size))}><span style={{ width: `${uploadPercent}%` }} /></div>
          </> : <><span>{uploadNotice ? uiMessage(uploadNotice) : (workspaceClipboard ? uiFormat("{0} {1} 项 · 在文件夹右键粘贴", workspaceClipboard.mode === 'copy' ? ui('已复制') : ui('已剪切'), workspaceClipboard.paths.length) : ui('可拖入多个文件夹 · 上传按钮可继续添加'))}</span>{uploadFailures.length > 0 ? <button className="workspace-upload-result__reopen" type="button" onClick={() => setUploadFailuresOpen(value => !value)} aria-expanded={uploadFailuresOpen}>{ui(uploadFailuresOpen ? '收起失败详情' : '查看失败原因')}</button> : null}</>}</footer>
        </aside>
      </WorkspaceBrowserPanel>
      {previewPath && previewPortalTarget ? createPortal(
        <ChatOverlayPanel
          layoutKey="file-preview"
          ariaLabel={previewKind === 'image' ? ui('工作区图片预览') : ui('工作区文件预览')}
          backdropLabel={ui("关闭文件预览")}
          ariaModal={mobilePreviewDialog || undefined}
          className="workspace-file-preview-panel"
          closeButtonRef={previewCloseButton}
          onClose={closePreview}
          onEscape={() => {
            if (contextMenu || selectionContextMenu) {
              setContextMenu(null)
              setSelectionContextMenu(null)
              return
            }
            if (previewEditorSearch.current?.close()) return
            closePreview()
          }}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && !event.altKey && (event.ctrlKey || event.metaKey)
              && (event.key.toLowerCase() === 'f' || event.key.toLowerCase() === 'h') && previewEditContent !== null) {
              event.preventDefault()
              event.stopPropagation()
              previewEditorSearch.current?.open(event.key.toLowerCase() === 'h')
              return
            }
            if (!mobilePreviewDialog || event.key !== 'Tab') return
            const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [role="separator"][tabindex="0"]')
            const first = controls.item(0)
            const last = controls.item(controls.length - 1)
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last?.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first?.focus()
            }
          }}
          header={(
            <div className="workspace-file-preview-panel__heading">
              <WorkspaceFileTypeIcon path={previewImage?.path ?? previewFile?.path ?? previewPath} size={19} />
              <span className="workspace-file-preview-panel__heading-copy">
                <span className="workspace-explorer__eyebrow">{previewFile?.readOnly || previewImage?.readOnly ? ui('只读预览') : previewKind === 'image' ? ui('图片预览') : previewEditContent === null ? (previewDiff ? ui('差异预览') : ui('只读预览')) : ui('编辑文件')}</span>
                <strong data-tooltip={previewImage?.path ?? previewFile?.path ?? previewPath}>{(previewImage?.path ?? previewFile?.path ?? previewPath).split(/[\\/]/).at(-1) || previewPath}</strong>
              </span>
            </div>
          )}
          footer={(
            <span className="workspace-file-preview-panel__footer">{previewSaving ? ui('正在保存到本机工作区…') : previewImage ? `${sizeLabel(previewImage.size)} · ${previewImage.mediaType}` : previewEditContent !== null ? (previewDirty ? ui('有未保存修改 · Ctrl/⌘+S 保存') : ui('编辑中 · 未修改')) : previewDiffStats ? uiFormat("新增 {0} 行 · 删除 {1} 行", previewDiffStats.additions, previewDiffStats.deletions) : previewFile ? uiFormat("{0} 行 · UTF-8 文本", previewLines.length) : previewKind === 'image' ? ui('图片预览') : ui('UTF-8 文本')}</span>
          )}
        >
          <section className="workspace-file-preview">
            <div className="workspace-file-preview__toolbar">
              <code data-tooltip={previewImage?.path ?? previewFile?.path ?? previewPath}>{previewImage?.path ?? previewFile?.path ?? previewPath}</code>
              <div>
                {previewEditContent !== null && previewFile ? <button className="workspace-file-preview__copy" type="button" onClick={() => previewEditorSearch.current?.open()} data-tooltip={ui('查找和替换（Ctrl/⌘+F）')} aria-keyshortcuts="Control+f Meta+f"><Search size={13} />{ui('查找')}</button> : null}
                {previewKind !== 'image' && previewEditContent === null ? (
                  <button className="workspace-file-preview__copy" type="button" onClick={beginPreviewEditing} disabled={!previewFile || previewFile.readOnly || previewLoading || previewSaving} data-tooltip={previewFile?.readOnly ? ui('只读预览') : ui('编辑并保存文件')}><Pencil size={13} />{ui("编辑")}</button>
                ) : previewKind !== 'image' ? (
                  <>
                    <button className="workspace-file-preview__copy" type="button" onClick={() => void savePreviewEdits()} disabled={!previewDirty || previewSaving || workspaceReplacing} data-tooltip={ui("保存到本机工作区")}>{previewSaving ? <LoaderCircle className="spin" size={13} /> : <Check size={13} />}{ui("保存")}</button>
                    <button className="workspace-file-preview__copy" type="button" onClick={cancelPreviewEditing} disabled={previewSaving || workspaceReplacing} data-tooltip={ui("取消编辑")}>{ui("取消")}</button>
                  </>
                ) : null}
                {previewKind !== 'image' ? <button className="workspace-file-preview__copy" type="button" onClick={() => void copyPreview()} disabled={!previewFile} data-tooltip={ui("复制文件内容")}><Copy size={13} />{previewCopied ? ui('已复制') : ui('复制')}</button> : null}
                {previewEditContent === null ? <button className="icon-button" type="button" onClick={() => void loadPreview(previewPath, previewCwd, previewDiff ?? undefined, previewKind, previewViewedByCodexThreadId ?? undefined)} disabled={previewLoading || previewSaving} aria-label={previewKind === 'image' ? ui('重新读取图片') : ui('重新读取文件')} data-tooltip={previewKind === 'image' ? ui('重新读取图片') : ui('重新读取文件')}><RefreshCw className={previewLoading ? 'spin' : undefined} size={14} /></button> : null}
              </div>
            </div>
            {previewLoading ? <div className="workspace-explorer__loading"><LoaderCircle className="spin" size={13} />{previewKind === 'image' ? ui('读取图片…') : ui('读取文件内容…')}</div> : null}
            {previewError ? <p className="workspace-explorer__error" role="alert">{uiMessage(previewError)}</p> : null}
            {previewImage ? (
              <div className="workspace-image-preview"><img src={`data:${previewImage.mediaType};base64,${previewImage.data}`} alt={previewImage.path} /></div>
            ) : previewEditContent !== null && previewFile ? (
              <WorkspaceFileEditor
                key={`${previewCwd ?? ''}:${previewFile.path}`}
                path={previewFile.path}
                value={previewEditContent}
                disabled={previewSaving || workspaceReplacing}
                editorRef={previewEditor}
                searchRef={previewEditorSearch}
                onChange={setPreviewEditContent}
                onSave={savePreviewEdits}
                onContextMenu={openSelectionContextMenu}
              />
            ) : previewFile || previewDiffLines ? (
              <pre className="workspace-file-preview__code" data-diff-preview={previewDiffLines ? 'true' : undefined} onContextMenu={openSelectionContextMenu}><code>{previewDiffLines
                ? previewDiffLines.map((diffLine, index) => {
                  const content = diffLine.kind === 'added' || diffLine.kind === 'deleted'
                    ? diffLine.line.slice(1)
                    : diffLine.kind === 'context' && diffLine.line.startsWith(' ')
                      ? diffLine.line.slice(1)
                      : diffLine.line
                  // Historical patches may no longer match the current file.
                  // Reuse its highlighting only when the recorded text agrees.
                  const highlightedLine = diffLine.newLine === null || previewLines[diffLine.newLine - 1] !== content
                    ? undefined : highlightedPreviewLines[diffLine.newLine - 1]
                  return (
                    <span className={`workspace-file-preview__line workspace-file-preview__line--${diffLine.kind}`} data-file-line={diffLine.newLine ?? diffLine.oldLine ?? ''} data-diff-kind={diffLine.kind} key={`diff-${index}`}>
                      <span className="workspace-file-preview__line-number" aria-hidden="true">{diffLine.newLine ?? diffLine.oldLine ?? ''}</span>
                      <span className="workspace-file-preview__line-content syntax-highlighted">{diffLine.kind !== 'deleted' && highlightedLine?.length
                        ? highlightedLine.map((segment, segmentIndex) => <span className={segment.className || undefined} key={segmentIndex}>{segment.text}</span>)
                        : content || ' '}</span>
                    </span>
                  )
                })
                : previewLines.map((line, index) => (
                  <span className="workspace-file-preview__line" data-file-line={index + 1} key={`file-${index}`}><span className="workspace-file-preview__line-number" aria-hidden="true">{index + 1}</span><span className="workspace-file-preview__line-content syntax-highlighted">{highlightedPreviewLines[index]?.length
                    ? highlightedPreviewLines[index].map((segment, segmentIndex) => <span className={segment.className || undefined} key={segmentIndex}>{segment.text}</span>)
                    : line || ' '}</span></span>
                ))}</code></pre>
            ) : null}
          </section>
        </ChatOverlayPanel>,
        previewPortalTarget,
      ) : null}
      {contextMenu && typeof document !== 'undefined' ? createPortal(
        <div ref={contextMenuElement} className={`thread-context-menu workspace-file-context-menu${theme === 'retro' ? ' workspace-file-context-menu--retro' : ''} remote-shell--theme-${theme}${theme === 'light' ? ' workspace-file-context-menu--light' : ''}`} style={{ ...portalThemeStyle, left: contextMenu.x, top: contextMenu.y }} role="menu" tabIndex={-1} onPointerDown={(event) => event.stopPropagation()} onPaste={handleWorkspacePaste}>
          <div className="workspace-file-context-menu__name" data-tooltip={contextMenu.entry.path}>{contextMenu.entry.name}{contextMenu.paths.length > 1 ? uiFormat(" · 已选 {0} 项", contextMenu.paths.length) : ''}</div>
          {contextMenuHasQuickActions && !contextMenu.uploadOnly ? <div className="workspace-file-context-menu__group workspace-file-context-menu__group--primary">
            <span className="workspace-file-context-menu__group-label">{ui("快捷操作")}</span>
            {contextMenuCanBind ? <ShortcutContextMenuButton shortcut={1} disabled={Boolean(bindDirectoryDisabledReason)} data-tooltip={bindDirectoryDisabledReason ? ui(bindDirectoryDisabledReason) : undefined} onClick={() => void bindDirectoryToCurrentThread()}><FolderOpen size={14} />{ui("绑定当前聊天到此目录")}</ShortcutContextMenuButton> : null}
            {contextMenuCanOpenTerminal ? <ShortcutContextMenuButton shortcut={2} onClick={() => { const path = workspaceAbsolutePath(browsingRoot, contextMenu.entry.path); setContextMenu(null); onAddToTerminal(path) }}><TerminalIcon size={14} />{ui("添加到终端")}</ShortcutContextMenuButton> : null}
            {contextMenuCanRunInTerminal ? <ShortcutContextMenuButton shortcut={2} onClick={() => { const path = workspaceAbsolutePath(browsingRoot, contextMenu.entry.path); setContextMenu(null); onRunInTerminal(path) }}><Play size={14} />{ui("终端运行")}</ShortcutContextMenuButton> : null}
            {contextMenuMissingDraftPaths.length > 0 ? <ShortcutContextMenuButton shortcut={3} onClick={() => { setContextMenu(null); onInsertPath(contextMenuMissingDraftPaths.join('\n'), !mobileOpen) }}><EngineBrandIcon engine={engine} size={14} />{ui("加入输入框")}</ShortcutContextMenuButton> : null}
          </div> : null}
          {contextMenuCanCreate && !contextMenu.uploadOnly ? <div className="workspace-file-context-menu__group workspace-file-context-menu__group--create">
            <span className="workspace-file-context-menu__group-label">{ui("新建")}</span>
            <ShortcutContextMenuButton shortcut={4} onClick={() => startWorkspaceCreate('file')}><FilePlus2 size={14} />{ui("新建文件")}</ShortcutContextMenuButton>
            <ShortcutContextMenuButton shortcut={5} onClick={() => startWorkspaceCreate('directory')}><FolderPlus size={14} />{ui("新建文件夹")}</ShortcutContextMenuButton>
          </div> : null}
          {contextMenuHasFileActions ? <div className="workspace-file-context-menu__group workspace-file-context-menu__group--manage">
            {!contextMenu.uploadOnly ? <span className="workspace-file-context-menu__group-label">{ui("文件操作")}</span> : null}
            {contextMenuCanRename ? <ShortcutContextMenuButton shortcut={6} onClick={startWorkspaceRename}><Pencil size={14} />{ui("重命名")}</ShortcutContextMenuButton> : null}
            {contextMenuCanCopy ? <ShortcutContextMenuButton shortcut={7} onClick={() => rememberWorkspaceEntries('copy')}><Copy size={14} />{ui("复制")}{contextMenu.paths.length > 1 ? uiFormat(" {0} 项", contextMenu.paths.length) : ''}</ShortcutContextMenuButton> : null}
            {contextMenuCanCut ? <ShortcutContextMenuButton shortcut={8} onClick={() => rememberWorkspaceEntries('move')}><Scissors size={14} />{ui("剪切")}{contextMenu.paths.length > 1 ? uiFormat(" {0} 项", contextMenu.paths.length) : ''}</ShortcutContextMenuButton> : null}
            {contextMenuCanDownload ? <ShortcutContextMenuButton shortcut={9} onClick={() => void downloadWorkspaceFile()}><Download size={14} />{ui("文件下载")}</ShortcutContextMenuButton> : null}
            {contextMenuCanPaste ? <ShortcutContextMenuButton shortcut={0} onClick={() => void pasteWorkspaceEntries()}><ClipboardPaste size={14} />{ui("粘贴到此处")}</ShortcutContextMenuButton> : null}
            {contextMenuCanUpload ? <ShortcutContextMenuButton shortcut={contextMenu.uploadOnly ? 1 : 9} disabled={Boolean(uploadProgress)} onClick={() => chooseWorkspaceUpload(contextMenu.entry.path)}><Upload size={14} />{ui("上传文件")}</ShortcutContextMenuButton> : null}
            {contextMenuCanUpload ? <button type="button" role="menuitem" data-context-menu-key={contextMenu.uploadOnly ? 2 : undefined} disabled={Boolean(uploadProgress)} onClick={() => chooseWorkspaceUpload(contextMenu.entry.path, true)}><FolderPlus size={14} />{ui('上传文件夹')}{contextMenu.uploadOnly ? <kbd className="context-menu-shortcut" aria-hidden="true">2</kbd> : null}</button> : null}
          </div> : null}
          {contextMenuCanDelete ? <ShortcutContextMenuButton shortcut="Del" className="thread-context-menu__danger workspace-file-context-menu__delete" onClick={startWorkspaceDelete}><Trash2 size={14} />{ui("删除")}{contextMenu.paths.length > 1 ? uiFormat(" {0} 项", contextMenu.paths.length) : ''}</ShortcutContextMenuButton> : null}
        </div>,
        document.body,
      ) : null}
      {mutationDialog && typeof document !== 'undefined' ? createPortal(
        <div className={`thread-rename-backdrop remote-shell--theme-${theme}`} style={portalThemeStyle} role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) closeWorkspaceMutation() }}>
          <form className={`thread-rename-dialog workspace-mutation-dialog${mutationDialog.action === 'delete' ? ' thread-delete-dialog' : ''}`} role="dialog" aria-modal="true" aria-labelledby="workspace-mutation-title" onSubmit={(event) => { void submitWorkspaceMutation(event) }} onPointerDown={(event) => event.stopPropagation()}>
            <div className="thread-rename-dialog__heading">
              {mutationDialog.action === 'delete' ? (
                <>
                  <div className="thread-delete-dialog__title"><AlertTriangle size={18} /><h2 id="workspace-mutation-title">{ui("删除所选内容")}</h2></div>
                  <p>{ui("将永久删除所选内容，非空文件夹也会一并删除。此操作无法恢复。")}</p>
                </>
              ) : (
                <>
                  <h2 id="workspace-mutation-title">{mutationDialog.action === 'rename' ? ui('重命名') : mutationDialog.kind === 'directory' ? ui('新建文件夹') : ui('新建文件')}</h2>
                  <p>{mutationDialog.action === 'rename' ? ui('请输入新的文件或文件夹名称。') : uiFormat("将在 {0} 中创建。", mutationDialog.parentPath || '当前根目录')}</p>
                </>
              )}
            </div>
            {mutationDialog.action === 'delete' ? (
              <div className="thread-delete-dialog__thread" data-tooltip={mutationDialog.paths.join('\n')}>{mutationDialog.paths.length === 1 ? mutationDialog.paths[0] : uiFormat("{0} 等 {1} 项", mutationDialog.paths[0], mutationDialog.paths.length)}</div>
            ) : (
              <>
                <label htmlFor="workspace-mutation-input">{ui("名称")}</label>
                <input
                  id="workspace-mutation-input"
                  type="text"
                  value={mutationDialog.value}
                  maxLength={255}
                  autoComplete="off"
                  autoFocus
                  disabled={mutationSaving}
                  aria-describedby={mutationError ? 'workspace-mutation-error' : undefined}
                  onFocus={(event) => {
                    if (mutationDialog.action !== 'rename') return
                    const dot = event.currentTarget.value.lastIndexOf('.')
                    event.currentTarget.setSelectionRange(0, dot > 0 ? dot : event.currentTarget.value.length)
                  }}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setMutationDialog((current) => current && current.action !== 'delete' ? { ...current, value } : current)
                    setMutationError(null)
                  }}
                />
              </>
            )}
            {mutationError ? <p className="thread-rename-dialog__error" id="workspace-mutation-error" role="alert">{uiMessage(mutationError)}</p> : null}
            <div className={`thread-rename-dialog__actions${mutationDialog.action === 'delete' ? ' thread-delete-dialog__actions' : ''}`}>
              <button type="button" onClick={closeWorkspaceMutation} disabled={mutationSaving}>{ui("取消")}</button>
              <button type="submit" disabled={mutationSaving || (mutationDialog.action !== 'delete' && !mutationDialog.value.trim())}>
                {mutationSaving ? <><LoaderCircle className="spin" size={14} />{ui("处理中")}</> : mutationDialog.action === 'delete' ? <><Trash2 size={14} />{ui("确认删除")}</> : ui('确定')}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      ) : null}
      {selectionContextMenu && typeof document !== 'undefined' ? createPortal(
        <div
          ref={selectionContextMenuElement}
          className={`thread-context-menu workspace-file-context-menu workspace-selection-context-menu remote-shell--theme-${theme}${theme === 'light' ? ' workspace-file-context-menu--light' : ''}`}
          style={{ ...portalThemeStyle, left: selectionContextMenu.x, top: selectionContextMenu.y, maxHeight: selectionContextMenu.mobile ? `${selectionContextMenu.maxHeight}px` : undefined }}
          role="menu"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="workspace-file-context-menu__name" data-tooltip={selectionContextMenu.path}>{selectionContextMenu.path} {ui("· 第")} {selectionContextMenu.startLine}{selectionContextMenu.endLine !== selectionContextMenu.startLine ? `–${selectionContextMenu.endLine}` : ''} {ui("行")}</div>
          <textarea
            className="workspace-selection-context-menu__note"
            aria-label={ui("选区备注")}
            placeholder={ui("写下这段代码需要修改什么…（可选）")}
            value={selectionContextMenu.note}
            onChange={(event) => {
              const note = event.currentTarget.value
              setSelectionContextMenu((current) => current ? { ...current, note } : current)
            }}
          />
          <button type="button" role="menuitem" onClick={addSelectedCodeAsDocument}><FileText size={14} />{ui("添加到对话")}</button>
        </div>,
        document.body,
      ) : null}
    </>
  )
})
