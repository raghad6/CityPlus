import { Body, Controller, Get, HttpCode, Patch, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SetupOwnerDto,
  SignupDto,
  UpdateProfileDto,
} from './auth.dto';
import { AuthUser, CurrentUser, Public, Roles } from '../common/decorators';
import { COOKIE_NAME } from '../common/auth.guard';
import { authThrottleLimit, isCookieSecure } from '../common/security-config';

const clearCookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: isCookieSecure(),
  path: '/',
});

const cookieOptions = () => ({
  ...clearCookieOptions(),
  maxAge: 7 * 24 * 60 * 60 * 1000,
});

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Get('setup/status')
  setupStatus() {
    return this.auth.setupStatus();
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit(5), ttl: 60_000 } })
  @Post('setup')
  setupOwner(@Body() dto: SetupOwnerDto) {
    return this.auth.setupOwner(dto);
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit(10), ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const { token, user } = await this.auth.login(dto);
    res.cookie(COOKIE_NAME, token, cookieOptions());
    return { user };
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit(5), ttl: 60_000 } })
  @Post('signup')
  signup(@Body() dto: SignupDto) {
    return this.auth.signup(dto);
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit(5), ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto);
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit(5), ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(COOKIE_NAME, clearCookieOptions());
    return { ok: true };
  }

  @Get('me')
  @Roles('SUPER_ADMIN', 'ADMIN', 'STAFF')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Patch('me')
  @Roles('SUPER_ADMIN', 'ADMIN', 'STAFF')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.auth.updateProfile(user, dto);
  }

  @Post('password')
  @Roles('SUPER_ADMIN', 'ADMIN', 'STAFF')
  @Throttle({ default: { limit: authThrottleLimit(5), ttl: 60_000 } })
  @HttpCode(200)
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user, dto);
  }
}
