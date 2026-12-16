import { useEffect, useState } from 'react'
import { ui, uiMessage } from '../../lib/uiLanguage'
import { watchRemoteRead } from '../../lib/watchRemoteRead'
import { groupEvents, overview, type GroupOverview } from './client'

export function useGroupTaskOverview(token: string, groupId: string) {
  const [state, setState] = useState<{ data?: GroupOverview; error: string }>({ error: '' })
  useEffect(() => {
    setState({ error: '' })
    return watchRemoteRead(() => overview(token, groupId), {
      events: [...groupEvents, `devwisp:workgroups.progress:${groupId}`],
      onValue: data => setState({ data, error: '' }),
      onError: reason => setState(current => ({ ...current, error: reason instanceof Error ? uiMessage(reason.message) : ui('加载失败') })),
    })
  }, [token, groupId])
  return state
}
