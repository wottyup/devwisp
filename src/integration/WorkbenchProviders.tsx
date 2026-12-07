import './workbench.css'
import type { CSSProperties, ReactNode } from 'react'
import { ComposerDraftShelfProvider } from '../features/composer/drafts/DraftShelfContext'
import { HistoryImageAnnotationProvider } from '../features/composer/annotation/HistoryImageAnnotation'
import type { useWorkbenchHost } from './useWorkbenchHost'
export function WorkbenchProviders({ host, children, theme, themeStyle }: { host: ReturnType<typeof useWorkbenchHost>; children: ReactNode; theme: string; themeStyle: CSSProperties }) {
  if (!host.identity) return <>{children}</>
  return <HistoryImageAnnotationProvider theme={theme} themeStyle={themeStyle}>
    <ComposerDraftShelfProvider captureTarget={host.capture} onBinding={host.bind}>{children}</ComposerDraftShelfProvider>
  </HistoryImageAnnotationProvider>
}
