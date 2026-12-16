import type { ProjectAddressBook, ProjectAddressChange } from './projectAddresses'
import { attachOutputSpeedSocket, observeOutputSpeed } from './liveOutputSpeed'
import { parseHarnessTelemetry, type HarnessTelemetry } from './harnessTelemetry'
import { localUsageQuery, publishLocalUsage, refreshLocalUsage, type LocalUsageFilter, type LocalUsageResponse } from './localUsage'
import { loadConversationUsage } from './conversationUsage'
import { deleteThreadTransportCache, readThreadTransportCache, writeThreadTransportCache, type ThreadTransportSnapshot } from './threadTransportCache'
import { eventTimestamp } from './turnTiming'
import { parseStructuredAssistantQuestions, type MessageChoiceGroup } from './messageChoices'
import { readWorkspaceOperation, type WorkspaceOperationProgress } from './workspaceOperationStream'
import { readHistoryDownload } from './historyDownload'
import type { WebSource } from './webActivity'

export interface CodexThread {
  /** Read-only search context; never a complete history cache. */
  historyPartial?: boolean
  continuationTurnId?: string | null
  id: string
  engine?: 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity'
  name?: string | null
  preview?: string
  cwd?: string
  updatedAt?: number | string
  historyRevision?: string
  createdAt?: number | string
  status?: { type?: string }
  canInterrupt?: boolean
  deepseekAgentPreset?: DeepSeekAgentPreset
  deepseekTeamEnabled?: boolean
  deepseekAgentPresetLocked?: boolean
}

export interface MCPApprovalScope {
  serverName: string
  toolName: string
}

export interface MCPApprovalGrant {
  id: string
  scope: 'tool' | 'server'
  serverName: string
  toolName?: string
}

export type SshMcpAuthentication = 'agent' | 'key' | 'password'
export type SshMcpHostGroup = 'prod' | 'staging' | 'dev'
export type SshMcpRole = 'viewer' | 'operator' | 'admin'
export type SshMcpApprovalPolicy = 'auto' | 'ask-all' | 'ask-destructive' | 'deny'
export interface SshMcpProfile {
  name: string
  displayName?: string
  host: string
  port: number
  user: string
  auth: SshMcpAuthentication
  keyRef?: string
  password?: string
  hasPassword?: boolean
  group: SshMcpHostGroup
  role: SshMcpRole
  readOnly: boolean
  approvalPolicy: SshMcpApprovalPolicy
  trustedHostKey?: string
  workdir?: string
}
export interface SshMcpSettings {
  profiles: SshMcpProfile[]
  available: boolean
  configured: boolean
  deepseekSupported?: boolean
  claudeSupported: boolean
}
export type WebToolsProvider = 'none' | 'searxng' | 'tavily' | 'deepseek'
export const webToolsSettingsChanged = 'devwisp:web-tools-settings-changed'
export interface WebToolsSettings {
  provider: WebToolsProvider
  endpoint: string
  allowPrivateNetwork: boolean
  hasApiKey: boolean
  configured: boolean
}
export interface WebToolsCapabilities {
  engines: Record<string, { search: boolean; fetch: boolean }>
}
export interface WebToolsTestResult {
  ok: boolean
  sourceCount: number
}
export interface WebToolsSettingsUpdate {
  provider?: WebToolsProvider
  endpoint?: string
  allowPrivateNetwork?: boolean
  apiKey?: string | null
}

export type TranslationProvider = 'google' | 'microsoft' | 'deepl' | 'codex' | 'claude' | 'chat' | 'anthropic' | 'responses'
export type TranslationApiProtocol = Extract<TranslationProvider, 'chat' | 'anthropic' | 'responses'>
export type TranslationStyle = 'natural' | 'formal'
export interface QueuedTranslationConfig {
  provider: TranslationProvider
  profileId?: string
  style: TranslationStyle
}

export interface TranslationProviderConfig {
  configured: boolean
  hasKey: boolean
  region: string
  plan: 'free' | 'pro'
  baseUrl: string
  model: string
  profiles: TranslationProfileConfig[]
}

export interface TranslationProfileConfig extends Omit<TranslationProviderConfig, 'profiles'> {
  id: string
  name: string
}

export interface TranslationConfigResponse {
  providers: Record<TranslationProvider, TranslationProviderConfig>
}

export interface TranslationConfigInput {
  name?: string
  apiKey?: string
  clearKey?: boolean
  region?: string
  plan?: string
  baseUrl?: string
  model?: string
}

export type NativeEngine = 'codex' | 'claude'
export type NativeConfigApplyStatus = 'reloaded' | 'pending' | 'next_connect' | 'failed' | 'next_turn' | 'unchanged' | 'saved'
export type NativeEngineProtocol = 'responses' | 'anthropic' | 'chat'
export type ClaudeModelRole = 'sonnet' | 'opus' | 'fable' | 'haiku'
export interface NativeModelMapping { displayName: string; model: string }
export interface NativeEngineProfile {
  id: string
  name: string
  baseUrl: string
  hasKey: boolean
  authMode: 'bearer' | 'api_key'
  protocol: NativeEngineProtocol
  model: string
  models: Partial<Record<ClaudeModelRole, NativeModelMapping>>
}
export interface NativeEngineProfileInput extends Omit<NativeEngineProfile, 'id' | 'hasKey'> {
  profileId?: string
  apiKey: string
  expectedRevision: string
  expectedNativeRevision?: string
  apply?: boolean
}
export interface NativeEngineConnectionResult {
  ok: boolean
  results: Array<{ model: string; ok: boolean; latencyMs: number; message: string }>
}

export interface NativeEngineConfig {
  engine: NativeEngine
  path: string
  exists: boolean
  baseUrl: string
  hasKey: boolean
  authMode: 'bearer' | 'api_key'
  enabled: boolean
  currentProvider: string
  revision: string
  reloadPending: boolean
  protocol: NativeEngineProtocol
  model: string
  models: Partial<Record<ClaudeModelRole, NativeModelMapping>>
  profilesRevision: string
  profiles: NativeEngineProfile[]
  activeProfileId: string | null
  viaGateway?: boolean
  supportedProtocols?: NativeEngineProtocol[]
}

export interface NativeEngineProfileSaveResult {
  profileId: string
  applied: boolean
  applyError?: string
  applyStatus: NativeConfigApplyStatus
  config: NativeEngineConfig
}

export interface NativeEngineConfigSaveResult {
  engine: NativeEngine
  path: string
  revision: string
  changed: boolean
  applyStatus: NativeConfigApplyStatus
  reloadPending: boolean
}

export interface WorkspaceUploadProgress {
  loaded: number
  total: number
  confirming: boolean
}

export interface CodexThreadDetails extends CodexThread {
  turns?: unknown[]
  historyContentRevision?: string
  devwispWorkspaceChanges?: Record<string, unknown>
}

export type ClaudeCodePermissionMode = 'default' | 'manual' | 'acceptEdits' | 'auto' | 'bypassPermissions' | 'dontAsk' | 'plan'

export type DeepSeekAgentPreset = 'standard' | 'ptc' | 'minimal' | 'cordis' | 'legacy'
export const deepSeekAgentPresets: DeepSeekAgentPreset[] = ['standard', 'ptc', 'minimal', 'cordis']

export type DeepSeekPermissionMode = 'read-only' | 'workspace-write' | 'full-access-ask' | 'danger-full-access' | 'plan'
export const deepSeekPermissionModes: DeepSeekPermissionMode[] = ['read-only', 'workspace-write', 'full-access-ask', 'danger-full-access', 'plan']
export interface HarnessQuestion {
  id: string
  question: string
  header?: string
  detail?: string
  options?: { label: string; description?: string }[]
  multiSelect?: boolean
  intent?: { kind: string; approve?: string; reject?: string; always?: string }
}
export interface HarnessQuestionRequest {
  threadId: string
  turnId: string
  questionId: string
  questions: HarnessQuestion[]
}
export type HarnessQuestionResponse = { cancelled: true } | { answers: { id: string; selected: string[]; custom?: string }[] }

export interface HarnessSetupStatus {
  installed: boolean
  sdkVersion: string | null
  requiredVersion: string
  python: string
  executable: string
  checked: boolean
  busy: boolean
  operation: string
  message: string
}

export interface HarnessBridgeStatus {
  nativeExists: boolean
  handedOff: boolean
  running: boolean
  sessionId: string
  home: string
  workspace: string
  providerNote: string
}

export interface DeepSeekModel {
  model: string
  displayName: string
}

export interface AntigravityStatus {
  installed: boolean
  available: boolean
  authenticated: boolean | null
  version: string | null
  models: CodexModel[]
  loginCommand: string
  error: string | null
}

export interface AntigravityQuota {
  status: 'ok' | 'error' | 'signInRequired' | 'notInstalled'
  source: 'official-api' | 'official-cli' | null
  plan: string | null
  updatedAt: number | null
  checkedAt: number
  stale: boolean
  error: string | null
  groups: Array<{ id: string; name: string; buckets: Array<{
    id: string; name: string; window: string
    remainingPercent: number | null; usedPercent: number | null; resetAt: string | null
  }> }>
}

export interface DeepSeekStatus {
  available: boolean
  error: string | null
  hasApiKey: boolean
  model: string
  models?: DeepSeekModel[]
  baseUrl: string
  home: string
  profile: string
  protocol: NativeEngineProtocol
  agentPresets?: DeepSeekAgentPreset[]
  agentTeams?: boolean
  reasoningEffortsByModel?: Record<string, string[]>
}

export interface DeepSeekProfile {
  id: string
  name: string
  model: string
  models?: DeepSeekModel[]
  baseUrl: string
  protocol: NativeEngineProtocol
  hasKey: boolean
}
export interface DeepSeekConfig extends DeepSeekStatus {
  activeProfileModified: boolean
  profilesRevision: string
  activeProfileId: string
  profiles: DeepSeekProfile[]
}
export interface DeepSeekProfileInput {
  profileId?: string
  expectedRevision: string
  name: string
  model: string
  models?: DeepSeekModel[]
  baseUrl: string
  protocol: NativeEngineProtocol
  apiKey: string
  clearKey: boolean
  apply?: boolean
}

export interface ClaudePermissionRequest {
  threadId: string
  permissionId: string
  toolName: string
  command: string
  filePath: string
  cwd: string
  reason: string
}

interface ThreadSyncResponse extends CodexThreadDetails {
  historySync?: {
    revision: string
    baseRevision?: string
    turnIds?: string[]
    itemIds?: Record<string, string[]>
    workspaceTurnIds?: string[]
  }
}

export interface CodexMessageImage {
  name: string
  previewUrl: string
}

export interface CodexDocumentAttachment {
  name: string
  content: string
  sourceFileId?: string
  /** Browser-only identity for the original file and its pending task. */
  localId?: string
}

export interface CodexMessageDocument extends CodexDocumentAttachment {
  charCount: number
}

