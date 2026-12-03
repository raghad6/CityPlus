import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles, TenantId } from '../common/decorators';
import { ProgressFieldsDto } from '../projects/projects.dto';
import { ApproveReportDto, RejectReportDto, ReportsQueryDto } from './reports.dto';
import { ReportsService } from './reports.service';

@Controller()
export class ReportsController {
  constructor(private reports: ReportsService) {}

  @Post('projects/:projectId/reports')
  @Roles('ADMIN', 'STAFF')
  submit(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('projectId') projectId: string, @Body() dto: ProgressFieldsDto) {
    return this.reports.submit(user, projectId, dto);
  }

  @Get('reports')
  @Roles('ADMIN', 'STAFF')
  list(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Query() query: ReportsQueryDto) {
    return this.reports.list(user, query);
  }

  @Get('reports/:id')
  @Roles('ADMIN', 'STAFF')
  get(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('id') id: string) {
    return this.reports.get(user, id);
  }

  @Post('reports/:id/approve')
  @Roles('ADMIN')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('id') id: string, @Body() dto: ApproveReportDto) {
    return this.reports.approve(user, id, dto.note);
  }

  @Post('reports/:id/reject')
  @Roles('ADMIN')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('id') id: string, @Body() dto: RejectReportDto) {
    return this.reports.reject(user, id, dto.note);
  }

  @Delete('reports/:id')
  @Roles('ADMIN', 'STAFF')
  withdraw(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('id') id: string) {
    return this.reports.withdraw(user, id);
  }
}
