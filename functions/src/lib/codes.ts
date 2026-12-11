import { createHmac, randomInt } from 'node:crypto';
import { HttpsError } from 'firebase-functions/v2/https';

// Unambiguous Crockford-like alphabet excluding 0, O, 1, I, L
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const EMULATOR_FALLBACK_PEPPER = 'al-rally-local-emulator-pepper-not-for-prod';

const ARABIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function getTeamCodePepper(): string {
  const configured = process.env.TEAM_CODE_PEPPER?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }

  const isLocalTestOrEmulator =
    process.env.FUNCTIONS_EMULATOR === 'true' ||
    Boolean(process.env.FIRESTORE_EMULATOR_HOST) ||
    Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST) ||
    Boolean(process.env.VITEST);

  if (isLocalTestOrEmulator) {
    return EMULATOR_FALLBACK_PEPPER;
  }

  throw new HttpsError('failed-precondition', 'إعدادات الأمان غير مكتملة على الخادم.');
}

export function normalizeTeamCode(raw: string): string {
  const normalized = raw
    .normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g, (digit) => ARABIC_DIGIT_MAP[digit] ?? digit)
    .replace(/[\s\-_\u200B-\u200D\uFEFF]+/g, '')
    .toUpperCase();

  return normalized;
}

export function hashTeamCode(normalizedCode: string): string {
  return createHmac('sha256', getTeamCodePepper())
    .update(`team-code:${normalizedCode}`, 'utf8')
    .digest('hex');
}

export function hashRateLimitKey(rawKey: string): string {
  return createHmac('sha256', getTeamCodePepper())
    .update(`rate-limit:${rawKey}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
}

export function generateTeamCode(): string {
  const chars: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    chars.push(CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)]);
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}

export function generateOrderNumber(): string {
  let suffix = '';
  for (let i = 0; i < 5; i += 1) {
    suffix += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return `ARK-${suffix}`;
}
