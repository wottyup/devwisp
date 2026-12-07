import * as React from 'react'
import type { LucideIcon, LucideProps } from 'lucide-react'
import './icons.css'
import { LevelBars } from './LevelBars'
import { ArchiveRestore as LucideArchiveRestore, ArrowUpRight as LucideArrowUpRight, ChartNoAxesCombined as LucideChartNoAxesCombined, ClipboardPaste as LucideClipboardPaste, Columns3 as LucideColumns3, Command as LucideCommand, CornerDownLeft as LucideCornerDownLeft, Database as LucideDatabase, Delete as LucideDelete, DollarSign as LucideDollarSign, Eraser as LucideEraser, Filter as LucideFilter, FolderPlus as LucideFolderPlus, Hand as LucideHand, ImagePlus as LucideImagePlus, Keyboard as LucideKeyboard, Languages as LucideLanguages, LayoutGrid as LucideLayoutGrid, Maximize2 as LucideMaximize2, MessagesSquare as LucideMessagesSquare, Minimize2 as LucideMinimize2, Monitor as LucideMonitor, MoreHorizontal as LucideMoreHorizontal, Move as LucideMove, MoveDiagonal as LucideMoveDiagonal, MoveDiagonal2 as LucideMoveDiagonal2, PanelsTopLeft as LucidePanelsTopLeft, Quote as LucideQuote, ReplaceAll as LucideReplaceAll, Server as LucideServer, Settings2 as LucideSettings2, Square as LucideSquare, Table2 as LucideTable2, TextSelect as LucideTextSelect, Wrench as LucideWrench } from 'lucide-react'
import { Activity as AnimateActivity } from '../animate-ui/icons/activity'
import { TriangleAlert as AnimateAlertTriangle } from '../animate-ui/icons/triangle-alert'
import { Archive as AnimateArchive } from '../animate-ui/icons/archive'
import { ArrowDown as AnimateArrowDown } from '../animate-ui/icons/arrow-down'
import { ArrowLeft as AnimateArrowLeft } from '../animate-ui/icons/arrow-left'
import { ArrowRight as AnimateArrowRight } from '../animate-ui/icons/arrow-right'
import { ArrowUp as AnimateArrowUp } from '../animate-ui/icons/arrow-up'
import { Bell as AnimateBell } from '../animate-ui/icons/bell'
import { BellOff as AnimateBellOff } from '../animate-ui/icons/bell-off'
import { BookOpen as AnimateBookOpen } from '../animate-ui/icons/book-open'
import { CalendarClock as AnimateCalendarClock } from '../animate-ui/icons/calendar-clock'
import { ChartLine as AnimateChartLine } from '../animate-ui/icons/chart-line'
import { ChartNoAxesColumnIncreasing as AnimateChartNoAxesColumnIncreasing } from '../animate-ui/icons/chart-no-axes-column-increasing'
import { Check as AnimateCheck } from '../animate-ui/icons/check'
import { ChevronDown as AnimateChevronDown } from '../animate-ui/icons/chevron-down'
import { ChevronLeft as AnimateChevronLeft } from '../animate-ui/icons/chevron-left'
import { ChevronRight as AnimateChevronRight } from '../animate-ui/icons/chevron-right'
import { ChevronUp as AnimateChevronUp } from '../animate-ui/icons/chevron-up'
import { ChevronUpDown as AnimateChevronsUpDown } from '../animate-ui/icons/chevron-up-down'
import { CircleCheck as AnimateCircleCheck } from '../animate-ui/icons/circle-check'
import { CircleX as AnimateCircleX } from '../animate-ui/icons/circle-x'
import { Copy as AnimateCopy } from '../animate-ui/icons/copy'
import { Download as AnimateDownload } from '../animate-ui/icons/download'
import { ExternalLink as AnimateExternalLink } from '../animate-ui/icons/external-link'
import { Eye as AnimateEye } from '../animate-ui/icons/eye'
import { FilePlus as AnimateFilePlus2 } from '../animate-ui/icons/file-plus'
import { FileText as AnimateFileText } from '../animate-ui/icons/file-text'
import { Folder as AnimateFolder } from '../animate-ui/icons/folder'
import { FolderOpen as AnimateFolderOpen } from '../animate-ui/icons/folder-open'
import { Globe as AnimateGlobe } from '../animate-ui/icons/globe'
import { Info as AnimateInfo } from '../animate-ui/icons/info'
import { KeyRound as AnimateKeyRound } from '../animate-ui/icons/key-round'
import { Link2 as AnimateLink2 } from '../animate-ui/icons/link-2'
import { List as AnimateList } from '../animate-ui/icons/list'
import { ListFilter as AnimateListFilter } from '../animate-ui/icons/list-filter'
import { Lock as AnimateLock } from '../animate-ui/icons/lock'
import { LogOut as AnimateLogOut } from '../animate-ui/icons/log-out'
import { Menu as AnimateMenu } from '../animate-ui/icons/menu'
import { MessageSquare as AnimateMessageSquare } from '../animate-ui/icons/message-square'
import { MessageSquarePlus as AnimateMessageSquarePlus } from '../animate-ui/icons/message-square-plus'
import { Minus as AnimateMinus } from '../animate-ui/icons/minus'
import { Palette as AnimatePalette } from '../animate-ui/icons/palette'
import { PanelRight as AnimatePanelRight } from '../animate-ui/icons/panel-right'
import { Pencil as AnimatePencil } from '../animate-ui/icons/pencil'
import { Pin as AnimatePin } from '../animate-ui/icons/pin'
import { PinOff as AnimatePinOff } from '../animate-ui/icons/pin-off'
import { Play as AnimatePlay } from '../animate-ui/icons/play'
import { PlugZap as AnimatePlugZap } from '../animate-ui/icons/plug-zap'
import { Plus as AnimatePlus } from '../animate-ui/icons/plus'
import { Redo2 as AnimateRedo2 } from '../animate-ui/icons/redo-2'
import { RefreshCw as AnimateRefreshCw } from '../animate-ui/icons/refresh-cw'
import { RotateCcw as AnimateRotateCcw } from '../animate-ui/icons/rotate-ccw'
import { RotateCw as AnimateRotateCw } from '../animate-ui/icons/rotate-cw'
import { Save as AnimateSave } from '../animate-ui/icons/save'
import { Scissors as AnimateScissors } from '../animate-ui/icons/scissors'
import { Search as AnimateSearch } from '../animate-ui/icons/search'
import { ShieldCheck as AnimateShieldCheck } from '../animate-ui/icons/shield-check'
import { Terminal as AnimateTerminal } from '../animate-ui/icons/terminal'
import { Trash2 as AnimateTrash2 } from '../animate-ui/icons/trash-2'
import { Type as AnimateType } from '../animate-ui/icons/type'
import { Undo2 as AnimateUndo2 } from '../animate-ui/icons/undo-2'
import { Upload as AnimateUpload } from '../animate-ui/icons/upload'
import { UsersRound as AnimateUsersRound } from '../animate-ui/icons/users-round'
import { X as AnimateX } from '../animate-ui/icons/x'