export interface CodexMessage {
  harness?: HarnessTelemetry
  sources?: WebSource[]
  id: string
  sourceItemId?: string
  role: 'user' | 'assistant'
  text: string
  model?: string
  effort?: string
  originalText?: string
  createdAt: string
  sentAt?: string
  replyStartedAt?: string
  replyDurationMs?: number
  replyError?: string
  turnId?: string
  images?: CodexMessageImage[]
  documents?: CodexMessageDocument[]
  streaming?: boolean
  /** Prefix whose agentMessage items have completed, even while the turn continues. */
  completedTextLength?: number
  questions?: MessageChoiceGroup[]
  choiceItemId?: string
  choicePromptText?: string
  choiceDelivery?: string
  /** Accepted shared-tool policy the server recorded for this turn's first user message. */
  webTools?: { search: boolean; fetch: boolean }
}

export interface CodexImageAttachment {
  name: string
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  data: string
}

export interface CodexQueuedMessage {
  id: string
  text: string
  originalText?: string
  requestText: string
  images: CodexImageAttachment[]
  documents?: CodexDocumentAttachment[]
  createdAt: string
  scheduledAt?: string
  model?: string
  effort?: string
  deepseekAgentPreset?: DeepSeekAgentPreset
  deepseekTeamEnabled?: boolean
  approvalPolicy?: CodexApprovalPolicy
  claudeModel?: string
  claudeEffort?: string
  claudePermissionMode?: ClaudeCodePermissionMode
  webTools?: { search: boolean; fetch: boolean }
  translation?: QueuedTranslationConfig
  translationStatus?: 'pending' | 'failed'
  translationError?: string
  editing?: boolean
  deliveryState?: 'submitting' | 'pending' | 'sending' | 'unverified'
  blockedReason?: string
  sendAttempt?: { at: string; afterTurnId?: string; afterMessageId?: string; inTurnId?: string }
}

export interface CodexModel {
  id?: string
  model?: string
  displayName?: string
  defaultReasoningEffort?: string
  supportedReasoningEfforts?: Array<{ reasoningEffort: string; description?: string }>
  inputModalities?: string[]
  isDefault?: boolean
}

export interface CodexRuntime {
  available: boolean
  connected: boolean
  workspace: string
  handedOff: boolean
  runtimeMode?: 'shared' | 'isolated' | 'direct'
  runtimeMessage?: string | null
  fallbackReason?: string | null
  error: string | null
}

export interface CodexWorkspaceEntry {
  name: string
  path: string
  kind: 'directory' | 'file'
  size?: number | null
}

export interface CodexWorkspaceTree {
  cwd: string
  path: string
  entries: CodexWorkspaceEntry[]
  truncated: boolean
  nextOffset: number | null
}

export interface CodexWorkspaceFile {
  path: string
  readOnly?: boolean
  content: string
  size: number
  revision: string
  hasBom?: boolean
}

export interface WorkspaceSearchMatch {
  line: number
  column: number
  before: string
  text: string
  after: string
}

export interface WorkspaceSearchFile {
  path: string
  revision: string
  matches: WorkspaceSearchMatch[]
  matchCount: number
  complete: boolean
}

export interface WorkspaceSearchResult {
  cwd: string
  files: WorkspaceSearchFile[]
  matchCount: number
  fileCount: number
  scannedFiles: number
  skippedFiles: number
  truncated: boolean
  displayTruncated: boolean
}

export interface WorkspaceReplaceResult {
  paths: string[]
  matchCount: number
  errors: Array<{ path: string; message: string }>
}

export interface CodexWorkspaceImage {
  path: string
  readOnly?: boolean
  mediaType: CodexImageAttachment['mediaType'] | 'image/avif' | 'image/heic' | 'image/heif' | 'image/bmp' | 'image/x-icon' | 'image/svg+xml'
  data: string
  size: number
}

export type CodexApprovalPolicy = 'on-request' | 'untrusted' | 'never'

export interface RemoteEvent {
  type: string
  source?: 'connection'
  outputSpeedSubscriptions?: boolean
  threadSubscriptions?: boolean
  heartbeats?: boolean
  id?: string
  threadId?: string
  revision?: string
  pinned?: boolean
  method?: string
  params?: Record<string, unknown>
  connected?: boolean
  available?: boolean
  workspace?: string
  handedOff?: boolean
  runtimeMode?: CodexRuntime['runtimeMode']
  runtimeMessage?: string | null
  fallbackReason?: string | null
  error?: string | null
  request_id?: string | number
  approvalScope?: MCPApprovalScope | null
  decision?: 'accept' | 'decline' | 'cancel' | 'answered'
  message?: string
}

export class RemoteApiError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterSeconds?: number) {
    super(message)
    this.name = 'RemoteApiError'
  }
}

const networkRetryDelaysMs = [300, 900, 1_800]
const webSocketConnectionTimeoutMs = 60_000
const webSocketOpenTimeoutMs = 15_000
const heartbeatIntervalMs = 25_000
const heartbeatTimeoutMs = 20_000

export function isAmbiguousNetworkFailure(reason: unknown) {
  if (reason instanceof RemoteApiError) return reason.status === 502 || reason.status === 504
  if (!(reason instanceof Error)) return false
  return reason instanceof TypeError || reason.name === 'TimeoutError'
    || /failed to fetch|network|load failed/i.test(reason.message)
    || (reason instanceof SyntaxError && /unexpected end|unterminated/i.test(reason.message))
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds))
}

function responseApiError(statusCode: number, body: unknown, retryAfterHeader: string | null) {
  const detail = body && typeof body === 'object'
    ? 'detail' in body ? body.detail : 'error' in body ? body.error : null
    : null
  const validationDetail = Array.isArray(detail)
    ? detail.map((item) => {
      if (!item || typeof item !== 'object') return ''
      const message = (item as Record<string, unknown>).msg
      return typeof message === 'string' ? message : ''
    }).filter(Boolean).join('；')
    : ''
  const message = typeof detail === 'string'
    ? detail
    : validationDetail || (detail && typeof detail === 'object' && 'message' in detail && typeof detail.message === 'string' ? detail.message : `请求失败 (${statusCode})`)
  const retryAfterSeconds = retryAfterHeader === null ? Number.NaN : Number(retryAfterHeader)
  return new RemoteApiError(
    message,
    statusCode,
    Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds) : undefined,
  )
}

export async function request<T>(
  token: string,
  path: string,
  init?: RequestInit,
  options: { networkRetries?: number; timeoutMs?: number; readResponse?: (response: Response, onActivity: () => void) => Promise<T> } = {},
): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const networkRetries = options.networkRetries ?? (method === 'GET' ? 3 : 0)
  let attempt = 0
  while (true) {
    const controller = new AbortController()
    let timedOut = false
    const abort = () => controller.abort(init?.signal?.reason)
    if (init?.signal?.aborted) abort()
    else init?.signal?.addEventListener('abort', abort, { once: true })
    let timer: ReturnType<typeof globalThis.setTimeout> | undefined
    const onActivity = () => {
      globalThis.clearTimeout(timer)
      timer = globalThis.setTimeout(() => {
        timedOut = true
        controller.abort()
      }, options.timeoutMs ?? (method === 'GET' ? 30_000 : 120_000))
    }
    onActivity()
    try {
      const response = await fetch(path, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...init?.headers,
        },
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)

        throw responseApiError(response.status, body, response.headers.get('Retry-After'))
      }
      // Reading the body can fail after fetch has already received headers.
      // Await it here so those failures use the same safe retry path.
      return options.readResponse ? await options.readResponse(response, onActivity) : await response.json() as T
    } catch (reason) {
      if (init?.signal?.aborted) throw reason
      if (timedOut) {
        const timeoutError = new Error('请求服务器超时，请检查网络连接后重试。')
        timeoutError.name = 'TimeoutError'
        reason = timeoutError
      }
      // A timed-out body may already have transferred many bytes. Allow one
      // recovery attempt instead of downloading it repeatedly on a slow link.
      if (!isAmbiguousNetworkFailure(reason) || attempt >= networkRetries || (timedOut && attempt >= 1)) throw reason
      const delay = networkRetryDelaysMs[Math.min(attempt, networkRetryDelaysMs.length - 1)]
      attempt += 1
      await wait(delay)
    } finally {
      globalThis.clearTimeout(timer)
      init?.signal?.removeEventListener('abort', abort)
    }
  }
}

function plainText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value.map((part) => {
    if (!part || typeof part !== 'object') return ''
    const text = (part as Record<string, unknown>).text
    return typeof text === 'string' ? text : ''
  }).join('')
}

function originalPdfAttachmentsFromText(value: string) {
  // Preserve body whitespace: the local send and its server echo must keep
  // the same text, including blank lines pasted from a terminal or document.
  const documents: CodexDocumentAttachment[] = []
  const collectAttachment = (_block: string, sourceFileId: string, encodedName: string) => {
    let name = encodedName
    try {
      name = decodeURIComponent(encodedName)
    } catch {
      // Keep a readable fallback if an old or malformed history has an invalid filename marker.
    }
    documents.push({ name, content: '', sourceFileId })
    return ''
  }
  const text = value.replace(
    /\[\[CODEX_REMOTE_FILE_BEGIN id=([A-Za-z0-9_-]{24,64}) name=([^\]\r\n]+)\]\][\s\S]*?\[\[CODEX_REMOTE_FILE_END id=\1\]\]/g,
    collectAttachment,
  ).replace(
    /\[\[CODEX_REMOTE_PDF_BEGIN id=([A-Za-z0-9_-]{24,64}) name=([^\]\r\n]+)\]\][\s\S]*?\[\[CODEX_REMOTE_PDF_END id=\1\]\]/g,
    collectAttachment,
  ).trim()
  return { text, documents }
}

function textDocumentAttachmentsFromText(value: string) {
  const documents: CodexDocumentAttachment[] = []
  const text = value.replace(
    /\[附件文档：([^\r\n]+)\]\r?\n([\s\S]*?)\r?\n\[\/附件文档\]/g,
    (_block, name: string, content: string) => {
      documents.push({ name, content })
      return ''
    },
  ).trim()
  return { text, documents }
}

function messageRequestText(message: CodexMessage) {
  const documentText = message.documents
    ?.filter((document) => !document.sourceFileId)
    .map((document) => `\n\n[附件文档：${document.name}]\n${document.content}\n[/附件文档]`)
    .join('') ?? ''
  return `${message.text}${documentText}`.trim()
}

function imagesFromContent(value: unknown): CodexMessageImage[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((part, index) => {
    if (!part || typeof part !== 'object') return []
    const image = part as Record<string, unknown>
    const dataUrl = image.type === 'image' && typeof image.image_url === 'string'
      ? image.image_url
      : ''
    const embeddedData = image.type === 'localImage' && typeof image.data === 'string'
      ? image.data
      : ''
    const mediaType = dataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,/)?.[1]
      ?? (typeof image.mediaType === 'string'
        ? image.mediaType
        : typeof image.media_type === 'string' ? image.media_type : 'image/png')
    const previewUrl = dataUrl.match(/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/)
      ? dataUrl
      : /^(?:image\/(?:png|jpeg|webp|gif))$/.test(mediaType) && /^[A-Za-z0-9+/]+={0,2}$/.test(embeddedData)
        ? `data:${mediaType};base64,${embeddedData}`
        : ''
    if (!previewUrl) return []
    const name = typeof image.name === 'string' && image.name.length > 0 ? image.name : `image-${index + 1}`
    return [{ name, previewUrl }]
  })
}

