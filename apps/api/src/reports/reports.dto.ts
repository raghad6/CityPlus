import { IsEnum, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { ReportStatus } from '@prisma/client';

export class ReportsQueryDto {
  @IsOptional() @ValidateIf((_, v) => v !== '') @IsEnum(ReportStatus) status?: ReportStatus;
  @IsOptional() @IsString() projectId?: string;
}

export class ApproveReportDto {
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

/** Reject: a reason is required so the staff member knows what to fix. */
export class RejectReportDto {
  @IsString() @MinLength(2) @MaxLength(2000) note: string;
}
