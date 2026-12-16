import { ArrowDown, ArrowUp, ChevronDown, LoaderCircle, Pencil, RotateCcw, X } from './common/Icons'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { type QueuedMessageSendMode, type QueuedTurnMessage } from '../hooks/useDevWisp'
import type { TranslationPreferences } from '../lib/translationPreferences'
import { ui, uiFormat, uiMessage } from '../lib/uiLanguage'
import type { ChatEngine, ComposerMenuOption } from './chatTypes'
import { ImagePreviewButton } from './ImagePreviewButton'

export function ComposerQueueCopy({ summary, detail, children }: { summary: string; detail?: ReactNode; children?: ReactNode }) {
  return <span className="composer-queue__copy"><strong title={summary}>{summary}</strong>{detail != null && <small>{detail}</small>}{children}</span>
}

export interface ComposerQueueProps {
  activeTranslation: TranslationPreferences
  beginQueuedEdit: (message: QueuedTurnMessage) => Promise<void>
  claudeEffortOptions: ComposerMenuOption[]
  claudeModelOptions: ComposerMenuOption[]
  composerEngine: ChatEngine
  continuationPending: boolean
  editingQueuedMessageId: string | null
  endingQueuedMessageId: string | null
  isRunning: boolean
  modelOptions: ComposerMenuOption[]
  moveQueuedMessage: (messageId: string, adjacentMessageId: string, direction: "up" | "down") => Promise<void>
  movingQueuedId: string | null
  onRemoveQueued: (messageId: string) => void | boolean | Promise<boolean>
  onRetryQueuedTranslation: (messageId: string) => Promise<boolean>
  queuedMessages: QueuedTurnMessage[]
  queuedMessagesExpanded: boolean
  reasoningOptions: ComposerMenuOption[]
  releaseQueuedEdit: (messageId: string, saved?: boolean) => Promise<boolean>
  scheduledTimeLabel: (value?: string) => string
  sendQueuedNow: (messageId: string, mode: QueuedMessageSendMode) => Promise<void>
  sending: boolean
  sendingQueuedId: string | null
  setQueuedMessagesExpanded: Dispatch<SetStateAction<boolean>>
  showCodexPreferences: boolean
  submittingQueuedMessageId: string | undefined
}

