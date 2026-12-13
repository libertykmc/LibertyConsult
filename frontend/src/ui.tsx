export { default as Icon } from './ui/Icon'
export { default as Avatar } from './ui/Avatar'
export { default as Badge } from './ui/Badge'
export { default as Button } from './ui/Button'
export { default as Field } from './ui/Field'
export { default as Info } from './ui/Info'
export { default as PageHeader } from './ui/PageHeader'
export { default as Empty } from './ui/Empty'
export { default as Notice } from './ui/Notice'
export { default as Dialog } from './ui/Dialog'
export const roleName = {
  admin: 'Администратор',
  manager: 'Руководитель',
  lawyer: 'Юрист',
}
export const matterNames = {
  new: 'Новое',
  in_progress: 'В работе',
  waiting: 'Ожидает клиента',
  closed: 'Завершено',
  cancelled: 'Отменено',
}
export const taskNames = {
  todo: 'Новая',
  in_progress: 'В работе',
  done: 'Выполнена',
  cancelled: 'Отменена',
}
export const isOpenTask = (status: string) => status === 'todo' || status === 'in_progress'
export const isOpenMatter = (status: string) => !['closed', 'cancelled'].includes(status)
export function date(value?: string | null, withTime = false) {
  if (!value) return '—'
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(/^\d{4}-\d{2}-\d{2}$/.test(value) ? { timeZone: 'UTC' } : {}),
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(d)
}
export function localDateTime(value?: string) {
  if (!value) return ''
  const d = new Date(value)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
