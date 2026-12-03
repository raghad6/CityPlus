import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { MailModule } from './mail/mail.module';
import { AuditModule } from './audit/audit.module';
import { AuthGuard } from './common/auth.guard';
import { RolesGuard } from './common/roles.guard';
import { globalThrottleLimit, validateJwtSecret } from './common/security-config';
import { AuthModule } from './auth/auth.module';
import { PublicModule } from './public/public.module';
import { PlatformModule } from './platform/platform.module';
import { DepartmentsModule } from './departments/departments.module';
import { UsersModule } from './users/users.module';
import { ProjectsModule } from './projects/projects.module';
import { ReportsModule } from './reports/reports.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { SettingsModule } from './settings/settings.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SummariesModule } from './summaries/summaries.module';
import { ProjectEventsModule } from './project-events/project-events.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: globalThrottleLimit(300) }]),
    ScheduleModule.forRoot(),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const rawSecret =
          process.env.JWT_SECRET !== undefined
            ? process.env.JWT_SECRET
            : config.get<string>('JWT_SECRET');
        return {
          secret: validateJwtSecret(rawSecret),
          signOptions: { expiresIn: config.get<string>('JWT_EXPIRES_IN') ?? '7d' },
        };
      },
    }),
    PrismaModule,
    MailModule,
    AuditModule,
    AuthModule,
    PublicModule,
    PlatformModule,
    DepartmentsModule,
    UsersModule,
    ProjectsModule,
    ReportsModule,
    DashboardModule,
    SettingsModule,
    NotificationsModule,
    SummariesModule,
    ProjectEventsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
