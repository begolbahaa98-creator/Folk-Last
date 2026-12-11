/**
 * Checkout idempotency key lifecycle:
 * - Generates ONE UUID per checkout attempt and persists it in memory, sessionStorage, and localStorage.
 * - Reuses the exact same key across retries, refreshes, and multi-tab attempts for identical cart contents.
 * - Generates a fresh key ONLY after a confirmed successful order or when cart items/quantities change.
 */

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORAGE_KEY_PREFIX = 'al-rally-checkout-idem-v1:';

interface StoredCheckoutKey {
  signature: string;
  idempotencyKey: string;
}

const memoryKeyStore = new Map<string, StoredCheckoutKey>();

function getStorageKey(teamId: string): string {
  return `${STORAGE_KEY_PREFIX}${teamId}`;
}

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function computeCartSignature(items: Array<{ productId: string; qty: number }>): string {
  if (items.length === 0) return 'empty';
  return [...items]
    .map((item) => `${item.productId}:${Math.max(0, Math.floor(item.qty))}`)
    .sort()
    .join('|');
}

function parseStoredEntry(raw: string | null): StoredCheckoutKey | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredCheckoutKey>;
    if (
      typeof parsed.signature === 'string' &&
      typeof parsed.idempotencyKey === 'string' &&
      UUID_V4_RE.test(parsed.idempotencyKey)
    ) {
      return {
        signature: parsed.signature,
        idempotencyKey: parsed.idempotencyKey,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function readStoredCheckoutKey(
  teamId: string,
  expectedSignature: string,
): StoredCheckoutKey | null {
  const mem = memoryKeyStore.get(teamId);
  if (mem && mem.signature === expectedSignature && UUID_V4_RE.test(mem.idempotencyKey)) {
    return mem;
  }

  const storageKey = getStorageKey(teamId);

  try {
    const fromSession = parseStoredEntry(window.sessionStorage?.getItem(storageKey) ?? null);
    if (fromSession && fromSession.signature === expectedSignature) {
      memoryKeyStore.set(teamId, fromSession);
      return fromSession;
    }
  } catch {
    // Ignore sessionStorage restrictions
  }

  try {
    const fromLocal = parseStoredEntry(window.localStorage?.getItem(storageKey) ?? null);
    if (fromLocal && fromLocal.signature === expectedSignature) {
      memoryKeyStore.set(teamId, fromLocal);
      try {
        window.sessionStorage?.setItem(storageKey, JSON.stringify(fromLocal));
      } catch {
        // Ignore sessionStorage write errors
      }
      return fromLocal;
    }
  } catch {
    // Ignore localStorage restrictions
  }

  return null;
}

function writeStoredCheckoutKey(teamId: string, entry: StoredCheckoutKey): void {
  const serialized = JSON.stringify(entry);
  const storageKey = getStorageKey(teamId);
  memoryKeyStore.set(teamId, entry);

  try {
    window.sessionStorage?.setItem(storageKey, serialized);
  } catch {
    // Fallback gracefully if sessionStorage is restricted
  }

  try {
    window.localStorage?.setItem(storageKey, serialized);
  } catch {
    // Fallback gracefully if localStorage is restricted
  }
}

export function getOrCreateCheckoutIdempotencyKey(
  teamId: string,
  items: Array<{ productId: string; qty: number }>,
): string {
  const signature = computeCartSignature(items);
  const existing = readStoredCheckoutKey(teamId, signature);
  if (existing) {
    return existing.idempotencyKey;
  }

  const nextEntry: StoredCheckoutKey = {
    signature,
    idempotencyKey: generateUuidV4(),
  };
  writeStoredCheckoutKey(teamId, nextEntry);
  return nextEntry.idempotencyKey;
}

export function clearCheckoutIdempotencyKey(teamId: string): void {
  const storageKey = getStorageKey(teamId);
  memoryKeyStore.delete(teamId);
  try {
    window.sessionStorage?.removeItem(storageKey);
  } catch {
    // Ignore storage removal errors
  }
  try {
    window.localStorage?.removeItem(storageKey);
  } catch {
    // Ignore storage removal errors
  }
}

function clearPrefixedKeys(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(STORAGE_KEY_PREFIX)) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      storage.removeItem(k);
    }
  } catch {
    // Ignore storage removal errors
  }
}

export function clearAllCheckoutIdempotencyKeys(): void {
  memoryKeyStore.clear();
  clearPrefixedKeys(typeof window !== 'undefined' ? window.sessionStorage : undefined);
  clearPrefixedKeys(typeof window !== 'undefined' ? window.localStorage : undefined);
}
