import { useEffect, useState } from 'react'
import { ImagePreviewButton } from '../../components/ImagePreviewButton'
import { ui } from '../../lib/uiLanguage'
import { readRoundImage, type Round } from './client'

function GroupMessageImage({ token, round, index, name }: { token: string; round: Round; index: number; name: string }) {
  const [retry, setRetry] = useState(0)
  const [src, setSrc] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let image: HTMLImageElement | undefined
    setSrc('')
    setError(false)
    void readRoundImage(token, round.groupId, round.id, index, controller.signal).then(value => {
      if (controller.signal.aborted) return
      const url = `data:${value.mediaType};base64,${value.data}`
      image = new Image()
      image.onload = () => { if (!controller.signal.aborted) setSrc(url) }
      image.onerror = () => { if (!controller.signal.aborted) setError(true) }
      image.src = url
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => { controller.abort(); if (image) { image.onload = null; image.onerror = null } }
  }, [token, round.groupId, round.id, index, retry])
  if (error) return <div className="wg-round-image-error" role="alert">{ui('图片加载失败')} <button type="button" onClick={() => setRetry(value => value + 1)}>{ui('重试')}</button></div>
  if (!src) return <div className="wg-round-image-loading" role="status">{ui('加载中…')}</div>
  return <ImagePreviewButton className="wg-round-image" src={src} name={name} />
}

export function GroupMessageImages({ token, round }: { token: string; round: Round }) {
  const images = (round.attachments ?? []).filter(item => item.kind === 'image')
  if (!images.length) return null
  return <div className="wg-round-images">{images.map((item, index) =>
    <GroupMessageImage key={`${round.id}:${index}`} token={token} round={round} index={index} name={item.name} />)}</div>
}
