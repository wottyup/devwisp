import { LoaderCircle } from './common/Icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { copyTextToClipboard } from '../lib/clipboard'
import { devwispClient, type CodexImageAttachment } from '../lib/devwispClient'
import { parseAssistantChoiceContent, type MessageChoiceGroup } from '../lib/messageChoices'
import { containsEnglish, selectedTranslationProfileId, type TranslationPreferences } from '../lib/translationPreferences'
import { ui, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { type ChoiceReplyDelivery } from './chatTypes'
import { MessageChoiceForm } from './MessageChoiceForm'
import { MessageContent } from './MessageContent'

const assistantTranslationCache = new Map<string, string>()

const assistantQuestionsTranslationCache = new Map<string, MessageChoiceGroup[]>()

export function AssistantTranslation({ token, text, preferences, revision, streaming, questions, choiceEnabled, onUseChoices, onSendChoices, children, renderCopyAction, onToggleDetails, renderText }: {
  token: string
  text: string
  preferences: TranslationPreferences
  revision: number
  streaming: boolean
  questions?: MessageChoiceGroup[]
  choiceEnabled?: boolean
  onUseChoices?: (reply: string, images?: CodexImageAttachment[]) => boolean
  onSendChoices?: (reply: string, images?: CodexImageAttachment[]) => Promise<ChoiceReplyDelivery | false>
  children: ReactNode
  renderCopyAction: (text: string) => ReactNode
  renderText?: (text: string) => ReactNode
  onToggleDetails?: () => void
}) {
  useUiLanguage()
  const translationProfileId = selectedTranslationProfileId(preferences)
  const container = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [result, setResult] = useState<{ key: string; text?: string; error?: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const [copied, setCopied] = useState(false)
  const tooLong = preferences.enabled && preferences.showTranslated && text.length > 30_000 && containsEnglish(text)
  const eligible = preferences.enabled && preferences.showTranslated && !tooLong && containsEnglish(text)
  const waitingForText = preferences.enabled && preferences.showTranslated && streaming && !text
  const key = `${revision}:${preferences.provider}:${translationProfileId ?? 'default'}:${preferences.style}:${text}`
  // Structured questions come from Codex's machine-readable item.questions;
  // otherwise choices are parsed from the reply body text and need to be
  // re-derived from the translation once it is available.
  // Untranslated choices belong to MessageBubble's body/timeline/footer.
  // The wrapper owns a choice form only while displaying translated replies.
  const translateChoices = preferences.enabled && preferences.showTranslated
  const parsedFromText = translateChoices && !questions?.length ? parseAssistantChoiceContent(text).groups : []
  const originGroups = questions?.length ? questions : parsedFromText
  const questionsEligible = Boolean(questions?.length)
  const questionSource = questionsEligible ? questions!
    .map((group) => [group.question, ...group.options.map((option) => `- ${option}`)].join('\n'))
    .join('\n\n') : ''
  const questionsKey = questionsEligible
    ? `${revision}:${preferences.provider}:${translationProfileId ?? 'default'}:${preferences.style}:${JSON.stringify(questions)}` : ''
  const [translatedQuestions, setTranslatedQuestions] = useState<MessageChoiceGroup[] | null>(null)

  useEffect(() => {
    if (!questionsEligible || !visible || !preferences.enabled || !preferences.showTranslated) return
    const cached = assistantQuestionsTranslationCache.get(questionsKey)
    if (cached) {
      setTranslatedQuestions(cached)
      return
    }
    const controller = new AbortController()
    void devwispClient.translateText(token, {
      provider: preferences.provider, profileId: translationProfileId, source: 'en', target: 'zh', style: preferences.style, text: questionSource,
    }, controller.signal).then((response) => {
      if (controller.signal.aborted) return
      const groups = parseAssistantChoiceContent(response.text).groups
      const ok = groups.length === questions!.length
        && groups.every((group, index) => group.options.length === questions![index].options.length)
        && groups.every((group) => Boolean(group.question) && group.options.every(Boolean))
      const resolved = ok ? groups : questions!
      assistantQuestionsTranslationCache.set(questionsKey, resolved)
      setTranslatedQuestions(resolved)
    }).catch(() => {
      if (!controller.signal.aborted) setTranslatedQuestions(questions!)
    })
    return () => controller.abort()
  }, [questionsEligible, visible, questionsKey, questionSource, preferences.provider, translationProfileId, preferences.style, preferences.enabled, preferences.showTranslated, token])

  useEffect(() => {
    if (!eligible) return
    const element = container.current
    if (!element) return
    if (!('IntersectionObserver' in window)) {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
    }, { rootMargin: '240px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [eligible])

  useEffect(() => {
    if (!eligible || !visible) return
    const cached = assistantTranslationCache.get(key)
    if (cached) {
      setResult({ key, text: cached })
      return
    }
    const controller = new AbortController()
    setResult({ key })
    void devwispClient.translateText(token, {
      provider: preferences.provider, profileId: translationProfileId, source: 'en', target: 'zh', style: preferences.style, text,
    }, controller.signal).then((response) => {
      if (controller.signal.aborted) return
      assistantTranslationCache.set(key, response.text)
      if (assistantTranslationCache.size > 300) assistantTranslationCache.delete(assistantTranslationCache.keys().next().value ?? '')
      setResult({ key, text: response.text })
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setResult({ key, error: reason instanceof Error ? reason.message : '翻译失败。' })
    })
    return () => controller.abort()
  }, [eligible, visible, key, retry, text, token, preferences.provider, translationProfileId, preferences.style])

  const translated = eligible ? (result?.key === key && result.text ? result.text : assistantTranslationCache.get(key)) : undefined
  const error = eligible && result?.key === key ? result.error ?? (result.text === '' ? '翻译结果为空，请重试。' : undefined) : undefined
  // For parsed-from-text choices, recover translated groups from the translated
  // body; fall back to the original groups when the translation is not ready
  // or does not preserve the choice structure.
  const translatedParsedGroups = !questionsEligible && parsedFromText.length && translated
    ? parseAssistantChoiceContent(translated).groups : []
  const parsedOk = translatedParsedGroups.length === parsedFromText.length
    && translatedParsedGroups.every((group, index) => group.options.length === parsedFromText[index].options.length)
    && translatedParsedGroups.every((group) => Boolean(group.question) && group.options.every(Boolean))
  const displayGroups = questionsEligible
    ? (translatedQuestions ?? questions!)
    : (parsedFromText.length ? (parsedOk ? translatedParsedGroups : parsedFromText) : [])
  const hasChoices = translateChoices && (questionsEligible || parsedFromText.length > 0)
  const renderedChoiceCard = hasChoices && onUseChoices && onSendChoices
    ? <MessageChoiceForm key={JSON.stringify(displayGroups)} groups={displayGroups} replyGroups={originGroups} enabled={Boolean(choiceEnabled)} onUse={onUseChoices} onSend={onSendChoices} />
    : null
  return <div ref={container} className="assistant-translation">
    {waitingForText ? <small className="assistant-translation__status"><LoaderCircle className="spin" size={14} aria-hidden="true" />{ui("AI 正在回复，完成后显示译文…")}</small> : null}
    {tooLong ? <small className="assistant-translation__status">{ui("回复超过 30000 字符，无法整条翻译。")}</small> : null}
    {eligible && translated ? <div className="assistant-translation__result">
      <div className="assistant-translation__heading"><strong>{ui("中文译文")}</strong><button type="button" onClick={() => { void copyTextToClipboard(translated).then((success) => { if (success) setCopied(true) }) }}>{copied ? ui('已复制') : ui('复制译文')}</button></div>
      {renderText ? renderText(translated) : <MessageContent text={translated} hideStandaloneSeparators preferWebUrlLabel />}
    </div> : null}
    {eligible && !translated && !error ? <small className="assistant-translation__status"><LoaderCircle className="spin" size={14} aria-hidden="true" />{ui("回复已生成，正在翻译…")}</small> : null}
    {eligible && error ? <div className="assistant-translation__error"><span>{uiMessage(error)}</span><button type="button" onClick={() => setRetry((value) => value + 1)}>{ui("重试")}</button></div> : null}
    {eligible || tooLong
      ? translated || error || tooLong
        ? <details className="assistant-translation__original"><summary onClick={onToggleDetails}>{ui("查看英文原文")}</summary>{children}{renderCopyAction(text)}</details>
        : null
      : waitingForText ? null : children}
    {renderedChoiceCard}
    {translated ? renderCopyAction(translated) : !eligible && !tooLong && !waitingForText ? renderCopyAction(text) : null}
  </div>
}
