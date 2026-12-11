import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const PROJECT_ID = 'al-rally-rules-test';

let testEnv: RulesTestEnvironment;

function parseHostAndPort(): { host?: string; port?: number } {
  const hostEnv = process.env.FIRESTORE_EMULATOR_HOST;
  if (!hostEnv) return { host: '127.0.0.1', port: 8080 };
  const [host, rawPort] = hostEnv.split(':');
  return { host, port: Number(rawPort) || 8080 };
}

async function waitForTestEnv(host: string | undefined, port: number | undefined) {
  const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  let lastError: unknown;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await initializeTestEnvironment({
        projectId: PROJECT_ID,
        firestore: { rules, host, port },
      });
    } catch (error) {
      lastError = error;
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 300));
    }
  }
  throw lastError;
}

beforeAll(async () => {
  const { host, port } = parseHostAndPort();
  testEnv = await waitForTestEnv(host, port);
});

afterAll(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const now = Timestamp.now();

    await setDoc(doc(db, 'teams', 'team-alpha'), {
      id: 'team-alpha',
      name: 'طليعة النور',
      active: true,
      balance: 1200,
      missionsCompleted: 2,
      lastOrderAt: null,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'teams/team-alpha/private/security'), {
      codeHash: 'sha256-secret-alpha-hash-never-readable',
      failedAttempts: 0,
      lastFailedAt: null,
      lockoutUntil: null,
      updatedAt: now,
    });

    await setDoc(doc(db, 'teams', 'team-beta'), {
      id: 'team-beta',
      name: 'طليعة الفجر',
      active: true,
      balance: 850,
      missionsCompleted: 1,
      lastOrderAt: null,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'teams', 'team-leaked-hash'), {
      id: 'team-leaked-hash',
      name: 'طليعة اختبارية',
      active: true,
      balance: 100,
      codeHash: 'should-never-be-exposed',
      missionsCompleted: 0,
      lastOrderAt: null,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'products', 'rope-manila-20m'), {
      id: 'rope-manila-20m',
      name: 'حبل مانيلا — 20 متر',
      description: 'حبل ريادة متين',
      category: 'ropes',
      price: 120,
      maxPerOrder: 5,
      active: true,
      sortOrder: 1,
      imageKey: 'rope',
      imageUrl: null,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'products', 'hidden-item'), {
      id: 'hidden-item',
      name: 'أداة مخفية',
      description: 'غير مفعل بعد',
      category: 'tools',
      price: 300,
      maxPerOrder: 1,
      active: false,
      sortOrder: 99,
      imageKey: 'hammer',
      imageUrl: null,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'inventory', 'rope-manila-20m'), {
      productId: 'rope-manila-20m',
      stock: 15,
      initialStock: 20,
      updatedAt: now,
    });

    await setDoc(doc(db, 'orders', 'team-alpha_11111111-1111-4111-8111-111111111111'), {
      id: 'team-alpha_11111111-1111-4111-8111-111111111111',
      teamId: 'team-alpha',
      teamName: 'طليعة النور',
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
      items: [
        {
          productId: 'rope-manila-20m',
          name: 'حبل مانيلا — 20 متر',
          unitPrice: 120,
          qty: 2,
          lineTotal: 240,
        },
      ],
      total: 240,
      status: 'new',
      orderNumber: 'ARK-1042',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'orders', 'team-beta_22222222-2222-4222-8222-222222222222'), {
      id: 'team-beta_22222222-2222-4222-8222-222222222222',
      teamId: 'team-beta',
      teamName: 'طليعة الفجر',
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
      items: [],
      total: 120,
      status: 'preparing',
      orderNumber: 'ARK-2099',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'ledger', 'led-alpha-1'), {
      id: 'led-alpha-1',
      teamId: 'team-alpha',
      type: 'initial',
      amount: 1440,
      reason: 'رصيد البداية',
      orderId: null,
      createdBy: 'admin-1',
      createdAt: now,
    });

    await setDoc(doc(db, 'ledger', 'led-beta-1'), {
      id: 'led-beta-1',
      teamId: 'team-beta',
      type: 'initial',
      amount: 970,
      reason: 'رصيد البداية',
      orderId: null,
      createdBy: 'admin-1',
      createdAt: now,
    });

    await setDoc(doc(db, 'settings', 'global'), {
      storeOpen: true,
      eventName: 'الرالي — ورشة الفلك',
      handoutPointText: 'خيمة الأدوات المركزية',
      catalogVersion: 1,
      leaderboardEnabled: true,
      arkProgressRule: { missionsPerLayer: 1, includePurchases: false },
      updatedAt: now,
    });

    await setDoc(doc(db, 'leaderboard', 'summary'), {
      entries: [
        { teamId: 'team-alpha', teamName: 'طليعة النور', arkLevel: 2, missionsCompleted: 2 },
      ],
      updatedAt: now,
    });

    await setDoc(doc(db, 'orderNumbers', 'ARK-1042'), {
      orderId: 'team-alpha_11111111-1111-4111-8111-111111111111',
      teamId: 'team-alpha',
      createdAt: now,
    });

    await setDoc(doc(db, 'auditLog', 'audit-1'), {
      id: 'audit-1',
      action: 'createTeam',
      actorUid: 'admin-1',
      actorEmail: 'admin@example.com',
      targetType: 'team',
      targetId: 'team-alpha',
      details: {},
      createdAt: now,
    });

    await setDoc(doc(db, 'rateLimits', 'ip_abc123'), {
      scope: 'ip',
      keyHash: 'abc123',
      failedAttempts: 5,
      lockoutUntil: now,
      updatedAt: now,
    });
  });
});

