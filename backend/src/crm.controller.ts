import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { Actor, audit, CurrentUser } from './common';
import { CrmService } from './crm.service';
import {
  ClientCreateDto,
  ClientUpdateDto,
  CommentDto,
  ContactsDto,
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

@ApiTags('Employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(@Inject(CrmService) private crm: CrmService) {}
  @Get() list(@CurrentUser() u: Actor, @Query() q: PageQuery) {
    return this.crm.users(u, q);
  }
  @Get(':id') detail(@CurrentUser() u: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.crm.user(u, id);
  }
  @Post() create(@CurrentUser() u: Actor, @Body() d: UserCreateDto) {
    return this.crm.createUser(u, d);
  }
  @Patch(':id') update(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: UserUpdateDto,
  ) {
    return this.crm.updateUser(u, id, d);
  }
  @Post(':id/deactivate') deactivate(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: DeactivateDto,
  ) {
    return this.crm.deactivate(u, id, d);
  }
}
@ApiTags('Clients')
@ApiBearerAuth()
@Controller('clients')
export class ClientsController {
  constructor(@Inject(CrmService) private crm: CrmService) {}
  @Get() list(@CurrentUser() u: Actor, @Query() q: PageQuery) {
    return this.crm.clients(u, q);
  }
  @Get(':id') detail(@CurrentUser() u: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.crm.clientDetail(u, id);
  }
  @Post() create(@CurrentUser() u: Actor, @Body() d: ClientCreateDto) {
    return this.crm.createClient(u, d);
  }
  @Patch(':id') update(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: ClientUpdateDto,
  ) {
    return this.crm.updateClient(u, id, d);
  }
  @Put(':id/contacts') contacts(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: ContactsDto,
  ) {
    return this.crm.contacts(u, id, d);
  }
}
@ApiTags('Matters')
@ApiBearerAuth()
@Controller('matters')
export class MattersController {
  constructor(@Inject(CrmService) private crm: CrmService) {}
  @Get() list(@CurrentUser() u: Actor, @Query() q: PageQuery) {
    return this.crm.matters(u, q);
  }
  @Get(':id') detail(@CurrentUser() u: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.crm.matter(this.crm.db.pool, u, id);
  }
  @Post() create(@CurrentUser() u: Actor, @Body() d: MatterCreateDto) {
    return this.crm.createMatter(u, d);
  }
  @Patch(':id') update(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: MatterUpdateDto,
  ) {
    return this.crm.updateMatter(u, id, d);
  }
  @Post(':id/status') status(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: MatterStatusDto,
  ) {
    return this.crm.matterStatus(u, id, d);
  }
  @Get(':id/history') history(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PageQuery,
  ) {
    return this.crm.history(u, id, q);
  }
  @Get(':id/comments') async comments(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PageQuery,
  ) {
    await this.crm.matter(this.crm.db.pool, u, id);
    return (
      await this.crm.db.query(
        `SELECT c.*,u.full_name AS author_name,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.id,'original_name',f.original_name,
        'mime_type',f.mime_type,'size_bytes',f.size_bytes) ORDER BY f.id) FROM comment_attachments ca
        JOIN files f ON f.id=ca.file_id WHERE ca.comment_id=c.id),'[]'::jsonb) AS attachments
      FROM comments c JOIN users u ON u.id=c.author_id WHERE c.matter_id=$1
      ORDER BY c.created_at,c.id LIMIT $2 OFFSET $3`,
        [id, q.limit, q.offset],
      )
    ).rows;
  }
  @Post(':id/comments') async comment(
    @CurrentUser() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: CommentDto,
  ) {
    return this.crm.write(actor, async (c, u) => {
      await this.crm.matter(c, u, id, true);
      const fileIds = d.file_ids ?? [];
      if (!d.body?.trim() && !fileIds.length)
        throw new BadRequestException('Text or attachment required');
      for (const fileId of fileIds) {
        const file = (
          await c.query(
            `SELECT id FROM files WHERE id=$1 AND uploaded_by=$2 AND status='ready'
          AND NOT EXISTS(SELECT 1 FROM comment_attachments WHERE file_id=$1) FOR UPDATE`,
            [fileId, u.id],
          )
        ).rows[0];
        if (!file) throw new BadRequestException('Attachment unavailable');
      }
      const commentId = randomUUID();
      const row = (
        await c.query(
          'INSERT INTO comments(id,matter_id,author_id,body) VALUES($1,$2,$3,$4) RETURNING *',
          [commentId, id, u.id, d.body ?? ''],
        )
      ).rows[0];
      for (const fileId of fileIds)
        await c.query('INSERT INTO comment_attachments(comment_id,file_id) VALUES($1,$2)', [
          commentId,
          fileId,
        ]);
      await audit(c, u, 'comment', commentId, 'created', { file_ids: fileIds }, id);
      return { ...row, file_ids: fileIds };
    });
  }
}
@ApiTags('Tasks')
@ApiBearerAuth()
@Controller('tasks')
export class TasksController {
  constructor(@Inject(CrmService) private crm: CrmService) {}
  @Get() list(@CurrentUser() u: Actor, @Query() q: PageQuery) {
    return this.crm.tasks(u, q);
  }
  @Get(':id') detail(@CurrentUser() u: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.crm.task(u, id);
  }
  @Post() create(@CurrentUser() u: Actor, @Body() d: TaskCreateDto) {
    return this.crm.createTask(u, d);
  }
  @Patch(':id') update(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: TaskUpdateDto,
  ) {
    return this.crm.updateTask(u, id, d);
  }
  @Post(':id/status') status(
    @CurrentUser() u: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: TaskStatusDto,
  ) {
    return this.crm.taskStatus(u, id, d);
  }
}
@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(@Inject(CrmService) private crm: CrmService) {}
  @Get() summary(@CurrentUser() u: Actor) {
    return this.crm.dashboard(u);
  }
}
