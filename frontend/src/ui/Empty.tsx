import type { ReactNode } from 'react'

export default function Empty({ children = 'Записей пока нет' }: { children?: ReactNode }) {
  return <div className="empty">{children}</div>
}
