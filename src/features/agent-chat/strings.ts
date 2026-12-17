import { getUiLanguage, ui as sharedUi } from '../../lib/uiLanguage'

const english: Record<string, string> = {
  'Agent 单聊': 'Agent chat', '新建 Agent 单聊': 'New Agent chat', '直接对话': 'Direct chat',
  '与 Agent 直接对话': 'Chat directly with an Agent',
  '选择连接后即可发送指令，历史和上下文会保存在当前单聊。': 'Choose a connection to send instructions. History and context stay in this conversation.',
  '开始对话': 'Start chat', '返回原对话': 'Return to previous conversation',
  '限定目标（可选）': 'Limit targets (optional)', '目标项目 ID': 'Target project ID',
  '目标资源 ID（逗号分隔）': 'Target resource IDs (comma separated)',
  '连接限制了项目或容器范围时，填写已授权的目标 ID；留空使用连接允许的资源发现。': 'For a connection limited to projects or containers, enter authorized target IDs. Leave blank to use the connection’s permitted discovery.',
  '连接自己的 Agent，直接发送指令并接收回复。': 'Connect your Agent to send instructions and receive replies directly.',
  '令牌仅存于电脑端。保存并探测连接后即可开始对话。': 'The token stays on the host. Save and probe the connection to start chatting.',
  '直接说需要做什么': 'Tell the Agent what you need',
  '例如：检查本机所有容器的运行与健康状态。': 'For example: check the running and health status of local containers.',
  '加载更早消息': 'Load earlier messages', '消息': 'Message', '你': 'You',
  '向 Agent 发送消息…': 'Message the Agent…', '等待回复': 'Waiting for reply', '正在处理': 'Working',
  '回复完成': 'Reply complete', '存在未完成的步骤': 'Some steps are incomplete',
  '执行中断': 'Execution interrupted', '正在加载对话…': 'Loading conversation…',
  '正在处理你的指令…': 'Working on your instructions…', '本次回复已结束，请查看执行记录。': 'This turn has ended. Check its execution record.',
  '当前后端尚未加载 Agent 单聊接口，请更新并重启 DevWisp 后端。': 'The backend has not loaded Agent chat support. Update and restart the DevWisp backend.',
  '该 Agent 连接已禁用或尚未探测': 'This Agent is disabled or has not been probed',
  'Enter 发送 · Shift + Enter 换行': 'Enter to send · Shift + Enter for a new line',
  '查看执行记录': 'View execution record', '收起执行记录': 'Hide execution record',
}
export const agentChatUi = (text: string) => getUiLanguage() === 'en' ? english[text] || sharedUi(text) : text
