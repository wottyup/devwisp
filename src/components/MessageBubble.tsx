import { AlertTriangle, Check, Copy, FileText, RefreshCw, UsersRound } from './common/Icons'
import { memo, useMemo } from 'react'
import { type CodexActivityTimelineEntry, type CodexFileChange, type CodexOperation } from '../hooks/useDevWisp'
import { useStreamingTextReveal } from '../hooks/useStreamingTextReveal'
import { isLegacyTeamPrompt } from '../lib/legacyTeamPrompt'
import { type CodexDocumentAttachment, type CodexImageAttachment, type CodexMessage } from '../lib/devwispClient'
import { createMessageQuoteDocument, readMessageQuote } from '../lib/messageQuote'
import { parseAssistantChoiceContent, type MessageChoiceGroup } from '../lib/messageChoices'
import { type TranslationPreferences } from '../lib/translationPreferences'
import { getUiLanguage, ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { ActivityTimelineContent } from './ActivityTimelineContent'
import { AssistantTranslation } from './AssistantTranslation'
import { dateFormatters, emptyOperations, EngineBrandIcon, resendImageAttachments } from './chatShared'
import { type ChatEngine, type ChoiceReplyDelivery, type ComposerMenuOption } from './chatTypes'
import { ChatOperationLog, formatTurnDuration } from './ChatStatusBar'
import { HarnessTurnDetails } from './HarnessTurnDetails'
import { ImagePreviewButton } from './ImagePreviewButton'
import { useHistoryImageAnnotation, type HistoryImageAnnotationDraft } from '../features/composer/annotation/HistoryImageAnnotation'
import { MessageChoiceForm } from './MessageChoiceForm'
import { MessageContent } from './MessageContent'
import { MessageFileLinks } from './MessageFileLink'
import { MessageQuoteMenu } from './MessageQuoteMenu'
import { MessageQuoteCard } from './MessageQuoteCard'
import { AssistantFormattingContext, AssistantMessageContext } from './MessageFormattingContext'
import { PastedTablePreview } from './PastedTablePreview'
import { sourcesFromOperations, type WebSource } from '../lib/webActivity'
import { WebSources } from './WebSources'
import { PlanMessageContext, type PlanDraftBinding } from '../features/artifacts/PlanMessageContext'
import { MessagePlanPreviews, PlanSelectionCard } from '../features/artifacts/PlanPreview'
import { planSetsFromText, readPlanSelection } from '../features/artifacts/planModel'

function formatMessageTimestamp(value: string | undefined) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : dateFormatters[getUiLanguage()].messageTimestamp.format(date)
}