type VendorProps = Omit<LucideProps, 'size'> & { size?: number; ref?: React.Ref<SVGSVGElement> }
type VendorIcon = React.ComponentType<VendorProps>

// The Animate UI registry does not cover every Lucide glyph yet. Keep those
// shapes as static Lucide SVGs; shared CSS gives them the same lightweight feedback.
function staticFallback(Icon: LucideIcon): VendorIcon {
  return Icon as unknown as VendorIcon
}

// Delegate interaction handling once; toggle an attribute directly so an icon
// animation never schedules React renders across a long message or file list.
const actionSelector = 'button, a[href], [role="button"], summary, label'
const pointers = new Map<number, Element>()
const releaseTimers = new Map<Element, ReturnType<typeof setTimeout>>()
let subscribers = 0

function actionFor(target: EventTarget | null, allowDisabled = false): Element | null {
  if (!(target instanceof Element)) return null
  const action = target.closest(actionSelector)
  return action && (allowDisabled || !action.matches(':disabled, [aria-disabled="true"]')) ? action : null
}

function setActionActive(action: Element, active: boolean) {
  const pending = releaseTimers.get(action)
  if (pending) { clearTimeout(pending); releaseTimers.delete(action) }
  action.querySelectorAll<SVGSVGElement>('svg[data-app-animated-icon]').forEach(icon => {
    if (icon.closest(actionSelector) === action) icon.toggleAttribute('data-app-animated-icon-active', active)
  })
}

function releaseAction(action: Element) {
  const previous = releaseTimers.get(action)
  if (previous) clearTimeout(previous)
  const timer = setTimeout(() => { releaseTimers.delete(action); setActionActive(action, false) }, 220)
  releaseTimers.set(action, timer)
}

