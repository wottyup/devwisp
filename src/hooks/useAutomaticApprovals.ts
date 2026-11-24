import { useEffect, useMemo, useRef, useState } from 'react'
import type { ApprovalRequest } from './useDevWisp'
import type { ClaudePermissionRequest } from '../lib/devwispClient'
import { useApprovalTypeGrants } from './useApprovalTypeGrants'
import { approvalTypeSnapshot, automaticApprovalKeys, claimAutomaticApproval, claimAutomaticApprovalWithoutLocks, codexApprovalAttemptKey, parseApprovalTypeGrants, permissionApprovalAttemptKey, pruneApprovalAttempts } from '../lib/approvalTypeMemory'

interface Controller {
  connection: string
  approvals: ApprovalRequest[]
  claudePermissions: ClaudePermissionRequest[]
  respondToApproval: (response: 'accept', remember: undefined, requestId: string | number) => boolean
  respondToClaudePermission: (allow: boolean, permissionId: string) => Promise<boolean>
}

export function useAutomaticApprovals(enabled: boolean, remote: Controller) {
  const grants = useApprovalTypeGrants()
  const { connection, approvals, claudePermissions, respondToApproval, respondToClaudePermission } = remote
  const eligible = useMemo(() => enabled ? automaticApprovalKeys(approvals, claudePermissions, grants) : new Set<string>(), [enabled, approvals, claudePermissions, grants])
  const [failures, setFailures] = useState<Set<string>>(() => new Set())
  // Compute visibility in the same render that receives a request, before
  // either automatic dispatch or the global dialog's showModal effect runs.
  const pending = useMemo(() => new Set([...eligible].filter((key) => !failures.has(key))), [eligible, failures])
  const latest = useRef({ enabled, remote, eligible })
  latest.current = { enabled, remote, eligible }
  const watched = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; started: boolean; failed: boolean }>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    const current = watched.current
    return () => { mounted.current = false; for (const entry of current.values()) clearTimeout(entry.timer); current.clear() }
  }, [])
  useEffect(() => {
    const live = new Set([...approvals.map(codexApprovalAttemptKey), ...claudePermissions.map(permissionApprovalAttemptKey)])
    setFailures((previous) => [...previous].some((key) => !live.has(key)) ? new Set([...previous].filter((key) => live.has(key))) : previous)
    for (const [key, entry] of watched.current) if (!eligible.has(key)) {
      clearTimeout(entry.timer); watched.current.delete(key)
    }
    if (!enabled) return
    pruneApprovalAttempts(live)
    const failed = (key: string) => {
      if (!mounted.current || !latest.current.eligible.has(key)) return
      const entry = watched.current.get(key)
      if (entry) { clearTimeout(entry.timer); entry.failed = true }
      setFailures((previous) => previous.has(key) ? previous : new Set([...previous, key]))
    }
    const dispatch = (key: string, ready: () => boolean, respond: () => boolean | Promise<boolean>) => {
      if (!eligible.has(key) || failures.has(key)) return
      let entry = watched.current.get(key)
      if (!entry) {
        // A competing tab may own the claim. Wait for server resolution, but
        // always return an unresolved or failed request to manual handling.
        entry = { timer: setTimeout(() => failed(key), 10000), started: false, failed: false }
        watched.current.set(key, entry)
      }
      if (!ready() || entry.started) return
      entry.started = true
      // Claims can finish after another request arrives. Read the latest
      // controller instead of cancelling a valid claim on every queue update.
      const stillAllowed = () => mounted.current && watched.current.get(key) === entry && !entry.failed
        && latest.current.enabled && ready() && latest.current.eligible.has(key)
        && automaticApprovalKeys(latest.current.remote.approvals, latest.current.remote.claudePermissions,
          parseApprovalTypeGrants(approvalTypeSnapshot())).has(key)
      const fail = () => { if (watched.current.get(key) === entry) failed(key) }
      const send = () => {
        try { void Promise.resolve(respond()).then((sent) => { if (!sent) fail() }).catch(fail) }
        catch { fail() }
      }
      const attempt = () => {
        if (stillAllowed() && claimAutomaticApproval(key)) send()
      }
      // Serialize the claim across tabs. The short shared claim then covers
      // the time between releasing the lock and receiving server resolution.
      // Queue this short claim so a stale mount's lock cannot cause the live
      // mount to miss its only dispatch opportunity (React Strict Mode).
      if (navigator.locks) void navigator.locks.request(`devwisp:approval:${key}`, {}, () => attempt()).catch(fail)
      else void Promise.resolve().then(() => stillAllowed() && claimAutomaticApprovalWithoutLocks(key))
        .then((claimed) => { if (claimed && stillAllowed()) send() }).catch(fail)
    }
    for (const request of approvals) {
      dispatch(codexApprovalAttemptKey(request), () => latest.current.remote.connection === 'connected',
        () => latest.current.remote.respondToApproval('accept', undefined, request.requestId))
    }
    for (const request of claudePermissions) {
      dispatch(permissionApprovalAttemptKey(request), () => true,
        () => latest.current.remote.respondToClaudePermission(true, request.permissionId))
    }
  }, [enabled, connection, approvals, claudePermissions, eligible, failures, respondToApproval, respondToClaudePermission])
  return { automaticApprovalPending: pending, automaticApprovalFailures: failures }
}