/** Build a provisional user bubble directly from the app-server item notification. */
export function userMessageFromEventItem(value: unknown, turnId: string | null): CodexMessage | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const itemType = typeof item.type === 'string' ? item.type.replace(/[-_]/g, '').toLowerCase() : ''
  if (itemType !== 'usermessage' || typeof item.id !== 'string' || !item.id) return null

  const itemId = item.id
  const rawText = plainText(item.content) || (typeof item.text === 'string' ? item.text : '')
  const originalPdfAttachments = originalPdfAttachmentsFromText(rawText)
  const textDocumentAttachments = textDocumentAttachmentsFromText(originalPdfAttachments.text)
  const text = textDocumentAttachments.text
  const documents = [...originalPdfAttachments.documents, ...textDocumentAttachments.documents]
  const images = imagesFromContent(item.content)
  if (!text && images.length === 0 && documents.length === 0) return null

  const sentAt = parsedTimestampFromFields(
    item,
    'createdAt', 'created_at', 'sentAt', 'sent_at', 'timestamp', 'timestampMs', 'timestamp_ms',
  ) ?? new Date().toISOString()
  return {
    id: `remote-user-${itemId}`,
    sourceItemId: itemId,
    role: 'user',
    text,
    createdAt: sentAt,
    sentAt,
    ...(turnId ? { turnId } : {}),
    ...(images.length > 0 ? { images } : {}),
    ...(documents.length > 0 ? {
      documents: documents.map((document) => ({ ...document, charCount: document.content.length })),
    } : {}),
  }
}

function parsedTimestamp(value: unknown): string | null {
  const timestamp = eventTimestamp(value)
  return timestamp === null ? null : new Date(timestamp).toISOString()
}

function parsedTimestampFromFields(value: Record<string, unknown>, ...fields: string[]) {
  for (const field of fields) {
    const timestamp = parsedTimestamp(value[field])
    if (timestamp) return timestamp
  }
  return null
}

function timestamp(value: unknown) {
  return parsedTimestamp(value) ?? new Date().toISOString()
}

function parseAcceptedWebTools(value: unknown): { search: boolean; fetch: boolean } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (Object.keys(record).length !== 2) return undefined
  if (record.search !== true && record.search !== false) return undefined
  if (record.fetch !== true && record.fetch !== false) return undefined
  return { search: record.search, fetch: record.fetch }
}

export function messagesFromThread(thread: CodexThreadDetails): CodexMessage[] {
  const turns = Array.isArray(thread.turns) ? thread.turns : []
  const messages: CodexMessage[] = []
  for (const turnValue of turns) {
    if (!turnValue || typeof turnValue !== 'object') continue
    const turn = turnValue as Record<string, unknown>
    if (!Array.isArray(turn.items)) continue
    const paramsRecord = turn.params && typeof turn.params === 'object' && !Array.isArray(turn.params)
      ? turn.params as Record<string, unknown>
      : undefined
    const paramsTurn = paramsRecord?.turn && typeof paramsRecord.turn === 'object' && !Array.isArray(paramsRecord.turn)
      ? paramsRecord.turn as Record<string, unknown>
      : undefined
    const turnWebTools = parseAcceptedWebTools(turn.webTools ?? paramsTurn?.webTools)
    const turnId = typeof turn.id === 'string' ? turn.id : undefined
    const turnModel = typeof turn.model === 'string' && turn.model ? turn.model : undefined
    const turnEffort = typeof turn.effort === 'string' && turn.effort
      ? turn.effort
      : typeof turn.reasoningEffort === 'string' && turn.reasoningEffort ? turn.reasoningEffort : undefined
    const turnStartedAt = parsedTimestampFromFields(turn, 'startedAt', 'started_at', 'startedAtMs', 'started_at_ms', 'createdAt', 'created_at')
    const turnCompletedAt = parsedTimestampFromFields(turn, 'completedAt', 'completed_at', 'completedAtMs', 'completed_at_ms')
    const replyDurationMs = turnStartedAt && turnCompletedAt
      ? Math.max(0, Date.parse(turnCompletedAt) - Date.parse(turnStartedAt))
      : undefined
    const harness = parseHarnessTelemetry([...turn.items].reverse().find((item) => item && typeof item === 'object' && (item as Record<string, unknown>).type === 'harnessTelemetry'))
    let assistantMessage: CodexMessage | null = null
    for (const itemValue of turn.items) {
      if (!itemValue || typeof itemValue !== 'object') continue
      const item = itemValue as Record<string, unknown>
      const itemType = typeof item.type === 'string' ? item.type.replace(/[-_]/g, '').toLowerCase() : ''
      if (itemType !== 'usermessage' && itemType !== 'agentmessage') continue
      const itemModel = typeof item.model === 'string' && item.model ? item.model : turnModel
      const itemEffort = typeof item.effort === 'string' && item.effort
        ? item.effort
        : typeof item.reasoningEffort === 'string' && item.reasoningEffort ? item.reasoningEffort : turnEffort
      const questions = itemType === 'agentmessage' ? parseStructuredAssistantQuestions(item.questions) : []
      const rawText = itemType === 'usermessage' ? plainText(item.content) : plainText(item.text)
        || questions.map((group) => [group.question, ...group.options.map((option) => `- ${option}`)].join('\n')).join('\n\n')
      const originalPdfAttachments = itemType === 'usermessage' ? originalPdfAttachmentsFromText(rawText) : { text: rawText, documents: [] }
      const textDocumentAttachments = itemType === 'usermessage'
        ? textDocumentAttachmentsFromText(originalPdfAttachments.text)
        : { text: originalPdfAttachments.text, documents: [] }
      const text = textDocumentAttachments.text
      const documents = [...originalPdfAttachments.documents, ...textDocumentAttachments.documents]
      const images = itemType === 'usermessage' ? imagesFromContent(item.content) : []
      if (!text && images.length === 0 && documents.length === 0 && !(itemType === 'agentmessage' && harness)) continue
      const itemCreatedAt = parsedTimestampFromFields(
        item,
        'createdAt', 'created_at', 'sentAt', 'sent_at', 'timestamp', 'timestampMs', 'timestamp_ms',
      )
      const replyStartedAt = itemType === 'agentmessage' ? turnStartedAt ?? itemCreatedAt : undefined
      // Stored messages are complete unless the snapshot explicitly includes
      // a live item (for example, Claude's current partial reply).
      const itemComplete = !['active', 'inprogress', 'running', 'started', 'streaming'].includes(
        typeof item.status === 'string' ? item.status.replace(/[-_]/g, '').toLowerCase() : '',
      )

      if (itemType === 'agentmessage' && assistantMessage) {
        const previousLength = assistantMessage.text.length
        assistantMessage.text = assistantMessage.text
          ? `${assistantMessage.text}\n\n${text}`
          : text
        if (itemComplete && assistantMessage.completedTextLength === previousLength) {
          assistantMessage.completedTextLength = assistantMessage.text.length
        }
        if (!itemComplete) assistantMessage.streaming = true
        if (!assistantMessage.model && itemModel) assistantMessage.model = itemModel
        if (!assistantMessage.effort && itemEffort) assistantMessage.effort = itemEffort
        if (typeof item.error === 'string' && item.error) assistantMessage.replyError = item.error
        if (questions.length > 0) {
          assistantMessage.questions = questions
          assistantMessage.choiceItemId = typeof item.id === 'string' ? item.id : undefined
          assistantMessage.choicePromptText = text
          assistantMessage.choiceDelivery = typeof item.delivery === 'string' ? item.delivery : undefined
        }
        continue
      }

      messages.push({
        id: typeof item.id === 'string' ? item.id : `${String(turn.id ?? 'turn')}-${messages.length}`,
        role: itemType === 'usermessage' ? 'user' : 'assistant',
        text,
        ...(itemType === 'agentmessage' && harness ? { harness } : {}),
        ...(itemType === 'agentmessage' && itemModel ? { model: itemModel } : {}),
        ...(itemType === 'agentmessage' && itemEffort ? { effort: itemEffort } : {}),
        ...(itemType === 'agentmessage' && typeof item.error === 'string' && item.error ? { replyError: item.error } : {}),
        createdAt: itemCreatedAt ?? replyStartedAt ?? turnStartedAt ?? timestamp(turn.startedAt ?? turn.started_at),
        ...(itemType === 'usermessage' ? { sentAt: itemCreatedAt ?? turnStartedAt ?? undefined } : {}),
        ...(replyStartedAt ? { replyStartedAt } : {}),
        ...(itemType === 'agentmessage' && replyDurationMs !== undefined ? { replyDurationMs } : {}),
        ...(itemType === 'agentmessage' ? { completedTextLength: itemComplete ? text.length : 0 } : {}),
        ...(itemType === 'agentmessage' && !itemComplete ? { streaming: true } : {}),
        ...(questions.length > 0 ? {
          questions,
          choiceItemId: typeof item.id === 'string' ? item.id : undefined,
          choicePromptText: text,
          choiceDelivery: typeof item.delivery === 'string' ? item.delivery : undefined,
        } : {}),
        ...(turnId ? { turnId } : {}),
        ...(itemType === 'usermessage' && turnWebTools ? { webTools: turnWebTools } : {}),
        ...(images.length > 0 ? { images } : {}),
        ...(documents.length > 0 ? {
          documents: documents.map((document) => ({ ...document, charCount: document.content.length })),
        } : {}),
      })
      assistantMessage = itemType === 'agentmessage' ? messages.at(-1)! : null
    }
    if (harness && !messages.some((message) => message.role === 'assistant' && message.turnId === turnId)) {
      messages.push({ id: `harness-${turnId}`, role: 'assistant', text: '', turnId, harness,
        createdAt: turnStartedAt ?? timestamp(turn.startedAt), streaming: turn.status === 'inProgress' })
    }
  }
  return messages
}

export function threadContainsNewPayload(
  thread: CodexThreadDetails,
  previousMessageIds: Set<string>,
  previousTurnIds: Set<string>,
  payload: { requestText: string; images: CodexImageAttachment[]; documents?: CodexDocumentAttachment[] },
) {
  const recoveredMessages = messagesFromThread(thread)
  let lastKnownMessageIndex = -1
  for (let index = recoveredMessages.length - 1; index >= 0; index -= 1) {
    const message = recoveredMessages[index]
    if (previousMessageIds.has(message.id) || (message.turnId !== undefined && previousTurnIds.has(message.turnId))) {
      lastKnownMessageIndex = index
      break
    }
  }
  // A cached history can omit older messages with the same short prompt.
  // Confirm only messages after the last known turn, never those older ones.
  if (lastKnownMessageIndex < 0) return false
  const expectedPdfIds = (payload.documents ?? []).flatMap((document) => document.sourceFileId ? [document.sourceFileId] : [])
  return recoveredMessages.slice(lastKnownMessageIndex + 1).some((message) => {
    if (message.role !== 'user') return false
    if (payload.requestText && message.text !== payload.requestText && messageRequestText(message) !== payload.requestText) return false
    if (expectedPdfIds.length > 0) {
      const actualPdfIds = (message.documents ?? []).flatMap((document) => document.sourceFileId ? [document.sourceFileId] : [])
      return expectedPdfIds.length === actualPdfIds.length && expectedPdfIds.every((id, index) => id === actualPdfIds[index])
    }
    if (payload.requestText) return true
    const images = message.images ?? []
    return images.length === payload.images.length
      && images.every((image, index) => image.name === payload.images[index]?.name)
  })
}

