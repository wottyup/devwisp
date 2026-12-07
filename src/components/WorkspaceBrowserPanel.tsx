import { useCallback, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import { ChatOverlayPanel } from './ChatOverlayPanel'
import { Drawer } from './common/Drawer'

interface WorkspaceBrowserPanelProps {
  floating: boolean
  hidden: boolean
  containerRef: RefObject<HTMLElement | null>
  triggerRef?: RefObject<HTMLElement | null>
  onClose: () => void
  onEscape: () => void
  children: ReactNode
}

export function WorkspaceBrowserPanel({ floating, hidden, containerRef, triggerRef, onClose, onEscape, children }: WorkspaceBrowserPanelProps) {
  useUiLanguage()
  // Move one host between layouts so search inputs and file selection never remount.
  const [contentHost] = useState(() => document.createElement('div'))
  const attachContent = useCallback((outlet: HTMLDivElement | null) => {
    if (outlet) outlet.appendChild(contentHost)
  }, [contentHost])
  const outlet = <div className="workspace-browser-panel__content" ref={attachContent} />
  return <>
    {floating ? <Drawer layerPriority={-1} open={!hidden} title={ui('文件浏览器')} className="workspace-browser-drawer" widthStorageKey="devwisp.workspace-drawer-width.v1" containerRef={containerRef} triggerRef={triggerRef} onClose={onClose} onEscape={onEscape}>{outlet}</Drawer>
    : <ChatOverlayPanel layoutKey="workspace-explorer" docked hidden={hidden}
    ariaLabel={ui('文件浏览器')} backdropLabel={ui('关闭文件窗口')} className="workspace-browser-panel"
    header={<strong>{ui('文件浏览器')}</strong>} onClose={onClose} onEscape={onEscape}>
      {outlet}
    </ChatOverlayPanel>}
    {createPortal(children, contentHost)}
  </>
}
