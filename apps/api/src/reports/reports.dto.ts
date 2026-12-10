import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ReportStatus } from '@prisma/client';
import { ProgressFieldsDto } from '../projects/projects.dto';
import { REPORT_TABS, ReportTab } from '../projects/project-rules';

export class ReportsQueryDto {
  @IsOptional() @ValidateIf((_, v) => v !== '') @IsEnum(ReportStatus) status?: ReportStatus;
  @IsOptional() @IsString() projectId?: string;
}

export class SubmitReportDto extends ProgressFieldsDto {
  @IsOptional()
  @IsArray()
  @IsIn(REPORT_TABS, { each: true })
  editedTabs?: ReportTab[];

  // Optional Admin-only Tab 1 (project info) fields — ignored/stripped for STAFF
  @IsOptional() @IsString() @MinLength(2) @MaxLength(500) programName?: string;
  @IsOptional() @IsString() @MaxLength(50) programNumber?: string | null;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(500) componentName?: string;
  @IsOptional() @IsString() @MaxLength(50) componentNumber?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) totalCostK?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) yearCostK?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() planYear?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() departmentId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) extraDepartmentIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) assigneeIds?: string[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() startDate?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() dueDate?: string | null;
}

export class ApproveReportDto {
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

/** Reject: a reason is required so the staff member knows what to fix. */
export class RejectReportDto {
  @IsString() @MinLength(2) @MaxLength(2000) note: string;
}
