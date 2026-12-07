import { AlertTriangle } from './common/Icons'
import type { ReactNode } from 'react'

/** Presentation only: every adapter retains ownership of its decision protocol. */
export function ApprovalCard({ title, children }: { title: ReactNode; children: ReactNode }) {
  return <div className="approval-card" role="alert">
    <div className="approval-card__heading"><AlertTriangle size={17} /><strong>{title}</strong></div>
    {children}
  </div>
}
