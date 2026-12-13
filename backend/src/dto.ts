import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, PartialType } from '@nestjs/swagger';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export class PageQuery {
  @ValidateIf((_o, v) => v !== undefined) @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
  @ValidateIf((_o, v) => v !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(100000) offset =
    0;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(200) q?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(30) status?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() responsible_id?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() assignee_id?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() client_id?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() matter_id?: string;
  @ValidateIf((_o, v) => v !== undefined)
  @IsIn(['all', 'current', 'overdue', 'upcoming'])
  view?: string;
}
export class VersionDto {
  @IsInt() @Min(1) version!: number;
}
export class LoginDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @IsString() @MinLength(1) @MaxLength(256) password!: string;
}
export class UserCreateDto {
  @Transform(trim) @IsString() @Length(1, 200) full_name!: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @IsString() @MinLength(12) @MaxLength(256) password!: string;
  @IsIn(['admin', 'manager', 'lawyer']) role!: string;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(40) phone?: string;
}
export class UserUpdateDto extends PartialType(UserCreateDto, { skipNullProperties: false }) {
  @IsInt() @Min(1) version!: number;
}
export class DeactivateDto extends VersionDto {
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() transfer_to?: string;
}
export class ClientCreateDto {
  @IsIn(['individual', 'legal_entity']) type!: string;
  @Transform(trim) @IsString() @Length(1, 300) display_name!: string;
  @ValidateIf((_o, v) => v !== undefined && v !== null) @Matches(/^(\d{10}|\d{12})$/) inn?:
    string | null;
  @ValidateIf((_o, v) => v !== undefined && v !== null) @Matches(/^\d{9}$/) kpp?: string | null;
  @ValidateIf((_o, v) => v !== undefined && v !== null) @Matches(/^(\d{13}|\d{15})$/) ogrn?:
    string | null;
  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @IsString()
  @MaxLength(1000)
  legal_address?: string | null;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(10000) note?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() responsible_id?: string;
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ContactDto)
  contacts?: ContactDto[];
}
export class ClientUpdateDto extends PartialType(ClientCreateDto, { skipNullProperties: false }) {
  @IsInt() @Min(1) version!: number;
}
export class ContactDto {
  @IsIn(['phone', 'email']) kind!: string;
  @Transform(trim) @IsString() @Length(1, 254) value!: string;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(200) contact_person?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(200) position?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsBoolean() is_primary?: boolean;
}
export class ContactsDto extends VersionDto {
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ContactDto)
  contacts!: ContactDto[];
}
export class MatterCreateDto {
  @IsUUID() client_id!: string;
  @Transform(trim) @IsString() @Length(1, 300) subject!: string;
  @Transform(trim) @IsString() @Length(1, 30000) description!: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() responsible_id?: string;
  @ValidateIf((_o, v) => v !== undefined)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  due_date?: string;
}
export class MatterUpdateDto {
  @IsInt() @Min(1) version!: number;
  @ValidateIf((_o, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @Length(1, 300)
  subject?: string;
  @ValidateIf((_o, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @Length(1, 30000)
  description?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() responsible_id?: string;
  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  due_date?: string | null;
}
export class MatterStatusDto extends VersionDto {
  @IsIn(['new', 'in_progress', 'waiting', 'closed', 'cancelled']) status!: string;
  @ValidateIf((_o, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @Length(1, 2000)
  reason?: string;
}
export class TaskCreateDto {
  @IsUUID() matter_id!: string;
  @Transform(trim) @IsString() @Length(1, 300) title!: string;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(20000) description?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() assignee_id?: string;
  @IsDateString({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) due_at!: string;
}
export class TaskUpdateDto {
  @IsInt() @Min(1) version!: number;
  @ValidateIf((_o, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @Length(1, 300)
  title?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(20000) description?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsUUID() assignee_id?: string;
  @ValidateIf((_o, v) => v !== undefined)
  @IsDateString({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  due_at?: string;
}
export class TaskStatusDto extends VersionDto {
  @IsIn(['todo', 'in_progress', 'done', 'cancelled']) status!: string;
}
export class CommentDto {
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(20000) body?: string;
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  file_ids?: string[];
}

// Явные OpenAPI-поля без зависимости от compile-time Swagger plugin.
// Валидация остаётся в декораторах выше; схема описывает транспортные типы.
const docs: Array<[Function, Record<string, any>]> = [
  [
    PageQuery,
    {
      limit: { type: Number, default: 25 },
      offset: { type: Number, default: 0 },
      q: {},
      status: {},
      responsible_id: { format: 'uuid' },
      assignee_id: { format: 'uuid' },
      client_id: { format: 'uuid' },
      matter_id: { format: 'uuid' },
      view: { enum: ['all', 'current', 'overdue', 'upcoming'] },
    },
  ],
  [VersionDto, { version: { type: Number, minimum: 1, required: true } }],
  [
    LoginDto,
    {
      email: { format: 'email', required: true },
      password: { format: 'password', required: true },
    },
  ],
  [
    UserCreateDto,
    {
      full_name: { required: true },
      email: { format: 'email', required: true },
      password: { format: 'password', minLength: 12, required: true },
      role: { enum: ['admin', 'manager', 'lawyer'], required: true },
      phone: {},
    },
  ],
  [
    UserUpdateDto,
    {
      version: { type: Number, required: true },
      full_name: {},
      email: { format: 'email' },
      password: { format: 'password', minLength: 12 },
      role: { enum: ['admin', 'manager', 'lawyer'] },
      phone: {},
    },
  ],
  [DeactivateDto, { transfer_to: { format: 'uuid' } }],
  [
    ClientCreateDto,
    {
      type: { enum: ['individual', 'legal_entity'], required: true },
      display_name: { required: true },
      contacts: { type: [ContactDto], maxItems: 30 },
      inn: { nullable: true },
      kpp: { nullable: true },
      ogrn: { nullable: true },
      legal_address: { nullable: true },
      note: {},
      responsible_id: { format: 'uuid' },
    },
  ],
  [
    ClientUpdateDto,
    {
      version: { type: Number, required: true },
      type: { enum: ['individual', 'legal_entity'] },
      display_name: {},
      contacts: { type: [ContactDto], maxItems: 30 },
      inn: { nullable: true },
      kpp: { nullable: true },
      ogrn: { nullable: true },
      legal_address: { nullable: true },
      note: {},
      responsible_id: { format: 'uuid' },
    },
  ],
  [
    ContactDto,
    {
      kind: { enum: ['phone', 'email'], required: true },
      value: { required: true },
      contact_person: {},
      position: {},
      is_primary: { type: Boolean },
    },
  ],
  [ContactsDto, { contacts: { type: [ContactDto], required: true, maxItems: 30 } }],
  [
    MatterCreateDto,
    {
      client_id: { format: 'uuid', required: true },
      subject: { required: true },
      description: { required: true },
      responsible_id: { format: 'uuid' },
      due_date: { format: 'date' },
    },
  ],
  [
    MatterUpdateDto,
    {
      version: { type: Number, required: true },
      subject: {},
      description: {},
      responsible_id: { format: 'uuid' },
      due_date: { format: 'date', nullable: true },
    },
  ],
  [
    MatterStatusDto,
    {
      status: { enum: ['new', 'in_progress', 'waiting', 'closed', 'cancelled'], required: true },
      reason: {},
    },
  ],
  [
    TaskCreateDto,
    {
      matter_id: { format: 'uuid', required: true },
      title: { required: true },
      description: {},
      assignee_id: { format: 'uuid' },
      due_at: { format: 'date-time', required: true },
    },
  ],
  [
    TaskUpdateDto,
    {
      version: { type: Number, required: true },
      title: {},
      description: {},
      assignee_id: { format: 'uuid' },
      due_at: { format: 'date-time' },
    },
  ],
  [
    TaskStatusDto,
    { status: { enum: ['todo', 'in_progress', 'done', 'cancelled'], required: true } },
  ],
  [CommentDto, { body: {}, file_ids: { type: [String], format: 'uuid', maxItems: 10 } }],
];
for (const [dto, fields] of docs)
  for (const [name, options] of Object.entries(fields))
    ApiProperty({ type: String, required: false, ...options })(dto.prototype, name);
