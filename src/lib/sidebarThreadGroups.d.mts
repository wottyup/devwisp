import type { CodexThread } from './devwispClient'
import type { Group, Member } from '../features/workgroups/client'

export type SidebarThreadSection = '置顶' | '今天' | '最近 7 天' | '15 天内' | '30 天内' | '更早'

export const sidebarThreadSectionOrder: SidebarThreadSection[]
export function sidebarThreadSection(thread: CodexThread, pinnedThreadIds: ReadonlySet<string>, now?: Date): SidebarThreadSection
export function groupSidebarThreads<T extends CodexThread>(threads: T[], pinnedThreadIds: ReadonlySet<string>, now?: Date, expandPinned?: boolean): Array<{ label: SidebarThreadSection; threads: T[]; count: number; collapsed: boolean }>
export function sidebarWorkgroupMemberThreadIds(groups: Group[], threads?: CodexThread[]): Set<string>
export function ungroupedSidebarThreads<T extends CodexThread>(threads: T[], groups: Group[]): T[]
export interface SidebarWorkgroupMember<T extends CodexThread = CodexThread> {
  member: Member
  thread: T
  pinned: boolean
  threadOrder: number
}
export interface SidebarWorkgroupMemberGroup<T extends CodexThread = CodexThread> {
  id: string
  name: string
  historical: boolean
  status: Group['status']
  members: SidebarWorkgroupMember<T>[]
  memberCount: number
  conversationCount: number
  threadIds: string[]
}
export function groupSidebarWorkgroupMembers<T extends CodexThread>(
  groups: Group[],
  threads?: T[],
  options?: { search?: string; engineFilter?: Member['engine'] | null; pinnedThreadIds?: ReadonlySet<string> },
): { groups: SidebarWorkgroupMemberGroup<T>[]; memberCount: number; conversationCount: number; threadIds: string[] }
