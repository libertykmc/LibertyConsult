import type { ReactNode } from 'react'
import Icon from './Icon'
export default function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
}) {
  return (
    <>
      <div className="breadcrumbs">
        LibertyConsult <Icon name="arrow" size={12} />
        <span>{title}</span>
      </div>
      <div className="page-header">
        <div>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
      </div>
    </>
  )
}
