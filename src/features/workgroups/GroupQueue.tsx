import { useEffect, useId, useRef, useState } from 'react'
import { ChevronRight, Pencil } from '../../components/common/Icons'
import { ComposerQueueCopy } from '../../components/ComposerQueue'
import { ui, uiFormat, useUiLanguage } from '../../lib/uiLanguage'
import { control, refreshGroups, type Round } from './client'
import { QueuedRoundActions } from './QueuedMessageEditor'
import './GroupQueue.css'

interface GroupQueueProps {
  rounds: Round[]
  compact?: boolean
  token: string
  onEdit?: (round: Round) => void
}

export function GroupQueue({ rounds, token, compact, onEdit }: GroupQueueProps) {
  useUiLanguage()
  const [expanded, setExpanded] = useState(!compact)
  useEffect(() => setExpanded(!compact), [compact])
  const listId = useId()
  const retainedRounds = useRef(new Map<string, Round>())
  const retained = new Map(retainedRounds.current)
  for (const round of rounds) {
    if (round.status === 'queued' || retained.has(round.id)) retained.set(round.id, round)
  }
  retainedRounds.current = retained

  const queued = rounds.filter(round => round.status === 'queued')
  const positions = new Map(queued.map((round, index) => [round.id, index + 1]))
  const orderedRounds = [...queued, ...[...retained.values()].filter(round => !positions.has(round.id))]
  return <section className={`wg-queue composer-queue${expanded ? '' : ' composer-queue--collapsed'}`} data-empty={queued.length === 0} aria-label={ui('已排队')}>
    {queued.length > 0 && <header className="wg-queue__header">
      <button type="button" className="wg-queue__toggle composer-queue__heading" aria-controls={listId}
        aria-expanded={expanded} aria-label={ui('展开或收起排队消息')}
        onClick={() => setExpanded(value => !value)}>
        <ChevronRight className={expanded ? 'wg-queue__chevron wg-queue__chevron--expanded' : 'wg-queue__chevron'} size={15} aria-hidden="true" />
        <span className="wg-queue__title">{ui('已排队')}<strong>{uiFormat('{0} 条消息', queued.length)}</strong></span>
        <small>{ui(expanded ? '收起' : '展开')}</small>
      </button>
    </header>}
    <ol id={listId} className="wg-queue__list composer-queue__list" hidden={!expanded || queued.length === 0}>
      {orderedRounds.map(round => {
        const position = positions.get(round.id)
        return <li className="wg-queue__entry" data-queued={position !== undefined} hidden={position === undefined} key={round.id}>
          <span className="wg-queue__position" aria-hidden="true">{position ?? ''}</span>
          <QueuedItem token={token} round={round} onEdit={onEdit} />
        </li>
      })}
    </ol>
  </section>
}

function QueuedItem({ token, round, onEdit }: { token: string; round: Round; onEdit?: (round: Round) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function cancel() {
    setBusy(true)
    setError('')
    try { await control(token, round, 'stop'); refreshGroups() }
    catch (reason) { setError(reason instanceof Error ? reason.message : ui('操作失败')) }
    finally { setBusy(false) }
  }
  return <div className="wg-queue__message" data-round-id={round.id}>
    <ComposerQueueCopy summary={round.text || round.attachments?.map(item => item.name).join('、') || ''}
      detail={round.text && round.attachments?.length ? round.attachments.map(item => item.name).join('、') : undefined} />
    <div className="wg-actions">{onEdit && round.status === 'queued'
      ? <button type="button" className="wg-queued-edit-trigger" onClick={() => onEdit(round)}><Pencil size={13} />{ui('编辑排队消息')}</button>
      : <QueuedRoundActions token={token} round={round} />}
      {round.status === 'queued' && <button type="button" disabled={busy} onClick={() => void cancel()}>{ui('取消')}</button>}
      {error && <span role="alert">{error}</span>}</div>
  </div>
}
