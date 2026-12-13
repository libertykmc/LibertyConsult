import 'dotenv/config';
import { resolve } from 'node:path';

export interface Config {
  databaseUrl: string;
  port: number;
  host: string;
  origins: string[];
  timezone: string;
  sessionHours: number;
  loginMax: number;
  loginWindow: number;
  uploadDir: string;
  maxFileBytes: number;
  unattachedHours: number;
}
function integer(name: string, fallback: number, min: number, max: number): number {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid ${name}`);
  return n;
}
export function config(): Config {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || !/^postgres(ql)?:\/\//.test(databaseUrl))
    throw new Error('DATABASE_URL is required');
  const origins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim());
  for (const origin of origins) {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin)
      throw new Error('Invalid CORS_ORIGINS');
  }
  const timezone = process.env.COMPANY_TIMEZONE ?? 'Europe/Moscow';
  new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
  return {
    databaseUrl,
    origins,
    timezone,
    host: process.env.HOST ?? '127.0.0.1',
    port: integer('PORT', 3000, 1, 65535),
    sessionHours: integer('SESSION_HOURS', 12, 1, 720),
    loginMax: integer('LOGIN_MAX_ATTEMPTS', 10, 1, 100),
    loginWindow: integer('LOGIN_WINDOW_MINUTES', 15, 1, 1440),
    uploadDir: resolve(process.env.UPLOAD_DIR ?? './storage'),
    maxFileBytes: integer('MAX_FILE_BYTES', 10485760, 1, 52428800),
    unattachedHours: integer('UNATTACHED_FILE_HOURS', 24, 1, 720),
  };
}
