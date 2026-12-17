import { createHmac, randomInt } from 'node:crypto';
import { AppError } from '../errors.js';

// Unambiguous Crockford-like alphabet excluding 0, O, 1, I, L
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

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

let cachedFallbackPepper: string | null = null;

export function getTeamCodePepper(): string {
  const configured = process.env.TEAM_CODE_PEPPER?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }

  if (process.env.VITEST) {
    return 'vitest-ephemeral-test-pepper-only';
  }

  // Deterministic server-only derivation in preview when TEAM_CODE_PEPPER isn't explicitly set yet,
  // avoiding hardcoded secret literals while keeping codes verifiable across preview restarts.
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (dbUrl && process.env.NODE_ENV !== 'production') {
    if (!cachedFallbackPepper) {
      cachedFallbackPepper = createHmac('sha256', dbUrl)
        .update('al-rally-preview-team-code-pepper')
        .digest('hex');
    }
    return cachedFallbackPepper;
  }

  throw new AppError(
    'failed-precondition',
    'إعدادات الأمان (TEAM_CODE_PEPPER) غير مكتملة على الخادم.',
  );
}

export function normalizeTeamCode(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g, (digit) => ARABIC_DIGIT_MAP[digit] ?? digit)
    .replace(/[\s\-_\u200B-\u200D\uFEFF]+/g, '')
    .toUpperCase();
}

export function hashTeamCode(normalizedCode: string): string {
  return createHmac('sha256', getTeamCodePepper())
    .update(`team-code:${normalizedCode}`, 'utf8')
    .digest('hex');
}

export function hashRateLimitKey(rawKey: string): string {
  const secret =
    process.env.TEAM_CODE_PEPPER?.trim() || process.env.DATABASE_URL?.trim() || 'rate-limit-local';
  return createHmac('sha256', secret)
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
