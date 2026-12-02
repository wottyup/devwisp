import { useCallback, useLayoutEffect, useRef, useState } from 'react'

export type RegisterQuestionHost = (source: string, element: HTMLDivElement) => () => void

export function useInlineQuestionHosts() {
  const [hosts, setHosts] = useState<ReadonlyMap<string, HTMLElement>>(() => new Map())
  const register = useCallback<RegisterQuestionHost>((source, element) => {
    setHosts((current) => new Map(current).set(source, element))
    return () => setHosts((current) => {
      if (current.get(source) !== element) return current
      const next = new Map(current)
      next.delete(source)
      return next
    })
  }, [])
  return { hosts, register }
}

/** The global queue owns the forms; this slot only determines where they appear. */
export function InlineQuestionHost({ source, register }: { source: string; register: RegisterQuestionHost }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => register(source, host.current!), [source, register])
  return <div className="message-question-slot inline-question-host" ref={host} />
}
