import { useEffect, useState } from 'react'
import { devwispClient, type HarnessBridgeStatus } from '../lib/devwispClient'
import { ui } from '../lib/uiLanguage'
import { Drawer } from './common/Drawer'
import './HarnessBridge.css'

export function HarnessBridge({ token, threadId, running, onRefresh, onClose }: { token: string; threadId: string; running: boolean; onRefresh: () => void; onClose: () => void }) {
  const [state, setState] = useState<HarnessBridgeStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let disposed = false
    setState(null); setNotice('')
    void devwispClient.harnessBridge(token, threadId).then(value => { if (!disposed) setState(value) })
      .catch(reason => { if (!disposed) setNotice(reason instanceof Error ? reason.message : '读取接管状态失败') })
    return () => { disposed = true }
  }, [token, threadId, running])
  async function change() {
    if (!state || busy) return
    if (!state.handedOff && !window.confirm('交还后网页停止持有这条会话。请在 Harness 刷新对应工作区，并选择桌面可用模型。继续？')) return
    if (state.handedOff && !window.confirm('请先在桌面 Harness 释放或关闭这条会话。网页下一次发送会检查原生写入锁，继续？')) return
    setBusy(true)
    try {
      const value = await devwispClient.changeHarnessBridge(token, threadId, !state.handedOff)
      setState(value); setNotice(value.handedOff ? '已释放 SDK 会话。请刷新 Harness；桌面续聊前需选择可用模型。' : '已允许网页接管；发送时以 Harness 原生写入锁为准。')
      onRefresh()
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : '操作失败') }
    finally { setBusy(false) }
  }
  const active = running || state?.running
  return <Drawer open title={ui('本机 Harness 会话')} placement="center" defaultWidth={600} className="harness-bridge-panel" onClose={onClose}>
    <section className="harness-bridge">
    {state ? <p>{state.handedOff ? '已交还' : '网页模式'}</p> : null}
    <p>共享原生记录，模型配置分别管理。已有桌面锁时网页不会强制接管。</p>
    {state ? <><p>会话：{state.sessionId}</p><p>工作区：{state.workspace}</p>
      {!state.nativeExists ? <p>尚无原生记录：网页新建的空对话要在首次发送后才会落盘，桌面会隐藏空对话。</p> : <p>原生记录已保存。请交还后在桌面刷新此工作区；未显示时重启桌面客户端。</p>}
      <button type="button" className="theme-notification-toggle" disabled={busy || active} onClick={() => void change()}>{busy ? '处理中…' : state.handedOff ? '网页接管' : '交还本机 Harness'}</button></> : null}
    {notice ? <p role="status">{notice}</p> : null}
    <button className="theme-notification-toggle" type="button" disabled={busy || active || !state?.handedOff || !state?.nativeExists} onClick={async () => {
      if (!window.confirm('请先完全退出桌面 Harness。将登记这条会话到同路径桌面工作区，保留原生日志和其他会话，继续？')) return
      setBusy(true)
      try { await devwispClient.publishHarnessSession(token, threadId); setNotice('已登记到桌面工作区。请重新打开 Harness 验证会话显示；未验证前不视为桌面加载成功。') }
      catch (reason) { setNotice(reason instanceof Error ? reason.message : '发布失败') }
      finally { setBusy(false) }
    }}>发布这条网页会话到桌面工作区</button>
    </section>
  </Drawer>
}
