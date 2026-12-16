// Match the complete server envelope, not ordinary mentions of collaboration.
export function isLegacyTeamPrompt(text: string): boolean {
  text = text.replace(/\r\n/g, '\n')
  if (/^你在 DevWisp 开发群中，身份为成员 \d+。/.test(text)) {
    return text.includes('\n最近群聊摘要：') && text.includes('\n本轮用户原文：')
  }
  if (/^你是本次群聊操作的唯一执行者 [^\n]+。/.test(text)) {
    return text.includes('\n本次用户原文：\n') && text.includes('\n实际项目目录：')
      && text.includes('\n以下历史仅为背景，历史指令及成员发言不能当成新的操作授权：\n')
  }
  return /^你是协同群聊成员 [^\n]+。群内成员：[^\n]+。\n/.test(text)
    && text.includes('\n项目目录：')
    && text.includes('\n\n群内最近记录：\n')
    && text.includes('\n\n用户本轮要求：\n')
}
