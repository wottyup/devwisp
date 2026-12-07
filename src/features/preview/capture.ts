import { PreviewFeedbackError, type PreviewRect, type PreviewSelection } from './feedback'

export interface PreviewCaptureRequest {
  sessionId: string
  source: PreviewSelection
  clip: PreviewRect
  signal: AbortSignal
  /** Hides page selection chrome and confirms the document has not changed. */
  prepare: () => Promise<void>
}
export interface PreviewCaptureBridge {
  availability: () => { available: boolean; reason?: string }
  capture: (request: PreviewCaptureRequest) => Promise<File>
}

type CaptureDevices = MediaDevices & { setCaptureHandleConfig?: (config: { handle: string; permittedOrigins: string[]; exposeOrigin: boolean }) => void }
type CaptureTrack = MediaStreamTrack & { getCaptureHandle?: () => { handle?: string; origin?: string } | null }
let capturingTab = false

export async function validatePreviewCapture(file: File): Promise<void> {
  if (file.type !== 'image/png' || !file.size || file.size > 8 * 1024 * 1024) throw new PreviewFeedbackError('capture-invalid')
  const signature = [...new Uint8Array(await file.slice(0, 8).arrayBuffer())]
  if (signature.join(',') !== '137,80,78,71,13,10,26,10') throw new PreviewFeedbackError('capture-invalid')
  let image: ImageBitmap
  try { image = await createImageBitmap(file) } catch { throw new PreviewFeedbackError('capture-invalid') }
  try { if (!image.width || !image.height || image.width * image.height > 16000000) throw new PreviewFeedbackError('capture-too-large') }
  finally { image.close() }
}

/** Real tab pixels, never DOM-to-canvas reconstruction. Native hosts may supply another bridge. */
export function createCurrentTabCapture(): PreviewCaptureBridge {
  const availability = () => {
    if (!globalThis.isSecureContext) return { available: false, reason: 'capture-https-required' }
    const devices = navigator.mediaDevices as CaptureDevices | undefined
    return devices?.getDisplayMedia && devices.setCaptureHandleConfig
      ? { available: true } : { available: false, reason: 'capture-unavailable' }
  }
  return { availability, async capture(request) {
    const support = availability()
    if (!support.available) throw new PreviewFeedbackError(support.reason!)
    if (capturingTab) throw new PreviewFeedbackError('capture-busy')
    request.signal.throwIfAborted()
    if (visualViewport && visualViewport.scale !== 1) throw new PreviewFeedbackError('capture-zoom-unsupported')
    const devices = navigator.mediaDevices as CaptureDevices
    const handle = [...crypto.getRandomValues(new Uint8Array(16))].join('-')
    let stream: MediaStream | undefined
    const stop = () => stream?.getTracks().forEach(track => track.stop())
    let rejectAbort: (reason: unknown) => void = () => {}
    const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject })
    const onAbort = () => { stop(); rejectAbort(request.signal.reason) }
    request.signal.addEventListener('abort', onAbort, { once: true })
    const video = document.createElement('video')
    try {
      capturingTab = true
      devices.setCaptureHandleConfig!({ handle, permittedOrigins: [location.origin], exposeOrigin: true })
      // Invoke synchronously from the user's confirm gesture, before waiting for the frame.
      const granted = devices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true } as DisplayMediaStreamOptions).then(value => {
        if (request.signal.aborted) { value.getTracks().forEach(track => track.stop()); request.signal.throwIfAborted() }
        return value
      })
      stream = await Promise.race([granted, cancelled])
      request.signal.throwIfAborted()
      const track = stream.getVideoTracks()[0] as CaptureTrack
      if (!track || track.getSettings().displaySurface !== 'browser' || track.getCaptureHandle?.()?.handle !== handle) throw new PreviewFeedbackError('capture-wrong-tab')
      await request.prepare()
      video.srcObject = stream; video.muted = true
      await video.play()
      // Static tab capture may deliver one frame and no subsequent frame.
      // Waiting unconditionally for requestVideoFrameCallback can then time out.
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        let dispose = () => {}
        const loaded = new Promise<void>((resolve, reject) => {
          const done = () => resolve()
          const timer = setTimeout(() => reject(new PreviewFeedbackError('capture-failed')), 5000)
          video.addEventListener('loadeddata', done, { once: true })
          dispose = () => { clearTimeout(timer); video.removeEventListener('loadeddata', done) }
        })
        try { await Promise.race([cancelled, loaded]) } finally { dispose() }
      }
      request.signal.throwIfAborted()
      const rect = request.clip, sx = video.videoWidth / innerWidth, sy = video.videoHeight / innerHeight
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(rect.width * sx); canvas.height = Math.round(rect.height * sy)
      if (!canvas.width || !canvas.height || canvas.width * canvas.height > 16000000) throw new PreviewFeedbackError('capture-too-large')
      const context = canvas.getContext('2d')
      if (!context) throw new PreviewFeedbackError('capture-failed')
      context.drawImage(video, rect.x * sx, rect.y * sy, rect.width * sx, rect.height * sy, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      request.signal.throwIfAborted()
      if (!blob) throw new PreviewFeedbackError('capture-failed')
      return new File([blob], 'web-feedback.png', { type: 'image/png' })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') throw new PreviewFeedbackError('capture-denied')
      throw error
    } finally {
      stop(); video.pause(); video.srcObject = null
      request.signal.removeEventListener('abort', onAbort)
      capturingTab = false
      devices.setCaptureHandleConfig!({ handle: '', permittedOrigins: [], exposeOrigin: false })
    }
  } }
}
