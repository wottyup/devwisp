import { readFileSync } from 'node:fs'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { rootCertificates } from 'node:tls'

export function localTlsCertDirectory() {
  const configured = process.env.DEVWISP_CERT_DIR
  if (configured) return configured === '~' ? homedir() : configured.startsWith('~/') || configured.startsWith('~\\')
    ? resolve(homedir(), configured.slice(2)) : resolve(configured)
  const base = process.platform === 'win32' && process.env.LOCALAPPDATA
    ? resolve(process.env.LOCALAPPDATA, 'DevWisp') : resolve(homedir(), '.devwisp')
  return resolve(base, 'certs')
}

export function localEngineOrigin() {
  return `${process.env.DEVWISP_TLS === '1' ? 'https' : 'http'}://127.0.0.1:18766`
}

/** Read local readiness endpoints without disabling certificate verification. */
export function readLocalEndpoint(value, timeoutMs = 1500) {
  return new Promise((resolveResponse, reject) => {
    const url = new URL(value)
    const secure = url.protocol === 'https:'
    const ca = secure && process.env.DEVWISP_TLS === '1'
      ? [...rootCertificates, readFileSync(resolve(localTlsCertDirectory(), 'ca.crt'))] : undefined
    const request = (secure ? httpsGet : httpGet)(url, { ca }, (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        text += chunk
        if (text.length > 1024 * 1024) request.destroy(new Error('Readiness response is too large'))
      })
      response.once('end', () => resolveResponse({ ok: response.statusCode >= 200 && response.statusCode < 300, text }))
      response.once('error', reject)
    })
    const deadline = setTimeout(() => request.destroy(new Error('Readiness request timed out')), timeoutMs)
    request.once('close', () => clearTimeout(deadline))
    request.once('error', reject)
  })
}
