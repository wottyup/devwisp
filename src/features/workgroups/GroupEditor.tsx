import { memberKey } from './client'
import { useAgentChats } from '../agent-chat/context'
import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react'
import { EngineBrandIcon, engineLabel, titleOf } from '../../components/chatShared'
import type { ChatEngine, ComposerMenuOption } from '../../components/chatTypes'
import { Drawer } from '../../components/common/Drawer'
import { ArrowLeft, ArrowRight, Check, MoreHorizontal, Plus, Search, UsersRound, X } from '../../components/common/Icons'
import { createId } from '../../lib/createId'
import { devwispClient, type CodexThread } from '../../lib/devwispClient'
import { sortGptModelOptions } from '../../lib/modelOptionOrder'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import { TranslationSelect } from '../../components/TranslationSelect'
import { refreshGroups, saveGroup, type Group, type Member, type MemberReasoningCatalogs, type MemberSettings } from './client'
import { GroupContextMenu } from './GroupContextMenu'
import { GroupRenameDialog } from './GroupRenameDialog'
import './workgroups.css'
import { AgentConnections } from './AgentConnections'

export function GroupNavigation({ token, groups, activeId: currentActiveId, onSelect, onOpenConcurrent, onEdit, onCreate }: {
  token: string
  groups: Group[]
  activeId: string | null
  onSelect: (id: string) => void
  onOpenConcurrent: (id: string) => void
  onEdit: (group: Group) => void
  onCreate: () => void
}) {
  const agentChats = useAgentChats()
  const activeId = agentChats?.active ? null : currentActiveId
  useUiLanguage()
  const [menu, setMenu] = useState<{ groupId: string; x: number; y: number } | null>(null)
  const [renameGroupId, setRenameGroupId] = useState<string | null>(null)
  const renameTrigger = useRef<HTMLButtonElement | null>(null)
  const groupButtons = useRef(new Map<string, HTMLButtonElement>())
  const touchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchOrigin = useRef<{ x: number; y: number } | null>(null)
  const suppressLongPressClick = useRef(false)

  function clearTouchTimer() {
    if (touchTimer.current) clearTimeout(touchTimer.current)
    touchTimer.current = null
    touchOrigin.current = null
  }

  function showMenu(group: Group, x: number, y: number) {
    setMenu({ groupId: group.id, x, y })
  }

  function closeMenu(restoreFocus = false) {
    const groupId = menu?.groupId
    setMenu(null)
    if (restoreFocus && groupId) window.requestAnimationFrame(() => groupButtons.current.get(groupId)?.focus({ preventScroll: true }))
  }

  function openMenuByKeyboard(event: KeyboardEvent<HTMLButtonElement>, group: Group) {
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
    event.preventDefault()
    const bounds = event.currentTarget.getBoundingClientRect()
    showMenu(group, bounds.left + Math.min(bounds.width / 2, 120), bounds.top + bounds.height / 2)
  }

  function beginTouchMenu(event: TouchEvent<HTMLButtonElement>, group: Group) {
    if (event.touches.length !== 1) return
    clearTouchTimer()
    const touch = event.touches[0]
    touchOrigin.current = { x: touch.clientX, y: touch.clientY }
    const x = touch.clientX, y = touch.clientY
    touchTimer.current = setTimeout(() => {
      suppressLongPressClick.current = true
      showMenu(group, x, y)
    }, 520)
  }

  function moveTouchMenu(event: TouchEvent<HTMLButtonElement>) {
    const touch = event.touches[0]
    const origin = touchOrigin.current
    if (touch && origin && (Math.abs(touch.clientX - origin.x) > 10 || Math.abs(touch.clientY - origin.y) > 10)) clearTouchTimer()
  }

  useEffect(() => () => clearTouchTimer(), [])

  const menuGroup = menu ? groups.find(group => group.id === menu.groupId) : undefined
  const renameGroup = groups.find(group => group.id === renameGroupId)
  return <div className="wg-nav">
    <button className="wg-nav__create" type="button" aria-label={ui('新建群聊')} data-tooltip={ui('新建群聊')} onClick={() => { agentChats?.close();onCreate() }}>
      <UsersRound size={16} /><span>{ui('协作群聊')}</span><Plus size={14} />
    </button>
    {groups.map(group => <div className="wg-nav__group-row" key={group.id}>
      <button ref={node => { if (node) groupButtons.current.set(group.id, node); else groupButtons.current.delete(group.id) }}
        className="wg-nav__group-select" type="button" aria-current={activeId === group.id ? 'page' : undefined}
        aria-label={group.name} aria-haspopup="menu" aria-expanded={menu?.groupId === group.id}
        data-tooltip={group.name} onClick={event => {
          if (suppressLongPressClick.current) {
            suppressLongPressClick.current = false
            event.preventDefault()
            return
          }
          agentChats?.close()
          onSelect(group.id)
        }} onContextMenu={event => { event.preventDefault(); showMenu(group, event.clientX, event.clientY) }}
        onKeyDown={event => openMenuByKeyboard(event, group)}
        onTouchStart={event => beginTouchMenu(event, group)} onTouchMove={moveTouchMenu}
        onTouchEnd={clearTouchTimer} onTouchCancel={clearTouchTimer}>
        <UsersRound size={15} /><span>{group.name}</span>
        {group.status && <i className="wg-dot" data-status={group.status} aria-label={ui(group.status === 'blocked' ? '需要处理' : '进行中')} />}
      </button>
      <button className="wg-nav__group-menu" type="button" aria-label={`${group.name} · ${ui('群聊设置')}`}
        aria-haspopup="menu" aria-expanded={menu?.groupId === group.id}
        onClick={event => { event.stopPropagation(); showMenu(group, event.clientX || event.currentTarget.getBoundingClientRect().right, event.clientY || event.currentTarget.getBoundingClientRect().bottom) }}>
        <MoreHorizontal size={16} />
      </button>
    </div>)}
    {menu && menuGroup ? <GroupContextMenu group={menuGroup} x={menu.x} y={menu.y}
      onOpenConcurrent={() => { agentChats?.close();onOpenConcurrent(menu.groupId) }}
      onRename={() => {
        renameTrigger.current = groupButtons.current.get(menuGroup.id) ?? null
        setRenameGroupId(menuGroup.id)
      }}
      onEdit={() => onEdit(menuGroup)}
      onClose={closeMenu} /> : null}
    {renameGroup ? <GroupRenameDialog key={renameGroup.id} token={token} group={renameGroup}
      returnFocusRef={renameTrigger} onClose={() => setRenameGroupId(null)} /> : null}
  </div>
}

