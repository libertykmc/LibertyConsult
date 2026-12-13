import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { config } from './config';

export type Queryable = Pick<PoolClient, 'query'>;
// DATE — календарная дата, не момент времени. Не преобразовывать её в Date:
// иначе JSON в часовом поясе восточнее UTC может показать предыдущий день.
types.setTypeParser(1082, (value: string) => value);
@Injectable()
export class Db implements OnModuleDestroy {
  readonly pool: Pool;
  constructor() {
    this.pool = new Pool({
      connectionString: config().databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
    this.pool.on('error', () => console.error('PostgreSQL idle connection error'));
  }
  query<T extends QueryResultRow = any>(sql: string, params: unknown[] = []) {
    return this.pool.query<T>(sql, params);
  }
  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL lock_timeout = '5s'");
      await c.query("SET LOCAL statement_timeout = '15s'");
      // MVP: единый порядок записей исключает гонки доступа, передачи и закрытия.
      // При росте нагрузки заменить на согласованные блокировки строк.
      await c.query('SELECT pg_advisory_xact_lock(67201941)');
      const result = await fn(c);
      await c.query('COMMIT');
      return result;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  async onModuleDestroy() {
    await this.pool.end();
  }
}
