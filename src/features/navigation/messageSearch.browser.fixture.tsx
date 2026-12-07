/** Explicit simulated history. Uses real HTTP + module router, never a native engine or production API. */
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CommandPalette } from './CommandPalette'
import { NavigationRegistry, type MessageNavigationTarget, type NavigationContext } from './navigation'
import { MessageSearchClient, messageNavigator, messageSearchProvider, type MessageWindow } from './messageSearch'
import { setUiLanguage } from '../../lib/uiLanguage'
import '../../styles.css'

type RenderWindow = Omit<MessageWindow, 'messages'> & { messages: { id: string; revision: string; original: string; translation: string | null }[] }
const empty = [] as const

function Fixture() {
  const [open, setOpen] = useState(false), [machine, setMachine] = useState('machine-a'), [theme, setTheme] = useState('dark')
  const [revealed, setRevealed] = useState<{ target: MessageNavigationTarget; window: RenderWindow } | null>(null)
  const context: NavigationContext = { connectionId: `connection-${machine}`, machineId: machine, machineLabel: machine, cwd: '/project' }
  const active = useRef(context); active.current = context
  const authorized = useRef(true), revealCount = useRef(0)
  const [client] = useState(() => new MessageSearchClient({ headers: () => ({ Authorization: authorized.current ? 'Bearer simulated-only' : 'invalid', 'X-Fixture-Machine': active.current.machineId! }) }))
  const [registry] = useState(() => { const registry = new NavigationRegistry(); registry.registerProvider(messageSearchProvider(client)); return registry })
  const [navigate] = useState(() => messageNavigator(client, {
    current: () => active.current,
    async loadAround(target, signal) {
      const params = new URLSearchParams({ source: target.sourceId, thread: target.threadId, message: target.messageId })
      if (target.branchId) params.set('branch', target.branchId)
      const response = await fetch(`/api/fixture/window?${params}`, { signal, headers: { Authorization: authorized.current ? 'Bearer simulated-only' : 'invalid', 'X-Fixture-Machine': active.current.machineId! } })
      if (!response.ok) throw new Error(`History window failed (${response.status})`)
      return response.json()
    },
    async reveal(target, window) { revealCount.current++; setRevealed({ target, window: window as RenderWindow }) },
  }))
  Object.assign(window, { s2MessageQa: { setMachine, setTheme, setUiLanguage, setAuthorized: (value: boolean) => { authorized.current = value }, revealCount: () => revealCount.current } })
  return <div className={`remote-shell remote-shell--theme-${theme}`} style={{ display: 'block', padding: 16, '--custom-theme-surface': '#ece9df', '--custom-theme-control': '#dfdacd', '--custom-theme-border': '#b9ae91', '--custom-theme-text-color': '#393c32' } as React.CSSProperties}>
    <p>Explicit simulated S2 HTTP module fixture</p><button onClick={() => setOpen(true)}>Open search fixture</button>
    <CommandPalette open={open} onClose={() => setOpen(false)} context={context} threads={empty} commands={empty} registry={registry} navigate={navigate} />
    {revealed ? <article data-testid="revealed" data-machine={revealed.target.machineId} data-source={revealed.target.sourceId} data-thread={revealed.target.threadId} data-message={revealed.target.messageId} data-variant={revealed.target.variant}>
      {revealed.window.messages.map((message) => <p key={message.id} data-message-id={message.id} data-current={message.id === revealed.target.messageId}>{revealed.target.variant === 'translation' ? message.translation ?? message.original : message.original}</p>)}
    </article> : null}
  </div>
}

createRoot(document.getElementById('root')!).render(<Fixture />)
