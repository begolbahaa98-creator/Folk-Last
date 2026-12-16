import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { reconcileDatabase } from './reconcile-neon.ts';
import { SETTINGS_ROW_ID } from '../server/constants.ts';
import { closePool, ensureSchemaAndSeed, isDatabaseConfigured } from '../server/db.ts';
import { hashRateLimitKey } from '../server/lib/codes.ts';
import { resetMonitoringForTests } from '../server/lib/logger.ts';
import { resetRateLimitStoreForTests } from '../server/lib/rateLimit.ts';
import { signSessionToken } from '../server/lib/session.ts';
import { invalidateSettingsCache } from '../server/lib/settingsCache.ts';
import { invalidateTeamStatusCache } from '../server/lib/teamStatusCache.ts';
import { createApp } from '../server.ts';

interface ApiCallResult<T = unknown> {
  status: number;
  ok: boolean;
  body: T;
  durationMs: number;
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Stage 9 Live Assertion Failed: ${message}`);
  }
}

async function httpJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiCallResult<T>> {
  const started = Date.now();
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers ?? {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await res.text();
  let parsed: unknown = {};
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { rawText };
    }
  }

  return {
    status: res.status,
    ok: res.ok,
    body: parsed as T,
    durationMs: Date.now() - started,
  };
}

async function runLiveStressTest() {
  if (!isDatabaseConfigured()) {
    throw new Error('DATABASE_URL is required to run the live Stage 9 Neon stress test.');
  }

  resetRateLimitStoreForTests();
  resetMonitoringForTests();
  invalidateSettingsCache();
  invalidateTeamStatusCache();

  const pool = await ensureSchemaAndSeed();
  const settingsSnapshotRes = await pool.query<{
    store_open: boolean;
    event_name: string;
    handout_point_text: string;
    catalog_version: number;
    leaderboard_enabled: boolean;
    ark_progress_rule: { missionsPerLayer: number; includePurchases: boolean };
  }>(
    `SELECT store_open, event_name, handout_point_text, catalog_version,
            leaderboard_enabled, ark_progress_rule
     FROM settings WHERE id = $1 LIMIT 1`,
    [SETTINGS_ROW_ID],
  );
  const settingsSnapshot = settingsSnapshotRes.rows[0] ?? null;

  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const adminToken = signSessionToken({
    uid: 'stage9-admin-load',
    role: 'admin',
    email: 'stage9-admin@al-rally.local',
  });

  const createdTeamIds: string[] = [];
  const createdProductIds: string[] = [];
  const testBruteDeviceId = `stage9-brute-dev-${randomUUID().slice(0, 8)}`;
  const testBruteTrustedIp = '198.51.100.77';
  const rateLimitIdsToClean = [
    `ip_${hashRateLimitKey(`ip:${testBruteTrustedIp}`)}`,
    `device_${hashRateLimitKey(`device:${testBruteDeviceId}`)}`,
  ];

  const report: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
  };

  let postCleanupReconcile: Awaited<ReturnType<typeof reconcileDatabase>> | undefined;

  try {
    // 1. Open store temporarily using existing event labels
    const openRes = await httpJson(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: {
        storeOpen: true,
        eventName: settingsSnapshot?.event_name ?? 'الرالي — ورشة الفلك',
        handoutPointText: settingsSnapshot?.handout_point_text ?? 'خيمة الإمداد الرئيسية',
        leaderboardEnabled: true,
      },
    });
    assertCondition(openRes.ok, `Failed to open store: ${openRes.status}`);

    // 2. Create synthetic Stage 9 products
    const bulkProductId = 'stage9_prod_bulk';
    const scarceProductId = 'stage9_prod_scarce';
    const expensiveProductId = 'stage9_prod_expensive';
    createdProductIds.push(bulkProductId, scarceProductId, expensiveProductId);

    const p1 = await httpJson(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        productId: bulkProductId,
        name: '[Stage9] حبل اختبار الضغط',
        description: 'منتج مؤقت لاختبار الضغط',
        category: 'ropes',
        price: 10,
        maxPerOrder: 5,
        stock: 500,
        active: true,
        sortOrder: 901,
        imageKey: 'rope',
      },
    });
    const p2 = await httpJson(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        productId: scarceProductId,
        name: '[Stage9] أداة محدودة العدد',
        description: 'منتج بمخزون 3',
        category: 'tools',
        price: 15,
        maxPerOrder: 2,
        stock: 3,
        active: true,
        sortOrder: 902,
        imageKey: 'hammer',
      },
    });
    const p3 = await httpJson(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        productId: expensiveProductId,
        name: '[Stage9] عتاد مرتفع التكلفة',
        description: 'منتج لاختبار تجاوز الرصيد المتوازي',
        category: 'hardware',
        price: 60,
        maxPerOrder: 2,
        stock: 10,
        active: true,
        sortOrder: 903,
        imageKey: 'pulley',
      },
    });
    assertCondition(p1.ok && p2.ok && p3.ok, 'Failed creating Stage 9 test products');

    // Helper to create batches of synthetic teams
    async function createTeams(count: number, initialBalance: number, label: string) {
      const created: Array<{ teamId: string; code: string }> = [];
      for (let i = 0; i < count; i += 10) {
        const chunk = Array.from({ length: Math.min(10, count - i) }, (_, offset) => {
          const idx = i + offset + 1;
          return httpJson<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
            method: 'POST',
            token: adminToken,
            body: {
              name: `[Stage9-${label}] طليعة ${idx}`,
              initialBalance,
              active: true,
            },
          });
        });
        const results = await Promise.all(chunk);
        for (const r of results) {
          assertCondition(r.ok && r.body.teamId && r.body.code, 'Failed creating Stage 9 team');
          createdTeamIds.push(r.body.teamId);
          created.push({ teamId: r.body.teamId, code: r.body.code });
        }
      }
      return created;
    }

    // 3. Test 1 & 2: 50 teams concurrent login + 50 simultaneous purchases
    const teams50 = await createTeams(50, 100, 'Load50');
    const loginStart = Date.now();
    const loginResponses = await Promise.all(
      teams50.map((t, idx) =>
        httpJson<{ sessionToken: string; teamId: string }>(baseUrl, '/api/auth/team-login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': `192.0.2.${(idx % 200) + 1}` },
          body: { code: t.code, deviceId: `stage9-dev-${idx}` },
        }),
      ),
    );
    const loginTotalMs = Date.now() - loginStart;
    const failedLogins = loginResponses.filter((r) => !r.ok);
    assertCondition(
      failedLogins.length === 0,
      `Expected 50 concurrent logins to pass, got ${failedLogins.length} failures`,
    );

    const teamTokens = loginResponses.map((r) => ({
      teamId: r.body.teamId,
      token: r.body.sessionToken,
    }));

    const purchaseStart = Date.now();
    const purchase50 = await Promise.all(
      teamTokens.map((t) =>
        httpJson<{ orderId: string; newBalance: number; replayed: boolean }>(
          baseUrl,
          '/api/orders',
          {
            method: 'POST',
            token: t.token,
            body: {
              items: [{ productId: bulkProductId, qty: 1 }],
              idempotencyKey: randomUUID(),
            },
          },
        ),
      ),
    );
    const purchase50Ms = Date.now() - purchaseStart;
    const failedPurchases = purchase50.filter((r) => !r.ok || r.body.newBalance !== 90);
    assertCondition(
      failedPurchases.length === 0,
      `Expected 50 simultaneous purchases to pass with balance=90, failed=${failedPurchases.length}`,
    );

    report.concurrent50Logins = { passed: 50, totalMs: loginTotalMs };
    report.concurrent50Purchases = { passed: 50, totalMs: purchase50Ms };

    // 4. Test 3: 20 identical placeOrder calls with the same idempotencyKey
    const [idemTeam] = await createTeams(1, 100, 'Idem');
    const idemLogin = await httpJson<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '192.0.2.210' },
      body: { code: idemTeam.code, deviceId: 'stage9-idem-dev' },
    });
    assertCondition(idemLogin.ok, 'Idempotency team login failed');

    const sharedKey = randomUUID();
    const idemCalls = await Promise.all(
      Array.from({ length: 20 }, () =>
        httpJson<{ orderId: string; orderNumber: string; newBalance: number; replayed: boolean }>(
          baseUrl,
          '/api/orders',
          {
            method: 'POST',
            token: idemLogin.body.sessionToken,
            body: {
              items: [{ productId: bulkProductId, qty: 1 }],
              idempotencyKey: sharedKey,
            },
          },
        ),
      ),
    );

    const idemSuccess = idemCalls.filter((r) => r.ok);
    const freshCount = idemSuccess.filter((r) => r.body.replayed === false).length;
    const replayedCount = idemSuccess.filter((r) => r.body.replayed === true).length;
    const uniqueOrderIds = new Set(idemSuccess.map((r) => r.body.orderId));
    const uniqueBalances = new Set(idemSuccess.map((r) => r.body.newBalance));

    assertCondition(
      idemSuccess.length === 20,
      `Expected 20/20 HTTP 200, got ${idemSuccess.length}`,
    );
    assertCondition(
      freshCount === 1 && replayedCount === 19,
      `Expected 1 fresh + 19 replayed, got ${freshCount}/${replayedCount}`,
    );
    assertCondition(uniqueOrderIds.size === 1, 'Expected single orderId across 20 identical calls');
    assertCondition(
      uniqueBalances.size === 1 && uniqueBalances.has(90),
      'Expected single charge (balance 90)',
    );

    report.idempotent20SameKey = {
      http200: idemSuccess.length,
      freshOrders: freshCount,
      replayedOrders: replayedCount,
      finalBalance: 90,
    };

    // 5. Test 4: Two parallel orders from same team exceeding balance (balance=100, 60 + 60 = 120)
    const [raceTeam] = await createTeams(1, 100, 'RaceBal');
    const raceLogin = await httpJson<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '192.0.2.211' },
      body: { code: raceTeam.code, deviceId: 'stage9-race-dev' },
    });
    assertCondition(raceLogin.ok, 'Race team login failed');

    const parallel2 = await Promise.all([
      httpJson<{ newBalance?: number; code?: string }>(baseUrl, '/api/orders', {
        method: 'POST',
        token: raceLogin.body.sessionToken,
        body: { items: [{ productId: expensiveProductId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
      httpJson<{ newBalance?: number; code?: string }>(baseUrl, '/api/orders', {
        method: 'POST',
        token: raceLogin.body.sessionToken,
        body: { items: [{ productId: expensiveProductId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
    ]);

    const raceWins = parallel2.filter((r) => r.ok);
    const raceLosses = parallel2.filter((r) => !r.ok);
    assertCondition(
      raceWins.length === 1 && raceLosses.length === 1,
      `Expected 1 win and 1 rejection in parallel over-balance race, got ${raceWins.length}/${raceLosses.length}`,
    );

    report.parallelOverBalance = {
      succeeded: raceWins.length,
      rejected: raceLosses.length,
      rejectedStatuses: raceLosses.map((r) => r.status),
    };

    // 6. Test 5: 10 teams simultaneously buying product with stock = 3
    const scarceTeams = await createTeams(10, 50, 'Scarce10');
    const scarceLogins = await Promise.all(
      scarceTeams.map((t, idx) =>
        httpJson<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': `192.0.2.${220 + idx}` },
          body: { code: t.code, deviceId: `stage9-scarce-dev-${idx}` },
        }),
      ),
    );
    assertCondition(
      scarceLogins.every((r) => r.ok),
      'Scarce team logins failed',
    );

    const scarcePurchases = await Promise.all(
      scarceLogins.map((l) =>
        httpJson<{ code?: string; details?: { reasonCode?: string } }>(baseUrl, '/api/orders', {
          method: 'POST',
          token: l.body.sessionToken,
          body: { items: [{ productId: scarceProductId, qty: 1 }], idempotencyKey: randomUUID() },
        }),
      ),
    );

    const scarceWins = scarcePurchases.filter((r) => r.ok).length;
    const scarceOutOfStock = scarcePurchases.filter(
      (r) => !r.ok && r.body?.details?.reasonCode === 'out_of_stock',
    ).length;

    assertCondition(scarceWins === 3, `Expected exactly 3 wins on stock=3, got ${scarceWins}`);
    assertCondition(
      scarceOutOfStock === 7,
      `Expected 7 out_of_stock rejections, got ${scarceOutOfStock}`,
    );

    report.scarceStock10v3 = {
      wins: scarceWins,
      outOfStockRejections: scarceOutOfStock,
    };

    // 7. Test 6: Team disabled mid-purchase + post-disable enforcement
    const [disableTeam] = await createTeams(1, 100, 'DisableMid');
    const disableLogin = await httpJson<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '192.0.2.240' },
      body: { code: disableTeam.code, deviceId: 'stage9-disable-dev' },
    });
    assertCondition(disableLogin.ok, 'Disable-mid team login failed');

    const [midOrderRes, disableAdminRes] = await Promise.all([
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: disableLogin.body.sessionToken,
        body: { items: [{ productId: bulkProductId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
      httpJson(baseUrl, `/api/admin/teams/${disableTeam.teamId}/active`, {
        method: 'PATCH',
        token: adminToken,
        body: { active: false },
      }),
    ]);
    assertCondition(disableAdminRes.ok, 'Admin disable team failed');

    const postDisableOrder = await httpJson(baseUrl, '/api/orders', {
      method: 'POST',
      token: disableLogin.body.sessionToken,
      body: { items: [{ productId: bulkProductId, qty: 1 }], idempotencyKey: randomUUID() },
    });
    const postDisableCatalog = await httpJson(baseUrl, '/api/store/products', {
      method: 'GET',
      token: disableLogin.body.sessionToken,
    });
    assertCondition(
      postDisableOrder.status === 403,
      `Expected 403 post-disable order, got ${postDisableOrder.status}`,
    );
    assertCondition(
      postDisableCatalog.status === 403,
      `Expected 403 post-disable catalog, got ${postDisableCatalog.status}`,
    );

    report.disableMidPurchase = {
      midRaceOrderStatus: midOrderRes.status,
      postDisableOrderStatus: postDisableOrder.status,
      postDisableCatalogStatus: postDisableCatalog.status,
    };

    // 8. Tampering & Security Boundaries over real HTTP
    const attackerToken = teamTokens[0].token;
    const victimTeamId = teamTokens[1].teamId;
    const expiredToken = signSessionToken(
      { uid: teamTokens[0].teamId, role: 'team', teamId: teamTokens[0].teamId },
      Date.now() - 48 * 60 * 60 * 1000,
    );

    const tamperChecks = await Promise.all([
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: attackerToken,
        body: {
          items: [{ productId: bulkProductId, qty: 1, price: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: attackerToken,
        body: { items: [{ productId: bulkProductId, qty: -2 }], idempotencyKey: randomUUID() },
      }),
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: attackerToken,
        body: { items: [{ productId: bulkProductId, qty: 1.5 }], idempotencyKey: randomUUID() },
      }),
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: attackerToken,
        body: { items: [{ productId: bulkProductId, qty: 999999 }], idempotencyKey: randomUUID() },
      }),
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: attackerToken,
        body: {
          items: [{ productId: 'prod_does_not_exist_999', qty: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: attackerToken,
        body: {
          teamId: victimTeamId,
          items: [{ productId: bulkProductId, qty: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: `${attackerToken}tamper`,
        body: { items: [{ productId: bulkProductId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
      httpJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: expiredToken,
        body: { items: [{ productId: bulkProductId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
      httpJson(baseUrl, '/api/admin/teams', {
        method: 'POST',
        token: attackerToken,
        body: { name: 'فريق مخترق', initialBalance: 9999 },
      }),
      httpJson(baseUrl, '/api/store/products', {
        method: 'GET',
        token: attackerToken,
        headers: { Origin: 'https://evil-attacker.example' },
      }),
    ]);

    assertCondition(
      tamperChecks.every((r) => r.status >= 400 && r.status < 500),
      `Tampering check failed with statuses: ${tamperChecks.map((r) => r.status).join(', ')}`,
    );

    report.tamperingHttpStatuses = tamperChecks.map((r) => r.status);

    // 9. Brute-force lockout test with rotating leftmost X-Forwarded-For spoofing
    const bruteMessages = new Set<string>();
    const bruteStatuses: number[] = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const res = await httpJson<{ code?: string; message?: string }>(
        baseUrl,
        '/api/auth/team-login',
        {
          method: 'POST',
          headers: {
            'X-Forwarded-For': `203.0.113.${attempt}, ${testBruteTrustedIp}`,
          },
          body: { code: `XXXX-YYYY-ZZZZ-000${attempt}`, deviceId: testBruteDeviceId },
        },
      );
      bruteStatuses.push(res.status);
      if (attempt <= 4 && typeof res.body?.message === 'string') {
        bruteMessages.add(res.body.message);
      }
    }

    assertCondition(
      bruteStatuses.slice(0, 4).every((s) => s === 403) &&
        bruteStatuses[4] === 429 &&
        bruteStatuses[5] === 429,
      `Expected [403,403,403,403,429,429] for brute-force lockout, got ${JSON.stringify(bruteStatuses)}`,
    );
    assertCondition(
      bruteMessages.size === 1,
      'Expected constant error message during failed logins',
    );

    report.bruteForceLockout = {
      statuses: bruteStatuses,
      distinctFailureMessages: bruteMessages.size,
    };

    // 10. Full Database Reconciliation BEFORE cleanup
    const postStressReconcile = await reconcileDatabase(pool);
    assertCondition(
      postStressReconcile.ok && postStressReconcile.problems.length === 0,
      `Post-stress reconciliation failed: ${postStressReconcile.problems.join('; ')}`,
    );
    report.postStressReconciliation = postStressReconcile;
  } finally {
    // Cleanup ALL Stage 9 synthetic records and restore pre-test settings
    if (createdTeamIds.length > 0) {
      await pool.query('DELETE FROM orders WHERE team_id = ANY($1::text[])', [createdTeamIds]);
      await pool.query('DELETE FROM ledger WHERE team_id = ANY($1::text[])', [createdTeamIds]);
      await pool.query('DELETE FROM team_security WHERE team_id = ANY($1::text[])', [
        createdTeamIds,
      ]);
      await pool.query('DELETE FROM teams WHERE id = ANY($1::text[])', [createdTeamIds]);
    }

    if (createdProductIds.length > 0) {
      await pool.query('DELETE FROM inventory WHERE product_id = ANY($1::text[])', [
        createdProductIds,
      ]);
      await pool.query('DELETE FROM products WHERE id = ANY($1::text[])', [createdProductIds]);
    }

    await pool.query("DELETE FROM audit_log WHERE actor_uid = 'stage9-admin-load'");
    await pool.query('DELETE FROM rate_limits WHERE id = ANY($1::text[])', [rateLimitIdsToClean]);

    if (settingsSnapshot) {
      await pool.query(
        `UPDATE settings
         SET store_open = $2,
             event_name = $3,
             handout_point_text = $4,
             catalog_version = $5,
             leaderboard_enabled = $6,
             ark_progress_rule = $7::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [
          SETTINGS_ROW_ID,
          settingsSnapshot.store_open,
          settingsSnapshot.event_name,
          settingsSnapshot.handout_point_text,
          settingsSnapshot.catalog_version,
          settingsSnapshot.leaderboard_enabled,
          JSON.stringify(settingsSnapshot.ark_progress_rule),
        ],
      );
    }

    invalidateSettingsCache();
    invalidateTeamStatusCache();
    resetRateLimitStoreForTests();
    resetMonitoringForTests();

    postCleanupReconcile = await reconcileDatabase(pool);
    report.postCleanupReconciliation = postCleanupReconcile;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closePool();
  }

  if (!postCleanupReconcile?.ok) {
    throw new Error(
      `Post-cleanup reconciliation failed: ${postCleanupReconcile?.problems.join('; ') ?? 'unknown error'}`,
    );
  }

  report.completedAt = new Date().toISOString();
  console.log(JSON.stringify(report, null, 2));
}

runLiveStressTest().catch((err) => {
  console.error('Stage 9 live stress test failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
