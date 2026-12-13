import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  all,
  api,
  download,
  upload,
  type Activity,
  type Attachment,
  type Comment,
  type Employee,
  type Matter,
  type MatterStatus,
  type Task,
  type TaskStatus,
} from './api'
import MatterSummary from './ui/MatterSummary'
import { useCrm, type Page } from './context'
import {
  Avatar,
  Badge,
  Button,
  date,
  Empty,
  Icon,
  Info,
  isOpenMatter,
  isOpenTask,
  matterNames,
  Notice,
  PageHeader,
  roleName,
  taskNames,
} from './ui'

function MatterTable({ rows }: { rows: Matter[] }) {
  const ctx = useCrm()
  return (
    <Table
      headers={['№', 'Клиент', 'Тема обращения', 'Ответственный', 'Статус', 'Срок']}
      empty="Обращений пока нет"
    >
      {rows.map((m) => (
        <tr key={m.id} onClick={() => ctx.navigate({ name: 'matter', id: m.id })}>
          <td>
            <button
              className="link case-number"
              onClick={() => ctx.navigate({ name: 'matter', id: m.id })}
            >
              #{m.number}
            </button>
          </td>
          <td>{ctx.client(m.client_id)}</td>
          <td>{m.subject}</td>
          <td>{ctx.employee(m.responsible_id)}</td>
          <td>
            <Badge value={matterNames[m.status]} />
          </td>
          <td>{date(m.due_date)}</td>
        </tr>
      ))}
    </Table>
  )
}
function TaskTable({ rows }: { rows: Task[] }) {
  const ctx = useCrm()
  return (
    <Table
      headers={['Задача', 'Обращение', 'Исполнитель', 'Срок', 'Статус']}
      empty="Задач пока нет"
    >
      {rows.map((t) => {
        const m = ctx.data.matters.find((m) => m.id === t.matter_id)
        return (
          <tr key={t.id} onClick={() => ctx.navigate({ name: 'task', id: t.id })}>
            <td>
              <button className="link" onClick={() => ctx.navigate({ name: 'task', id: t.id })}>
                {t.title}
              </button>
            </td>
            <td>{m ? `#${m.number} ${m.subject}` : '—'}</td>
            <td>{ctx.employee(t.assignee_id)}</td>
            <td className={t.overdue ? 'overdue-text' : ''}>{date(t.due_at, true)}</td>
            <td>
              <Badge value={taskNames[t.status]} />
              {t.overdue && <small className="overdue-label">Просрочена</small>}
            </td>
          </tr>
        )
      })}
    </Table>
  )
}
function Table({
  headers,
  children,
  empty,
}: {
  headers: string[]
  children: ReactNode[]
  empty?: string
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {!children.length && <Empty>{empty || 'Ничего не найдено'}</Empty>}
    </div>
  )
}
function Tabs({
  items,
  active,
  onChange,
}: {
  items: Array<[string, string]>
  active: string
  onChange: (key: string) => void
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([key, label]) => (
        <button role="tab" key={key} aria-selected={key === active} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  )
}
function Search({
  value,
  onChange,
  placeholder = 'Поиск…',
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <div className="search">
      <Icon name="search" />
      <input
        aria-label="Поиск"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
function Stat({
  label,
  value,
  icon,
  danger = false,
  note,
}: {
  label: string
  value: string | number
  icon: string
  danger?: boolean
  note: string
}) {
  return (
    <div className={`stat-card ${danger ? 'stat-danger' : ''}`}>
      <div className="stat-icon">
        <Icon name={icon} />
      </div>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{note}</small>
      </div>
    </div>
  )
}
function DashboardView() {
  const ctx = useCrm()
  const { data } = ctx
  const active = data.matters.filter((m) => isOpenMatter(m.status))
  const open = data.tasks
    .filter((t) => isOpenTask(t.status))
    .sort((a, b) => a.due_at.localeCompare(b.due_at))
  const today = new Date().toLocaleDateString('en-CA')
  return (
    <>
      <PageHeader
        title={`Добрый день, ${ctx.user.full_name.split(' ')[0]}!`}
        subtitle="Обзор доступных вам обращений и задач"
      />
      <div className="stats">
        <Stat
          label="Активные обращения"
          value={data.dashboard.active_matters}
          icon="cases"
          note="В работе и ожидании"
        />
        <Stat
          label="Просроченные задачи"
          value={data.dashboard.overdue_tasks}
          icon="alert"
          note="Требуют внимания"
          danger
        />
        <Stat
          label="Задачи на сегодня"
          value={
            open.filter((t) => new Date(t.due_at).toLocaleDateString('en-CA') === today).length
          }
          icon="tasks"
          note="Незавершённые задачи"
        />
        <Stat
          label="Ближайшие сроки"
          value={data.dashboard.upcoming_tasks}
          icon="calendar"
          note="В следующие 7 суток"
        />
      </div>
      <div className="dashboard-grid">
        <section className="panel cases-panel">
          <div className="panel-head">
            <div>
              <h2>Активные обращения</h2>
              <p>Текущая работа</p>
            </div>
            <button className="text-link" onClick={() => ctx.navigate({ name: 'matters' })}>
              Все обращения
            </button>
          </div>
          <MatterTable rows={active.slice(0, 5)} />
        </section>
        <section className="panel deadlines">
          <div className="panel-head">
            <div>
              <h2>Ближайшие задачи</h2>
              <p>По сроку выполнения</p>
            </div>
          </div>
          <div className="deadline-list">
            {open.slice(0, 5).map((t) => (
              <button
                key={t.id}
                className="deadline-item"
                onClick={() => ctx.navigate({ name: 'task', id: t.id })}
              >
                <span className={`date-box ${t.overdue ? 'date-danger' : ''}`}>
                  <b>{new Date(t.due_at).getDate()}</b>
                  <small>
                    {new Date(t.due_at).toLocaleDateString('ru-RU', {
                      month: 'short',
                    })}
                  </small>
                </span>
                <span className="deadline-copy">
                  <strong>{t.title}</strong>
                  <small>{ctx.employee(t.assignee_id)}</small>
                  <span>{date(t.due_at, true)}</span>
                </span>
              </button>
            ))}
            {!open.length && <Empty>Нет открытых задач</Empty>}
          </div>
        </section>
      </div>
      <div className="dashboard-bottom">
        <section className="panel attention">
          <div className="panel-head">
            <div>
              <h2>Требуют внимания</h2>
              <p>Просроченные задачи</p>
            </div>
          </div>
          {open
            .filter((t) => t.overdue)
            .slice(0, 3)
            .map((t) => (
              <div className="attention-row" key={t.id}>
                <span className="alert-icon">
                  <Icon name="alert" />
                </span>
                <div>
                  <button className="link" onClick={() => ctx.navigate({ name: 'task', id: t.id })}>
                    {t.title}
                  </button>
                  <p>{ctx.employee(t.assignee_id)}</p>
                </div>
                <Badge value="Просрочена" />
              </div>
            ))}
          {!open.some((t) => t.overdue) && <Empty>Просроченных задач нет</Empty>}
        </section>
        <section className="panel team-load">
          <div className="panel-head">
            <div>
              <h2>{ctx.user.role === 'lawyer' ? 'Задачи участников' : 'Загрузка команды'}</h2>
              <p>Открытые задачи в доступных обращениях</p>
            </div>
          </div>
          {data.employees
            .filter((e) => e.is_active && open.some((t) => t.assignee_id === e.id))
            .map((e) => {
              const count = open.filter((t) => t.assignee_id === e.id).length
              return (
                <div key={e.id} className="load-row">
                  <Avatar name={e.full_name} />
                  <span>
                    <strong>{e.full_name}</strong>
                    <small>{count} задач</small>
                  </span>
                  <div className="progress">
                    <i
                      style={{
                        width: `${open.length ? (count / open.length) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <b>{count}</b>
                </div>
              )
            })}
          {!open.length && <Empty>Нет открытых задач</Empty>}
        </section>
      </div>
    </>
  )
}
function ClientsView() {
  const ctx = useCrm()
  const [q, setQ] = useState('')
  const query = q.toLowerCase()
  const digits = q.replace(/\D/g, '')
  const rows = ctx.data.clients.filter(
    (c) =>
      c.display_name.toLowerCase().includes(query) ||
      c.contacts.some(
        (contact) =>
          contact.value.toLowerCase().includes(query) ||
          (digits.length >= 3 &&
            contact.kind === 'phone' &&
            contact.value.replace(/\D/g, '').includes(digits)),
      ),
  )
  return (
    <>
      <PageHeader
        title="Клиенты"
        subtitle={`${ctx.data.clients.length} доступных клиентов`}
        action={
          <Button icon="plus" onClick={() => ctx.edit({ kind: 'client' })}>
            Добавить клиента
          </Button>
        }
      />
      <section className="panel list-panel">
        <div className="list-toolbar">
          <Search value={q} onChange={setQ} placeholder="Поиск по имени, телефону или email" />
          <span className="result-count">Найдено: {rows.length}</span>
        </div>
        <Table
          headers={[
            'Клиент',
            'Телефон',
            'Email',
            'Ответственный',
            'Активные обращения',
            'Добавлен',
          ]}
        >
          {rows.map((c) => (
            <tr key={c.id} onClick={() => ctx.navigate({ name: 'client', id: c.id })}>
              <td>
                <button className="link" onClick={() => ctx.navigate({ name: 'client', id: c.id })}>
                  {c.display_name}
                </button>
                <small className="cell-note">
                  {c.type === 'individual' ? 'Физическое лицо' : 'Юридическое лицо'}
                </small>
              </td>
              <td>
                {c.contacts.find((c) => c.kind === 'phone' && c.is_primary)?.value ||
                  c.contacts.find((c) => c.kind === 'phone')?.value ||
                  '—'}
              </td>
              <td>
                {c.contacts.find((c) => c.kind === 'email' && c.is_primary)?.value ||
                  c.contacts.find((c) => c.kind === 'email')?.value ||
                  '—'}
              </td>
              <td>{ctx.employee(c.responsible_id)}</td>
              <td>
                {
                  ctx.data.matters.filter((m) => m.client_id === c.id && isOpenMatter(m.status))
                    .length
                }
              </td>
              <td>{date(c.created_at)}</td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  )
}
function MattersView() {
  const ctx = useCrm()
  const [q, setQ] = useState(''),
    [status, setStatus] = useState('')
  const rows = ctx.data.matters.filter(
    (m) =>
      (!status || m.status === status) &&
      `${m.subject} ${m.number} ${ctx.client(m.client_id)}`.toLowerCase().includes(q.toLowerCase()),
  )
  return (
    <>
      <PageHeader
        title="Обращения"
        subtitle="Клиентские вопросы и ход работы"
        action={
          <Button icon="plus" onClick={() => ctx.edit({ kind: 'matter' })}>
            Новое обращение
          </Button>
        }
      />
      <section className="panel list-panel">
        <div className="list-toolbar">
          <Search value={q} onChange={setQ} placeholder="Клиент, тема или номер" />
          <select
            aria-label="Фильтр статуса"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Все статусы</option>
            {Object.entries(matterNames).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <MatterTable rows={rows} />
      </section>
    </>
  )
}
function TasksView() {
  const ctx = useCrm()
  const [q, setQ] = useState(''),
    [view, setView] = useState('all')
  const rows = ctx.data.tasks.filter(
    (t) =>
      t.title.toLowerCase().includes(q.toLowerCase()) &&
      (view === 'all' ||
        (view === 'current' && isOpenTask(t.status)) ||
        (view === 'overdue' && t.overdue) ||
        (view === 'mine' && t.assignee_id === ctx.user.id)),
  )
  const canCreate = ctx.data.matters.some((m) => isOpenMatter(m.status) && ctx.manage(m))
  return (
    <>
      <PageHeader
        title="Задачи"
        subtitle="Поручения, исполнители и сроки"
        action={
          canCreate && (
            <Button icon="plus" onClick={() => ctx.edit({ kind: 'task' })}>
              Новая задача
            </Button>
          )
        }
      />
      <section className="panel list-panel">
        <Tabs
          active={view}
          onChange={setView}
          items={[
            ['all', `Все (${ctx.data.tasks.length})`],
            ['current', `Текущие (${ctx.data.tasks.filter((t) => isOpenTask(t.status)).length})`],
            ['overdue', `Просроченные (${ctx.data.tasks.filter((t) => t.overdue).length})`],
            ['mine', 'Назначены мне'],
          ]}
        />
        <div className="list-toolbar">
          <Search value={q} onChange={setQ} placeholder="Название задачи" />
        </div>
        <TaskTable rows={rows} />
      </section>
    </>
  )
}
function ClientView({ id }: { id: string }) {
  const ctx = useCrm()
  const [tab, setTab] = useState('overview')
  const c = ctx.data.clients.find((c) => c.id === id)
  if (!c) return <Empty>Клиент не найден или больше недоступен.</Empty>
  const matters = ctx.data.matters.filter((m) => m.client_id === id),
    tasks = ctx.data.tasks.filter((t) => matters.some((m) => m.id === t.matter_id))
  const canEdit = ctx.user.role !== 'lawyer' || c.responsible_id === ctx.user.id
  return (
    <>
      <PageHeader
        title={c.display_name}
        subtitle={c.type === 'individual' ? 'Физическое лицо' : 'Юридическое лицо'}
        action={
          <div className="action-row">
            {canEdit && (
              <Button
                variant="secondary"
                icon="edit"
                onClick={() => ctx.edit({ kind: 'client', value: c })}
              >
                Редактировать
              </Button>
            )}
            {matters.some((m) => isOpenMatter(m.status) && ctx.manage(m)) && (
              <Button variant="secondary" onClick={() => ctx.edit({ kind: 'task', clientId: id })}>
                Новая задача
              </Button>
            )}
            <Button icon="plus" onClick={() => ctx.edit({ kind: 'matter', clientId: id })}>
              Новое обращение
            </Button>
          </div>
        }
      />
      <section className="panel detail-hero">
        <div className="client-identity">
          <span className="entity-avatar large">
            {c.type === 'individual' ? c.display_name[0] : 'Ю'}
          </span>
          <div>
            <h2>{c.display_name}</h2>
            <p>{c.note || 'Дополнительная информация не указана'}</p>
          </div>
        </div>
        <div className="contact-grid">
          <Info label="Ответственный">{ctx.employee(c.responsible_id)}</Info>
          <Info label="Дата добавления">{date(c.created_at)}</Info>
          {c.contacts.map((contact, i) => (
            <Info
              key={contact.id || i}
              label={`${contact.kind === 'phone' ? 'Телефон' : 'Email'}${
                contact.is_primary ? ' · основной' : ''
              }`}
            >
              <span>
                {contact.value}
                {contact.contact_person && (
                  <small className="cell-note">
                    {contact.contact_person}
                    {contact.position ? ` · ${contact.position}` : ''}
                  </small>
                )}
              </span>
            </Info>
          ))}
          {c.inn && <Info label="ИНН">{c.inn}</Info>}
          {c.kpp && <Info label="КПП">{c.kpp}</Info>}
          {c.ogrn && <Info label="ОГРН">{c.ogrn}</Info>}
          {c.legal_address && <Info label="Юридический адрес">{c.legal_address}</Info>}
        </div>
      </section>
      <section className="panel tab-panel">
        <Tabs
          active={tab}
          onChange={setTab}
          items={[
            ['overview', 'Обзор'],
            ['matters', `Обращения (${matters.length})`],
            ['tasks', `Задачи (${tasks.length})`],
          ]}
        />
        {tab === 'overview' && (
          <div className="tab-content">
            <div className="summary-cards">
              <div>
                <span>Активные обращения</span>
                <b>{matters.filter((m) => isOpenMatter(m.status)).length}</b>
              </div>
              <div>
                <span>Текущие задачи</span>
                <b>{tasks.filter((t) => isOpenTask(t.status)).length}</b>
              </div>
              <div>
                <span>Просрочено</span>
                <b className="danger-number">{tasks.filter((t) => t.overdue).length}</b>
              </div>
            </div>
            <p className="description">{c.note || 'Нет примечания'}</p>
            <p className="form-hint">
              Комментарии, документы и история работы находятся внутри соответствующего обращения.
            </p>
          </div>
        )}
        {tab === 'matters' && <MatterTable rows={matters} />}{' '}
        {tab === 'tasks' && <TaskTable rows={tasks} />}
      </section>
    </>
  )
}
const matterTransitions: Record<MatterStatus, MatterStatus[]> = {
  new: ['in_progress', 'cancelled'],
  in_progress: ['waiting', 'closed', 'cancelled'],
  waiting: ['in_progress', 'closed', 'cancelled'],
  closed: ['in_progress'],
  cancelled: ['in_progress'],
}
function MatterView({ id }: { id: string }) {
  const ctx = useCrm()
  const [tab, setTab] = useState('overview')
  const m = ctx.data.matters.find((m) => m.id === id)
  if (!m) return <Empty>Обращение не найдено или больше недоступно.</Empty>
  const tasks = ctx.data.tasks.filter((t) => t.matter_id === id)
  const next = tasks
    .filter((t) => isOpenTask(t.status))
    .sort((a, b) => a.due_at.localeCompare(b.due_at))[0]
  return (
    <>
      <PageHeader
        title={`Обращение #${m.number}`}
        subtitle={m.subject}
        action={
          ctx.manage(m) && (
            <div className="action-row">
              <Button
                icon="edit"
                variant="secondary"
                onClick={() => ctx.edit({ kind: 'matter', value: m })}
              >
                {isOpenMatter(m.status) ? 'Редактировать' : 'Передать ответственному'}
              </Button>
              {isOpenMatter(m.status) && (
                <Button icon="plus" onClick={() => ctx.edit({ kind: 'task', matterId: id })}>
                  Новая задача
                </Button>
              )}
            </div>
          )
        }
      />
      <section className="panel case-hero">
        <div className="case-title">
          <span className="case-icon">
            <Icon name="cases" size={24} />
          </span>
          <div>
            <span>ТЕМА ОБРАЩЕНИЯ</span>
            <h2>{m.subject}</h2>
            <p>{m.description}</p>
          </div>
        </div>
        <div className="case-status">
          <label htmlFor="matter-status">Статус обращения</label>
          <Badge value={matterNames[m.status]} />
          {ctx.manage(m) && (
            <select
              id="matter-status"
              className="status-control"
              value={m.status}
              disabled={ctx.busy}
              onChange={(e) =>
                ctx.edit({
                  kind: 'matterStatus',
                  value: m,
                  status: e.target.value as MatterStatus,
                })
              }
            >
              <option value={m.status}>{matterNames[m.status]}</option>
              {matterTransitions[m.status].map((s) => (
                <option key={s} value={s}>
                  {matterNames[s]}
                </option>
              ))}
            </select>
          )}
          {m.waiting_reason && <p>{m.waiting_reason}</p>}
        </div>
        <div className="case-meta">
          <Info label="Клиент">
            <button
              className="link"
              onClick={() => ctx.navigate({ name: 'client', id: m.client_id })}
            >
              {ctx.client(m.client_id)}
            </button>
          </Info>
          <Info label="Ответственный">{ctx.employee(m.responsible_id)}</Info>
          <Info label="Создано">{date(m.created_at)}</Info>
          <Info label="Плановый срок">{date(m.due_date)}</Info>
        </div>
      </section>
      <MatterSummary key={id} id={id} />
      <section className="panel tab-panel">
        <Tabs
          active={tab}
          onChange={setTab}
          items={[
            ['overview', 'Обзор'],
            ['tasks', `Задачи (${tasks.length})`],
            ['comments', 'Комментарии и файлы'],
            ['history', 'История'],
          ]}
        />
        {tab === 'overview' && (
          <div className="tab-content case-overview">
            <div>
              <h3>Описание обращения</h3>
              <p className="description">{m.description}</p>
              <Button variant="secondary" icon="paperclip" onClick={() => setTab('comments')}>
                Документы и комментарии
              </Button>
            </div>
            <div className="next-step">
              <span>БЛИЖАЙШАЯ ЗАДАЧА</span>
              {next ? (
                <>
                  <h3>{next.title}</h3>
                  <p>{date(next.due_at, true)}</p>
                  <p>{ctx.employee(next.assignee_id)}</p>
                  <button onClick={() => ctx.navigate({ name: 'task', id: next.id })}>
                    Открыть задачу <Icon name="arrow" />
                  </button>
                </>
              ) : (
                <p>Нет открытых задач</p>
              )}
            </div>
          </div>
        )}
        {tab === 'tasks' && <TaskTable rows={tasks} />}{' '}
        {tab === 'comments' && <CommentsView key={id} matterId={id} />}{' '}
        {tab === 'history' && <HistoryView key={id} matterId={id} />}
      </section>
    </>
  )
}
function TaskView({ id }: { id: string }) {
  const ctx = useCrm()
  const t = ctx.data.tasks.find((t) => t.id === id)
  if (!t) return <Empty>Задача не найдена или больше недоступна.</Empty>
  const m = ctx.data.matters.find((m) => m.id === t.matter_id)
  if (!m) return <Empty>Обращение недоступно</Empty>
  const manager = ctx.manage(m),
    canChange = isOpenMatter(m.status) && (manager || t.assignee_id === ctx.user.id)
  const transitions: Record<TaskStatus, TaskStatus[]> = {
    todo: ['in_progress', 'done', 'cancelled'],
    in_progress: ['todo', 'done', 'cancelled'],
    done: ['todo'],
    cancelled: ['todo'],
  }
  const allowed = transitions[t.status].filter(
    (s) => manager || (s !== 'cancelled' && isOpenTask(t.status)),
  )
  return (
    <>
      <PageHeader
        title={t.title}
        subtitle={`Задача в обращении #${m.number}`}
        action={
          manager &&
          isOpenMatter(m.status) && (
            <Button
              icon="edit"
              variant="secondary"
              onClick={() => ctx.edit({ kind: 'task', value: t })}
            >
              Редактировать
            </Button>
          )
        }
      />
      <div className="detail-columns">
        <section className="panel task-detail">
          <div className="task-head">
            <span className={`task-check ${t.status === 'done' ? 'done' : ''}`}>
              <Icon name="tasks" size={22} />
            </span>
            <div>
              <span>НАЗВАНИЕ ЗАДАЧИ</span>
              <h2>{t.title}</h2>
            </div>
          </div>
          <p className="description">{t.description || 'Описание не указано'}</p>
          <div className="detail-grid">
            <Info label="Клиент">
              <button
                className="link"
                onClick={() => ctx.navigate({ name: 'client', id: m.client_id })}
              >
                {ctx.client(m.client_id)}
              </button>
            </Info>
            <Info label="Обращение">
              <button className="link" onClick={() => ctx.navigate({ name: 'matter', id: m.id })}>
                #{m.number} {m.subject}
              </button>
            </Info>
            <Info label="Исполнитель">{ctx.employee(t.assignee_id)}</Info>
            <Info label="Срок">
              <span className={t.overdue ? 'overdue-text' : ''}>{date(t.due_at, true)}</span>
            </Info>
          </div>
        </section>
        <aside className="panel task-side">
          <span>СТАТУС ЗАДАЧИ</span>
          <Badge value={taskNames[t.status]} />
          {canChange && allowed.length > 0 && (
            <select
              aria-label="Статус задачи"
              disabled={ctx.busy}
              value={t.status}
              onChange={(e) =>
                ctx.edit({
                  kind: 'taskStatus',
                  value: t,
                  status: e.target.value as TaskStatus,
                })
              }
            >
              <option value={t.status}>{taskNames[t.status]}</option>
              {allowed.map((s) => (
                <option key={s} value={s}>
                  {taskNames[s]}
                </option>
              ))}
            </select>
          )}
          {t.overdue && (
            <div className="warning">
              <Icon name="alert" />
              <span>Срок выполнения истёк</span>
            </div>
          )}
          <hr />
          <span>СОЗДАНА</span>
          <p>{date(t.created_at, true)}</p>
          <span>АВТОР</span>
          <p>{ctx.employee(t.created_by)}</p>
        </aside>
      </div>
    </>
  )
}
function EmployeesView() {
  const ctx = useCrm()
  const [q, setQ] = useState(''),
    [state, setState] = useState('all')
  const rows = ctx.data.employees.filter(
    (e) =>
      `${e.full_name} ${e.email || ''} ${roleName[e.role]}`
        .toLowerCase()
        .includes(q.toLowerCase()) &&
      (state === 'all' ||
        (state === 'active' && e.is_active) ||
        (state === 'inactive' && !e.is_active)),
  )
  const canRead = (e: Employee) => ctx.user.role !== 'lawyer' || e.id === ctx.user.id
  return (
    <>
      <PageHeader
        title="Сотрудники"
        subtitle={`${ctx.data.employees.filter((e) => e.is_active).length} активных сотрудников`}
        action={
          ctx.user.role === 'admin' && (
            <Button icon="plus" onClick={() => ctx.edit({ kind: 'employee' })}>
              Добавить сотрудника
            </Button>
          )
        }
      />
      <section className="panel list-panel">
        <div className="list-toolbar">
          <Search value={q} onChange={setQ} placeholder="Имя, роль или email" />
          <select
            aria-label="Активность сотрудников"
            value={state}
            onChange={(e) => setState(e.target.value)}
          >
            <option value="all">Все сотрудники</option>
            <option value="active">Активные</option>
            <option value="inactive">Неактивные</option>
          </select>
        </div>
        <Table headers={['Сотрудник', 'Роль', 'Email', 'Телефон', 'Обращения', 'Задачи', 'Статус']}>
          {rows.map((e) => (
            <tr key={e.id}>
              <td>
                <span className="person-cell">
                  <Avatar name={e.full_name} />
                  {canRead(e) ? (
                    <button
                      className="link"
                      onClick={() => ctx.navigate({ name: 'employee', id: e.id })}
                    >
                      {e.full_name}
                    </button>
                  ) : (
                    e.full_name
                  )}
                </span>
              </td>
              <td>{roleName[e.role]}</td>
              <td>{e.email || '—'}</td>
              <td>{e.phone || '—'}</td>
              <td>
                {
                  ctx.data.matters.filter(
                    (m) => m.responsible_id === e.id && isOpenMatter(m.status),
                  ).length
                }
              </td>
              <td>
                {
                  ctx.data.tasks.filter((t) => t.assignee_id === e.id && isOpenTask(t.status))
                    .length
                }
              </td>
              <td>
                <Badge value={e.is_active ? 'Активен' : 'Неактивен'} />
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  )
}
function EmployeeView({ id, profile = false }: { id: string; profile?: boolean }) {
  const ctx = useCrm()
  const e = id === ctx.user.id ? ctx.user : ctx.data.employees.find((e) => e.id === id)
  if (!e) return <Empty>Сотрудник не найден</Empty>
  if (ctx.user.role === 'lawyer' && id !== ctx.user.id) return <Empty>Карточка недоступна</Empty>
  return (
    <>
      <PageHeader
        title={profile ? 'Мой профиль' : e.full_name}
        subtitle="Учётная запись сотрудника"
        action={
          ctx.user.role === 'admin' && (
            <div className="action-row">
              <Button
                variant="secondary"
                icon="edit"
                onClick={() => ctx.edit({ kind: 'employee', value: e })}
              >
                Редактировать
              </Button>
              {e.is_active && (
                <Button variant="danger" onClick={() => ctx.edit({ kind: 'deactivate', value: e })}>
                  Деактивировать
                </Button>
              )}
            </div>
          )
        }
      />
      <section className="panel profile">
        <div className="profile-cover" />
        <div className="profile-main">
          <Avatar name={e.full_name} large />
          <div>
            <h2>{e.full_name}</h2>
            <p>{roleName[e.role]}</p>
            <Badge value={e.is_active ? 'Активен' : 'Неактивен'} />
          </div>
        </div>
        <div className="profile-info">
          <h3>Контактная информация</h3>
          <div>
            <Info label="Email">{e.email}</Info>
            <Info label="Телефон">{e.phone}</Info>
            <Info label="Роль">{roleName[e.role]}</Info>
            <Info label="Компания">LibertyConsult</Info>
          </div>
        </div>
      </section>
      {!profile && (
        <>
          <section className="panel list-panel">
            <div className="panel-head">
              <h2>Открытые обращения сотрудника</h2>
            </div>
            <MatterTable
              rows={ctx.data.matters.filter(
                (m) => m.responsible_id === e.id && isOpenMatter(m.status),
              )}
            />
          </section>
          <section className="panel list-panel">
            <div className="panel-head">
              <h2>Открытые задачи сотрудника</h2>
            </div>
            <TaskTable
              rows={ctx.data.tasks.filter((t) => t.assignee_id === e.id && isOpenTask(t.status))}
            />
          </section>
        </>
      )}
    </>
  )
}

function useRemote<T>(path: string) {
  const [rows, setRows] = useState<T[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    setLoading(true)
    setError('')
    setRows([])
    all<T>(path, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setRows(result)
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message)
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false)
      })
    return () => abort.abort()
  }, [path, revision])
  return { rows, loading, error, reload: () => setRevision((v) => v + 1) }
}
function CommentsView({ matterId }: { matterId: string }) {
  const ctx = useCrm()
  const state = useRemote<Comment>(`/matters/${matterId}/comments`)
  const [body, setBody] = useState(''),
    [attachments, setAttachments] = useState<Attachment[]>([]),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const attach = async (file: File) => {
    setError('')
    if (attachments.length >= 10) {
      setError('К комментарию можно прикрепить до 10 файлов.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Файл должен быть не больше 10 МБ.')
      return
    }
    setUploading(true)
    try {
      const item = await upload(file)
      if (alive.current) setAttachments((list) => [...list, item])
    } catch (e) {
      if (alive.current) setError((e as Error).message)
    } finally {
      if (alive.current) setUploading(false)
    }
  }
  const save = async () => {
    if (!body.trim() && !attachments.length) return
    const saved = await ctx.mutate(() =>
      api(`/matters/${matterId}/comments`, 'POST', {
        body,
        file_ids: attachments.map((a) => a.id),
      }),
    )
    if (saved && alive.current) {
      setBody('')
      setAttachments([])
      state.reload()
    }
  }
  return (
    <div className="comments-layout">
      <div className="comment-list">
        {state.loading ? (
          <Empty>Загрузка комментариев…</Empty>
        ) : state.error ? (
          <Notice onRetry={state.reload}>{state.error}</Notice>
        ) : !state.rows.length ? (
          <Empty>Комментариев пока нет</Empty>
        ) : (
          state.rows.map((c) => (
            <div className="comment" key={c.id}>
              <Avatar name={c.author_name} />
              <div>
                <span>
                  <strong>{c.author_name}</strong>
                  <small>{date(c.created_at, true)}</small>
                </span>
                <p className="pre-wrap">{c.body}</p>
                {c.attachments.map((a) => (
                  <button
                    className="attachment download-link"
                    key={a.id}
                    onClick={() => {
                      void download(a).catch((e) => setError(e.message))
                    }}
                  >
                    <Icon name="file" />
                    <span>
                      <strong>{a.original_name}</strong>
                      <small>{Math.ceil(Number(a.size_bytes) / 1024)} КБ</small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
      <div className="comment-compose">
        <h3>Добавить комментарий</h3>
        {error && <Notice>{error}</Notice>}
        <label className="field">
          <span>Текст комментария</span>
          <textarea
            value={body}
            maxLength={20000}
            disabled={ctx.busy}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Напишите комментарий…"
          />
        </label>
        {attachments.map((a) => (
          <div className="attachment" key={a.id}>
            <Icon name="file" />
            <div>
              <strong>{a.original_name}</strong>
              <small>{Math.ceil(Number(a.size_bytes) / 1024)} КБ</small>
            </div>
            <button
              type="button"
              aria-label={`Убрать ${a.original_name}`}
              disabled={ctx.busy}
              onClick={() => setAttachments((list) => list.filter((item) => item.id !== a.id))}
            >
              <Icon name="close" />
            </button>
          </div>
        ))}
        <input
          ref={input}
          type="file"
          className="sr-only"
          aria-label="Выбрать файл"
          accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx"
          disabled={uploading || ctx.busy || attachments.length >= 10}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void attach(file)
          }}
        />
        <div className="compose-actions">
          <Button
            variant="secondary"
            icon="paperclip"
            disabled={ctx.busy || uploading || attachments.length >= 10}
            onClick={() => input.current?.click()}
          >
            {uploading ? 'Загрузка файла…' : 'Прикрепить файл'}
          </Button>
          <Button
            disabled={ctx.busy || uploading || (!body.trim() && !attachments.length)}
            onClick={() => void save()}
          >
            {ctx.busy ? 'Сохранение…' : 'Отправить'}
          </Button>
        </div>
        <p className="form-hint">
          PDF, PNG, JPEG, DOCX, XLSX · до 10 МБ. Для сохранения файла отправьте комментарий.
        </p>
      </div>
    </div>
  )
}
function HistoryView({ matterId }: { matterId: string }) {
  const state = useRemote<Activity>(`/matters/${matterId}/history`)
  const actionNames: Record<string, string> = {
    created: 'Создано',
    updated: 'Изменено',
    status_changed: 'Изменён статус',
    responsible_changed: 'Передан ответственный',
    assignee_changed: 'Изменён исполнитель',
  }
  const entities: Record<string, string> = {
    matter: 'Обращение',
    task: 'Задача',
    comment: 'Комментарий',
  }
  if (state.loading) return <Empty>Загрузка истории…</Empty>
  if (state.error) return <Notice onRetry={state.reload}>{state.error}</Notice>
  if (!state.rows.length) return <Empty>История пока пуста</Empty>
  const statusName = (event: Activity, value: unknown) => {
    const names: Record<string, string> = event.entity_type === 'task' ? taskNames : matterNames
    return names[String(value)] || String(value)
  }
  const fieldNames: Record<string, string> = {
    subject: 'тема',
    description: 'описание',
    responsible_id: 'ответственный',
    assignee_id: 'исполнитель',
    due_at: 'срок задачи',
    due_date: 'плановый срок',
    title: 'название',
  }
  return (
    <div className="timeline">
      {[...state.rows].reverse().map((e) => (
        <div key={e.id}>
          <span className="timeline-date">
            <b>{date(e.created_at)}</b>
            <small>
              {new Date(e.created_at).toLocaleTimeString('ru-RU', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </small>
          </span>
          <i />
          <span className="timeline-copy">
            <strong>
              {entities[e.entity_type] || 'Запись'} · {actionNames[e.action] || 'Изменение'}
            </strong>
            {e.action === 'status_changed' ? (
              <p>
                {statusName(e, e.changes.from)} → {statusName(e, e.changes.to)}
                {e.changes.reason ? ` · ${e.changes.reason}` : ''}
              </p>
            ) : e.action === 'updated' ? (
              <p>
                {Object.keys(e.changes)
                  .map((key) => fieldNames[key] || 'данные')
                  .join(', ')}
              </p>
            ) : null}
            <small>{e.actor_name}</small>
          </span>
        </div>
      ))}
    </div>
  )
}

export default function PageView({ page }: { page: Page }) {
  const ctx = useCrm()
  switch (page.name) {
    case 'dashboard':
      return <DashboardView />
    case 'clients':
      return <ClientsView />
    case 'matters':
      return <MattersView />
    case 'tasks':
      return <TasksView />
    case 'employees':
      return <EmployeesView />
    case 'profile':
      return <EmployeeView id={ctx.user.id} profile />
    case 'client':
      return <ClientView id={page.id} />
    case 'matter':
      return <MatterView id={page.id} />
    case 'task':
      return <TaskView id={page.id} />
    case 'employee':
      return <EmployeeView id={page.id} />
  }
}
