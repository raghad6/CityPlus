import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../mail/mail.service';
import { AuthUser } from '../common/decorators';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SetupOwnerDto,
  SignupDto,
  UpdateProfileDto,
} from './auth.dto';

const BCRYPT_ROUNDS = 12;
const MIN_BOOTSTRAP_TOKEN_LENGTH = 16;
const OWNER_SETUP_ADVISORY_LOCK_KEY = 728391045;
const RESET_TOKEN_TTL_MINUTES = 30;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function verifyBootstrapToken(supplied: string, configured?: string): boolean {
  if (!configured || configured.length < MIN_BOOTSTRAP_TOKEN_LENGTH) return false;
  if (!supplied) return false;
  const expectedDigest = crypto.createHash('sha256').update(configured, 'utf8').digest();
  const suppliedDigest = crypto.createHash('sha256').update(supplied, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, suppliedDigest);
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private audit: AuditService,
    private mail: MailService,
  ) {}

  async setupStatus() {
    const superAdminCount = await this.prisma.user.count({ where: { role: 'SUPER_ADMIN' } });
    return { needsSetup: superAdminCount === 0 };
  }

  async setupOwner(dto: SetupOwnerDto) {
    if (!verifyBootstrapToken(dto.bootstrapToken, process.env.BOOTSTRAP_TOKEN)) {
      throw new ForbiddenException({ code: 'INVALID_BOOTSTRAP_TOKEN' });
    }

    const email = dto.email.toLowerCase().trim();
    const name = dto.name.trim();

    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent setup attempts so only one SUPER_ADMIN can ever be bootstrapped.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${OWNER_SETUP_ADVISORY_LOCK_KEY})`;

      const superAdminCount = await tx.user.count({ where: { role: 'SUPER_ADMIN' } });
      if (superAdminCount > 0) {
        throw new GoneException({ code: 'SETUP_ALREADY_COMPLETED' });
      }

      const existingEmail = await tx.user.findUnique({ where: { email } });
      if (existingEmail) {
        throw new ConflictException({ code: 'EMAIL_TAKEN' });
      }

      const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
      const owner = await tx.user.create({
        data: {
          name,
          email,
          passwordHash,
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          tenantId: null,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: null,
          userId: owner.id,
          action: 'platform.setup',
          entityType: 'User',
          entityId: owner.id,
          summary: `${owner.name} <${owner.email}>`,
        },
      });

      return owner;
    });
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
      include: { tenant: true },
    });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' });
    }
    if (user.status === 'PENDING') throw new UnauthorizedException({ code: 'PENDING_APPROVAL' });
    if (user.status === 'DISABLED') throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED' });
    if (user.role !== 'SUPER_ADMIN' && user.tenant?.status !== 'ACTIVE') {
      throw new UnauthorizedException({ code: 'TENANT_SUSPENDED' });
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const token = await this.jwt.signAsync({ sub: user.id, role: user.role, tenantId: user.tenantId });
    return { token, user: await this.me(user.id) };
  }

  async signup(dto: SignupDto) {
    const tenant = await this.prisma.tenant.findUnique({ where: { slug: dto.tenantSlug } });
    if (!tenant || tenant.status !== 'ACTIVE') throw new BadRequestException({ code: 'TENANT_NOT_FOUND' });

    const email = dto.email.toLowerCase().trim();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException({ code: 'EMAIL_TAKEN' });

    if (dto.departmentId) {
      const dep = await this.prisma.department.findFirst({ where: { id: dto.departmentId, tenantId: tenant.id } });
      if (!dep) throw new BadRequestException({ code: 'DEPARTMENT_NOT_FOUND' });
    }
    const count = await this.prisma.user.count({ where: { tenantId: tenant.id } });
    if (count >= tenant.maxUsers) throw new BadRequestException({ code: 'USER_LIMIT_REACHED' });

    const user = await this.prisma.user.create({
      data: {
        name: dto.name.trim(),
        email,
        phone: dto.phone,
        passwordHash: await bcrypt.hash(dto.password, BCRYPT_ROUNDS),
        role: 'STAFF',
        status: 'PENDING',
        tenantId: tenant.id,
        departmentId: dto.departmentId || null,
      },
    });
    await this.audit.log(null, 'user.signup', 'User', user.id, `${user.name} <${user.email}>`, tenant.id);
    return { ok: true, status: 'PENDING' };
  }

  async me(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true, name: true, email: true, phone: true, role: true, status: true, lastLoginAt: true,
        department: { select: { id: true, name: true, nameEn: true } },
        tenant: { select: { id: true, name: true, nameEn: true, slug: true, logoUrl: true, planYear: true, requireApproval: true, plan: true } },
      },
    });
  }

  async changePassword(user: AuthUser, dto: ChangePasswordDto) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await bcrypt.compare(dto.currentPassword, u.passwordHash))) {
      throw new BadRequestException({ code: 'WRONG_PASSWORD' });
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS) } });
    await this.audit.log(user, 'user.password', 'User', user.id);
    return { ok: true };
  }

  async updateProfile(user: AuthUser, dto: UpdateProfileDto) {
    await this.prisma.user.update({ where: { id: user.id }, data: { name: dto.name, phone: dto.phone } });
    return this.me(user.id);
  }

  /**
   * Always returns `{ ok: true }` to avoid enumerating user accounts.
   * For active users, invalidates prior unused tokens, stores a SHA-256 hash of a
   * fresh 32-byte random token (30 min TTL), and dispatches a bilingual reset email.
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { tenant: { select: { status: true } } },
    });

    const isEligible =
      !!user &&
      user.status === 'ACTIVE' &&
      (user.role === 'SUPER_ADMIN' || user.tenant?.status === 'ACTIVE');

    if (!isEligible || !user) {
      return { ok: true };
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RESET_TOKEN_TTL_MINUTES * 60_000);

    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });
    });

    await this.mail.sendPasswordReset({
      tenantId: user.tenantId,
      email: user.email,
      name: user.name,
      rawToken,
      expiresMinutes: RESET_TOKEN_TTL_MINUTES,
    });

    return { ok: true };
  }

  /**
   * Atomically claims a single-use password reset token inside a transaction,
   * updates the user's password hash (bcrypt cost 12), and writes an AuditLog entry.
   */
  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = sha256Hex(dto.token.trim());
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: {
          tokenHash,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (claimed.count !== 1) {
        throw new BadRequestException({
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'INVALID_OR_EXPIRED_TOKEN',
        });
      }

      const record = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: { include: { tenant: { select: { status: true } } } } },
      });

      if (
        !record ||
        record.user.status !== 'ACTIVE' ||
        (record.user.role !== 'SUPER_ADMIN' && record.user.tenant?.status !== 'ACTIVE')
      ) {
        throw new BadRequestException({
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'INVALID_OR_EXPIRED_TOKEN',
        });
      }

      const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      });

      await tx.auditLog.create({
        data: {
          tenantId: record.user.tenantId,
          userId: record.userId,
          action: 'auth.password_reset',
          entityType: 'User',
          entityId: record.userId,
          summary: record.user.email,
        },
      });
    });

    return { ok: true };
  }
}