function threadUpdatedAt(thread: CodexThread): number {
  const value = thread.updatedAt ?? thread.createdAt
  if (typeof value === 'number') return value > 10_000_000_000 ? value : value * 1000
  if (typeof value === 'string') return Date.parse(value) || 0
  return 0
}

function uniqueThreads(threads: CodexThread[]) {
  const latestById = new Map<string, CodexThread>()
  for (const thread of threads) {
    const current = latestById.get(thread.id)
    if (!current || threadUpdatedAt(thread) > threadUpdatedAt(current)) latestById.set(thread.id, thread)
  }
  return [...latestById.values()]
}

const threadListRequests = new Map<string, Promise<CodexThread[]>>()
const threadLists = new Map<string, { threads: CodexThread[]; fetchedAt: number }>()
export const threadListRefreshIntervalMs = 15_000
const threadReadRequests = new Map<string, Promise<CodexThreadDetails>>()
const runtimeRequests = new Map<string, Promise<CodexRuntime>>()
const deepseekStatusRequests = new Map<string, Promise<DeepSeekStatus>>()
const claudeStatusRequests = new Map<string, Promise<{ available: boolean; error: string | null }>>()
const antigravityStatusRequests = new Map<string, Promise<AntigravityStatus>>()
const modelRequests = new Map<string, Promise<CodexModel[]>>()
const syncControllers = new Map<string, AbortController>()
const chunkedHistoryReads = new Set<string>()

function sharedRead<T>(requests: Map<string, Promise<T>>, token: string, load: () => Promise<T>): Promise<T> {
  const current = requests.get(token)
  if (current) return current
  const pending = load().finally(() => {
    if (requests.get(token) === pending) requests.delete(token)
  })
  requests.set(token, pending)
  return pending
}

function syncSignal(token: string) {
  let controller = syncControllers.get(token)
  if (!controller) {
    controller = new AbortController()
    syncControllers.set(token, controller)
  }
  return controller.signal
}

function recordsById(values: unknown[]) {
  const result = new Map<string, Record<string, unknown>>()
  for (const value of values) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id || result.has(record.id)) return null
    result.set(record.id, record)
  }
  return result
}

function uniqueIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length > 0)
    && new Set(value).size === value.length
}

function mergeThreadSync(response: ThreadSyncResponse, cached?: ThreadTransportSnapshot): CodexThreadDetails | null {
  const { historySync: sync, ...thread } = response
  const legacyThread = thread as typeof thread & { codexRemoteWorkspaceChanges?: Record<string, unknown> }
  const legacyCachedThread = cached?.thread as (typeof thread & { codexRemoteWorkspaceChanges?: Record<string, unknown> }) | undefined
  const incomingWorkspaceChanges = thread.devwispWorkspaceChanges ?? legacyThread.codexRemoteWorkspaceChanges
  if (!sync) return thread
  if (typeof sync.revision !== 'string' || !sync.revision) return null
  if (sync.baseRevision === undefined) return thread
  if (!cached || sync.baseRevision !== cached.revision || cached.thread.id !== thread.id
    || !uniqueIds(sync.turnIds) || !uniqueIds(sync.workspaceTurnIds)
    || !sync.itemIds || typeof sync.itemIds !== 'object' || Array.isArray(sync.itemIds)
    || !Array.isArray(thread.turns) || !Array.isArray(cached.thread.turns)) return null
  const turns = recordsById(cached.thread.turns ?? [])
  const changedTurns = recordsById(thread.turns)
  if (!turns || !changedTurns || Object.keys(sync.itemIds).length !== changedTurns.size) return null
  const turnIds = new Set(sync.turnIds)
  for (const [turnId, turn] of changedTurns) {
    if (!Array.isArray(turn.items) || !turnIds.has(turnId) || !Object.hasOwn(sync.itemIds, turnId)) return null
    const order = sync.itemIds[turnId]
    if (!uniqueIds(order)) return null
    const itemIds = new Set(order)
    const previous = turns.get(turnId)
    const items = recordsById(Array.isArray(previous?.items) ? previous.items : [])
    const changedItems = recordsById(turn.items)
    if (!items || !changedItems) return null
    for (const [id, item] of changedItems) {
      if (!itemIds.has(id)) return null
      items.set(id, item)
    }
    if (order.some((id) => !items.has(id))) return null
    turns.set(turnId, { ...turn, items: order.map((id) => items.get(id)) })
  }
  if (sync.turnIds.some((id) => !turns.has(id))) return null
  if (incomingWorkspaceChanges !== undefined && (!incomingWorkspaceChanges
    || typeof incomingWorkspaceChanges !== 'object' || Array.isArray(incomingWorkspaceChanges))) return null
  const workspace = {
    ...(cached.thread.devwispWorkspaceChanges ?? legacyCachedThread?.codexRemoteWorkspaceChanges),
    ...incomingWorkspaceChanges,
  }
  if (sync.workspaceTurnIds.some((id) => !Object.hasOwn(workspace, id))) return null
  return {
    ...thread,
    turns: sync.turnIds.map((id) => turns.get(id)),
    devwispWorkspaceChanges: Object.fromEntries(sync.workspaceTurnIds.map((id) => [id, workspace[id]])),
  }
}

async function readThreadResponse(token: string, threadId: string, key: string, signal: AbortSignal, since?: string) {
  const path = `/api/v1/codex/threads/${encodeURIComponent(threadId)}`
  const query = since ? `?since=${encodeURIComponent(since)}` : ''
  const options = { timeoutMs: 120_000 }
  const preferred = chunkedHistoryReads.has(key)
  if (!preferred) {
    try {
      return await request<ThreadSyncResponse>(token, path + query, { signal }, { ...options, networkRetries: 0 })
    } catch (reason) {
      if (signal.aborted || !isAmbiguousNetworkFailure(reason)) throw reason
    }
  }
  for (let generation = 0; ; generation++) {
    try {
      const response = await readHistoryDownload<ThreadSyncResponse>(threadId,
        () => request(token, `${path}/history-download${query}`, { signal }, options),
        (downloadId, offset, size, total) => request(token,
          `${path}/history-download?download_id=${downloadId}&offset=${offset}`, { signal }, {
            timeoutMs: 30_000,
            readResponse: async (part) => {
              const data = new Uint8Array(await part.arrayBuffer())
              if (data.byteLength !== size || part.headers.get('Content-Range') !== `bytes ${offset}-${offset + size - 1}/${total}`) {
                throw new TypeError('对话历史片段传输不完整。')
              }
              return data
            },
          }), signal)
      chunkedHistoryReads.add(key)
      if (chunkedHistoryReads.size > 32) chunkedHistoryReads.delete(chunkedHistoryReads.values().next().value!)
      return response
    } catch (reason) {
      if (signal.aborted) throw reason
      if (reason instanceof RemoteApiError && reason.status === 410 && generation === 0) continue
      if (reason instanceof RemoteApiError && reason.status === 404) {
        chunkedHistoryReads.delete(key)
        // Older servers retain the existing bounded full-response retry path.
        return request<ThreadSyncResponse>(token, path + query, { signal }, { ...options, networkRetries: preferred ? 3 : 2 })
      }
      throw reason
    }
  }
}

async function readThreadWithChanges(token: string, threadId: string, key: string) {
  const signal = syncSignal(token)
  const cached = await readThreadTransportCache(key, threadId)
  let response = await readThreadResponse(token, threadId, key, signal, cached?.revision)
  let thread = mergeThreadSync(response, cached)
  if (!thread) {
    await deleteThreadTransportCache(key, threadId)
    response = await readThreadResponse(token, threadId, key, signal)
    thread = mergeThreadSync(response)
    if (!thread) throw new Error('聊天增量同步的历史版本不完整，请刷新聊天后重试。')
  }
  if (thread.id !== threadId) throw new Error('聊天同步返回了不匹配的对话，请刷新后重试。')
  const revision = response.historySync?.revision
  if (typeof revision === 'string' && revision) {
    thread = { ...thread, historyContentRevision: revision }
    if (revision !== cached?.revision || response.historySync?.baseRevision === undefined) {
      await writeThreadTransportCache(key, { thread, revision })
    }
  } else {
    await deleteThreadTransportCache(key, threadId)
  }
  signal.throwIfAborted()
  return thread
}

function shareRequest<T>(requests: Map<string, Promise<T>>, key: string, read: () => Promise<T>) {
  const existing = requests.get(key)
  if (existing) return existing
  const pending = read().finally(() => {
    if (requests.get(key) === pending) requests.delete(key)
  })
  requests.set(key, pending)
  return pending
}