const engines: ChatEngine[] = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']
type Step = 'create' | 'members' | 'models' | 'lead'

function MemberModel({ member, options, reasoning, settings, disabled, onChange }: {
  member: Member
  options: ComposerMenuOption[]
  reasoning: MemberReasoningCatalogs
  settings: MemberSettings
  disabled: boolean
  onChange: (changes: Pick<Member, 'model' | 'effort'>) => void
}) {
  if (member.engine === 'external-agent') return <small>{ui('模型由外部 Agent 管理')}</small>
  const preferences = settings(member)
  const inherited = member.engine === 'claude-code' ? preferences.claudeModel : preferences.model
  const inheritedEffort = member.engine === 'claude-code' ? preferences.claudeEffort : preferences.effort
  const catalog = reasoning[member.engine]
  const activeModel = member.model ?? inherited ?? catalog.defaultModel
  const capabilities = activeModel ? catalog.models[activeModel] : undefined
  const supportedEfforts = capabilities?.options ?? []
  const inheritedLabel = options.find(option => option.value === inherited)?.label ?? inherited
  const inheritedLevel = member.model && member.model !== inherited
    ? capabilities?.defaultEffort
    : inheritedEffort
  const usesModelDefault = Boolean(member.model && member.model !== inherited)
  const follows = usesModelDefault
    ? inheritedLevel && supportedEfforts.some(option => option.value === inheritedLevel)
      ? `${ui('默认')} · ${inheritedLevel}`
      : ui('默认')
    : inheritedLevel && supportedEfforts.some(option => option.value === inheritedLevel)
      ? uiFormat('跟随会话 · {0}', inheritedLevel)
      : ui('跟随会话')
  const followChat = inheritedLabel
    ? uiFormat('跟随会话 · {0}', inheritedLabel)
    : options.length || member.model
      ? ui('跟随会话')
      : ui('跟随会话（暂无可选模型）')
  const modelOptions = [
    { value: '', label: followChat },
    ...(!member.model || options.some(option => option.value === member.model) ? [] : [{ value: member.model, label: member.model }]),
    ...options,
  ]
  const validSavedEffort = member.effort && supportedEfforts.some(option => option.value === member.effort)
  const resolvedEffort = validSavedEffort ? member.effort! : capabilities
    ? (supportedEfforts.some(option => option.value === capabilities.defaultEffort)
      ? capabilities.defaultEffort!
      : supportedEfforts[0]?.value ?? '')
    : member.effort ?? ''
  const effortOptions = [
    { value: '', label: follows },
    ...(!capabilities && member.effort ? [{ value: member.effort, label: member.effort }] : []),
    ...supportedEfforts,
  ]
  const selectedEffort = member.effort && capabilities ? resolvedEffort : member.effort ?? ''

  function changeModel(value: string) {
    const model = value || null
    const nextModel = model ?? inherited ?? catalog.defaultModel
    const nextCapabilities = nextModel ? catalog.models[nextModel] : undefined
    const nextOptions = nextCapabilities?.options ?? []
    let effort = member.effort ?? null
    if (effort && nextCapabilities && !nextOptions.some(option => option.value === effort)) {
      effort = nextOptions.some(option => option.value === nextCapabilities.defaultEffort)
        ? nextCapabilities.defaultEffort ?? null
        : nextOptions[0]?.value ?? null
    }
    onChange({ model, effort })
  }

  const selected = member.model ?? ''
  return <div className="wg-member-model" style={{ display: 'grid', gap: 6 }}>
    <TranslationSelect label={uiFormat('{0} 的模型', member.name)} value={selected} options={modelOptions}
      disabled={disabled || (!options.length && !selected)} onChange={changeModel} />
    <TranslationSelect label={ui('思考等级')} value={selectedEffort} options={effortOptions}
      disabled={disabled || !capabilities || supportedEfforts.length === 0}
      onChange={value => onChange({ model: member.model ?? null, effort: value || null })} />
  </div>
}

