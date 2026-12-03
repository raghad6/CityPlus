import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from './common/decorators';
import { PrismaService } from './prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async health() {
    const time = new Date().toISOString();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { ok: true, db: 'ok', time };
    } catch {
      throw new ServiceUnavailableException({ ok: false, db: 'error', time });
    }
  }
}
