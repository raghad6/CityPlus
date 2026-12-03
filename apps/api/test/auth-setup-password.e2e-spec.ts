import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { isCookieSecure, resolveCorsOrigin, validateJwtSecret } from '../src/common/security-config';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const STRONG_PASS_1 = 'Str0ng!OwnerPass1';
const STRONG_PASS_2 = 'Str0ng!AdminPass2';
const STRONG_PASS_3 = 'Str0ng!StaffPass3';
const STRONG_PASS_4 = 'Str0ng!ResetPass4';

const WEAK_PASSWORDS = [
  'short1!A',           // < 12 chars
  'alllowercase123!',   // missing uppercase
  'ALLUPPERCASE123!',   // missing lowercase
  'NoDigitsHere!!AA',   // missing digit
  'NoSpecialChar123A',  // missing special char
];

function extractCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const tokenCookie = list.find((c) => c.startsWith('cityplus_token='));
  if (!tokenCookie) throw new Error('Expected cityplus_token Set-Cookie header');
  return tokenCookie.split(';')[0];
}

describe('Auth Setup, Password Policy & Startup Security (e2e)', () => {
  let ctx: TestAppContext;
  const originalBootstrapToken = process.env.BOOTSTRAP_TOKEN;
  const originalJwtSecret = process.env.JWT_SECRET;

  beforeAll(async () => {
    process.env.BOOTSTRAP_TOKEN =
      process.env.BOOTSTRAP_TOKEN || 'test-bootstrap-token-32-chars-min';
    ctx = await createTestApp();
    await resetTestDb(ctx.prisma);
  });

  afterAll(async () => {
    process.env.BOOTSTRAP_TOKEN = originalBootstrapToken;
    process.env.JWT_SECRET = originalJwtSecret;
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  describe('Startup Security Validators (Item 6.1)', () => {
    it('validateJwtSecret rejects missing, short, and forbidden fallback secrets', () => {
      expect(() => validateJwtSecret(undefined)).toThrow(/FATAL/);
      expect(() => validateJwtSecret('')).toThrow(/FATAL/);
      expect(() => validateJwtSecret('   ')).toThrow(/FATAL/);
      expect(() => validateJwtSecret('too-short-secret-12345')).toThrow(/at least 32/);
      expect(() => validateJwtSecret('dev-secret-change-me')).toThrow(/forbidden/i);
      expect(() => validateJwtSecret('please-change-this-secret')).toThrow(/forbidden/i);
      expect(() => validateJwtSecret('change-me-to-a-long-random-string')).toThrow(/forbidden/i);
      expect(() => validateJwtSecret('prefix-dev-secret-change-me-suffix-123456')).toThrow(/forbidden/i);

      const valid = 'a-very-strong-random-jwt-secret-with-more-than-32-chars';
      expect(validateJwtSecret(valid)).toBe(valid);
    });

    it('AppModule fails to initialize when JWT_SECRET is weak or missing', async () => {
      const saved = process.env.JWT_SECRET;
      try {
        process.env.JWT_SECRET = 'dev-secret-change-me';
        await expect(
          Test.createTestingModule({ imports: [AppModule] }).compile(),
        ).rejects.toThrow(/FATAL/);

        process.env.JWT_SECRET = 'short-secret';
        await expect(
          Test.createTestingModule({ imports: [AppModule] }).compile(),
        ).rejects.toThrow(/at least 32/);

        process.env.JWT_SECRET = '';
        await expect(
          Test.createTestingModule({ imports: [AppModule] }).compile(),
        ).rejects.toThrow(/FATAL/);
      } finally {
        process.env.JWT_SECRET = saved;
      }
    });

    it('resolveCorsOrigin locks down production CORS and defaults cleanly in non-prod', () => {
      expect(() => resolveCorsOrigin(undefined, 'production')).toThrow(/WEB_ORIGIN/);
      expect(() => resolveCorsOrigin('   ', 'production')).toThrow(/WEB_ORIGIN/);
      expect(() => resolveCorsOrigin('*', 'production')).toThrow(/\*/);
      expect(resolveCorsOrigin('https://app.cityplus.ps, https://admin.cityplus.ps ', 'production')).toEqual([
        'https://app.cityplus.ps',
        'https://admin.cityplus.ps',
      ]);
      expect(resolveCorsOrigin(undefined, 'development')).toEqual(['http://localhost:3000']);
    });

    it('isCookieSecure defaults to true in production and respects explicit overrides', () => {
      expect(isCookieSecure(undefined, 'production')).toBe(true);
      expect(isCookieSecure(undefined, 'development')).toBe(false);
      expect(isCookieSecure('true', 'development')).toBe(true);
      expect(isCookieSecure('false', 'production')).toBe(false);
    });
  });

  describe('One-Time Platform Owner Setup & Password Policy (Item 3.1)', () => {
    let ownerCookie: string;
    let adminCookie: string;
    let createdStaffId: string;

    it('GET /auth/setup/status returns needsSetup:true on an empty DB', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/auth/setup/status').expect(200);
      expect(res.body).toEqual({ needsSetup: true });
    });

    it('POST /auth/setup rejects weak passwords with 400', async () => {
      for (const password of WEAK_PASSWORDS) {
        await request(ctx.app.getHttpServer())
          .post('/auth/setup')
          .send({
            bootstrapToken: process.env.BOOTSTRAP_TOKEN,
            name: 'Platform Owner',
            email: 'owner@cityplus.test',
            password,
          })
          .expect(400);
      }
    });

    it('POST /auth/setup rejects missing, invalid, or short BOOTSTRAP_TOKEN with 403', async () => {
      // Wrong supplied token
      await request(ctx.app.getHttpServer())
        .post('/auth/setup')
        .send({
          bootstrapToken: 'wrong-bootstrap-token-value',
          name: 'Platform Owner',
          email: 'owner@cityplus.test',
          password: STRONG_PASS_1,
        })
        .expect(403);

      // Missing env BOOTSTRAP_TOKEN
      const saved = process.env.BOOTSTRAP_TOKEN;
      try {
        delete process.env.BOOTSTRAP_TOKEN;
        await request(ctx.app.getHttpServer())
          .post('/auth/setup')
          .send({
            bootstrapToken: 'some-supplied-token-value',
            name: 'Platform Owner',
            email: 'owner@cityplus.test',
            password: STRONG_PASS_1,
          })
          .expect(403);

        // Env BOOTSTRAP_TOKEN shorter than 16 chars
        process.env.BOOTSTRAP_TOKEN = 'too-short-123';
        await request(ctx.app.getHttpServer())
          .post('/auth/setup')
          .send({
            bootstrapToken: 'too-short-123',
            name: 'Platform Owner',
            email: 'owner@cityplus.test',
            password: STRONG_PASS_1,
          })
          .expect(403);
      } finally {
        process.env.BOOTSTRAP_TOKEN = saved;
      }
    });

    it('POST /auth/setup succeeds once (201), writes AuditLog, flips status, and rejects replays with 410', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/auth/setup')
        .send({
          bootstrapToken: process.env.BOOTSTRAP_TOKEN,
          name: 'Platform Owner',
          email: 'owner@cityplus.test',
          password: STRONG_PASS_1,
        })
        .expect(201);

      expect(res.body).toMatchObject({
        name: 'Platform Owner',
        email: 'owner@cityplus.test',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      });
      expect(res.body.passwordHash).toBeUndefined();

      // AuditLog entry written
      const audit = await ctx.prisma.auditLog.findFirst({
        where: { action: 'platform.setup', entityId: res.body.id },
      });
      expect(audit).not.toBeNull();

      // Status is now false
      const statusRes = await request(ctx.app.getHttpServer()).get('/auth/setup/status').expect(200);
      expect(statusRes.body).toEqual({ needsSetup: false });

      // Replay permanently fails with 410 Gone
      const replay = await request(ctx.app.getHttpServer())
        .post('/auth/setup')
        .send({
          bootstrapToken: process.env.BOOTSTRAP_TOKEN,
          name: 'Second Owner',
          email: 'owner2@cityplus.test',
          password: STRONG_PASS_1,
        })
        .expect(410);
      expect(replay.body.code).toBe('SETUP_ALREADY_COMPLETED');
    });

    it('Enforces strong password across platform tenant creation, signup, admin user create/reset, and change-password', async () => {
      // Login as bootstrapped SUPER_ADMIN
      const ownerLogin = await request(ctx.app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'owner@cityplus.test', password: STRONG_PASS_1 })
        .expect(200);
      ownerCookie = extractCookie(ownerLogin);

      // 1. POST /platform/tenants rejects weak adminPassword
      await request(ctx.app.getHttpServer())
        .post('/platform/tenants')
        .set('Cookie', ownerCookie)
        .send({
          name: 'بلدية الاختبار',
          slug: 'test-muni',
          adminName: 'Admin One',
          adminEmail: 'admin@test-muni.ps',
          adminPassword: 'WeakPassword1', // missing special
        })
        .expect(400);

      // Valid strong password succeeds
      await request(ctx.app.getHttpServer())
        .post('/platform/tenants')
        .set('Cookie', ownerCookie)
        .send({
          name: 'بلدية الاختبار',
          slug: 'test-muni',
          adminName: 'Admin One',
          adminEmail: 'admin@test-muni.ps',
          adminPassword: STRONG_PASS_2,
        })
        .expect(201);

      // 2. POST /auth/signup rejects weak passwords
      for (const password of WEAK_PASSWORDS) {
        await request(ctx.app.getHttpServer())
          .post('/auth/signup')
          .send({
            name: 'Signup Staff',
            email: 'signup@test-muni.ps',
            password,
            tenantSlug: 'test-muni',
          })
          .expect(400);
      }

      // Valid signup succeeds
      await request(ctx.app.getHttpServer())
        .post('/auth/signup')
        .send({
          name: 'Signup Staff',
          email: 'signup@test-muni.ps',
          password: STRONG_PASS_3,
          tenantSlug: 'test-muni',
        })
        .expect(201);

      // Login as tenant ADMIN
      const adminLogin = await request(ctx.app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'admin@test-muni.ps', password: STRONG_PASS_2 })
        .expect(200);
      adminCookie = extractCookie(adminLogin);

      // 3. POST /users rejects weak password
      await request(ctx.app.getHttpServer())
        .post('/users')
        .set('Cookie', adminCookie)
        .send({
          name: 'Staff User',
          email: 'staff@test-muni.ps',
          password: 'weakpassword',
          role: 'STAFF',
        })
        .expect(400);

      // Valid POST /users succeeds
      const created = await request(ctx.app.getHttpServer())
        .post('/users')
        .set('Cookie', adminCookie)
        .send({
          name: 'Staff User',
          email: 'staff@test-muni.ps',
          password: STRONG_PASS_3,
          role: 'STAFF',
        })
        .expect(201);
      createdStaffId = created.body.id;

      // 4. POST /users/:id/password rejects weak password
      await request(ctx.app.getHttpServer())
        .post(`/users/${createdStaffId}/password`)
        .set('Cookie', adminCookie)
        .send({ password: 'Short1!a' })
        .expect(400);

      // Valid reset succeeds
      await request(ctx.app.getHttpServer())
        .post(`/users/${createdStaffId}/password`)
        .set('Cookie', adminCookie)
        .send({ password: STRONG_PASS_4 })
        .expect(201);

      // 5. POST /auth/password rejects weak newPassword
      await request(ctx.app.getHttpServer())
        .post('/auth/password')
        .set('Cookie', adminCookie)
        .send({ currentPassword: STRONG_PASS_2, newPassword: 'OnlyLettersAnd1' })
        .expect(400);

      // Valid change-password succeeds
      await request(ctx.app.getHttpServer())
        .post('/auth/password')
        .set('Cookie', adminCookie)
        .send({ currentPassword: STRONG_PASS_2, newPassword: STRONG_PASS_4 })
        .expect(200);
    });

    it('POST /auth/login still allows existing legacy-password accounts to authenticate cleanly', async () => {
      const tenant = await ctx.prisma.tenant.findUniqueOrThrow({ where: { slug: 'test-muni' } });
      await ctx.prisma.user.create({
        data: {
          tenantId: tenant.id,
          name: 'Legacy User',
          email: 'legacy@test-muni.ps',
          passwordHash: await bcrypt.hash('Admin@12345', 10),
          role: 'STAFF',
          status: 'ACTIVE',
        },
      });

      await request(ctx.app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'legacy@test-muni.ps', password: 'Admin@12345' })
        .expect(200);
    });
  });
});
