import { MessageQuoteMenu } from '../../components/MessageQuoteMenu'
import type { CodexDocumentAttachment, CodexImageAttachment } from '../../lib/devwispClient'
import { createMessageQuoteDocument } from '../../lib/messageQuote'
import { ui, uiFormat } from '../../lib/uiLanguage'
import { readRoundImage, type Round } from './client'

export function GroupMessageQuote({ token, round, groupName, onQuoteStart, onQuote }: {
  token: string
  round: Round
  groupName: string
  onQuoteStart: () => () => boolean
  onQuote: (document: CodexDocumentAttachment, images: CodexImageAttachment[]) => boolean
}) {
  const attachments = round.attachments ?? []
  const images = attachments.filter(item => item.kind === 'image')
  const text = [round.text.trim() ? round.text : '', ...attachments.map(item =>
    uiFormat(item.kind === 'image' ? '[图片：{0}]' : '[附件：{0}]', item.name))].filter(Boolean).join('\n\n')
  if (!text) return null
  return <MessageQuoteMenu showLabel quote={{ role: 'user', author: `${ui('你')} · ${groupName}`, text }}
    onQuoteStart={onQuoteStart}
    loadImages={images.length ? signal => Promise.all(images.map((_, index) => readRoundImage(token, round.groupId, round.id, index, signal))) : undefined}
    onQuote={(quote, loaded) => onQuote(createMessageQuoteDocument(quote), loaded)} />
}
