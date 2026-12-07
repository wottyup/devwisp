import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ClipboardPaste, Copy, CornerDownLeft, Delete, Eraser, LoaderCircle, RotateCw, Terminal as TerminalIcon, TextSelect } from './common/Icons'
import { memo, useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { copyTextToClipboard, readTextFromClipboard } from '../lib/clipboard'
import { devwispClient } from '../lib/devwispClient'
import { installTerminalMouseSelection } from '../lib/terminalMouseSelection'
import { restoreTerminalTouchSelection, terminalTouchSelectionRects, type TerminalTouchSelection } from '../lib/terminalTouchSelection'
import { terminalChangeDirectoryCommand, terminalRunScriptCommand } from '../lib/terminalPathCommand'
import { forgetTerminalScreen, readTerminalScreen, rememberTerminalScreen } from '../lib/terminalScreenMemory'
import { ChatOverlayPanel } from './ChatOverlayPanel'
import '@xterm/xterm/css/xterm.css'

const terminalControlKeys = [
  { get label() { return ui('向左') }, code: 'D', icon: ArrowLeft },
  { get label() { return ui('向上') }, code: 'A', icon: ArrowUp },
  { get label() { return ui('向下') }, code: 'B', icon: ArrowDown },
  { get label() { return ui('向右') }, code: 'C', icon: ArrowRight },
  { get label() { return ui('退格') }, code: 'Backspace', icon: Delete },
] as const
type TerminalControlCode = (typeof terminalControlKeys)[number]['code']
type TerminalModifier = 'ctrl' | 'alt'

interface TerminalDialogProps {
  token: string
  engine: 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity'
  visible: boolean
  threadId?: string
  cwd?: string
  directoryRequest: { id: number; path: string } | null
  onDirectoryRequestConsumed: (id: number) => void
  runRequest: { id: number; path: string } | null
  onRunRequestConsumed: (id: number) => void
  commandRequest?: { id: number; command: string } | null
  onCommandRequestConsumed?: (id: number) => void
  showCloseButton?: boolean
  onClose: () => void
  onInsertText: (value: string) => void
}

type TerminalStatus = 'connecting' | 'connected' | 'disconnected' | 'exited'

interface ContextMenuState {
  x: number
  y: number
  text: string
}

interface TerminalActions {
  clear: () => void
  focus: () => void
  paste: (value: string) => void
  selectAll: () => string
}

function applyTerminalModifier(data: string, modifier: TerminalModifier | null) {
  if (!modifier || !data) return data

  const cursorMatch = /^\x1b(?:\[|O)([ABCD])$/u.exec(data)
  if (cursorMatch) return `\x1b[1;${modifier === 'ctrl' ? '5' : '3'}${cursorMatch[1]}`

  if (modifier === 'alt') return `\x1b${data}`
  if (data.length !== 1) return data

  const code = data.toUpperCase().charCodeAt(0)
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64)
  if (data === '?') return '\x7f'
  return data
}

function selectTerminalTextAt(terminal: Terminal, xtermScreen: HTMLElement, clientX: number, clientY: number) {
  const bounds = xtermScreen.getBoundingClientRect()
  if (bounds.width <= 0 || bounds.height <= 0 || terminal.cols <= 0 || terminal.rows <= 0) return false

  const column = Math.min(terminal.cols - 1, Math.max(0, Math.floor(((clientX - bounds.left) / bounds.width) * terminal.cols)))
  const visibleRow = Math.min(terminal.rows - 1, Math.max(0, Math.floor(((clientY - bounds.top) / bounds.height) * terminal.rows)))
  const row = terminal.buffer.active.viewportY + visibleRow
  const line = terminal.buffer.active.getLine(row)
  if (!line) return false

  let startColumn = column
  let cell = line.getCell(startColumn)
  if (cell?.getWidth() === 0 && startColumn > 0) {
    startColumn -= 1
    cell = line.getCell(startColumn)
  }
  const characters = cell?.getChars() ?? ''
  if (!characters) return false

  if (/^\s+$/u.test(characters)) {
    terminal.selectLines(row, row)
    return terminal.hasSelection()
  }

  const separators = terminal.options.wordSeparator ?? ''
  const isSeparator = (value: string) => !value || Array.from(value).some((character) => separators.includes(character))
  if (isSeparator(characters)) {
    terminal.select(startColumn, row, Math.max(1, cell?.getWidth() ?? 1))
    return terminal.hasSelection()
  }

  let endColumn = startColumn + Math.max(1, cell?.getWidth() ?? 1)
  while (startColumn > 0) {
    let previousColumn = startColumn - 1
    let previousCell = line.getCell(previousColumn)
    if (previousCell?.getWidth() === 0 && previousColumn > 0) {
      previousColumn -= 1
      previousCell = line.getCell(previousColumn)
    }
    const previousCharacters = previousCell?.getChars() ?? ''
    if (isSeparator(previousCharacters)) break
    startColumn = previousColumn
  }
  while (endColumn < terminal.cols) {
    const nextCell = line.getCell(endColumn)
    const nextCharacters = nextCell?.getChars() ?? ''
    if (isSeparator(nextCharacters)) break
    endColumn += Math.max(1, nextCell?.getWidth() ?? 1)
  }
  terminal.select(startColumn, row, Math.max(1, endColumn - startColumn))
  return terminal.hasSelection()
}

function terminalScreenText(terminal: Terminal): string {
  const buffer = terminal.buffer.active
  const lines: string[] = []
  for (let index = Math.max(0, buffer.length - 2_000); index < buffer.length; index += 1) {
    const line = buffer.getLine(index)
    if (!line) continue
    const text = line.translateToString(true)
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
    else lines.push(text)
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.join('\r\n').slice(-500_000)
}

export const TerminalDialog = memo(function TerminalDialog({ token, engine, visible, threadId, cwd, directoryRequest, onDirectoryRequestConsumed, runRequest, onRunRequestConsumed, commandRequest, onCommandRequestConsumed, showCloseButton = false, onClose, onInsertText }: TerminalDialogProps) {
  useUiLanguage()
  const screen = useRef<HTMLDivElement>(null)
  const [screenContainer, setScreenContainer] = useState<HTMLDivElement | null>(null)
  const attachScreen = useCallback((container: HTMLDivElement | null) => {
    screen.current = container
    setScreenContainer(container)
  }, [])
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const updateVisibility = useRef<(open: boolean) => void>(() => {})
  const [status, setStatus] = useState<TerminalStatus>('connecting')
  const [handoffAvailable, setHandoffAvailable] = useState(false)
  const [handoffSupported, setHandoffSupported] = useState(false)
  const [handoffStatusLoaded, setHandoffStatusLoaded] = useState(false)
  const [handoffUnavailableReason, setHandoffUnavailableReason] = useState('')
  const [handoffEnabled, setHandoffEnabled] = useState(false)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [handoffError, setHandoffError] = useState('')
  const [shellName, setShellName] = useState('')
  const [workingDirectory, setWorkingDirectory] = useState(cwd ?? '')
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [activeModifier, setActiveModifier] = useState<TerminalModifier | null>(null)
  const [manualPasteOpen, setManualPasteOpen] = useState(false)
  const [manualPasteText, setManualPasteText] = useState('')
  const [desktopPasteHintVisible, setDesktopPasteHintVisible] = useState(false)
  const [runError, setRunError] = useState('')
  const [connectionRound, setConnectionRound] = useState(0)
  const handledDirectoryRequestId = useRef<number | null>(null)
  const handledRunRequestId = useRef<number | null>(null)
  const activeModifierRef = useRef<TerminalModifier | null>(null)
  const desktopPasteHintTimer = useRef<number | undefined>(undefined)
  const terminalActions = useRef<TerminalActions>({
    clear: () => {},
    focus: () => {},
    paste: () => {},
    selectAll: () => '',
  })

  useEffect(() => {
    setHandoffStatusLoaded(false)
    setHandoffSupported(false)
    setHandoffEnabled(false)
    setHandoffError('')
  }, [threadId])

  useEffect(() => {
    if (!threadId) {
      return
    }
    if (!visible) return
    let cancelled = false
    const refresh = () => {
      void devwispClient.terminalHandoffStatus(token, threadId).then((result) => {
        if (cancelled || handoffBusy) return
        setHandoffSupported(result.supported)
        setHandoffStatusLoaded(true)
        setHandoffUnavailableReason(result.reason ?? '')
        setHandoffEnabled(result.enabled)
        setHandoffError(result.supported ? result.reason ?? '' : '')
      }).catch((reason: unknown) => {
        if (!cancelled) setHandoffError(reason instanceof Error ? reason.message : '无法查询终端接管状态')
      })
    }
    refresh()
    const timer = window.setInterval(refresh, 10_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [handoffBusy, threadId, token, visible])

  async function toggleHandoff() {
    if (!threadId || handoffBusy) return
    setHandoffBusy(true)
    setHandoffError('')
    try {
      const result = await devwispClient.setTerminalHandoff(token, threadId, !handoffEnabled)
      setHandoffEnabled(result.enabled)
      setHandoffSupported(result.supported)
      setHandoffError(result.supported ? result.reason ?? '' : '')
    } catch (reason) {
      setHandoffError(reason instanceof Error ? reason.message : '切换终端接管失败')
    } finally {
      setHandoffBusy(false)
    }
  }
  const sendTerminalInput = useRef<(data: string) => void>(() => {})
  const sendControlInput = useRef<(code: TerminalControlCode) => void>(() => {})
  const controlRepeatDelay = useRef<number | undefined>(undefined)
  const controlRepeatInterval = useRef<number | undefined>(undefined)
  const controlPointer = useRef<number | null>(null)

  const resetModifier = () => {
    activeModifierRef.current = null
    setActiveModifier(null)
  }

  const toggleModifier = (modifier: TerminalModifier) => {
    const nextModifier = activeModifierRef.current === modifier ? null : modifier
    activeModifierRef.current = nextModifier
    setActiveModifier(nextModifier)
    terminalActions.current.focus()
  }

  const sendQuickInput = (data: string) => {
    sendTerminalInput.current(data)
  }

  const pasteIntoTerminal = async () => {
    setContextMenu(null)
    const value = await readTextFromClipboard()
    if (value === null) {
      if (window.matchMedia('(pointer: coarse)').matches) {
        setManualPasteText('')
        setManualPasteOpen(true)
      } else {
        terminalActions.current.focus()
        setDesktopPasteHintVisible(true)
        if (desktopPasteHintTimer.current !== undefined) window.clearTimeout(desktopPasteHintTimer.current)
        desktopPasteHintTimer.current = window.setTimeout(() => {
          setDesktopPasteHintVisible(false)
          desktopPasteHintTimer.current = undefined
        }, 3_500)
      }
      return
    }
    setDesktopPasteHintVisible(false)
    if (desktopPasteHintTimer.current !== undefined) window.clearTimeout(desktopPasteHintTimer.current)
    desktopPasteHintTimer.current = undefined
    if (value) terminalActions.current.paste(value)
    terminalActions.current.focus()
  }

  const submitManualPaste = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (manualPasteText) terminalActions.current.paste(manualPasteText)
    setManualPasteOpen(false)
    setManualPasteText('')
    window.requestAnimationFrame(() => terminalActions.current.focus())
  }

  const reconnect = () => {
    stopControlRepeat()
    resetModifier()
    setContextMenu(null)
    setManualPasteOpen(false)
    setStatus('connecting')
    setConnectionRound((value) => value + 1)
  }

  const stopControlRepeat = () => {
    if (controlRepeatDelay.current !== undefined) window.clearTimeout(controlRepeatDelay.current)
    if (controlRepeatInterval.current !== undefined) window.clearInterval(controlRepeatInterval.current)
    controlRepeatDelay.current = undefined
    controlRepeatInterval.current = undefined
    controlPointer.current = null
  }

  const beginControlRepeat = (event: ReactPointerEvent<HTMLButtonElement>, code: TerminalControlCode) => {
    event.preventDefault()
    event.stopPropagation()
    stopControlRepeat()
    const pointerId = event.pointerId
    controlPointer.current = pointerId
    event.currentTarget.setPointerCapture(pointerId)
    sendControlInput.current(code)
    controlRepeatDelay.current = window.setTimeout(() => {
      controlRepeatDelay.current = undefined
      if (controlPointer.current !== pointerId) return
      controlRepeatInterval.current = window.setInterval(() => sendControlInput.current(code), 80)
    }, 360)
  }

  const endControlRepeat = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (controlPointer.current !== event.pointerId) return
    stopControlRepeat()
  }

  useEffect(() => {
    // The drawer portal can attach its content after this component mounts.
    // Initialize when its actual screen arrives, and dispose if it is replaced.
    const container = screenContainer
    if (!container) return

    setStatus('connecting')
    setWorkingDirectory(cwd ?? '')
    activeModifierRef.current = null
    setActiveModifier(null)
    const readFontSize = () => {
      const fontSize = Number.parseFloat(window.getComputedStyle(container).fontSize)
      return Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14
    }

    const terminal = new Terminal({
      allowProposedApi: false,
      cursorBlink: true,
      convertEol: false,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: readFontSize(),
      lineHeight: 1.2,
      scrollback: 5_000,
      theme: {
        background: '#111317',
        foreground: '#e3e6ed',
        cursor: '#b7c4ff',
        selectionBackground: 'rgba(130, 151, 225, .42)',
        black: '#1c1f26',
        red: '#e06c75',
        green: '#98c379',
        yellow: '#e5c07b',
        blue: '#61afef',
        magenta: '#c678dd',
        cyan: '#56b6c2',
        white: '#abb2bf',
        brightBlack: '#5c6370',
        brightRed: '#e06c75',
        brightGreen: '#98c379',
        brightYellow: '#e5c07b',
        brightBlue: '#61afef',
        brightMagenta: '#c678dd',
        brightCyan: '#56b6c2',
        brightWhite: '#ffffff',
      },
    })
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.open(container)
    const previousScreen = threadId ? readTerminalScreen(threadId) : null
    if (previousScreen) terminal.write(`${previousScreen}\r\n`)

    const socketUrl = new URL('/api/v1/codex/terminal', window.location.origin)
    socketUrl.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(socketUrl)
    socket.binaryType = 'arraybuffer'
    let ready = false
    let exited = false
    let disposed = false
    let receivedLiveOutput = false
    let snapshotTimer = 0
    let reconnectRequested = false
    let autoReconnectAllowed = true
    let fitFrame = 0
    let lastTerminalSelection: TerminalTouchSelection | null = null
    let retainedTouchSelection: TerminalTouchSelection | null = null
    let retainedTouchLines: { row: number; start: number; end: number; text: string }[] = []
    let touchStart: { x: number; y: number } | null = null
    let longPressTimer = 0
    let longPressSelection: TerminalTouchSelection | null = null
    let ignoreSyntheticMouseUntil = 0
    let overlayGeometry = ''
    const xtermScreen = container.querySelector<HTMLElement>('.xterm-screen')
    const selectionOverlay = document.createElement('div')
    selectionOverlay.className = 'terminal-touch-selection-overlay'
    selectionOverlay.setAttribute('aria-hidden', 'true')
    xtermScreen?.append(selectionOverlay)
    const pendingInput: string[] = []
    const send = (message: Record<string, unknown>) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    }
    const cacheTerminalSelection = (point?: { x: number; y: number }) => {
      const text = terminal.getSelection()
      const range = terminal.getSelectionPosition()
      if (!text || !range) return null
      const selection = { point, text, range }
      lastTerminalSelection = selection
      return selection
    }
    const clearSelectionSnapshot = () => {
      retainedTouchSelection = null
      retainedTouchLines = []
      lastTerminalSelection = null
      overlayGeometry = ''
      selectionOverlay.replaceChildren()
    }
    const drawTouchSelection = () => {
      if (!retainedTouchSelection || !xtermScreen) return
      if (retainedTouchLines.some(({ row, start, end, text }) => terminal.buffer.active.getLine(row)?.translateToString(false, start, end) !== text)) {
        clearSelectionSnapshot()
        return
      }
      const bounds = xtermScreen.getBoundingClientRect()
      const viewport = {
        cols: terminal.cols,
        rows: terminal.rows,
        viewportY: terminal.buffer.active.viewportY,
        width: bounds.width,
        height: bounds.height,
      }
      const geometry = `${viewport.cols}:${viewport.rows}:${viewport.viewportY}:${viewport.width}:${viewport.height}:${retainedTouchSelection.range.start.x}:${retainedTouchSelection.range.start.y}:${retainedTouchSelection.range.end.x}:${retainedTouchSelection.range.end.y}`
      if (geometry === overlayGeometry) return
      overlayGeometry = geometry
      selectionOverlay.replaceChildren(...terminalTouchSelectionRects(retainedTouchSelection, viewport).map((rectangle) => {
        const highlight = document.createElement('span')
        highlight.style.left = `${rectangle.left}px`
        highlight.style.top = `${rectangle.top}px`
        highlight.style.width = `${rectangle.width}px`
        highlight.style.height = `${rectangle.height}px`
        return highlight
      }))
    }
    const retainTouchSelection = (selection: TerminalTouchSelection) => {
      retainedTouchSelection = selection
      lastTerminalSelection = selection
      retainedTouchLines = [...new Set([selection.range.start.y, selection.range.end.y])].flatMap((row) => {
        const start = row === selection.range.start.y ? selection.range.start.x : 0
        const end = row === selection.range.end.y ? selection.range.end.x : terminal.cols
        if (end <= start) return []
        const text = terminal.buffer.active.getLine(row)?.translateToString(false, start, end)
        return text === undefined ? [] : [{ row, start, end, text }]
      })
      overlayGeometry = ''
      drawTouchSelection()
      // The browser may clear xterm's own range on release. The independent overlay now owns the highlight.
      terminal.clearSelection()
    }

    const fitAndResize = () => {
      if (disposed || container.clientWidth === 0 || container.clientHeight === 0) return
      try {
        fitAddon.fit()
        if (ready) send({ type: 'resize', columns: terminal.cols, rows: terminal.rows })
      } catch {
        // The dialog can briefly have no measurable size while the pane is switching.
      }
    }
    const scheduleFit = () => {
      window.cancelAnimationFrame(fitFrame)
      fitFrame = window.requestAnimationFrame(fitAndResize)
    }
    updateVisibility.current = (open) => {
      if (!open) {
        terminal.blur()
        stopControlRepeat()
        setContextMenu(null)
        return
      }
      scheduleFit()
      window.requestAnimationFrame(() => {
        if (!disposed) terminal.refresh(0, terminal.rows - 1)
      })
      if (!window.matchMedia('(pointer: coarse)').matches) terminal.focus()
    }
    const saveScreen = () => {
      if (threadId && !exited && receivedLiveOutput) rememberTerminalScreen(threadId, terminalScreenText(terminal))
    }
    const writeOutput = (data: Uint8Array) => {
      if (disposed) return
      receivedLiveOutput = true
      terminal.write(data, () => {
        if (disposed || exited || !threadId) return
        if (snapshotTimer) window.clearTimeout(snapshotTimer)
        snapshotTimer = window.setTimeout(() => {
          snapshotTimer = 0
          saveScreen()
        }, 1_500)
      })
    }
    const refreshVisibleScreen = () => {
      if (disposed || document.visibilityState === 'hidden') return
      scheduleFit()
      window.requestAnimationFrame(() => {
        if (disposed) return
        terminal.refresh(0, terminal.rows - 1)
        if (!exited && autoReconnectAllowed && !reconnectRequested && socket.readyState >= WebSocket.CLOSING) {
          reconnectRequested = true
          setConnectionRound((value) => value + 1)
        }
      })
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') saveScreen()
      else refreshVisibleScreen()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pagehide', saveScreen)
    window.addEventListener('pageshow', refreshVisibleScreen)
    const updateFontSize = () => {
      const fontSize = readFontSize()
      if (terminal.options.fontSize === fontSize) return
      terminal.options.fontSize = fontSize
      scheduleFit()
    }
    const appRoot = container.closest('.app-root')
    const fontPreferenceObserver = typeof MutationObserver === 'undefined' || !appRoot
      ? null
      : new MutationObserver(updateFontSize)
    if (fontPreferenceObserver && appRoot) {
      fontPreferenceObserver.observe(appRoot, { attributes: true, attributeFilter: ['style'] })
    }
    window.addEventListener('resize', updateFontSize)
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
        updateFontSize()
        scheduleFit()
      })
    resizeObserver?.observe(container)

    const sendInput = (data: string) => {
      if (!ready) {
        pendingInput.push(data)
        return
      }
      send({ type: 'input', data })
    }
    const dispatchInput = (data: string) => {
      if (!visibleRef.current) return
      clearSelectionSnapshot()
      const modifier = activeModifierRef.current
      sendInput(applyTerminalModifier(data, modifier))
      if (modifier) resetModifier()
    }
    sendTerminalInput.current = dispatchInput
    terminalActions.current = {
      clear: () => {
        if (!visibleRef.current) return
        clearSelectionSnapshot()
        terminal.clear()
        terminal.focus()
      },
      focus: () => { if (visibleRef.current) terminal.focus() },
      paste: (value) => {
        if (!visibleRef.current) return
        clearSelectionSnapshot()
        terminal.paste(value)
      },
      selectAll: () => {
        clearSelectionSnapshot()
        terminal.selectAll()
        return terminal.getSelection()
      },
    }
    const dataSubscription = terminal.onData(dispatchInput)
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || (!event.ctrlKey && !event.metaKey) || event.altKey) return true

      const key = event.key.toLowerCase()
      if (key === 'c' && (retainedTouchSelection || terminal.hasSelection())) {
        const selection = retainedTouchSelection?.text ?? terminal.getSelection()
        if (!selection) return true
        event.preventDefault()
        event.stopPropagation()
        void copyTextToClipboard(selection).finally(() => terminal.focus())
        return false
      }

      if (key === 'v') {
        // Let the browser dispatch its native paste event to xterm's clipboard handler.
        return false
      }

      return true
    })
    sendControlInput.current = (code) => {
      if (code === 'Backspace') {
        dispatchInput('\x7f')
        return
      }
      const cursorPrefix = terminal.modes.applicationCursorKeysMode ? 'O' : '['
      dispatchInput(`\x1b${cursorPrefix}${code}`)
    }
    const selectionSubscription = terminal.onSelectionChange(() => {
      cacheTerminalSelection()
    })
    const renderSubscription = terminal.onRender(drawTouchSelection)
    const scrollSubscription = terminal.onScroll(drawTouchSelection)
    const resizeSubscription = terminal.onResize(drawTouchSelection)
    const showContextMenu = (clientX: number, clientY: number, selectedText = terminal.getSelection()) => {
      const menuHost = container.parentElement ?? container
      const bounds = menuHost.getBoundingClientRect()
      setContextMenu({
        x: Math.min(Math.max(8, clientX - bounds.left), Math.max(8, bounds.width - 200)),
        y: Math.min(Math.max(8, clientY - bounds.top), Math.max(8, bounds.height - 190)),
        text: selectedText,
      })
      return true
    }
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (touchStart && !longPressSelection && !retainedTouchSelection && xtermScreen) {
        if (selectTerminalTextAt(terminal, xtermScreen, touchStart.x, touchStart.y)) {
          longPressSelection = cacheTerminalSelection(touchStart)
          if (longPressTimer) window.clearTimeout(longPressTimer)
          longPressTimer = 0
        }
      }
      const selection = retainedTouchSelection ?? longPressSelection ?? cacheTerminalSelection() ?? lastTerminalSelection
      if (selection) {
        if (touchStart) retainTouchSelection(selection)
        else if (!retainedTouchSelection) restoreTerminalTouchSelection(terminal, selection)
        showContextMenu(event.clientX, event.clientY, selection.text)
        return
      }
      showContextMenu(event.clientX, event.clientY)
    }
    container.addEventListener('contextmenu', handleContextMenu, true)
    const handleMouseDown = (event: MouseEvent) => {
      // Our context menu owns right clicks. Reporting the preceding button-down
      // to tmux would clear xterm's selection before contextmenu can read it.
      if (event.button === 2) {
        cacheTerminalSelection()
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (event.button !== 0) return
      if (Date.now() < ignoreSyntheticMouseUntil) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      clearSelectionSnapshot()
    }
    const blockSyntheticMouse = (event: MouseEvent) => {
      if (event.button !== 0 || Date.now() >= ignoreSyntheticMouseUntil) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    container.addEventListener('mousedown', handleMouseDown, true)
    container.addEventListener('mouseup', blockSyntheticMouse, true)
    container.addEventListener('click', blockSyntheticMouse, true)
    const disposeMouseSelection = xtermScreen
      ? installTerminalMouseSelection(terminal, container, xtermScreen, {
          selectWordAt: (clientX, clientY) => selectTerminalTextAt(terminal, xtermScreen, clientX, clientY),
          onSelectionEnd: () => { cacheTerminalSelection() },
        })
      : () => {}

    const clearLongPress = () => {
      if (longPressTimer) window.clearTimeout(longPressTimer)
      longPressTimer = 0
      touchStart = null
      longPressSelection = null
    }
    const handleTouchStart = (event: TouchEvent) => {
      clearSelectionSnapshot()
      terminal.clearSelection()
      if (event.touches.length !== 1) {
        clearLongPress()
        return
      }
      clearLongPress()
      setContextMenu(null)
      const touch = event.touches[0]
      const point = { x: touch.clientX, y: touch.clientY }
      touchStart = point
      longPressTimer = window.setTimeout(() => {
        longPressTimer = 0
        if (touchStart && xtermScreen && selectTerminalTextAt(terminal, xtermScreen, point.x, point.y)) {
          longPressSelection = cacheTerminalSelection(point)
        }
      }, 500)
    }
    const handleTouchMove = (event: TouchEvent) => {
      if (!touchStart || !longPressTimer) return
      const touch = event.touches[0]
      if (!touch || Math.hypot(touch.clientX - touchStart.x, touch.clientY - touchStart.y) > 12) clearLongPress()
    }
    const handleTouchEnd = () => {
      if (longPressTimer) window.clearTimeout(longPressTimer)
      longPressTimer = 0
      touchStart = null
      const selection = longPressSelection ?? retainedTouchSelection ?? cacheTerminalSelection() ?? lastTerminalSelection
      longPressSelection = null
      if (selection) {
        ignoreSyntheticMouseUntil = Date.now() + 1_000
        retainTouchSelection(selection)
      }
    }
    const handleMouseUp = (event: MouseEvent) => {
      if (event.button !== 0) return
      cacheTerminalSelection()
    }
    const handleTouchCancel = () => {
      const selection = longPressSelection ?? retainedTouchSelection ?? cacheTerminalSelection() ?? lastTerminalSelection
      clearLongPress()
      if (selection) {
        ignoreSyntheticMouseUntil = Date.now() + 1_000
        retainTouchSelection(selection)
      } else clearSelectionSnapshot()
    }
    container.addEventListener('touchstart', handleTouchStart, { passive: true })
    container.addEventListener('touchmove', handleTouchMove, { passive: true })
    container.addEventListener('touchend', handleTouchEnd, { passive: true })
    container.addEventListener('touchcancel', handleTouchCancel, { passive: true })
    container.addEventListener('mouseup', handleMouseUp)

    socket.addEventListener('open', () => {
      fitAndResize()
      send({ type: 'terminal.connect', token, threadId, cwd, columns: terminal.cols, rows: terminal.rows })
    })
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') {
        if (event.data instanceof ArrayBuffer) writeOutput(new Uint8Array(event.data))
        else if (event.data instanceof Blob) void event.data.arrayBuffer().then((data) => writeOutput(new Uint8Array(data)))
        return
      }
      let payload: { type?: string; cwd?: string; shell?: string; persistent?: boolean; handoffAvailable?: boolean; message?: string }
      try {
        payload = JSON.parse(event.data) as typeof payload
      } catch {
        return
      }
      if (payload.type === 'ready') {
        ready = true
        setStatus('connected')
        setHandoffAvailable(payload.handoffAvailable ?? payload.persistent === true)
        setShellName(payload.shell ?? '')
        if (payload.cwd) setWorkingDirectory(payload.cwd)
        for (const data of pendingInput.splice(0)) send({ type: 'input', data })
        fitAndResize()
      } else if (payload.type === 'error') {
        ready = false
        autoReconnectAllowed = false
        stopControlRepeat()
        resetModifier()
        setStatus('disconnected')
        terminal.writeln(`\r\n\x1b[31m${payload.message || '无法启动终端。'}\x1b[0m`)
      } else if (payload.type === 'exit') {
        ready = false
        exited = true
        if (threadId) forgetTerminalScreen(threadId)
        if (snapshotTimer) window.clearTimeout(snapshotTimer)
        snapshotTimer = 0
        stopControlRepeat()
        resetModifier()
        setStatus('exited')
        setHandoffEnabled(false)
        terminal.writeln('\r\n\x1b[90m[终端会话已结束]\x1b[0m')
      }
    })
    socket.addEventListener('close', () => {
      if (!disposed && !exited) {
        ready = false
        stopControlRepeat()
        resetModifier()
        setStatus('disconnected')
      }
    })
    socket.addEventListener('error', () => {
      if (!disposed) {
        ready = false
        stopControlRepeat()
        resetModifier()
        setStatus('disconnected')
      }
    })

    if (visible && !window.matchMedia('(pointer: coarse)').matches) terminal.focus()
    fitFrame = window.requestAnimationFrame(fitAndResize)

    return () => {
      saveScreen()
      disposed = true
      if (snapshotTimer) window.clearTimeout(snapshotTimer)
      window.cancelAnimationFrame(fitFrame)
      window.removeEventListener('resize', updateFontSize)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('pagehide', saveScreen)
      window.removeEventListener('pageshow', refreshVisibleScreen)
      fontPreferenceObserver?.disconnect()
      resizeObserver?.disconnect()
      container.removeEventListener('contextmenu', handleContextMenu, true)
      container.removeEventListener('mousedown', handleMouseDown, true)
      container.removeEventListener('mouseup', blockSyntheticMouse, true)
      container.removeEventListener('click', blockSyntheticMouse, true)
      disposeMouseSelection()
      container.removeEventListener('touchstart', handleTouchStart)
      container.removeEventListener('touchmove', handleTouchMove)
      container.removeEventListener('touchend', handleTouchEnd)
      container.removeEventListener('touchcancel', handleTouchCancel)
      container.removeEventListener('mouseup', handleMouseUp)
      clearSelectionSnapshot()
      selectionOverlay.remove()
      clearLongPress()
      stopControlRepeat()
      if (desktopPasteHintTimer.current !== undefined) window.clearTimeout(desktopPasteHintTimer.current)
      desktopPasteHintTimer.current = undefined
      activeModifierRef.current = null
      updateVisibility.current = () => {}
      sendTerminalInput.current = () => {}
      sendControlInput.current = () => {}
      terminalActions.current = {
        clear: () => {},
        focus: () => {},
        paste: () => {},
        selectAll: () => '',
      }
      dataSubscription.dispose()
      selectionSubscription.dispose()
      renderSubscription.dispose()
      scrollSubscription.dispose()
      resizeSubscription.dispose()
      send({ type: 'close' })
      socket.close()
      terminal.dispose()
    }
    // cwd is the starting directory for this terminal instance. A later
    // workspace metadata refresh must not destroy its live screen or shell.
  }, [connectionRound, screenContainer, threadId, token])

  useEffect(() => {
    updateVisibility.current(visible)
  }, [visible])

  useEffect(() => {
    if (status !== 'connected' || !shellName || !directoryRequest || handledDirectoryRequestId.current === directoryRequest.id) return
    handledDirectoryRequestId.current = directoryRequest.id
    terminalActions.current.paste(terminalChangeDirectoryCommand(shellName, directoryRequest.path))
    terminalActions.current.focus()
    onDirectoryRequestConsumed(directoryRequest.id)
  }, [directoryRequest, onDirectoryRequestConsumed, shellName, status])

  useEffect(() => {
    if (status !== 'connected' || !shellName || !runRequest || handledRunRequestId.current === runRequest.id) return
    handledRunRequestId.current = runRequest.id
    const command = terminalRunScriptCommand(shellName, runRequest.path)
    if (command) {
      setRunError('')
      sendTerminalInput.current(`${command}\r`)
      terminalActions.current.focus()
    } else {
      setRunError('当前终端无法安全运行这个脚本路径。')
    }
    onRunRequestConsumed(runRequest.id)
  }, [onRunRequestConsumed, runRequest, shellName, status])

  const handledCommandRequest = useRef<number | null>(null)
  useEffect(() => {
    if (status !== 'connected' || !shellName || !commandRequest || handledCommandRequest.current === commandRequest.id) return
    handledCommandRequest.current = commandRequest.id
    sendTerminalInput.current(`${commandRequest.command}\r`)
    terminalActions.current.focus()
    onCommandRequestConsumed?.(commandRequest.id)
  }, [commandRequest, onCommandRequestConsumed, shellName, status])

  const statusLabel = ui({
    connecting: '正在启动',
    connected: '已连接',
    disconnected: '连接断开',
    exited: '已结束',
  }[status])

  return (
    <ChatOverlayPanel
      layoutKey="terminal"
      ariaLabel={ui("本机终端")}
      backdropLabel={ui("关闭本机终端")}
      onClose={onClose}
      hidden={!visible}
      showCloseButton={showCloseButton}
      className="terminal-dialog"
      onPanelPointerDown={(event) => {
        if (!(event.target as HTMLElement).closest('.terminal-context-menu')) setContextMenu(null)
      }}
      footer={(
        <div className="terminal-dialog__navigation" role="group" aria-label={ui("终端快捷键")}>
          <div className="terminal-dialog__navigation-row terminal-dialog__navigation-row--primary">
            <button
              className="terminal-dialog__navigation-button"
              type="button"
              disabled={status !== 'connected'}
              onPointerDown={(event) => {
                event.preventDefault()
                sendQuickInput('\x1b')
              }}
              onClick={(event) => { if (event.detail === 0) sendQuickInput('\x1b') }}
            >
              Esc
            </button>
            <button
              className="terminal-dialog__navigation-button"
              type="button"
              disabled={status !== 'connected'}
              onPointerDown={(event) => {
                event.preventDefault()
                sendQuickInput('\t')
              }}
              onClick={(event) => { if (event.detail === 0) sendQuickInput('\t') }}
            >
              Tab
            </button>
            {(['ctrl', 'alt'] as const).map((modifier) => (
              <button
                className="terminal-dialog__navigation-button"
                type="button"
                key={modifier}
                disabled={status !== 'connected'}
                aria-pressed={activeModifier === modifier}
                onPointerDown={(event) => {
                  event.preventDefault()
                  toggleModifier(modifier)
                }}
                onClick={(event) => { if (event.detail === 0) toggleModifier(modifier) }}
              >
                {modifier === 'ctrl' ? 'Ctrl' : 'Alt'}
              </button>
            ))}
            <button
              className="terminal-dialog__navigation-button"
              type="button"
              disabled={status !== 'connected'}
              aria-label={ui("粘贴到终端")}
              data-tooltip={ui("粘贴到终端")}
              onPointerDown={(event) => {
                event.preventDefault()
                void pasteIntoTerminal()
              }}
              onClick={(event) => { if (event.detail === 0) void pasteIntoTerminal() }}
            >
              <ClipboardPaste size={17} aria-hidden="true" />
            </button>
            <button
              className="terminal-dialog__navigation-button"
              type="button"
              disabled={status !== 'connected'}
              aria-label={ui("终端回车")}
              data-tooltip={ui("终端回车")}
              onPointerDown={(event) => {
                event.preventDefault()
                sendQuickInput('\r')
              }}
              onClick={(event) => { if (event.detail === 0) sendQuickInput('\r') }}
            >
              <CornerDownLeft size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="terminal-dialog__navigation-row terminal-dialog__navigation-row--secondary">
            {terminalControlKeys.map(({ label, code, icon: ControlIcon }) => (
              <button
                className="terminal-dialog__navigation-button"
                type="button"
                key={label}
                disabled={status !== 'connected'}
                aria-label={uiFormat("终端{0}", label)}
                data-tooltip={code === 'Backspace' ? ui('终端退格，长按连续删除') : uiFormat("终端{0}，长按连续输入", label)}
                onPointerDown={(event) => beginControlRepeat(event, code)}
                onPointerUp={endControlRepeat}
                onPointerCancel={endControlRepeat}
                onPointerLeave={endControlRepeat}
                onLostPointerCapture={endControlRepeat}
                onClick={(event) => { if (event.detail === 0) sendControlInput.current(code) }}
                onContextMenu={(event) => event.preventDefault()}
              >
                <ControlIcon size={18} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
      header={(
        <div className="terminal-dialog__title">
          <TerminalIcon size={16} aria-hidden="true" />
          <strong>{ui("本机终端")}</strong>
          <span className={`terminal-dialog__status terminal-dialog__status--${status}`}>
            {status === 'connecting' ? <LoaderCircle className="spin" size={12} /> : <i />}
            {statusLabel}
          </span>
          {status === 'disconnected' || status === 'exited' ? (
            <button className="terminal-dialog__reconnect" type="button" onClick={reconnect}>
              <RotateCw size={13} aria-hidden="true" />
              {ui("重连")}
            </button>
          ) : null}
          {handoffStatusLoaded && threadId ? (
            <button
              className={`terminal-dialog__handoff${handoffEnabled ? ' terminal-dialog__handoff--active' : ''}`}
              type="button"
              aria-pressed={handoffEnabled}
              data-tooltip={!handoffSupported ? handoffUnavailableReason : handoffEnabled ? ui('收回终端控制权，AI 将无法继续操作此终端') : ui('将当前终端交给 AI；可操作本机 Windows 或已登录的 SSH，随后在聊天中发送任务')}
              disabled={handoffBusy || !handoffSupported || !handoffEnabled && (status !== 'connected' || !handoffAvailable)}
              onClick={() => void toggleHandoff()}
            >
              {handoffBusy ? <LoaderCircle className="spin" size={12} /> : null}
              {!handoffSupported ? ui('AI 接管不可用') : handoffEnabled ? ui('收回控制') : ui('交给 AI')}
            </button>
          ) : null}
          {workingDirectory ? <code data-tooltip={workingDirectory}>{workingDirectory}</code> : null}
        </div>
      )}
    >
      <div className="terminal-dialog__screen" ref={attachScreen} aria-label={ui("终端内容")} />
      {handoffError ? <div className="terminal-dialog__paste-hint" role="alert">{uiMessage(handoffError)}</div> : null}
      {handoffEnabled && !handoffError ? <div className="terminal-dialog__paste-hint" role="status">{ui("AI 控制中。遇到密码或确认提示，可直接在终端输入；手动输入时 AI 暂缓，按回车后继续。")}</div> : null}
      {runError ? <div className="terminal-dialog__paste-hint" role="alert">{uiMessage(runError)}</div> : null}
      {desktopPasteHintVisible ? (
        <div className="terminal-dialog__paste-hint" role="status">
          {ui("终端已聚焦，请按 Ctrl/⌘+V 粘贴")}
        </div>
      ) : null}
      {contextMenu ? (
        <div
          className="terminal-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            disabled={!contextMenu.text}
            onClick={() => {
              void copyTextToClipboard(contextMenu.text).then((copied) => {
                if (copied) setContextMenu(null)
              })
            }}
          >
            <Copy size={14} />
            {ui("复制")}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={status !== 'connected' || Boolean(contextMenu.text)}
            onClick={() => void pasteIntoTerminal()}
          >
            <ClipboardPaste size={14} />
            {ui("粘贴到终端")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const text = terminalActions.current.selectAll()
              setContextMenu((current) => current ? { ...current, text } : current)
            }}
          >
            <TextSelect size={14} />
            {ui("全选")}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!contextMenu.text}
            onClick={() => {
              onInsertText(contextMenu.text)
              setContextMenu(null)
            }}
          >
            <span className={`engine-brand-icon engine-brand-icon--${engine}`} style={{ width: 14, height: 14 }} aria-hidden="true" />
            {ui("粘贴到输入框")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              terminalActions.current.clear()
              setContextMenu(null)
            }}
          >
            <Eraser size={14} />
            {ui("清空显示")}
          </button>
        </div>
      ) : null}
      {manualPasteOpen ? (
        <div className="terminal-manual-paste" role="dialog" aria-modal="true" aria-label={ui("手动粘贴到终端")}>
          <form onSubmit={submitManualPaste}>
            <strong>{ui("手动粘贴")}</strong>
            <p>{ui("浏览器无法直接读取剪贴板，请把内容粘贴到这里。")}</p>
            <textarea
              autoFocus
              value={manualPasteText}
              onChange={(event) => setManualPasteText(event.target.value)}
              placeholder={ui("在此粘贴终端输入")}
              rows={5}
            />
            <div>
              <button
                type="button"
                onClick={() => {
                  setManualPasteOpen(false)
                  setManualPasteText('')
                  window.requestAnimationFrame(() => terminalActions.current.focus())
                }}
              >
                {ui("取消")}
              </button>
              <button type="submit" disabled={!manualPasteText}>{ui("粘贴到终端")}</button>
            </div>
          </form>
        </div>
      ) : null}
    </ChatOverlayPanel>
  )
})
