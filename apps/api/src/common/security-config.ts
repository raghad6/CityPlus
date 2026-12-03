const MIN_JWT_SECRET_LENGTH = 32;

const FORBIDDEN_JWT_SECRETS = new Set([
  'dev-secret-change-me',
  'please-change-this-secret',
  'change-me-to-a-long-random-string',
  'change-me',
  'changeme',
  'secret',
  'jwt-secret',
  'supersecret',
]);

const FORBIDDEN_JWT_SUBSTRINGS = ['dev-secret-change-me', 'please-change-this-secret'];

/**
 * Validates JWT_SECRET on startup. Refuses missing, short (< 32 chars), or known weak/default values.
 */
export function validateJwtSecret(raw?: string): string {
  const secret = typeof raw === 'string' ? raw.trim() : '';
  if (!secret) {
    throw new Error('FATAL: JWT_SECRET must be set and at least 32 characters long.');
  }
  const normalized = secret.toLowerCase();
  if (
    FORBIDDEN_JWT_SECRETS.has(normalized) ||
    FORBIDDEN_JWT_SUBSTRINGS.some((bad) => normalized.includes(bad))
  ) {
    throw new Error(
      'FATAL: JWT_SECRET matches a forbidden weak/default value. Configure a strong random secret (>= 32 characters).',
    );
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`FATAL: JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long.`);
  }
  return secret;
}

/**
 * Resolves the CORS origin allowlist.
 * - Production: requires explicit comma-separated WEB_ORIGIN (refuses wildcard or empty).
 * - Non-production: uses WEB_ORIGIN if provided, otherwise defaults to ['http://localhost:3000'].
 */
export function resolveCorsOrigin(
  rawWebOrigin?: string,
  nodeEnv?: string,
): string[] {
  const effectiveOrigin = arguments.length >= 1 ? rawWebOrigin : process.env.WEB_ORIGIN;
  const effectiveEnv = arguments.length >= 2 ? nodeEnv : process.env.NODE_ENV;
  const origins = (effectiveOrigin ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (origins.includes('*')) {
    throw new Error('FATAL: WEB_ORIGIN must not contain "*" when credentials are enabled.');
  }

  if (effectiveEnv === 'production') {
    if (origins.length === 0) {
      throw new Error('FATAL: WEB_ORIGIN must be explicitly configured in production.');
    }
    return origins;
  }

  return origins.length > 0 ? origins : ['http://localhost:3000'];
}

/**
 * Resolves Express `trust proxy` setting (default 1 for single reverse proxy such as Caddy).
 */
export function resolveTrustProxy(raw?: string): number | boolean {
  const effective = arguments.length >= 1 ? raw : process.env.TRUST_PROXY;
  if (effective === 'false' || effective === '0') return false;
  if (effective === 'true') return true;
  if (effective && /^\d+$/.test(effective)) return Number(effective);
  return 1;
}

/**
 * Defaults COOKIE_SECURE to true in production while respecting explicit COOKIE_SECURE=true/false.
 */
export function isCookieSecure(
  cookieSecure?: string,
  nodeEnv?: string,
): boolean {
  const effectiveSecure = arguments.length >= 1 ? cookieSecure : process.env.COOKIE_SECURE;
  const effectiveEnv = arguments.length >= 2 ? nodeEnv : process.env.NODE_ENV;
  if (effectiveSecure === 'true') return true;
  if (effectiveSecure === 'false') return false;
  return effectiveEnv === 'production';
}

/**
 * Dynamic per-route throttle limit for auth/sensitive endpoints.
 * Keeps E2E/Jest runs deterministic while preserving strict limits in dev/production,
 * and allows explicit override via THROTTLE_AUTH_LIMIT.
 */
export function authThrottleLimit(defaultLimit: number): () => number {
  return () => {
    const override = process.env.THROTTLE_AUTH_LIMIT;
    if (override) {
      const parsed = Number(override);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    if (process.env.NODE_ENV === 'test') {
      return Math.max(defaultLimit, 100);
    }
    return defaultLimit;
  };
}

/**
 * Dynamic global throttle limit.
 */
export function globalThrottleLimit(defaultLimit = 300): () => number {
  return () => (process.env.NODE_ENV === 'test' ? Math.max(defaultLimit, 1000) : defaultLimit);
}
