import { useEffect, useState } from 'react'
import { watchRemoteRead } from '../../lib/watchRemoteRead'
import { groupEvents, overview, type Round } from './client'

export function useGroupComposerQueue(token: string, groupId: string) {
  const [rounds, setRounds] = useState<Round[]>([])
  useEffect(() => {
    setRounds([])
    return watchRemoteRead(() => overview(token, groupId), {
      events: [...groupEvents, `devwisp:workgroups.progress:${groupId}`],
      onValue: value => setRounds(value.requirements),
      onError: () => {},
    })
  }, [token, groupId])
  return rounds
}