function onPointerOver(event: PointerEvent) {
  const action = actionFor(event.target)
  if (event.pointerType !== 'touch' && action && !(event.relatedTarget instanceof Node && action.contains(event.relatedTarget))) setActionActive(action, true)
}
function onPointerOut(event: PointerEvent) {
  const action = actionFor(event.target, true)
  if (event.pointerType !== 'touch' && action && !(event.relatedTarget instanceof Node && action.contains(event.relatedTarget))) setActionActive(action, false)
}
function onPointerDown(event: PointerEvent) {
  const action = actionFor(event.target)
  if (event.pointerType === 'touch' && action) { pointers.set(event.pointerId, action); setActionActive(action, true) }
}
function onPointerUp(event: PointerEvent) {
  const action = pointers.get(event.pointerId)
  if (action) { pointers.delete(event.pointerId); releaseAction(action) }
}
function onKeyDown(event: KeyboardEvent) {
  if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) {
    const action = actionFor(event.target)
    if (action) setActionActive(action, true)
  }
}
function onKeyUp(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ') {
    const action = actionFor(event.target)
    if (action) releaseAction(action)
  }
}
function subscribeToActions() {
  if (subscribers++ === 0) {
    document.addEventListener('pointerover', onPointerOver)
    document.addEventListener('pointerout', onPointerOut)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointercancel', onPointerUp)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('keyup', onKeyUp)
  }
  return () => {
    if (--subscribers !== 0) return
    document.removeEventListener('pointerover', onPointerOver)
    document.removeEventListener('pointerout', onPointerOut)
    document.removeEventListener('pointerdown', onPointerDown)
    document.removeEventListener('pointerup', onPointerUp)
    document.removeEventListener('pointercancel', onPointerUp)
    document.removeEventListener('keydown', onKeyDown)
    document.removeEventListener('keyup', onKeyUp)
    releaseTimers.forEach(clearTimeout)
    releaseTimers.clear()
    pointers.clear()
  }
}

function appIcon(Icon: VendorIcon, name: string): LucideIcon {
  const Animated = React.forwardRef<SVGSVGElement, LucideProps>(function AppIcon(
    { size = 24, strokeWidth = 2, absoluteStrokeWidth, className, children, ...props }, forwardedRef,
  ) {
    React.useEffect(subscribeToActions, [])
    if (className?.split(/\s+/).some(token => token === 'spin' || token === 'ssh-mcp-spin')) {
      return <LevelBars {...props} ref={forwardedRef} size={size} className={className}>{children}</LevelBars>
    }
    const accessible = children != null || Object.keys(props).some(key => key === 'role' || key.startsWith('aria-'))
    const width = absoluteStrokeWidth ? Number(strokeWidth ?? 2) * 24 / Number(size) : strokeWidth
    return <Icon {...props} ref={forwardedRef} size={size as number} strokeWidth={width}
      className={['lucide', `lucide-${name}`, className].filter(Boolean).join(' ')}
      data-app-animated-icon={name === 'loader-circle' ? undefined : ''}
      aria-hidden={accessible ? props['aria-hidden'] : true}>{children}</Icon>
  })
  Animated.displayName = `AppIcon(${name})`
  return Animated
}

