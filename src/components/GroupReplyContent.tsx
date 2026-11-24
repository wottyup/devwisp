import { useMemo, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { groupReplyFocus } from '../lib/groupReplyFocus'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import { ClaudeReplyText } from './ClaudeReplyText'
import './GroupReplyContent.css'

export function GroupReplyContent({ text, render = (value) => <ClaudeReplyText text={value} /> }: { text: string; render?: (value: string) => ReactNode }) {
  useUiLanguage()
  const focus = useMemo(() => groupReplyFocus(text), [text])
  const [expanded, setExpanded] = useState(false)
  if (!focus.folded) return <>{render(text)}</>
  return <div className="group-reply-focus">
    {focus.highlights.length ? render(focus.highlights.join('\n\n'))
      : <p className="group-reply-focus__preview">{focus.preview || ui('详细回复已收起')}</p>}
    <details className="group-reply-details" open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary><ChevronDown size={14} aria-hidden="true" /><span>{ui(expanded ? '收起完整回复' : '查看完整回复')}</span></summary>
      {expanded && render(text)}
    </details>
  </div>
}
