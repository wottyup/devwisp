import { ui } from '../lib/uiLanguage'

export const connectionLabel = {
  get connecting() { return ui('正在连接') },
  get connected() { return ui('Codex 已连接') },
  get disconnected() { return ui('连接已断开') },
  get unavailable() { return ui('Codex 不可用') },
}

export type RemoteConnection = keyof typeof connectionLabel
