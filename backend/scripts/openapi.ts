import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// OpenAPI generation must work in CI and fresh checkouts where no .env exists.
// These values are only used to construct the Nest application; no database
// query is performed while the document is being generated.
process.env.NODE_ENV ??= 'test';
process.env.DATABASE_URL ??= 'postgres://openapi:openapi@localhost:5432/openapi';
process.env.JWT_ACCESS_SECRET ??= 'openapi-generation-secret-please-do-not-use';
process.env.SWAGGER_ENABLED ??= 'true';
process.env.JOBS_ENABLED = 'false';

async function run() {
  const { AppModule } = await import('../src/app.module.js');
  const app = await NestFactory.create(AppModule, new FastifyAdapter({ logger: false }), { logger: ['error'] });
  // Same prefix as the running server, so documented paths match real routes.
  app.setGlobalPrefix(process.env.API_PREFIX ?? 'api/v1');
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('ORBIN AI API').setVersion('1.0').addBearerAuth().build(),
  );
  const dir = join(process.cwd(), 'docs');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'openapi.json'), JSON.stringify(document, null, 2));
  await app.close();
  console.log('generated docs/openapi.json');
}

void run();