export const devwispClient = {
  projectAddresses(token: string, signal?: AbortSignal) {
    return request<ProjectAddressBook>(token, '/api/v1/project-addresses', { signal }, { timeoutMs: 15_000 })
  },
  changeProjectAddresses(token: string, change: ProjectAddressChange) {
    return request<ProjectAddressBook>(token, '/api/v1/project-addresses/changes', {
      method: 'POST', body: JSON.stringify(change),
    }, { timeoutMs: 15_000 })
  },

  localUsage(token: string, filter: LocalUsageFilter, signal?: AbortSignal) {
    if (filter.conversations) return loadConversationUsage(filter, (source) => request<LocalUsageResponse>(token,
      `/api/v1/codex/usage/local?${localUsageQuery({ ...filter, ...source, offset: 0 })}`, { signal }), signal)
    return request<LocalUsageResponse>(token, `/api/v1/codex/usage/local?${localUsageQuery(filter)}`, { signal })
  },
  pauseHistorySync(token: string) {
    syncSignal(token)
    syncControllers.get(token)?.abort()
  },
  resumeHistorySync(token: string) {
    if (syncControllers.get(token)?.signal.aborted) syncControllers.set(token, new AbortController())
  },
  updateThreadListEntry(token: string, threadId: string, patch: Partial<CodexThread> | null) {
    const cached = threadLists.get(token)
    if (!cached) return
    cached.threads = patch === null
      ? cached.threads.filter((thread) => thread.id !== threadId)
      : cached.threads.map((thread) => thread.id === threadId ? { ...thread, ...patch } : thread)
  },
  pair(code: string) {
    return request<{ token: string }>('pairing', '/api/v1/pair', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }, { timeoutMs: 10_000 }).catch((reason) => {
      if (reason instanceof Error && (reason.name === 'TimeoutError' || reason.name === 'AbortError')) {
        throw new Error('连接超时，请确认 Dev Wisp 服务正在运行后重试。')
      }
      throw reason
    })
  },
  pairingAddresses(token: string, signal?: AbortSignal) {
    return request<{ addresses: Array<{ url: string; kind: 'lan' | 'remote' }> }>(token, '/api/v1/pairing-links/addresses',
      { signal }, { networkRetries: 0, timeoutMs: 6000 })
  },
  createPairingLink(token: string) {
    return request<{ ticket: string; expiresInSeconds: number }>(token, '/api/v1/pairing-links', { method: 'POST' }, { networkRetries: 0 })
  },
  pairingLinkStatus(token: string, ticket: string, signal?: AbortSignal) {
    return request<{ status: 'active' | 'used' | 'expired' }>(token, '/api/v1/pairing-links/status', {
      method: 'POST', body: JSON.stringify({ ticket }), signal,
    }, { networkRetries: 0 })
  },
  revokePairingLink(token: string, ticket: string) {
    return request<{ revoked: boolean }>(token, '/api/v1/pairing-links', {
      method: 'DELETE', body: JSON.stringify({ ticket }), keepalive: true,
    }, { networkRetries: 0 })
  },
  pairWithLink(ticket: string) {
    return request<{ token: string }>('pairing', '/api/v1/pair/qr', {
      method: 'POST', body: JSON.stringify({ ticket }),
    }, { networkRetries: 0, timeoutMs: 10_000 })
  },
  unpair(token: string) {
    return request<{ unpaired: boolean }>(token, '/api/v1/unpair', { method: 'POST' })
  },
  status(token: string) {
    return sharedRead(runtimeRequests, token, () => request<CodexRuntime>(token, '/api/v1/codex/status', undefined, { timeoutMs: 10_000, networkRetries: 0 }))
  },
  antigravityStatus(token: string, check = false) {
    if (check) return request<AntigravityStatus>(token, '/api/v1/antigravity/check', { method: 'POST' }, { timeoutMs: 80_000, networkRetries: 0 })
    return sharedRead(antigravityStatusRequests, token, () => request<AntigravityStatus>(token, '/api/v1/antigravity/status', undefined, { timeoutMs: 80_000, networkRetries: 0 }))
  },
  antigravityQuota(token: string, refresh = false, signal?: AbortSignal) {
    return request<AntigravityQuota>(token, refresh ? '/api/v1/antigravity/quota/refresh' : '/api/v1/antigravity/quota',
      { method: refresh ? 'POST' : 'GET', cache: 'no-store', signal }, { timeoutMs: 45_000, networkRetries: 0 })
  },
  deepseekStatus(token: string) {
    return sharedRead(deepseekStatusRequests, token, () => request<DeepSeekStatus>(token, '/api/v1/deepseek/status', undefined, { timeoutMs: 10_000, networkRetries: 0 }))
  },
  deepseekRuntime(token: string) {
    return request<HarnessSetupStatus>(token, '/api/v1/deepseek/runtime', { cache: 'no-store' }, { networkRetries: 0 })
  },
  harnessBridge(token: string, threadId: string) {
    return request<HarnessBridgeStatus>(token, '/api/v1/deepseek/native/' + encodeURIComponent(threadId), { cache: 'no-store' })
  },
  changeHarnessBridge(token: string, threadId: string, handedOff: boolean) {
    return request<HarnessBridgeStatus>(token, '/api/v1/deepseek/native/' + encodeURIComponent(threadId), { method: 'POST', body: JSON.stringify({ handedOff }) }, { networkRetries: 0, timeoutMs: 45_000 })
  },
  importHarnessSessions(token: string) {
    return request<{ imported: number; home: string }>(token, '/api/v1/deepseek/native/import', { method: 'POST' }, { networkRetries: 0, timeoutMs: 40_000 })
  },
  publishHarnessProvider(token: string) {
    return request<{ published: boolean; provider: string }>(token, '/api/v1/deepseek/native/publish-provider', { method: 'POST' }, { networkRetries: 0 })
  },
  publishHarnessSession(token: string, threadId: string) {
    return request<{ registered: boolean }>(token, '/api/v1/deepseek/native/' + encodeURIComponent(threadId) + '/publish', { method: 'POST' }, { networkRetries: 0 })
  },
  manageDeepseekRuntime(token: string, operation: 'install' | 'check') {
    return request<HarnessSetupStatus>(token, '/api/v1/deepseek/runtime/' + operation, { method: 'POST' }, { networkRetries: 0 })
  },
  saveDeepseekRuntime(token: string, executable: string) {
    return request<HarnessSetupStatus>(token, '/api/v1/deepseek/runtime', { method: 'PUT', body: JSON.stringify({ executable }) }, { timeoutMs: 35_000, networkRetries: 0 })
  },
  deepseekQuestions(token: string) {
    // Shared native question queue; keep the existing controller API compatible.
    return request<{ requests: HarnessQuestionRequest[] }>(token, '/api/v1/questions', { cache: 'no-store' }, { networkRetries: 0 })
  },
  answerDeepSeekQuestion(token: string, threadId: string, questionId: string, response: HarnessQuestionResponse) {
    return request<{ answered: boolean }>(token, `/api/v1/questions/${encodeURIComponent(threadId)}/${encodeURIComponent(questionId)}`, {
      method: 'POST', body: JSON.stringify(response),
    }, { networkRetries: 0 })
  },
  saveDeepSeekSettings(token: string, input: { model: string; base_url: string; api_key?: string; clear_key?: boolean; protocol: NativeEngineProtocol }) {
    return request<DeepSeekStatus>(token, '/api/v1/deepseek/settings', { method: 'PUT', body: JSON.stringify(input) })
  },
  deepseekProfiles(token: string, signal?: AbortSignal) {
    return request<DeepSeekConfig>(token, '/api/v1/deepseek/profiles', { cache: 'no-store', signal }, { networkRetries: 0 })
  },
  saveDeepSeekProfile(token: string, input: DeepSeekProfileInput) {
    return request<{ profileId: string; applied: boolean; config: DeepSeekConfig }>(token, '/api/v1/deepseek/profiles', {
      method: 'POST', cache: 'no-store', body: JSON.stringify(input),
    }, { networkRetries: 0 })
  },
  deleteDeepSeekProfile(token: string, profileId: string, expectedRevision: string) {
    return request<DeepSeekConfig>(token, `/api/v1/deepseek/profiles/${encodeURIComponent(profileId)}`, {
      method: 'DELETE', cache: 'no-store', body: JSON.stringify({ expectedRevision }),
    }, { networkRetries: 0 })
  },
  testDeepSeekProfile(token: string, input: DeepSeekProfileInput, signal?: AbortSignal) {
    return request<NativeEngineConnectionResult>(token, '/api/v1/deepseek/test', {
      method: 'POST', cache: 'no-store', body: JSON.stringify(input), signal,
    }, { networkRetries: 0, timeoutMs: Math.max(80_000, Math.ceil((input.models?.length ?? 1) / 5) * 20_000 + 40_000) })
  },
  claudeStatus(token: string) {
    return sharedRead(claudeStatusRequests, token, () => request<{ available: boolean; error: string | null }>(token, '/api/v1/claude/status', undefined, { timeoutMs: 10_000, networkRetries: 0 }))
  },
  nativeEngineConfig(token: string, engine: NativeEngine, signal?: AbortSignal) {
    return request<NativeEngineConfig>(token, `/api/v1/native-config/${engine}`, { cache: 'no-store', signal }, { networkRetries: 0 })
  },
  saveNativeEngineProfile(token: string, engine: NativeEngine, input: NativeEngineProfileInput) {
    return request<NativeEngineProfileSaveResult>(token, `/api/v1/native-config/${engine}/profiles`, {
      method: 'POST', cache: 'no-store', body: JSON.stringify(input),
    }, { networkRetries: 0, timeoutMs: 90_000 })
  },
  deleteNativeEngineProfile(token: string, engine: NativeEngine, profileId: string, expectedRevision: string) {
    return request<NativeEngineConfig>(token, `/api/v1/native-config/${engine}/profiles/${encodeURIComponent(profileId)}`, {
      method: 'DELETE', cache: 'no-store', body: JSON.stringify({ expectedRevision }),
    }, { networkRetries: 0 })
  },
  testNativeEngineProfile(token: string, engine: NativeEngine, input: NativeEngineProfileInput, signal?: AbortSignal) {
    return request<NativeEngineConnectionResult>(token, `/api/v1/native-config/${engine}/test`, {
      method: 'POST', cache: 'no-store', body: JSON.stringify(input), signal,
    }, { networkRetries: 0, timeoutMs: 55_000 })
  },
  claudeModels(token: string) {
    return request<Array<{ value: string; label: string; model?: string }>>(token, '/api/v1/claude/models', {
      cache: 'no-store',
    }, { networkRetries: 0 })
  },
  saveNativeEngineConfig(token: string, engine: NativeEngine, input: {
    baseUrl: string
    apiKey: string
    authMode: 'bearer' | 'api_key'
    expectedRevision: string
  }) {
    return request<NativeEngineConfigSaveResult>(token, `/api/v1/native-config/${engine}`, {
      method: 'POST', cache: 'no-store', body: JSON.stringify(input),
    }, { networkRetries: 0 })
  },
  reloadNativeCodexConfig(token: string) {
    return request<{ applyStatus: NativeConfigApplyStatus; reloadPending: boolean }>(token, '/api/v1/native-config/codex/reload', {
      method: 'POST', cache: 'no-store',
    }, { networkRetries: 0 })
  },
  translationConfig(token: string) {
    return request<TranslationConfigResponse>(token, '/api/v1/codex/translation/config')
  },
  saveTranslationConfig(token: string, provider: TranslationProvider, config: TranslationConfigInput) {
    return request<TranslationConfigResponse>(token, `/api/v1/codex/translation/config/${provider}`, {
      method: 'POST', body: JSON.stringify(config),
    })
  },
  createTranslationProfile(token: string, provider: TranslationProvider, copyFrom?: string) {
    return request<{ profileId: string; config: TranslationConfigResponse }>(token, `/api/v1/codex/translation/config/${provider}/profiles`, {
      method: 'POST', body: JSON.stringify(copyFrom ? { copyFrom } : {}),
    })
  },
  updateTranslationProfile(token: string, provider: TranslationProvider, profileId: string, config: TranslationConfigInput) {
    return request<TranslationConfigResponse>(token, `/api/v1/codex/translation/config/${provider}/profiles/${encodeURIComponent(profileId)}`, {
      method: 'PATCH', body: JSON.stringify(config),
    })
  },
  moveTranslationProfile(token: string, provider: TranslationApiProtocol, profileId: string, targetProvider: TranslationApiProtocol, config: TranslationConfigInput = {}) {
    return request<{ profileId: string; config: TranslationConfigResponse }>(token, `/api/v1/codex/translation/config/${provider}/profiles/${encodeURIComponent(profileId)}/move`, {
      method: 'POST', body: JSON.stringify({ targetProvider, ...config }),
    })
  },
  deleteTranslationProfile(token: string, provider: TranslationProvider, profileId: string) {
    return request<TranslationConfigResponse>(token, `/api/v1/codex/translation/config/${provider}/profiles/${encodeURIComponent(profileId)}`, {
      method: 'DELETE',
    })
  },
  checkTranslationConnection(token: string, provider: TranslationProvider, config: TranslationConfigInput) {
    return request<{ sample: string }>(token, `/api/v1/codex/translation/config/${provider}/check`, {
      method: 'POST', body: JSON.stringify(config),
    }, { timeoutMs: 90_000 })
  },
  checkTranslationProfile(token: string, provider: TranslationProvider, profileId: string, config: TranslationConfigInput) {
    return request<{ sample: string }>(token, `/api/v1/codex/translation/config/${provider}/profiles/${encodeURIComponent(profileId)}/check`, {
      method: 'POST', body: JSON.stringify(config),
    }, { timeoutMs: 90_000 })
  },
  translateText(token: string, input: { provider: TranslationProvider; profileId?: string; source: 'zh' | 'en'; target: 'zh' | 'en'; style: TranslationStyle; text: string }, signal?: AbortSignal) {
    return request<{ text: string }>(token, '/api/v1/codex/translation', {
      method: 'POST', body: JSON.stringify(input), signal,
    }, { timeoutMs: 180_000 })
  },
  codexProxyUsage<T>(token: string, kind: 'summary' | 'history' | 'client-keys', input: { baseUrl: string; apiKey: string; hours?: number }, signal?: AbortSignal) {
    return request<T>(token, `/api/v1/codex/usage/codex-proxy/${kind}`, {
      method: 'POST', body: JSON.stringify(input), signal,
    }, { timeoutMs: 60_000 })
  },
  newAPIUsage<T>(token: string, input: { baseUrl: string; accessToken: string; userId?: string; startTimestamp: number; endTimestamp: number }, signal?: AbortSignal) {
    return request<T>(token, '/api/v1/codex/usage/new-api', {
      method: 'POST', body: JSON.stringify(input), signal,
    }, { timeoutMs: 60_000 })
  },
  translatedInputs(token: string, threadId: string) {
    return request<{ messages: Array<{ requestId: string; turnId: string; sentText: string; originalText: string }> }>(
      token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/translated-inputs`, undefined,
      { networkRetries: 0 },
    )
  },
  mcpApprovals(token: string) {
    return request<{ approvals: MCPApprovalGrant[] }>(token, '/api/v1/mcp/approvals')
  },
  sshMcpSettings(token: string) {
    return request<SshMcpSettings>(token, '/api/v1/ssh-mcp/settings')
  },
  saveSshMcpSettings(token: string, profiles: SshMcpProfile[]) {
    return request<SshMcpSettings>(token, '/api/v1/ssh-mcp/settings', {
      method: 'PUT', body: JSON.stringify({ profiles }),
    })
  },
  removeSshMcpProfile(token: string, name: string) {
    return request<SshMcpSettings>(token, `/api/v1/ssh-mcp/profiles/${encodeURIComponent(name)}`, { method: 'DELETE' })
  },
  webToolsSettings(token: string) {
    return request<WebToolsSettings>(token, '/api/v1/web-tools/settings')
  },
  saveWebToolsSettings(token: string, body: WebToolsSettingsUpdate) {
    return request<WebToolsSettings>(token, '/api/v1/web-tools/settings', {
      method: 'PUT', body: JSON.stringify(body),
    })
  },
  testWebTools(token: string) {
    return request<WebToolsTestResult>(token, '/api/v1/web-tools/test', { method: 'POST' }, { networkRetries: 0 })
  },
  webToolsCapabilities(token: string) {
    return request<WebToolsCapabilities>(token, '/api/v1/web-tools/capabilities')
  },
  revokeMCPApproval(token: string, grantId: string) {
    return request<{ deleted: boolean }>(token, `/api/v1/mcp/approvals/${encodeURIComponent(grantId)}`, { method: 'DELETE' })
  },
  workspaceTree(token: string, cwd?: string, path = '', offset = 0) {
    const query = new URLSearchParams()
    if (cwd) query.set('cwd', cwd)
    if (path) query.set('path', path)
    if (offset > 0) query.set('offset', String(offset))
    return request<CodexWorkspaceTree>(token, `/api/v1/codex/workspace/tree${query.size ? '?' + query.toString() : ''}`)
  },
  workspaceFile(token: string, cwd: string | undefined, path: string) {
    const query = new URLSearchParams({ path })
    if (cwd) query.set('cwd', cwd)
    return request<CodexWorkspaceFile>(token, `/api/v1/codex/workspace/file?${query.toString()}`)
  },
  searchWorkspace(token: string, cwd: string, query: string, matchCase: boolean, signal?: AbortSignal, onProgress?: (progress: WorkspaceOperationProgress) => void) {
    return request<WorkspaceSearchResult>(token, '/api/v1/codex/workspace/search', {
      method: 'POST', body: JSON.stringify({ cwd, query, matchCase }), signal, headers: { Accept: 'application/x-ndjson' },
    }, { timeoutMs: 30_000, networkRetries: 0, readResponse: (response, activity) => readWorkspaceOperation<WorkspaceSearchResult>(response, activity, onProgress, (status, detail) => responseApiError(status, { detail }, null)) })
  },
  replaceWorkspace(token: string, cwd: string, query: string, replacement: string, matchCase: boolean, files?: WorkspaceSearchFile[], onProgress?: (progress: WorkspaceOperationProgress) => void) {
    return request<WorkspaceReplaceResult>(token, '/api/v1/codex/workspace/replace', {
      method: 'POST', headers: { Accept: 'application/x-ndjson' }, body: JSON.stringify({
        cwd, query, replacement, matchCase, allMatches: files === undefined,
        files: files?.map(({ path, revision, matchCount }) => ({ path, revision, matchCount })) ?? [],
      }),
    }, { timeoutMs: 60_000, networkRetries: 0, readResponse: (response, activity) => readWorkspaceOperation<WorkspaceReplaceResult>(response, activity, onProgress, (status, detail) => responseApiError(status, { detail }, null)) })
  },
  prepareWorkspaceDownload(token: string, cwd: string | undefined, path: string) {
    return request<{ url: string }>(token, '/api/v1/codex/workspace/download', {
      method: 'POST',
      body: JSON.stringify({ cwd, path }),
    })
  },
  workspaceImage(token: string, cwd: string | undefined, path: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ path })
    if (cwd) query.set('cwd', cwd)
    return request<CodexWorkspaceImage>(token, `/api/v1/codex/workspace/image?${query.toString()}`, { signal })
  },
  codexViewedImage(token: string, threadId: string, path: string) {
    const query = new URLSearchParams({ path })
    return request<CodexWorkspaceImage>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/viewed-image?${query.toString()}`)
  },
  saveWorkspaceFile(token: string, cwd: string | undefined, path: string, content: string, revision: string) {
    return request<CodexWorkspaceFile>(token, '/api/v1/codex/workspace/file', {
      method: 'POST',
      body: JSON.stringify({ cwd, path, content, revision }),
    })
  },
  createWorkspaceEntry(token: string, cwd: string | undefined, path: string, kind: CodexWorkspaceEntry['kind']) {
    return request<CodexWorkspaceEntry>(token, '/api/v1/codex/workspace/entries', {
      method: 'POST',
      body: JSON.stringify({ cwd, path, kind }),
    })
  },
  renameWorkspaceEntry(token: string, cwd: string | undefined, path: string, name: string) {
    return request<{ oldPath: string; entry: CodexWorkspaceEntry }>(token, '/api/v1/codex/workspace/entry', {
      method: 'PATCH',
      body: JSON.stringify({ cwd, path, name }),
    })
  },
  deleteWorkspaceEntries(token: string, cwd: string | undefined, paths: string[]) {
    return request<{ deleted: string[] }>(token, '/api/v1/codex/workspace/delete', {
      method: 'POST',
      body: JSON.stringify({ cwd, paths }),
    })
  },
  pasteWorkspaceEntries(token: string, cwd: string | undefined, paths: string[], destination: string, mode: 'copy' | 'move') {
    return request<{ mode: 'copy' | 'move'; entries: CodexWorkspaceEntry[]; changedPaths: string[] }>(token, '/api/v1/codex/workspace/paste', {
      method: 'POST',
      body: JSON.stringify({ cwd, paths, destination, mode }),
    })
  },
  uploadWorkspaceFile(token: string, cwd: string | undefined, destination: string, file: File, onProgress?: (progress: WorkspaceUploadProgress) => void) {
    const query = new URLSearchParams({ destination, name: file.name })
    if (cwd) query.set('cwd', cwd)
    return new Promise<CodexWorkspaceEntry>((resolve, reject) => {
      const upload = new XMLHttpRequest()
      upload.open('POST', `/api/v1/codex/workspace/upload?${query.toString()}`)
      upload.timeout = 10 * 60_000
      upload.setRequestHeader('Authorization', `Bearer ${token}`)
      upload.setRequestHeader('Content-Type', 'application/octet-stream')
      upload.upload.onprogress = (event) => {
        onProgress?.({ loaded: Math.min(event.loaded, file.size), total: file.size, confirming: false })
      }
      upload.upload.onload = () => {
        onProgress?.({ loaded: file.size, total: file.size, confirming: true })
      }
      upload.onload = () => {
        let body: unknown = null
        try {
          body = JSON.parse(upload.responseText)
        } catch {
          // An error response may not contain JSON; show its HTTP status below.
        }
        if (upload.status >= 200 && upload.status < 300) {
          if (body === null) reject(new Error('服务器返回无效响应，上传结果未确认'))
          else resolve(body as CodexWorkspaceEntry)
        } else {
          reject(responseApiError(upload.status, body, upload.getResponseHeader('Retry-After')))
        }
      }
      upload.onerror = () => reject(new Error('网络中断，文件上传失败'))
      upload.ontimeout = () => reject(new Error('文件上传超时，请检查网络后重试'))
      upload.onabort = () => reject(new Error('文件上传已取消'))
      upload.send(file)
    })
  },
  threads(token: string, force = false) {
    const pending = threadListRequests.get(token)
    if (pending) return pending
    const cached = threadLists.get(token)
    if (!force && cached && Date.now() - cached.fetchedAt < threadListRefreshIntervalMs) return Promise.resolve(cached.threads)
    return shareRequest(threadListRequests, token, async () => {
      const result = await request<CodexThread[]>(token, '/api/v1/codex/threads', { signal: syncSignal(token) }, { networkRetries: 0 })
      const threads = uniqueThreads(result).sort((left, right) => threadUpdatedAt(right) - threadUpdatedAt(left))
      threadLists.delete(token)
      threadLists.set(token, { threads, fetchedAt: Date.now() })
      if (threadLists.size > 3) threadLists.delete(threadLists.keys().next().value!)
      return threads
    })
  },
  readThread(token: string, threadId: string) {
    const key = JSON.stringify([token, threadId])
    return shareRequest(threadReadRequests, key, () => readThreadWithChanges(token, threadId, key))
  },
  readThreadActivity(token: string, threadId: string, turnId: string | null, signal: AbortSignal) {
    const query = new URLSearchParams({ include_images: 'false', activity_only: 'true' })
    if (turnId) query.set('turn_id', turnId)
    else query.set('tail_turns', '1')
    return request<CodexThreadDetails>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}?${query}`, { signal }, { timeoutMs: 15_000, networkRetries: 0 })
  },
  deleteThread(token: string, threadId: string) {
    return request<{ thread_id: string; deleted: true; thread_ids: string[] }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
    }).then((result) => { threadLists.delete(token); return result })
  },
  renameThread(token: string, threadId: string, name: string) {
    return request<{ thread_id: string; name: string }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/name`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }).then((result) => { threadLists.delete(token); return result })
  },
  bindThreadWorkspace(token: string, threadId: string, cwd: string) {
    return request<{ thread_id: string; cwd: string }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/workspace`, {
      method: 'POST',
      body: JSON.stringify({ cwd }),
    }).then((result) => { threadLists.delete(token); return result })
  },
  updateThreadApprovalPolicy(token: string, threadId: string, approvalPolicy: CodexApprovalPolicy) {
    return request<Record<string, unknown>>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/settings`, {
      method: 'POST',
      body: JSON.stringify({ approval_policy: approvalPolicy }),
    })
  },
  pendingClaudePermissions(token: string) {
    return request<{ requests: ClaudePermissionRequest[] }>(token, '/api/v1/codex/permissions', {
      cache: 'no-store',
    }, { timeoutMs: 5_000, networkRetries: 0 })
  },
  claudePermissionDecision(token: string, threadId: string, permissionId: string, allow: boolean) {
    return request<{ decided: boolean }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/permission/${encodeURIComponent(permissionId)}`, {
      method: 'POST',
      body: JSON.stringify({ allow }),
    })
  },
  terminalHandoffStatus(token: string, threadId: string) {
    return request<{ supported: boolean; enabled: boolean; reason?: string }>(token, `/api/v1/codex/terminal/handoff/${encodeURIComponent(threadId)}`)
  },
  setTerminalHandoff(token: string, threadId: string, enabled: boolean) {
    return request<{ supported: boolean; enabled: boolean; reason?: string }>(token, `/api/v1/codex/terminal/handoff/${encodeURIComponent(threadId)}`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    })
  },
  queuedMessages(token: string, threadId: string) {
    return request<{ queue: CodexQueuedMessage[] }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}`)
  },
  messageDeliveryStatus(token: string, threadId: string, messageId: string) {
    return request<
      { state: 'sent' | 'missing' }
      | { state: 'queued'; message: Pick<CodexQueuedMessage, 'id' | 'deliveryState' | 'sendAttempt' | 'editing' | 'blockedReason' | 'webTools'> }
    >(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/delivery/${encodeURIComponent(messageId)}`, undefined, {
      timeoutMs: 10_000, networkRetries: 1,
    })
  },
  scheduledThreadIds(token: string) {
    return request<{ thread_ids: string[] }>(token, '/api/v1/codex/queue/scheduled-thread-ids')
  },
  submitMessage(token: string, threadId: string, message: CodexQueuedMessage) {
    return request<{ queue: CodexQueuedMessage[]; sent: boolean }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/submit`, {
      method: 'POST',
      body: JSON.stringify(message),
    }, { networkRetries: 3 })
  },
  continuePausedThread(token: string, threadId: string, message?: CodexQueuedMessage, interruptedTurnId?: string) {
    return request<{ queue: CodexQueuedMessage[]; continued: boolean; turn_id: string }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/continue`, {
      method: 'POST',
      ...(message || interruptedTurnId ? { body: JSON.stringify({ ...message, ...(interruptedTurnId ? { interrupted_turn_id: interruptedTurnId } : {}) }) } : {}),
    }, { networkRetries: 0 })
  },
  stopInterruptedThread(token: string, threadId: string) {
    return request<{ stopped: boolean }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/stop`, {
      method: 'POST',
    }, { networkRetries: 0 })
  },
  enqueueMessage(token: string, threadId: string, message: CodexQueuedMessage) {
    return request<{ queue: CodexQueuedMessage[] }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/enqueue`, {
      method: 'POST',
      body: JSON.stringify(message),
    }, { networkRetries: 3 })
  },
  enqueueTranslatingMessage(token: string, threadId: string, message: CodexQueuedMessage) {
    return request<{ queue: CodexQueuedMessage[] }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/enqueue-translating`, {
      method: 'POST',
      body: JSON.stringify(message),
    }, { networkRetries: 3 })
  },
  scheduleMessage(token: string, threadId: string, message: CodexQueuedMessage) {
    return request<{ queue: CodexQueuedMessage[] }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/schedule`, {
      method: 'POST',
      body: JSON.stringify(message),
    }, { networkRetries: 3 })
  },
  queueAction(token: string, threadId: string, action: 'edit/begin' | 'edit/end' | 'remove' | 'send-now', messageId: string, ownerId?: string) {
    return request<{ queue: CodexQueuedMessage[]; sent?: boolean }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/${action}`, {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId, owner_id: ownerId }),
    }, action.startsWith('edit/') ? { networkRetries: 0, timeoutMs: 15_000 } : { networkRetries: 3 })
  },
  moveQueuedMessage(token: string, threadId: string, messageId: string, adjacentMessageId: string, direction: 'up' | 'down') {
    return request<{ queue: CodexQueuedMessage[] }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/move`, {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId, adjacent_message_id: adjacentMessageId, direction }),
    }, { networkRetries: 0 })
  },
  renewQueuedEdit(token: string, threadId: string, messageId: string, ownerId: string) {
    return request<{ renewed: boolean }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/edit/renew`, {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId, owner_id: ownerId }),
    }, { timeoutMs: 15_000 })
  },
  startQueuedIfIdle(token: string, threadId: string, messageId: string) {
    return request<{ queue: CodexQueuedMessage[]; sent: boolean }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/start-if-idle`, {
      method: 'POST', body: JSON.stringify({ message_id: messageId }),
    }, { networkRetries: 3 })
  },
  updateQueuedMessage(token: string, threadId: string, message: CodexQueuedMessage) {
    return request<{ queue: CodexQueuedMessage[] }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/edit/update`, {
      method: 'POST',
      body: JSON.stringify(message),
    }, { networkRetries: 0, timeoutMs: 15_000 })
  },
  retryQueuedTranslation(token: string, threadId: string, messageId: string) {
    return request<{ queue: CodexQueuedMessage[] }>(token, `/api/v1/codex/queue/${encodeURIComponent(threadId)}/translation/retry`, {
      method: 'POST',
      body: JSON.stringify({ message_id: messageId }),
    }, { networkRetries: 3 })
  },
  pins(token: string) {
    return request<{ thread_ids: string[] }>(token, '/api/v1/codex/pins')
  },
  initializePins(token: string, threadIds: string[]) {
    return request<{ thread_ids: string[] }>(token, '/api/v1/codex/pins/initialize', {
      method: 'POST', body: JSON.stringify({ thread_ids: threadIds }),
    }, { networkRetries: 3 })
  },
  setThreadPin(token: string, threadId: string, pinned: boolean) {
    return request<{ thread_ids: string[] }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/pin`, {
      method: 'POST', body: JSON.stringify({ pinned }),
    }, { networkRetries: 3 })
  },
  resumeThread(token: string, threadId: string, requestId: string) {
    return request<CodexThread>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/resume`, {
      method: 'POST',
      body: JSON.stringify({ request_id: requestId, include_history: false }),
    }, { networkRetries: 3 })
  },
  models(token: string) {
    return sharedRead(modelRequests, token, () => request<CodexModel[]>(token, '/api/v1/codex/models', undefined, { timeoutMs: 10_000, networkRetries: 0 }))
  },
  handoffToLocalCodex(token: string) {
    return request<{ handedOff: true }>(token, '/api/v1/codex/handoff', { method: 'POST' })
  },
  reclaimForRemote(token: string) {
    return request<CodexRuntime>(token, '/api/v1/codex/reclaim', { method: 'POST' })
  },
  createThread(token: string, model: string | undefined, approvalPolicy: CodexApprovalPolicy | undefined, requestId: string, cwd?: string, engine: 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity' = 'codex') {
    return request<CodexThread>(token, '/api/v1/codex/threads', {
      method: 'POST',
      body: JSON.stringify({ engine, model, approval_policy: approvalPolicy, request_id: requestId, cwd }),
    }, { networkRetries: 3 }).then((result) => { threadLists.delete(token); return result })
  },
  async uploadPdfAttachment(token: string, file: File, requestId?: string, previousInstance?: string, recordInstance?: (instance: string) => Promise<boolean>) {
    const query = new URLSearchParams({ name: file.name })
    if (requestId) {
      let receipt: { state: 'missing' | 'ready' | 'expired'; request_id: string; server_instance?: string; attachment_id?: string; name?: string; size?: number }
      try {
        receipt = await request(token, `/api/v1/codex/pdf-attachments/receipts/${encodeURIComponent(requestId)}`)
      } catch (reason) {
        if (reason instanceof RemoteApiError && reason.status === 404) throw new Error('电脑端暂不支持安全核对附件上传，请更新电脑端后重试。')
        throw reason
      }
      if (receipt.request_id !== requestId || !receipt.server_instance || !recordInstance || !['missing', 'ready', 'expired'].includes(receipt.state)) {
        throw new Error('附件上传回执无效，原文件已保留。')
      }
      if (previousInstance && previousInstance !== receipt.server_instance) throw new Error('电脑端已重启，无法确认之前的上传结果；请核对后重新选择文件。')
      if (receipt.state === 'expired') throw new Error('原上传附件已过期，请重新选择文件。')
      if (receipt.state === 'ready') {
        if (!receipt.attachment_id || !receipt.name || receipt.size !== file.size) throw new Error('附件上传回执与原文件不一致。')
        return { attachment_id: receipt.attachment_id, name: receipt.name, size: receipt.size }
      }
      // Persist the server's identity before sending any bytes. A restart loses
      // its in-memory receipts, so a later "missing" must not imply a safe retry.
      if (!await recordInstance(receipt.server_instance)) throw new Error('附件已移除或无法保存上传状态。')
      query.set('request_id', requestId)
    }
    const result = await request<{ attachment_id: string; name: string; size: number; request_id?: string }>(token, `/api/v1/codex/pdf-attachments?${query.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    })
    if (requestId && result.request_id !== requestId) throw new Error('电脑端没有返回可核对的上传回执，原文件已保留。')
    return result
  },
  readPdfAttachment(token: string, attachmentId: string) {
    return request<Blob>(token, `/api/v1/codex/pdf-attachments/${encodeURIComponent(attachmentId)}/content`, undefined, {
      readResponse: response => response.blob(),
    })
  },
  uploadAnswerImages(token: string, images: CodexImageAttachment[]) {
    return request<{ images: { name: string; path: string }[] }>(token, '/api/v1/codex/answer-images', {
      method: 'POST',
      body: JSON.stringify({ images: images.map((image) => ({ name: image.name, media_type: image.mediaType, data: image.data })) }),
    })
  },
  startTurn(token: string, threadId: string, input: {
    prompt: string
    originalText?: string
    translatedText?: string
    direct?: boolean
    images: CodexImageAttachment[]
    documents?: CodexDocumentAttachment[]
    model?: string
    effort?: string
    approvalPolicy?: CodexApprovalPolicy
    claudeModel?: string
    claudeEffort?: string
    deepseekAgentPreset?: DeepSeekAgentPreset
    deepseekTeamEnabled?: boolean
    deepseekPermissionMode?: DeepSeekPermissionMode
    claudePermissionMode?: ClaudeCodePermissionMode
    webTools?: { search: boolean; fetch: boolean }
    requestId: string
  }) {
    return request<{ turn_id: string | null }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/turns`, {
      method: 'POST',
      body: JSON.stringify({
        prompt: input.prompt,
        original_text: input.originalText,
        translated_text: input.translatedText,
        direct: input.direct,
        model: input.model,
        effort: input.effort,
        approval_policy: input.approvalPolicy,
        claude_model: input.claudeModel,
        claude_effort: input.claudeEffort,
        claude_permission_mode: input.claudePermissionMode,
        deepseek_agent_preset: input.deepseekAgentPreset,
        deepseek_team_enabled: input.deepseekTeamEnabled,
        deepseek_permission_mode: input.deepseekPermissionMode,
        web_tools: input.webTools,
        request_id: input.requestId,
        images: input.images.map((image) => ({
          name: image.name,
          media_type: image.mediaType,
          data: image.data,
        })),
        pdf_attachments: (input.documents ?? []).flatMap((document) => document.sourceFileId ? [document.sourceFileId] : []),
      }),
    }, { networkRetries: 3 })
  },
  steerTurn(token: string, threadId: string, input: {
    prompt: string
    originalText?: string
    translatedText?: string
    direct?: boolean
    images: CodexImageAttachment[]
    documents?: CodexDocumentAttachment[]
    claudeModel?: string
    claudeEffort?: string
    deepseekAgentPreset?: DeepSeekAgentPreset
    deepseekTeamEnabled?: boolean
    deepseekPermissionMode?: DeepSeekPermissionMode
    model?: string
    effort?: string
    claudePermissionMode?: string
    webTools?: { search: boolean; fetch: boolean }
    requestId: string
  }) {
    return request<{ turn_id: string | null }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/steer`, {
      method: 'POST',
      body: JSON.stringify({
        prompt: input.prompt,
        original_text: input.originalText,
        translated_text: input.translatedText,
        direct: input.direct,
        request_id: input.requestId,
        model: input.model,
        effort: input.effort,
        claude_model: input.claudeModel,
        claude_effort: input.claudeEffort,
        claude_permission_mode: input.claudePermissionMode,
        web_tools: input.webTools,
        deepseek_agent_preset: input.deepseekAgentPreset,
        deepseek_team_enabled: input.deepseekTeamEnabled,
        deepseek_permission_mode: input.deepseekPermissionMode,
        images: input.images.map((image) => ({
          name: image.name,
          media_type: image.mediaType,
          data: image.data,
        })),
        pdf_attachments: (input.documents ?? []).flatMap((document) => document.sourceFileId ? [document.sourceFileId] : []),
      }),
    }, { networkRetries: 3 })
  },
  interrupt(token: string, threadId: string, turnId?: string | null) {
    return request<{ interrupted: boolean; stale?: boolean }>(token, `/api/v1/codex/threads/${encodeURIComponent(threadId)}/interrupt`, {
      method: 'POST',
      body: JSON.stringify({ turn_id: turnId }),
    })
  },
  connect(token: string, onEvent: (event: RemoteEvent) => void, onState: (state: 'connecting' | 'connected' | 'disconnected' | 'unavailable') => void, threadId: string | null = null) {
    const url = new URL('/api/v1/codex/ws', window.location.origin)
    url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    onState('connecting')
    let stopped = false
    const speedSocketId = Symbol()
    let detachOutputSpeed: (() => void) | undefined
    let receivedConnection = false
    let subscribedThreadId = threadId
    let supportsSubscriptions = false
    let supportsHeartbeats = false
    let lastReceivedAt = Date.now()
    let connectionTimeout: number | undefined
    let heartbeatTimer: number | undefined
    let heartbeatDeadline: number | undefined
    let pingSequence = 0
    let pendingPing: { id: string; sentAt: number; promise: Promise<boolean>; resolve: (healthy: boolean) => void } | null = null

    const finishPing = (healthy: boolean) => {
      if (heartbeatDeadline !== undefined) window.clearTimeout(heartbeatDeadline)
      heartbeatDeadline = undefined
      const ping = pendingPing
      pendingPing = null
      ping?.resolve(healthy)
    }
    const clearTimers = () => {
      if (connectionTimeout !== undefined) window.clearTimeout(connectionTimeout)
      if (heartbeatTimer !== undefined) window.clearTimeout(heartbeatTimer)
      connectionTimeout = undefined
      heartbeatTimer = undefined
      finishPing(false)
    }
    const fail = (message?: string, nextState: 'disconnected' | 'unavailable' = 'disconnected') => {
      if (stopped) return
      stopped = true
      detachOutputSpeed?.()
      clearTimers()
      socket.close()
      if (message) onEvent({ type: 'error', source: 'connection', message })
      onState(nextState)
    }
    const send = (payload: Record<string, unknown>) => {
      if (stopped || socket.readyState !== WebSocket.OPEN) return false
      try {
        socket.send(JSON.stringify(payload))
        return true
      } catch {
        fail()
        return false
      }
    }
    const scheduleHeartbeat = () => {
      if (heartbeatTimer !== undefined) window.clearTimeout(heartbeatTimer)
      if (stopped || !supportsHeartbeats) return
      heartbeatTimer = window.setTimeout(() => {
        heartbeatTimer = undefined
        if (document.visibilityState === 'hidden' || Date.now() - lastReceivedAt < heartbeatIntervalMs) {
          scheduleHeartbeat()
        } else {
          void checkConnection()
        }
      }, heartbeatIntervalMs)
    }
    const transmitPing = () => {
      const ping = pendingPing
      if (!ping) return
      ping.sentAt = Date.now()
      if (!send({ type: 'ping', id: ping.id })) {
        fail()
        return
      }
      heartbeatDeadline = window.setTimeout(() => {
        if (pendingPing !== ping || stopped) return
        if (document.visibilityState === 'hidden') {
          finishPing(false)
          scheduleHeartbeat()
        } else if (Date.now() - ping.sentAt > heartbeatTimeoutMs + 5_000) {
          // A frozen mobile timer can run immediately after waking. Give the
          // restored network a fresh probe instead of timing out its sleep.
          transmitPing()
        } else {
          fail('聊天连接暂时没有响应，正在重新连接…')
        }
      }, heartbeatTimeoutMs)
    }
    const checkConnection = (): Promise<boolean> => {
      if (stopped || !receivedConnection) return Promise.resolve(false)
      if (socket.readyState !== WebSocket.OPEN) {
        fail()
        return Promise.resolve(false)
      }
      // Older servers reject unknown messages. Reconnect a stale connection
      // only when asked on foreground/network recovery until they are updated.
      if (!supportsHeartbeats) return Promise.resolve(Date.now() - lastReceivedAt < heartbeatIntervalMs)
      if (pendingPing) {
        const ping = pendingPing
        if (Date.now() - ping.sentAt > 1_000) {
          if (heartbeatDeadline !== undefined) window.clearTimeout(heartbeatDeadline)
          transmitPing()
        }
        return ping.promise
      }
      if (heartbeatTimer !== undefined) window.clearTimeout(heartbeatTimer)
      heartbeatTimer = undefined
      let resolve!: (healthy: boolean) => void
      const promise = new Promise<boolean>((done) => { resolve = done })
      pendingPing = { id: String(++pingSequence), sentAt: Date.now(), promise, resolve }
      transmitPing()
      return promise
    }
    const armConnectionTimeout = (milliseconds: number) => {
      if (connectionTimeout !== undefined) window.clearTimeout(connectionTimeout)
      connectionTimeout = window.setTimeout(() => {
        if (!receivedConnection) fail('连接服务器超时，正在重试…', 'unavailable')
      }, milliseconds)
    }
    const subscribeThread = (nextThreadId: string | null) => {
      subscribedThreadId = nextThreadId
      if (supportsSubscriptions) send({ type: 'thread.subscribe', thread_id: nextThreadId })
    }
    armConnectionTimeout(webSocketOpenTimeoutMs)
    socket.addEventListener('open', () => {
      if (!send({ type: 'codex.client.hello', protocol_version: 1, token, thread_id: subscribedThreadId })) return
      armConnectionTimeout(webSocketConnectionTimeoutMs)
    })
    socket.addEventListener('message', (message) => {
      if (stopped) return
      try {
        const event = JSON.parse(String(message.data)) as RemoteEvent
        if (!event.type) return
        lastReceivedAt = Date.now()
        if (event.type === 'pong') {
          if (pendingPing?.id === event.id) {
            finishPing(true)
            scheduleHeartbeat()
          }
          return
        }
        if (event.type === 'connection') {
          detachOutputSpeed?.()
          detachOutputSpeed = attachOutputSpeedSocket(token, speedSocketId, (threads) => {
            if (event.outputSpeedSubscriptions) send({ type: 'usage.speed.subscribe', thread_ids: threads })
          })
          refreshLocalUsage(token)
          if (event.threadSubscriptions && !supportsSubscriptions) {
            supportsSubscriptions = true
            subscribeThread(subscribedThreadId)
          }
          supportsHeartbeats ||= event.heartbeats === true
          receivedConnection = true
          if (connectionTimeout !== undefined) window.clearTimeout(connectionTimeout)
          connectionTimeout = undefined
          scheduleHeartbeat()
          onState(event.connected ? 'connected' : event.available ? 'disconnected' : 'unavailable')
        }
        observeOutputSpeed(token, speedSocketId, event)
        if (event.method === 'usage/speed/delta' || event.method === 'usage/speed/phase') return
        if (event.type === 'notification' && event.method === 'usage/local/updated') {
          if (event.params) publishLocalUsage(token, event.params)
          return
        }
        onEvent(event)
      } catch {
        fail('聊天连接返回异常，正在重新连接…')
      }
    })
    socket.addEventListener('error', () => fail())
    socket.addEventListener('close', () => {
      if (stopped) return
      stopped = true
      detachOutputSpeed?.()
      clearTimers()
      onState('disconnected')
    })
    return {
      checkConnection,
      subscribeThread,
      respondToApproval(requestId: string | number, response: 'accept' | 'decline' | 'cancel' | Record<string, unknown>, remember?: 'tool' | 'server') {
        return send({ type: 'approval.response', request_id: requestId, ...(typeof response === 'string' ? { decision: response } : { response }), ...(remember ? { remember } : {}) })
      },
      close() {
        stopped = true
        detachOutputSpeed?.()
        clearTimers()
        socket.close()
      },
    }
  },
}
