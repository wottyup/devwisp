import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { X } from './common/Icons'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { Drawer } from './common/Drawer'

interface ChatOverlayPanelProps {
  layoutKey: 'file-preview' | 'terminal' | 'workspace-explorer' | 'project-addresses'
  initialPlacement?: 'center' | 'right'
  docked?: boolean
  ariaLabel: string
  backdropLabel: string
  header: ReactNode
  children: ReactNode
  footer?: ReactNode
  onClose: () => void
  onEscape?: () => void
  hidden?: boolean
  showCloseButton?: boolean
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  ariaModal?: boolean
  className?: string
  onKeyDown?: (event: ReactKeyboardEvent<HTMLElement>) => void
  onPanelPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void
}

/** Keeps existing panel content and docking; all floating presentations use Drawer. */
export function ChatOverlayPanel({ layoutKey, initialPlacement = 'center', docked = false, ariaLabel, backdropLabel, header, children, footer, onClose, onEscape, hidden = false, closeButtonRef, className = '', onKeyDown, onPanelPointerDown }: ChatOverlayPanelProps) {
  useUiLanguage()
  if (!docked) return <Drawer open={!hidden} placement={initialPlacement} title={ariaLabel} backdropLabel={backdropLabel}
    className={`app-drawer--panel ${className}`} defaultWidth={layoutKey === 'file-preview' ? 960 : 900}
    widthStorageKey={`devwisp.drawer-width.${layoutKey}.v1`} maximizable closeButtonRef={closeButtonRef}
    freeformStorageKey={layoutKey === 'terminal' ? 'devwisp:chat-overlay-layout:terminal' : undefined}
    onClose={onClose} onEscape={onEscape} onKeyDown={onKeyDown} onPointerDown={onPanelPointerDown}
    header={<div className="chat-overlay-panel__heading">{header}</div>}
    footer={footer === undefined ? undefined : <div className="chat-overlay-panel__footer">{footer}</div>}>
    <div className="chat-overlay-panel__body">{children}</div>
  </Drawer>
  return <div data-layout-key={layoutKey} className="chat-overlay-backdrop chat-overlay-backdrop--docked" hidden={hidden} style={hidden ? { display: 'none' } : undefined}>
    <section className={`chat-overlay-panel ${className}`} onKeyDown={onKeyDown} onPointerDown={onPanelPointerDown}>
      <header className="chat-overlay-panel__header">
        <div className="chat-overlay-panel__heading">{header}</div>
        <button ref={closeButtonRef} className="icon-button chat-overlay-panel__close" type="button" onClick={onClose} aria-label={uiFormat('关闭{0}', ariaLabel)}><X size={16} /></button>
      </header>
      <div className="chat-overlay-panel__body">{children}</div>
      {footer !== undefined ? <footer className="chat-overlay-panel__footer">{footer}</footer> : null}
    </section>
  </div>
}
