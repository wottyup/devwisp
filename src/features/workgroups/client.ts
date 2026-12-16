import { useCallback, useEffect, useState } from 'react'
import type { ChatEngine, ComposerMenuOption, ComposerPreferences } from '../../components/chatTypes'
import { request, type CodexDocumentAttachment, type CodexImageAttachment, type CodexThreadDetails } from '../../lib/devwispClient'
import { ui, uiFormat, uiMessage } from '../../lib/uiLanguage'
import { watchRemoteRead } from '../../lib/watchRemoteRead'

export interface Member {
  threadId?: string
  memberId?: string
  kind?: 'native' | 'external_agent'
  providerId?: string
  defaultProjectId?: string | null
  resourceIds?: string[]
  capabilities?: string[]
  name: string
  engine: ChatEngine | 'external-agent'
  cwd: string
  model?: string | null
  effort?: string | null
}

export const memberKey = (member: Member) => member.memberId ?? member.threadId ?? ''

export interface Group {
  id: string
  name: string
  revision: number
  members: Member[]
  leaderId: string | null
  status?: Round['status'] | null
  executionConcurrency?: number
}

export interface Job {
  id: string
  member: number
  stage: 'chat' | 'plan' | 'work' | 'branchReview' | 'requirementReview' | 'teamReview' | 'review'
  status: 'pending' | 'sending' | 'running' | 'done' | 'blocked' | 'unknown' | 'superseded' | 'stopped'
  title: string
  phase?: string
  progress?: string
  externalTaskId?: string
  externalState?: string
  externalObservation?: string
  externalResult?: Record<string, unknown>
  turnId?: string
  startedAt?: string
  finishedAt?: string
  attempt: number
  reworkCount?: number
  brief?: string
  next?: string
  feedback: string
  verdict?: 'accept' | 'rework'
  selfCheck?: boolean
  selfCheckVerdict?: 'accept' | 'rework' | null
  teamId?: string
  /** branchReview links its source work; a rework links the rejecting review. */
  parentReviewId?: string
  changedFiles?: string[]
  workspace?: { kind: 'git' | 'paths'; cwd: string; sourceCwd: string; mergeStatus?: string }
  deliveryVersion?: string
  deliveryRefs?: DeliveryRef[]
  reviewRole?: 'taskLeader' | 'requirementLeader' | 'coordinator'
  reviewSnapshot?: ReviewSnapshot
  deliverySnapshot?: DeliverySnapshot
  invalidated?: boolean
  invalidatedReason?: string
  reusedFrom?: string[]
  requestedChanges?: { member: number; reason: string }[]
  reviewState?: ReviewState
  reviewId?: string
}

export interface DeliveryRef {
  jobId: string
  member: number
  attempt: number
  version: string
}

export type ReviewState = 'waiting' | 'pending' | 'running' | 'accepted' | 'blocked' | 'rework'

export interface DeliverySnapshot {
  roundId: string
  jobId: string
  attempt: number
  kind: 'git' | 'paths'
  sourceCwd: string
  cwd: string
  commit?: string
  seal: string
  changedFiles: string[]
  fileDigests: Record<string, string | null>
}

/** create_review_snapshot(run, jobId, attempt=...) freezes each leaf delivery.
 * Reviewer inputs select deliveryRefs and retain the same fingerprint.
 */
export interface ReviewSnapshot {
  status: 'passed' | 'blocked' | 'conflict'
  fingerprint: string
  deliveryRefs: DeliveryRef[]
  evidence?: string
  deliveries?: DeliverySnapshot[]
  repositories?: { source: string; cwd: string; sourceHead: string; head: string; status: string; kind?: 'git' | 'paths' }[]
}

export interface ReviewCheckpoint {
  member: number
  status: ReviewState
  jobId?: string
  reusedFrom?: string[]
}

export interface ReviewProgress {
  total: number
  delivered: number
  approved: number
  inReview: number
  awaitingReview: number
  blocked: number
  reworking: number
  requirement: ReviewCheckpoint
  final: ReviewCheckpoint
}

export interface Round {
  id: string
  groupId: string
  revision: number
  mode: 'chat' | 'develop'
  text: string
  attachments?: RoundAttachmentSummary[]
  createdAt: string
  members: Member[]
  leader: number
  target: number
  status: 'queued' | 'active' | 'blocked' | 'stopping' | 'stopped' | 'complete'
  paused?: boolean
  jobs: Job[]
  workflowVersion?: number
  requirement?: Requirement
  teams?: Team[]
  mergeCheck?: MergeCheck
  reviewProgress?: ReviewProgress
}

