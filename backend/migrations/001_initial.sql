-- LibertyConsult MVP без ИИ. Транзакцией управляет runner.
CREATE TABLE users (
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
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
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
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
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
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
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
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
        CHECK (entity_type IN ('user', 'client', 'matter', 'task', 'comment')),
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


-- История намеренно не содержит FK на полиморфный entity_id.
-- Доступ по актёру/сущности проверяет сервис.
CREATE INDEX activity_actor_idx ON activity_events(actor_id);
CREATE INDEX files_cleanup_idx ON files(created_at);

CREATE TABLE login_attempts (
    key_hash text PRIMARY KEY,
    attempts integer NOT NULL CHECK (attempts > 0),
    window_start timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_window_idx ON login_attempts(window_start);
