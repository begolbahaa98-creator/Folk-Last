import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { AppError } from '../errors.ts';
import type { SessionActor } from './validators.ts';

const scrypt = promisify(scryptCb);

export const SESSION_COOKIE_NAME = 'al_rally_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const runtimeSessionSecret = randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production' && !process.env.VITEST) {
    throw new AppError(
      'failed-precondition',
      'إعدادات الأمان (SESSION_SECRET) غير مكتملة على الخادم.',
    );
  }
  return runtimeSessionSecret;
}

interface SessionPayload {
  uid: string;
  role: 'team' | 'admin';
  teamId?: string;
  email?: string;
  exp: number;
}

export function signSessionToken(actor: SessionActor, nowMs: number = Date.now()): string {
  const payload: SessionPayload = {
    uid: actor.uid,
    role: actor.role,
    ...(actor.teamId ? { teamId: actor.teamId } : {}),
    ...(actor.email ? { email: actor.email } : {}),
    exp: nowMs + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined | null,
  nowMs: number = Date.now(),
): SessionActor | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as Partial<SessionPayload>;
    if (!decoded || typeof decoded.uid !== 'string' || typeof decoded.exp !== 'number') {
      return null;
    }
    if (decoded.exp <= nowMs) {
      return null;
    }
    if (decoded.role !== 'team' && decoded.role !== 'admin') {
      return null;
    }
    return {
      uid: decoded.uid,
      role: decoded.role,
      ...(typeof decoded.teamId === 'string' ? { teamId: decoded.teamId } : {}),
      ...(typeof decoded.email === 'string' ? { email: decoded.email } : {}),
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

export function extractSessionFromRequest(req: Request): {
  actor: SessionActor | null;
  usedCookie: boolean;
} {
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    const actor = verifySessionToken(token);
    if (actor) {
      return { actor, usedCookie: false };
    }
  }

  const cookieToken = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  if (cookieToken) {
    const actor = verifySessionToken(cookieToken);
    if (actor) {
      return { actor, usedCookie: true };
    }
  }

  return { actor: null, usedCookie: false };
}

export function setSessionCookie(res: Response, token: string): void {
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export function isMutationCsrfSafe(req: Request): boolean {
  if (req.get('x-requested-with') === 'XMLHttpRequest') {
    return true;
  }
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return originHost === host.toLowerCase();
    } catch {
      return false;
    }
  }
  return false;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const expected = Buffer.from(hexHash, 'hex');
  const derived = (await scrypt(password, salt, expected.length)) as Buffer;
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}