export interface Requirement {
  id: string
  title: string
  coordinator: number
  status: Round['status']
  totalReviewId?: string
  reviewLeader?: number
  reviewId?: string
}

export interface Team {
  id: string
  requirementId: string
  title: string
  leader: number
  members: number[]
  status: 'pending' | 'working' | 'reviewing' | 'accepted' | 'blocked' | 'rework' | 'stopped'
  reviewId?: string
  parentReviewId?: string
  reviewProgress?: { total: number; approved: number; inReview: number; blocked: number }
}

export interface MergeCheck {
  status: 'pending' | 'passed' | 'conflict' | 'merged' | 'blocked'
  evidence?: string
  repositories?: { source: string; cwd: string; sourceHead: string; head: string; status: string }[]
}

/** Includes all active requirements, independent of the paginated transcript. */
export interface GroupOverview {
  group: Group
  requirements: Round[]
  teams: (Team & { roundId: string })[]
  totalReview: { coordinator: string | null; status: 'idle' | 'active' | 'blocked'; pending: number; accepted: number;
    waiting?: number; reviewing?: number; blocked?: number }
  resources: { concurrency: number; running: number; memberCount: number }
}

export interface RoundAttachmentSummary {
  kind: 'image' | 'document'
  name: string
  mediaType?: CodexImageAttachment['mediaType']
  textLength?: number
  original?: boolean
}

interface Detail {
  job: Job & { instruction: string; scope: string[]; reason: string; evidence?: string }
  thread: CodexThreadDetails | null
}

export interface HistoryPage {
  group: Group
  rounds: Round[]
  before: number | null
}

export interface Submission {
  id: string
  text: string
  revision: number
  mode: Round['mode']
  targetId: string | null
  settings: Record<string, ComposerPreferences & { memberEffort?: string | null }>
  images?: CodexImageAttachment[]
  documents?: CodexDocumentAttachment[]
}

const base = '/api/v1/workgroups'
export const groupEvents = ['devwisp:workgroups-changed']
export const refreshGroups = () => window.dispatchEvent(new Event(groupEvents[0]))
export type MemberSettings = (member: Member) => ComposerPreferences

export interface MemberModelReasoning {
  options: ComposerMenuOption[]
  defaultEffort?: string
}

export interface MemberReasoningCatalog {
  models: Record<string, MemberModelReasoning>
  defaultModel?: string
}

export type MemberReasoningCatalogs = Record<ChatEngine, MemberReasoningCatalog>

export function useGroupList(token: string) {
  return useGroupListState(token).groups
}

export function useGroupListState(token: string) {
  const [state, setState] = useState<{ groups: Group[]; loading: boolean; error: string }>({ groups: [], loading: true, error: '' })
  useEffect(() => watchRemoteRead(() => request<Group[]>(token, base), {
    events: groupEvents,
    onValue: (groups) => {
      if (!Array.isArray(groups)) throw new Error(ui('群聊加载失败，请重新加载。'))
      setState({ groups, loading: false, error: '' })
    },
    onError: reason => setState(current => ({ ...current, loading: false,
      error: reason instanceof Error ? uiMessage(reason.message) : ui('群聊加载失败，请重新加载。') })),
  }), [token])
  const reload = useCallback(() => {
    setState(current => ({ ...current, loading: true, error: '' }))
    refreshGroups()
  }, [])
  return { ...state, reload }
}

export function saveGroup(token: string, group: Group) {
  const { name, revision, leaderId, executionConcurrency } = group
  const members = group.members.map(member => member.kind === 'external_agent'
    ? { memberId: memberKey(member), kind: member.kind, providerId: member.providerId, name: member.name, defaultProjectId: member.defaultProjectId, resourceIds: member.resourceIds, requiredCapabilities: member.capabilities }
    : { threadId: member.threadId, name: member.name, model: member.model ?? null, effort: member.effort ?? null })
  return request<Group>(token, `${base}/${group.id}`, {
    method: 'PUT', body: JSON.stringify({ name, revision, leaderId, members, executionConcurrency, supportsExternalAgents: true }),
  }, { networkRetries: 1 })
}

export function history(token: string, groupId: string, before?: number) {
  return request<HistoryPage>(token, `${base}/${groupId}${before ? '?before=' + before : ''}`)
}

