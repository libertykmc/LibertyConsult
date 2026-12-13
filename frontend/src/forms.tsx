import { useState, type ReactNode } from 'react'
import { api, type Client, type Contact, type Employee, type Matter, type Task } from './api'
import { useCrm, type Editor } from './context'
import {
  Button,
  Empty,
  Field,
  isOpenMatter,
  localDateTime,
  matterNames,
  roleName,
  taskNames,
} from './ui'

const text = (data: FormData, key: string) => String(data.get(key) || '').trim()
function Form({
  children,
  onSubmit,
  label = 'Сохранить',
  disabled = false,
}: {
  children: ReactNode
  onSubmit: (data: FormData) => void
  label?: string
  disabled?: boolean
}) {
  const { busy } = useCrm()
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !disabled) onSubmit(new FormData(e.currentTarget))
      }}
    >
      <fieldset disabled={busy || disabled} className="form-body form-grid">
        {children}
      </fieldset>
      <div className="modal-actions">
        <Button type="submit" disabled={busy || disabled}>
          {busy ? 'Сохранение…' : label}
        </Button>
      </div>
    </form>
  )
}
function Employees({
  name,
  value,
  onlySelf = false,
}: {
  name: string
  value?: string
  onlySelf?: boolean
}) {
  const { data, user } = useCrm()
  const employees = onlySelf ? [user] : data.employees.filter((e) => e.is_active || e.id === value)
  return (
    <Field label={name === 'assignee_id' ? 'Исполнитель' : 'Ответственный'}>
      <select name={name} defaultValue={value || user.id} required disabled={onlySelf}>
        {employees.map((e) => (
          <option key={e.id} value={e.id}>
            {e.full_name}
            {!e.is_active ? ' (неактивен)' : ''}
          </option>
        ))}
      </select>
      {onlySelf && <input type="hidden" name={name} value={user.id} />}
    </Field>
  )
}
function ContactEditor({
  contacts,
  onChange,
}: {
  contacts: Contact[]
  onChange: (contacts: Contact[]) => void
}) {
  const update = (i: number, patch: Partial<Contact>) =>
    onChange(contacts.map((c, index) => (index === i ? { ...c, ...patch } : c)))
  return (
    <div className="full contact-editor">
      <div className="section-title">
        <h3>Контакты</h3>
        <Button
          variant="secondary"
          disabled={contacts.length >= 30}
          onClick={() =>
            onChange([
              ...contacts,
              {
                kind: 'phone',
                value: '',
                is_primary: !contacts.some((c) => c.kind === 'phone' && c.is_primary),
              },
            ])
          }
        >
          Добавить контакт
        </Button>
      </div>
      {!contacts.length && <p className="muted">Телефон и email можно добавить позже.</p>}
      {contacts.map((c, i) => (
        <div className="contact-row" key={i}>
          <Field label="Тип контакта">
            <select
              value={c.kind}
              onChange={(e) =>
                update(i, {
                  kind: e.target.value as Contact['kind'],
                  is_primary: false,
                })
              }
            >
              <option value="phone">Телефон</option>
              <option value="email">Email</option>
            </select>
          </Field>
          <Field
            label="Значение контакта"
            type={c.kind === 'email' ? 'email' : 'tel'}
            required
            maxLength={254}
            value={c.value}
            onChange={(e) => update(i, { value: e.target.value })}
          />
          <Field
            label="Контактное лицо"
            maxLength={200}
            value={c.contact_person || ''}
            onChange={(e) => update(i, { contact_person: e.target.value })}
          />
          <Field
            label="Должность"
            maxLength={200}
            value={c.position || ''}
            onChange={(e) => update(i, { position: e.target.value })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={!!c.is_primary}
              onChange={(e) =>
                onChange(
                  contacts.map((item, index) =>
                    index === i
                      ? { ...item, is_primary: e.target.checked }
                      : item.kind === c.kind && e.target.checked
                        ? { ...item, is_primary: false }
                        : item,
                  ),
                )
              }
            />
            Основной
          </label>
          <Button
            variant="secondary"
            aria-label={`Удалить контакт ${i + 1}`}
            onClick={() => onChange(contacts.filter((_, index) => index !== i))}
          >
            Удалить
          </Button>
        </div>
      ))}
    </div>
  )
}
function ClientForm({ value, disabled }: { value?: Client; disabled: boolean }) {
  const ctx = useCrm()
  const [type, setType] = useState(value?.type || 'individual')
  const [contacts, setContacts] = useState<Contact[]>(
    (value?.contacts || []).map((c) => ({ ...c })),
  )
  return (
    <Form
      disabled={disabled}
      onSubmit={(d) => {
        const body = {
          type,
          display_name: text(d, 'display_name'),
          responsible_id: text(d, 'responsible_id'),
          note: text(d, 'note'),
          inn: text(d, 'inn') || null,
          ...(type === 'legal_entity'
            ? Object.fromEntries(
                ['kpp', 'ogrn', 'legal_address'].map((key) => [key, text(d, key) || null]),
              )
            : {}),
          contacts: contacts.map((c) => ({
            kind: c.kind,
            value: c.value.trim(),
            is_primary: !!c.is_primary,
            ...(c.contact_person ? { contact_person: c.contact_person.trim() } : {}),
            ...(c.position ? { position: c.position.trim() } : {}),
          })),
          ...(value ? { version: value.version } : {}),
        }
        void ctx.mutate(
          () =>
            api<Client>(
              value ? `/clients/${value.id}` : '/clients',
              value ? 'PATCH' : 'POST',
              body,
            ),
          (row) => ctx.navigate({ name: 'client', id: row.id }),
        )
      }}
    >
      <Field label="Тип клиента">
        <select value={type} onChange={(e) => setType(e.target.value as Client['type'])}>
          <option value="individual">Физическое лицо</option>
          <option value="legal_entity">Юридическое лицо</option>
        </select>
      </Field>
      <Field
        label={type === 'individual' ? 'ФИО' : 'Название организации'}
        name="display_name"
        required
        maxLength={300}
        defaultValue={value?.display_name}
      />
      <Employees
        name="responsible_id"
        value={value?.responsible_id}
        onlySelf={!value && ctx.user.role === 'lawyer'}
      />
      <Field label="ИНН" name="inn" pattern="[0-9]{10}|[0-9]{12}" defaultValue={value?.inn || ''} />
      {type === 'legal_entity' && (
        <>
          <Field label="КПП" name="kpp" pattern="[0-9]{9}" defaultValue={value?.kpp || ''} />
          <Field
            label="ОГРН"
            name="ogrn"
            pattern="[0-9]{13}|[0-9]{15}"
            defaultValue={value?.ogrn || ''}
          />
          <Field
            label="Юридический адрес"
            name="legal_address"
            maxLength={1000}
            defaultValue={value?.legal_address || ''}
          />
        </>
      )}
      <label className="field full">
        <span>Дополнительная информация</span>
        <textarea name="note" maxLength={10000} defaultValue={value?.note || ''} />
      </label>
      <ContactEditor contacts={contacts} onChange={setContacts} />
    </Form>
  )
}
function MatterForm({
  value,
  clientId,
  disabled,
}: {
  value?: Matter
  clientId?: string
  disabled: boolean
}) {
  const ctx = useCrm()
  const closed = value && !isOpenMatter(value.status)
  if (!ctx.data.clients.length)
    return (
      <Empty>
        Сначала добавьте клиента.{' '}
        <Button onClick={() => ctx.edit({ kind: 'client' })}>Добавить клиента</Button>
      </Empty>
    )
  return (
    <Form
      disabled={disabled}
      onSubmit={(d) => {
        const body = closed
          ? {
              version: value.version,
              responsible_id: text(d, 'responsible_id'),
            }
          : {
              subject: text(d, 'subject'),
              description: text(d, 'description'),
              responsible_id: text(d, 'responsible_id'),
              ...(value
                ? {
                    version: value.version,
                    due_date: text(d, 'due_date') || null,
                  }
                : {
                    client_id: text(d, 'client_id'),
                    ...(text(d, 'due_date') ? { due_date: text(d, 'due_date') } : {}),
                  }),
            }
        void ctx.mutate(
          () =>
            api<Matter>(
              value ? `/matters/${value.id}` : '/matters',
              value ? 'PATCH' : 'POST',
              body,
            ),
          (row) => ctx.navigate({ name: 'matter', id: row.id }),
        )
      }}
    >
      {closed ? (
        <p className="form-hint full">
          Обращение закрыто. Можно передать его активному сотруднику, затем открыть повторно.
        </p>
      ) : (
        <>
          <Field label="Клиент">
            <select
              name="client_id"
              defaultValue={value?.client_id || clientId}
              disabled={!!value}
              required
            >
              {ctx.data.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.display_name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Тема обращения"
            name="subject"
            required
            maxLength={300}
            defaultValue={value?.subject}
          />
          <label className="field full">
            <span>Описание обращения</span>
            <textarea
              name="description"
              required
              maxLength={30000}
              defaultValue={value?.description}
            />
          </label>
          <Field
            label="Плановая дата завершения"
            name="due_date"
            type="date"
            defaultValue={value?.due_date || ''}
          />
        </>
      )}
      <Employees
        name="responsible_id"
        value={value?.responsible_id}
        onlySelf={!value && ctx.user.role === 'lawyer'}
      />
    </Form>
  )
}
function TaskForm({
  value,
  matterId,
  clientId,
  disabled,
}: {
  value?: Task
  matterId?: string
  clientId?: string
  disabled: boolean
}) {
  const ctx = useCrm()
  const available = ctx.data.matters.filter(
    (m) => isOpenMatter(m.status) && ctx.manage(m) && (!clientId || m.client_id === clientId),
  )
  const [selected, setSelected] = useState(value?.matter_id || matterId || available[0]?.id || '')
  const matter = ctx.data.matters.find((m) => m.id === selected)
  const [assignee, setAssignee] = useState(
    value?.assignee_id || matter?.responsible_id || ctx.user.id,
  )
  if (!available.length && !value)
    return <Empty>Нет открытых обращений, в которых вы можете создавать задачи.</Empty>
  return (
    <Form
      disabled={disabled}
      onSubmit={(d) => {
        const body = {
          title: text(d, 'title'),
          description: text(d, 'description'),
          assignee_id: assignee,
          due_at: new Date(text(d, 'due_at')).toISOString(),
          ...(value ? { version: value.version } : { matter_id: selected }),
        }
        void ctx.mutate(
          () => api<Task>(value ? `/tasks/${value.id}` : '/tasks', value ? 'PATCH' : 'POST', body),
          (row) => ctx.navigate({ name: 'task', id: row.id }),
        )
      }}
    >
      <Field label="Обращение">
        <select
          name="matter_id"
          required
          value={selected}
          disabled={!!value}
          onChange={(e) => {
            setSelected(e.target.value)
            setAssignee(
              ctx.data.matters.find((m) => m.id === e.target.value)?.responsible_id || ctx.user.id,
            )
          }}
        >
          {available.map((m) => (
            <option key={m.id} value={m.id}>
              #{m.number} {m.subject}
            </option>
          ))}
        </select>
      </Field>
      <div className="form-hint">Клиент: {matter ? ctx.client(matter.client_id) : '—'}</div>
      <Field
        label="Название задачи"
        name="title"
        required
        maxLength={300}
        defaultValue={value?.title}
      />
      <Field label="Исполнитель">
        <select value={assignee} onChange={(e) => setAssignee(e.target.value)} required>
          {ctx.data.employees
            .filter((e) => e.is_active || e.id === assignee)
            .map((e) => (
              <option key={e.id} value={e.id}>
                {e.full_name}
                {!e.is_active ? ' (неактивен)' : ''}
              </option>
            ))}
        </select>
      </Field>
      <Field
        label="Срок выполнения"
        name="due_at"
        type="datetime-local"
        required
        defaultValue={localDateTime(value?.due_at)}
      />
      <label className="field full">
        <span>Описание задачи</span>
        <textarea name="description" maxLength={20000} defaultValue={value?.description || ''} />
      </label>
    </Form>
  )
}
function EmployeeForm({ value, disabled }: { value?: Employee; disabled: boolean }) {
  const ctx = useCrm()
  return (
    <Form
      disabled={disabled}
      onSubmit={(d) => {
        const body = {
          full_name: text(d, 'full_name'),
          email: text(d, 'email'),
          phone: text(d, 'phone'),
          role: text(d, 'role'),
          ...(text(d, 'password') ? { password: String(d.get('password')) } : {}),
          ...(value ? { version: value.version } : {}),
        }
        void ctx.mutate(
          () =>
            api<Employee>(
              value ? `/employees/${value.id}` : '/employees',
              value ? 'PATCH' : 'POST',
              body,
            ),
          (row) => ctx.navigate({ name: 'employee', id: row.id }),
        )
      }}
    >
      <Field
        label="ФИО"
        name="full_name"
        required
        maxLength={200}
        defaultValue={value?.full_name}
      />
      <Field
        label="Email"
        name="email"
        type="email"
        required
        maxLength={254}
        defaultValue={value?.email}
      />
      <Field label="Телефон" name="phone" maxLength={40} defaultValue={value?.phone || ''} />
      <Field label="Роль">
        <select name="role" defaultValue={value?.role || 'lawyer'}>
          {Object.entries(roleName).map(([role, label]) => (
            <option key={role} value={role}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label={value ? 'Новый пароль (оставьте пустым, чтобы сохранить)' : 'Пароль'}
        name="password"
        type="password"
        required={!value}
        minLength={12}
        maxLength={256}
        autoComplete="new-password"
      />
      {value && (
        <p className="form-hint full">
          Смена email, пароля или роли завершит все сессии этого сотрудника.
        </p>
      )}
    </Form>
  )
}
export default function EditorForm({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const ctx = useCrm()
  if (editor.kind === 'client') return <ClientForm value={editor.value} disabled={disabled} />
  if (editor.kind === 'matter')
    return <MatterForm value={editor.value} clientId={editor.clientId} disabled={disabled} />
  if (editor.kind === 'task')
    return (
      <TaskForm
        value={editor.value}
        matterId={editor.matterId}
        clientId={editor.clientId}
        disabled={disabled}
      />
    )
  if (editor.kind === 'employee') return <EmployeeForm value={editor.value} disabled={disabled} />
  if (editor.kind === 'deactivate')
    return (
      <Form
        label="Деактивировать"
        disabled={disabled}
        onSubmit={(d) => {
          void ctx.mutate(
            () =>
              api(`/employees/${editor.value.id}/deactivate`, 'POST', {
                version: editor.value.version,
                ...(text(d, 'transfer_to') ? { transfer_to: text(d, 'transfer_to') } : {}),
              }),
            () => ctx.navigate({ name: 'employees' }),
          )
        }}
      >
        <p className="form-hint full">
          Сотрудник потеряет доступ. Его клиенты, открытые обращения и задачи будут переданы
          выбранному сотруднику. История сохранится.
        </p>
        <Field label="Передать работу">
          <select name="transfer_to" defaultValue="">
            <option value="">Нет активной работы — без передачи</option>
            {ctx.data.employees
              .filter((e) => e.is_active && e.id !== editor.value.id)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.full_name}
                </option>
              ))}
          </select>
        </Field>
      </Form>
    )
  if (editor.kind === 'matterStatus') {
    const needsReason = editor.status === 'waiting' || !isOpenMatter(editor.value.status)
    return (
      <Form
        label="Изменить статус"
        disabled={disabled}
        onSubmit={(d) => {
          void ctx.mutate(() =>
            api(`/matters/${editor.value.id}/status`, 'POST', {
              version: editor.value.version,
              status: editor.status,
              ...(text(d, 'reason') ? { reason: text(d, 'reason') } : {}),
            }),
          )
        }}
      >
        <p className="form-hint full">
          {matterNames[editor.value.status]} → {matterNames[editor.status]}
        </p>
        {needsReason && (
          <label className="field full">
            <span>Причина</span>
            <textarea name="reason" required maxLength={2000} />
          </label>
        )}
      </Form>
    )
  }
  return (
    <Form
      label="Изменить статус"
      disabled={disabled}
      onSubmit={() => {
        void ctx.mutate(() =>
          api(`/tasks/${editor.value.id}/status`, 'POST', {
            version: editor.value.version,
            status: editor.status,
          }),
        )
      }}
    >
      <p className="form-hint full">
        {taskNames[editor.value.status]} → {taskNames[editor.status]}
      </p>
    </Form>
  )
}
