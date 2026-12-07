import { createContext } from 'react'
import type { CodexWorkspaceImage } from '../../lib/devwispClient'
import type { PlanAppend } from './planSelectionStore'
import type { PlanSet, PlanSource } from './planModel'

export interface PlanDraftBinding {
  ownerId: string; machineId: string; threadId: string; paneId: string; version: string
  append: (command: PlanAppend) => Promise<void>
  readImage: (path: string, signal: AbortSignal) => Promise<CodexWorkspaceImage>
}
export const PlanMessageContext = createContext<{ sets: PlanSet[]; source: PlanSource; draft?: PlanDraftBinding; streaming: boolean } | null>(null)
