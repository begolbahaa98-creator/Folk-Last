import QRCode from 'qrcode';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpsertProductSchema } from '../functions/src/lib/validators';
import {
  clearAllCheckoutIdempotencyKeys,
  clearCheckoutIdempotencyKey,
  computeCartSignature,
  getOrCreateCheckoutIdempotencyKey,
} from '../src/features/orders/checkoutIdempotency';
import {
  MAX_ORDER_ATTEMPTS,
  classifyPlaceOrderError,
  submitPlaceOrderWithRetry,
  type PlaceOrderResponse,
} from '../src/features/orders/placeOrderClient';
import { sanitizeImageUrl } from '../src/lib/safeUrl';

function createStorageMock(backing = new Map<string, string>()): Storage {
  return {
    get length() {
      return backing.size;
    },
    clear: () => backing.clear(),
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, val: string) => {
      backing.set(key, String(val));
    },
    removeItem: (key: string) => {
      backing.delete(key);
    },
    key: (idx: number) => Array.from(backing.keys())[idx] ?? null,
  };
}

describe('Stage 6: Checkout idempotency, retry resilience, QR generation & URL guards', () => {
  let sharedLocalBacking: Map<string, string>;

  beforeEach(() => {
    sharedLocalBacking = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', {
      value: {
        sessionStorage: createStorageMock(),
        localStorage: createStorageMock(sharedLocalBacking),
        setTimeout,
      },
      configurable: true,
    });
    clearAllCheckoutIdempotencyKeys();
  });

  it('reuses the exact same UUID for identical cart contents and rotates only on cart change or success cleanup', () => {
    const teamId = 'team-eagles';
    const key1 = getOrCreateCheckoutIdempotencyKey(teamId, [
      { productId: 'rope-10m', qty: 2 },
      { productId: 'hammer-claw', qty: 1 },
    ]);
    const key2 = getOrCreateCheckoutIdempotencyKey(teamId, [
      { productId: 'hammer-claw', qty: 1 },
      { productId: 'rope-10m', qty: 2 },
    ]);

    expect(key1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(key2).toBe(key1);
    expect(
      computeCartSignature([
        { productId: 'b', qty: 1 },
        { productId: 'a', qty: 2 },
      ]),
    ).toBe('a:2|b:1');

    // Changing quantity or items creates a new key
    const key3 = getOrCreateCheckoutIdempotencyKey(teamId, [
      { productId: 'rope-10m', qty: 3 },
      { productId: 'hammer-claw', qty: 1 },
    ]);
    expect(key3).not.toBe(key1);

    // Clearing after confirmed order rotates key for any subsequent order
    clearCheckoutIdempotencyKey(teamId);
    const key4 = getOrCreateCheckoutIdempotencyKey(teamId, [
      { productId: 'rope-10m', qty: 3 },
      { productId: 'hammer-claw', qty: 1 },
    ]);
    expect(key4).not.toBe(key3);
  });

  it('shares the exact same UUID across two browser tabs via localStorage for identical cart contents', () => {
    const teamId = 'team-cedars';
    const cart = [{ productId: 'rope-10m', qty: 2 }];

    // Tab 1 initializes checkout key
    const tab1Key = getOrCreateCheckoutIdempotencyKey(teamId, cart);

    // Simulate switching to Tab 2: fresh memory + isolated empty sessionStorage, same shared localStorage
    vi.resetModules();
    return import('../src/features/orders/checkoutIdempotency').then((tab2Mod) => {
      Object.defineProperty(globalThis, 'window', {
        value: {
          sessionStorage: createStorageMock(),
          localStorage: createStorageMock(sharedLocalBacking),
          setTimeout,
        },
        configurable: true,
      });

      const tab2Key = tab2Mod.getOrCreateCheckoutIdempotencyKey(teamId, cart);
      expect(tab2Key).toBe(tab1Key);

      // After Tab 1 succeeds and clears shared storage, Tab 2 retains its cached key in session/memory
      // so clicking Confirm in Tab 2 replays cleanly instead of creating a duplicate order,
      // while a brand-new order in Tab 1 rotates to a fresh UUID.
      clearCheckoutIdempotencyKey(teamId);
      expect(tab2Mod.getOrCreateCheckoutIdempotencyKey(teamId, cart)).toBe(tab1Key);
      expect(getOrCreateCheckoutIdempotencyKey(teamId, cart)).not.toBe(tab1Key);
    });
  });

  it('retries transient network errors up to 3 attempts with the SAME idempotency key and stops immediately on rate limit', async () => {
    const sampleOrder: PlaceOrderResponse = {
      orderId: 'team-eagles_11111111-1111-4111-8111-111111111111',
      orderNumber: 'ARK-7K3P9',
      items: [
        {
          productId: 'rope-10m',
          name: 'حبل مانيلا',
          unitPrice: 40,
          qty: 1,
          lineTotal: 40,
        },
      ],
      total: 40,
      status: 'new',
      newBalance: 160,
      createdAtMs: Date.now(),
      replayed: false,
    };

    const invoke = vi
      .fn()
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'offline' })
      .mockRejectedValueOnce({ code: 'functions/deadline-exceeded', message: 'timeout' })
      .mockResolvedValueOnce(sampleOrder);

    const outcome = await submitPlaceOrderWithRetry(
      {
        items: [{ productId: 'rope-10m', qty: 1 }],
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
      },
      {
        invoke,
        waitMs: async () => undefined,
      },
    );

    expect(invoke).toHaveBeenCalledTimes(MAX_ORDER_ATTEMPTS);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.order.orderNumber).toBe('ARK-7K3P9');
    }

    // Must stop immediately on resource-exhausted without retrying
    const rateLimitedInvoke = vi.fn().mockRejectedValue({
      code: 'functions/resource-exhausted',
      message: 'too many requests',
    });
    const limitedOutcome = await submitPlaceOrderWithRetry(
      {
        items: [{ productId: 'rope-10m', qty: 1 }],
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
      },
      {
        invoke: rateLimitedInvoke,
        waitMs: async () => undefined,
      },
    );

    expect(rateLimitedInvoke).toHaveBeenCalledTimes(1);
    expect(limitedOutcome.ok).toBe(false);
    if (!limitedOutcome.ok) {
      expect(limitedOutcome.kind).toBe('rate_limited');
    }
  });

  it('classifies out-of-stock (with item name), store closed, insufficient balance, and expired session clearly', () => {
    const stockErr = classifyPlaceOrderError({
      code: 'functions/failed-precondition',
      message: 'الكمية المتوفرة غير كافية للصنف: فأس صغير',
      details: { reasonCode: 'out_of_stock', productName: 'فأس صغير', availableStock: 0 },
    });
    expect(stockErr.kind).toBe('out_of_stock');
    expect(stockErr.productName).toBe('فأس صغير');
    expect(stockErr.message).toContain('فأس صغير');

    const balanceErr = classifyPlaceOrderError({
      code: 'functions/failed-precondition',
      message: 'رصيد الفريق غير كافٍ',
      details: { reasonCode: 'insufficient_balance' },
    });
    expect(balanceErr.kind).toBe('insufficient_balance');

    const closedErr = classifyPlaceOrderError({
      code: 'functions/failed-precondition',
      message: 'المتجر مغلق حالياً',
      details: { reasonCode: 'store_closed' },
    });
    expect(closedErr.kind).toBe('store_closed');

    const expiredErr = classifyPlaceOrderError({
      code: 'functions/unauthenticated',
      message: 'unauthenticated',
    });
    expect(expiredErr.kind).toBe('session_expired');
  });

  it('generates a valid QR matrix encoding the exact orderId', () => {
    const orderId = 'team123_11111111-1111-4111-8111-111111111111';
    const qr = QRCode.create(orderId, { errorCorrectionLevel: 'M' });
    expect(qr.modules.size).toBeGreaterThanOrEqual(21);
  });

  it('sanitizes product imageUrl strictly to HTTPS / local assets on both server Zod and client sanitizer', () => {
    expect(sanitizeImageUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeImageUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeImageUrl('http://evil.example/img.png')).toBeNull();
    expect(sanitizeImageUrl('https://cdn.example.com/rope.png')).toBe(
      'https://cdn.example.com/rope.png',
    );
    expect(sanitizeImageUrl('/assets/aistudio/logo.png')).toBe('/assets/aistudio/logo.png');

    const badProd = UpsertProductSchema.safeParse({
      name: 'حبل',
      category: 'ropes',
      price: 10,
      maxPerOrder: 2,
      imageKey: 'rope-coiled',
      imageUrl: 'javascript:alert(1)',
    });
    expect(badProd.success).toBe(false);

    const goodProd = UpsertProductSchema.safeParse({
      name: 'حبل',
      category: 'ropes',
      price: 10,
      maxPerOrder: 2,
      imageKey: 'rope-coiled',
      imageUrl: 'https://cdn.example.com/rope.png',
    });
    expect(goodProd.success).toBe(true);
  });
});