export function GroupEditor({ token, group, threads, cwd, models, reasoning, settings, onClose, onSaved }: {
  token: string
  group?: Group
  threads: CodexThread[]
  cwd?: string
  models: Record<ChatEngine, ComposerMenuOption[]>
  reasoning: MemberReasoningCatalogs
  settings: MemberSettings
  onClose: () => void
  onSaved: (saved: Group) => void
}) {
  useUiLanguage()
  const [id] = useState(() => group?.id ?? createId())
  const [step, setStep] = useState<Step>(() => {
    if (!group) return 'create'
    return group.members.length && !group.leaderId ? 'models' : 'members'
  })
  const nameInput = useRef<HTMLInputElement>(null)
  const [savedGroup, setSavedGroup] = useState(group)
  const [name, setName] = useState(group?.name ?? '')
  const [members, setMembers] = useState<Member[]>(group?.members ?? [])
  const [leaderId, setLeader] = useState(group?.leaderId ?? null)
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const codexModels = sortGptModelOptions(models.codex)
  const selected = new Set(members.map(member => memberKey(member)))
  const options = step !== 'members' ? [] : threads.filter(thread => !selected.has(thread.id) && !thread.id.startsWith('collaboration:')
    && [titleOf(thread), thread.cwd, engineLabel(thread.engine ?? 'codex')].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
  const saveEmpty = step === 'members' && !members.length && (!!savedGroup?.members.length || name.trim() !== savedGroup?.name)
  const finalStep = step === 'create' || step === 'lead' || saveEmpty
  const canSubmit = name.trim() && (finalStep || members.length) && (step !== 'lead' || leaderId)

  function add(thread: CodexThread) {
    if (selected.has(thread.id)) return
    const engine = thread.engine ?? 'codex'
    const name = thread.name?.trim()
    const base = name && name !== '新对话' ? name.slice(0, 64) : engineLabel(engine)
    let alias = base
    let suffix = 1
    while (members.some(member => member.name === alias)) alias = `${base} ${++suffix}`
    setMembers([...members, { threadId: thread.id, engine, cwd: thread.cwd ?? '', name: alias }])
  }

  function remove(threadId: string) {
    const rest = members.filter(member => memberKey(member) !== threadId)
    setMembers(rest)
    if (threadId === leaderId) setLeader(null)
  }

  function update(member: Member, changes: Partial<Pick<Member, 'name' | 'model' | 'effort' | 'defaultProjectId' | 'resourceIds'>>) {
    setMembers(members.map(other => other === member ? { ...member, ...changes } : other))
  }

  function validatedMembers() {
    return members.map(member => {
      if (member.engine === 'external-agent') return member
      if (!member.effort) return member
      const preferences = settings(member)
      const inherited = member.engine === 'claude-code' ? preferences.claudeModel : preferences.model
      const model = member.model ?? inherited ?? reasoning[member.engine].defaultModel
      const capabilities = model ? reasoning[member.engine].models[model] : undefined
      if (!capabilities || capabilities.options.some(option => option.value === member.effort)) return member
      const effort = capabilities.options.some(option => option.value === capabilities.defaultEffort)
        ? capabilities.defaultEffort
        : capabilities.options[0]?.value ?? null
      return { ...member, effort }
    })
  }

  async function create(engine: ChatEngine) {
    setBusy(true)
    setError('')
    try {
      const thread = await devwispClient.createThread(token, undefined, undefined, createId(), members[0]?.cwd || cwd, engine)
      add({ ...thread, engine })
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('创建会话失败'))
    } finally {
      setBusy(false)
    }
  }

  async function advance() {
    if (busy || !canSubmit) return
    setError('')
    const names = members.map(member => member.name.trim())
    const invalidNames = names.includes('') || new Set(names).size !== members.length
    if (step === 'models' && invalidNames) {
      setError(ui('请为每名成员设置不同的名字。'))
      return
    }
    const next = step === 'members' ? 'models' : 'lead'
    const nextMembers = validatedMembers()
    // Keep edits to an active group atomic. New groups can resume setup after each step.
    if (!finalStep && (group?.leaderId || invalidNames)) {
      setStep(next)
      return
    }
    setBusy(true)
    try {
      const saved = await saveGroup(token, { id, revision: savedGroup?.revision ?? 0, name, leaderId: finalStep ? leaderId : null, members: nextMembers })
      refreshGroups()
      if (finalStep) {
        onSaved(saved)
      } else {
        setSavedGroup(saved)
        setName(saved.name)
        setMembers(saved.members)
        setStep(next)
      }
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('保存失败'))
    } finally {
      setBusy(false)
    }
  }

  const title = ui({
    create: '新建群聊', members: group?.members.length ? '群聊设置' : '添加成员', models: '选择模型', lead: '指定负责人',
  }[step])
  const action = ui(saveEmpty ? '保存' : {
    create: '创建群聊', members: '选择模型', models: '指定负责人', lead: group?.leaderId ? '保存' : '完成设置',
  }[step])
  return <Drawer open placement="center" className="wg-setup" title={title} onClose={onClose} closeDisabled={busy}
    defaultWidth={step === 'create' ? 420 : 570} initialFocusRef={step === 'create' ? nameInput : undefined}
    footer={<div className="wg-editor-actions">
      {error && <span role="alert">{error}</span>}
      {(step === 'models' || step === 'lead') && <button className="wg-button" type="button" disabled={busy}
        onClick={() => { setError(''); setStep(step === 'lead' ? 'models' : 'members') }}>
        <ArrowLeft size={15} />{ui('上一步')}
      </button>}
      <button className="wg-button wg-primary" type="submit" form="wg-editor" disabled={busy || !canSubmit}>
        {finalStep && <Check size={15} />}{action}{!finalStep && <ArrowRight size={15} />}
      </button>
    </div>}>
    <form key={step} className="wg-editor" id="wg-editor" onSubmit={event => { event.preventDefault(); void advance() }}>
      {(step === 'create' || step === 'members') && <label className="wg-group-name">{ui('群名称')}
        <input ref={nameInput} required maxLength={80} disabled={busy} placeholder={ui('例如，客户端开发组')} value={name}
          onChange={event => setName(event.target.value)} />
      </label>}
      {step === 'members' && <>
        {members.length > 0 && <div className="wg-selected" aria-label={ui('群聊成员')}>
          {members.map(member => <button key={memberKey(member)} className="wg-button" type="button" disabled={busy}
            aria-label={uiFormat('移除 {0}', member.name)} onClick={() => remove(memberKey(member))}>
            <EngineBrandIcon engine={member.engine} size={15} /><span>{member.name}</span><X size={13} />
          </button>)}
        </div>}
        <strong className="wg-editor-head">{ui('已有单聊')}</strong>
        <label className="wg-search"><Search size={15} /><input type="search" value={filter} placeholder={ui('搜索已有会话或工作目录')}
          aria-label={ui('搜索已有会话或工作目录')} onChange={event => setFilter(event.target.value)} /></label>
        <div className="wg-options">
          {options.map(thread => <button key={thread.id} type="button" disabled={busy} onClick={() => add(thread)}
            aria-label={uiFormat('添加 {0}', titleOf(thread))}>
            <EngineBrandIcon engine={thread.engine ?? 'codex'} size={18} />
            <span>{titleOf(thread)}<small>{engineLabel(thread.engine ?? 'codex')} · {thread.cwd}</small></span>
            <Plus size={16} />
          </button>)}
          {!options.length && <small>{ui('没有可添加的会话')}</small>}
        </div>
        <strong className="wg-editor-head">{ui('新建会话')}</strong>
        <div className="wg-quick-add">
          {engines.map(engine => <button type="button" className="wg-button" key={engine} disabled={busy}
            onClick={() => void create(engine)} aria-label={uiFormat('新建并添加 {0} 会话', engineLabel(engine))}>
            <EngineBrandIcon engine={engine} />{engineLabel(engine).replace(' Harness', '').replace(' Code', '')}<Plus size={12} />
          </button>)}
        </div>
        <AgentConnections token={token} disabled={busy} onAdd={member => {
          let alias = member.name
          let suffix = 1
          while (members.some(other => other.name === alias)) alias = `${member.name} ${++suffix}`
          setMembers([...members, { ...member, name: alias }])
        }} />
      </>}
      {step === 'models' && <div className="wg-roster">
        {members.map(member => <div className="wg-member-row" key={memberKey(member)}>
          <EngineBrandIcon engine={member.engine} size={18} />
          <input required aria-label={uiFormat('成员名称 · {0}', engineLabel(member.engine))} maxLength={80}
            value={member.name} disabled={busy} onChange={event => update(member, { name: event.target.value })} />
          <MemberModel member={member} options={member.engine === 'external-agent' ? [] : member.engine === 'codex' ? codexModels : models[member.engine]}
            reasoning={reasoning} settings={settings} disabled={busy} onChange={changes => update(member, changes)} />
          {member.kind === 'external_agent' && <div className="wg-agents__form">
            <label>{ui('目标项目 ID（可选）')}<input value={member.defaultProjectId ?? ''} disabled={busy} maxLength={512}
              onChange={event => update(member, { defaultProjectId: event.target.value || null })} /></label>
            <label>{ui('目标资源 ID（逗号分隔）')}<input value={member.resourceIds?.join(', ') ?? ''} disabled={busy}
              onChange={event => update(member, { resourceIds: event.target.value.split(/[,，]/).map(value => value.trim()).filter(Boolean) })} /></label>
          </div>}
          {member.cwd && <small title={member.cwd}>{member.cwd}</small>}
        </div>)}
      </div>}
      {step === 'lead' && <fieldset className="wg-lead">
        <legend>{ui('负责人分配任务并验收')}</legend>
        {members.filter(member => member.kind !== 'external_agent').map(member => <label key={memberKey(member)}>
          <EngineBrandIcon engine={member.engine} size={18} />
          <span>{member.name}<small>{engineLabel(member.engine)} · {member.model ?? ui('跟随会话')}</small></span>
          <input type="radio" name="leader" required disabled={busy} checked={leaderId === memberKey(member)}
            aria-label={uiFormat('设 {0} 为负责人', member.name)} onChange={() => setLeader(memberKey(member))} />
        </label>)}
      </fieldset>}
    </form>
  </Drawer>
}
