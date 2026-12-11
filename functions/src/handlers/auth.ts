import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { COLLECTIONS, LOGIN_MIN_DURATION_MS, TEAM_PRIVATE_DOC_ID } from '../constants.js';
import { hashTeamCode, normalizeTeamCode } from '../lib/codes.js';
import {
  checkLoginRateLimit,
  clearInMemoryLoginFailures,
  ensureMinDuration,
  recordLoginFailure,
} from '../lib/rateLimit.js';
import { LoginWithTeamCodeSchema } from '../lib/validators.js';

const GENERIC_LOGIN_ERROR_MESSAGE = 'رمز الفريق غير صحيح أو غير مفعل.';
const LOCKOUT_ERROR_MESSAGE =
  'تم إيقاف محاولات الدخول مؤقتاً. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.';

export interface LoginWithTeamCodeDeps {
  db: Firestore;
  auth: Auth;
  minDurationMs?: number;
}

export interface LoginWithTeamCodeResult {
  customToken: string;
  teamId: string;
  teamName: string;
}

export async function handleLoginWithTeamCode(
  rawData: unknown,
  caller: { ip: string },
  deps: LoginWithTeamCodeDeps,
): Promise<LoginWithTeamCodeResult> {
  const startMs = Date.now();
  const minDurationMs = deps.minDurationMs ?? LOGIN_MIN_DURATION_MS;
  const ipKey = caller.ip?.trim() || 'unknown-ip';

  // Extract optional deviceId safely for rate limiting even if payload has bad code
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
    throw new HttpsError('resource-exhausted', LOCKOUT_ERROR_MESSAGE, {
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
    const securityQuery = await deps.db
      .collectionGroup(COLLECTIONS.TEAM_PRIVATE)
      .where('codeHash', '==', codeHash)
      .limit(1)
      .get();

    if (!securityQuery.empty) {
      const securityDoc = securityQuery.docs[0];
      if (securityDoc.id === TEAM_PRIVATE_DOC_ID) {
        const teamRef = securityDoc.ref.parent.parent;
        if (teamRef) {
          const teamSnap = await teamRef.get();
          if (teamSnap.exists && teamSnap.get('active') === true) {
            matchedTeamId = teamSnap.id;
            matchedTeamName =
              typeof teamSnap.get('name') === 'string' ? (teamSnap.get('name') as string) : '';
            isTeamActive = true;
          }
        }
      }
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
      throw new HttpsError('resource-exhausted', LOCKOUT_ERROR_MESSAGE, {
        retryAfterSeconds: failureState.retryAfterSeconds,
      });
    }
    throw new HttpsError('permission-denied', GENERIC_LOGIN_ERROR_MESSAGE);
  }

  clearInMemoryLoginFailures({ ipKey, deviceKey });
  const customToken = await deps.auth.createCustomToken(matchedTeamId, {
    role: 'team',
    teamId: matchedTeamId,
  });

  await ensureMinDuration(startMs, minDurationMs);
  return {
    customToken,
    teamId: matchedTeamId,
    teamName: matchedTeamName,
  };
}
