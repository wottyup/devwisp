import { memberKey } from './client'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EngineBrandIcon } from '../../components/EngineBrandIcon'
import { Settings2 } from '../../components/common/Icons'
import { TranslationSelect } from '../../components/TranslationSelect'
import { useAnchoredOverlayPosition } from '../../components/common/useAnchoredOverlayPosition'
import { composerMenuPosition } from '../../lib/composerMenuPosition'
import type { ChatEngine, ComposerMenuOption } from '../../components/chatTypes'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import { refreshGroups, saveGroup, type Group, type Member, type MemberReasoningCatalogs, type MemberSettings } from './client'

export function MemberPreferences({ group, token, settings, models, reasoning, onSaved, onSavingChange, onSaveMembers }: {
  group: Group
  token: string
  settings: MemberSettings
  models: Record<ChatEngine, ComposerMenuOption[]>
  reasoning: MemberReasoningCatalogs
  onSaved: (saved: Group) => void
  onSavingChange?: (saving: boolean) => void
  onSaveMembers?: (members: Member[]) => Promise<Group>
}) {
  useUiLanguage()
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const position = useAnchoredOverlayPosition(open, toggle, panel, 620, undefined, true)
  const [members, setMembers] = useState(group.members)
  const membersRef = useRef(members)
  membersRef.current = members
  const saving = useRef(false)
  const savedRevision = useRef<number | undefined>(undefined)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [error, setError] = useState('')
  const [effortRequest, setEffortRequest] = useState<{ member: string; serial: number } | null>(null)
  const popoverSupported = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'
  // The standalone group composer predates composer-dock; use the same viewport
  // positioning calculation while anchoring it to that composer's right edge.
  const standaloneComposer = toggle.current?.closest('.wg-compose-box')
  const standaloneBounds = !toggle.current?.closest('.composer-dock') ? standaloneComposer?.getBoundingClientRect() : undefined
  const viewport = typeof window !== 'undefined' ? window.visualViewport : null
  const viewportBounds = { left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
    width: viewport?.width ?? (typeof window === 'undefined' ? 0 : window.innerWidth),
    height: viewport?.height ?? (typeof window === 'undefined' ? 0 : window.innerHeight) }
  const standaloneWidth = standaloneBounds ? Math.max(0, Math.min(620, standaloneBounds.width, viewportBounds.width - 16)) : 0
  const opener = toggle.current?.getBoundingClientRect()
  const panelPosition = position && standaloneBounds && opener
    ? { ...composerMenuPosition({ left: standaloneBounds.right - standaloneWidth, top: opener.top, bottom: opener.bottom },
      { width: standaloneWidth, height: Math.min(340, panel.current?.scrollHeight ?? 340) }, viewportBounds), width: standaloneWidth }
    : position

  useLayoutEffect(() => {
    const element = panel.current
    if (!open || !popoverSupported || !element) return
    element.showPopover()
    return () => {
      if (element.matches(':popover-open')) element.hidePopover()
    }
  }, [open, popoverSupported])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !toggle.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      toggle.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  useEffect(() => {
    membersRef.current = group.members
    setMembers(group.members)
    if (group.revision !== savedRevision.current) {
      setStatus('idle')
      setError('')
    }
  }, [group.revision])

  async function saveMembers(next: Member[]) {
    if (saving.current) return false
    const previous = membersRef.current
    saving.current = true
    membersRef.current = next
    setMembers(next)
    setStatus('saving')
    setError('')
    onSavingChange?.(true)
    try {
      const saved = onSaveMembers ? await onSaveMembers(next) : await saveGroup(token, { ...group, members: next })
      savedRevision.current = saved.revision
      membersRef.current = saved.members
      setMembers(saved.members)
      setStatus('saved')
      onSaved(saved)
      if (!onSaveMembers) refreshGroups()
      return true
    } catch (reason) {
      membersRef.current = previous
      setMembers(previous)
      setStatus('failed')
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('保存失败'))
      return false
    } finally {
      saving.current = false
      onSavingChange?.(false)
    }
  }

  async function update(member: Member, changes: Partial<Pick<Member, 'model' | 'effort'>>) {
    if (saving.current) return false
    const next = membersRef.current.map(current => memberKey(current) === memberKey(member) ? { ...current, ...changes } : current)
    if (next.every((current, index) => current.model === membersRef.current[index]?.model
      && current.effort === membersRef.current[index]?.effort)) return true
    return saveMembers(next)
  }

  function modelChoices(member: Member) {
    if (member.engine === 'external-agent') return { inherited: undefined, display: ui('由 Agent 管理'), options: [], selected: '' }
    const preferences = settings(member)
    const inherited = member.engine === 'claude-code' ? preferences.claudeModel : preferences.model
    const options = models[member.engine]
    const selected = member.model ?? ''
    const resolved = member.model ?? inherited ?? reasoning[member.engine].defaultModel
    return {
      inherited,
      display: resolved ? options.find(option => option.value === resolved)?.label ?? resolved : undefined,
      options: [
        { value: '', label: inherited
          ? uiFormat('跟随会话 · {0}', options.find(option => option.value === inherited)?.label ?? inherited)
          : options.length || member.model ? ui('跟随会话') : ui('跟随会话（暂无可选模型）') },
        ...(!member.model || options.some(option => option.value === member.model) ? [] : [{ value: member.model, label: member.model }]),
        ...options,
      ],
      selected,
    }
  }

  function effortChoices(member: Member) {
    if (member.engine === 'external-agent') return { capabilities: undefined, display: ui('由 Agent 管理'), options: [], selected: '' }
    const preferences = settings(member)
    const inheritedModel = member.engine === 'claude-code' ? preferences.claudeModel : preferences.model
    const inheritedEffort = member.engine === 'claude-code' ? preferences.claudeEffort : preferences.effort
    const catalog = reasoning[member.engine]
    const model = member.model ?? inheritedModel ?? catalog.defaultModel
    const capabilities = model ? catalog.models[model] : undefined
    const options = capabilities?.options ?? []
    const customModel = Boolean(member.model && member.model !== inheritedModel)
    const inheritedLevel = customModel ? capabilities?.defaultEffort
      : inheritedEffort && (!capabilities || options.some(option => option.value === inheritedEffort))
        ? inheritedEffort : capabilities?.defaultEffort
    const followLabel = customModel
      ? inheritedLevel && options.some(option => option.value === inheritedLevel)
        ? `${ui('默认')} · ${inheritedLevel}` : ui('默认')
      : inheritedLevel && options.some(option => option.value === inheritedLevel)
        ? uiFormat('跟随会话 · {0}', inheritedLevel) : ui('跟随会话')
    const fallbackEffort = capabilities?.defaultEffort && options.some(option => option.value === capabilities.defaultEffort)
      ? capabilities.defaultEffort : options[0]?.value ?? ''
    // Empty means inherit the active session's level, or use this model's
    // default when the member selected a different model. Do not select that
    // fallback option unless the member explicitly saved an incompatible level.
    const selected = member.effort
      ? capabilities
        ? options.some(option => option.value === member.effort) ? member.effort : fallbackEffort
        : member.effort
      : ''
    return { capabilities, display: selected || inheritedLevel || ui('默认'), options: [
      { value: '', label: followLabel },
      ...(!capabilities && member.effort ? [{ value: member.effort, label: member.effort }] : []),
      ...options,
    ], selected }
  }

  async function changeModel(member: Member, value: string) {
    if (member.engine === 'external-agent') return
    const model = value || null
    const choices = modelChoices(member)
    const nextModel = model ?? choices.inherited ?? reasoning[member.engine].defaultModel
    const capabilities = nextModel ? reasoning[member.engine].models[nextModel] : undefined
    const options = capabilities?.options ?? []
    let effort = member.effort ?? null
    if (effort && capabilities && !options.some(option => option.value === effort)) {
      effort = options.some(option => option.value === capabilities.defaultEffort)
        ? capabilities.defaultEffort ?? null
        : options[0]?.value ?? null
    }
    if (await update(member, { model, effort }) && capabilities?.options.length) {
      setEffortRequest(current => ({ member: memberKey(member), serial: (current?.serial ?? 0) + 1 }))
    }
  }

  return <div className="wg-member-preferences">
    <button ref={toggle} type="button" className="wg-preferences-toggle" aria-label={ui('成员模型设置')} title={ui('成员模型设置')}
      aria-expanded={open} aria-controls="wg-member-preferences-panel"
      disabled={saving.current} onClick={() => setOpen(value => !value)}>
      <Settings2 size={15} /><span className="wg-preferences-label">{ui('成员模型')}</span><span className="wg-preferences-hint">{ui('思考等级')}</span>
    </button>
    {open && <div ref={panel} className="wg-preferences-panel" id="wg-member-preferences-panel"
      popover={popoverSupported ? 'manual' : undefined} style={panelPosition ?? { visibility: 'hidden' }}>
      {members.map(member => {
        if (member.engine === 'external-agent') return <div className="wg-preferences-row" key={memberKey(member)}>
          <EngineBrandIcon engine={member.engine} size={17} /><strong>{member.name}</strong><small>{ui('模型由外部 Agent 管理')}</small>
        </div>
        const model = modelChoices(member)
        const effort = effortChoices(member)
        const disabled = saving.current
        return <div className="wg-preferences-row" key={memberKey(member)}>
          <EngineBrandIcon engine={member.engine} size={17} />
          <strong title={member.name}>{member.name}</strong>
          <div className="wg-preferences-field wg-preferences-model-field">
            <TranslationSelect label={uiFormat('{0} 的模型', member.name)} value={model.selected} options={model.options}
              hideLabel className="wg-preferences-model" disabled={disabled || (!models[member.engine].length && !member.model)}
              displayLabel={model.display}
              onChange={value => { void changeModel(member, value) }} />
          </div>
          <div className="wg-preferences-field wg-preferences-effort-field">
            <TranslationSelect label={uiFormat('{0} 的思考等级', member.name)} value={effort.selected} options={effort.options}
              hideLabel className="wg-preferences-effort" placement="side" menuWidth={150} displayLabel={effort.display}
              openRequest={effortRequest?.member === memberKey(member) ? effortRequest.serial : undefined}
              disabled={disabled || !effort.capabilities || effort.capabilities.options.length === 0}
              onChange={value => { void update(member, { model: member.model ?? null, effort: value || null }) }} />
          </div>
        </div>
      })}
      <p className="wg-preferences-status" aria-live="polite" data-status={status}>
        {status === 'saving' ? ui('正在保存…') : status === 'saved' ? ui(onSaveMembers ? '已修改，保存排队消息后生效' : '已保存') : error || (status === 'failed' ? ui('保存失败') : '')}
      </p>
    </div>}
  </div>
}
