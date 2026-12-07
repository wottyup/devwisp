import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { create as createQrCode } from 'qrcode'
import { Check, Copy, Link2, LoaderCircle, RefreshCw, ShieldCheck } from './common/Icons'
import { copyTextToClipboard } from '../lib/clipboard'
import { devwispClient, RemoteApiError } from '../lib/devwispClient'
import { automaticPairingAddress, pairingAddress, pairingAddressOptions, pairingLink, type PairingAddressOption } from '../lib/qrPairing'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import './MobilePairingCard.css'

interface ActiveLink { ticket: string; url: string; deadline: number }
const addressKey = 'devwisp.mobile-pairing-address.v1'

function savedAddress() {
  try { return window.localStorage.getItem(addressKey) || '' } catch { return '' }
}

function initialAddress() {
  return automaticPairingAddress([], window.location.origin, savedAddress())
}

function PairingQr({ value }: { value: string }) {
  const drawing = useMemo(() => {
    const { modules } = createQrCode(value, { errorCorrectionLevel: 'M' })
    const path: string[] = []
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) {
      if (modules.data[y * modules.size + x]) path.push(`M${x + 4},${y + 4}h1v1h-1z`)
    }
    return { path: path.join(''), size: modules.size + 8 }
  }, [value])
  return <svg className="mobile-pairing__qr" role="img" aria-label={ui('手机配对二维码')} viewBox={`0 0 ${drawing.size} ${drawing.size}`} shapeRendering="crispEdges">
    <rect width={drawing.size} height={drawing.size} fill="#fff" /><path d={drawing.path} fill="#000" />
  </svg>
}

