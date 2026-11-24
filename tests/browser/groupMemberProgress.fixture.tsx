import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { CollaborationTask } from '../../src/lib/devwispClient'
import { GroupActivityPanel, GroupActivityProvider } from '../../src/components/GroupActivity'
import '../../src/styles.css'

const member = { name: 'DeepSeek 1', engine: 'deepseek-harness', threadId: 'deepseek:worker', model: '' }
const sample = (turnId = 'job-turn') => ({ id: 'group-a', title: '测试群', cwd: '/qa', status: 'running',
  members: { worker: member }, activeMemberThreads: { worker: member.threadId }, events: [],
  run: { version: 2, requestId: 'round', stage: 'developing', jobs: {}, turns: {
    'job:t2': { role: 'worker', id: turnId, status: 'running', member },
  } } }) as unknown as CollaborationTask

function Fixture() {
  const [task, setTask] = useState(sample)
  const [theme, setTheme] = useState('dark')
  useEffect(() => {
    Object.assign(window, {
      progressTheme: setTheme,
      progressStatus: (status: string) => setTask((task) => ({ ...task, status }) as CollaborationTask),
      progressTurn: (turnId: string) => setTask(sample(turnId)),
    })
  }, [])
  return <main className={`remote-shell remote-shell--theme-${theme}`} style={{ display: 'block', padding: 20, boxSizing: 'border-box' }}>
    <GroupActivityProvider task={task} token="fixture" visible onUnauthorized={() => { throw new Error('Unauthorized') }}>
      <GroupActivityPanel task={task} onOpenFile={() => {}} />
    </GroupActivityProvider>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
