import { useRef, useState } from 'react'
import { ArrowRight, LoaderCircle, ShieldCheck } from './common/Icons'
import { devwispClient } from '../lib/devwispClient'
import { ui, uiMessage, useUiLanguage } from '../lib/uiLanguage'

export function PairingLinkPage({ ticket, onPaired, onCancel, alreadyPaired }: {
  ticket: string; onPaired: (token: string) => void; onCancel: () => void; alreadyPaired: boolean
}) {
  useUiLanguage()
  const valid = /^[A-Za-z0-9_-]{43}$/.test(ticket)
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(valid ? '' : '二维码无效，请在电脑上重新生成。')
  async function connect() {
    if (!valid || busyRef.current) return
    busyRef.current = true; setBusy(true); setError('')
    try { onPaired((await devwispClient.pairWithLink(ticket)).token) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '扫码配对失败，请重新扫码。') }
    finally { busyRef.current = false; setBusy(false) }
  }
  return <main className="pair-page"><section className="pair-card">
    <img className="pair-card__logo" src="/devwisp-robot.svg" alt="Dev Wisp" />
    <p className="pair-eyebrow">DEV WISP</p>
    <h1>{ui('确认连接电脑')}</h1>
    <p className="pair-description">{ui('确认后，此浏览器将获得这台电脑的 DevWisp 访问权限。')}</p>
    <p className="mobile-pairing__receiver-address">{window.location.origin}</p>
    {error ? <p className="pair-error" role="alert">{uiMessage(error)}</p> : null}
    <button className="pair-submit" type="button" disabled={!valid || busy} onClick={() => void connect()}>{busy ? <LoaderCircle className="spin" size={17} /> : <>{ui('连接这台电脑')}<ArrowRight size={16} /></>}</button>
    <button className="mobile-pairing__cancel" type="button" disabled={busy} onClick={onCancel}>{ui(alreadyPaired ? '返回对话' : '改用配对码')}</button>
    <div className="pair-security"><ShieldCheck size={15} /><span>{ui('二维码仅可使用一次；配对后会自动重连。')}</span></div>
  </section></main>
}
