import request from 'supertest';
import { assertTestDatabaseUrl, createTestApp, resetTestDb, TestAppContext } from './test-db';

describe('Health & Auth Guard (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetTestDb(ctx.prisma);
  });

  afterAll(async () => {
    if (ctx?.app) {
      await ctx.app.close();
    }
  });

  it('assertTestDatabaseUrl rejects non-test/non-ci databases including cityplus', () => {
    expect(() => assertTestDatabaseUrl('postgresql://u:p@localhost:5433/cityplus')).toThrow(/Refusing/);
    expect(() => assertTestDatabaseUrl('postgresql://u:p@localhost:5433/cityplus_prod')).toThrow(/Refusing/);
    expect(() => assertTestDatabaseUrl('postgresql://u:p@localhost:5433/cityplus_test')).not.toThrow();
    expect(() => assertTestDatabaseUrl('postgresql://u:p@localhost:5433/cityplus_ci')).not.toThrow();
  });

  it('GET /health returns 200 with ok:true and db:ok when database is reachable', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/health').expect(200);

    expect(res.body).toMatchObject({
      ok: true,
      db: 'ok',
    });
    expect(typeof res.body.time).toBe('string');
  });

  it('GET /health returns 503 with ok:false and db:error when database is unreachable', async () => {
    const spy = jest.spyOn(ctx.prisma, '$queryRaw').mockRejectedValueOnce(new Error('DB connection lost'));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const res = await request(ctx.app.getHttpServer()).get('/health').expect(503);

      expect(res.body).toMatchObject({
        ok: false,
        db: 'error',
      });
      expect(typeof res.body.time).toBe('string');
      expect(errSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(errSpy.mock.calls[0][0]);
      expect(logged).toMatchObject({
        level: 'error',
        statusCode: 503,
        method: 'GET',
        path: '/health',
      });
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('rejects unauthenticated requests to protected routes with 401', async () => {
    await request(ctx.app.getHttpServer()).get('/auth/me').expect(401);
    await request(ctx.app.getHttpServer()).get('/projects').expect(401);
    await request(ctx.app.getHttpServer()).get('/dashboard').expect(401);
  });
});
