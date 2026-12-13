import type { ReactNode } from 'react'

export default function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="info-item">
      <span>{label}</span>
      <strong>{children || '—'}</strong>
    </div>
  )
}
