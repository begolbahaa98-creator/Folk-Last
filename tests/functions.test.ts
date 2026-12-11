import { randomUUID } from 'node:crypto';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithCustomToken, signOut } from 'firebase/auth';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTIONS, ORDER_COOLDOWN_MS, SETTINGS_DOC_ID } from '../functions/src/constants.js';
import { getAdminAuth, getDb } from '../functions/src/firebase.js';
import {
  handleAdjustCredit,
  handleCancelOrder,
  handleCreateTeam,
  handleRegenerateTeamCode,
  handleSetProductActive,
  handleSetStoreOpen,
  handleSetTeamActive,
  handleUpdateOrderStatus,
  handleUpsertProduct,
} from '../functions/src/handlers/admin.js';
import { handleLoginWithTeamCode } from '../functions/src/handlers/auth.js';
import { handlePlaceOrder } from '../functions/src/handlers/orders.js';
import { generateTeamCode, hashTeamCode, normalizeTeamCode } from '../functions/src/lib/codes.js';
import { resetRateLimitStoreForTests } from '../functions/src/lib/rateLimit.js';
import { getCachedSettings, invalidateSettingsCache } from '../functions/src/lib/settingsCache.js';

const PROJECT_ID = 'demo-al-rally';
const FIRESTORE_EMULATOR_URL = 'http://127.0.0.1:8080';
const AUTH_EMULATOR_URL = 'http://127.0.0.1:9099';

const ADMIN_AUTH = {
  uid: 'admin-uid-1',
  token: { role: 'admin', email: 'leader@al-rally.org' },
};

function teamAuth(teamId: string) {
  return {
    uid: teamId,
    token: { role: 'team', teamId },
  };
}

