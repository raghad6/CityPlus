import 'reflect-metadata';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { resolveCorsOrigin, resolveTrustProxy } from './common/security-config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', resolveTrustProxy());
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: resolveCorsOrigin(), credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
  );
  app.useGlobalFilters(new PrismaExceptionFilter(app.get(HttpAdapterHost).httpAdapter));
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  console.log(`City+ API listening on :${port}`);
}
bootstrap();
