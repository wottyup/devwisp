import { createPortal } from 'react-dom'
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import type { ChatEngine, ComposerHandle, ComposerMenuOption, ComposerPreferences, MessageComposerProps } from './chatTypes'
import { ComposerTokenUsage } from './ComposerTokenUsage'
import { SharedQueueEditor } from '../features/workgroups/QueuedMessageEditor'
import { GroupComposerAdapter, groupComposerScope, type GroupComposerState } from '../features/workgroups/GroupComposerAdapter'
import { type Group, type Member, type MemberReasoningCatalogs, type Round } from '../features/workgroups/client'
import type { WorkspacePane } from '../lib/paneLayout'
import { ui } from '../lib/uiLanguage'
import './SharedWorkspaceComposer.css'

const defaultGroupComposerState: GroupComposerState = { mode: 'chat' }

type Props = {
  host: HTMLDivElement
  panes: WorkspacePane[]
  activePane: WorkspacePane
  groups: Group[]
  groupsLoading: boolean
  groupsError: string
  onReloadGroups: () => void
  token: string
  settings: (member: Member) => ComposerPreferences
  models: Record<ChatEngine, ComposerMenuOption[]>
  reasoning: MemberReasoningCatalogs
  chatComposer: ReactNode
  composerProps: MessageComposerProps
  composerRef: Ref<ComposerHandle>
  onActivate: (pane: WorkspacePane) => void
  showTargetLabel: boolean
}

export function SharedWorkspaceComposer({ host, panes, activePane, groups, groupsLoading, groupsError, onReloadGroups, token, settings, models, reasoning, chatComposer, composerProps, composerRef, onActivate, showTargetLabel }: Props) {
  const [groupComposerStates, setGroupComposerStates] = useState<Map<string, GroupComposerState>>(() => new Map())
  const [editRequest, setEditRequest] = useState<{ round: Round; serial: number }>()
  const activePaneKey = activePane.kind === 'group' ? `group:${activePane.groupId}` : `chat:${activePane.index}`
  const activePaneKeyRef = useRef(activePaneKey)
  activePaneKeyRef.current = activePaneKey
  const targetGroup = activePane.kind === 'group'
    ? groups.find(group => group.id === activePane.groupId)
    : undefined
  const groupId = activePane.kind === 'group' ? activePane.groupId : undefined
  const composerGroup: Group | undefined = targetGroup ?? (groupId ? {
    id: groupId, name: ui('群聊'), revision: 0, members: [], leaderId: null,
  } : undefined)
  const groupPanes = panes.filter((pane): pane is Extract<WorkspacePane, { kind: 'group' }> => pane.kind === 'group')
  useEffect(() => {
    const open = (event: Event) => {
      const round = (event as CustomEvent<Round>).detail
      const pane = groupPanes.find(item => item.groupId === round?.groupId)
      if (!pane) return
      event.preventDefault()
      onActivate(pane)
      setEditRequest(current => ({ round, serial: (current?.serial ?? 0) + 1 }))
    }
    window.addEventListener('devwisp:workgroups:edit-queued', open)
    return () => window.removeEventListener('devwisp:workgroups:edit-queued', open)
  }, [panes, onActivate])
  const updateGroupComposerState = (id: string, state: GroupComposerState) => {
    const scope = groupComposerScope(id)
    setGroupComposerStates(current => new Map(current).set(scope, state))
  }

  return <SharedQueueEditor key={token} token={token}>
    <div className="shared-chat-composer shared-workspace-composer" data-target-pane={activePane.kind === 'group' ? `group:${activePane.groupId}` : `chat:${activePane.index}`}>
      <div className="shared-workspace-composer__host-anchor" ref={node => {
        if (node && host.parentElement !== node) node.appendChild(host)
      }} />
    </div>
    {createPortal(<div className="shared-workspace-composer__content"
      onPointerDownCapture={() => onActivate(activePane)}
      onFocusCapture={() => onActivate(activePane)}>
      {activePane.kind === 'chat' ? chatComposer : null}
      {groupPanes.map(pane => {
        const selected = activePane.kind === 'group' && activePane.groupId === pane.groupId
        const loaded = groups.find(group => group.id === pane.groupId)
        const group: Group = loaded ?? { id: pane.groupId, name: ui('群聊'), revision: 0, members: [], leaderId: null }
        const state = groupComposerStates.get(groupComposerScope(group.id)) ?? defaultGroupComposerState
        return <div key={group.id} hidden={!selected}>
          <GroupComposerAdapter group={group} ready={Boolean(loaded?.leaderId)} token={token} settings={settings} models={models} reasoning={reasoning}
            editRequest={editRequest?.round.groupId === group.id ? editRequest : undefined}
            composerState={state} onComposerStateChange={next => updateGroupComposerState(group.id, next)}
            composerProps={{ ...composerProps, activePane: selected, targetLabel: showTargetLabel ? group.name : undefined,
              composerStatus: !loaded ? <div className="shared-workspace-composer__availability" role="status">
                <span>{ui(groupsLoading ? '正在加载群聊，草稿会自动保留。'
                  : groupsError ? '群聊加载失败，草稿已保留，请重新加载。' : '该群聊暂时不可用，草稿已保留。')}</span>
                {!groupsLoading && <button type="button" onClick={onReloadGroups}>{ui('重新加载')}</button>}
              </div> : !loaded.leaderId ? <p role="status">{ui('请先在群聊设置中指定负责人。')}</p> : undefined,
              targetEngine: undefined, onFocusTarget: () => onActivate(pane) }} composerRef={selected ? composerRef : null} onSent={() => {
              const activeAtCompletion = activePaneKeyRef.current
              if (activeAtCompletion === `group:${group.id}`) return
              const focusedAtCompletion = document.activeElement
              window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
                if (activePaneKeyRef.current !== activeAtCompletion) return
                if (focusedAtCompletion instanceof HTMLElement && focusedAtCompletion.isConnected
                  && !focusedAtCompletion.closest('[hidden]')) focusedAtCompletion.focus({ preventScroll: true })
              }))
            }} />
        </div>
      })}
      {composerProps.showTokenUsage !== false && (groupId || panes.some(pane => pane.kind === 'chat')) && <div className="shared-workspace-composer__usage">
        <ComposerTokenUsage key={activePaneKey} token={token}
          threadId={groupId ? undefined : composerProps.threadId} engine={composerProps.composerEngine}
          isRunning={groupId ? composerGroup?.status === 'active' : composerProps.isReplying}
          conversations={groupId ? composerGroup?.members.flatMap(({ engine, threadId }) => engine !== 'external-agent' && threadId ? [{ engine, threadId }] : []) : composerProps.usageConversations}
          conversationLabel={groupId ? ui('当前群聊 Token') : undefined} />
      </div>}
    </div>, host)}
  </SharedQueueEditor>
}
