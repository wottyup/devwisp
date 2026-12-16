import { ArrowUp, CalendarClock, Check, LoaderCircle, Plus, RefreshCw, RotateCcw, Square } from './common/Icons'
import type { RefObject } from 'react'
import { attachmentAcceptForLayout } from '../lib/documentAttachmentRules'
import { ui } from '../lib/uiLanguage'
import type { ChatEngine } from './chatTypes'

export interface ComposerActionsProps {
  attachSelectedFiles: (files: File[]) => Promise<void>
  canAttachFiles: boolean
  canCompose: boolean
  canContinue: boolean
  canSend: boolean
  composerEngine: ChatEngine
  sendButtonLabel?: string
  allowScheduling?: boolean
  continuationLabel: string | undefined
  continueWithSendButton: boolean
  editingQueuedMessageId: string | null
  imagesReady: boolean
  isInterrupting: boolean
  isRunning: boolean
  mobileLayout: boolean
  onContinue: () => void
  onInterrupt: () => void
  onRefresh: () => void
  readingDocuments: boolean
  readingImages: boolean
  scheduleButton: RefObject<HTMLButtonElement | null>
  sending: boolean
  showCodexPreferences: boolean
  stopWithSendButton: boolean
  toggleSchedulePanel: () => void
  writerConflict: boolean
}

export function ComposerActions({
  attachSelectedFiles,
  canAttachFiles,
  canCompose,
  canContinue,
  canSend,
  composerEngine,
  sendButtonLabel,
  allowScheduling = true,
  continuationLabel,
  continueWithSendButton,
  editingQueuedMessageId,
  imagesReady,
  isInterrupting,
  isRunning,
  mobileLayout,
  onContinue,
  onInterrupt,
  onRefresh,
  readingDocuments,
  readingImages,
  scheduleButton,
  sending,
  showCodexPreferences,
  stopWithSendButton,
  toggleSchedulePanel,
  writerConflict,
}: ComposerActionsProps) {
  const actionLabel = stopWithSendButton ? (isInterrupting ? ui('正在中断回复') : showCodexPreferences ? ui('暂时中断回复，之后可继续') : ui('停止回复')) : continueWithSendButton ? (canContinue ? (continuationLabel ?? ui('继续刚才中断的任务')) : ui('当前无法继续，请稍后重试')) : editingQueuedMessageId ? ui('确定编辑消息') : isRunning ? ui('将消息加入发送队列') : sendButtonLabel ?? ui('发送消息')
  return (
    <div className="composer-actions">
      {allowScheduling ? <button ref={scheduleButton} className="composer-new-thread-button composer-schedule-toggle" type="button" onClick={toggleSchedulePanel} disabled={!canCompose || !canSend || Boolean(editingQueuedMessageId) || readingImages || readingDocuments || !imagesReady} aria-label={ui("定时发送")} data-tooltip={ui("定时发送")}>
        <CalendarClock size={16} aria-hidden="true" />
      </button> : null}
      <span className={`attach-button attach-button--native${canAttachFiles ? '' : ' attach-button--disabled'}`} data-tooltip={readingDocuments || readingImages ? ui('正在处理附件') : mobileLayout ? ui('附加图片、文档或源码文件') : ui('附加文档或源码文件')}>
        {readingDocuments || readingImages ? <LoaderCircle className="spin" size={16} /> : <Plus size={17} />}
        <input className="image-input" type="file" accept={attachmentAcceptForLayout(mobileLayout)} multiple disabled={!canAttachFiles} onChange={(event) => { void attachSelectedFiles(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = '' }} aria-label={mobileLayout ? ui('附加图片、文档或源码文件') : ui('附加文档或源码文件')} />
      </span>
      {writerConflict && !editingQueuedMessageId ? <button className="stop-button" type="button" onClick={onRefresh}><RefreshCw size={13} />{ui("刷新状态")}</button> : null}
      {(!writerConflict || editingQueuedMessageId) ? (
        <button
          className={`send-button${isRunning && !stopWithSendButton ? ' send-button--queue' : ''}${editingQueuedMessageId ? ' send-button--confirm' : ''}${stopWithSendButton ? ' send-button--interrupt' : ''}${continueWithSendButton ? ' send-button--continue' : ''}${!editingQueuedMessageId && !stopWithSendButton && !continueWithSendButton ? ' send-button--arrow' : ''}`}
          type={stopWithSendButton || continueWithSendButton ? 'button' : 'submit'}
          onClick={stopWithSendButton ? onInterrupt : continueWithSendButton ? onContinue : undefined}
          disabled={stopWithSendButton ? isInterrupting : continueWithSendButton ? !canContinue : !canSend}
          aria-label={actionLabel}
          data-tooltip={actionLabel}
          aria-description={stopWithSendButton ? (isInterrupting ? ui('正在中断回复') : showCodexPreferences ? ui('暂时中断回复，之后可继续') : ui('停止回复')) : continueWithSendButton ? (canContinue ? (continuationLabel ?? (ui('继续刚才中断的任务（新一轮）'))) : ui('当前无法继续，请稍后重试')) : editingQueuedMessageId ? ui('确定编辑消息') : isRunning ? composerEngine === 'deepseek-harness' ? ui('回复结束后依次发送；Ctrl+Enter 追加到当前任务') : showCodexPreferences ? ui('加入发送队列；Ctrl+Enter 插队') : ui('加入发送队列；Ctrl+Enter 提交到当前 Claude 会话') : ui('发送消息；Ctrl+Enter 立即发送')}
        >
          {sending || (!imagesReady && !stopWithSendButton) || (stopWithSendButton && isInterrupting)
            ? <LoaderCircle className="spin" size={16} />
            : editingQueuedMessageId ? <Check size={15} /> : stopWithSendButton ? <Square size={15} fill="currentColor" strokeWidth={0} aria-hidden="true" /> : continueWithSendButton ? <RotateCcw size={16} /> : <ArrowUp size={16} />}
        </button>
      ) : null}
    </div>
  )
}