describe('Al-Rally Firestore Security Rules', () => {
  it('denies all reads and writes for anonymous users', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(anonDb, 'teams', 'team-alpha')));
    await assertFails(getDoc(doc(anonDb, 'teams/team-alpha/private/security')));
    await assertFails(getDoc(doc(anonDb, 'products', 'rope-manila-20m')));
    await assertFails(getDocs(query(collection(anonDb, 'products'), where('active', '==', true))));
    await assertFails(getDoc(doc(anonDb, 'inventory', 'rope-manila-20m')));
    await assertFails(getDoc(doc(anonDb, 'settings', 'global')));
    await assertFails(
      getDoc(doc(anonDb, 'orders', 'team-alpha_11111111-1111-4111-8111-111111111111')),
    );
    await assertFails(getDoc(doc(anonDb, 'ledger', 'led-alpha-1')));
    await assertFails(getDoc(doc(anonDb, 'leaderboard', 'summary')));
    await assertFails(getDoc(doc(anonDb, 'auditLog', 'audit-1')));
    await assertFails(getDoc(doc(anonDb, 'orderNumbers', 'ARK-1042')));
    await assertFails(getDoc(doc(anonDb, 'rateLimits', 'ip_abc123')));

    await assertFails(setDoc(doc(anonDb, 'teams', 'fake-team'), { name: 'hacked', balance: 9999 }));
  });

  it('allows a signed-in team to read allowed store resources and only its own state without codeHash', async () => {
    const teamAlphaDb = testEnv
      .authenticatedContext('team-alpha', { role: 'team', teamId: 'team-alpha' })
      .firestore();

    const teamSnap = await assertSucceeds(getDoc(doc(teamAlphaDb, 'teams', 'team-alpha')));
    expect(teamSnap.data()?.balance).toBe(1200);
    expect(teamSnap.data()?.codeHash).toBeUndefined();

    const activeProductsSnap = await assertSucceeds(
      getDocs(query(collection(teamAlphaDb, 'products'), where('active', '==', true))),
    );
    expect(activeProductsSnap.size).toBe(1);

    await assertSucceeds(getDoc(doc(teamAlphaDb, 'products', 'rope-manila-20m')));
    await assertSucceeds(getDoc(doc(teamAlphaDb, 'inventory', 'rope-manila-20m')));
    await assertSucceeds(getDocs(collection(teamAlphaDb, 'inventory')));
    await assertSucceeds(getDoc(doc(teamAlphaDb, 'settings', 'global')));
    await assertSucceeds(getDoc(doc(teamAlphaDb, 'leaderboard', 'summary')));

    const myOrdersSnap = await assertSucceeds(
      getDocs(query(collection(teamAlphaDb, 'orders'), where('teamId', '==', 'team-alpha'))),
    );
    expect(myOrdersSnap.size).toBe(1);

    const myLedgerSnap = await assertSucceeds(
      getDocs(query(collection(teamAlphaDb, 'ledger'), where('teamId', '==', 'team-alpha'))),
    );
    expect(myLedgerSnap.size).toBe(1);
  });

  it('never exposes codeHash to a team (private subdoc blocked and defensive guard on teams)', async () => {
    const teamAlphaDb = testEnv
      .authenticatedContext('team-alpha', { role: 'team', teamId: 'team-alpha' })
      .firestore();

    await assertFails(getDoc(doc(teamAlphaDb, 'teams/team-alpha/private/security')));
    await assertFails(getDocs(collection(teamAlphaDb, 'teams/team-alpha/private')));

    const leakedTeamDb = testEnv
      .authenticatedContext('team-leaked-hash', {
        role: 'team',
        teamId: 'team-leaked-hash',
      })
      .firestore();
    await assertFails(getDoc(doc(leakedTeamDb, 'teams', 'team-leaked-hash')));
  });

  it("denies a team from reading another team's balance, orders, ledger, inactive products, or admin collections", async () => {
    const teamAlphaDb = testEnv
      .authenticatedContext('team-alpha', { role: 'team', teamId: 'team-alpha' })
      .firestore();

    await assertFails(getDoc(doc(teamAlphaDb, 'teams', 'team-beta')));
    await assertFails(getDocs(collection(teamAlphaDb, 'teams')));

    await assertFails(
      getDoc(doc(teamAlphaDb, 'orders', 'team-beta_22222222-2222-4222-8222-222222222222')),
    );
    await assertFails(
      getDocs(query(collection(teamAlphaDb, 'orders'), where('teamId', '==', 'team-beta'))),
    );
    await assertFails(getDocs(collection(teamAlphaDb, 'orders')));

    await assertFails(getDoc(doc(teamAlphaDb, 'ledger', 'led-beta-1')));
    await assertFails(
      getDocs(query(collection(teamAlphaDb, 'ledger'), where('teamId', '==', 'team-beta'))),
    );
    await assertFails(getDocs(collection(teamAlphaDb, 'ledger')));

    await assertFails(getDoc(doc(teamAlphaDb, 'products', 'hidden-item')));
    await assertFails(getDocs(collection(teamAlphaDb, 'products')));

    await assertFails(getDoc(doc(teamAlphaDb, 'auditLog', 'audit-1')));
    await assertFails(getDoc(doc(teamAlphaDb, 'orderNumbers', 'ARK-1042')));
    await assertFails(getDoc(doc(teamAlphaDb, 'rateLimits', 'ip_abc123')));
  });

  it('denies leaderboard reads by teams when leaderboardEnabled is false', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'settings', 'global'), {
        leaderboardEnabled: false,
      });
    });

    const teamAlphaDb = testEnv
      .authenticatedContext('team-alpha', { role: 'team', teamId: 'team-alpha' })
      .firestore();
    await assertFails(getDoc(doc(teamAlphaDb, 'leaderboard', 'summary')));
  });

  it('denies all client writes for teams, including updating own balance or creating orders/ledger', async () => {
    const teamAlphaDb = testEnv
      .authenticatedContext('team-alpha', { role: 'team', teamId: 'team-alpha' })
      .firestore();

    await assertFails(updateDoc(doc(teamAlphaDb, 'teams', 'team-alpha'), { balance: 999999 }));
    await assertFails(deleteDoc(doc(teamAlphaDb, 'teams', 'team-alpha')));
    await assertFails(
      setDoc(doc(teamAlphaDb, 'orders', 'team-alpha_forged'), {
        id: 'team-alpha_forged',
        teamId: 'team-alpha',
        total: 0,
        status: 'new',
      }),
    );
    await assertFails(
      setDoc(doc(teamAlphaDb, 'ledger', 'led-forged'), {
        id: 'led-forged',
        teamId: 'team-alpha',
        type: 'mission_reward',
        amount: 5000,
      }),
    );
    await assertFails(updateDoc(doc(teamAlphaDb, 'inventory', 'rope-manila-20m'), { stock: 999 }));
    await assertFails(updateDoc(doc(teamAlphaDb, 'products', 'rope-manila-20m'), { price: 0 }));
    await assertFails(updateDoc(doc(teamAlphaDb, 'settings', 'global'), { storeOpen: true }));
  });

  it('allows admin custom claim to read all collections, while still denying direct client writes', async () => {
    const adminDb = testEnv
      .authenticatedContext('admin-1', { role: 'admin', email_verified: true })
      .firestore();

    await assertSucceeds(getDocs(collection(adminDb, 'teams')));
    await assertSucceeds(getDoc(doc(adminDb, 'teams/team-alpha/private/security')));
    await assertSucceeds(getDocs(collection(adminDb, 'products')));
    await assertSucceeds(getDoc(doc(adminDb, 'products', 'hidden-item')));
    await assertSucceeds(getDocs(collection(adminDb, 'inventory')));
    await assertSucceeds(getDocs(collection(adminDb, 'orders')));
    await assertSucceeds(getDocs(collection(adminDb, 'ledger')));
    await assertSucceeds(getDocs(collection(adminDb, 'settings')));
    await assertSucceeds(getDoc(doc(adminDb, 'leaderboard', 'summary')));
    await assertSucceeds(getDocs(collection(adminDb, 'orderNumbers')));
    await assertSucceeds(getDocs(collection(adminDb, 'auditLog')));
    await assertSucceeds(getDocs(collection(adminDb, 'rateLimits')));

    await assertFails(updateDoc(doc(adminDb, 'teams', 'team-alpha'), { balance: 2000 }));
  });
});
