import { useRef, useState, type KeyboardEvent } from 'react'
import { type CodexImageAttachment } from '../lib/devwispClient'
import { formatAssistantChoiceReply, type MessageChoiceGroup } from '../lib/messageChoices'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { QuestionAnswerImages, useQuestionAnswerImages } from './QuestionAnswerImages'
import { QuestionFields } from './QuestionFields'
import { type ChoiceReplyDelivery } from './chatTypes'

export function MessageChoiceForm({ groups, replyGroups = groups, enabled, onUse, onSend }: { groups: MessageChoiceGroup[]; replyGroups?: MessageChoiceGroup[]; enabled: boolean; onUse: (reply: string, images?: CodexImageAttachment[]) => boolean; onSend: (reply: string, images?: CodexImageAttachment[]) => Promise<ChoiceReplyDelivery | false> }) {
  useUiLanguage()
  const [selected, setSelected] = useState(() => groups.map(() => -1))
  const [customAnswers, setCustomAnswers] = useState(() => groups.map(() => ''))
  const [inserted, setInserted] = useState(false)
  const [sending, setSending] = useState(false)
  const [submitted, setSubmitted] = useState<ChoiceReplyDelivery | null>(null)
  const [notice, setNotice] = useState(groups.length === 1 && groups[0].options.length ? '点击选项直接发送；其他答案填写后发送' : '选好后可直接发送，也可填入输入框修改')
  const sendingRef = useRef(false)
  const submittedRef = useRef(false)
  const composingRef = useRef(false)
  const lastCompositionEndAt = useRef(0)
  const images = useQuestionAnswerImages()
  const isComplete = (selection: number[]) => selection.every((optionIndex, index) => optionIndex >= 0 || optionIndex === -2 && Boolean(customAnswers[index].trim() || images.has(String(index))))
  const complete = isComplete(selected)
  const selectedImages = (selection = selected) => selection.flatMap((value, index) => value === -2 ? images.get(String(index)) : [])
  // The displayed groups may be translated while the reply must still be
  // composed from the original (English) option labels so the AI receives
  // text consistent with the conversation.
  const reply = (selection = selected) => formatAssistantChoiceReply(replyGroups, selection, customAnswers.map((value, index) => value.trim() || (images.has(String(index)) ? ui('已附加图片') : '')))

  async function sendAnswer(selection = selected) {
    if (!enabled || !isComplete(selection) || images.isBusy() || inserted || submittedRef.current || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    try {
      const result = await onSend(reply(selection), selectedImages(selection))
      if (result) {
        submittedRef.current = true
        setSubmitted(result)
        setNotice(result === 'sent' ? '答案已发送，AI 会继续回复'
          : result === 'queued' ? '暂未立即送达，答案已加入排队；可在排队消息中点击“插队”'
            : '送达状态未确认，请核对聊天记录和排队消息，避免重复发送')
      } else setNotice('发送未确认，请先核对聊天记录和排队消息，再决定是否重试')
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '发送未确认，请先核对聊天记录和排队消息，再决定是否重试')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  function handleCustomAnswerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
      || composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    if (Date.now() - lastCompositionEndAt.current < 100 || event.repeat
      || sendingRef.current || submittedRef.current || inserted || !enabled) return
    if (!complete) {
      setNotice('请先填写所有答案，再按 Enter 发送')
      return
    }
    void sendAnswer()
  }

  return (
    <div className="message-choices" aria-label={enabled ? ui('助手提出的选择题') : ui('历史选择题，已有后续消息')}>
      <strong className="message-choices__heading">{ui("快速选择")}</strong>
      {groups.map((group, groupIndex) => (
        <QuestionFields key={groupIndex} title={group.question}
          options={[...group.options.map((label, index) => ({ value: String(index), label, description: group.descriptions?.[index] })),
          { value: '-2', label: ui('其他答案（没有合适选项时填写）') }]}
          selected={[String(selected[groupIndex])]} disabled={!enabled || inserted || sending || images.busy || submitted !== null}
          onToggle={(value) => {
            if (!enabled || inserted || sendingRef.current || submittedRef.current || images.isBusy()) return
            const option = Number(value)
            const direct = groups.length === 1 && option >= 0
            const next = selected.map((previous, index) => index === groupIndex
              ? direct ? option : previous === option ? -1 : option : previous)
            setSelected(next)
            // React has not rendered the new selection yet; send this click's snapshot.
            if (direct) void sendAnswer(next)
          }}>
          {selected[groupIndex] === -2 ? <>
            <textarea className="message-choices__custom" value={customAnswers[groupIndex]} maxLength={1000} disabled={!enabled || inserted || sending || images.busy || submitted !== null} aria-label={uiFormat("{0}的其他答案", group.question)} aria-keyshortcuts="Enter" enterKeyHint="send" data-tooltip={ui("Enter 发送；Shift+Enter 换行")} onPaste={(event) => images.paste(String(groupIndex), event)} onChange={(event) => setCustomAnswers((current) => current.map((value, index) => index === groupIndex ? event.target.value : value))} onCompositionStart={() => { composingRef.current = true }} onCompositionEnd={() => { composingRef.current = false; lastCompositionEndAt.current = Date.now() }} onBlur={() => { composingRef.current = false }} onKeyDown={handleCustomAnswerKeyDown} />
            <QuestionAnswerImages images={images.get(String(groupIndex))} disabled={!enabled || inserted || sending || images.busy || submitted !== null} onRemove={(index) => images.remove(String(groupIndex), index)} />
            {enabled && !inserted && submitted === null ? <small className="message-choices__custom-hint">{ui("Enter 发送 · Shift+Enter 换行")} · {ui('支持粘贴图片')}</small> : null}
          </> : null}
        </QuestionFields>
      ))}
      {images.error ? <p role="alert">{images.error}</p> : null}
      {enabled ? <div className="message-choices__footer">
        <button type="button" disabled={!complete || inserted || sending || images.busy || submitted !== null} onClick={() => void sendAnswer()}>{sending ? ui('正在发送…') : submitted === 'sent' ? ui('答案已发送') : submitted === 'queued' ? ui('已加入排队') : submitted === 'unverified' ? ui('送达未确认') : ui('发送并继续')}</button>
        <button type="button" disabled={!complete || inserted || sending || images.busy || submitted !== null} onClick={() => {
          if (images.isBusy()) return
          if (onUse(reply(), selectedImages())) setInserted(true)
          else setNotice('无法填入回答：请先结束当前编辑，并检查图片数量和大小限制')
        }}>{inserted ? ui('已填入输入框') : ui('填入输入框')}</button>
        <small>{uiMessage(notice)}</small>
      </div> : <small className="message-choices__history-notice">{ui("该问题已有后续消息")}</small>}
    </div>
  )
}
