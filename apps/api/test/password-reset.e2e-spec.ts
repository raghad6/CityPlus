import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import request from 'supertest';
import { clearMailpit, getMailpitMessage, listMailpitMessages } from './mailpit-helper';
import { createTestApp, resetTestDb, TestAppContext } from './test-db';

const INITIAL_PASS = 'Str0ng!InitPass1';
const NEW_PASS = 'Str0ng!ResetPass2';

function extractResetToken(text: string): string {
  const match = text.match(/\/reset-password\/([a-f0-9]{64})/i);
  if (!match) {
    throw new Error(`Could not find /reset-password/<token> link in email body:\n${text}`);
  }
  return match[1];
}

describe('Password Reset by Email — Item 3.2 (Live Mailpit e2e)', () => {
  let ctx: TestAppContext;
  let tenantId: string;
  let activeUserId: string;

  beforeAll(async () => {
    process.env.SMTP_HOST = process.env.SMTP_HOST || '127.0.0.1';
    process.env.SMTP_PORT = process.env.SMTP_PORT || '1025';
    process.env.SMTP_SECURE = 'false';
    process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:3000';

    ctx = await createTestApp();
    await resetTestDb(ctx.prisma);
    await clearMailpit();

    const tenant = await ctx.prisma.tenant.create({
      data: { name: 'بلدية دورا', nameEn: 'Dura Municipality', slug: 'dura-reset', planYear: 2025 },
    });
    tenantId = tenant.id;

    const hash = await bcrypt.hash(INITIAL_PASS, 10);
    const activeUser = await ctx.prisma.user.create({
      data: {
        tenantId,
        name: 'أحمد المهندس',
        email: 'engineer@dura-reset.ps',
        passwordHash: hash,
        role: 'STAFF',
        status: 'ACTIVE',
      },
    });
    activeUserId = activeUser.id;

    await ctx.prisma.user.create({
      data: {
        tenantId,
        name: 'Disabled User',
        email: 'disabled@dura-reset.ps',
        passwordHash: hash,
        role: 'STAFF',
        status: 'DISABLED',
      },
    });
  });

  afterAll(async () => {
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('POST /auth/forgot-password is non-enumerating for unknown and inactive accounts', async () => {
    await clearMailpit();
    const server = ctx.app.getHttpServer();

    const r1 = await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'nobody@dura-reset.ps' })
      .expect(200);
    expect(r1.body).toEqual({ ok: true });

    const r2 = await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'disabled@dura-reset.ps' })
      .expect(200);
    expect(r2.body).toEqual({ ok: true });

    const msgs = await listMailpitMessages();
    expect(msgs).toHaveLength(0);

    const logs = await ctx.prisma.emailDeliveryLog.findMany({ where: { type: 'PASSWORD_RESET' } });
    expect(logs).toHaveLength(0);
  });

  it('sends bilingual reset email via Mailpit, stores hashed token, invalidates old tokens, resets password, and writes AuditLog + EmailDeliveryLog', async () => {
    await clearMailpit();
    const server = ctx.app.getHttpServer();

    // 1. First request generates token #1
    const req1 = await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'engineer@dura-reset.ps' })
      .expect(200);
    expect(req1.body).toEqual({ ok: true });

    const msgsAfterFirst = await listMailpitMessages();
    expect(msgsAfterFirst).toHaveLength(1);
    const detail1 = await getMailpitMessage(msgsAfterFirst[0].ID);
    expect(detail1.To.map((t) => t.Address)).toContain('engineer@dura-reset.ps');
    expect(detail1.HTML).toContain('dir="rtl"');
    expect(detail1.HTML).toContain('إعادة تعيين كلمة المرور');
    expect(detail1.HTML).toContain('Reset Password');

    const token1 = extractResetToken(detail1.HTML);
    const token1Hash = crypto.createHash('sha256').update(token1, 'utf8').digest('hex');

    // Verify stored token is SHA-256 hash, never raw token
    const stored1 = await ctx.prisma.passwordResetToken.findUnique({ where: { tokenHash: token1Hash } });
    expect(stored1).not.toBeNull();
    expect(stored1!.userId).toBe(activeUserId);
    expect(stored1!.usedAt).toBeNull();
    expect(stored1!.tokenHash).not.toBe(token1);

    // 2. Second request invalidates token #1 and issues token #2
    await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'engineer@dura-reset.ps' })
      .expect(200);

    const stored1AfterSecond = await ctx.prisma.passwordResetToken.findUniqueOrThrow({ where: { id: stored1!.id } });
    expect(stored1AfterSecond.usedAt).not.toBeNull();

    // Trying to use invalidated token #1 fails with 400 INVALID_OR_EXPIRED_TOKEN
    const badOld = await request(server)
      .post('/auth/reset-password')
      .send({ token: token1, newPassword: NEW_PASS })
      .expect(400);
    expect(badOld.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    // Fetch latest Mailpit message for token #2
    const msgsAfterSecond = await listMailpitMessages();
    expect(msgsAfterSecond).toHaveLength(2);
    const newestSummary = msgsAfterSecond.find((m) => m.ID !== msgsAfterFirst[0].ID)!;
    const detail2 = await getMailpitMessage(newestSummary.ID);
    const token2 = extractResetToken(detail2.HTML);
    expect(token2).not.toBe(token1);

    // Verify EmailDeliveryLog rows exist for PASSWORD_RESET
    const logs = await ctx.prisma.emailDeliveryLog.findMany({
      where: { tenantId, type: 'PASSWORD_RESET', recipient: 'engineer@dura-reset.ps' },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs).toHaveLength(2);
    for (const log of logs) {
      expect(log.status).toBe('SENT');
      expect(log.providerMessageId).toBeTruthy();
    }

    // 3. Weak password is rejected with 400 and does NOT consume token #2
    await request(server)
      .post('/auth/reset-password')
      .send({ token: token2, newPassword: 'weak' })
      .expect(400);

    // 4. Valid reset with token #2 succeeds (200)
    const resetRes = await request(server)
      .post('/auth/reset-password')
      .send({ token: token2, newPassword: NEW_PASS })
      .expect(200);
    expect(resetRes.body).toEqual({ ok: true });

    // 5. Replaying token #2 fails with 400 INVALID_OR_EXPIRED_TOKEN
    const replayRes = await request(server)
      .post('/auth/reset-password')
      .send({ token: token2, newPassword: 'Str0ng!AnotherPass3' })
      .expect(400);
    expect(replayRes.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    // 6. Old password fails login, new password succeeds
    await request(server)
      .post('/auth/login')
      .send({ email: 'engineer@dura-reset.ps', password: INITIAL_PASS })
      .expect(401);

    await request(server)
      .post('/auth/login')
      .send({ email: 'engineer@dura-reset.ps', password: NEW_PASS })
      .expect(200);

    // 7. AuditLog entry written for auth.password_reset
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { tenantId, userId: activeUserId, action: 'auth.password_reset' },
    });
    expect(audit).not.toBeNull();
  });

  it('rejects expired tokens with 400 INVALID_OR_EXPIRED_TOKEN', async () => {
    const expiredRaw = crypto.randomBytes(32).toString('hex');
    const expiredHash = crypto.createHash('sha256').update(expiredRaw, 'utf8').digest('hex');

    await ctx.prisma.passwordResetToken.create({
      data: {
        userId: activeUserId,
        tokenHash: expiredHash,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const res = await request(ctx.app.getHttpServer())
      .post('/auth/reset-password')
      .send({ token: expiredRaw, newPassword: 'Str0ng!ExpiredPass9' })
      .expect(400);
    expect(res.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('logs SKIPPED without throwing when SMTP_HOST is empty', async () => {
    const savedHost = process.env.SMTP_HOST;
    try {
      process.env.SMTP_HOST = '';
      const res = await request(ctx.app.getHttpServer())
        .post('/auth/forgot-password')
        .send({ email: 'engineer@dura-reset.ps' })
        .expect(200);
      expect(res.body).toEqual({ ok: true });

      const skipped = await ctx.prisma.emailDeliveryLog.findFirst({
        where: { tenantId, type: 'PASSWORD_RESET', status: 'SKIPPED' },
        orderBy: { createdAt: 'desc' },
      });
      expect(skipped).not.toBeNull();
    } finally {
      process.env.SMTP_HOST = savedHost;
    }
  });
});
