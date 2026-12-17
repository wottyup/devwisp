import { useEffect, useState } from 'react'
import { request } from '../../lib/devwispClient'
import { ui, uiMessage } from '../../lib/uiLanguage'
import { createId } from '../../lib/createId'
import type { Member } from './client'
import './AgentConnections.css'

interface Provider {
  providerId: string
  revision: number
  name: string
  endpoint: string
  enabled: boolean
  allowedCapabilities: string[]
  resourceScope: Record<string, string[] | '*'>
  probe?: { status: string; message?: string }
  manifest?: { capabilities: string[]; name: string }
}

export function AgentConnections({ token, disabled, onAdd, addLabel, description, credentialHint }: {
  token: string; disabled: boolean; onAdd: (member: Member) => void; addLabel?: string; description?: string; credentialHint?: string
}) {
  const [providers, setProviders] = useState<Provider[]>([])
  const [editing, setEditing] = useState<Provider | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [secret, setSecret] = useState('')
  const [capabilities, setCapabilities] = useState('')
  const [resources, setResources] = useState('*')
  const [machines, setMachines] = useState('*')
  const [projects, setProjects] = useState('*')
  const [containers, setContainers] = useState('*')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const base = '/api/v1/agent-providers'
  const split = (value: string) => [...new Set(value.split(/[,，\s]+/).filter(Boolean))]

  useEffect(() => {
    let active = true
    void request<Provider[]>(token, base).then(value => {
      if (!Array.isArray(value)) throw new Error(ui('Agent 连接列表无效'))
      if (active) setProviders(value)
    })
      .catch(reason => { if (active) setError(uiMessage(reason.message)) })
    return () => { active = false }
  }, [token])

  async function perform(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      const value = await request<Provider[]>(token, base)
      if (!Array.isArray(value)) throw new Error(ui('Agent 连接列表无效'))
      setProviders(value)
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('连接操作失败'))
    } finally { setBusy(false) }
  }

  function edit(provider: Provider | null) {
    setEditing(provider)
    setName(provider?.name ?? '')
    setEndpoint(provider?.endpoint ?? '')
    setSecret('')
    setCapabilities(provider?.allowedCapabilities.join(', ') ?? '')
    const scope = provider?.resourceScope.resourceIds
    const display = (value: string[] | '*' | undefined) => value === '*' ? '*' : value?.join(', ') ?? (provider ? '' : '*')
    setResources(display(scope))
    setMachines(display(provider?.resourceScope.machineIds))
    setProjects(display(provider?.resourceScope.projects))
    setContainers(display(provider?.resourceScope.containers))
    setShowForm(true)
  }

  async function save() {
    if (!name.trim() || !endpoint.trim() || (!editing && !secret) || !split(capabilities).length) return
    await perform(async () => {
      const scope = resources.trim() === '*' ? '*' : split(resources)
      const parse = (value: string) => value.trim() === '*' ? '*' : split(value)
      await request(token, editing ? `${base}/${editing.providerId}` : base, {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({ name: name.trim(), endpoint: endpoint.trim(), ...(secret ? { token: secret } : {}),
          ...(editing ? { revision: editing.revision } : {}), allowedCapabilities: split(capabilities),
          resourceScope: { ...editing?.resourceScope, machineIds: parse(machines), projects: parse(projects), containers: parse(containers), resourceIds: scope } }),
      })
      setSecret('')
      setShowForm(false)
    })
  }

  return <section className="wg-agents" aria-label={ui('外部 Agent')}>
    <div className="wg-agents__heading"><strong>{ui('外部 Agent')}</strong>
      <button type="button" className="wg-button" disabled={disabled || busy} onClick={() => edit(null)}>{ui('添加连接')}</button>
    </div>
    {!providers.length && !showForm && <p>{description || ui('连接自己的 Agent，作为执行成员接收任务并交付结果。')}</p>}
    {providers.map(provider => <div className="wg-agents__connection" key={provider.providerId}>
      <div><strong>{provider.name}</strong><small>{provider.endpoint}</small>
        <small role="status">{!provider.enabled ? ui('已禁用') : provider.probe?.status === 'ready' ? ui('探测通过') : provider.probe?.message ?? ui('尚未探测')}</small>
        {!!provider.manifest?.capabilities.length && <small>{provider.manifest.capabilities.join(' · ')}</small>}
      </div>
      <div className="wg-agents__actions">
        <button type="button" className="wg-button" disabled={disabled || busy || !provider.enabled || provider.probe?.status !== 'ready'
          || !provider.allowedCapabilities.some(cap => provider.manifest?.capabilities.includes(cap) && !cap.startsWith('project.'))}
          onClick={() => onAdd({ memberId: createId(), kind: 'external_agent', providerId: provider.providerId,
            name: provider.name, engine: 'external-agent', cwd: '', resourceIds: [],
            capabilities: provider.allowedCapabilities.filter(cap => provider.manifest?.capabilities.includes(cap) && !cap.startsWith('project.')) })}>{addLabel || ui('添加成员')}</button>
        <button type="button" className="wg-button" disabled={disabled || busy}
          onClick={() => void perform(() => request(token, `${base}/${provider.providerId}/probe`, { method: 'POST' }))}>{ui('探测')}</button>
        <button type="button" className="wg-button" disabled={disabled || busy} onClick={() => edit(provider)}>{ui('编辑')}</button>
        <button type="button" className="wg-button" disabled={disabled || busy} onClick={() => void perform(() => request(token, `${base}/${provider.providerId}`, {
          method: 'PATCH', body: JSON.stringify({ revision: provider.revision, enabled: !provider.enabled }),
        }))}>{ui(provider.enabled ? '禁用' : '启用')}</button>
      </div>
    </div>)}
    {showForm && <div className="wg-agents__form">
      <label>{ui('连接名称')}<input value={name} maxLength={80} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <label>{ui('Agent 地址')}<input type="url" placeholder="http://127.0.0.1:3012/agent/v1" value={endpoint} disabled={busy} onChange={event => setEndpoint(event.target.value)} /></label>
      <label>{ui(editing ? '新访问令牌（留空保留）' : '访问令牌')}<input type="password" autoComplete="new-password" value={secret} disabled={busy} onChange={event => setSecret(event.target.value)} /></label>
      <label>{ui('允许的能力（逗号分隔）')}<input placeholder="content.manage, github.resources.import" value={capabilities} disabled={busy} onChange={event => setCapabilities(event.target.value)} /></label>
      <label>{ui('允许的资源 ID（* 表示全部）')}<input value={resources} disabled={busy} onChange={event => setResources(event.target.value)} /></label>
      <details><summary>{ui('项目、机器与容器授权')}</summary><div className="wg-agents__form">
        <label>{ui('允许的项目 ID（* 表示全部）')}<input value={projects} disabled={busy} onChange={event => setProjects(event.target.value)} /></label>
        <label>{ui('允许的机器 ID（* 表示全部）')}<input value={machines} disabled={busy} onChange={event => setMachines(event.target.value)} /></label>
        <label>{ui('允许的容器资源 ID（* 表示全部）')}<input value={containers} disabled={busy} onChange={event => setContainers(event.target.value)} /></label>
      </div></details>
      <p>{credentialHint || ui('令牌仅存于电脑端。保存后探测连接，再添加为群成员。')}</p>
      <div className="wg-agents__actions"><button type="button" className="wg-button" disabled={busy} onClick={() => { setShowForm(false); setSecret('') }}>{ui('取消')}</button>
        <button type="button" className="wg-button wg-primary" disabled={disabled || busy || !name.trim() || !endpoint.trim() || (!editing && !secret) || !split(capabilities).length}
          onClick={() => void save()}>{ui(busy ? '正在保存…' : '保存连接')}</button></div>
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>
}
