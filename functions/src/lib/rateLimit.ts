import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  LOGIN_LOCKOUT_MS,
  LOGIN_MAX_FAILURES_PER_DEVICE,
  LOGIN_MAX_FAILURES_PER_IP,
  LOGIN_MIN_DURATION_MS,
  LOGIN_WINDOW_MS,
} from '../constants.js';
import { hashRateLimitKey } from './codes.js';

interface MemoryBucket {
  failures: number[];
  lockoutUntilMs: number;
  persistedLockoutUntilMs: number;
  dbCheckedAtMs: number;
}

const ipBuckets = new Map<string, MemoryBucket>();
const deviceBuckets = new Map<string, MemoryBucket>();

const MAX_CACHE_ENTRIES = 2000;
const DB_CHECK_TTL_MS = 60_000;

function getOrCreateBucket(map: Map<string, MemoryBucket>, keyHash: string): MemoryBucket {
  if (map.size > MAX_CACHE_ENTRIES) {
    const now = Date.now();
    for (const [k, bucket] of map.entries()) {
      const hasRecentFailures = bucket.failures.some((t) => now - t < LOGIN_WINDOW_MS);
      if (!hasRecentFailures && bucket.lockoutUntilMs <= now) {
        map.delete(k);
      }
    }
    if (map.size > MAX_CACHE_ENTRIES) {
      map.clear();
    }
  }

  let bucket = map.get(keyHash);
  if (!bucket) {
    bucket = {
      failures: [],
      lockoutUntilMs: 0,
      persistedLockoutUntilMs: 0,
      dbCheckedAtMs: 0,
    };
    map.set(keyHash, bucket);
  }
  return bucket;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export async function checkLoginRateLimit(params: {
  db: Firestore;
  ipKey: string;
  deviceKey?: string;
  nowMs?: number;
}): Promise<RateLimitCheckResult> {
  const { db, ipKey, deviceKey } = params;
  const nowMs = params.nowMs ?? Date.now();

  const ipHash = hashRateLimitKey(`ip:${ipKey}`);
  const ipBucket = getOrCreateBucket(ipBuckets, ipHash);

  const deviceHash = deviceKey ? hashRateLimitKey(`device:${deviceKey}`) : null;
  const deviceBucket = deviceHash ? getOrCreateBucket(deviceBuckets, deviceHash) : null;

  // Fast-path in-memory check: zero Firestore reads or writes on locked callers
  const inMemoryLockUntil = Math.max(ipBucket.lockoutUntilMs, deviceBucket?.lockoutUntilMs ?? 0);
  if (inMemoryLockUntil > nowMs) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((inMemoryLockUntil - nowMs) / 1000)),
    };
  }

  // Only consult Firestore once per DB_CHECK_TTL_MS for a bucket to sync cross-instance lockouts
  const checks: Array<{
    docId: string;
    bucket: MemoryBucket;
  }> = [];

  if (nowMs - ipBucket.dbCheckedAtMs > DB_CHECK_TTL_MS) {
    checks.push({ docId: `ip_${ipHash}`, bucket: ipBucket });
  }
  if (deviceBucket && deviceHash && nowMs - deviceBucket.dbCheckedAtMs > DB_CHECK_TTL_MS) {
    checks.push({ docId: `device_${deviceHash}`, bucket: deviceBucket });
  }

  if (checks.length > 0) {
    const refs = checks.map((item) => db.collection(COLLECTIONS.RATE_LIMITS).doc(item.docId));
    const snapshots = await db.getAll(...refs);
    for (let i = 0; i < checks.length; i += 1) {
      const snap = snapshots[i];
      const bucket = checks[i].bucket;
      bucket.dbCheckedAtMs = nowMs;
      if (snap.exists) {
        const lockoutTs = snap.get('lockoutUntil') as Timestamp | undefined;
        const lockoutMs = lockoutTs ? lockoutTs.toMillis() : 0;
        if (lockoutMs > nowMs) {
          bucket.lockoutUntilMs = lockoutMs;
          bucket.persistedLockoutUntilMs = lockoutMs;
        }
      }
    }
  }

  const resolvedLockUntil = Math.max(ipBucket.lockoutUntilMs, deviceBucket?.lockoutUntilMs ?? 0);
  if (resolvedLockUntil > nowMs) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((resolvedLockUntil - nowMs) / 1000)),
    };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export async function recordLoginFailure(params: {
  db: Firestore;
  ipKey: string;
  deviceKey?: string;
  nowMs?: number;
}): Promise<{ lockedOut: boolean; retryAfterSeconds: number }> {
  const { db, ipKey, deviceKey } = params;
  const nowMs = params.nowMs ?? Date.now();
  const windowStart = nowMs - LOGIN_WINDOW_MS;

  const ipHash = hashRateLimitKey(`ip:${ipKey}`);
  const ipBucket = getOrCreateBucket(ipBuckets, ipHash);
  ipBucket.failures = ipBucket.failures.filter((t) => t > windowStart);
  ipBucket.failures.push(nowMs);

  const ipThreshold = deviceKey ? LOGIN_MAX_FAILURES_PER_IP : LOGIN_MAX_FAILURES_PER_DEVICE;
  let newLockoutUntilMs = 0;

  const writeOps: Promise<unknown>[] = [];

  if (ipBucket.failures.length >= ipThreshold) {
    const lockoutUntilMs = nowMs + LOGIN_LOCKOUT_MS;
    if (lockoutUntilMs > ipBucket.lockoutUntilMs) {
      ipBucket.lockoutUntilMs = lockoutUntilMs;
    }
    newLockoutUntilMs = Math.max(newLockoutUntilMs, ipBucket.lockoutUntilMs);

    // Write to Firestore only when a lockout actually starts
    if (ipBucket.persistedLockoutUntilMs <= nowMs) {
      ipBucket.persistedLockoutUntilMs = ipBucket.lockoutUntilMs;
      const nowTs = Timestamp.fromMillis(nowMs);
      writeOps.push(
        db
          .collection(COLLECTIONS.RATE_LIMITS)
          .doc(`ip_${ipHash}`)
          .set({
            scope: 'ip',
            keyHash: ipHash,
            failedAttempts: ipBucket.failures.length,
            lockoutUntil: Timestamp.fromMillis(ipBucket.lockoutUntilMs),
            updatedAt: nowTs,
          }),
      );
    }
  }

  if (deviceKey) {
    const deviceHash = hashRateLimitKey(`device:${deviceKey}`);
    const deviceBucket = getOrCreateBucket(deviceBuckets, deviceHash);
    deviceBucket.failures = deviceBucket.failures.filter((t) => t > windowStart);
    deviceBucket.failures.push(nowMs);

    if (deviceBucket.failures.length >= LOGIN_MAX_FAILURES_PER_DEVICE) {
      const lockoutUntilMs = nowMs + LOGIN_LOCKOUT_MS;
      if (lockoutUntilMs > deviceBucket.lockoutUntilMs) {
        deviceBucket.lockoutUntilMs = lockoutUntilMs;
      }
      newLockoutUntilMs = Math.max(newLockoutUntilMs, deviceBucket.lockoutUntilMs);

      if (deviceBucket.persistedLockoutUntilMs <= nowMs) {
        deviceBucket.persistedLockoutUntilMs = deviceBucket.lockoutUntilMs;
        const nowTs = Timestamp.fromMillis(nowMs);
        writeOps.push(
          db
            .collection(COLLECTIONS.RATE_LIMITS)
            .doc(`device_${deviceHash}`)
            .set({
              scope: 'device',
              keyHash: deviceHash,
              failedAttempts: deviceBucket.failures.length,
              lockoutUntil: Timestamp.fromMillis(deviceBucket.lockoutUntilMs),
              updatedAt: nowTs,
            }),
        );
      }
    }
  }

  if (writeOps.length > 0) {
    await Promise.all(writeOps);
  }

  if (newLockoutUntilMs > nowMs) {
    return {
      lockedOut: true,
      retryAfterSeconds: Math.max(1, Math.ceil((newLockoutUntilMs - nowMs) / 1000)),
    };
  }

  return { lockedOut: false, retryAfterSeconds: 0 };
}

export function clearInMemoryLoginFailures(params: { ipKey: string; deviceKey?: string }): void {
  const ipHash = hashRateLimitKey(`ip:${params.ipKey}`);
  const ipBucket = ipBuckets.get(ipHash);
  if (ipBucket) {
    ipBucket.failures = [];
  }
  if (params.deviceKey) {
    const deviceHash = hashRateLimitKey(`device:${params.deviceKey}`);
    const deviceBucket = deviceBuckets.get(deviceHash);
    if (deviceBucket) {
      deviceBucket.failures = [];
    }
  }
}

export function resetRateLimitStoreForTests(): void {
  ipBuckets.clear();
  deviceBuckets.clear();
}

export async function ensureMinDuration(
  startMs: number,
  minDurationMs: number = LOGIN_MIN_DURATION_MS,
): Promise<void> {
  const elapsed = Date.now() - startMs;
  const remaining = minDurationMs - elapsed;
  if (remaining > 0) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, remaining);
    });
  }
}