async function clearFirestoreEmulator(): Promise<void> {
  const res = await fetch(
    `${FIRESTORE_EMULATOR_URL}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) {
    throw new Error(`Failed to clear Firestore emulator: ${res.status}`);
  }
}

async function waitForEmulators(): Promise<void> {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    try {
      const [fsRes, authRes] = await Promise.all([
        fetch(`${FIRESTORE_EMULATOR_URL}/`),
        fetch(`${AUTH_EMULATOR_URL}/`),
      ]);
      if (fsRes.status > 0 && authRes.status > 0) {
        return;
      }
    } catch {
      // Wait for emulators to start listening
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Firebase emulators did not become ready in time.');
}

async function expectHttpsError(
  promise: Promise<unknown>,
  expectedCode: string,
): Promise<{ code: string; message: string; details: unknown }> {
  try {
    await promise;
  } catch (err) {
    const e = err as { code?: string; message?: string; details?: unknown };
    expect(e.code).toBe(expectedCode);
    return {
      code: e.code ?? '',
      message: e.message ?? '',
      details: e.details,
    };
  }
  throw new Error(`Expected HttpsError(${expectedCode}) but promise resolved.`);
}

let clientApp: FirebaseApp;

beforeAll(async () => {
  process.env.GCLOUD_PROJECT = PROJECT_ID;
  process.env.GOOGLE_CLOUD_PROJECT = PROJECT_ID;
  process.env.TEAM_CODE_PEPPER = 'test-pepper-secret-for-vitest-32chars!';
  await waitForEmulators();

  clientApp = initializeApp({
    projectId: PROJECT_ID,
    apiKey: 'fake-emulator-api-key',
    authDomain: `${PROJECT_ID}.firebaseapp.com`,
  });
  const auth = getAuth(clientApp);
  connectAuthEmulator(auth, AUTH_EMULATOR_URL, { disableWarnings: true });
});

afterAll(async () => {
  if (clientApp) {
    await deleteApp(clientApp);
  }
});

beforeEach(async () => {
  resetRateLimitStoreForTests();
  invalidateSettingsCache();
  await clearFirestoreEmulator();
});

describe('Stage 3: Cloud Functions security, transactions & emulator integration', () => {
  it('normalizes team codes and caches settings in memory for 60s', async () => {
    const db = getDb();

    const code = generateTeamCode();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);

    const messy = `  ${code.toLowerCase().replace(/-/g, ' ')}  `;
    expect(hashTeamCode(normalizeTeamCode(messy))).toBe(hashTeamCode(normalizeTeamCode(code)));
    expect(normalizeTeamCode('ark-١٢٣٤')).toBe('ARK1234');

    // Verify 60s settings cache behavior
    await handleSetStoreOpen({ storeOpen: true }, ADMIN_AUTH, { db });

    let getCount = 0;
    const origCollection = db.collection.bind(db);
    const spiedDb = {
      collection(name: string) {
        const col = origCollection(name);
        if (name !== COLLECTIONS.SETTINGS) return col;
        return {
          doc(docId: string) {
            const docRef = col.doc(docId);
            return {
              get() {
                getCount += 1;
                return docRef.get();
              },
            };
          },
        };
      },
    } as unknown as typeof db;

    const first = await getCachedSettings(spiedDb, 1_000);
    const second = await getCachedSettings(spiedDb, 30_000);
    const third = await getCachedSettings(spiedDb, 65_000);

    expect(first.storeOpen).toBe(true);
    expect(second.storeOpen).toBe(true);
    expect(third.storeOpen).toBe(true);
    // Initial fetch at t=1000 and refresh after 60s TTL at t=65000 => only 2 reads
    expect(getCount).toBe(2);
  });

  it('logs in with team code via Auth Emulator custom token, hides code everywhere, and enforces indistinguishable errors & lockout', async () => {
    const db = getDb();
    const auth = getAdminAuth();

    const created = await handleCreateTeam(
      { name: 'طليعة النسور', initialBalance: 200 },
      ADMIN_AUTH,
      { db },
    );

    expect(created.code.length).toBeGreaterThanOrEqual(16);

    // Ensure plaintext code never appears anywhere in Firestore
    const [teamSnap, secSnap, auditSnaps, ledgerSnaps] = await Promise.all([
      db.collection(COLLECTIONS.TEAMS).doc(created.teamId).get(),
      db
        .collection(COLLECTIONS.TEAMS)
        .doc(created.teamId)
        .collection(COLLECTIONS.TEAM_PRIVATE)
        .doc('security')
        .get(),
      db.collection(COLLECTIONS.AUDIT_LOG).get(),
      db.collection(COLLECTIONS.LEDGER).get(),
    ]);

    expect(teamSnap.data()?.codeHash).toBeUndefined();
    const allDbJson = JSON.stringify({
      team: teamSnap.data(),
      sec: secSnap.data(),
      audits: auditSnaps.docs.map((d) => d.data()),
      ledger: ledgerSnaps.docs.map((d) => d.data()),
    });
    expect(allDbJson).not.toContain(created.code);
    expect(allDbJson).not.toContain(normalizeTeamCode(created.code));

    // Login using lowercase & stripped hyphens works and returns valid custom token
    const loginResult = await handleLoginWithTeamCode(
      { code: created.code.toLowerCase().replace(/-/g, ''), deviceId: 'dev-alpha-1' },
      { ip: '10.0.0.10' },
      { db, auth, minDurationMs: 120 },
    );
    expect(loginResult.teamId).toBe(created.teamId);

    const clientAuth = getAuth(clientApp);
    const cred = await signInWithCustomToken(clientAuth, loginResult.customToken);
    const tokenResult = await cred.user.getIdTokenResult();
    expect(tokenResult.claims.role).toBe('team');
    expect(tokenResult.claims.teamId).toBe(created.teamId);
    await signOut(clientAuth);

    // Disable team -> error message & timing must be identical to a non-existent code
    await handleSetTeamActive({ teamId: created.teamId, active: false }, ADMIN_AUTH, { db });

    const t0 = Date.now();
    const disabledErr = await expectHttpsError(
      handleLoginWithTeamCode(
        { code: created.code, deviceId: 'dev-probe-1' },
        { ip: '10.0.0.21' },
        { db, auth, minDurationMs: 150 },
      ),
      'permission-denied',
    );
    const disabledElapsed = Date.now() - t0;

    const t1 = Date.now();
    const unknownErr = await expectHttpsError(
      handleLoginWithTeamCode(
        { code: 'ZZZZ-YYYY-XXXX-WWWW', deviceId: 'dev-probe-2' },
        { ip: '10.0.0.22' },
        { db, auth, minDurationMs: 150 },
      ),
      'permission-denied',
    );
    const unknownElapsed = Date.now() - t1;

    expect(disabledErr.message).toBe(unknownErr.message);
    expect(disabledElapsed).toBeGreaterThanOrEqual(140);
    expect(unknownElapsed).toBeGreaterThanOrEqual(140);

    // Brute-force lockout on same device/IP: first 4 failures cost 0 rateLimits writes, 5th writes lockout once
    for (let i = 0; i < 4; i += 1) {
      await expectHttpsError(
        handleLoginWithTeamCode(
          { code: `BAD0-0000-0000-000${i}`, deviceId: 'brute-device-1' },
          { ip: '10.0.0.99' },
          { db, auth, minDurationMs: 0 },
        ),
        'permission-denied',
      );
    }

    let rateLimitsBeforeLock = await db.collection(COLLECTIONS.RATE_LIMITS).get();
    expect(rateLimitsBeforeLock.size).toBe(0);

    // 5th attempt triggers lockout and persists one rateLimits record
    await expectHttpsError(
      handleLoginWithTeamCode(
        { code: 'BAD0-0000-0000-0004', deviceId: 'brute-device-1' },
        { ip: '10.0.0.99' },
        { db, auth, minDurationMs: 0 },
      ),
      'resource-exhausted',
    );

    rateLimitsBeforeLock = await db.collection(COLLECTIONS.RATE_LIMITS).get();
    expect(rateLimitsBeforeLock.size).toBe(1);

    // Re-enable team and regenerate code: locked caller is STILL blocked in-memory with ZERO DB reads/writes
    await handleSetTeamActive({ teamId: created.teamId, active: true }, ADMIN_AUTH, {
      db,
    });
    const regenerated = await handleRegenerateTeamCode({ teamId: created.teamId }, ADMIN_AUTH, {
      db,
    });

    let dbTouchesDuringLockout = 0;
    const spiedLockoutDb = {
      collection() {
        dbTouchesDuringLockout += 1;
        return db.collection(COLLECTIONS.RATE_LIMITS);
      },
      collectionGroup() {
        dbTouchesDuringLockout += 1;
        return db.collectionGroup(COLLECTIONS.TEAM_PRIVATE);
      },
      getAll() {
        dbTouchesDuringLockout += 1;
        return Promise.resolve([]);
      },
    } as unknown as typeof db;

    await expectHttpsError(
      handleLoginWithTeamCode(
        { code: regenerated.code, deviceId: 'brute-device-1' },
        { ip: '10.0.0.99' },
        { db: spiedLockoutDb, auth, minDurationMs: 0 },
      ),
      'resource-exhausted',
    );
    expect(dbTouchesDuringLockout).toBe(0);

    // Old code fails from clean device, new code succeeds
    await expectHttpsError(
      handleLoginWithTeamCode(
        { code: created.code, deviceId: 'clean-device-2' },
        { ip: '10.0.0.50' },
        { db, auth, minDurationMs: 0 },
      ),
      'permission-denied',
    );

    const newLogin = await handleLoginWithTeamCode(
      { code: regenerated.code, deviceId: 'clean-device-2' },
      { ip: '10.0.0.50' },
      { db, auth, minDurationMs: 0 },
    );
    expect(newLogin.teamId).toBe(created.teamId);
  });

  it('rejects all admin functions when called with a team token or unauthenticated', async () => {
    const db = getDb();
    const tAuth = teamAuth('team-not-admin');

    await expectHttpsError(
      handleCreateTeam({ name: 'فريق دخيل' }, tAuth, { db }),
      'permission-denied',
    );
    await expectHttpsError(
      handleCreateTeam({ name: 'فريق مجهول' }, undefined, { db }),
      'unauthenticated',
    );
    await expectHttpsError(
      handleRegenerateTeamCode({ teamId: 't1' }, tAuth, { db }),
      'permission-denied',
    );
    await expectHttpsError(
      handleSetTeamActive({ teamId: 't1', active: false }, tAuth, { db }),
      'permission-denied',
    );
    await expectHttpsError(
      handleAdjustCredit({ teamId: 't1', amount: 50, reason: 'محاولة' }, tAuth, { db }),
      'permission-denied',
    );
    await expectHttpsError(
      handleUpsertProduct(
        {
          name: 'حبل',
          category: 'ropes',
          price: 10,
          maxPerOrder: 2,
          imageKey: 'rope',
        },
        tAuth,
        { db },
      ),
      'permission-denied',
    );
    await expectHttpsError(
      handleSetProductActive({ productId: 'p1', active: false }, tAuth, { db }),
      'permission-denied',
    );
    await expectHttpsError(
      handleUpdateOrderStatus({ orderId: 'o1', status: 'preparing' }, tAuth, { db }),
      'permission-denied',
    );
    await expectHttpsError(
      handleCancelOrder({ orderId: 'o1' }, tAuth, { db }),
      'permission-denied',
    );
    await expectHttpsError(
      handleSetStoreOpen({ storeOpen: true }, tAuth, { db }),
      'permission-denied',
    );
  });

  it('enforces idempotency, tampering rejection, atomic rollback on low balance/stock, and cooldown in placeOrder', async () => {
    const db = getDb();

    const team = await handleCreateTeam(
      { name: 'طليعة المرساة', initialBalance: 100 },
      ADMIN_AUTH,
      { db },
    );
    const rope = await handleUpsertProduct(
      {
        name: 'حبل سيزال 10م',
        description: 'حبل كشفي',
        category: 'ropes',
        price: 30,
        maxPerOrder: 3,
        stock: 5,
        active: true,
        sortOrder: 1,
        imageKey: 'rope',
      },
      ADMIN_AUTH,
      { db },
    );
    const hammer = await handleUpsertProduct(
      {
        name: 'مطرقة خشبية',
        description: 'مطرقة أوتاد',
        category: 'tools',
        price: 25,
        maxPerOrder: 2,
        stock: 1,
        active: true,
        sortOrder: 2,
        imageKey: 'hammer',
      },
      ADMIN_AUTH,
      { db },
    );

    const caller = teamAuth(team.teamId);
    let fakeNow = 1_700_000_000_000;

    // 1. Store closed -> rejected
    await expectHttpsError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 1 }], idempotencyKey: randomUUID() },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );

    // Open store & verify catalogVersion bumped on product upserts
    const settingsSnap = await db.collection(COLLECTIONS.SETTINGS).doc(SETTINGS_DOC_ID).get();
    expect(settingsSnap.get('catalogVersion')).toBe(3); // 1 -> 2 -> 3
    await handleSetStoreOpen({ storeOpen: true }, ADMIN_AUTH, { db });

    // 2. Tampering tests rejected before any DB writes
    await expectHttpsError(
      handlePlaceOrder(
        {
          items: [{ productId: rope.productId, qty: 1, price: 1 }],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectHttpsError(
      handlePlaceOrder(
        {
          items: [{ productId: rope.productId, qty: -2 }],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectHttpsError(
      handlePlaceOrder(
        {
          items: [{ productId: rope.productId, qty: 1.5 }],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectHttpsError(
      handlePlaceOrder(
        {
          items: [
            { productId: rope.productId, qty: 1 },
            { productId: rope.productId, qty: 1 },
          ],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectHttpsError(
      handlePlaceOrder(
        {
          items: [{ productId: rope.productId, qty: 1 }],
          idempotencyKey: 'not-a-uuid',
        },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    // Exceeding maxPerOrder rejected
    await expectHttpsError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 4 }], idempotencyKey: randomUUID() },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );

    // 3. Over-balance purchase: balance=100, ordering 3*30 + 1*25 = 115 -> rejected, ZERO partial stock changes
    await expectHttpsError(
      handlePlaceOrder(
        {
          items: [
            { productId: rope.productId, qty: 3 },
            { productId: hammer.productId, qty: 1 },
          ],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );

    const ropeInvAfterFail = await db.collection(COLLECTIONS.INVENTORY).doc(rope.productId).get();
    const hammerInvAfterFail = await db
      .collection(COLLECTIONS.INVENTORY)
      .doc(hammer.productId)
      .get();
    expect(ropeInvAfterFail.get('stock')).toBe(5);
    expect(hammerInvAfterFail.get('stock')).toBe(1);

    // 4. Out-of-stock item names the product & touches nothing
    const stockErr = await expectHttpsError(
      handlePlaceOrder(
        {
          items: [
            { productId: rope.productId, qty: 1 },
            { productId: hammer.productId, qty: 2 },
          ],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );
    expect(stockErr.message).toContain('مطرقة خشبية');
    expect(
      (await db.collection(COLLECTIONS.INVENTORY).doc(rope.productId).get()).get('stock'),
    ).toBe(5);

    // 5. Valid order & idempotency replay
    const key1 = randomUUID();
    const order1 = await handlePlaceOrder(
      {
        items: [
          { productId: rope.productId, qty: 2 }, // 60
          { productId: hammer.productId, qty: 1 }, // 25 => total 85
        ],
        idempotencyKey: key1,
      },
      caller,
      { db, nowMs: () => fakeNow },
    );

    expect(order1.replayed).toBe(false);
    expect(order1.total).toBe(85);
    expect(order1.newBalance).toBe(15);
    expect(order1.orderNumber).toMatch(/^ARK-[2-9A-HJ-NP-Z]{5}$/);

    // Duplicate call with SAME key even within cooldown returns existing order, charges nothing
    const replay = await handlePlaceOrder(
      {
        items: [
          { productId: rope.productId, qty: 2 },
          { productId: hammer.productId, qty: 1 },
        ],
        idempotencyKey: key1,
      },
      caller,
      { db, nowMs: () => fakeNow + 500 },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.orderId).toBe(order1.orderId);
    expect(replay.newBalance).toBe(15);

    const ordersAll = await db.collection(COLLECTIONS.ORDERS).get();
    expect(ordersAll.size).toBe(1);
    expect(
      (await db.collection(COLLECTIONS.INVENTORY).doc(rope.productId).get()).get('stock'),
    ).toBe(3);
    expect(
      (await db.collection(COLLECTIONS.INVENTORY).doc(hammer.productId).get()).get('stock'),
    ).toBe(0);

    // 6. Second order with different key inside cooldown fails
    await expectHttpsError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 1 }], idempotencyKey: randomUUID() },
        caller,
        { db, nowMs: () => fakeNow + 1000 },
      ),
      'resource-exhausted',
    );

    // After cooldown expires (but insufficient balance: 15 < 30 -> balance check fails, add credit then succeeds)
    fakeNow += ORDER_COOLDOWN_MS + 100;
    await handleAdjustCredit(
      {
        teamId: team.teamId,
        amount: 20,
        reason: 'مهمة العقدة الرباعية',
        type: 'mission_reward',
      },
      ADMIN_AUTH,
      { db },
    );

    const order2 = await handlePlaceOrder(
      { items: [{ productId: rope.productId, qty: 1 }], idempotencyKey: randomUUID() },
      caller,
      { db, nowMs: () => fakeNow },
    );
    expect(order2.total).toBe(30);
    expect(order2.newBalance).toBe(5);
  });

  it('handles order statuses, single cancelOrder refund+restock, and strict ledger == balance reconciliation', async () => {
    const db = getDb();

    const team = await handleCreateTeam({ name: 'طليعة الشراع', initialBalance: 150 }, ADMIN_AUTH, {
      db,
    });
    const pole = await handleUpsertProduct(
      {
        name: 'عصا خيزران 3م',
        category: 'poles',
        price: 40,
        maxPerOrder: 5,
        stock: 6,
        active: true,
        imageKey: 'pole',
      },
      ADMIN_AUTH,
      { db },
    );
    await handleSetStoreOpen({ storeOpen: true }, ADMIN_AUTH, { db });

    // Award mission + manual deduction
    await handleAdjustCredit(
      {
        teamId: team.teamId,
        amount: 50,
        reason: 'إتمام جسر الكشافة',
        type: 'mission_reward',
      },
      ADMIN_AUTH,
      { db },
    );
    await handleAdjustCredit(
      {
        teamId: team.teamId,
        amount: -10,
        reason: 'تصحيح إداري',
        type: 'manual_adjustment',
      },
      ADMIN_AUTH,
      { db },
    );
    // Reject negative resulting balance
    await expectHttpsError(
      handleAdjustCredit(
        {
          teamId: team.teamId,
          amount: -999,
          reason: 'خصم مبالغ فيه',
          type: 'manual_adjustment',
        },
        ADMIN_AUTH,
        { db },
      ),
      'failed-precondition',
    );

    const caller = teamAuth(team.teamId);
    const now = 1_700_000_010_000;

    // Order A (will be cancelled) -> 2 * 40 = 80
    const orderA = await handlePlaceOrder(
      { items: [{ productId: pole.productId, qty: 2 }], idempotencyKey: randomUUID() },
      caller,
      { db, nowMs: () => now },
    );
    // Order B (will be delivered) -> 1 * 40 = 40
    const orderB = await handlePlaceOrder(
      { items: [{ productId: pole.productId, qty: 1 }], idempotencyKey: randomUUID() },
      caller,
      { db, nowMs: () => now + ORDER_COOLDOWN_MS + 500 },
    );

    // updateOrderStatus rejects 'cancelled'
    await expectHttpsError(
      handleUpdateOrderStatus({ orderId: orderA.orderId, status: 'cancelled' }, ADMIN_AUTH, { db }),
      'invalid-argument',
    );

    // Transition Order A to preparing, then cancel twice (second cancel must be a safe no-op)
    await handleUpdateOrderStatus({ orderId: orderA.orderId, status: 'preparing' }, ADMIN_AUTH, {
      db,
    });
    const cancel1 = await handleCancelOrder(
      { orderId: orderA.orderId, reason: 'طلب الفريق التعديل' },
      ADMIN_AUTH,
      { db },
    );
    expect(cancel1.alreadyCancelled).toBe(false);
    expect(cancel1.refundedAmount).toBe(80);

    const cancel2 = await handleCancelOrder({ orderId: orderA.orderId }, ADMIN_AUTH, {
      db,
    });
    expect(cancel2.alreadyCancelled).toBe(true);
    expect(cancel2.refundedAmount).toBe(0);

    // Cannot update a cancelled order
    await expectHttpsError(
      handleUpdateOrderStatus({ orderId: orderA.orderId, status: 'delivered' }, ADMIN_AUTH, { db }),
      'failed-precondition',
    );

    // Deliver Order B, then confirm cancelOrder rejects delivered orders
    await handleUpdateOrderStatus({ orderId: orderB.orderId, status: 'delivered' }, ADMIN_AUTH, {
      db,
    });
    await expectHttpsError(
      handleCancelOrder({ orderId: orderB.orderId }, ADMIN_AUTH, { db }),
      'failed-precondition',
    );

    // Verify stock: started 6 - 2 (A) - 1 (B) + 2 (refund A) = 5
    const invSnap = await db.collection(COLLECTIONS.INVENTORY).doc(pole.productId).get();
    expect(invSnap.get('stock')).toBe(5);

    // Toggle product active bumps catalogVersion
    const toggleRes = await handleSetProductActive(
      { productId: pole.productId, active: false },
      ADMIN_AUTH,
      { db },
    );
    expect(toggleRes.active).toBe(false);
    expect(toggleRes.catalogVersion).toBeGreaterThan(1);

    // Strict Ledger Sum == Team Balance check
    const teamDoc = await db.collection(COLLECTIONS.TEAMS).doc(team.teamId).get();
    const ledgerDocs = await db
      .collection(COLLECTIONS.LEDGER)
      .where('teamId', '==', team.teamId)
      .get();

    const ledgerSum = ledgerDocs.docs.reduce((sum, doc) => sum + (doc.get('amount') as number), 0);
    // 150 initial + 50 mission - 10 adjustment - 80 orderA - 40 orderB + 80 refundA = 150
    expect(ledgerSum).toBe(150);
    expect(teamDoc.get('balance')).toBe(ledgerSum);
    expect(teamDoc.get('missionsCompleted')).toBe(1);
    expect(teamDoc.get('purchasesCompleted')).toBe(1);

    // Updating arkProgressRule via setStoreOpen updates leaderboard/summary server-side
    await handleSetStoreOpen(
      {
        storeOpen: true,
        leaderboardEnabled: true,
        arkProgressRule: { missionsPerLayer: 1, includePurchases: true },
      },
      ADMIN_AUTH,
      { db },
    );
    const lbSnap = await db.collection(COLLECTIONS.LEADERBOARD).doc('summary').get();
    const lbEntries = lbSnap.get('entries') as Array<{ teamId: string; arkLevel: number }>;
    const teamLbEntry = lbEntries.find((e) => e.teamId === team.teamId);
    expect(teamLbEntry?.arkLevel).toBe(2);

    // Every admin action recorded in auditLog
    const audits = await db.collection(COLLECTIONS.AUDIT_LOG).get();
    const actions = audits.docs.map((d) => d.get('action') as string);
    expect(actions).toContain('createTeam');
    expect(actions).toContain('createProduct');
    expect(actions).toContain('setStoreOpen');
    expect(actions).toContain('adjustCredit');
    expect(actions).toContain('updateOrderStatus');
    expect(actions).toContain('cancelOrder');
    expect(actions).toContain('setProductActive');
  });
});
