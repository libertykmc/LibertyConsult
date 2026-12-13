import { test, expect, type Page } from '@playwright/test'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import { createServer, type ViteDevServer } from 'vite'

const require = createRequire(import.meta.url)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const backend = join(root, 'backend'),
  frontend = join(root, 'frontend')
const password = 'Browser-integration-password-2026'
let app: any,
  pool: any,
  rootPool: any,
  vite: ViteDevServer,
  schema: string,
  storage: string,
  base: string,
  apiBase: string,
  adminToken: string
let clientId: string, bobId: string, aliceId: string
const errors: string[] = []
async function call<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(apiBase + path, {
    method,
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Fixture request failed: ${method} ${path} (${res.status})`)
  return res.status === 204 ? (undefined as T) : res.json()
}
async function login(page: Page, email = 'admin@browser.invalid') {
  await page.goto(base)
  await page.getByLabel('Электронная почта').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Добрый день/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled()
}
const nav = (page: Page, name: string) =>
  page
    .locator('.sidebar nav button')
    .filter({ has: page.getByText(name, { exact: true }) })
    .click()
test.beforeAll(async () => {
  require(join(backend, 'node_modules/dotenv')).config({
    path: join(backend, '.env'),
    quiet: true,
  })
  const original = process.env.DATABASE_URL
  const testUrl = process.env.TEST_DATABASE_URL
  if (!testUrl || !original)
    throw new Error('Backend .env must define distinct DATABASE_URL and TEST_DATABASE_URL')
  const url = new URL(testUrl)
  if (!url.pathname.endsWith('_test') || url.pathname === new URL(original).pathname)
    throw new Error('Browser tests require a distinct *_test database')
  const { Pool } = require(join(backend, 'node_modules/pg'))
  rootPool = new Pool({ connectionString: testUrl })
  schema = `browser_${randomUUID().replace(/-/g, '')}`
  await rootPool.query(`CREATE SCHEMA ${schema}`)
  url.searchParams.set('options', `-c search_path=${schema}`)
  storage = await mkdtemp(join(tmpdir(), 'liberty-browser-'))
  process.env.DATABASE_URL = url.toString()
  process.env.UPLOAD_DIR = storage
  process.env.LOGIN_MAX_ATTEMPTS = '100'
  process.env.NODE_ENV = 'development'
  const { migrate } = require(join(backend, 'dist/scripts/migrate.js'))
  const previous = process.cwd()
  process.chdir(backend)
  try {
    await migrate(url.toString())
  } finally {
    process.chdir(previous)
  }
  const { createApp } = require(join(backend, 'dist/src/app.js'))
  const { hashPassword } = require(join(backend, 'dist/src/auth.js'))
  pool = new Pool({ connectionString: url.toString() })
  await pool.query(
    `INSERT INTO users(id,full_name,email,password_hash,role)
    VALUES($1,'Администратор','admin@browser.invalid',$2,'admin')`,
    [randomUUID(), await hashPassword(password)],
  )
  app = await createApp(false)
  await app.listen(0, '127.0.0.1')
  apiBase = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`
  adminToken = (
    await (
      await fetch(apiBase + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@browser.invalid', password }),
      })
    ).json()
  ).token
  process.env.API_PROXY_TARGET = apiBase.replace(/\/api$/, '')
  vite = await createServer({
    root: frontend,
    configFile: join(frontend, 'vite.config.ts'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    mode: 'development',
  })
  await vite.listen()
  base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`
})
test.afterAll(async () => {
  if (vite) await vite.close()
  if (app) await app.close()
  if (pool) await pool.end()
  if (rootPool) {
    if (schema) await rootPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await rootPool.end()
  }
  if (storage) await rm(storage, { recursive: true, force: true })
})
test.describe.configure({ mode: 'serial' })
test('real browser: login, employees, client contacts, matter, delegated task, file, close, conflict and logout', async ({
  page,
  browser,
}) => {
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(base)
  await page.getByLabel('Электронная почта').fill('admin@browser.invalid')
  await page.getByLabel('Пароль', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Неверный email или пароль')
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Добрый день/ })).toBeVisible()
  await nav(page, 'Сотрудники')
  for (const [name, email] of [
    ['Алиса Юрист', 'alice@browser.invalid'],
    ['Ольга Юрист', 'bob@browser.invalid'],
  ]) {
    await page.getByRole('button', { name: 'Добавить сотрудника' }).click()
    const dialog = page.getByRole('dialog', { name: 'Новый сотрудник' })
    await dialog.getByLabel('ФИО', { exact: true }).fill(name)
    await dialog.getByLabel('Email', { exact: true }).fill(email)
    await dialog.getByLabel('Пароль', { exact: true }).fill(password)
    await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await nav(page, 'Сотрудники')
  }
  aliceId = (await pool.query("SELECT id FROM users WHERE email='alice@browser.invalid'")).rows[0]
    .id
  bobId = (await pool.query("SELECT id FROM users WHERE email='bob@browser.invalid'")).rows[0].id
  await nav(page, 'Клиенты')
  await expect(page.getByText('Ничего не найдено', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Добавить клиента' }).click()
  let dialog = page.getByRole('dialog', { name: 'Новый клиент', exact: true })
  await dialog.getByLabel('ФИО', { exact: true }).fill('Иванов Браузер')
  await dialog.getByRole('button', { name: 'Добавить контакт' }).click()
  await dialog.getByLabel('Значение контакта').fill('123')
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Проверьте номер телефона')
  expect((await pool.query('SELECT count(*) FROM clients')).rows[0].count).toBe('0')
  await dialog.getByLabel('Значение контакта').fill('+7 (999) 123-45-67')
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'Иванов Браузер' })).toBeVisible()
  clientId = (await pool.query('SELECT id FROM clients')).rows[0].id
  await expect(page.getByText('+7 (999) 123-45-67', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Новое обращение', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Новое обращение', exact: true })
  await dialog.getByLabel('Тема обращения').fill('Взыскание долга — браузер')
  await dialog.getByLabel('Описание обращения').fill('Клиент предоставил договор займа')
  await dialog.locator('select[name="responsible_id"]').selectOption(aliceId)
  await dialog.getByLabel('Плановая дата завершения').fill('2026-12-20')
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Обращение #1', exact: true })).toBeVisible()
  await page.getByLabel('Статус обращения').selectOption('in_progress')
  await page.getByRole('dialog').getByRole('button', { name: 'Изменить статус' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Новая задача', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Новая задача', exact: true })
  await dialog.getByLabel('Название задачи').fill('Запросить расписку — браузер')
  await dialog.getByLabel('Описание задачи').fill('Получить скан расписки клиента')
  await dialog.getByLabel('Исполнитель', { exact: true }).selectOption(bobId)
  await dialog.getByLabel('Срок выполнения').fill('2026-12-10T16:30')
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Запросить расписку — браузер',
    }),
  ).toBeVisible()
  await expect(page.getByText('Получить скан расписки клиента', { exact: true })).toBeVisible()
  // Попытка закрытия до завершения задачи показывает реальную ошибку API.
  await page.getByRole('button', { name: /#1 Взыскание долга/ }).click()
  await page.getByLabel('Статус обращения').selectOption('closed')
  await page.getByRole('dialog').getByRole('button', { name: 'Изменить статус' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Сначала завершите')
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click()
  // Отдельная сессия исполнителя: чтение есть, управления обращением нет.
  const privateClient = await call('/clients', 'POST', {
    type: 'individual',
    display_name: 'Скрытый клиент',
  })
  await call('/matters', 'POST', {
    client_id: privateClient.id,
    subject: 'Скрытое обращение',
    description: 'Доступно только администратору',
  })
  const bobContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  })
  try {
    const bob = await bobContext.newPage()
    bob.on('pageerror', (e) => errors.push(e.message))
    await login(bob, 'bob@browser.invalid')
    await nav(bob, 'Сотрудники')
    await expect(bob.getByRole('button', { name: 'Добавить сотрудника' })).toHaveCount(0)
    await expect(bob.getByRole('button', { name: 'Алиса Юрист', exact: true })).toHaveCount(0)
    await nav(bob, 'Клиенты')
    await expect(bob.getByRole('button', { name: 'Скрытый клиент', exact: true })).toHaveCount(0)
    await nav(bob, 'Обращения')
    await expect(bob.getByText('Скрытое обращение', { exact: true })).toHaveCount(0)
    await bob.getByRole('button', { name: '#1', exact: true }).click()
    await expect(bob.getByRole('button', { name: 'Редактировать', exact: true })).toHaveCount(0)
    await expect(bob.getByLabel('Статус обращения')).toHaveCount(0)
    await bob.getByRole('tab', { name: 'Комментарии и файлы' }).click()
    await bob.getByLabel('Текст комментария').fill('Получена расписка от клиента')
    await bob.getByLabel('Выбрать файл').setInputFiles({
      name: 'Расписка.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'),
    })
    await expect(bob.getByRole('button', { name: 'Отправить', exact: true })).toBeEnabled()
    await bob.getByRole('button', { name: 'Отправить', exact: true }).click()
    await expect(bob.getByText('Получена расписка от клиента', { exact: true })).toBeVisible()
    const downloadPromise = bob.waitForEvent('download')
    await bob.getByRole('button', { name: /Расписка.pdf/ }).click()
    const downloaded = await downloadPromise
    expect(downloaded.suggestedFilename()).toBe('Расписка.pdf')
    expect((await readFile((await downloaded.path())!)).toString()).toContain('%PDF-1.4')
    await nav(bob, 'Задачи')
    await bob
      .getByRole('button', {
        name: 'Запросить расписку — браузер',
        exact: true,
      })
      .click()
    await bob.getByLabel('Статус задачи').selectOption('done')
    await bob.getByRole('dialog').getByRole('button', { name: 'Изменить статус' }).click()
    await expect(bob.getByRole('dialog')).toHaveCount(0)
    await expect(bob.locator('.task-side .badge')).toContainText('Выполнена')
  } finally {
    await bobContext.close()
  }
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled()
  await page.getByLabel('Статус обращения').selectOption('closed')
  await page.getByRole('dialog').getByRole('button', { name: 'Изменить статус' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.case-status .badge')).toContainText('Завершено')
  await page.getByRole('tab', { name: 'История', exact: true }).click()
  await expect(page.getByText('Комментарий · Создано', { exact: true })).toBeVisible()
  // Конфликт версий не перезаписывает чужие изменения.
  await page.getByRole('button', { name: 'Иванов Браузер', exact: true }).click()
  await page.getByRole('button', { name: 'Редактировать', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Редактирование клиента' })
  await dialog.getByLabel('Дополнительная информация').fill('Локальные изменения')
  const current = await call(`/clients/${clientId}`)
  await call(`/clients/${clientId}`, 'PATCH', {
    version: current.version,
    note: 'Изменено другим сотрудником',
  })
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Другой сотрудник изменил запись')
  await expect(dialog.getByRole('button', { name: 'Сохранить', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Загрузить актуальные данные' }).click()
  await expect(dialog.getByLabel('Дополнительная информация')).toHaveValue(
    'Изменено другим сотрудником',
  )
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await page.screenshot({
    path: join(frontend, 'test-results', 'connected-crm.png'),
    fullPage: true,
  })
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Вход в систему', exact: true })).toBeVisible()
  await login(page)
  await nav(page, 'Клиенты')
  await expect(page.getByRole('button', { name: 'Иванов Браузер', exact: true })).toBeVisible()
  await page.getByLabel('Поиск', { exact: true }).fill('7999123')
  await expect(page.getByRole('button', { name: 'Иванов Браузер', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
test('session revocation clears private data; loading failures can be retried', async ({
  page,
}) => {
  await login(page)
  const employee = await call('/auth/me')
  await pool.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1', [employee.id])
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Вход в систему', exact: true })).toBeVisible()
  await expect(page.getByText('Сессия завершена. Войдите снова.', { exact: true })).toBeVisible()
  await page.route('**/api/clients?*', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Unavailable' }),
    }),
  )
  await page.getByLabel('Электронная почта').fill('admin@browser.invalid')
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Сервер не смог выполнить запрос')
  await page.unroute('**/api/clients?*')
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Добрый день/ })).toBeVisible()
})
test('administrator deactivates an employee and transfers active work from the interface', async ({
  page,
}) => {
  adminToken = (
    await (
      await fetch(apiBase + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@browser.invalid', password }),
      })
    ).json()
  ).token
  const c = await call('/clients', 'POST', {
    type: 'individual',
    display_name: 'Клиент для передачи',
    responsible_id: bobId,
  })
  const m = await call('/matters', 'POST', {
    client_id: c.id,
    subject: 'Обращение для передачи',
    description: 'Передача работы',
    responsible_id: bobId,
  })
  const t = await call('/tasks', 'POST', {
    matter_id: m.id,
    title: 'Открытая задача для передачи',
    assignee_id: bobId,
    due_at: '2026-12-10T12:00:00Z',
  })
  await login(page)
  await nav(page, 'Сотрудники')
  await page.getByRole('button', { name: 'Ольга Юрист', exact: true }).click()
  await page.getByRole('button', { name: 'Деактивировать', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Деактивация сотрудника' })
  await dialog.getByLabel('Передать работу').selectOption(aliceId)
  await dialog.getByRole('button', { name: 'Деактивировать', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(
    page.getByRole('row').filter({
      has: page.getByRole('button', { name: 'Ольга Юрист', exact: true }),
    }),
  ).toContainText('Неактивен')
  expect((await call(`/clients/${c.id}`)).responsible_id).toBe(aliceId)
  expect((await call(`/matters/${m.id}`)).responsible_id).toBe(aliceId)
  expect((await call(`/tasks/${t.id}`)).assignee_id).toBe(aliceId)
})

test('AI summary: memory across navigation, refresh errors and clearing on logout/reload', async ({
  page,
}) => {
  await login(page)
  await nav(page, 'Обращения')
  await page.getByRole('button', { name: '#1', exact: true }).click()
  const panel = page.getByRole('region', { name: 'ИИ-помощник' })
  let mode = 'success'
  let calls = 0
  let release: (() => void) | undefined
  await page.route('**/api/matters/*/summary', async (route) => {
    expect(route.request().method()).toBe('POST')
    calls++
    if (mode === 'loading')
      await new Promise<void>((ok) => {
        release = ok
      })
    const error = mode === 'error'
    await route.fulfill({
      status: error ? 503 : 200,
      contentType: 'application/json',
      body: JSON.stringify(
        error
          ? { message: 'AI_NOT_CONFIGURED' }
          : {
              summary: '<b>Суть вопроса</b>\nПолучен договор. Открыта задача.',
              generated_at: '2026-12-12T12:00:00Z',
            },
      ),
    })
  })
  await panel.getByRole('button', { name: 'Сводка по обращению' }).click()
  await expect(panel.getByText('Получен договор.', { exact: false })).toBeVisible()
  await expect(panel.locator('b')).toHaveCount(0)
  mode = 'error'
  await panel.getByRole('button', { name: 'Обновить сводку' }).click()
  await expect(panel.getByRole('alert')).toContainText('ИИ пока не настроен')
  mode = 'loading'
  await panel.getByRole('button', { name: 'Обновить сводку' }).click()
  await expect(panel.getByRole('button', { name: 'Готовим сводку…' })).toBeDisabled()
  await expect.poll(() => release !== undefined).toBe(true)
  release!()
  await expect(panel.getByText('Получен договор.', { exact: false })).toBeVisible()
  expect(calls).toBe(3)
  await nav(page, 'Обращения')
  await page.getByRole('button', { name: '#1', exact: true }).click()
  await expect(page.getByText('Получен договор.', { exact: false })).toBeVisible()
  expect(calls).toBe(3)
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await login(page)
  await nav(page, 'Обращения')
  await page.getByRole('button', { name: '#1', exact: true }).click()
  await expect(page.getByText('Получен договор.', { exact: false })).toHaveCount(0)
  mode = 'success'
  await page
    .getByRole('region', { name: 'ИИ-помощник' })
    .getByRole('button', { name: 'Сводка по обращению' })
    .click()
  await expect(page.getByText('Получен договор.', { exact: false })).toBeVisible()
  await page.reload()
  await page.getByLabel('Электронная почта').fill('admin@browser.invalid')
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await nav(page, 'Обращения')
  await page.getByRole('button', { name: '#1', exact: true }).click()
  await expect(page.getByText('Получен договор.', { exact: false })).toHaveCount(0)
  expect(calls).toBe(4)
})
