import { Fragment, memo, useRef, type ReactNode } from 'react'
import { type CodexActivityTimelineEntry, type CodexFileChange, type CodexOperation } from '../hooks/useDevWisp'
import { uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { ChatOperationLog } from './ChatStatusBar'
import { MessageContent } from './MessageContent'

export function activityTimelineMatchesText(text: string, timeline: CodexActivityTimelineEntry[], messageId?: string) {
  const messageEntries = timeline.filter((entry): entry is Extract<CodexActivityTimelineEntry, { type: 'message' }> => entry.type === 'message' && entry.length > 0)
  if (messageEntries.length === 0) return true
  if (messageId && !messageId.startsWith('streaming-') && messageEntries[0].itemId !== messageId) return false

  let offset = 0
  for (const [index, entry] of messageEntries.entries()) {
    if (index > 0) {
      if (text.slice(offset, offset + 2) !== '\n\n') return false
      offset += 2
    }
    if (offset + entry.length > text.length) return false
    offset += entry.length
  }
  return offset === text.length
}

export const ActivityTimelineContent = memo(function ActivityTimelineContent({ text, timeline, operations, fileChanges = [], onOpenFile, onOpenImage, onToggleDetails, preferWebUrlLabel = false, streaming = false, messageId, choiceItemId, choicePromptText, choiceCard }: {
  text: string
  timeline: CodexActivityTimelineEntry[]
  operations: CodexOperation[]
  fileChanges?: CodexFileChange[]
  onOpenFile: (path: string, diff?: string) => void
  onOpenImage: (path: string) => void
  onToggleDetails?: () => void
  preferWebUrlLabel?: boolean
  streaming?: boolean
  messageId?: string
  choiceItemId?: string
  choicePromptText?: string
  choiceCard?: ReactNode
}) {
  useUiLanguage()
  const keepStreamingLayout = useRef(streaming)
  if (streaming) keepStreamingLayout.current = true
  const operationById = new Map(operations.map((operation) => [operation.id, operation]))
  const renderStableContent = () => {
    const choiceStart = choiceCard && choicePromptText ? text.indexOf(choicePromptText) : -1
    const beforeChoiceText = choiceStart >= 0 ? text.slice(0, choiceStart).trim() : text
    const afterChoiceText = choiceStart >= 0 ? text.slice(choiceStart + choicePromptText!.length).trim() : ''
    return <div className="activity-timeline">
      {beforeChoiceText ? <MessageContent text={beforeChoiceText} hideStandaloneSeparators preferWebUrlLabel={preferWebUrlLabel} /> : null}
      {choiceCard}
      {afterChoiceText ? <MessageContent text={afterChoiceText} hideStandaloneSeparators preferWebUrlLabel={preferWebUrlLabel} /> : null}
      <ChatOperationLog operations={operations} fileChanges={fileChanges} onToggleDetails={onToggleDetails} onOpenFile={onOpenFile} onOpenImage={onOpenImage} />
    </div>
  }
  // Keep one DOM layout throughout a live reply. Timeline lengths and text
  // render in separate updates, so switching layouts per chunk makes it jump.
  if (keepStreamingLayout.current) return renderStableContent()
  // Message lengths can lag behind the already rendered streaming text. When
  // there are no visible operations, splitting on those lengths only creates
  // a second block that makes one sentence appear to reflow between rows.
  if (!choiceCard && !timeline.some((entry) => entry.type === 'operation' && operationById.has(entry.operationId))) {
    return text ? <MessageContent text={text} hideStandaloneSeparators preferWebUrlLabel={preferWebUrlLabel} /> : null
  }
  // A restored or streamed turn can retain message lengths from an older
  // snapshot. Never use those offsets to cut the current reply mid-sentence.
  if (text && !activityTimelineMatchesText(text, timeline, messageId)) return renderStableContent()
  const blocks: Array<{ type: 'message'; key: string; text: string } | { type: 'operations'; key: string; operations: CodexOperation[] } | { type: 'choice'; key: string }> = []
  let textOffset = 0
  let messageCount = 0
  let hasTextEntry = false

  for (const entry of timeline) {
    if (entry.type === 'message') {
      if (entry.length <= 0) continue
      hasTextEntry = true
      const separator = messageCount > 0 && text.slice(textOffset, textOffset + 2) === '\n\n' ? '\n\n' : ''
      textOffset += separator.length
      const segment = text.slice(textOffset, textOffset + entry.length)
      textOffset += segment.length
      messageCount += 1
      if (choiceCard && entry.itemId === choiceItemId) {
        blocks.push({ type: 'choice', key: `choice-${entry.itemId}` })
        continue
      }
      if (!segment) continue
      const lastBlock = blocks.at(-1)
      if (lastBlock?.type === 'message') lastBlock.text += separator + segment
      else blocks.push({ type: 'message', key: `message-${entry.itemId}`, text: segment })
      continue
    }

    const operation = operationById.get(entry.operationId)
    if (!operation) continue
    const lastBlock = blocks.at(-1)
    if (lastBlock?.type === 'operations') lastBlock.operations.push(operation)
    else blocks.push({ type: 'operations', key: `operation-${operation.id}`, operations: [operation] })
  }

  if (text && !hasTextEntry) blocks.unshift({ type: 'message', key: 'message-fallback', text })
  else if (textOffset < text.length) {
    const trailingText = text.slice(textOffset)
    const lastBlock = blocks.at(-1)
    if (lastBlock?.type === 'message') lastBlock.text += trailingText
    else blocks.push({ type: 'message', key: 'message-trailing', text: trailingText })
  }

  if (blocks.length === 0) return null

  return (
    <div className="activity-timeline">
      {blocks.map((block) => block.type === 'message'
        ? <MessageContent key={block.key} text={block.text} hideStandaloneSeparators preferWebUrlLabel={preferWebUrlLabel} />
        : block.type === 'choice' ? <Fragment key={block.key}>{choiceCard}</Fragment>
          : <ChatOperationLog
            key={block.key}
            operations={block.operations}
            fileChanges={fileChanges}
            onToggleDetails={onToggleDetails}
            onOpenFile={onOpenFile}
            onOpenImage={onOpenImage}
            title={block.operations.length === 1 ? block.operations[0].label : uiFormat("{0} 个连续操作", block.operations.length)}
          />)}
    </div>
  )
})
