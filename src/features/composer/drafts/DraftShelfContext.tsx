import { createContext, useContext, type ReactNode } from 'react'
import type { DraftAppend, DraftShelfTarget } from './draftShelfStore'
export interface DraftShelfSource { scope: string; submissionTarget?: string }
/** S0 supplies real identity and revocation checks. No guessed connection IDs. */
export type DraftReceiver = (command: DraftAppend) => Promise<void>
interface Host { capture: (source: DraftShelfSource) => DraftShelfTarget | undefined; bind?: (target: DraftShelfTarget, receiver: DraftReceiver) => void }
const Context = createContext<Host | null>(null)
export function ComposerDraftShelfProvider({ children, captureTarget, onBinding }: { children: ReactNode; captureTarget: (source: DraftShelfSource) => DraftShelfTarget | undefined; onBinding?: Host['bind'] }) {
  return <Context.Provider value={{ capture: captureTarget, bind: onBinding }}>{children}</Context.Provider>
}
export function useDraftShelfTarget(source: DraftShelfSource) { return useContext(Context)?.capture(source) }

export function useDraftShelfBinding() { return useContext(Context)?.bind }