export function readRound(token: string, groupId: string, roundId: string, signal?: AbortSignal) {
  return request<Round>(token, `${base}/${groupId}/rounds/${roundId}`, { signal })
}

export function readRoundImage(token: string, groupId: string, roundId: string, index: number, signal?: AbortSignal) {
  return request<CodexImageAttachment>(token, `${base}/${encodeURIComponent(groupId)}/rounds/${encodeURIComponent(roundId)}/images/${index}`, { signal })
}

export function overview(token: string, groupId: string, signal?: AbortSignal) {
  return request<GroupOverview>(token, `${base}/${groupId}/overview`, { signal })
}

export function sendMessage(token: string, groupId: string, body: Submission) {
  return request<Round>(token, `${base}/${groupId}/messages`, {
    method: 'POST', body: JSON.stringify(body),
  }, { networkRetries: 1 })
}

export function control(token: string, round: Round, action: 'stop' | 'retry') {
  return request<Round>(token, `${base}/${round.groupId}/rounds/${round.id}/control`, {
    method: 'POST', body: JSON.stringify({ action, revision: round.revision }),
  })
}

/** A failed audit can retry while unrelated branches remain active. */
export function canRetry(round: Round) {
  return !round.jobs.some(job => job.status === 'unknown') && (round.status === 'blocked'
    || (round.status === 'active' && round.jobs.some(job => job.status === 'blocked' && !job.invalidated)))
}

export function jobDetail(token: string, round: Round, job: Job, signal: AbortSignal) {
  return request<Detail>(token, `${base}/${round.groupId}/rounds/${round.id}/jobs/${job.id}`, { signal }, { networkRetries: 0 })
}

const phases: Record<string, string> = {
  waitingFiles: '等待其他分支释放文件', waitingChat: '等待会话空闲', starting: '正在启动', reasoning: '正在思考',
  agentMessage: '正在生成回复', fileChange: '正在修改文件', commandExecution: '正在执行命令',
  mcpToolCall: '正在调用工具', dynamicToolCall: '正在调用工具', webSearch: '正在搜索资料',
  approval: '等待确认', plan: '正在整理执行计划',
  waitingResources: '等待执行资源', merging: '正在检查合并',
  checkingFiles: '正在核对交付文件',
  reviewSnapshot: '正在准备审核快照', checkingReview: '正在核对审核版本',
}

export function jobStatus(job: Job) {
  if (job.externalObservation === 'unknown') return ui('连接状态未知')
  if (job.externalState === 'waiting_input') return ui('等待答复')
  if (job.externalState === 'cancelling') return ui('正在停止')
  if (job.invalidated) return ui('审核结论已失效')
  if (job.selfCheck && job.selfCheckVerdict === 'accept') return ui('自检通过（非独立审核）')
  if (job.selfCheck && job.selfCheckVerdict === 'rework') return ui('自检发现问题（非独立审核）')
  if (job.selfCheck) return ui('执行者自检（非独立审核）')
  if (job.status === 'running' && job.phase === 'checkingReview') return ui(phases.checkingReview)
  if (job.verdict === 'accept') return ui('验收通过')
  if (job.verdict === 'rework') return ui('已打回')
  if (job.status === 'done' && job.stage === 'work') return ui('已交付')
  if (['pending', 'running', 'sending'].includes(job.status) && job.phase && phases[job.phase]) return ui(phases[job.phase])
  return ui({
    pending: '等待执行', sending: '正在启动', running: '进行中', done: '已完成',
    stopped: '已停止', unknown: '结果待核对', blocked: '阻塞', superseded: '已重试',
  }[job.status])
}

export function reworkCount(job: Job) {
  return job.feedback ? job.reworkCount ?? Math.max(1, job.attempt - 1) : 0
}

export function stageName(job: Job) {
  if (job.selfCheck) return ui('执行者自检')
  if (job.stage === 'work' && job.feedback) return uiFormat('第 {0} 次返工', reworkCount(job))
  return ui({ chat: '群聊', plan: '拆分任务', work: '执行任务', branchReview: '任务负责人逐支审核',
    requirementReview: '需求负责人二次审核', teamReview: '任务负责人验收', review: '总负责人终审' }[job.stage])
}

export function branches(round: Round) {
  const work = round.jobs.filter((job) => job.stage === 'work')
  return [...new Map(work.map((job) => [job.member, job])).values()]
}
