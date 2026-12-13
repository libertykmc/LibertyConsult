import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Actor, CurrentUser } from './common';
import { CrmService } from './crm.service';
import { config } from './config';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';

const allowed = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
@Injectable()
export class FilesService {
  constructor(@Inject(CrmService) private crm: CrmService) {}
  async upload(u: Actor, file?: Express.Multer.File) {
    if (!file?.buffer?.length)
      throw new BadRequestException('File is required and must not be empty');
    const cfg = config();
    if (file.size > cfg.maxFileBytes) throw new BadRequestException('File too large');
    const { fileTypeFromBuffer } = await import('file-type');
    let detected;
    try {
      detected = await fileTypeFromBuffer(file.buffer);
    } catch {
      throw new BadRequestException('Malformed file');
    }
    if (!detected || !allowed.has(detected.mime))
      throw new BadRequestException('Only PDF, PNG, JPEG, DOCX and XLSX are supported');
    const id = randomUUID();
    const key = `${id}.${detected.ext}`;
    // Уникальное имя задаётся сервером, имя клиента не используется в пути.
    let originalName = file.originalname;
    // Multipart filename браузера может быть UTF-8, прочитанным Multer как latin1.
    // Уже декодированный Unicode и настоящие latin1-имена сохраняем без изменений.
    if ([...originalName].every((char) => char.charCodeAt(0) <= 255)) {
      try {
        originalName = new TextDecoder('utf-8', { fatal: true }).decode(
          Buffer.from(originalName, 'latin1'),
        );
      } catch {
        /* Имя не было UTF-8 в latin1-обёртке. */
      }
    }
    const name = basename(originalName.replace(/\\/g, '/'))
      .replace(/[\x00-\x1f\x7f]/g, '')
      .slice(0, 255);
    if (!name) throw new BadRequestException('Invalid filename');
    await mkdir(cfg.uploadDir, { recursive: true, mode: 0o700 });
    const pending = await this.crm.write(
      u,
      async (c) =>
        (
          await c.query(
            `INSERT INTO files
      (id,original_name,storage_key,mime_type,size_bytes,uploaded_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
            [id, name, key, detected.mime, file.size, u.id],
          )
        ).rows[0],
    );
    const temp = join(cfg.uploadDir, `${key}.part`);
    const destination = join(cfg.uploadDir, key);
    try {
      await writeFile(temp, file.buffer, { flag: 'wx', mode: 0o600 });
      await rename(temp, destination);
      return await this.crm.write(
        u,
        async (c) =>
          (
            await c.query(
              `UPDATE files SET status='ready' WHERE id=$1
            RETURNING id,original_name,mime_type,size_bytes::integer AS size_bytes,status,created_at`,
              [pending.id],
            )
          ).rows[0],
      );
    } catch (e) {
      await Promise.all([unlink(temp).catch(() => {}), unlink(destination).catch(() => {})]);
      await this.crm.db.query("UPDATE files SET status='failed' WHERE id=$1", [id]);
      throw e;
    }
  }
  async download(u: Actor, id: string) {
    const row = (
      await this.crm.db.query(
        `SELECT f.*,c.matter_id FROM files f
      JOIN comment_attachments ca ON ca.file_id=f.id JOIN comments c ON c.id=ca.comment_id
      WHERE f.id=$1 AND f.status='ready'`,
        [id],
      )
    ).rows[0];
    if (!row) throw new NotFoundException('File not found');
    await this.crm.matter(this.crm.db.pool, u, row.matter_id);
    const path = join(config().uploadDir, row.storage_key);
    try {
      await stat(path);
    } catch {
      throw new NotFoundException('Stored file unavailable');
    }
    return new StreamableFile(createReadStream(path), {
      type: row.mime_type,
      disposition: `attachment; filename="download.${row.storage_key.split('.').pop()}"; filename*=UTF-8''${encodeURIComponent(row.original_name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      length: Number(row.size_bytes),
    });
  }
  async cleanup() {
    const cfg = config();
    await mkdir(cfg.uploadDir, { recursive: true, mode: 0o700 });
    // В той же блокировке, что присоединение файла: уборка не удалит файл
    // одновременно с добавлением комментария.
    return this.crm.db.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT f.* FROM files f WHERE f.created_at<now()-($1 * interval '1 hour')
        AND NOT EXISTS(SELECT 1 FROM comment_attachments ca WHERE ca.file_id=f.id) FOR UPDATE`,
        [cfg.unattachedHours],
      );
      for (const row of rows) {
        await unlink(join(cfg.uploadDir, row.storage_key)).catch((e: NodeJS.ErrnoException) => {
          if (e.code !== 'ENOENT') throw e;
        });
        await unlink(join(cfg.uploadDir, `${row.storage_key}.part`)).catch(
          (e: NodeJS.ErrnoException) => {
            if (e.code !== 'ENOENT') throw e;
          },
        );
        await c.query('DELETE FROM files WHERE id=$1', [row.id]);
      }
      // Также убираем файлы, оставшиеся после сбоя процесса до commit.
      const known = new Set(
        (await c.query('SELECT storage_key FROM files')).rows.map((r) => r.storage_key),
      );
      let orphans = 0;
      for (const name of await readdir(cfg.uploadDir)) {
        if (!/^[a-f0-9-]{36}\.[a-z0-9]+(?:\.part)?$/.test(name)) continue;
        if (known.has(name.replace(/\.part$/, ''))) continue;
        const path = join(cfg.uploadDir, name);
        const info = await stat(path);
        if (info.isFile() && info.mtimeMs < Date.now() - cfg.unattachedHours * 3600000) {
          await unlink(path);
          orphans++;
        }
      }
      await c.query("DELETE FROM login_attempts WHERE window_start<now()-interval '2 days'");
      await c.query("DELETE FROM sessions WHERE expires_at<now()-interval '7 days'");
      return { deleted: rows.length, orphans };
    });
  }
}
@ApiTags('Files')
@ApiBearerAuth()
@Controller('files')
export class FilesController {
  constructor(@Inject(FilesService) private files: FilesService) {}
  @Post()
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: config().maxFileBytes, files: 1, fields: 0 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  upload(@CurrentUser() u: Actor, @UploadedFile() file: Express.Multer.File) {
    return this.files.upload(u, file);
  }
  @Get(':id')
  download(@CurrentUser() u: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.files.download(u, id);
  }
}
