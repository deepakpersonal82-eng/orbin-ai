import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ErrorFilter } from './common/http/error.filter';
import { registerRequestId } from './common/http/request-id.middleware';

/** Shared HTTP setup used by the server entrypoint and the end-to-end tests. */
export async function configureApp(app: NestFastifyApplication) {
  const config = app.get(ConfigService);
  registerRequestId(app.getHttpAdapter().getInstance());
  // Swagger UI needs inline scripts/styles; the API itself keeps helmet's defaults.
  await app.register(helmet, { contentSecurityPolicy: false });
  const origins = String(config.get('CORS_ORIGINS') ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  await app.register(cors, { origin: origins.length ? origins : false, credentials: true });
  await app.register(multipart, {
    limits: { fileSize: (config.get<number>('MAX_UPLOAD_SIZE_MB') ?? 20) * 1024 * 1024, files: 1, fields: 10 },
  });
  app.setGlobalPrefix(config.get<string>('API_PREFIX') ?? 'api/v1', {
    exclude: ['healthz'],
  });
  app.useGlobalFilters(new ErrorFilter());
  // Request bodies are validated explicitly in each service (see common/validation.ts). Nest's ValidationPipe is not
  // used: it requires class-validator/class-transformer, which are not dependencies of this project.
  if (config.get('SWAGGER_ENABLED') !== false) {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('ORBIN AI API').setVersion('1.0').addBearerAuth().build());
    // The Swagger UI needs @fastify/static under Fastify; without it Nest exits at startup. Serve the raw
    // /docs-json and /docs-yaml documents instead when the package is not installed.
    let uiAvailable = true;
    try {
      require.resolve('@fastify/static');
    } catch {
      uiAvailable = false;
    }
    if (!uiAvailable)
      new Logger('Swagger').warn(
        '@fastify/static is not installed: serving /docs-json and /docs-yaml only (npm install @fastify/static for the UI)',
      );
    SwaggerModule.setup('docs', app, doc, { ui: uiAvailable });
  }
  await app.init();
  return app;
}
