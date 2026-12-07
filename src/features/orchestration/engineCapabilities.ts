import type { ChatEngine } from '../../components/chatTypes'

export type CapabilityState = 'supported' | 'unsupported' | 'unknown'
export type EngineOperation = 'send' | 'stop' | 'approval' | 'question' | 'native-fork' | 'rollback' | 'quota' | 'account-switch'
export interface EngineCapability {
  engine: ChatEngine
  operation: EngineOperation
  state: CapabilityState
  basis: 'source' | 'runtime'
  version: string | null
  evidence: string
  reason: string
}

export const engineNames: Record<ChatEngine, string> = {
  codex: 'Codex', 'claude-code': 'Claude Code', 'deepseek-harness': 'DeepSeek Harness', antigravity: 'Antigravity',
}

/** Audited at f64db14fb. Source support never proves a connected CLI's version or availability. */
export function engineCapability(engine: ChatEngine, operation: EngineOperation): EngineCapability {
  const base = { engine, operation, basis: 'source' as const, version: null }
  if (operation === 'native-fork' || operation === 'rollback') return {
    ...base, state: 'unsupported', evidence: 'src/lib/devwispClient.ts; server/devwisp/app.py',
    reason: 'The current DevWisp adapter exposes no native fork or rollback operation. This says nothing about upstream CLI support.',
  }
  if (operation === 'quota') return engine === 'antigravity'
    ? { ...base, state: 'supported', evidence: 'server/devwisp/app.py: antigravity_quota; server/devwisp/antigravity_quota.py', reason: 'A quota endpoint exists; actual quota remains unknown until that endpoint supplies a value.' }
    : { ...base, state: 'unknown', evidence: 'server/devwisp/app.py: local_chat_usage', reason: 'Local token or cost accounting does not establish a provider plan quota.' }
  if (operation === 'account-switch') return {
    ...base, state: 'unknown', evidence: 'server/devwisp/native_engine_profiles.py; server/devwisp/native_engine_config.py',
    reason: 'Provider configuration does not prove that a running native account can be switched safely.',
  }
  if (operation === 'question' && engine === 'claude-code') return {
    ...base, state: 'unknown', evidence: 'src/components/GlobalRequests.tsx; server/devwisp/claude_code.py',
    reason: 'Permission decisions exist; a separate native structured-answer operation has not been verified.',
  }
  const evidence = operation === 'approval'
    ? engine === 'codex' ? 'src/hooks/useDevWisp.ts: respondToApproval; server/devwisp/codex_app_server.py'
      : 'src/hooks/useDevWisp.ts: respondToClaudePermission; server/devwisp/app.py: decide_permission'
    : operation === 'question'
      ? engine === 'codex' ? 'src/components/ServerRequestCard.tsx: item/tool/requestUserInput'
        : 'src/hooks/useDevWisp.ts: respondToDeepseekQuestion; server/devwisp/app.py: answer_agent_question'
      : operation === 'stop' ? 'server/devwisp/app.py: interrupt_turn'
        : 'src/hooks/useDevWisp.ts; server/devwisp/app.py: shared_queue'
  return { ...base, state: 'supported', evidence, reason: 'An existing adapter handles this operation. Runtime availability and native version require a separate check.' }
}

export interface RuntimeCapability {
  engine: ChatEngine
  operation: EngineOperation
  state: CapabilityState
  version: string | null
  evidence: string
  reason: string
}

/** No runtime evidence means unknown, even when an operation exists in source. */
export function runtimeCapability(engine: ChatEngine, operation: EngineOperation, probe?: RuntimeCapability): EngineCapability {
  const source = engineCapability(engine, operation)
  if (source.state === 'unsupported') return source
  if (!probe || probe.engine !== engine || probe.operation !== operation || !probe.evidence.trim()) return {
    ...source, state: 'unknown', basis: 'runtime', reason: 'No matching runtime capability check is available.',
  }
  return { ...probe, basis: 'runtime' }
}
