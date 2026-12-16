import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Upload } from '../../../components/common/Icons'
import { ui } from '../../../lib/uiLanguage'
import './ComposerFileDrop.css'

interface ComposerFileDropProps {
  enabled: boolean
  onFiles: (files: File[], warning?: string) => void
}

function isFileDrag(data: DataTransfer | null): data is DataTransfer {
  return Boolean(data?.types.includes('Files')
    && !data.types.includes('application/x-devwisp-image-index')
    && !data.types.includes('application/x-devwisp-document-index'))
}

function droppedFiles(data: DataTransfer) {
  // Read the entries synchronously while the browser grants access to the drop.
  const items = Array.from(data.items).filter(item => item.kind === 'file')
  if (!items.length) return { files: Array.from(data.files) }
  const files: File[] = []
  let warning: string | undefined
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      warning = '已跳过文件夹，请直接拖入文件。'
      continue
    }
    const file = item.getAsFile()
    if (file) files.push(file)
    else warning = '部分文件无法读取，请重新添加。'
  }
  return { files, warning }
}

export function ComposerFileDrop({ enabled, onFiles }: ComposerFileDropProps) {
  const indicator = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'idle' | 'nearby' | 'over'>('idle')
  const handleFileDrag = useEffectEvent((event: DragEvent, data: DataTransfer, inside: boolean) => {
    if (!inside && event.target instanceof HTMLInputElement && event.target.type === 'file') return
    // Suppress browser navigation while allowing other drop targets to handle files.
    event.preventDefault()
    if (event.type === 'dragover') {
      data.dropEffect = inside && enabled ? 'copy' : 'none'
    } else if (inside && enabled) {
      const { files, warning } = droppedFiles(data)
      onFiles(files, warning)
    }
  })

  useEffect(() => {
    const form = indicator.current?.closest('form')
    if (!form) return
    let lastTarget: EventTarget | null = null
    const reset = () => {
      lastTarget = null
      setState('idle')
    }
    const track = (event: DragEvent) => {
      if (!isFileDrag(event.dataTransfer)) return
      const inside = event.target instanceof Node && form.contains(event.target)
      if (lastTarget !== event.target) {
        lastTarget = event.target
        setState(inside ? 'over' : 'nearby')
      }
      // Other drop targets (such as the workspace) handle dragover before window.
      if (event.type === 'dragover' && !event.defaultPrevented) handleFileDrag(event, event.dataTransfer, inside)
    }
    const leave = (event: DragEvent) => {
      // Moving between children fires dragenter on the new target first.
      if (event.target === lastTarget && !event.relatedTarget) reset()
    }
    const drop = (event: DragEvent) => {
      reset()
      if (!isFileDrag(event.dataTransfer)) return
      handleFileDrag(event, event.dataTransfer, event.target instanceof Node && form.contains(event.target))
    }
    const controller = new AbortController()
    const { signal } = controller
    window.addEventListener('dragenter', track, { signal })
    window.addEventListener('dragover', track, { signal })
    window.addEventListener('dragleave', leave, { signal })
    window.addEventListener('drop', drop, { signal, capture: true })
    window.addEventListener('dragend', reset, { signal })
    window.addEventListener('blur', reset, { signal })
    return () => controller.abort()
  }, [])

  const visible = state === 'over' || (state === 'nearby' && enabled)
  return <div ref={indicator} className="composer-file-drop" data-state={state} hidden={!visible} role="status">
    {visible && <>
      <Upload size={22} aria-hidden="true" />
      <span>{!enabled ? ui('暂时无法添加附件') : state === 'over' ? ui('松开以添加附件') : ui('拖到这里添加附件')}</span>
    </>}
  </div>
}
