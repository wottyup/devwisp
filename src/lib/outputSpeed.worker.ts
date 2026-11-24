import { Tiktoken } from 'js-tiktoken/lite'
import ranks from 'js-tiktoken/ranks/o200k_base'
import { StreamTokenCounter } from './streamTokenCounter'

const encoder = new Tiktoken(ranks)
type StreamKey = { id: number; epoch: number; kind: 'body' | 'reasoning' | 'summary'; itemId: string }
const streams = new Map<string, StreamKey & { counter: StreamTokenCounter; pending: string; at: number }>()
let timer: ReturnType<typeof setTimeout> | undefined
self.onmessage = ({ data }: MessageEvent<StreamKey & { delta: string; at: number; reset?: boolean }>) => {
  if (data.reset) {
    for (const [key, stream] of streams) if (stream.id === data.id) streams.delete(key)
    return
  }
  const key = JSON.stringify([data.id, data.epoch, data.kind, data.itemId])
  const stream = streams.get(key) ?? { id: data.id, epoch: data.epoch, kind: data.kind, itemId: data.itemId, counter: new StreamTokenCounter((text) => encoder.encode(text, [], []).length), pending: '', at: data.at }
  stream.pending += data.delta
  stream.at = data.at
  streams.set(key, stream)
  if (timer !== undefined) return
  timer = setTimeout(() => {
    timer = undefined
    try {
      const updates = []
      for (const stream of streams.values()) {
        if (!stream.pending) continue
        const count = stream.counter.append(stream.pending)
        stream.pending = ''
        updates.push({ id: stream.id, epoch: stream.epoch, kind: stream.kind, itemId: stream.itemId, count, at: stream.at })
      }
      self.postMessage({ updates })
    } catch {
      self.postMessage({ failed: true })
    }
  }, 200)
}
