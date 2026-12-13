-- Проект схемы MVP LibertyConsult. Не миграция: к БД не применялся.
-- Одна компания. users объединяет сотрудника и учётную запись.
-- UUID генерирует приложение; все моменты времени передаются с часовым поясом.
-- Каскадное удаление рабочих данных не используется. Сотрудники деактивируются.

BEGIN;

CREATE TABLE users (
    id uuid PRIMARY KEY,
    full_name text NOT NULL CHECK (btrim(full_name) <> ''),
    email text NOT NULL CHECK (btrim(email) <> '' AND email = lower(btrim(email))),
    password_hash text NOT NULL,
    phone text,
    role text NOT NULL CHECK (role IN ('admin', 'manager', 'lawyer')),
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (email)
);

CREATE TABLE clients (
    id uuid PRIMARY KEY,
    type text NOT NULL CHECK (type IN ('individual', 'legal_entity')),
    display_name text NOT NULL CHECK (btrim(display_name) <> ''),
    -- Для MVP ФИО хранится целиком. Паспортные данные не собираем.
    inn text,
    kpp text,
    ogrn text,
    legal_address text,
    note text,
    responsible_id uuid NOT NULL REFERENCES users(id),
    created_by uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (type = 'legal_entity' OR (kpp IS NULL AND ogrn IS NULL AND legal_address IS NULL))
);

CREATE TABLE client_contacts (
    id uuid PRIMARY KEY,
    client_id uuid NOT NULL REFERENCES clients(id),
    kind text NOT NULL CHECK (kind IN ('phone', 'email')),
    value text NOT NULL CHECK (btrim(value) <> ''),
    -- Для поиска: нормализованный телефон / email. Нормализация в приложении.
    normalized_value text NOT NULL CHECK (btrim(normalized_value) <> ''),
    contact_person text,
    position text,
    is_primary boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (client_id, kind, normalized_value)
);
CREATE UNIQUE INDEX client_contacts_primary_idx
    ON client_contacts(client_id, kind) WHERE is_primary;
CREATE INDEX client_contacts_search_idx ON client_contacts(normalized_value);
CREATE INDEX clients_responsible_idx ON clients(responsible_id);
-- Между разными клиентами телефон/email/ИНН не уникальны: совпадение — повод
-- показать предупреждение, но не запрещать создание клиента.

CREATE TABLE matters (
    id uuid PRIMARY KEY,
    number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    client_id uuid NOT NULL REFERENCES clients(id),
    subject text NOT NULL CHECK (btrim(subject) <> ''),
    description text NOT NULL CHECK (btrim(description) <> ''),
    responsible_id uuid NOT NULL REFERENCES users(id),
    status text NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'in_progress', 'waiting', 'closed', 'cancelled')),
    waiting_reason text,
    due_date date,
    closed_at timestamptz,
    created_by uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status <> 'waiting' OR nullif(btrim(waiting_reason), '') IS NOT NULL),
    CHECK ((status IN ('closed', 'cancelled')) = (closed_at IS NOT NULL))
);
CREATE INDEX matters_client_idx ON matters(client_id);
CREATE INDEX matters_responsible_status_idx ON matters(responsible_id, status);
CREATE INDEX matters_due_idx ON matters(due_date)
    WHERE status NOT IN ('closed', 'cancelled');

CREATE TABLE tasks (
    id uuid PRIMARY KEY,
    matter_id uuid NOT NULL REFERENCES matters(id),
    title text NOT NULL CHECK (btrim(title) <> ''),
    description text,
    assignee_id uuid NOT NULL REFERENCES users(id),
    status text NOT NULL DEFAULT 'todo'
        CHECK (status IN ('todo', 'in_progress', 'done', 'cancelled')),
    due_at timestamptz NOT NULL,
    completed_at timestamptz,
    created_by uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'done') = (completed_at IS NOT NULL)),
    -- Составной ключ нужен для связи подтверждённого предложения ИИ ниже.
    UNIQUE (matter_id, id)
);
CREATE INDEX tasks_matter_idx ON tasks(matter_id);
CREATE INDEX tasks_assignee_idx ON tasks(assignee_id, status);
CREATE INDEX tasks_open_due_idx ON tasks(due_at)
    WHERE status IN ('todo', 'in_progress');
-- Просрочка: due_at < now() AND status IN ('todo', 'in_progress').
-- Отдельного статуса overdue и сохранённых счётчиков нет.

