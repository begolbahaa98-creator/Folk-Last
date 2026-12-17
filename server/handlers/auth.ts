import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { LOGIN_MIN_DURATION_MS } from '../constants.js';
import type { QueryExecutor } from '../db.js';
import { AppError } from '../errors.js';
import { sanitizeAuditDetails } from '../lib/audit.js';
import { hashTeamCode, normalizeTeamCode } from '../lib/codes.js';
import {
  checkLoginRateLimit,
  clearInMemoryLoginFailures,
  ensureMinDuration,
  recordLoginFailure,
} from '../lib/rateLimit.js';
import { hashPassword, signSessionToken, verifyPassword } from '../lib/session.js';
import {
  AdminCredentialsSchema,
  AdminLoginSchema,
  LoginWithTeamCodeSchema,
  parseInput,
} from '../lib/validators.js';

const GENERIC_LOGIN_ERROR_MESSAGE = 'رمز الفريق غير صحيح أو غير مفعل.';
const LOCKOUT_ERROR_MESSAGE =
  'تم إيقاف محاولات الدخول مؤقتاً. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.';

export interface LoginWithTeamCodeResult {
  sessionToken: string;
  teamId: string;
  teamName: string;
}

export async function handleLoginWithTeamCode(
  rawData: unknown,
  caller: { ip: string },
  deps: { db: QueryExecutor; minDurationMs?: number },
): Promise<LoginWithTeamCodeResult> {
  const startMs = Date.now();
  const minDurationMs = deps.minDurationMs ?? LOGIN_MIN_DURATION_MS;
  const ipKey = caller.ip?.trim() || 'unknown-ip';

  const maybeDeviceId =
    typeof rawData === 'object' &&
    rawData !== null &&
    typeof (rawData as Record<string, unknown>).deviceId === 'string'
      ? ((rawData as Record<string, unknown>).deviceId as string)
      : undefined;
  const deviceKey =
    maybeDeviceId && maybeDeviceId.trim().length >= 4 && maybeDeviceId.trim().length <= 128
      ? maybeDeviceId.trim()
      : undefined;

  const limitCheck = await checkLoginRateLimit({
    db: deps.db,
    ipKey,
    deviceKey,
  });

  if (!limitCheck.allowed) {
    await ensureMinDuration(startMs, minDurationMs);
    throw new AppError('resource-exhausted', LOCKOUT_ERROR_MESSAGE, {
      retryAfterSeconds: limitCheck.retryAfterSeconds,
    });
  }

  const parsed = LoginWithTeamCodeSchema.safeParse(rawData);
  const normalizedCode = parsed.success ? normalizeTeamCode(parsed.data.code) : '';

  let matchedTeamId: string | null = null;
  let matchedTeamName = '';
  let isTeamActive = false;

  if (parsed.success && normalizedCode.length >= 8) {
    const codeHash = hashTeamCode(normalizedCode);
    const res = await deps.db.query<{ id: string; name: string; active: boolean }>(
      `SELECT t.id, t.name, t.active
       FROM team_security s
       INNER JOIN teams t ON t.id = s.team_id
       WHERE s.code_hash = $1
       LIMIT 1`,
      [codeHash],
    );

    if (res.rowCount && res.rows[0]?.active === true) {
      matchedTeamId = res.rows[0].id;
      matchedTeamName = res.rows[0].name;
      isTeamActive = true;
    }
  }

  if (!matchedTeamId || !isTeamActive) {
    const failureState = await recordLoginFailure({
      db: deps.db,
      ipKey,
      deviceKey,
    });
    await ensureMinDuration(startMs, minDurationMs);
    if (failureState.lockedOut) {
      throw new AppError('resource-exhausted', LOCKOUT_ERROR_MESSAGE, {
        retryAfterSeconds: failureState.retryAfterSeconds,
      });
    }
    throw new AppError('permission-denied', GENERIC_LOGIN_ERROR_MESSAGE);
  }

  clearInMemoryLoginFailures({ ipKey, deviceKey });
  const sessionToken = signSessionToken({
    uid: matchedTeamId,
    role: 'team',
    teamId: matchedTeamId,
  });

  await ensureMinDuration(startMs, minDurationMs);
  return {
    sessionToken,
    teamId: matchedTeamId,
    teamName: matchedTeamName,
  };
}

export async function handleAdminStatus(db: QueryExecutor): Promise<{
  needsBootstrap: boolean;
  envConfigured: boolean;
}> {
  const envPassword = process.env.ADMIN_PASSWORD?.trim() ?? '';
  if (envPassword.length > 0) {
    return { needsBootstrap: false, envConfigured: true };
  }

  const res = await db.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM admins');
  const count = res.rows[0]?.cnt ?? 0;
  return {
    needsBootstrap: count === 0,
    envConfigured: false,
  };
}

