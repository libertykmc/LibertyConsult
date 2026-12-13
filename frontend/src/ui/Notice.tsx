import type { ReactNode } from 'react'
import Button from './Button'
export default function Notice({
  children,
  onRetry,
}: {
  children: ReactNode
  onRetry?: () => void
}) {
  return (
    <div className="api-notice" role="alert">
      <span>{children}</span>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Обновить данные
        </Button>
      )}
    </div>
  )
}