CREATE TABLE comments (
    id uuid PRIMARY KEY,
    matter_id uuid NOT NULL REFERENCES matters(id),
    author_id uuid NOT NULL REFERENCES users(id),
    -- Допускается комментарий только с файлами. Наличие текста ИЛИ файла
    -- проверяется приложением внутри транзакции создания комментария.
    body text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_matter_created_idx ON comments(matter_id, created_at, id);

CREATE TABLE files (
    id uuid PRIMARY KEY,
    original_name text NOT NULL CHECK (btrim(original_name) <> ''),
    storage_key text NOT NULL UNIQUE,
    mime_type text NOT NULL,
    size_bytes bigint NOT NULL CHECK (size_bytes > 0),
    uploaded_by uuid NOT NULL REFERENCES users(id),
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'ready', 'failed')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE comment_attachments (
    comment_id uuid NOT NULL REFERENCES comments(id),
    -- Один загруженный объект прикрепляется к одному комментарию.
    file_id uuid NOT NULL UNIQUE REFERENCES files(id),
    PRIMARY KEY (comment_id, file_id)
);
-- Файлы выдаются через проверку доступа к обращению, не публичные URL.
-- Подключать можно только ready-файлы своей загрузки; неподключённые загрузки
-- удаляет фоновая уборка после установленного срока хранения.

CREATE TABLE activity_events (
    id uuid PRIMARY KEY,
    matter_id uuid REFERENCES matters(id),
    actor_id uuid NOT NULL REFERENCES users(id),
    entity_type text NOT NULL
        CHECK (entity_type IN ('user', 'client', 'matter', 'task', 'comment', 'ai_suggestion')),
    entity_id uuid NOT NULL,
    action text NOT NULL,
    -- Только разрешённые поля изменения. Пароли, токены и полный ИИ-контекст
    -- сюда не попадают. Событие создаётся в транзакции бизнес-изменения.
    changes jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(changes) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_matter_created_idx ON activity_events(matter_id, created_at, id);
CREATE INDEX activity_entity_idx ON activity_events(entity_type, entity_id);

CREATE TABLE sessions (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id),
    token_hash text NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (expires_at > created_at)
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE ai_runs (
    id uuid PRIMARY KEY,
    matter_id uuid NOT NULL REFERENCES matters(id),
    requested_by uuid NOT NULL REFERENCES users(id),
    action text NOT NULL CHECK (action IN ('summarize', 'suggest_tasks')),
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
    provider text NOT NULL,
    model text NOT NULL,
    prompt_version text NOT NULL,
    -- Ссылки на записи и их версии/updated_at, использованные при генерации.
    -- Сам текст запроса с данными клиентов по умолчанию не дублируем.
    source_refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_refs) = 'array'),
    result jsonb,
    error_code text,
    input_tokens integer CHECK (input_tokens >= 0),
    output_tokens integer CHECK (output_tokens >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    CHECK ((status IN ('succeeded', 'failed')) = (finished_at IS NOT NULL)),
    CHECK (status <> 'succeeded' OR result IS NOT NULL),
    CHECK (status <> 'failed' OR error_code IS NOT NULL),
    UNIQUE (matter_id, id)
);
CREATE INDEX ai_runs_matter_created_idx ON ai_runs(matter_id, created_at, id);
CREATE INDEX ai_runs_queue_idx ON ai_runs(created_at) WHERE status = 'queued';

CREATE TABLE ai_suggestions (
    id uuid PRIMARY KEY,
    matter_id uuid NOT NULL,
    run_id uuid NOT NULL,
    title text NOT NULL CHECK (btrim(title) <> ''),
    description text,
    -- Необязательный предложенный срок. Сотрудник задаёт/подтверждает его
    -- вместе с исполнителем перед созданием задачи.
    proposed_due_at timestamptz,
    source_refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_refs) = 'array'),
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'rejected')),
    reviewed_by uuid REFERENCES users(id),
    reviewed_at timestamptz,
    task_id uuid UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (matter_id, run_id) REFERENCES ai_runs(matter_id, id),
    FOREIGN KEY (matter_id, task_id) REFERENCES tasks(matter_id, id),
    CHECK ((status = 'accepted') = (task_id IS NOT NULL)),
    CHECK ((status <> 'pending') = (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
    CHECK (status <> 'pending' OR (reviewed_by IS NULL AND reviewed_at IS NULL))
);
CREATE INDEX ai_suggestions_run_idx ON ai_suggestions(run_id);

-- ПРАВИЛА ПРИКЛАДНОГО СЛОЯ NESTJS
--
-- 1. Доступ: admin/manager видят все рабочие записи. lawyer видит обращение,
--    если responsible_id = его id ИЛИ есть задача с assignee_id = его id.
--    Для MVP участие сохраняет чтение после завершения задачи, пока назначение
--    не изменено. Доступ вычисляется на сервере для списков, карточек, файлов,
--    истории и ИИ. Смена назначения отзывает доступ, если других оснований нет.
--    Само авторство доступа не даёт. Деактивированный пользователь доступа не имеет.
--
-- 2. Клиент доступен его ответственному или через доступное обращение.
--    В карточке и счётчиках видны только доступные обращения/задачи.
--    Общие данные редактирует ответственный за клиента либо admin/manager.
--    При создании нового клиента ответственный по умолчанию текущий сотрудник.
--    Глобальный поиск для юриста не раскрывает чужих клиентов. Поиск дублей
--    по недоступным клиентам решает руководитель, без раскрытия их данных юристу.
--
-- 3. Обращение создаётся по доступному клиенту; responsible_id по умолчанию
--    текущий сотрудник. Юрист создаёт обращение на себя; передаёт его только
--    текущий ответственный либо admin/manager. Клиента обращения после создания
--    в MVP не меняем. Все назначения — только активным сотрудникам.
--
-- 4. Задачи создаёт/редактирует/переназначает ответственный за обращение
--    или admin/manager. Исполнитель меняет только статус своей задачи.
--    Он читает всё обращение и комментирует его, но не меняет чужие задачи.
--    При создании assignee_id по умолчанию ответственный за обращение.
--
-- 5. Переходы обращения:
--    new -> in_progress | cancelled;
--    in_progress -> waiting | closed | cancelled;
--    waiting -> in_progress | closed | cancelled;
--    closed/cancelled -> in_progress (повторное открытие, причина обязательна
--    в событии истории). waiting требует причины; при выходе причина очищается.
--    Закрытие/отмена запрещены, пока есть todo/in_progress задачи.
--    Автоматически закрывать задачи или обращение не нужно.
--
-- 6. Переходы задачи:
--    todo -> in_progress | done | cancelled;
--    in_progress -> todo | done | cancelled;
--    done/cancelled -> todo (повторное открытие).
--    Исполнитель не отменяет и не открывает задачу повторно; эти действия —
--    у ответственного за обращение и admin/manager.
--    В закрытом/отменённом обращении задачи не создаются и не меняются:
--    сначала нужно открыть обращение. Чтение и комментарии разрешены.
--
-- 7. Закрытие обращения и любые изменения задач сериализуются блокировкой
--    строки matters в транзакции. Это исключает создание открытой задачи
--    одновременно с закрытием. completed_at/closed_at выставляет сервер.
--    updated_at обновляет сервер при каждой записи; для редактирования
--    используются условные обновления по предыдущему updated_at (конфликт 409).
--
-- 8. Комментарии в MVP неизменяемые. Сначала загрузка файла, затем атомарное
--    создание комментария и связей. Размер/тип проверяет сервер.
--    Нельзя присоединить чужую загрузку или скачать файл через обход обращения.
--
-- 9. Деактивация сотрудника разрешена admin. Сначала нужно передать его
--    клиентов, незакрытые обращения и открытые задачи. Завершённые назначения
--    и авторство сохраняются. Сессии отзываются в той же транзакции.
--    Последнего активного admin деактивировать/понизить нельзя.
--
-- 10. ИИ: сводку запрашивает любой имеющий доступ к обращению. Предложение
--     задач запрашивает/подтверждает ответственный за обращение или admin/manager.
--     Перед обработкой, чтением результата и подтверждением повторно проверяется
--     доступ. Контекст: описание, комментарии, задачи; содержимое файлов не читается.
--     Результат — черновик. Модель не выполняет команды и не меняет рабочие записи.
--     Ссылки на источники проверяются по переданному контексту на сервере.
--     При подтверждении: блокировка matters, затем ai_suggestions FOR UPDATE,
--     проверка pending, создание задачи, accepted/task_id и событие — одна
--     транзакция. Повторный запрос возвращает уже созданную задачу.
--     Отклонённое предложение не принимается повторно. Нельзя подтвердить
--     предложение для закрытого обращения или от незавершённого suggest_tasks run.
--
-- 11. Сроки и форматы: на API ISO 8601, в БД timestamptz; дата due_date
--     остаётся календарной датой. Рабочий часовой пояс задаётся конфигурацией
--     компании. Сроки из прошлого допустимы и сразу показываются просроченными.
--     Номер обращения для отображения отделён от внутреннего UUID.
--
-- 12. Удаление клиентов/обращений/задач/сотрудников в MVP не предоставляется.
--     Изменение ролей — admin. Создание сотрудников — admin. Руководитель
--     видит рабочий справочник сотрудников, но не управляет учётными записями.
--     Ограничения длины полей, объёма загрузок и ИИ-контекста задаются в DTO
--     и конфигурации до реализации API; это не неограниченные пользовательские вводы.

COMMIT;
