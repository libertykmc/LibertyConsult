import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Post,
  Body,
  Req,
  UnauthorizedException,
  HttpException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { Db } from './db';
import { config } from './config';
import { Actor, AuthRequest, CurrentUser, Public } from './common';
import { LoginDto } from './dto';

const scrypt = promisify(nodeScrypt);
export const tokenHash = (s: string) => createHash('sha256').update(s).digest('hex');
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${key.toString('hex')}`;
}
async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [algorithm, salt, expected] = hash.split('$');
  if (algorithm !== 'scrypt' || !salt || !expected) return false;
  const key = (await scrypt(password, salt, 64)) as Buffer;
  const comparison = Buffer.from(expected, 'hex');
  return comparison.length === key.length && timingSafeEqual(key, comparison);
}
// Для неизвестного email выполняется та же дорогостоящая проверка.
const dummyHash = `scrypt$00000000000000000000000000000000$${'0'.repeat(128)}`;

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Db) private db: Db,
    @Inject(Reflector) private reflector: Reflector,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
    if (!match) throw new UnauthorizedException('Authentication required');
    const result = await this.db.query(
      `SELECT u.id,u.full_name,u.email,u.role,s.id AS session_id
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.is_active`,
      [tokenHash(match[1])],
    );
    if (!result.rows[0]) throw new UnauthorizedException('Invalid or expired session');
    req.actor = result.rows[0];
    return true;
  }
}

@ApiTags('Authentication')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(@Inject(Db) private db: Db) {}
  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ security: [] })
  async login(@Body() dto: LoginDto, @Req() req: AuthRequest) {
    const cfg = config();
    // Два распределённых лимита: на IP и на email. IP берём от сокета;
    // произвольный X-Forwarded-For не доверяется.
    const keys = [tokenHash(`ip:${req.ip}`), tokenHash(`email:${dto.email}`)].sort();
    const allowed = await this.db.tx(async (c) => {
      let ok = true;
      for (const key of keys) {
        const { rows } = await c.query(
          `INSERT INTO login_attempts(key_hash,attempts) VALUES($1,1)
          ON CONFLICT(key_hash) DO UPDATE SET
          attempts=CASE WHEN login_attempts.window_start < now()-($2 * interval '1 minute') THEN 1 ELSE login_attempts.attempts+1 END,
          window_start=CASE WHEN login_attempts.window_start < now()-($2 * interval '1 minute') THEN now() ELSE login_attempts.window_start END
          RETURNING attempts`,
          [key, cfg.loginWindow],
        );
        if (rows[0].attempts > cfg.loginMax) ok = false;
      }
      return ok;
    });
    if (!allowed) throw new HttpException('Too many login attempts; try later', 429);
    const user = (await this.db.query('SELECT * FROM users WHERE email=$1', [dto.email])).rows[0];
    const valid = await verifyPassword(dto.password, user?.password_hash ?? dummyHash);
    if (!valid || !user?.is_active) throw new UnauthorizedException('Invalid credentials');
    return this.db.tx(async (c) => {
      const current = (await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE', [user.id]))
        .rows[0];
      if (!current?.is_active || current.password_hash !== user.password_hash)
        throw new UnauthorizedException('Invalid credentials');
      const token = randomBytes(32).toString('hex');
      const { rows } = await c.query(
        `INSERT INTO sessions(id,user_id,token_hash,expires_at)
        VALUES($1,$2,$3,now()+($4 * interval '1 hour')) RETURNING expires_at`,
        [randomUUID(), user.id, tokenHash(token), cfg.sessionHours],
      );
      return {
        token,
        token_type: 'Bearer',
        expires_at: rows[0].expires_at,
        user: {
          id: current.id,
          full_name: current.full_name,
          email: current.email,
          role: current.role,
        },
      };
    });
  }
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() u: Actor) {
    await this.db.tx(async (c) => {
      await c.query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [u.session_id]);
    });
  }
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@CurrentUser() u: Actor) {
    await this.db.tx(async (c) => {
      await c.query(
        'UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
        [u.id],
      );
    });
  }
  @Get('me')
  async me(@CurrentUser() u: Actor) {
    return (
      await this.db.query(
        `SELECT id,full_name,email,phone,role,is_active,version,created_at,updated_at
      FROM users WHERE id=$1`,
        [u.id],
      )
    ).rows[0];
  }
}
