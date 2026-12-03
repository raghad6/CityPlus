import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles, TenantId } from '../common/decorators';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private dashboard: DashboardService) {}

  @Get()
  @Roles('ADMIN')
  admin(@TenantId() tenantId: string, @Query('planYear') planYear?: string) {
    if (planYear !== undefined && !/^\d{4}$/.test(planYear)) {
      throw new BadRequestException({ code: 'INVALID_PLAN_YEAR' });
    }
    return this.dashboard.admin(tenantId, planYear);
  }

  @Get('calendar')
  @Roles('ADMIN', 'STAFF')
  calendar(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Query('month') month?: string) {
    if (month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException({ code: 'INVALID_MONTH' });
    }
    return this.dashboard.calendar(user, month);
  }

  @Get('me')
  @Roles('ADMIN', 'STAFF')
  me(@CurrentUser() user: AuthUser, @TenantId() _t: string) {
    return this.dashboard.me(user);
  }
}
