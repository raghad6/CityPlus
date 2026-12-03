import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { AuthUser, CurrentUser, Roles, TenantId } from '../common/decorators';
import { authThrottleLimit } from '../common/security-config';
import { BulkDeleteDto, ProjectDto, ProjectQueryDto, UpdateProjectDto } from './projects.dto';
import { ProjectsService } from './projects.service';
import { ProjectsExcelService } from './projects-excel.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('projects')
export class ProjectsController {
  constructor(private projects: ProjectsService, private excel: ProjectsExcelService) {}

  @Get()
  @Roles('ADMIN', 'STAFF')
  list(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Query() q: ProjectQueryDto) {
    return this.projects.list(user, q);
  }

  @Get('export')
  @Roles('ADMIN')
  async export(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Query() q: ProjectQueryDto, @Res() res: Response) {
    const buf = await this.excel.exportXlsx(user, q);
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="projects-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    res.send(buf);
  }

  @Get('import/template')
  @Roles('ADMIN')
  async template(@TenantId() tenantId: string, @Res() res: Response) {
    const buf = await this.excel.templateXlsx(tenantId);
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', 'attachment; filename="projects-template.xlsx"');
    res.send(buf);
  }

  @Post('import')
  @Roles('ADMIN')
  @Throttle({ default: { limit: authThrottleLimit(10), ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  import(
    @CurrentUser() user: AuthUser,
    @TenantId() tenantId: string,
    @Query('dryRun') dryRunParam?: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException({ code: 'NO_FILE' });
    const hasXlsxExt = /\.xlsx$/i.test(file.originalname ?? '');
    if (file.mimetype !== XLSX && !hasXlsxExt) {
      throw new BadRequestException({ code: 'INVALID_FILE_TYPE' });
    }
    const dryRun = dryRunParam === 'true' || dryRunParam === '1';
    return this.excel.importXlsx(user, tenantId, file.buffer, {
      dryRun,
      fileName: file.originalname || 'import.xlsx',
    });
  }

  @Get('import/jobs')
  @Roles('ADMIN')
  listImportJobs(@TenantId() tenantId: string) {
    return this.excel.listJobs(tenantId);
  }

  @Get('import/jobs/:id')
  @Roles('ADMIN')
  getImportJob(@TenantId() tenantId: string, @Param('id') id: string) {
    return this.excel.getJob(tenantId, id);
  }

  @Get('import/jobs/:id/report')
  @Roles('ADMIN')
  async downloadImportReport(
    @TenantId() tenantId: string,
    @Param('id') id: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    if (format === 'json') {
      const report = await this.excel.buildValidationReportJson(tenantId, id);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="import-validation-report-${report.jobId}.json"`);
      res.send(JSON.stringify(report, null, 2));
      return;
    }
    const { jobId, buffer } = await this.excel.buildValidationReportXlsx(tenantId, id);
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="import-validation-report-${jobId}.xlsx"`);
    res.send(buffer);
  }

  @Get(':id')
  @Roles('ADMIN', 'STAFF')
  get(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('id') id: string) {
    return this.projects.get(user, id);
  }

  @Post()
  @Roles('ADMIN')
  create(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Body() dto: ProjectDto) {
    return this.projects.create(user, dto);
  }

  @Patch(':id')
  @Roles('ADMIN')
  update(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('id') id: string, @Body() dto: UpdateProjectDto) {
    return this.projects.update(user, id, dto);
  }

  @Post('bulk-delete')
  @Roles('ADMIN')
  removeMany(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Body() dto: BulkDeleteDto) {
    return this.projects.removeMany(user, dto.ids);
  }

  @Delete(':id')
  @Roles('ADMIN')
  remove(@CurrentUser() user: AuthUser, @TenantId() _t: string, @Param('id') id: string) {
    return this.projects.remove(user, id);
  }
}
