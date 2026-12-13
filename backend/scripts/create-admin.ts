import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { validateOrReject } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { Db } from '../src/db';
import { UserCreateDto } from '../src/dto';
import { hashPassword } from '../src/auth';
import { audit } from '../src/common';

async function main() {
  const dto = plainToInstance(UserCreateDto, {
    full_name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
    role: 'admin',
  });
  await validateOrReject(dto, { whitelist: true, forbidNonWhitelisted: true });
  const hash = await hashPassword(dto.password);
  const db = new Db();
  try {
    await db.tx(async (c) => {
      if ((await c.query("SELECT 1 FROM users WHERE role='admin' AND is_active LIMIT 1")).rowCount)
        throw new Error('An active admin already exists; use employee API');
      const id = randomUUID();
      await c.query(
        'INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,$2,$3,$4,$5)',
        [id, dto.full_name, dto.email, hash, dto.role],
      );
      await audit(c, { id }, 'user', id, 'bootstrap_admin');
    });
    console.log('First administrator created');
  } finally {
    await db.onModuleDestroy();
  }
}
main().catch(() => {
  console.error('Admin creation failed; check inputs and whether an administrator exists');
  process.exitCode = 1;
});