export async function handleAdminBootstrap(
  rawData: unknown,
  db: Pool,
): Promise<{ sessionToken: string; email: string }> {
  // Allow bootstrap on Vercel (VERCEL=1) but block in other production environments
  // Vercel sets VERCEL=1, so we allow bootstrap there for initial admin setup
  const isVercel = process.env.VERCEL === '1';
  if (process.env.NODE_ENV === 'production' && !isVercel) {
    throw new AppError('failed-precondition', 'التسجيل الذاتي (bootstrap) معطل في بيئة الإنتاج.');
  }
  if (process.env.ADMIN_PASSWORD?.trim()) {
    throw new AppError(
      'failed-precondition',
      'حساب المشرف مضبوط بالفعل عبر إعدادات البيئة (ADMIN_PASSWORD).',
    );
  }

  const input = parseInput(AdminCredentialsSchema, rawData);
  const email = input.email.toLowerCase();
  const passwordHash = await hashPassword(input.password);
  const adminId = `admin-${randomUUID()}`;

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE admins IN SHARE ROW EXCLUSIVE MODE');

    const countRes = await client.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM admins');
    if ((countRes.rows[0]?.cnt ?? 0) > 0) {
      throw new AppError(
        'failed-precondition',
        'تم إعداد حساب المشرف الأول مسبقاً. استخدم نموذج تسجيل الدخول.',
      );
    }

    await client.query(
      `INSERT INTO admins (id, email, password_hash, created_at)
       VALUES ($1, $2, $3, NOW())`,
      [adminId, email, passwordHash],
    );

    await client.query(
      `INSERT INTO audit_log (id, action, actor_uid, actor_email, target_type, target_id, details, created_at)
       VALUES ($1, 'bootstrapAdmin', $2, $3, 'admin', $2, $4::jsonb, NOW())`,
      [randomUUID(), adminId, email, JSON.stringify(sanitizeAuditDetails({ email }))],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  const sessionToken = signSessionToken({
    uid: adminId,
    role: 'admin',
    email,
  });

  return { sessionToken, email };
}

function constantTimeEqualsString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export async function handleAdminLogin(
  rawData: unknown,
  caller: { ip: string },
  deps: { db: QueryExecutor; minDurationMs?: number },
): Promise<{ sessionToken: string; email: string }> {
  const startMs = Date.now();
  const minDurationMs = deps.minDurationMs ?? LOGIN_MIN_DURATION_MS;
  const ipKey = caller.ip?.trim() || 'unknown-ip';

  const limitCheck = await checkLoginRateLimit({
    db: deps.db,
    ipKey,
    deviceKey: 'admin-login',
  });

  if (!limitCheck.allowed) {
    await ensureMinDuration(startMs, minDurationMs);
    throw new AppError('resource-exhausted', LOCKOUT_ERROR_MESSAGE, {
      retryAfterSeconds: limitCheck.retryAfterSeconds,
    });
  }

  const parsed = AdminLoginSchema.safeParse(rawData);
  let matchedUid: string | null = null;
  let matchedEmail = '';

  if (parsed.success) {
    const email = parsed.data.email.toLowerCase();
    const envPassword = process.env.ADMIN_PASSWORD?.trim();
    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

    if (envPassword) {
      const emailOk = !envEmail || email === envEmail;
      if (emailOk && constantTimeEqualsString(parsed.data.password, envPassword)) {
        matchedUid = 'admin-env';
        matchedEmail = email;
      }
    }

    if (!matchedUid) {
      const res = await deps.db.query<{ id: string; email: string; password_hash: string }>(
        'SELECT id, email, password_hash FROM admins WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [email],
      );
      if (res.rowCount && res.rows[0]) {
        const valid = await verifyPassword(parsed.data.password, res.rows[0].password_hash);
        if (valid) {
          matchedUid = res.rows[0].id;
          matchedEmail = res.rows[0].email;
        }
      }
    }
  }

  if (!matchedUid) {
    const failureState = await recordLoginFailure({
      db: deps.db,
      ipKey,
      deviceKey: 'admin-login',
    });
    await ensureMinDuration(startMs, minDurationMs);
    if (failureState.lockedOut) {
      throw new AppError('resource-exhausted', LOCKOUT_ERROR_MESSAGE, {
        retryAfterSeconds: failureState.retryAfterSeconds,
      });
    }
    throw new AppError('permission-denied', 'بيانات الدخول غير صحيحة.');
  }

  clearInMemoryLoginFailures({ ipKey, deviceKey: 'admin-login' });
  const sessionToken = signSessionToken({
    uid: matchedUid,
    role: 'admin',
    email: matchedEmail,
  });

  await ensureMinDuration(startMs, minDurationMs);
  return {
    sessionToken,
    email: matchedEmail,
  };
}
