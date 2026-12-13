import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';
import { Db, Queryable } from './db';
import { Actor, audit, clientAccess, matterAccess, privileged } from './common';
import { hashPassword } from './auth';
import {
  ClientCreateDto,
  ClientUpdateDto,
  ContactsDto,
  ContactDto,
  DeactivateDto,
  MatterCreateDto,
  MatterStatusDto,
  MatterUpdateDto,
  PageQuery,
  TaskCreateDto,
  TaskStatusDto,
  TaskUpdateDto,
  UserCreateDto,
  UserUpdateDto,
} from './dto';

const userFields = 'id,full_name,email,phone,role,is_active,version,created_at,updated_at';
const terminal = (status: string) => ['closed', 'cancelled'].includes(status);
const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class CrmService {
  constructor(@Inject(Db) readonly db: Db) {}
  private requireAdmin(u: Actor) {
    if (u.role !== 'admin') throw new ForbiddenException();
  }
  async write<T>(actor: Actor, fn: (c: PoolClient, u: Actor) => Promise<T>) {
    return this.db.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT u.id,u.full_name,u.email,u.role,s.id AS session_id
        FROM users u JOIN sessions s ON s.user_id=u.id
        WHERE u.id=$1 AND u.is_active AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>now()`,
        [actor.id, actor.session_id],
      );
      if (!rows[0]) throw new UnauthorizedException('Session no longer valid');
      return fn(c, rows[0]);
    });
  }
  async active(c: Queryable, id: string) {
    const result = await c.query('SELECT id FROM users WHERE id=$1 AND is_active', [id]);
    if (!result.rows[0]) throw new BadRequestException('Assignee must be an active employee');
  }
  private version(row: any, version: number) {
    if (row.version !== version) throw new ConflictException('Version conflict; refresh and retry');
  }
  async matter(c: Queryable, u: Actor, id: string, lock = false) {
    const { rows } = await c.query(
      `SELECT m.* FROM matters m WHERE m.id=$1
      ${privileged(u) ? '' : `AND ${matterAccess('m', '$2')}`} ${lock ? 'FOR UPDATE' : ''}`,
      privileged(u) ? [id] : [id, u.id],
    );
    if (!rows[0]) throw new NotFoundException('Matter not found');
    return rows[0];
  }
  manage(u: Actor, matter: any) {
    if (!privileged(u) && matter.responsible_id !== u.id) throw new ForbiddenException();
  }
  private open(matter: any) {
    if (terminal(matter.status)) throw new ConflictException('Reopen the matter first');
  }
  async client(c: Queryable, u: Actor, id: string, lock = false) {
    const { rows } = await c.query(
      `SELECT cl.* FROM clients cl WHERE cl.id=$1
      ${privileged(u) ? '' : `AND ${clientAccess('cl', '$2')}`} ${lock ? 'FOR UPDATE' : ''}`,
      privileged(u) ? [id] : [id, u.id],
    );
    if (!rows[0]) throw new NotFoundException('Client not found');
    return rows[0];
  }

  async users(u: Actor, q: PageQuery) {
    // Юристу доступен только безопасный справочник для выбора исполнителя.
    const fields = privileged(u) ? userFields : 'id,full_name,role,is_active';
    return (
      await this.db.query(
        `SELECT ${fields} FROM users
      WHERE ($1='' OR full_name ILIKE $1) ${privileged(u) ? '' : 'AND is_active'}
      ORDER BY full_name,id LIMIT $2 OFFSET $3`,
        [q.q ? `%${escapeLike(q.q)}%` : '', q.limit, q.offset],
      )
    ).rows;
  }
  async user(u: Actor, id: string) {
    if (!privileged(u) && u.id !== id) throw new ForbiddenException();
    const row = (await this.db.query(`SELECT ${userFields} FROM users WHERE id=$1`, [id])).rows[0];
    if (!row) throw new NotFoundException('Employee not found');
    return row;
  }
  async createUser(actor: Actor, dto: UserCreateDto) {
    const hash = await hashPassword(dto.password);
    return this.write(actor, async (c, u) => {
      this.requireAdmin(u);
      const id = randomUUID();
      const { rows } = await c.query(
        `INSERT INTO users(id,full_name,email,password_hash,phone,role)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING ${userFields}`,
        [id, dto.full_name, dto.email, hash, dto.phone ?? null, dto.role],
      );
      await audit(c, u, 'user', id, 'created', { role: dto.role });
      return rows[0];
    });
  }
  async updateUser(actor: Actor, id: string, dto: UserUpdateDto) {
    const hash = dto.password ? await hashPassword(dto.password) : undefined;
    return this.write(actor, async (c, u) => {
      this.requireAdmin(u);
      const old = (await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!old) throw new NotFoundException('Employee not found');
      this.version(old, dto.version);
      if (old.role === 'admin' && dto.role && dto.role !== 'admin' && old.is_active) {
        const count = (await c.query("SELECT count(*) FROM users WHERE role='admin' AND is_active"))
          .rows[0].count;
        if (Number(count) <= 1)
          throw new ConflictException('Cannot demote the last active administrator');
      }
      const { rows } = await c.query(
        `UPDATE users SET full_name=$2,email=$3,phone=$4,role=$5,
        password_hash=$6,version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING ${userFields}`,
        [
          id,
          dto.full_name ?? old.full_name,
          dto.email ?? old.email,
          dto.phone ?? old.phone,
          dto.role ?? old.role,
          hash ?? old.password_hash,
        ],
      );
      if (hash || (dto.role && dto.role !== old.role) || (dto.email && dto.email !== old.email)) {
        await c.query(
          'UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
          [id],
        );
      }
      const changes: Record<string, unknown> = {};
      for (const key of ['full_name', 'email', 'phone', 'role']) {
        if (old[key] !== rows[0][key]) changes[key] = { from: old[key], to: rows[0][key] };
      }
      if (hash) changes.password_changed = true;
      await audit(c, u, 'user', id, 'updated', changes);
      return rows[0];
    });
  }
  async deactivate(actor: Actor, id: string, dto: DeactivateDto) {
    return this.write(actor, async (c, u) => {
      this.requireAdmin(u);
      const old = (await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!old) throw new NotFoundException('Employee not found');
      this.version(old, dto.version);
      if (!old.is_active) throw new ConflictException('Employee already inactive');
      if (
        old.role === 'admin' &&
        Number(
          (await c.query("SELECT count(*) FROM users WHERE role='admin' AND is_active")).rows[0]
            .count,
        ) <= 1
      )
        throw new ConflictException('Cannot deactivate the last active administrator');
      if (dto.transfer_to === id) throw new BadRequestException('Choose another employee');
      if (dto.transfer_to) await this.active(c, dto.transfer_to);
      const clients = (await c.query('SELECT id FROM clients WHERE responsible_id=$1', [id])).rows;
      const matters = (
        await c.query(
          "SELECT id FROM matters WHERE responsible_id=$1 AND status NOT IN ('closed','cancelled')",
          [id],
        )
      ).rows;
      const tasks = (
        await c.query(
          "SELECT id,matter_id FROM tasks WHERE assignee_id=$1 AND status IN ('todo','in_progress')",
          [id],
        )
      ).rows;
      if ((clients.length || matters.length || tasks.length) && !dto.transfer_to)
        throw new ConflictException('Active work requires transfer_to');
      for (const item of clients) {
        await c.query(
          'UPDATE clients SET responsible_id=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
          [item.id, dto.transfer_to],
        );
        await audit(c, u, 'client', item.id, 'responsible_changed', {
          from: id,
          to: dto.transfer_to,
        });
      }
      for (const item of matters) {
        await c.query(
          'UPDATE matters SET responsible_id=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
          [item.id, dto.transfer_to],
        );
        await audit(
          c,
          u,
          'matter',
          item.id,
          'responsible_changed',
          { from: id, to: dto.transfer_to },
          item.id,
        );
      }
      for (const item of tasks) {
        await c.query(
          'UPDATE tasks SET assignee_id=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
          [item.id, dto.transfer_to],
        );
        await audit(
          c,
          u,
          'task',
          item.id,
          'assignee_changed',
          { from: id, to: dto.transfer_to },
          item.matter_id,
        );
      }
      const row = (
        await c.query(
          `UPDATE users SET is_active=false,version=version+1,updated_at=clock_timestamp()
        WHERE id=$1 RETURNING ${userFields}`,
          [id],
        )
      ).rows[0];
      await c.query(
        'UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
        [id],
      );
      await audit(c, u, 'user', id, 'deactivated', { transfer_to: dto.transfer_to ?? null });
      return row;
    });
  }

  async clients(u: Actor, q: PageQuery) {
    const params: unknown[] = [u.id, q.q ? `%${escapeLike(q.q)}%` : ''];
    const conditions = [privileged(u) ? '$1::uuid IS NOT NULL' : clientAccess('cl', '$1')];
    conditions.push(`($2='' OR cl.display_name ILIKE $2 OR EXISTS
      (SELECT 1 FROM client_contacts cc WHERE cc.client_id=cl.id AND
      (cc.value ILIKE $2 OR cc.normalized_value ILIKE $2)))`);
    if (q.responsible_id) {
      params.push(q.responsible_id);
      conditions.push(`cl.responsible_id=$${params.length}`);
    }
    params.push(q.limit, q.offset);
    return (
      await this.db.query(
        `SELECT cl.*, COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id',cc.id,'kind',cc.kind,'value',cc.value,'is_primary',cc.is_primary,
        'contact_person',cc.contact_person,'position',cc.position) ORDER BY cc.kind,cc.is_primary DESC,cc.id)
        FROM client_contacts cc WHERE cc.client_id=cl.id),'[]'::jsonb) AS contacts
        FROM clients cl WHERE ${conditions.join(' AND ')}
      ORDER BY cl.created_at DESC,cl.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      )
    ).rows;
  }
  async clientDetail(u: Actor, id: string) {
    const client = await this.client(this.db.pool, u, id);
    const contacts = (
      await this.db.query(
        'SELECT * FROM client_contacts WHERE client_id=$1 ORDER BY kind,is_primary DESC,id',
        [id],
      )
    ).rows;
    const counts = (
      await this.db.query(
        `SELECT count(*) AS matters,
      count(*) FILTER(WHERE m.status NOT IN ('closed','cancelled')) AS active_matters
      FROM matters m WHERE m.client_id=$1 ${privileged(u) ? '' : `AND ${matterAccess('m', '$2')}`}`,
        privileged(u) ? [id] : [id, u.id],
      )
    ).rows[0];
    return { ...client, contacts, counts };
  }
  async createClient(actor: Actor, dto: ClientCreateDto) {
    return this.write(actor, async (c, u) => {
      const responsible = dto.responsible_id ?? u.id;
      if (!privileged(u) && responsible !== u.id) throw new ForbiddenException();
      await this.active(c, responsible);
      const id = randomUUID();
      const row = (
        await c.query(
          `INSERT INTO clients(id,type,display_name,inn,kpp,ogrn,legal_address,note,responsible_id,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [
            id,
            dto.type,
            dto.display_name,
            dto.inn ?? null,
            dto.kpp ?? null,
            dto.ogrn ?? null,
            dto.legal_address ?? null,
            dto.note ?? null,
            responsible,
            u.id,
          ],
        )
      ).rows[0];
      await audit(c, u, 'client', id, 'created');
      const contacts = dto.contacts ? await this.replaceContacts(c, u, id, dto.contacts) : [];
      return { ...row, contacts };
    });
  }
  async updateClient(actor: Actor, id: string, dto: ClientUpdateDto) {
    return this.write(actor, async (c, u) => {
      const old = await this.client(c, u, id, true);
      this.manage(u, old);
      this.version(old, dto.version);
      const data = { ...old, ...dto };
      await this.active(c, data.responsible_id);
      if (data.type === 'individual' && old.type === 'legal_entity') {
        data.kpp = null;
        data.ogrn = null;
        data.legal_address = null;
      }
      const row = (
        await c.query(
          `UPDATE clients SET type=$2,display_name=$3,inn=$4,kpp=$5,ogrn=$6,
        legal_address=$7,note=$8,responsible_id=$9,version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
          [
            id,
            data.type,
            data.display_name,
            data.inn,
            data.kpp,
            data.ogrn,
            data.legal_address,
            data.note,
            data.responsible_id,
          ],
        )
      ).rows[0];
      await audit(
        c,
        u,
        'client',
        id,
        'updated',
        this.changes(old, row, [
          'type',
          'display_name',
          'inn',
          'kpp',
          'ogrn',
          'legal_address',
          'note',
          'responsible_id',
        ]),
      );
      if (dto.contacts !== undefined) await this.replaceContacts(c, u, id, dto.contacts);
      return row;
    });
  }
  private async replaceContacts(c: PoolClient, u: Actor, id: string, contacts: ContactDto[]) {
    const primary = new Set<string>();
    const unique = new Set<string>();
    const values = contacts.map((item) => {
      const normalized =
        item.kind === 'email' ? item.value.toLowerCase() : item.value.replace(/[^\d+]/g, '');
      if (item.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))
        throw new BadRequestException('Invalid contact email');
      if (item.kind === 'phone' && !/^\+?\d{7,15}$/.test(normalized))
        throw new BadRequestException('Invalid contact phone');
      const canonical = item.kind === 'phone' ? normalized.replace(/^\+/, '') : normalized;
      const key = `${item.kind}:${canonical}`;
      if (unique.has(key)) throw new BadRequestException('Duplicate contact');
      unique.add(key);
      if (item.is_primary && primary.has(item.kind))
        throw new BadRequestException('Only one primary contact per kind');
      if (item.is_primary) primary.add(item.kind);
      return { ...item, normalized: canonical };
    });
    const before = (
      await c.query(
        'SELECT kind,value,contact_person,position,is_primary FROM client_contacts WHERE client_id=$1',
        [id],
      )
    ).rows;
    await c.query('DELETE FROM client_contacts WHERE client_id=$1', [id]);
    for (const item of values)
      await c.query(
        `INSERT INTO client_contacts(id,client_id,kind,value,normalized_value,contact_person,position,is_primary)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          randomUUID(),
          id,
          item.kind,
          item.value,
          item.normalized,
          item.contact_person ?? null,
          item.position ?? null,
          item.is_primary ?? false,
        ],
      );
    await audit(c, u, 'client', id, 'contacts_updated', { from: before, to: contacts });
    return (
      await c.query(
        'SELECT * FROM client_contacts WHERE client_id=$1 ORDER BY kind,is_primary DESC,id',
        [id],
      )
    ).rows;
  }
  async contacts(actor: Actor, id: string, dto: ContactsDto) {
    return this.write(actor, async (c, u) => {
      const client = await this.client(c, u, id, true);
      this.manage(u, client);
      this.version(client, dto.version);
      const contacts = await this.replaceContacts(c, u, id, dto.contacts);
      await c.query(
        'UPDATE clients SET version=version+1,updated_at=clock_timestamp() WHERE id=$1',
        [id],
      );
      return { contacts, version: client.version + 1 };
    });
  }
  private changes(old: any, row: any, fields: string[]) {
    const changes: Record<string, unknown> = {};
    for (const key of fields)
      if (JSON.stringify(old[key]) !== JSON.stringify(row[key]))
        changes[key] = { from: old[key], to: row[key] };
    return changes;
  }

  async matters(u: Actor, q: PageQuery) {
    const p: unknown[] = [u.id, q.q ? `%${escapeLike(q.q)}%` : ''];
    const conditions = [
      privileged(u) ? '$1::uuid IS NOT NULL' : matterAccess('m', '$1'),
      `($2='' OR m.subject ILIKE $2 OR cl.display_name ILIKE $2 OR m.number::text ILIKE $2)`,
    ];
    for (const [field, value] of [
      ['status', q.status],
      ['responsible_id', q.responsible_id],
      ['client_id', q.client_id],
    ]) {
      if (value) {
        p.push(value);
        conditions.push(`m.${field}=$${p.length}`);
      }
    }
    if (q.view === 'current') conditions.push("m.status NOT IN ('closed','cancelled')");
    if (q.view === 'overdue')
      conditions.push(
        "m.status NOT IN ('closed','cancelled') AND m.due_date < (now() AT TIME ZONE $" +
          p.push(process.env.COMPANY_TIMEZONE ?? 'Europe/Moscow') +
          ')::date',
      );
    if (q.view === 'upcoming')
      conditions.push(
        "m.status NOT IN ('closed','cancelled') AND m.due_date BETWEEN (now() AT TIME ZONE $" +
          p.push(process.env.COMPANY_TIMEZONE ?? 'Europe/Moscow') +
          ')::date AND (now() AT TIME ZONE $' +
          p.length +
          ')::date+7',
      );
    p.push(q.limit, q.offset);
    return (
      await this.db.query(
        `SELECT m.*,cl.display_name AS client_name,u.full_name AS responsible_name
      FROM matters m JOIN clients cl ON cl.id=m.client_id JOIN users u ON u.id=m.responsible_id
      WHERE ${conditions.join(' AND ')} ORDER BY m.created_at DESC,m.id LIMIT $${p.length - 1} OFFSET $${p.length}`,
        p,
      )
    ).rows;
  }
  async createMatter(actor: Actor, dto: MatterCreateDto) {
    return this.write(actor, async (c, u) => {
      await this.client(c, u, dto.client_id);
      const responsible = dto.responsible_id ?? u.id;
      if (!privileged(u) && responsible !== u.id) throw new ForbiddenException();
      await this.active(c, responsible);
      const id = randomUUID();
      const row = (
        await c.query(
          `INSERT INTO matters(id,client_id,subject,description,responsible_id,due_date,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [
            id,
            dto.client_id,
            dto.subject,
            dto.description,
            responsible,
            dto.due_date ?? null,
            u.id,
          ],
        )
      ).rows[0];
      await audit(c, u, 'matter', id, 'created', {}, id);
      return row;
    });
  }
  async updateMatter(actor: Actor, id: string, dto: MatterUpdateDto) {
    return this.write(actor, async (c, u) => {
      const old = await this.matter(c, u, id, true);
      this.manage(u, old);
      this.version(old, dto.version);
      // Закрытое обращение бывшего сотрудника должно оставаться доступным
      // для передачи и последующего повторного открытия руководителем.
      if (
        terminal(old.status) &&
        (dto.responsible_id === undefined ||
          dto.subject !== undefined ||
          dto.description !== undefined ||
          dto.due_date !== undefined)
      ) {
        throw new ConflictException('Only responsible reassignment is allowed on a closed matter');
      }
      const data = { ...old, ...dto };
      await this.active(c, data.responsible_id);
      const row = (
        await c.query(
          `UPDATE matters SET subject=$2,description=$3,responsible_id=$4,due_date=$5,
        version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
          [id, data.subject, data.description, data.responsible_id, data.due_date],
        )
      ).rows[0];
      await audit(
        c,
        u,
        'matter',
        id,
        'updated',
        this.changes(old, row, ['subject', 'description', 'responsible_id', 'due_date']),
        id,
      );
      return row;
    });
  }
  async matterStatus(actor: Actor, id: string, dto: MatterStatusDto) {
    return this.write(actor, async (c, u) => {
      const old = await this.matter(c, u, id, true);
      this.manage(u, old);
      this.version(old, dto.version);
      const transitions: Record<string, string[]> = {
        new: ['in_progress', 'cancelled'],
        in_progress: ['waiting', 'closed', 'cancelled'],
        waiting: ['in_progress', 'closed', 'cancelled'],
        closed: ['in_progress'],
        cancelled: ['in_progress'],
      };
      if (!transitions[old.status].includes(dto.status))
        throw new ConflictException('Invalid matter status transition');
      if ((dto.status === 'waiting' || terminal(old.status)) && !dto.reason)
        throw new BadRequestException('Reason is required');
      if (
        terminal(dto.status) &&
        (
          await c.query(
            "SELECT 1 FROM tasks WHERE matter_id=$1 AND status IN ('todo','in_progress') LIMIT 1",
            [id],
          )
        ).rowCount
      )
        throw new ConflictException('Complete or cancel open tasks first');
      if (terminal(old.status)) await this.active(c, old.responsible_id);
      const row = (
        await c.query(
          `UPDATE matters SET status=$2,waiting_reason=$3,closed_at=$4,
        version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
          [
            id,
            dto.status,
            dto.status === 'waiting' ? dto.reason : null,
            terminal(dto.status) ? new Date() : null,
          ],
        )
      ).rows[0];
      await audit(
        c,
        u,
        'matter',
        id,
        'status_changed',
        { from: old.status, to: dto.status, reason: dto.reason ?? null },
        id,
      );
      return row;
    });
  }

  async tasks(u: Actor, q: PageQuery) {
    const p: unknown[] = [u.id];
    const conditions = [privileged(u) ? '$1::uuid IS NOT NULL' : matterAccess('m', '$1')];
    for (const [field, value] of [
      ['status', q.status],
      ['assignee_id', q.assignee_id],
      ['matter_id', q.matter_id],
    ]) {
      if (value) {
        p.push(value);
        conditions.push(`t.${field}=$${p.length}`);
      }
    }
    if (q.client_id) {
      p.push(q.client_id);
      conditions.push(`m.client_id=$${p.length}`);
    }
    if (q.q) {
      p.push(`%${escapeLike(q.q)}%`);
      conditions.push(`t.title ILIKE $${p.length}`);
    }
    if (q.view && q.view !== 'all') conditions.push("t.status IN ('todo','in_progress')");
    if (q.view === 'overdue') conditions.push('t.due_at<now()');
    if (q.view === 'upcoming')
      conditions.push("t.due_at BETWEEN now() AND now()+interval '7 days'");
    p.push(q.limit, q.offset);
    return (
      await this.db.query(
        `SELECT t.*,m.number AS matter_number,m.subject AS matter_subject,
      m.client_id,cl.display_name AS client_name,u.full_name AS assignee_name,
      (t.due_at<now() AND t.status IN ('todo','in_progress')) AS overdue
      FROM tasks t JOIN matters m ON m.id=t.matter_id JOIN clients cl ON cl.id=m.client_id
      JOIN users u ON u.id=t.assignee_id WHERE ${conditions.join(' AND ')}
      ORDER BY t.due_at,t.id LIMIT $${p.length - 1} OFFSET $${p.length}`,
        p,
      )
    ).rows;
  }
  async task(u: Actor, id: string) {
    const row = (await this.db.query('SELECT * FROM tasks WHERE id=$1', [id])).rows[0];
    if (!row) throw new NotFoundException('Task not found');
    await this.matter(this.db.pool, u, row.matter_id);
    return {
      ...row,
      overdue:
        new Date(row.due_at).getTime() < Date.now() && ['todo', 'in_progress'].includes(row.status),
    };
  }
  async createTask(actor: Actor, dto: TaskCreateDto) {
    return this.write(actor, async (c, u) => {
      const m = await this.matter(c, u, dto.matter_id, true);
      this.manage(u, m);
      this.open(m);
      const assignee = dto.assignee_id ?? m.responsible_id;
      await this.active(c, assignee);
      const id = randomUUID();
      const row = (
        await c.query(
          `INSERT INTO tasks(id,matter_id,title,description,assignee_id,due_at,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [id, m.id, dto.title, dto.description ?? null, assignee, dto.due_at, u.id],
        )
      ).rows[0];
      await audit(c, u, 'task', id, 'created', {}, m.id);
      return row;
    });
  }
  async updateTask(actor: Actor, id: string, dto: TaskUpdateDto) {
    return this.write(actor, async (c, u) => {
      const old = (await c.query('SELECT * FROM tasks WHERE id=$1', [id])).rows[0];
      if (!old) throw new NotFoundException('Task not found');
      const m = await this.matter(c, u, old.matter_id, true);
      this.manage(u, m);
      this.open(m);
      this.version(old, dto.version);
      const data = { ...old, ...dto };
      await this.active(c, data.assignee_id);
      const row = (
        await c.query(
          `UPDATE tasks SET title=$2,description=$3,assignee_id=$4,due_at=$5,
        version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
          [id, data.title, data.description, data.assignee_id, data.due_at],
        )
      ).rows[0];
      await audit(
        c,
        u,
        'task',
        id,
        'updated',
        this.changes(old, row, ['title', 'description', 'assignee_id', 'due_at']),
        m.id,
      );
      return row;
    });
  }
  async taskStatus(actor: Actor, id: string, dto: TaskStatusDto) {
    return this.write(actor, async (c, u) => {
      const old = (await c.query('SELECT * FROM tasks WHERE id=$1', [id])).rows[0];
      if (!old) throw new NotFoundException('Task not found');
      const m = await this.matter(c, u, old.matter_id, true);
      this.open(m);
      this.version(old, dto.version);
      const manager = privileged(u) || m.responsible_id === u.id;
      if (!manager && old.assignee_id !== u.id) throw new ForbiddenException();
      const transitions: Record<string, string[]> = {
        todo: ['in_progress', 'done', 'cancelled'],
        in_progress: ['todo', 'done', 'cancelled'],
        done: ['todo'],
        cancelled: ['todo'],
      };
      if (!transitions[old.status].includes(dto.status))
        throw new ConflictException('Invalid task status transition');
      if (!manager && (dto.status === 'cancelled' || ['done', 'cancelled'].includes(old.status)))
        throw new ForbiddenException();
      if (dto.status === 'todo') await this.active(c, old.assignee_id);
      const row = (
        await c.query(
          `UPDATE tasks SET status=$2,completed_at=$3,version=version+1,
        updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
          [id, dto.status, dto.status === 'done' ? new Date() : null],
        )
      ).rows[0];
      await audit(c, u, 'task', id, 'status_changed', { from: old.status, to: dto.status }, m.id);
      return row;
    });
  }
  async history(u: Actor, id: string, q: PageQuery) {
    await this.matter(this.db.pool, u, id);
    return (
      await this.db.query(
        `SELECT a.*,u.full_name AS actor_name FROM activity_events a
      JOIN users u ON u.id=a.actor_id WHERE matter_id=$1 ORDER BY created_at,id LIMIT $2 OFFSET $3`,
        [id, q.limit, q.offset],
      )
    ).rows;
  }
  async dashboard(u: Actor) {
    const condition = privileged(u) ? 'true' : matterAccess('m', '$1');
    // $1 присутствует всегда: тип параметра задан даже у руководителя.
    return (
      await this.db.query(
        `SELECT
      (SELECT count(*) FROM matters m WHERE ${condition} AND m.status NOT IN ('closed','cancelled')) AS active_matters,
      (SELECT count(*) FROM tasks t JOIN matters m ON m.id=t.matter_id WHERE ${condition}
        AND t.status IN ('todo','in_progress') AND t.due_at<now()) AS overdue_tasks,
      (SELECT count(*) FROM tasks t JOIN matters m ON m.id=t.matter_id WHERE ${condition}
        AND t.status IN ('todo','in_progress') AND t.due_at BETWEEN now() AND now()+interval '7 days') AS upcoming_tasks
      WHERE $1::uuid IS NOT NULL`,
        [u.id],
      )
    ).rows[0];
  }
}
