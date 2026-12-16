import { useEffect, useState } from 'react'
import { formatTurnDuration } from '../../components/ChatStatusBar'
import { ui, uiFormat } from '../../lib/uiLanguage'
import type { Job } from './client'

export function GroupJobElapsed({ job }: { job: Job }) {
  const [now, setNow] = useState(Date.now)
  const active = job.status === 'running' || job.status === 'sending'
  useEffect(() => {
    if (!active || !job.startedAt) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active, job.startedAt])
  const start = job.startedAt ? Date.parse(job.startedAt) : NaN
  const end = active ? now : job.finishedAt ? Date.parse(job.finishedAt) : NaN
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  const duration = formatTurnDuration(end - start)
  return <time className="wg-job-elapsed">{active ? `${ui('已用')} ${duration}` : uiFormat('用时 {0}', duration)}</time>
}
