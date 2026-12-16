import { Bot } from 'lucide-react'
import { ui } from '../lib/uiLanguage'
import type { ChatEngine } from './chatTypes'

export function engineLabel(engine: ChatEngine | 'external-agent') {
  if (engine === 'external-agent') return ui('外部 Agent')
  return engine === 'antigravity' ? 'Antigravity' : engine === 'deepseek-harness' ? 'DeepSeek Harness' : engine === 'claude-code' ? 'Claude Code' : 'Codex'
}

export function EngineBrandIcon({ engine, size = 16 }: { engine: ChatEngine | 'external-agent'; size?: number }) {
  if (engine === 'external-agent') return <Bot size={size} aria-hidden="true" />
  return <span className={`engine-brand-icon engine-brand-icon--${engine}`} style={{ width: size, height: size }} aria-hidden="true" />
}
