import type { AiSummary } from './context'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  api,
  ApiError,
  loadSnapshot,
  onSessionExpired,
  setToken,
  type Employee,
  type Snapshot,
} from './api'
import { Context, type Editor, type Page } from './context'
import EditorForm from './forms'
import { Avatar, Button, Dialog, Empty, Field, Icon, isOpenTask, Notice, roleName } from './ui'
import PageView from './views'

const empty: Snapshot = {
  clients: [],
  matters: [],
  tasks: [],
  employees: [],
  dashboard: { active_matters: '0', overdue_tasks: '0', upcoming_tasks: '0' },
}
function Login({
  onLogin,
  message,
}: {
  onLogin: (email: string, password: string) => Promise<void>
  message: string
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  return (
    <div className="auth-shell">
      <div className="login-visual">
        <div className="login-brand">
          <span className="brand-mark">L</span>
          <span>LibertyConsult</span>
        </div>
        <div className="login-quote">
          <span className="eyebrow-light">УПРАВЛЕНИЕ ЮРИДИЧЕСКОЙ ПРАКТИКОЙ</span>
          <h1>
            Вся работа команды
            <br />в едином пространстве
          </h1>
          <p>Клиенты, обращения, задачи и сроки — под полным контролем.</p>
        </div>
        <div className="visual-grid">
          <div />
          <div />
          <div />
        </div>
      </div>
      <div className="login-panel">
        <form
          className="login-card"
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy) return
            const data = new FormData(e.currentTarget)
            setError('')
            setBusy(true)
            try {
              await onLogin(String(data.get('email')), String(data.get('password')))
            } catch (error) {
              setError((error as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <span className="eyebrow">ДОБРО ПОЖАЛОВАТЬ</span>
          <h2>Вход в систему</h2>
          <p className="muted">Введите данные вашей рабочей учётной записи</p>
          {(error || message) && <Notice>{error || message}</Notice>}
          <Field
            label="Электронная почта"
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="username"
            disabled={busy}
          />
          <Field
            label="Пароль"
            name="password"
            type="password"
            required
            maxLength={256}
            autoComplete="current-password"
            disabled={busy}
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Вход…' : 'Войти'} <Icon name="arrow" size={17} />
          </Button>
          <p className="login-help">Проблемы со входом? Обратитесь к администратору</p>
        </form>
      </div>
    </div>
  )
}
function Shell({
  page,
  navigate,
  user,
  overdue,
  onLogout,
  refreshing,
  onRefresh,
  children,
}: {
  page: Page
  navigate: (p: Page) => void
  user: Employee
  overdue: number
  onLogout: () => void
  refreshing: boolean
  onRefresh: () => void
  children: ReactNode
}) {
  const active =
    (
      {
        client: 'clients',
        matter: 'matters',
        task: 'tasks',
        employee: 'employees',
      } as Record<string, string>
    )[page.name] || page.name
  const items: Array<[Page['name'], string, string]> = [
    ['dashboard', 'Главная', 'home'],
    ['clients', 'Клиенты', 'clients'],
    ['matters', 'Обращения', 'cases'],
    ['tasks', 'Задачи', 'tasks'],
    ['employees', 'Сотрудники', 'employees'],
  ]
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="side-brand" onClick={() => navigate({ name: 'dashboard' })}>
          <span className="brand-mark">L</span>
          <span>LibertyConsult</span>
        </button>
        <nav>
          {items.map(([name, label, icon]) => (
            <button
              key={name}
              className={active === name ? 'active' : ''}
              onClick={() => navigate({ name } as Page)}
            >
              <Icon name={icon} />
              <span>{label}</span>
              {name === 'tasks' && overdue > 0 && <b>{overdue}</b>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="user-card" onClick={() => navigate({ name: 'profile' })}>
            <Avatar name={user.full_name} />
            <span>
              <strong>{user.full_name}</strong>
              <small>{roleName[user.role]}</small>
            </span>
            <Icon name="arrow" size={15} />
          </button>
          <button className="logout" onClick={onLogout} disabled={refreshing}>
            <Icon name="logout" />
            <span>Выйти</span>
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar-context">Юридическая компания «LibertyConsult»</div>
          <div className="top-actions">
            <Button variant="secondary" disabled={refreshing} onClick={onRefresh}>
              {refreshing ? 'Обновление…' : 'Обновить'}
            </Button>
            <span className="today">
              <Icon name="calendar" size={16} />
              {new Date().toLocaleDateString('ru-RU', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
            </span>
            <button
              className="top-avatar"
              aria-label="Мой профиль"
              onClick={() => navigate({ name: 'profile' })}
            >
              <Avatar name={user.full_name} />
            </button>
          </div>
        </header>
        <div className="content">{children}</div>
      </main>
    </div>
  )
}
function title(editor: Editor) {
  if (editor.kind === 'client') return editor.value ? 'Редактирование клиента' : 'Новый клиент'
  if (editor.kind === 'matter') return editor.value ? 'Редактирование обращения' : 'Новое обращение'
  if (editor.kind === 'task') return editor.value ? 'Редактирование задачи' : 'Новая задача'
  if (editor.kind === 'employee')
    return editor.value ? 'Редактирование сотрудника' : 'Новый сотрудник'
  if (editor.kind === 'deactivate') return 'Деактивация сотрудника'
  return 'Изменение статуса'
}
export default function App() {
  const [summaries, setSummaries] = useState<Record<string, AiSummary>>({})
  const [user, setUser] = useState<Employee | null>(null),
    [data, setData] = useState<Snapshot>(empty)
  const [page, setPage] = useState<Page>({ name: 'dashboard' }),
    [editor, setEditor] = useState<Editor | null>(null)
  const [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false),
    [loaded, setLoaded] = useState(false),
    [conflict, setConflict] = useState(false)
  const [editorKey, setEditorKey] = useState(0),
    [expires, setExpires] = useState(0)
  const busyRef = useRef(false),
    epoch = useRef(0),
    abort = useRef<AbortController | null>(null),
    latest = useRef(data)
  const clear = useCallback((reason = '') => {
    epoch.current++
    abort.current?.abort()
    setToken(null)
    setUser(null)
    setSummaries({})
    setData(empty)
    latest.current = empty
    setEditor(null)
    setPage({ name: 'dashboard' })
    setLoaded(false)
    setRefreshing(false)
    setError('')
    setMessage(reason)
    setExpires(0)
  }, [])
  useEffect(() => {
    onSessionExpired(() => clear('Сессия завершена. Войдите снова.'))
    return () => {
      onSessionExpired()
      abort.current?.abort()
      setToken(null)
    }
  }, [clear])
  useEffect(() => {
    if (!expires) return
    let timer: ReturnType<typeof setTimeout>
    const check = () => {
      const remaining = expires - Date.now()
      if (remaining <= 0) clear('Срок сессии истёк. Войдите снова.')
      else timer = setTimeout(check, Math.min(remaining, 2147483647))
    }
    check()
    return () => clearTimeout(timer)
  }, [expires, clear])
  const refresh = useCallback(async () => {
    const current = epoch.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setRefreshing(true)
    try {
      const [snapshot, me] = await Promise.all([
        loadSnapshot(controller.signal),
        api<Employee>('/auth/me', 'GET', undefined, controller.signal),
      ])
      if (current === epoch.current && !controller.signal.aborted) {
        latest.current = snapshot
        setData(snapshot)
        setSummaries((saved) =>
          Object.fromEntries(
            Object.entries(saved).filter(([id]) => snapshot.matters.some((m) => m.id === id)),
          ),
        )
        setUser(me)
        setLoaded(true)
      }
    } catch (error) {
      if (!controller.signal.aborted && current === epoch.current) throw error
    } finally {
      if (abort.current === controller) setRefreshing(false)
    }
  }, [])
  useEffect(() => {
    if (user?.id) void refresh().catch((e) => setError(e.message))
  }, [user?.id, refresh])
  const navigate = (next: Page) => {
    if (!busyRef.current) setPage(next)
  }
  const edit = (next: Editor) => {
    if (busyRef.current) return
    setError('')
    setConflict(false)
    setEditorKey((v) => v + 1)
    setEditor(next)
  }
  const mutate = async <T,>(
    action: () => Promise<T>,
    after?: (value: T) => void,
    refreshAfter = true,
  ): Promise<boolean> => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError('')
    const current = epoch.current
    try {
      const result = await action()
      if (current !== epoch.current) return false
      setEditor(null)
      setConflict(false)
      if (refreshAfter)
        try {
          await refresh()
        } catch (e) {
          if (current === epoch.current)
            setError(`Изменения сохранены, но не удалось обновить список. ${(e as Error).message}`)
        }
      if (current === epoch.current) {
        busyRef.current = false
        after?.(result)
      }
      return true
    } catch (e) {
      if (current === epoch.current) {
        setError((e as Error).message)
        if (e instanceof ApiError && e.status === 409) {
          if (e.reason === 'Version conflict; refresh and retry') setConflict(true)
          await refresh().catch(() => {})
        }
      }
      return false
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const reloadEditor = async () => {
    try {
      await refresh()
      if (!editor) return
      let next = editor
      if (editor.value) {
        const id = editor.value.id
        const rows =
          editor.kind === 'client'
            ? latest.current.clients
            : editor.kind === 'matter' || editor.kind === 'matterStatus'
              ? latest.current.matters
              : editor.kind === 'task' || editor.kind === 'taskStatus'
                ? latest.current.tasks
                : latest.current.employees
        const row = rows.find((row) => row.id === id)
        if (!row) {
          setEditor(null)
          setError('Запись больше недоступна.')
          return
        }
        next = { ...editor, value: row } as Editor
      }
      setEditor(next)
      setEditorKey((v) => v + 1)
      setConflict(false)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  if (!user)
    return (
      <Login
        message={message}
        onLogin={async (email, password) => {
          const result = await api<{
            token: string
            user: Employee
            expires_at: string
          }>('/auth/login', 'POST', { email, password })
          epoch.current++
          setSummaries({})
          setToken(result.token)
          setMessage('')
          setError('')
          setLoaded(false)
          setUser(result.user)
          setExpires(new Date(result.expires_at).getTime())
        }}
      />
    )
  const summaryEpoch = epoch.current
  const ctx = {
    summaries,
    saveSummary: (id: string, value: AiSummary) => {
      if (epoch.current !== summaryEpoch) return
      if (!latest.current.matters.some((m) => m.id === id)) return
      setSummaries((saved) => ({ ...saved, [id]: value }))
    },
    user,
    data,
    busy,
    navigate,
    edit,
    refresh,
    mutate,
    employee: (id: string) =>
      data.employees.find((e) => e.id === id)?.full_name ||
      (id === user.id ? user.full_name : 'Сотрудник'),
    client: (id: string) => data.clients.find((c) => c.id === id)?.display_name || 'Клиент',
    manage: (matter: { responsible_id: string }) =>
      user.role !== 'lawyer' || matter.responsible_id === user.id,
  }
  return (
    <Context.Provider value={ctx}>
      <Shell
        page={page}
        navigate={navigate}
        user={user}
        overdue={data.tasks.filter((t) => t.overdue && isOpenTask(t.status)).length}
        refreshing={refreshing || busy}
        onRefresh={() => {
          setError('')
          void refresh().catch((e) => setError(e.message))
        }}
        onLogout={() => {
          void mutate(
            () => api('/auth/logout', 'POST'),
            () => clear(),
            false,
          )
        }}
      >
        {error && !editor && (
          <Notice
            onRetry={() => {
              setError('')
              void refresh().catch((e) => setError(e.message))
            }}
          >
            {error}
          </Notice>
        )}
        {!loaded ? (
          <Empty>
            {refreshing ? 'Загрузка данных…' : 'Не удалось загрузить данные. Нажмите «Обновить».'}
          </Empty>
        ) : (
          <div key={'id' in page ? `${page.name}:${page.id}` : page.name}>
            <PageView page={page} />
          </div>
        )}
        {editor && (
          <Dialog
            title={title(editor)}
            busy={busy}
            onClose={() => {
              if (!busyRef.current) {
                setEditor(null)
                setError('')
                setConflict(false)
              }
            }}
          >
            {error && <Notice>{error}</Notice>}
            {conflict && (
              <div className="conflict-actions">
                <p>
                  Форма содержит старую версию. Можно закрыть её или загрузить актуальные данные;
                  введённые изменения формы будут сброшены.
                </p>
                <Button
                  variant="secondary"
                  disabled={refreshing}
                  onClick={() => void reloadEditor()}
                >
                  Загрузить актуальные данные
                </Button>
              </div>
            )}
            <EditorForm key={editorKey} editor={editor} disabled={conflict} />
          </Dialog>
        )}
      </Shell>
    </Context.Provider>
  )
}
