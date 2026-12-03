import { IsArray, IsEmail, IsEnum, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { UserStatus } from '@prisma/client';
import { IsStrongPassword } from '../common/password.validator';

export class UsersQueryDto {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
  @IsOptional() @IsString() departmentId?: string;
}

export class CreateUserDto {
  @IsString() @MinLength(2) name: string;
  @IsEmail() email: string;
  @IsStrongPassword() password: string;
  @IsOptional() @IsIn(['ADMIN', 'STAFF']) role?: 'ADMIN' | 'STAFF';
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) projectIds?: string[];
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(2) name?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsIn(['ADMIN', 'STAFF']) role?: 'ADMIN' | 'STAFF';
  @IsOptional() @IsString() departmentId?: string | null;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsIn(['PENDING', 'ACTIVE', 'DISABLED']) status?: 'PENDING' | 'ACTIVE' | 'DISABLED';
}

export class AssignProjectsDto {
  @IsArray() @IsString({ each: true }) projectIds: string[];
}

export class ResetPasswordDto {
  @IsStrongPassword() password: string;
}