export function ComposerQueue({
  activeTranslation,
  beginQueuedEdit,
  claudeEffortOptions,
  claudeModelOptions,
  composerEngine,
  continuationPending,
  editingQueuedMessageId,
  endingQueuedMessageId,
  isRunning,
  modelOptions,
  moveQueuedMessage,
  movingQueuedId,
  onRemoveQueued,
  onRetryQueuedTranslation,
  queuedMessages,
  queuedMessagesExpanded,
  reasoningOptions,
  releaseQueuedEdit,
  scheduledTimeLabel,
  sendQueuedNow,
  sending,
  sendingQueuedId,
  setQueuedMessagesExpanded,
  showCodexPreferences,
  submittingQueuedMessageId,
}: ComposerQueueProps) {
  return (
    <div className={`composer-queue${queuedMessagesExpanded ? ' composer-queue--expanded' : ' composer-queue--collapsed'}`} aria-live="polite" aria-label={uiFormat("{0} {1} 条消息", submittingQueuedMessageId ? ui('待处理') : ui('已排队'), queuedMessages.length)}>
      <button
        className="composer-queue__heading"
        type="button"
        aria-expanded={queuedMessagesExpanded}
        aria-controls="composer-queue-list"
        aria-label={uiFormat("{0} {1} 条，{2}", submittingQueuedMessageId ? ui('待处理') : ui('已排队'), queuedMessages.length, queuedMessagesExpanded ? ui('收起内容') : ui('展开内容'))}
        aria-keyshortcuts="Control+ArrowUp Control+ArrowDown"
        data-tooltip={ui("Ctrl+↑ 展开 · Ctrl+↓ 收起")}
        onClick={() => setQueuedMessagesExpanded((expanded) => !expanded)}
      >
        <span>{submittingQueuedMessageId ? ui('待处理') : ui('已排队')} {queuedMessages.length} {ui("条")}</span>
        {queuedMessagesExpanded ? <small>{editingQueuedMessageId || queuedMessages[0]?.editing ? ui('编辑期间暂停 · 结束后继续队列') : sendingQueuedId ? ui('正在发送排队消息') : queuedMessages[0]?.sendAttempt ? ui('有消息送达待核对') : submittingQueuedMessageId ? ui('正在确认送达') : uiMessage(queuedMessages[0]?.blockedReason ?? (isRunning ? composerEngine === 'deepseek-harness' ? ui('回复结束后依次发送；Ctrl+Enter 追加到当前任务') : showCodexPreferences ? ui('回复结束后依次发送；点“插队”沿用当前轮次设置立即发送') : ui('普通消息回复后发送；点“插队”提交到当前 Claude 会话，回复结束后处理') : ui('等待电脑端自动发送')))}</small> : null}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div id="composer-queue-list" className="composer-queue__list" hidden={!queuedMessagesExpanded}>
        {queuedMessages.map((message, index) => {
          const previewImages = message.images.map((image) => ({ src: `data:${image.mediaType};base64,${image.data}`, name: image.name }))
          const sendingNow = sendingQueuedId === message.id
          const isEditing = editingQueuedMessageId === message.id
          const isSubmitting = message.deliveryState === 'submitting'
          const deliveryUnverified = Boolean(message.sendAttempt)
          const translationPending = message.translationStatus === 'pending'
          const translationFailed = message.translationStatus === 'failed'
          const queueLocked = Boolean(editingQueuedMessageId) || Boolean(endingQueuedMessageId) || Boolean(sendingQueuedId) || Boolean(movingQueuedId) || sending
          const previousMessage = queuedMessages[index - 1]
          const nextMessage = queuedMessages[index + 1]
          const canReorder = (item: QueuedTurnMessage | undefined) => item?.deliveryState === 'pending' && !item.editing && !item.sendAttempt
          const canMoveUp = !queueLocked && canReorder(message) && canReorder(previousMessage)
          const canMoveDown = !queueLocked && canReorder(message) && canReorder(nextMessage)
          const queuedModel = showCodexPreferences ? message.model : message.claudeModel
          const queuedEffort = showCodexPreferences ? message.effort : message.claudeEffort
          const queuedModelLabel = (showCodexPreferences ? modelOptions : claudeModelOptions).find((option) => option.value === queuedModel)?.label ?? queuedModel
          const queuedEffortLabel = (showCodexPreferences ? reasoningOptions : claudeEffortOptions).find((option) => option.value === queuedEffort)?.label ?? queuedEffort ?? ''
          const queuedWebToolsLabel = composerEngine === 'codex' ? ''
            : message.webTools?.search && message.webTools?.fetch ? ui('共享搜索+读取')
            : message.webTools?.search ? ui('共享搜索')
              : message.webTools?.fetch ? ui('网页读取')
                : message.webTools ? ui('共享工具全关') : ui('共享工具策略未知')
          const queuedPreferencesLabel = [queuedModelLabel, queuedEffortLabel, queuedWebToolsLabel].filter(Boolean).join(' · ')
          const sendMode: QueuedMessageSendMode = isRunning ? 'steer' : 'start'
          const sendTitle = translationPending ? '后台翻译完成后才能发送'
            : translationFailed ? `翻译失败：${message.translationError ?? '请重试翻译。'}`
              : isSubmitting ? '消息正在提交，请稍候'
                : deliveryUnverified ? '请先核对这条消息是否已发送'
                  : sendMode === 'steer' && composerEngine === 'deepseek-harness' ? '追加到当前 DeepSeek 任务，下一步处理'
    : sendMode === 'steer' && !showCodexPreferences ? '提交到当前 Claude 会话，当前回复结束后处理'
        : sendMode === 'steer' ? '立即插入当前 Codex 回复，沿用当前轮次的模型和思考等级'
            : index > 0 ? '优先按这条消息保存的模型和思考等级开始新一轮，其余消息留在队列中'
                : '按消息保存的模型和思考等级开始新一轮'
          const attachmentSummary = [
            message.images.length > 0 ? uiFormat('{0} 张图片', message.images.length) : '',
            message.documents?.length ? uiFormat('{0} 个文档', message.documents.length) : '',
          ].filter(Boolean).join(' · ')
          const summary = [activeTranslation.enabled && activeTranslation.showTranslated ? message.text : message.originalText ?? message.text, attachmentSummary].filter(Boolean).join(' · ')
          const scheduledLabel = scheduledTimeLabel(message.scheduledAt)
          const queueStatus = isSubmitting ? '正在确认送达'
            : isEditing ? '正在输入框中编辑'
              : endingQueuedMessageId === message.id ? '正在解除编辑暂停'
                : message.editing ? '编辑占用中 · 暂停发送'
                  : sendingNow ? '正在确认送达'
                    : deliveryUnverified ? '可能已发送 · 请核对聊天记录'
                      : translationPending ? '后台翻译中 · 完成后自动发送'
                        : translationFailed ? `翻译失败 · ${message.translationError ?? '点击重试翻译'}`
                          : scheduledLabel ? `定于 ${scheduledLabel} 发送`
                            : message.blockedReason ?? (isRunning ? (index === 0 ? '下一条待发送' : '等待前面的消息完成') : index > 0 ? '等待前序消息 · 可点“发送”优先发送此条' : '等待自动发送')
          return (
            <div className={`composer-queue__item${isEditing ? ' composer-queue__item--editing' : ''}`} key={message.id}>
              <span className="composer-queue__index">{index + 1}</span>
              <ComposerQueueCopy summary={summary} detail={<span data-tooltip={translationFailed && message.translationError ? uiMessage(message.translationError) : undefined}>{queuedPreferencesLabel ? `${queuedPreferencesLabel} · ` : ''}{uiMessage(queueStatus)}</span>}>{message.images.length > 0 ? <span className="composer-queue__images">{message.images.map((image, imageIndex) => <ImagePreviewButton key={`${image.name}-${imageIndex}`} className="composer-queue__image" src={`data:${image.mediaType};base64,${image.data}`} name={image.name} gallery={previewImages} imageIndex={imageIndex} />)}</span> : null}</ComposerQueueCopy>
              <span className="composer-queue__order" role="group" aria-label={uiFormat("调整第 {0} 条发送顺序", index + 1)}>
                <button className="composer-queue__move" type="button" disabled={!canMoveUp} onClick={() => previousMessage && void moveQueuedMessage(message.id, previousMessage.id, 'up')} aria-label={uiFormat("上移第 {0} 条排队消息", index + 1)} data-tooltip={ui("上移一位")}><ArrowUp size={14} /></button>
                <button className="composer-queue__move" type="button" disabled={!canMoveDown} onClick={() => nextMessage && void moveQueuedMessage(message.id, nextMessage.id, 'down')} aria-label={uiFormat("下移第 {0} 条排队消息", index + 1)} data-tooltip={ui("下移一位")}><ArrowDown size={14} /></button>
              </span>
              <button className="composer-queue__edit" type="button" disabled={queueLocked || isSubmitting || deliveryUnverified} onClick={() => message.editing ? void releaseQueuedEdit(message.id) : void beginQueuedEdit(message)} data-tooltip={isSubmitting ? ui('消息正在提交，请稍候') : deliveryUnverified ? ui('请先核对这条消息是否已发送') : message.editing ? ui('解除其它设备的编辑暂停') : ui('在输入框中编辑排队消息')}>
                <Pencil size={14} /><span>{isEditing ? ui('编辑中') : message.editing ? ui('解除编辑') : ui('编辑')}</span>
              </button>
              <button className="composer-queue__send" type="button" disabled={queueLocked || sendingNow || isSubmitting || deliveryUnverified || message.editing || translationPending || composerEngine === 'antigravity' && isRunning} onClick={() => translationFailed ? void onRetryQueuedTranslation(message.id) : void sendQueuedNow(message.id, sendMode)} data-tooltip={uiMessage(sendTitle)}>
                {sendingNow ? <LoaderCircle className="spin" size={14} /> : translationFailed ? <RotateCcw size={14} /> : translationPending ? <LoaderCircle className="spin" size={14} /> : <ArrowUp size={14} />}<span>{translationPending ? ui('翻译中') : translationFailed ? ui('重试翻译') : sendMode === 'steer' ? ui('插队') : ui('发送')}</span>
              </button>
              <button className="composer-queue__remove" type="button" disabled={queueLocked || sendingNow || isSubmitting || message.editing} onClick={() => void onRemoveQueued(message.id)} aria-label={ui("删除排队消息")} data-tooltip={isSubmitting ? ui('消息正在提交，请稍候') : ui('删除这条排队消息')}><X size={13} /><span>{ui("删除")}</span></button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
