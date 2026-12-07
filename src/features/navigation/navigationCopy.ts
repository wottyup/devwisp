import { getUiLanguage } from '../../lib/uiLanguage'

export const navigationCopy = {
  title: ['快捷搜索', 'Quick search'], input: ['搜索对话、消息、文件或操作', 'Search conversations, messages, files, or actions'],
  message: ['消息', 'Messages'],
  conversation: ['对话', 'Conversations'], file: ['文件', 'Files'], action: ['操作', 'Actions'], all: ['全部', 'All'],
  close: ['关闭快捷搜索', 'Close quick search'], empty: ['没有找到匹配项', 'No matching results'],
  scope: ['搜索当前列表的对话与应用操作；暂不包含消息正文。', 'Search conversations in the current list and app actions. Message bodies are not indexed yet.'],
  filesUnavailable: ['文件搜索尚未接入当前入口。', 'File search is not connected to this entry yet.'],
  messagesUnavailable: ['正文搜索尚未连接消息索引。', 'Message search is not connected to an index yet.'],
  indexedScope: ['消息正文仅搜索所选机器的已索引来源；对话标题沿用当前列表。', 'Message search uses indexed sources on the selected machine. Conversation titles use the current list.'],
  machine: ['机器', 'Machine'], machineUnknown: ['未绑定真实机器', 'No machine identity configured'],
  projects: ['消息项目范围', 'Project scope for messages'], current: ['当前项目', 'Current project'], allProjects: ['全部项目', 'All projects'],
  unconfigured: ['索引未配置，不能据此判断历史不存在。', 'The index is not configured. Missing results do not imply missing history.'],
  indexing: ['正在更新索引，当前结果可能不完整。', 'The index is updating. Results may be incomplete.'],
  coveragePartial: ['索引覆盖不完整，未搜索到的历史可能尚未收录。', 'Index coverage is partial. Other history may not be indexed yet.'],
  complete: ['索引覆盖已知来源', 'Known sources are indexed'],
  loadMore: ['加载更多消息', 'Load more messages'], original: ['原文', 'Original'], translation: ['译文', 'Translation'], archive: ['只读归档', 'Read-only archive'],
  partial: ['结果不完整，请缩小范围或在来源中继续查找。', 'Results are incomplete. Narrow your query or continue in the source.'],
  loading: ['正在搜索…', 'Searching…'], opening: ['正在打开…', 'Opening…'],
  keys: ['↑ ↓ 选择 · Enter 打开 · Esc 返回', '↑ ↓ Select · Enter Open · Esc Back'],
  stale: ['目标已变化或不可用，请重新搜索。', 'The target changed or is unavailable. Search again.'],
  unavailable: ['当前无法执行此操作。', 'This action is currently unavailable.'],
  openFailed: ['无法打开目标，请重试。', 'Could not open the target. Try again.'],
  disconnected: ['连接不可用，请先恢复连接。', 'Reconnect before continuing.'],
  settings: ['打开设置', 'Open settings'], usage: ['查看 Token 用量', 'View token usage'], addresses: ['打开项目地址', 'Open project addresses'],
  newCodex: ['新建 Codex 对话', 'New Codex conversation'], newClaude: ['新建 Claude Code 对话', 'New Claude Code conversation'],
  newDeepseek: ['新建 DeepSeek 对话', 'New DeepSeek conversation'], newAntigravity: ['新建 Antigravity 对话', 'New Antigravity conversation'],
} as const

export function navigationText(key: keyof typeof navigationCopy): string { return navigationCopy[key][getUiLanguage() === 'en' ? 1 : 0] }
