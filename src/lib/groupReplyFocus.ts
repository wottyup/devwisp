type Block = { text: string; kind: 'text' | 'heading' | 'process' | 'code' }

const processHeading = /^(思考过程|思考记录|推理过程|thinking|reasoning|analysis)$/i
const primaryHeading = /^(结论|最终(?:结果|答复|结论)?|结果|完成情况|交付结果|变更摘要|验证结果|测试结果|验证|测试|风险|阻塞|待确认|需要确认|下一步|summary|results?|conclusion|verification|testing|risks?|blockers?|action required|next steps?)$/i
const secondaryHeading = /^(变更内容|变更明细|实现细节|实现说明|详细说明|技术细节|操作记录|文件列表|修改文件|变更文件|文件变更|思考过程|推理过程|验证清单|验证明细|测试明细|测试清单|验证步骤|安装步骤|changes|change details|implementation(?: details)?|files changed|thinking|reasoning|analysis|verification checklist|test details)$/i
const urgent = /阻塞|受阻|风险|回滚|报错|失败|异常|无法|不能继续|未(?:完成|通过|验证|测试|运行)|尚未|待(?:验证|确认|测试|处理)|需要(?:你|您)|请(?:你|您|确认|选择|决定|提供|回复|批准)|[?？](?:\s|$)|\b(?:blocked|blockers?|failed|failing|cannot|unable to|unverified|not (?:tested|verified|run|complete)|pending (?:confirmation|verification)|risks?|needs? your|please (?:confirm|choose|decide|provide|approve|reply))\b/i
const result = /^(?:任务\s*[^\n：:]{0,40})?已(?:完成|修复|实现|产出|交付)|^(?:完成|结论|结果|验证(?:结果)?|测试(?:结果)?)\s*[:：]|^(?:任务|阶段)[^\n：:]{0,40}(?:已完成|完成了)|^(?:task\s+[\w.-]+\s*[:：-]?\s*)?(?:completed|done|fixed|implemented|delivered)\b|^(?:summary|results?|conclusion|tests?|verification)\s*[:：]|(?:测试|构建|类型检查|验证).{0,35}(?:通过|失败)|\b\d+\s+(?:tests?\s+)?passed\b/i
const narration = /^(?:I (?:have|will|am|need|found|noticed|spotted)|Now I|Let me|The file is created|我(?:先|会|将|正在|准备)|接下来我|现在我)/i

function needsAttention(text: string) {
  return urgent.test(text.replace(/(?:无|没有|未发现)(?:任何)?(?:异常|错误|风险|失败)/g, '正常'))
}

function plain(text: string) {
  return text.replace(/\[([^\]]+)\]\([^\n]*?\)/g, '$1').replace(/[*_`#]/g, '').replace(/^[\s>+-]+/, '').trim()
}

function heading(line: string) {
  const match = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    ?? /^\s*\*\*(.{1,60}?)\*\*\s*[:：]?\s*$/.exec(line)
  const title = plain(match?.[1] ?? line).replace(/[:：]\s*$/, '')
  return match || primaryHeading.test(title) || secondaryHeading.test(title) || processHeading.test(title) ? title : null
}

function blocksFor(text: string): Block[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n'), blocks: Block[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'text', text: paragraph.join('\n') })
    paragraph = []
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    const thought = /^\s*<(think|thinking|analysis)>/i.exec(line)
    if (fence || thought) {
      flush()
      const content = [line]
      const closing = fence ? new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`) : new RegExp(`</${thought![1]}>`, 'i')
      while ((fence || !closing.test(content.at(-1)!)) && index + 1 < lines.length) {
        const next = lines[++index]; content.push(next)
        if (closing.test(next)) break
      }
      blocks.push({ kind: fence ? 'code' : 'process', text: content.join('\n') })
      if (thought) {
        const last = content.at(-1)!, close = closing.exec(last)
        const after = close ? last.slice(close.index + close[0].length).trim() : ''
        if (after) blocks.push({ kind: 'text', text: after })
      }
      continue
    }
    if (!line.trim()) { flush(); continue }
    if (!paragraph.length && /^(?: {4}|\t)/.test(line) && !/^\s*(?:[-+*]|\d+[.)])\s/.test(line)) {
      const content = [line]
      while (index + 1 < lines.length && /^(?: {4}|\t)/.test(lines[index + 1])) content.push(lines[++index])
      blocks.push({ kind: 'code', text: content.join('\n') }); continue
    }
    if (heading(line)) { flush(); blocks.push({ kind: 'heading', text: line }); continue }
    // Keep each top-level list item separate so one warning does not expose
    // an entire installation or implementation checklist.
    if (/^\s*(?:[-+*]|\d+[.)])\s/.test(line)) flush()
    paragraph.push(line)
  }
  flush()
  return blocks
}

function excerpt(text: string): string {
  const value = plain(text)
  if (value.length <= 300) return value
  const sentence = /^.{1,300}?[。！？.!?](?:\s|$)/s.exec(value)?.[0]
  return sentence?.trim() ?? Array.from(value).slice(0, 280).join('') + '…'
}

/** Select original result/warning blocks; the disclosure retains the exact reply. */
export function groupReplyFocus(text: string): { folded: boolean; highlights: string[]; preview: string } {
  const blocks = blocksFor(text)
  const short = text.length <= 480 && text.split('\n').filter((line) => line.trim()).length <= 10
  if (short && !blocks.some((block) => block.kind === 'process' || block.kind === 'heading' && processHeading.test(heading(block.text)!))) return { folded: false, highlights: [], preview: '' }
  const highlights: string[] = []
  let section: 'primary' | 'secondary' | 'process' | null = null, sectionTitle = '', shownTitle = '', neutralLength = 0
  const previewCandidates: string[] = []
  for (const block of blocks) {
    if (block.kind === 'heading') {
      sectionTitle = block.text; shownTitle = ''
      const title = heading(block.text)!
      section = processHeading.test(title) ? 'process' : primaryHeading.test(title) ? 'primary' : secondaryHeading.test(title) ? 'secondary' : null
      continue
    }
    if (block.kind !== 'text' || section === 'process') continue
    const value = plain(block.text)
    if (!narration.test(value)) previewCandidates.push(block.text)
    const critical = needsAttention(value), outcome = result.test(value)
    // Explicit failures and decisions remain visible even inside a details section.
    if (!critical && (section === 'secondary' || (!outcome && section !== 'primary') || neutralLength + block.text.length > 600)) continue
    if (section !== 'secondary' && sectionTitle && shownTitle !== sectionTitle) {
      highlights.push(sectionTitle); shownTitle = sectionTitle
    }
    highlights.push(block.text)
    if (!critical) neutralLength += block.text.length
  }
  const preview = highlights.length ? '' : excerpt(previewCandidates[0] ?? '')
  // Do not duplicate an already concise answer merely because it has many lines.
  const selected = highlights.join('\n\n')
  const folded = !selected || plain(selected).length < plain(text).length * .85
  return { folded, highlights, preview }
}
