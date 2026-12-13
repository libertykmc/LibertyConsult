import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Request, Response } from 'express';
import { Queryable } from './db';

export type Role = 'admin' | 'manager' | 'lawyer';
export interface Actor {
  id: string;
  full_name: string;
  email: string;
  role: Role;
  session_id: string;
}
export interface AuthRequest extends Request {
  actor: Actor;
  requestId: string;
}
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthRequest>().actor,
);
export const Public = () => SetMetadata('public', true);
export const privileged = (u: Actor) => u.role === 'admin' || u.role === 'manager';

// $n is a bound user UUID, not interpolated input. alias is a fixed internal name.
export function matterAccess(alias: string, param: string) {
  return `(${alias}.responsible_id = ${param} OR EXISTS
    (SELECT 1 FROM tasks access_task WHERE access_task.matter_id = ${alias}.id
      AND access_task.assignee_id = ${param}))`;
}
export function clientAccess(alias: string, param: string) {
  return `(${alias}.responsible_id = ${param} OR EXISTS
    (SELECT 1 FROM matters access_m WHERE access_m.client_id = ${alias}.id
      AND ${matterAccess('access_m', param)}))`;
}
export async function audit(
  c: Queryable,
  actor: Actor | { id: string },
  entity: string,
  id: string,
  action: string,
  changes: object = {},
  matterId: string | null = null,
) {
  await c.query(
    `INSERT INTO activity_events(id,matter_id,actor_id,entity_type,entity_id,action,changes)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [randomUUID(), matterId, actor.id, entity, id, action, changes],
  );
}
@Catch()
export class ApiErrors implements ExceptionFilter {
  private readonly logger = new Logger('ApiErrors');
  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<AuthRequest>();
    const res = ctx.getResponse<Response>();
    const e = error as { code?: string };
    let status = 500;
    let message: string | string[] = 'Internal server error';
    if (error instanceof HttpException) {
      status = error.getStatus();
      const data = error.getResponse();
      message =
        typeof data === 'string'
          ? data
          : ((data as { message?: string | string[] }).message ?? error.message);
    } else if (
      ['23505', '23503', '23514', '23502', '40001', '40P01', '55P03'].includes(e?.code ?? '')
    ) {
      status = 409;
      message = 'Data conflict; refresh and retry';
    }
    if (status === 500)
      this.logger.error(`request=${req.requestId} internal error code=${e?.code ?? 'unknown'}`);
    res.status(status).json({ statusCode: status, message, requestId: req.requestId });
  }
}
