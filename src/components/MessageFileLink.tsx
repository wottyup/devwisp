import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { Download, LoaderCircle } from './common/Icons'
import { devwispClient } from '../lib/devwispClient'
import { isMessageFileDownload, messageFileDownloadTarget, splitMessageFileReferences } from '../lib/messageFileReferences'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'

const FileContext = createContext<{ token: string; cwd?: string } | null>(null)

export function MessageFileLinks({ token, cwd, enabled, children }: { token: string; cwd?: string; enabled: boolean; children: ReactNode }) {
  return <FileContext.Provider value={enabled ? { token, cwd } : null}>{children}</FileContext.Provider>
}

function FileLink({ value, path }: { value: string; path: string }) {
  useUiLanguage()
  const context = useContext(FileContext)!
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const target = messageFileDownloadTarget(path, context.cwd)
  if (!target) return value
  async function download() {
    if (busy.current || !target) return
    busy.current = true
    setPending(true); setError('')
    try {
      const { url } = await devwispClient.prepareWorkspaceDownload(context.token, target.cwd, target.path)
      if (!/^\/api\/v1\/codex\/workspace\/download\/[A-Za-z\d_-]+$/.test(url)) throw new Error(ui('下载地址无效'))
      const link = document.createElement('a')
      link.href = url
      link.download = target.name
      link.hidden = true
      document.body.append(link)
      link.click()
      link.remove()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : ui('文件下载失败'))
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  return <>
    <button className="message-file-link" type="button" data-tooltip={uiFormat('下载文件：{0}', path)} aria-label={uiFormat('下载文件：{0}', value)} aria-busy={pending} disabled={pending} onClick={() => void download()}>
      {pending ? <LoaderCircle className="spin" size={13} aria-hidden="true" /> : <Download size={13} aria-hidden="true" />}{value}
    </button>
    {error ? <span className="message-file-link__error" role="alert">{ui('文件下载失败')}：{uiMessage(error)}</span> : null}
  </>
}

export function MessageFileReferences({ value, literal = false }: { value: string; literal?: boolean }) {
  const context = useContext(FileContext)
  if (!context) return value
  return splitMessageFileReferences(value, literal).map((part, index) => part.type === 'file' && isMessageFileDownload(part.path)
    ? <FileLink key={`${index}:${part.path}`} value={part.value} path={part.path} /> : part.value)
}
