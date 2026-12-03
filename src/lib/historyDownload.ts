import { gunzip } from 'fflate'

interface HistoryDownloadManifest {
  downloadId: string
  threadId: string
  encoding: 'gzip'
  totalBytes: number
  decodedBytes: number
  chunkBytes: number
}

export async function readHistoryDownload<T>(
  threadId: string,
  loadManifest: () => Promise<unknown>,
  loadChunk: (downloadId: string, offset: number, size: number, total: number) => Promise<Uint8Array>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted()
  const value = await loadManifest()
  if (!value || typeof value !== 'object') throw new Error('对话历史下载信息无效。')
  const manifest = value as HistoryDownloadManifest
  if (manifest.threadId !== threadId || !/^[a-f0-9]{32}$/.test(manifest.downloadId)
    || manifest.encoding !== 'gzip'
    || !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes <= 0 || manifest.totalBytes > 64 * 1024 * 1024
    || !Number.isSafeInteger(manifest.decodedBytes) || manifest.decodedBytes <= 0 || manifest.decodedBytes > 128 * 1024 * 1024
    || manifest.chunkBytes !== 128 * 1024) throw new Error('对话历史下载信息无效。')

  const data = new Uint8Array(manifest.totalBytes)
  let nextOffset = 0
  let failed = false
  const worker = async () => {
    try {
      while (!failed && nextOffset < data.length) {
        signal.throwIfAborted()
        const offset = nextOffset
        nextOffset += manifest.chunkBytes
        const size = Math.min(manifest.chunkBytes, data.length - offset)
        const chunk = await loadChunk(manifest.downloadId, offset, size, data.length)
        signal.throwIfAborted()
        if (chunk.byteLength !== size) throw new TypeError('对话历史片段传输不完整。')
        data.set(chunk, offset)
      }
    } catch (reason) {
      failed = true
      throw reason
    }
  }
  const results = await Promise.allSettled([worker(), worker()])
  const failure = results.find((result) => result.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason
  signal.throwIfAborted()
  const decoded = await new Promise<Uint8Array>((resolve, reject) => {
    gunzip(data, { consume: true }, (error, result) => error ? reject(error) : resolve(result))
  })
  signal.throwIfAborted()
  if (decoded.byteLength !== manifest.decodedBytes) throw new Error('对话历史下载长度不匹配，请重新读取。')
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decoded)) as T
}