export const MessageBubble = memo(function MessageBubble({ token, cwd, translation, translationRevision, message, originalTextOverride, assistantName, operations, fileChanges, activityTimeline, showOperations, showSources, sources, choiceVisible, choiceEnabled, choiceGroupFilter, onUseChoices, onSendChoices, assistantModelOptions, copyFeedback, onCopy, onQuote, onResend, resendingMessageId, canResend, onToggleDetails, onOpenFile, onOpenImage, assistantDisplayName, assistantEngineOverride, annotationDraft, planDraft }: {
  token: string
  cwd?: string
  translation: TranslationPreferences
  translationRevision: number
  message: CodexMessage
  originalTextOverride?: string
  assistantName: string
  assistantDisplayName?: string
  assistantEngineOverride?: ChatEngine
  operations: CodexOperation[]
  fileChanges: CodexFileChange[]
  activityTimeline: CodexActivityTimelineEntry[]
  showOperations: boolean
  // Sources are shown independently of the hidden tool-log toggle. When a
  // caller passes explicit `sources` they win; otherwise they are derived from
  // `operations`. `showSources` defaults to `showOperations` so existing callers
  // (single chat) keep showing the entry once per turn.
  showSources?: boolean
  sources?: WebSource[]
  choiceVisible?: boolean
  choiceEnabled?: boolean
  choiceGroupFilter?: (group: MessageChoiceGroup) => boolean
  onUseChoices?: (reply: string, images?: CodexImageAttachment[]) => boolean
  onSendChoices?: (reply: string, images?: CodexImageAttachment[]) => Promise<ChoiceReplyDelivery | false>
  assistantModelOptions: ComposerMenuOption[]
  copyFeedback: string | null
  onCopy: (message: CodexMessage, displayedText?: string) => void | Promise<void>
  onQuote?: (quote: CodexDocumentAttachment, images: CodexImageAttachment[]) => boolean
  onResend: (message: CodexMessage) => boolean | Promise<boolean>
  resendingMessageId: string | null
  canResend: boolean
  onToggleDetails?: () => void
  onOpenFile: (path: string, diff?: string) => void
  onOpenImage: (path: string) => void
  annotationDraft?: HistoryImageAnnotationDraft
  planDraft?: PlanDraftBinding
}) {
  useUiLanguage()
  const planSets = useMemo(() => message.role === 'assistant' ? planSetsFromText(message.text) : [], [message.role, message.text])
  const planHost = useMemo(() => message.role === 'assistant' ? { sets: planSets, draft: planDraft, streaming: Boolean(message.streaming),
    source: { threadId: planDraft?.threadId ?? '', messageId: message.id, turnId: message.turnId } } : null, [planSets, planDraft, message.role, message.streaming, message.id, message.turnId])
  const annotateHistory = useHistoryImageAnnotation(annotationDraft)
  const previewImages = useMemo(() => message.images?.map((image) => ({ src: image.previewUrl, name: image.name })), [message.images])
  // Whole-message copy waits for the turn; rendered tables and closed code blocks can be copied immediately.
  const showCopyAction = !message.streaming && Boolean(message.text || message.documents?.length || message.images?.length)
  const quoteImages = useMemo(() => resendImageAttachments(message.images), [message.images])
  const resendImages = message.role === 'user' ? quoteImages : []
  const operationSources = sourcesFromOperations(operations)
  const visibleSources = sources?.length ? sources : operationSources.length ? operationSources : message.sources ?? []
  const resendingThisMessage = resendingMessageId === message.id
  const renderCopyAction = (displayedText: string, includeResend = false) => showCopyAction ? <div className="chat-message__actions">
    {includeResend ? <button className="chat-message__resend" type="button" onClick={() => void onResend(message)} disabled={!canResend || !resendImages || resendingMessageId !== null} aria-label={ui('重新发送')} data-tooltip={ui('重新发送')}><RefreshCw className={resendingThisMessage ? 'spin' : undefined} size={13} /></button> : null}
    <button type="button" onClick={() => void onCopy(message, displayedText)}>{copyFeedback && copyFeedback !== '复制失败' ? <Check size={13} /> : <Copy size={13} />}{copyFeedback ? uiMessage(copyFeedback) : ui('复制')}</button>
    {onQuote ? <MessageQuoteMenu images={quoteImages} quote={{
      text: [displayedText.trim() ? displayedText : '',
        ...(message.images?.map((image) => uiFormat('[图片：{0}]', image.name)) ?? []),
        ...(message.documents?.map((document) => uiFormat('[附件：{0}]', document.name)) ?? []),
      ].filter(Boolean).join('\n\n').replace(/\r\n?/g, '\n'),
      author: message.role === 'user' ? ui('你') : assistantDisplayName ?? assistantName,
      role: message.role,
    }} onQuote={(quote, images) => onQuote(createMessageQuoteDocument(quote), images)} /> : null}
  </div> : null
  const sentAtLabel = formatMessageTimestamp(message.sentAt)
  const replyStartedAtLabel = formatMessageTimestamp(message.role === 'assistant' ? message.replyStartedAt : undefined)
  const assistantEngine = assistantEngineOverride ?? (assistantName === 'Antigravity' ? 'antigravity' : assistantName === 'DeepSeek Harness' ? 'deepseek-harness' : assistantName === 'Claude Code' ? 'claude-code' : 'codex')
  const revealedText = useStreamingTextReveal(message.text, Boolean(message.role === 'assistant' && message.streaming
    && !(translation.enabled && translation.showTranslated) && !message.questions?.length))
  const choiceText = message.streaming ? message.text.slice(0, message.completedTextLength ?? 0) : message.text
  const structuredQuestions = choiceVisible && message.questions?.length ? message.questions : null
  const choiceContent = useMemo(() => {
    if (!choiceVisible || message.role !== 'assistant') return null
    const content = structuredQuestions ? { groups: structuredQuestions, onlyChoices: false } : parseAssistantChoiceContent(choiceText)
    if (!choiceGroupFilter) return content
    const groups = content.groups.filter(choiceGroupFilter)
    return { groups, onlyChoices: content.onlyChoices && groups.length === content.groups.length }
  }, [choiceVisible, choiceText, message.role, structuredQuestions, choiceGroupFilter])
  const choiceGroups = choiceContent?.groups ?? []
  const choiceCard = choiceGroups.length > 0 && onUseChoices && onSendChoices
    ? <MessageChoiceForm key={JSON.stringify(choiceGroups)} groups={choiceGroups} enabled={Boolean(choiceEnabled)} onUse={onUseChoices} onSend={onSendChoices} />
    : null
  const assistantModelLabel = message.role === 'assistant' && message.model
    ? assistantModelOptions.find((option) => option.value === message.model)?.label
    ?? (message.model === 'default' ? ui('本机默认模型') : message.model)
    : null
  const assistantEffortLabel = message.role === 'assistant' && message.effort
    ? message.effort === 'default' ? assistantName === 'Claude Code' ? ui('本机默认') : ui('默认') : message.effort
    : null
  const showAssistantPreferences = message.role === 'assistant' && !message.streaming && Boolean(assistantModelLabel || assistantEffortLabel)
  const choiceInTimeline = Boolean(choiceCard && structuredQuestions && message.choiceItemId
    && activityTimeline.some((entry) => entry.type === 'message' && entry.itemId === message.choiceItemId && entry.length > 0))
  const promptStart = choiceCard && structuredQuestions && message.choicePromptText
    ? message.text.indexOf(message.choicePromptText) : -1
  const splitStructuredChoice = Boolean(choiceCard && structuredQuestions && !choiceInTimeline && promptStart >= 0
    && !activityTimeline.some((entry) => entry.type === 'operation'))
  const originalText = message.originalText ?? originalTextOverride
  const originalUserText = message.role === 'user' && originalText && originalText !== message.text ? originalText : undefined
  const showTranslatedUser = Boolean(translation.enabled && translation.showTranslated)
  const translateAssistant = message.role === 'assistant' && showTranslatedUser
  const completedAssistantText = message.streaming && choiceCard
    ? message.text.slice(0, message.completedTextLength ?? 0)
    : message.streaming ? '' : message.text
  const displayedUserText = originalUserText && !showTranslatedUser ? originalUserText : message.text
  const renderedText = message.role === 'user' ? displayedUserText : choiceContent?.onlyChoices && choiceText === message.text ? '' : revealedText
  const preferWebUrlLabel = message.role === 'assistant'
  const beforeChoiceText = splitStructuredChoice ? message.text.slice(0, promptStart).trim() : ''
  const afterChoiceText = splitStructuredChoice ? message.text.slice(promptStart + (message.choicePromptText?.length ?? 0)).trim() : ''
  const renderReplyText = (value: string) => <MessageContent text={value} hideStandaloneSeparators preferWebUrlLabel />
  const bodyContent = splitStructuredChoice ? <>
    {beforeChoiceText ? <MessageContent text={beforeChoiceText} hideStandaloneSeparators preferWebUrlLabel={preferWebUrlLabel} /> : null}
    {choiceCard}
    {afterChoiceText ? <MessageContent text={afterChoiceText} hideStandaloneSeparators preferWebUrlLabel={preferWebUrlLabel} /> : null}
  </> : message.role === 'assistant' && (activityTimeline.length > 0 || message.streaming || message.id.startsWith('streaming-assistant-'))
    ? <ActivityTimelineContent text={renderedText} timeline={activityTimeline} operations={showOperations ? operations : emptyOperations} fileChanges={fileChanges} onToggleDetails={onToggleDetails} onOpenFile={onOpenFile} onOpenImage={onOpenImage} preferWebUrlLabel={preferWebUrlLabel} streaming={message.streaming} messageId={message.id} choiceItemId={choiceInTimeline ? message.choiceItemId : undefined} choicePromptText={choiceInTimeline ? message.choicePromptText : undefined} choiceCard={choiceInTimeline ? choiceCard : undefined} />
    : renderedText ? message.role === 'assistant' ? renderReplyText(renderedText) : <MessageContent text={renderedText} preferWebUrlLabel={false} /> : null

  return (
    <MessageFileLinks token={token} cwd={cwd} enabled={message.role === 'assistant'}>
      <AssistantMessageContext.Provider value={message.role === 'assistant'}>
        <AssistantFormattingContext.Provider value={message.role === 'assistant'}>
          <PlanMessageContext.Provider value={planHost}>
          <article className={`chat-message chat-message--${message.role}`} data-message-id={message.id}>
            <span className="chat-message__avatar">{message.role === 'user' ? ui('你') : 'C'}</span>
            <div className="chat-message__body">
              <div className="chat-message__meta">
                {message.role === 'assistant' ? <strong className={`chat-message__assistant-name chat-message__assistant-name--${assistantEngine === 'claude-code' ? 'claude' : assistantEngine === 'deepseek-harness' ? 'deepseek' : 'codex'}`}><EngineBrandIcon engine={assistantEngine} size={14} />{assistantDisplayName ?? assistantName}</strong> : null}
                {message.role === 'assistant' && sentAtLabel ? <time className="chat-message__timing" aria-live="off" dateTime={message.sentAt} data-tooltip={message.sentAt ? new Date(message.sentAt).toLocaleString(getUiLanguage()) : undefined}>{ui("发送")} {sentAtLabel}</time> : replyStartedAtLabel ? <time className="chat-message__timing" aria-live="off" dateTime={message.replyStartedAt} data-tooltip={message.replyStartedAt ? new Date(message.replyStartedAt).toLocaleString(getUiLanguage()) : undefined}>{ui("开始")} {replyStartedAtLabel}</time> : null}
                {!message.streaming && message.replyDurationMs !== undefined ? <time className="chat-message__timing" aria-live="off">{ui("用时")} {formatTurnDuration(message.replyDurationMs)}</time> : null}
              </div>
              {message.images?.length ? <div className="chat-message__images">{message.images.map((image, index) => <ImagePreviewButton key={`${image.name}-${index}`} src={image.previewUrl} name={image.name} gallery={previewImages} imageIndex={index} onAnnotate={annotateHistory ? (selected, imageIndex, trigger) => annotateHistory({ ...selected, imageIndex, messageId: message.id }, trigger) : undefined} />)}</div> : null}
              {message.documents?.map((document, index) => readPlanSelection(document)
                ? <PlanSelectionCard key={`${document.name}-${index}`} document={document} />
                : readMessageQuote(document)
                ? <MessageQuoteCard key={`${document.name}-${index}`} document={document} onToggle={onToggleDetails} />
                : document.name === 'pasted-table.md' && !document.sourceFileId
                ? <PastedTablePreview key={`${document.name}-${index}`} content={document.content} maxRows={60} />
                : <div className="message-document" key={`${document.name}-${document.sourceFileId ?? index}`}><FileText size={15} /><span><strong>{document.name}</strong><small>{document.sourceFileId ? ui('原始文件 · Codex 读取原件') : uiFormat("{0} 个字符", document.charCount.toLocaleString())}</small></span></div>)}
              {message.role === 'user' && isLegacyTeamPrompt(message.text)
                ? <details className="chat-message__collaboration-context"><summary><UsersRound size={14} />{ui('协同上下文（点击展开）')}</summary>{bodyContent}</details>
                : message.role === 'assistant' && (translateAssistant || !message.streaming)
                  ? <AssistantTranslation token={token} text={translateAssistant ? completedAssistantText : message.text} preferences={translation} revision={translationRevision} streaming={Boolean(message.streaming)} questions={translateAssistant ? structuredQuestions ?? undefined : undefined} choiceEnabled={choiceEnabled} onUseChoices={onUseChoices} onSendChoices={onSendChoices} renderCopyAction={renderCopyAction} onToggleDetails={onToggleDetails} renderText={renderReplyText}>{translateAssistant ? renderReplyText(completedAssistantText) : bodyContent}</AssistantTranslation>
                  : bodyContent}
              <MessagePlanPreviews />
              {message.role === 'assistant' && (showSources ?? showOperations) ? <WebSources sources={visibleSources} /> : null}
              {originalUserText ? <details className="chat-message__alternate-text"><summary>{showTranslatedUser ? ui('查看中文原文') : ui('查看英文发送内容')}</summary><MessageContent text={showTranslatedUser ? originalUserText : message.text} hideStandaloneSeparators={false} preferWebUrlLabel={false} /></details> : null}
              {message.harness ? <HarnessTurnDetails value={message.harness} streaming={message.streaming} onToggleDetails={onToggleDetails} /> : null}
              {message.replyError ? <div className="chat-message__reply-error" role="status"><AlertTriangle size={13} aria-hidden="true" /><span>{uiMessage(message.replyError)}</span></div> : null}
              {showOperations && operations.length > 0 && !message.streaming && (translateAssistant || activityTimeline.length === 0) && (!message.id.startsWith('streaming-assistant-') || translateAssistant) ? <ChatOperationLog operations={operations} fileChanges={fileChanges} onToggleDetails={onToggleDetails} onOpenFile={onOpenFile} onOpenImage={onOpenImage} /> : null}
              {!translateAssistant && !choiceInTimeline && !splitStructuredChoice ? choiceCard : null}
            </div>
            {showAssistantPreferences ? (
              <div className="chat-message__footer chat-message__footer--assistant">
                <small className="chat-message__assistant-settings">{ui("模型")} {assistantModelLabel ?? ui('本机默认模型')} {ui("· 思考")} {assistantEffortLabel ?? (assistantName === 'Claude Code' ? ui('本机默认') : ui('默认'))}</small>
              </div>
            ) : null}
            {message.role === 'user' && (sentAtLabel || showCopyAction) ? (
              <div className="chat-message__footer">
                {sentAtLabel ? <time className="chat-message__sent-at" dateTime={message.sentAt} data-tooltip={message.sentAt ? new Date(message.sentAt).toLocaleString(getUiLanguage()) : undefined}>{ui("发送")} {sentAtLabel}</time> : null}
                {renderCopyAction(displayedUserText, true)}
              </div>
            ) : null}
          </article>
          </PlanMessageContext.Provider>
        </AssistantFormattingContext.Provider>
      </AssistantMessageContext.Provider>
    </MessageFileLinks>
  )
})
