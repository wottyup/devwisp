export function pairingAddress(value: string): string {
  let url: URL
  try { url = new URL(value.trim()) } catch { throw new Error('请输入完整的 http:// 或 https:// 服务地址。') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('请使用不含账号、参数或子路径的 DevWisp 网页地址。')
  }
  if (new TextEncoder().encode(url.origin).byteLength > 512) throw new Error('网页地址过长，请使用较短的局域网或内网穿透地址。')
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]'].includes(host) || host.endsWith('.localhost') || /^127\./.test(host)) {
    throw new Error('手机无法连接本机回环地址，请填写电脑的局域网 IP 或内网穿透地址。')
  }
  return url.origin
}

export function pairingLink(address: string, ticket: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error('服务器返回的配对凭证无效，请重新生成。')
  return `${pairingAddress(address)}/#pair=${ticket}`
}

export interface PairingAddressOption { url: string; kind: 'lan' | 'remote' }

export function pairingAddressOptions(detected: PairingAddressOption[], current: string): PairingAddressOption[] {
  const options = new Map<string, PairingAddressOption>()
  for (const entry of detected) {
    try {
      if (entry.kind !== 'lan' && entry.kind !== 'remote') continue
      const url = pairingAddress(entry.url)
      options.set(url, { url, kind: entry.kind })
    } catch { /* Ignore unusable discovery results; custom input remains available. */ }
  }
  try {
    const url = pairingAddress(current), host = new URL(url).hostname
    const match = [...options.values()].find(entry => new URL(entry.url).hostname === host)
    // A reverse-proxy domain is visible to the browser, not to host interfaces.
    if (match || !/^[\d.]+$/.test(host)) options.set(url, { url, kind: match?.kind ?? 'remote' })
  } catch { /* Loopback is not a phone connection address. */ }
  return [...options.values()]
}

// Keep the address that opened this browser; loopback needs a phone-reachable fallback.
export function automaticPairingAddress(detected: PairingAddressOption[], current: string, saved = ''): string {
  try { return pairingAddress(current) } catch { /* A local browser may use loopback. */ }
  const options = pairingAddressOptions(detected, current)
  const lan = options.find(option => option.kind === 'lan')
  if (lan) return lan.url
  try { return pairingAddress(saved) } catch { /* A previous address may no longer be valid. */ }
  return options[0]?.url ?? current
}

export function takePairingLink(): string | null {
  const hash = new URLSearchParams(window.location.hash.slice(1))
  if (!hash.has('pair')) return null
  const ticket = hash.get('pair') ?? ''
  hash.delete('pair')
  const remaining = hash.toString()
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + (remaining ? '#' + remaining : ''))
  return ticket
}
