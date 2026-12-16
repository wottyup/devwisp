import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Tabs } from '@base-ui/react/tabs'
import type { AppTheme } from '../lib/themePreferences'
import type { ClaudeCodePermissionMode, CodexApprovalPolicy, DeepSeekAgentPreset, DeepSeekPermissionMode } from '../lib/devwispClient'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { sortGptModelOptions } from '../lib/modelOptionOrder'
import type { ChatEngine, ComposerMenuOption } from './chatTypes'
import { Check, ChevronDown, ChevronRight, Lock, UsersRound } from './common/Icons'
import './ComposerPreferences.css'

export interface ComposerPreferencesProps {
  agentOptions: ComposerMenuOption[]
  approvalPolicyUpdating: boolean
  authorizationOptions: ComposerMenuOption[]
  canCompose: boolean
  canConfigure: boolean
  claudeModelOptions: ComposerMenuOption[]
  claudePermissionModeOptions: ComposerMenuOption[]
  composerEngine: ChatEngine
  composerReasoningOptions: ComposerMenuOption[]
  composerSelectedEffort: string
  composerSelectedModel: string
  deepseekAgentPresetLocked: boolean
  deepseekAgentPresetsAvailable: boolean
  selectedDeepseekTeamEnabled: boolean
  deepseekTeamsAvailable: boolean
  onDeepseekTeamEnabledChange: (enabled: boolean) => void
  isRunning: boolean
  editingQueuedMessageId: string | null
  modelOptions: ComposerMenuOption[]
  onApprovalPolicyChange: (approvalPolicy: CodexApprovalPolicy) => void
  onClaudePermissionModeChange: (mode: ClaudeCodePermissionMode) => void
  onDeepseekPermissionModeChange: (mode: DeepSeekPermissionMode) => void
  open: boolean
  keepMounted?: boolean
  onOpenChange: (open: boolean) => void
  portalTheme: AppTheme
  portalThemeStyle: CSSProperties
  onAgentChange: (preset: DeepSeekAgentPreset) => void
  onEffortChange: (effort: string) => void
  onModelChange: (model: string) => void
  selectedApprovalPolicy: CodexApprovalPolicy
  selectedClaudePermissionMode: ClaudeCodePermissionMode
  selectedDeepseekAgentPreset: DeepSeekAgentPreset
  selectedDeepseekPermissionMode: DeepSeekPermissionMode
  showCodexPreferences: boolean
  temporaryPreferences: boolean
  temporaryPreferencesToggle: ReactNode
  webTools: ReactNode
}

type Section = 'model' | 'effort' | 'approval' | 'agent' | 'web'
interface ChoiceSection {
  id: Section
  label: string
  value: string
  options: ComposerMenuOption[]
  onChange: (value: string) => void
  disabled: boolean
  hint?: string
}
const optionLabel = (options: ComposerMenuOption[], value: string, fallback: string) => options.find(option => option.value === value)?.label || value || fallback