export const Activity = appIcon(AnimateActivity as unknown as VendorIcon, 'activity')
export const AlertTriangle = appIcon(AnimateAlertTriangle as unknown as VendorIcon, 'alert-triangle')
export const Archive = appIcon(AnimateArchive as unknown as VendorIcon, 'archive')
export const ArchiveRestore = appIcon(staticFallback(LucideArchiveRestore), 'archive-restore')
export const ArrowDown = appIcon(AnimateArrowDown as unknown as VendorIcon, 'arrow-down')
export const ArrowLeft = appIcon(AnimateArrowLeft as unknown as VendorIcon, 'arrow-left')
export const ArrowRight = appIcon(AnimateArrowRight as unknown as VendorIcon, 'arrow-right')
export const ArrowUp = appIcon(AnimateArrowUp as unknown as VendorIcon, 'arrow-up')
export const ArrowUpRight = appIcon(staticFallback(LucideArrowUpRight), 'arrow-up-right')
export const Bell = appIcon(AnimateBell as unknown as VendorIcon, 'bell')
export const BellOff = appIcon(AnimateBellOff as unknown as VendorIcon, 'bell-off')
export const BookOpen = appIcon(AnimateBookOpen as unknown as VendorIcon, 'book-open')
export const CalendarClock = appIcon(AnimateCalendarClock as unknown as VendorIcon, 'calendar-clock')
export const ChartLine = appIcon(AnimateChartLine as unknown as VendorIcon, 'chart-line')
export const ChartNoAxesColumnIncreasing = appIcon(AnimateChartNoAxesColumnIncreasing as unknown as VendorIcon, 'chart-no-axes-column-increasing')
export const ChartNoAxesCombined = appIcon(staticFallback(LucideChartNoAxesCombined), 'chart-no-axes-combined')
export const Check = appIcon(AnimateCheck as unknown as VendorIcon, 'check')
export const ChevronDown = appIcon(AnimateChevronDown as unknown as VendorIcon, 'chevron-down')
export const ChevronLeft = appIcon(AnimateChevronLeft as unknown as VendorIcon, 'chevron-left')
export const ChevronRight = appIcon(AnimateChevronRight as unknown as VendorIcon, 'chevron-right')
export const ChevronUp = appIcon(AnimateChevronUp as unknown as VendorIcon, 'chevron-up')
export const ChevronsUpDown = appIcon(AnimateChevronsUpDown as unknown as VendorIcon, 'chevrons-up-down')
export const CircleCheck = appIcon(AnimateCircleCheck as unknown as VendorIcon, 'circle-check')
export const CircleX = appIcon(AnimateCircleX as unknown as VendorIcon, 'circle-x')
export const ClipboardPaste = appIcon(staticFallback(LucideClipboardPaste), 'clipboard-paste')
export const Columns3 = appIcon(staticFallback(LucideColumns3), 'columns-3')
export const Command = appIcon(staticFallback(LucideCommand), 'command')
export const Copy = appIcon(AnimateCopy as unknown as VendorIcon, 'copy')
export const CornerDownLeft = appIcon(staticFallback(LucideCornerDownLeft), 'corner-down-left')
export const Database = appIcon(staticFallback(LucideDatabase), 'database')
export const Delete = appIcon(staticFallback(LucideDelete), 'delete')
export const DollarSign = appIcon(staticFallback(LucideDollarSign), 'dollar-sign')
export const Download = appIcon(AnimateDownload as unknown as VendorIcon, 'download')
export const Eraser = appIcon(staticFallback(LucideEraser), 'eraser')
export const ExternalLink = appIcon(AnimateExternalLink as unknown as VendorIcon, 'external-link')
export const Eye = appIcon(AnimateEye as unknown as VendorIcon, 'eye')
export const FilePlus2 = appIcon(AnimateFilePlus2 as unknown as VendorIcon, 'file-plus-2')
export const FileText = appIcon(AnimateFileText as unknown as VendorIcon, 'file-text')
export const Filter = appIcon(staticFallback(LucideFilter), 'filter')
export const Folder = appIcon(AnimateFolder as unknown as VendorIcon, 'folder')
export const FolderOpen = appIcon(AnimateFolderOpen as unknown as VendorIcon, 'folder-open')
export const FolderPlus = appIcon(staticFallback(LucideFolderPlus), 'folder-plus')
export const Globe = appIcon(AnimateGlobe as unknown as VendorIcon, 'globe')
export const Hand = appIcon(staticFallback(LucideHand), 'hand')
export const ImagePlus = appIcon(staticFallback(LucideImagePlus), 'image-plus')
export const Info = appIcon(AnimateInfo as unknown as VendorIcon, 'info')
export const KeyRound = appIcon(AnimateKeyRound as unknown as VendorIcon, 'key-round')
export const Keyboard = appIcon(staticFallback(LucideKeyboard), 'keyboard')
export const Languages = appIcon(staticFallback(LucideLanguages), 'languages')
export const LayoutGrid = appIcon(staticFallback(LucideLayoutGrid), 'layout-grid')
export const Link2 = appIcon(AnimateLink2 as unknown as VendorIcon, 'link-2')
export const List = appIcon(AnimateList as unknown as VendorIcon, 'list')
export const ListFilter = appIcon(AnimateListFilter as unknown as VendorIcon, 'list-filter')
// Keep existing loading call sites on the same shared animation.
export const LoaderCircle = LevelBars
export { LevelBars }
export const Lock = appIcon(AnimateLock as unknown as VendorIcon, 'lock')
export const LogOut = appIcon(AnimateLogOut as unknown as VendorIcon, 'log-out')
export const Maximize2 = appIcon(staticFallback(LucideMaximize2), 'maximize-2')
export const Menu = appIcon(AnimateMenu as unknown as VendorIcon, 'menu')
export const MessageSquare = appIcon(AnimateMessageSquare as unknown as VendorIcon, 'message-square')
export const MessageSquarePlus = appIcon(AnimateMessageSquarePlus as unknown as VendorIcon, 'message-square-plus')
export const MessagesSquare = appIcon(staticFallback(LucideMessagesSquare), 'messages-square')
export const Minimize2 = appIcon(staticFallback(LucideMinimize2), 'minimize-2')
export const Minus = appIcon(AnimateMinus as unknown as VendorIcon, 'minus')
export const Monitor = appIcon(staticFallback(LucideMonitor), 'monitor')
export const MoreHorizontal = appIcon(staticFallback(LucideMoreHorizontal), 'more-horizontal')
export const Move = appIcon(staticFallback(LucideMove), 'move')
export const MoveDiagonal = appIcon(staticFallback(LucideMoveDiagonal), 'move-diagonal')
export const MoveDiagonal2 = appIcon(staticFallback(LucideMoveDiagonal2), 'move-diagonal-2')
export const Palette = appIcon(AnimatePalette as unknown as VendorIcon, 'palette')
export const PanelRight = appIcon(AnimatePanelRight as unknown as VendorIcon, 'panel-right')
export const PanelsTopLeft = appIcon(staticFallback(LucidePanelsTopLeft), 'panels-top-left')
export const Pencil = appIcon(AnimatePencil as unknown as VendorIcon, 'pencil')
export const Pin = appIcon(AnimatePin as unknown as VendorIcon, 'pin')
export const PinOff = appIcon(AnimatePinOff as unknown as VendorIcon, 'pin-off')
export const Play = appIcon(AnimatePlay as unknown as VendorIcon, 'play')
export const PlugZap = appIcon(AnimatePlugZap as unknown as VendorIcon, 'plug-zap')
export const Plus = appIcon(AnimatePlus as unknown as VendorIcon, 'plus')
export const Quote = appIcon(staticFallback(LucideQuote), 'quote')
export const Redo2 = appIcon(AnimateRedo2 as unknown as VendorIcon, 'redo-2')
export const RefreshCw = appIcon(AnimateRefreshCw as unknown as VendorIcon, 'refresh-cw')
export const ReplaceAll = appIcon(staticFallback(LucideReplaceAll), 'replace-all')
export const RotateCcw = appIcon(AnimateRotateCcw as unknown as VendorIcon, 'rotate-ccw')
export const RotateCw = appIcon(AnimateRotateCw as unknown as VendorIcon, 'rotate-cw')
export const Save = appIcon(AnimateSave as unknown as VendorIcon, 'save')
export const Scissors = appIcon(AnimateScissors as unknown as VendorIcon, 'scissors')
export const Search = appIcon(AnimateSearch as unknown as VendorIcon, 'search')
export const Server = appIcon(staticFallback(LucideServer), 'server')
export const Settings2 = appIcon(staticFallback(LucideSettings2), 'settings-2')
export const ShieldCheck = appIcon(AnimateShieldCheck as unknown as VendorIcon, 'shield-check')
export const Square = appIcon(staticFallback(LucideSquare), 'square')
export const Table2 = appIcon(staticFallback(LucideTable2), 'table-2')
export const Terminal = appIcon(AnimateTerminal as unknown as VendorIcon, 'terminal')
export const TextSelect = appIcon(staticFallback(LucideTextSelect), 'text-select')
export const Trash2 = appIcon(AnimateTrash2 as unknown as VendorIcon, 'trash-2')
export const Type = appIcon(AnimateType as unknown as VendorIcon, 'type')
export const Undo2 = appIcon(AnimateUndo2 as unknown as VendorIcon, 'undo-2')
export const Upload = appIcon(AnimateUpload as unknown as VendorIcon, 'upload')
export const UsersRound = appIcon(AnimateUsersRound as unknown as VendorIcon, 'users-round')
export const Wrench = appIcon(staticFallback(LucideWrench), 'wrench')
export const X = appIcon(AnimateX as unknown as VendorIcon, 'x')
