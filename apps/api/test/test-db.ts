import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { PrismaExceptionFilter } from '../src/common/prisma-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

export interface TestAppContext {
  app: INestApplication;
  prisma: PrismaService;
}

/**
 * Safety guard: refuses to touch any database whose name does not contain "test" or "ci".
 */
export function assertTestDatabaseUrl(url = process.env.DATABASE_URL): string {
  if (!url) {
    throw new Error('DATABASE_URL must be set to a test/ci database before running E2E tests.');
  }

  let dbName = '';
  try {
    const parsed = new URL(url);
    dbName = parsed.pathname.replace(/^\//, '');
  } catch {
    throw new Error('Invalid DATABASE_URL: unable to parse database name.');
  }

  if (!/(^|[_-])(test|ci)($|[_-])/i.test(dbName)) {
    throw new Error(
      `Refusing to run test DB operation against "${dbName}". Database name must contain a "test" or "ci" segment (e.g. cityplus_test, cityplus_ci).`,
    );
  }

  return url;
}

/**
 * Truncates all application tables in the public schema (preserving _prisma_migrations).
 */
export async function resetTestDb(prisma: PrismaService): Promise<void> {
  assertTestDatabaseUrl();

  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename != '_prisma_migrations'
  `;

  if (tables.length === 0) return;

  const identifiers = tables.map((t) => `"public"."${t.tablename.replace(/"/g, '""')}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${identifiers} RESTART IDENTITY CASCADE;`);
}

/**
 * Bootstraps a NestJS TestingModule configured identically to production (cookie-parser,
 * ValidationPipe, PrismaExceptionFilter) against the test database.
 */
export async function createTestApp(
  customize?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
): Promise<TestAppContext> {
  assertTestDatabaseUrl();

  let builder = Test.createTestingModule({
    imports: [AppModule],
  });
  if (customize) {
    builder = customize(builder);
  }

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new PrismaExceptionFilter(app.get(HttpAdapterHost).httpAdapter));
  await app.init();

  const prisma = app.get(PrismaService);
  return { app, prisma };
}