export function ComposerPreferences(props: ComposerPreferencesProps) {
  useUiLanguage()
  const [active, setActive] = useState<Section>('model')
  const [advanceFrom, setAdvanceFrom] = useState<Section | null>(null)
  const popup = useRef<HTMLDivElement>(null)
  const focusNextSection = useRef(false)
  const isDeepSeek = props.composerEngine === 'deepseek-harness'
  const models = props.showCodexPreferences ? sortGptModelOptions(props.modelOptions) : props.claudeModelOptions
  const modelLabel = optionLabel(models, props.composerSelectedModel, ui('读取模型…'))
  const effortLabel = optionLabel(props.composerReasoningOptions, props.composerSelectedEffort, 'default')
  const permissionValue = isDeepSeek ? props.selectedDeepseekPermissionMode : props.showCodexPreferences ? props.selectedApprovalPolicy : props.selectedClaudePermissionMode
  const permissionOptions = props.showCodexPreferences ? props.authorizationOptions : props.claudePermissionModeOptions
  const editingQueue = Boolean(props.editingQueuedMessageId)
  const agentHint = !props.deepseekAgentPresetsAvailable ? ui('后端更新后可选择 Agent 模式')
    : props.deepseekAgentPresetLocked ? ui('此对话的 Agent 模式已锁定，请新建对话后切换。') : ui('首次发送后锁定 Agent 模式')
  const teamHint = !props.deepseekTeamsAvailable ? ui('后端更新后可启用智能体团队协作')
    : props.selectedDeepseekAgentPreset === 'minimal' ? ui('精简 Agent 不提供团队协作')
      : props.isRunning ? ui('回复结束后可切换团队协作')
        : editingQueue ? ui('编辑排队消息时不可修改团队协作')
          : ui('通过共享任务板协调多个智能体的分工与进度；启用后从下一轮生效，可能增加 token 开销。')
  const teamDisabled = !props.canConfigure || !props.deepseekTeamsAvailable || props.selectedDeepseekAgentPreset === 'minimal' || props.isRunning || editingQueue
  const sections: ChoiceSection[] = [
    { id: 'model', label: ui('模型'), value: props.composerSelectedModel, options: models, onChange: props.onModelChange,
      disabled: !props.canConfigure || models.length === 0 },
    { id: 'effort', label: ui('思考'), value: props.composerSelectedEffort, options: props.composerReasoningOptions, onChange: props.onEffortChange,
      disabled: !props.canConfigure || props.composerReasoningOptions.length === 0 },
    { id: 'approval', label: ui('授权'), value: permissionValue, options: permissionOptions,
      onChange: value => isDeepSeek ? props.onDeepseekPermissionModeChange(value as DeepSeekPermissionMode)
        : props.showCodexPreferences ? props.onApprovalPolicyChange(value as CodexApprovalPolicy) : props.onClaudePermissionModeChange(value as ClaudeCodePermissionMode),
      disabled: !props.canCompose || editingQueue || props.approvalPolicyUpdating,
      hint: editingQueue ? ui('编辑排队消息时不可修改授权模式') : props.approvalPolicyUpdating ? ui('授权更新中') : undefined },
    ...(isDeepSeek ? [{ id: 'agent' as const, label: ui('智能体'), value: props.selectedDeepseekAgentPreset, options: props.agentOptions,
      onChange: (value: string) => props.onAgentChange(value as DeepSeekAgentPreset),
      disabled: !props.canConfigure || !props.deepseekAgentPresetsAvailable || props.deepseekAgentPresetLocked || editingQueue, hint: agentHint }] : []),
  ]
  const visibleActive = active === 'web' || sections.some(section => section.id === active) ? active : 'model'
  const selectSection = (section: Section) => {
    setActive(section)
    // A new category starts at its first option, even after scrolling a long model list.
    popup.current?.querySelectorAll<HTMLElement>('.composer-settings__panel').forEach(panel => { panel.scrollTop = 0 })
  }
  const selectOption = (section: ChoiceSection, value: string) => {
    section.onChange(value)
    setAdvanceFrom(section.id)
  }
  useLayoutEffect(() => {
    if (!advanceFrom) return
    // Resolve the next category after a model change updates its supported efforts.
    const next = sections.slice(sections.findIndex(section => section.id === advanceFrom) + 1).find(candidate => !candidate.disabled && candidate.options.length > 0)?.id
      ?? (props.composerEngine === 'antigravity' ? 'web' : undefined)
    setAdvanceFrom(null)
    if (next) {
      focusNextSection.current = true
      selectSection(next)
    } else props.onOpenChange(false)
  }, [advanceFrom, sections, props.composerEngine, props.onOpenChange])
  useLayoutEffect(() => {
    if (!focusNextSection.current) return
    focusNextSection.current = false
    const panel = popup.current?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]):not([inert])')
    const option = panel?.querySelector<HTMLElement>('button[aria-pressed="true"]:not(:disabled)')
      ?? panel?.querySelector<HTMLElement>('button:not(:disabled)')
    option?.focus({ preventScroll: true })
  }, [visibleActive])
  return <div className={`composer-menu composer-settings${props.open ? ' composer-menu--open' : ''}`}>
    <Popover.Root open={props.open} onOpenChange={open => props.onOpenChange(open)}>
      <Popover.Trigger className="composer-menu__trigger composer-settings__trigger" type="button"
        aria-label={uiFormat('对话设置，模型：{0}，思考：{1}', modelLabel, effortLabel)}
        data-tooltip={props.temporaryPreferences ? ui('仅本次：发送后恢复原模型和思考等级') : undefined}>
        <span className="composer-menu__value composer-settings__model">{modelLabel}</span>
        <span className="composer-settings__separator" aria-hidden="true">·</span>
        <span className="composer-settings__effort">{effortLabel}</span>
        {props.temporaryPreferences ? <span className="composer-settings__temporary-dot" aria-label={ui('仅本次')} /> : null}
        <ChevronDown size={12} aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal keepMounted={props.keepMounted ?? true}>
        <div className={`composer-portal-theme remote-shell--theme-${props.portalTheme}`} style={{ ...props.portalThemeStyle, '--mobile-font-offset': 'calc(var(--user-font-offset, 0px) + var(--device-font-offset, 0px))', display: 'contents' } as CSSProperties}>
          <Popover.Positioner className="composer-settings__positioner" side="top" align="start" sideOffset={8} collisionPadding={8}>
            <Popover.Popup ref={popup} className="composer-menu__popover composer-settings__popup" aria-label={ui('对话设置')}>
              <Tabs.Root className="composer-settings__layout" orientation="vertical" value={visibleActive} onValueChange={value => selectSection(value as Section)}>
                <div className="composer-settings__sidebar">
                  <Tabs.List className="composer-settings__nav" activateOnFocus aria-label={ui('设置分类')}>
                  {sections.map(section => <Tabs.Tab key={section.id} value={section.id} className="composer-settings__category" type="button"
                    onPointerEnter={event => { if (event.pointerType === 'mouse') selectSection(section.id) }}
                    onKeyDown={event => {
                      if (event.key !== 'ArrowRight') return
                      event.preventDefault()
                      popup.current?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]):not([inert]) button:not(:disabled)')?.focus()
                    }}>
                    <span className="composer-settings__category-copy"><span>{section.label}</span><small>{optionLabel(section.options, section.value, ui('暂无可用选项'))}</small></span>
                    {section.id === 'agent' && props.deepseekAgentPresetLocked ? <Lock size={12} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                  </Tabs.Tab>)}
                  <Tabs.Tab value="web" className="composer-settings__category" type="button"
                    onPointerEnter={event => { if (event.pointerType === 'mouse') selectSection('web') }}>
                    <span>{ui('网页工具')}</span><ChevronRight size={13} aria-hidden="true" />
                  </Tabs.Tab>
                  </Tabs.List>
                  {isDeepSeek ? <div className="composer-settings__team" data-tooltip={teamHint}>
                    <button type="button" role="switch" className="composer-settings__team-switch" aria-label={ui('启用智能体团队协作')}
                      aria-checked={props.selectedDeepseekTeamEnabled} aria-description={teamHint} disabled={teamDisabled}
                      onClick={() => props.onDeepseekTeamEnabledChange(!props.selectedDeepseekTeamEnabled)}>
                      <UsersRound size={13} aria-hidden="true" /><span>{ui('团队协作')}</span>
                      <span className="composer-settings__switch-track" aria-hidden="true"><span /></span>
                    </button>
                    {teamDisabled ? <small className="composer-settings__team-hint">{teamHint}</small> : null}
                  </div> : null}
                </div>
                <div className="composer-settings__content">
                  {sections.map(section => <Tabs.Panel key={section.id} value={section.id} className="composer-settings__panel"
                    onKeyDown={event => {
                      if (event.key === 'ArrowLeft') {
                        event.preventDefault()
                        popup.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
                      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                        const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.composer-settings__option:not(:disabled)')]
                        const index = options.indexOf(document.activeElement as HTMLButtonElement)
                        if (index < 0) return
                        event.preventDefault()
                        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
                          : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
                        options[next]?.focus()
                      }
                    }}>
                    <div className="composer-settings__heading">{section.label}{section.id === 'agent' && props.deepseekAgentPresetLocked ? <Lock size={12} aria-hidden="true" /> : null}</div>
                    {section.hint ? <p className="composer-settings__hint">{section.hint}</p> : null}
                    <div className="composer-settings__options" role="group" aria-label={section.label}>
                      {section.options.map(option => <button type="button" key={option.value}
                        className={`composer-menu__option composer-settings__option${option.value === section.value ? ' composer-menu__option--selected' : ''}`}
                        aria-pressed={option.value === section.value} disabled={section.disabled} onClick={() => selectOption(section, option.value)}>
                        <span className="composer-menu__option-copy"><strong>{option.label}</strong>{option.description ? <small>{option.description}</small> : null}</span>
                        {option.value === section.value ? <Check size={14} aria-hidden="true" /> : null}
                      </button>)}
                      {section.options.length === 0 ? <p className="composer-settings__hint">{ui('暂无可用选项')}</p> : null}
                    </div>
                  </Tabs.Panel>)}
                  <Tabs.Panel value="web" className="composer-settings__panel" keepMounted>
                    <div className="composer-settings__heading">{ui('网页工具')}</div>
                    {props.webTools}
                  </Tabs.Panel>
                </div>
              </Tabs.Root>
              {!editingQueue ? <div className="composer-settings__footer">{props.temporaryPreferencesToggle}</div> : null}
            </Popover.Popup>
          </Popover.Positioner>
        </div>
      </Popover.Portal>
    </Popover.Root>
  </div>
}
