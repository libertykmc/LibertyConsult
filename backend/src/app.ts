import 'reflect-metadata';
import {
  Controller,
  Get,
  Inject,
  Module,
  ValidationPipe,
  ServiceUnavailableException,
} from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { AuthRequest, ApiErrors, Public } from './common';
import { config } from './config';
import { Db } from './db';
import { AuthController, AuthGuard } from './auth';
import { AiController, AiService } from './ai';
import { CrmService } from './crm.service';
import { FilesController, FilesService } from './files';
import {
  ClientsController,
  DashboardController,
  EmployeesController,
  MattersController,
  TasksController,
} from './crm.controller';
import type { NextFunction, Response } from 'express';

@Controller('health')
class HealthController {
  constructor(@Inject(Db) private db: Db) {}
  @Public() @Get() async health() {
    try {
      await this.db.query('SELECT 1');
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
@Module({
  controllers: [
    AiController,
    AuthController,
    EmployeesController,
    ClientsController,
    MattersController,
    TasksController,
    FilesController,
    DashboardController,
    HealthController,
  ],
  providers: [Db, CrmService, FilesService, AiService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}

export async function createApp(logger: false | undefined = undefined) {
  const cfg = config();
  const app = await NestFactory.create(AppModule, { logger });
  const isDevelopment = process.env.NODE_ENV === 'development';
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Safari повышает локальные HTTP-запросы до HTTPS с этой директивой.
          upgradeInsecureRequests: isDevelopment ? null : [],
        },
      },
      strictTransportSecurity: isDevelopment ? false : undefined,
    }),
  );
  app.enableCors({
    origin: cfg.origins,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
  app.use((req: AuthRequest, res: Response, next: NextFunction) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('Cache-Control', 'no-store');
    const started = Date.now();
    res.on('finish', () => {
      // Не логируем URL, query, тела, заголовки авторизации и данные клиентов.
      if (logger !== false)
        console.log(
          JSON.stringify({
            requestId: req.requestId,
            method: req.method,
            status: res.statusCode,
            durationMs: Date.now() - started,
          }),
        );
    });
    next();
  });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      forbidUnknownValues: true,
      skipMissingProperties: false,
    }),
  );
  app.useGlobalFilters(new ApiErrors());
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('LibertyConsult CRM')
      .setDescription(
        'MVP одной компании. Сводка обращения через Selectel. Все рабочие маршруты требуют Bearer session token.',
      )
      .setVersion('0.1.0')
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup('api/docs', app, doc, { jsonDocumentUrl: 'api/openapi.json' });
  app.enableShutdownHooks();
  await app.init();
  return app;
}
