import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class UpdateSettingsDto {
  @IsOptional() @IsString() @MinLength(2) name?: string;
  @IsOptional() @IsString() nameEn?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional()
  @ValidateIf((_, v) => v !== '' && v !== null)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(500)
  logoUrl?: string;
  /** Year of the development-plan matrix; default for new projects. */
  @IsOptional() @IsInt() @Min(2000) @Max(2100) planYear?: number;
  /** When false, staff progress reports are applied without admin review. */
  @IsOptional() @IsBoolean() requireApproval?: boolean;
  /** Recipient email addresses for scheduled weekly & monthly reports (falls back to active admins when empty). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEmail({}, { each: true })
  reportRecipientEmails?: string[];
  /** Enable/disable automated emailing of scheduled weekly & monthly reports. */
  @IsOptional() @IsBoolean() reportEmailEnabled?: boolean;
}

