export type Role = 'admin' | 'manager' | 'lawyer'
export type MatterStatus = 'new' | 'in_progress' | 'waiting' | 'closed' | 'cancelled'
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'cancelled'
export interface Employee {
  id: string
  full_name: string
  role: Role
  is_active: boolean
  email?: string
  phone?: string | null
  version?: number
  created_at?: string
}
export interface Contact {
  id?: string
  kind: 'phone' | 'email'
  value: string
  contact_person?: string
  position?: string
  is_primary?: boolean
}
export interface Client {
  id: string
  version: number
  type: 'individual' | 'legal_entity'
  display_name: string
  responsible_id: string
  created_by: string
  created_at: string
  inn?: string | null
  kpp?: string | null
  ogrn?: string | null
  legal_address?: string | null
  note?: string | null
  contacts: Contact[]
}
export interface Matter {
  id: string
  number: string
  version: number
  client_id: string
  subject: string
  description: string
  responsible_id: string
  status: MatterStatus
  due_date: string | null
  created_at: string
  waiting_reason: string | null
}
export interface Task {
  id: string
  version: number
  matter_id: string
  title: string
  description: string | null
  assignee_id: string
  due_at: string
  status: TaskStatus
  overdue: boolean
  created_at: string
  created_by: string
}
export interface Attachment {
  id: string
  original_name: string
  size_bytes: number
  mime_type: string
}
export interface Comment {
  id: string
  body: string
  author_name: string
  created_at: string
  attachments: Attachment[]
}
export interface Activity {
  id: string
  actor_name: string
  entity_type: string
  action: string
  created_at: string
  changes: Record<string, unknown>
}
export interface Dashboard {
  active_matters: string
  overdue_tasks: string
  upcoming_tasks: string
}
export interface Snapshot {
  clients: Client[]
  matters: Matter[]
  tasks: Task[]
  employees: Employee[]
  dashboard: Dashboard
}

let token: string | null = null
let expired: (() => void) | undefined
export function setToken(value: string | null) {
  token = value
}
export function onSessionExpired(handler?: () => void) {
  expired = handler
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public reason?: string,
  ) {
    super(message)
  }
}
const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
const messages: Record<number, string> = {
  400: 'Проверьте введённые данные.',
  401: 'Сессия истекла. Войдите снова.',
  403: 'Недостаточно прав для этого действия.',
  404: 'Запись не найдена или больше недоступна.',
  409: 'Данные изменились или действие недопустимо. Обновите карточку и проверьте статус.',
  413: 'Файл превышает допустимый размер.',
  429: 'Слишком много попыток входа. Попробуйте позже.',
}
const details: Record<string, string> = {
  AI_NOT_CONFIGURED: 'ИИ пока не настроен. Добавьте API-ключ в настройках бэкенда.',
  AI_RATE_LIMIT: 'Подождите 30 секунд перед следующей сводкой.',
  AI_CONTEXT_TOO_LARGE: 'В обращении слишком много данных для краткой сводки.',
  AI_UNAVAILABLE: 'ИИ временно недоступен. Проверьте ключ, модель и баланс Selectel.',
  AI_TIMEOUT: 'ИИ не успел ответить. Попробуйте позже.',
  AI_INVALID_RESPONSE: 'ИИ вернул неполный ответ. Попробуйте позже.',

  'Complete or cancel open tasks first': 'Сначала завершите или отмените открытые задачи.',
  'Reason is required': 'Укажите причину ожидания или повторного открытия.',
  'Version conflict; refresh and retry':
    'Другой сотрудник изменил запись. Обновите карточку перед сохранением.',
  'Active work requires transfer_to': 'Выберите сотрудника для передачи текущей работы.',
  'Cannot deactivate the last active administrator': 'Нельзя отключить последнего администратора.',
  'Cannot demote the last active administrator': 'Нельзя изменить роль последнего администратора.',
  'Invalid contact phone': 'Проверьте номер телефона: от 7 до 15 цифр.',
  'Invalid contact email': 'Проверьте email в контактах.',
  'Duplicate contact': 'В списке есть одинаковые контакты.',
  'Reopen the matter first': 'Сначала откройте обращение повторно.',
  'Only PDF, PNG, JPEG, DOCX and XLSX are supported':
    'Можно загрузить PDF, PNG, JPEG, DOCX или XLSX.',
  'Malformed file': 'Не удалось прочитать формат файла.',
  'Attachment unavailable': 'Вложение недоступно. Загрузите файл заново.',
}
async function response(path: string, options: RequestInit = {}) {
  const requestToken = token
  const headers = new Headers(options.headers)
  if (requestToken) headers.set('Authorization', `Bearer ${requestToken}`)
  if (options.body && !(options.body instanceof FormData))
    headers.set('Content-Type', 'application/json')
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      ...options,
      headers,
      cache: 'no-store',
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError(0, 'Не удалось связаться с сервером. Проверьте подключение и запуск API.')
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    if (res.status === 401 && requestToken && requestToken === token) {
      token = null
      expired?.()
    }
    const message =
      path === '/auth/login' && res.status === 401
        ? 'Неверный email или пароль.'
        : details[data.message] ||
          messages[res.status] ||
          'Сервер не смог выполнить запрос. Попробуйте позже.'
    throw new ApiError(
      res.status,
      message,
      typeof data.message === 'string' ? data.message : undefined,
    )
  }
  return res
}
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await response(path, {
    method,
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return res.status === 204 ? (undefined as T) : res.json()
}
export async function all<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const rows: T[] = []
  for (let offset = 0; ; offset += 100) {
    const page = await api<T[]>(
      `${path}${path.includes('?') ? '&' : '?'}limit=100&offset=${offset}`,
      'GET',
      undefined,
      signal,
    )
    rows.push(...page)
    if (page.length < 100) return rows
  }
}
export async function loadSnapshot(signal?: AbortSignal): Promise<Snapshot> {
  const [clients, matters, tasks, employees, dashboard] = await Promise.all([
    all<Client>('/clients', signal),
    all<Matter>('/matters', signal),
    all<Task>('/tasks', signal),
    all<Employee>('/employees', signal),
    api<Dashboard>('/dashboard', 'GET', undefined, signal),
  ])
  return {
    clients: clients.map((c) => ({ ...c, contacts: c.contacts || [] })),
    matters,
    tasks,
    employees,
    dashboard,
  }
}
export async function upload(file: File): Promise<Attachment> {
  const data = new FormData()
  data.append('file', file)
  return (await response('/files', { method: 'POST', body: data })).json()
}
export async function download(file: Attachment) {
  const blob = await (await response(`/files/${file.id}`)).blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = file.original_name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