export function MobilePairingCard({ token }: { token: string }) {
  useUiLanguage()
  const [address, setAddress] = useState(initialAddress)
  const [link, setLink] = useState<ActiveLink | null>(null)
  const [state, setState] = useState<'active' | 'used' | 'expired'>('active')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [statusError, setStatusError] = useState(false)
  const [detectedAddresses, setDetectedAddresses] = useState<PairingAddressOption[]>([])
  const [addressesState, setAddressesState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [addressRefresh, setAddressRefresh] = useState(0)
  const [now, setNow] = useState(Date.now)
  const addressEdited = useRef(false)
  const generation = useRef(0)
  const ticketRef = useRef<{ token: string; ticket: string } | null>(null)
  const generating = useRef(false)
  const addressError = useMemo(() => {
    try { pairingAddress(address); return '' } catch (reason) { return (reason as Error).message }
  }, [address])
  const remaining = link ? Math.max(0, Math.ceil((link.deadline - now) / 1000)) : 0
  const usable = Boolean(link && state === 'active' && remaining > 0)
  const addressOptions = useMemo(() => pairingAddressOptions(detectedAddresses, window.location.origin), [detectedAddresses])

  useEffect(() => {
    const controller = new AbortController()
    setAddressesState('loading'); setDetectedAddresses([])
    void devwispClient.pairingAddresses(token, controller.signal).then(result => {
      if (!Array.isArray(result.addresses)) throw new Error('Invalid pairing address response')
      if (!controller.signal.aborted) {
        setDetectedAddresses(result.addresses); setAddressesState('ready')
        if (!addressEdited.current && !generating.current && !ticketRef.current) {
          setAddress(automaticPairingAddress(result.addresses, window.location.origin, savedAddress()))
        }
      }
    }).catch(() => { if (!controller.signal.aborted) setAddressesState('failed') })
    return () => controller.abort()
  }, [token, addressRefresh])

  function changeAddress(value: string) {
    addressEdited.current = true
    if (value === address) return
    generation.current++; generating.current = false; revoke(); setBusy(false); setLink(null); setState('active'); setCopied(false); setError(''); setAddress(value)
  }

  function revoke() {
    const previous = ticketRef.current
    ticketRef.current = null
    if (previous) void devwispClient.revokePairingLink(previous.token, previous.ticket).catch(() => {})
  }

  useEffect(() => {
    generation.current++
    generating.current = false
    setBusy(false); setLink(null); setError(''); setState('active')
    const leave = () => { generation.current++; revoke(); setLink(null); setState('active') }
    window.addEventListener('pagehide', leave)
    return () => { generation.current++; window.removeEventListener('pagehide', leave); revoke() }
  }, [token])

  useEffect(() => {
    if (!link || state !== 'active') return
    const controller = new AbortController()
    let pending = false
    async function checkStatus() {
      if (pending || controller.signal.aborted || document.hidden) return
      pending = true
      try {
        const result = await devwispClient.pairingLinkStatus(token, link!.ticket, controller.signal)
        if (!controller.signal.aborted) { setState(result.status); setStatusError(false) }
      } catch {
        if (!controller.signal.aborted) setStatusError(true)
      } finally { pending = false }
    }
    const clock = window.setInterval(() => setNow(Date.now()), 1000)
    const status = window.setInterval(() => void checkStatus(), 3000)
    return () => { controller.abort(); window.clearInterval(clock); window.clearInterval(status) }
  }, [link, state, token])

  async function generate(event: FormEvent) {
    event.preventDefault()
    if (generating.current || addressError) return
    const capturedAddress = pairingAddress(address)
    const captured = ++generation.current
    revoke(); setLink(null); setState('active'); setError(''); setCopied(false); setStatusError(false)
    generating.current = true; setBusy(true)
    try {
      const result = await devwispClient.createPairingLink(token)
      if (captured !== generation.current) {
        void devwispClient.revokePairingLink(token, result.ticket).catch(() => {})
        return
      }
      ticketRef.current = { token, ticket: result.ticket }
      const url = pairingLink(capturedAddress, result.ticket)
      if (!Number.isFinite(result.expiresInSeconds) || result.expiresInSeconds <= 0) throw new Error('服务器返回的配对凭证无效，请重新生成。')
      const time = Date.now()
      setNow(time); setState('active')
      setLink({ ticket: result.ticket, url, deadline: time + result.expiresInSeconds * 1000 })
      try { window.localStorage.setItem(addressKey, capturedAddress) } catch { /* Pairing works without browser storage. */ }
    } catch (reason) {
      if (captured === generation.current) {
        revoke()
        setError(reason instanceof RemoteApiError && reason.status === 404
          ? '服务器尚未启用扫码配对，请更新并重启后端。' : reason instanceof Error ? reason.message : '生成二维码失败，请重试。')
      }
    } finally {
      if (captured === generation.current) { generating.current = false; setBusy(false) }
    }
  }

  async function copyLink() {
    if (!link || !usable) return
    const captured = generation.current
    try { await copyTextToClipboard(link.url); if (captured === generation.current) setCopied(true) }
    catch { if (captured === generation.current) setError('复制失败，请检查浏览器剪贴板权限。') }
  }

  return <section className="mobile-pairing" aria-label={ui('手机扫码连接')}>
    <header className="mobile-pairing__heading"><h2>{ui('手机扫码连接')}</h2><p>{ui('用手机相机扫码，在浏览器确认连接，无需手动输入配对码。')}</p></header>
    <form onSubmit={(event) => void generate(event)}>
      <details className="mobile-pairing__alternatives">
        <summary>{ui('更换连接地址')}</summary>
        <div className="mobile-pairing__addresses">
          {(['lan', 'remote'] as const).map(kind => {
            const options = addressOptions.filter(option => option.kind === kind)
            const label = ui(kind === 'lan' ? '局域网地址' : '组网／内网穿透地址')
            return <div key={kind} className="mobile-pairing__address-group" role="group" aria-label={label}>
              <h3>{label}</h3>
              <p className="mobile-pairing__hint">{ui(kind === 'lan' ? '手机和电脑连接同一 Wi-Fi 时使用。' : '异地连接时使用；组网 IP 需要手机也连接同一组网。')}</p>
              {options.length ? options.map(option => <button key={option.url} type="button" className="mobile-pairing__address-option" aria-pressed={address.trim().replace(/\/$/, '') === option.url} onClick={() => changeAddress(option.url)}>
                <span>{option.url}</span>{address.trim().replace(/\/$/, '') === option.url ? <Check size={15} aria-hidden="true" /> : null}
              </button>) : <p className="mobile-pairing__hint">{ui(addressesState === 'loading' ? '正在识别地址…' : kind === 'lan' ? '未识别到局域网地址，可在下方手动填写。' : '未识别到组网地址，可在下方填写穿透域名或组网 IP。')}</p>}
            </div>
          })}
        </div>
      </details>
      {addressesState === 'failed' ? <p className="mobile-pairing__hint" role="status">{ui('地址识别失败，仍可手动填写。')} <button className="mobile-pairing__address-retry" type="button" onClick={() => setAddressRefresh(value => value + 1)}>{ui('重新识别地址')}</button></p> : null}
      <label htmlFor="mobile-pairing-address">{ui('手机可访问的网页地址')}</label>
      <input id="mobile-pairing-address" type="url" value={address} spellCheck={false} autoComplete="url" placeholder="http://192.168.1.8:26546" onChange={(event) => changeAddress(event.currentTarget.value)} aria-describedby="mobile-pairing-address-hint" />
      <p className="mobile-pairing__hint" id="mobile-pairing-address-hint">{ui(addressError || (addressEdited.current ? '可直接生成二维码，也可填写自己的穿透地址。' : '已自动匹配连接地址，可直接生成二维码。'))}</p>
      <div className="mobile-pairing__layout">
        <div className="mobile-pairing__code-area">
          {usable && link ? <PairingQr value={link.url} /> : <div className="mobile-pairing__placeholder"><ShieldCheck size={28} /><span>{ui(busy ? '正在生成二维码…' : state === 'used' ? '已完成配对' : link ? '二维码已过期' : '生成二维码后，用手机相机扫描')}</span></div>}
          <p className="mobile-pairing__countdown" aria-live="off">{usable ? uiFormat('{0} 秒后过期 · 仅可使用一次', remaining) : ui(state === 'used' ? '手机浏览器已获得连接权限' : '手动输入配对码仍然可用')}</p>
        </div>
        <div className="mobile-pairing__instructions">
          <ol><li>{ui('确认手机能访问上方网页地址。')}</li><li>{ui('用手机系统相机扫描二维码。')}</li><li>{ui('在手机浏览器点击“连接这台电脑”。')}</li></ol>
          <div className="mobile-pairing__actions">
            <button className="mobile-pairing__primary" type="submit" disabled={busy || Boolean(addressError)}>{busy ? <LoaderCircle className="spin" size={15} /> : link ? <RefreshCw size={15} /> : <Link2 size={15} />}{ui(link ? '重新生成二维码' : '生成二维码')}</button>
            <button type="button" disabled={!usable} onClick={() => void copyLink()}>{copied ? <Check size={15} /> : <Copy size={15} />}{ui(copied ? '已复制链接' : '复制配对链接')}</button>
          </div>
          <p className="mobile-pairing__hint">{ui('重新生成或离开此页面后，原二维码失效。')}</p>
          {statusError && usable ? <p className="mobile-pairing__hint" role="status">{ui('暂时无法确认配对状态，请检查网络连接。')}</p> : null}
          {state === 'used' ? <p role="status" className="mobile-pairing__success"><Check size={15} />{ui('已完成配对')}</p> : null}
          {error ? <p className="mobile-pairing__error" role="alert">{uiMessage(error)}</p> : null}
        </div>
      </div>
    </form>
  </section>
}
