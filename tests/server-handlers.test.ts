import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { QueryResultRow } from 'pg';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ORDER_COOLDOWN_MS, SETTINGS_ROW_ID } from '../server/constants.ts';
import type { QueryExecutor } from '../server/db.ts';
import {
  handleAdjustCredit,
  handleBulkImportProducts,
  handleCancelOrder,
  handleCreateTeam,
  handleRegenerateTeamCode,
  handleSetProductActive,
  handleSetStoreOpen,
  handleSetTeamActive,
  handleUpdateOrderStatus,
  handleUpdateTeamName,
  handleUpsertProduct,
} from '../server/handlers/admin.ts';
import { handleLoginWithTeamCode } from '../server/handlers/auth.ts';
import { handlePlaceOrder, type TransactionRunner } from '../server/handlers/orders.ts';
import { computeArkLevel } from '../server/lib/arkProgress.ts';
import { generateTeamCode, hashTeamCode, normalizeTeamCode } from '../server/lib/codes.ts';
import { resetRateLimitStoreForTests } from '../server/lib/rateLimit.ts';
import {
  hashPassword,
  isMutationCsrfSafe,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from '../server/lib/session.ts';
import { getCachedSettings, invalidateSettingsCache } from '../server/lib/settingsCache.ts';
import type { SessionActor } from '../server/lib/validators.ts';

const ADMIN_ACTOR: SessionActor = {
  uid: 'admin-uid-1',
  role: 'admin',
  email: 'leader@al-rally.org',
};

function teamActor(teamId: string): SessionActor {
  return {
    uid: teamId,
    role: 'team',
    teamId,
  };
}

interface SettingsRecord {
  id: string;
  store_open: boolean;
  event_name: string;
  handout_point_text: string;
  catalog_version: number;
  leaderboard_enabled: boolean;
  ark_progress_rule: { missionsPerLayer: number; includePurchases: boolean };
  updated_at: Date;
}

interface TeamRecord {
  id: string;
  name: string;
  active: boolean;
  balance: number;
  missions_completed: number;
  purchases_completed: number;
  last_order_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface TeamSecurityRecord {
  team_id: string;
  code_hash: string;
  failed_attempts: number;
  last_failed_at: Date | null;
  lockout_until: Date | null;
  updated_at: Date;
}

interface ProductRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  max_per_order: number;
  active: boolean;
  sort_order: number;
  image_key: string;
  image_url: string | null;
  created_at: Date;
  updated_at: Date;
}

interface InventoryRecord {
  product_id: string;
  stock: number;
  initial_stock: number;
  updated_at: Date;
}

interface OrderRecord {
  id: string;
  team_id: string;
  team_name: string;
  idempotency_key: string;
  items: unknown[];
  total: number;
  status: string;
  order_number: string;
  created_at: Date;
  updated_at: Date;
}

interface LedgerRecord {
  id: string;
  team_id: string;
  type: string;
  amount: number;
  reason: string;
  order_id: string | null;
  created_by: string;
  created_at: Date;
}

interface AuditRecord {
  id: string;
  action: string;
  actor_uid: string;
  actor_email: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  created_at: Date;
}

interface RateLimitRecord {
  id: string;
  scope: string;
  key_hash: string;
  failed_attempts: number;
  lockout_until: Date;
  updated_at: Date;
}

interface InMemoryState {
  settings: Map<string, SettingsRecord>;
  teams: Map<string, TeamRecord>;
  teamSecurity: Map<string, TeamSecurityRecord>;
  products: Map<string, ProductRecord>;
  inventory: Map<string, InventoryRecord>;
  orders: Map<string, OrderRecord>;
  ledger: LedgerRecord[];
  auditLog: AuditRecord[];
  rateLimits: Map<string, RateLimitRecord>;
}

function cloneMap<V>(map: Map<string, V>): Map<string, V> {
  return new Map(Array.from(map.entries()).map(([k, v]) => [k, structuredClone(v)]));
}

function cloneState(s: InMemoryState): InMemoryState {
  return {
    settings: cloneMap(s.settings),
    teams: cloneMap(s.teams),
    teamSecurity: cloneMap(s.teamSecurity),
    products: cloneMap(s.products),
    inventory: cloneMap(s.inventory),
    orders: cloneMap(s.orders),
    ledger: structuredClone(s.ledger),
    auditLog: structuredClone(s.auditLog),
    rateLimits: cloneMap(s.rateLimits),
  };
}

function createInMemoryHarness(): {
  db: QueryExecutor;
  runTransaction: TransactionRunner;
  state: InMemoryState;
} {
  const state: InMemoryState = {
    settings: new Map(),
    teams: new Map(),
    teamSecurity: new Map(),
    products: new Map(),
    inventory: new Map(),
    orders: new Map(),
    ledger: [],
    auditLog: [],
    rateLimits: new Map(),
  };

  function makeExecutor(target: InMemoryState): QueryExecutor {
    return {
      async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        values: unknown[] = [],
      ): Promise<{ rows: T[]; rowCount: number | null }> {
        const sql = text.replace(/\s+/g, ' ').trim();

        // SETTINGS
        if (sql.startsWith('SELECT store_open, event_name, handout_point_text')) {
          const row = target.settings.get(values[0] as string);
          return row ? { rows: [row as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (sql.startsWith('INSERT INTO settings') && sql.includes('RETURNING catalog_version')) {
          const id = values[0] as string;
          const existing = target.settings.get(id);
          if (existing) {
            existing.catalog_version += 1;
            existing.updated_at = new Date();
            return {
              rows: [{ catalog_version: existing.catalog_version } as unknown as T],
              rowCount: 1,
            };
          }
          const created: SettingsRecord = {
            id,
            store_open: Boolean(values[1]),
            event_name: values[2] as string,
            handout_point_text: values[3] as string,
            catalog_version: Number(values[4]),
            leaderboard_enabled: Boolean(values[5]),
            ark_progress_rule: JSON.parse(values[6] as string) as {
              missionsPerLayer: number;
              includePurchases: boolean;
            },
            updated_at: new Date(),
          };
          target.settings.set(id, created);
          return {
            rows: [{ catalog_version: created.catalog_version } as unknown as T],
            rowCount: 1,
          };
        }
        if (
          sql.startsWith('INSERT INTO settings') &&
          sql.includes('store_open = EXCLUDED.store_open')
        ) {
          const id = values[0] as string;
          const record: SettingsRecord = {
            id,
            store_open: Boolean(values[1]),
            event_name: values[2] as string,
            handout_point_text: values[3] as string,
            catalog_version: Number(values[4]),
            leaderboard_enabled: Boolean(values[5]),
            ark_progress_rule: JSON.parse(values[6] as string) as {
              missionsPerLayer: number;
              includePurchases: boolean;
            },
            updated_at: new Date(),
          };
          target.settings.set(id, record);
          return { rows: [], rowCount: 1 };
        }

        // TEAMS & TEAM SECURITY
        if (
          sql.startsWith('SELECT t.id, t.name, t.active FROM team_security s INNER JOIN teams t')
        ) {
          const codeHash = values[0] as string;
          for (const sec of target.teamSecurity.values()) {
            if (sec.code_hash === codeHash) {
              const team = target.teams.get(sec.team_id);
              if (team) {
                return {
                  rows: [{ id: team.id, name: team.name, active: team.active } as unknown as T],
                  rowCount: 1,
                };
              }
            }
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.startsWith('INSERT INTO teams')) {
          const now = new Date();
          const record: TeamRecord = {
            id: values[0] as string,
            name: values[1] as string,
            active: Boolean(values[2]),
            balance: Number(values[3]),
            missions_completed: 0,
            purchases_completed: 0,
            last_order_at: null,
            created_at: now,
            updated_at: now,
          };
          target.teams.set(record.id, record);
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('INSERT INTO team_security')) {
          const teamId = values[0] as string;
          const record: TeamSecurityRecord = {
            team_id: teamId,
            code_hash: values[1] as string,
            failed_attempts: 0,
            last_failed_at: null,
            lockout_until: null,
            updated_at: new Date(),
          };
          target.teamSecurity.set(teamId, record);
          return { rows: [], rowCount: 1 };
        }
        if (sql === 'SELECT name FROM teams WHERE id = $1 FOR UPDATE') {
          const row = target.teams.get(values[0] as string);
          return row
            ? { rows: [{ name: row.name } as unknown as T], rowCount: 1 }
            : { rows: [], rowCount: 0 };
        }
        if (
          sql === 'UPDATE teams SET active = $1, updated_at = NOW() WHERE id = $2 RETURNING name'
        ) {
          const row = target.teams.get(values[1] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.active = Boolean(values[0]);
          row.updated_at = new Date();
          return { rows: [{ name: row.name } as unknown as T], rowCount: 1 };
        }
        if (sql === 'UPDATE teams SET name = $1, updated_at = NOW() WHERE id = $2') {
          const row = target.teams.get(values[1] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.name = values[0] as string;
          row.updated_at = new Date();
          return { rows: [], rowCount: 1 };
        }
        if (sql === 'SELECT balance, missions_completed FROM teams WHERE id = $1 FOR UPDATE') {
          const row = target.teams.get(values[0] as string);
          return row
            ? {
                rows: [
                  {
                    balance: row.balance,
                    missions_completed: row.missions_completed,
                  } as unknown as T,
                ],
                rowCount: 1,
              }
            : { rows: [], rowCount: 0 };
        }
        if (sql === 'SELECT balance, purchases_completed FROM teams WHERE id = $1 FOR UPDATE') {
          const row = target.teams.get(values[0] as string);
          return row
            ? {
                rows: [
                  {
                    balance: row.balance,
                    purchases_completed: row.purchases_completed,
                  } as unknown as T,
                ],
                rowCount: 1,
              }
            : { rows: [], rowCount: 0 };
        }
        if (sql.startsWith('UPDATE teams SET balance = $1, missions_completed = $2')) {
          const row = target.teams.get(values[2] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.balance = Number(values[0]);
          row.missions_completed = Number(values[1]);
          row.updated_at = new Date();
          return { rows: [], rowCount: 1 };
        }
        if (
          sql.startsWith(
            'UPDATE teams SET balance = $1, purchases_completed = $2, updated_at = NOW() WHERE id = $3',
          )
        ) {
          const row = target.teams.get(values[2] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.balance = Number(values[0]);
          row.purchases_completed = Number(values[1]);
          row.updated_at = new Date();
          return { rows: [], rowCount: 1 };
        }
        if (
          sql.startsWith(
            'SELECT id, name, active, balance, purchases_completed, last_order_at FROM teams',
          ) ||
          sql.startsWith(
            'SELECT id, name, active, balance, missions_completed, purchases_completed, last_order_at FROM teams',
          )
        ) {
          const row = target.teams.get(values[0] as string);
          return row ? { rows: [row as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (
          sql.startsWith(
            'UPDATE teams SET balance = $1, purchases_completed = $2, last_order_at = $3',
          )
        ) {
          const row = target.teams.get(values[3] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.balance = Number(values[0]);
          row.purchases_completed = Number(values[1]);
          row.last_order_at = values[2] as Date;
          row.updated_at = values[2] as Date;
          return { rows: [], rowCount: 1 };
        }

        // PRODUCTS & INVENTORY
        if (sql.startsWith('INSERT INTO products')) {
          const id = values[0] as string;
          const existing = target.products.get(id);
          const now = new Date();
          const record: ProductRecord = {
            id,
            name: values[1] as string,
            description: values[2] as string,
            category: values[3] as string,
            price: Number(values[4]),
            max_per_order: Number(values[5]),
            active: Boolean(values[6]),
            sort_order: Number(values[7]),
            image_key: values[8] as string,
            image_url: (values[9] as string | null) ?? null,
            created_at: existing?.created_at ?? now,
            updated_at: now,
          };
          target.products.set(id, record);
          return { rows: [], rowCount: 1 };
        }
        if (
          sql === 'UPDATE products SET active = $1, updated_at = NOW() WHERE id = $2 RETURNING name'
        ) {
          const row = target.products.get(values[1] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.active = Boolean(values[0]);
          row.updated_at = new Date();
          return { rows: [{ name: row.name } as unknown as T], rowCount: 1 };
        }
        if (
          sql.startsWith(
            'SELECT id, name, price, max_per_order, active FROM products WHERE id = ANY',
          )
        ) {
          const ids = new Set(values[0] as string[]);
          const rows = Array.from(target.products.values()).filter((p) => ids.has(p.id));
          return { rows: rows as unknown as T[], rowCount: rows.length };
        }
        if (sql.startsWith('INSERT INTO inventory')) {
          const productId = values[0] as string;
          const existing = target.inventory.get(productId);
          if (sql.includes('DO NOTHING') && existing) {
            return { rows: [], rowCount: 0 };
          }
          const stock = sql.includes('VALUES ($1, 0, 0') ? 0 : Number(values[1]);
          const nextInitialStock = existing
            ? Math.max(stock, existing.initial_stock + (stock - existing.stock))
            : stock;
          target.inventory.set(productId, {
            product_id: productId,
            stock,
            initial_stock: nextInitialStock,
            updated_at: new Date(),
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('SELECT product_id, stock FROM inventory WHERE product_id = ANY')) {
          const ids = new Set(values[0] as string[]);
          const rows = Array.from(target.inventory.values())
            .filter((i) => ids.has(i.product_id))
            .sort((a, b) => a.product_id.localeCompare(b.product_id));
          return { rows: rows as unknown as T[], rowCount: rows.length };
        }
        if (sql.startsWith('SELECT product_id FROM inventory WHERE product_id = ANY')) {
          const ids = new Set(values[0] as string[]);
          const rows = Array.from(target.inventory.values())
            .filter((i) => ids.has(i.product_id))
            .sort((a, b) => a.product_id.localeCompare(b.product_id))
            .map((i) => ({ product_id: i.product_id }));
          return { rows: rows as unknown as T[], rowCount: rows.length };
        }
        if (sql === 'UPDATE inventory SET stock = $1, updated_at = $2 WHERE product_id = $3') {
          const inv = target.inventory.get(values[2] as string);
          if (!inv) return { rows: [], rowCount: 0 };
          inv.stock = Number(values[0]);
          inv.updated_at = values[1] as Date;
          return { rows: [], rowCount: 1 };
        }
        if (
          sql ===
          'UPDATE inventory SET stock = stock + $1, updated_at = NOW() WHERE product_id = $2'
        ) {
          const inv = target.inventory.get(values[1] as string);
          if (!inv) return { rows: [], rowCount: 0 };
          inv.stock += Number(values[0]);
          inv.updated_at = new Date();
          return { rows: [], rowCount: 1 };
        }

        // ORDERS
        if (
          sql ===
          'SELECT id, order_number, items, total, status, created_at FROM orders WHERE id = $1 LIMIT 1'
        ) {
          const row = target.orders.get(values[0] as string);
          return row ? { rows: [row as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (sql === 'SELECT 1 FROM orders WHERE order_number = $1 LIMIT 1') {
          const candidate = values[0] as string;
          const exists = Array.from(target.orders.values()).some(
            (o) => o.order_number === candidate,
          );
          return exists
            ? { rows: [{ '?column?': 1 } as unknown as T], rowCount: 1 }
            : { rows: [], rowCount: 0 };
        }
        if (sql.startsWith('INSERT INTO orders')) {
          const now = values[7] as Date;
          const record: OrderRecord = {
            id: values[0] as string,
            team_id: values[1] as string,
            team_name: values[2] as string,
            idempotency_key: values[3] as string,
            items: JSON.parse(values[4] as string) as unknown[],
            total: Number(values[5]),
            status: 'new',
            order_number: values[6] as string,
            created_at: now,
            updated_at: now,
          };
          target.orders.set(record.id, record);
          return { rows: [], rowCount: 1 };
        }
        if (sql === 'SELECT status, order_number FROM orders WHERE id = $1 FOR UPDATE') {
          const row = target.orders.get(values[0] as string);
          return row
            ? {
                rows: [{ status: row.status, order_number: row.order_number } as unknown as T],
                rowCount: 1,
              }
            : { rows: [], rowCount: 0 };
        }
        if (
          sql ===
          'SELECT status, team_id, order_number, total, items FROM orders WHERE id = $1 FOR UPDATE'
        ) {
          const row = target.orders.get(values[0] as string);
          return row
            ? {
                rows: [
                  {
                    status: row.status,
                    team_id: row.team_id,
                    order_number: row.order_number,
                    total: row.total,
                    items: row.items,
                  } as unknown as T,
                ],
                rowCount: 1,
              }
            : { rows: [], rowCount: 0 };
        }
        if (sql === 'UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2') {
          const row = target.orders.get(values[1] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.status = values[0] as string;
          row.updated_at = new Date();
          return { rows: [], rowCount: 1 };
        }
        if (sql === "UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1") {
          const row = target.orders.get(values[0] as string);
          if (!row) return { rows: [], rowCount: 0 };
          row.status = 'cancelled';
          row.updated_at = new Date();
          return { rows: [], rowCount: 1 };
        }

        // LEDGER
        if (sql.startsWith('INSERT INTO ledger')) {
          let record: LedgerRecord;
          if (sql.includes("'initial'")) {
            record = {
              id: values[0] as string,
              team_id: values[1] as string,
              type: 'initial',
              amount: Number(values[2]),
              reason: 'رصيد افتتاحي للفريق',
              order_id: null,
              created_by: values[3] as string,
              created_at: new Date(),
            };
          } else if (sql.includes("'purchase'")) {
            record = {
              id: values[0] as string,
              team_id: values[1] as string,
              type: 'purchase',
              amount: Number(values[2]),
              reason: values[3] as string,
              order_id: values[4] as string,
              created_by: values[5] as string,
              created_at: values[6] as Date,
            };
          } else if (sql.includes("'refund'")) {
            record = {
              id: values[0] as string,
              team_id: values[1] as string,
              type: 'refund',
              amount: Number(values[2]),
              reason: values[3] as string,
              order_id: values[4] as string,
              created_by: values[5] as string,
              created_at: new Date(),
            };
          } else {
            record = {
              id: values[0] as string,
              team_id: values[1] as string,
              type: values[2] as string,
              amount: Number(values[3]),
              reason: values[4] as string,
              order_id: null,
              created_by: values[5] as string,
              created_at: new Date(),
            };
          }
          target.ledger.push(record);
          return { rows: [], rowCount: 1 };
        }

        // AUDIT LOG
        if (sql.startsWith('INSERT INTO audit_log')) {
          target.auditLog.push({
            id: values[0] as string,
            action: values[1] as string,
            actor_uid: values[2] as string,
            actor_email: values[3] as string,
            target_type: values[4] as string,
            target_id: values[5] as string,
            details: JSON.parse(values[6] as string) as Record<string, unknown>,
            created_at: new Date(),
          });
          return { rows: [], rowCount: 1 };
        }

        // RATE LIMITS
        if (sql === 'SELECT id, lockout_until FROM rate_limits WHERE id = ANY($1::text[])') {
          const ids = new Set(values[0] as string[]);
          const rows = Array.from(target.rateLimits.values())
            .filter((r) => ids.has(r.id))
            .map((r) => ({ id: r.id, lockout_until: r.lockout_until }));
          return { rows: rows as unknown as T[], rowCount: rows.length };
        }
        if (sql.startsWith('INSERT INTO rate_limits')) {
          const id = values[0] as string;
          const scope = sql.includes("'ip'") ? 'ip' : 'device';
          target.rateLimits.set(id, {
            id,
            scope,
            key_hash: values[1] as string,
            failed_attempts: Number(values[2]),
            lockout_until: values[3] as Date,
            updated_at: values[4] as Date,
          });
          return { rows: [], rowCount: 1 };
        }

        throw new Error(`Unhandled SQL in InMemoryPgHarness: ${sql}`);
      },
    };
  }

  return {
    state,
    db: {
      query(text, values) {
        return makeExecutor(state).query(text, values);
      },
    },
    runTransaction: async (fn) => {
      const staged = cloneState(state);
      const result = await fn(makeExecutor(staged));
      // Commit staged snapshot back into active state
      state.settings = staged.settings;
      state.teams = staged.teams;
      state.teamSecurity = staged.teamSecurity;
      state.products = staged.products;
      state.inventory = staged.inventory;
      state.orders = staged.orders;
      state.ledger = staged.ledger;
      state.auditLog = staged.auditLog;
      state.rateLimits = staged.rateLimits;
      return result;
    },
  };
}

async function expectAppError(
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
  throw new Error(`Expected AppError(${expectedCode}) but promise resolved.`);
}

let harness: ReturnType<typeof createInMemoryHarness>;

beforeAll(() => {
  process.env.TEAM_CODE_PEPPER = 'test-pepper-secret-for-vitest-32chars!';
  process.env.SESSION_SECRET = 'test-session-secret-for-vitest-32!';
});

beforeEach(() => {
  resetRateLimitStoreForTests();
  invalidateSettingsCache();
  harness = createInMemoryHarness();
});

describe('Neon Postgres backend handlers, session security & atomic transactions', () => {
  it('normalizes team codes and caches settings in memory for 60s', async () => {
    const { db, runTransaction } = harness;

    const code = generateTeamCode();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);

    const messy = `  ${code.toLowerCase().replace(/-/g, ' ')}  `;
    expect(hashTeamCode(normalizeTeamCode(messy))).toBe(hashTeamCode(normalizeTeamCode(code)));
    expect(normalizeTeamCode('ark-١٢٣٤')).toBe('ARK1234');

    await handleSetStoreOpen({ storeOpen: true }, ADMIN_ACTOR, { db, runTransaction });

    let queryCount = 0;
    const spiedDb: QueryExecutor = {
      async query(text, values) {
        if (text.includes('FROM settings')) {
          queryCount += 1;
        }
        return db.query(text, values);
      },
    };

    const first = await getCachedSettings(spiedDb, 1_000);
    const second = await getCachedSettings(spiedDb, 30_000);
    const third = await getCachedSettings(spiedDb, 65_000);

    expect(first.storeOpen).toBe(true);
    expect(second.storeOpen).toBe(true);
    expect(third.storeOpen).toBe(true);
    expect(queryCount).toBe(2);
  });

  it('logs in with team code, verifies signed session token, hides code everywhere, and enforces indistinguishable errors & lockout', async () => {
    const { db, runTransaction, state } = harness;

    const created = await handleCreateTeam(
      { name: 'طليعة النسور', initialBalance: 200 },
      ADMIN_ACTOR,
      { db, runTransaction },
    );
    expect(created.code.length).toBeGreaterThanOrEqual(16);

    const allDbJson = JSON.stringify({
      teams: Array.from(state.teams.values()),
      sec: Array.from(state.teamSecurity.values()),
      audits: state.auditLog,
      ledger: state.ledger,
    });
    expect(allDbJson).not.toContain(created.code);
    expect(allDbJson).not.toContain(normalizeTeamCode(created.code));

    const loginResult = await handleLoginWithTeamCode(
      { code: created.code.toLowerCase().replace(/-/g, ''), deviceId: 'dev-alpha-1' },
      { ip: '10.0.0.10' },
      { db, minDurationMs: 120 },
    );
    expect(loginResult.teamId).toBe(created.teamId);

    const verifiedActor = verifySessionToken(loginResult.sessionToken);
    expect(verifiedActor).toEqual({
      uid: created.teamId,
      role: 'team',
      teamId: created.teamId,
    });

    // Disable team -> error message & timing must be identical to a non-existent code
    await handleSetTeamActive({ teamId: created.teamId, active: false }, ADMIN_ACTOR, {
      db,
      runTransaction,
    });

    const t0 = Date.now();
    const disabledErr = await expectAppError(
      handleLoginWithTeamCode(
        { code: created.code, deviceId: 'dev-probe-1' },
        { ip: '10.0.0.21' },
        { db, minDurationMs: 150 },
      ),
      'permission-denied',
    );
    const disabledElapsed = Date.now() - t0;

    const t1 = Date.now();
    const unknownErr = await expectAppError(
      handleLoginWithTeamCode(
        { code: 'ZZZZ-YYYY-XXXX-WWWW', deviceId: 'dev-probe-2' },
        { ip: '10.0.0.22' },
        { db, minDurationMs: 150 },
      ),
      'permission-denied',
    );
    const unknownElapsed = Date.now() - t1;

    expect(disabledErr.message).toBe(unknownErr.message);
    expect(disabledElapsed).toBeGreaterThanOrEqual(140);
    expect(unknownElapsed).toBeGreaterThanOrEqual(140);

    // Brute-force lockout on same device/IP: 4 failures write 0 rate_limits rows; 5th persists 1 row
    for (let i = 0; i < 4; i += 1) {
      await expectAppError(
        handleLoginWithTeamCode(
          { code: `BAD0-0000-0000-000${i}`, deviceId: 'brute-device-1' },
          { ip: '10.0.0.99' },
          { db, minDurationMs: 0 },
        ),
        'permission-denied',
      );
    }
    expect(state.rateLimits.size).toBe(0);

    await expectAppError(
      handleLoginWithTeamCode(
        { code: 'BAD0-0000-0000-0004', deviceId: 'brute-device-1' },
        { ip: '10.0.0.99' },
        { db, minDurationMs: 0 },
      ),
      'resource-exhausted',
    );
    expect(state.rateLimits.size).toBe(1);

    await handleSetTeamActive({ teamId: created.teamId, active: true }, ADMIN_ACTOR, {
      db,
      runTransaction,
    });
    const regenerated = await handleRegenerateTeamCode({ teamId: created.teamId }, ADMIN_ACTOR, {
      db,
      runTransaction,
    });

    let dbTouchesDuringLockout = 0;
    const spiedLockoutDb: QueryExecutor = {
      async query(text, values) {
        dbTouchesDuringLockout += 1;
        return db.query(text, values);
      },
    };

    await expectAppError(
      handleLoginWithTeamCode(
        { code: regenerated.code, deviceId: 'brute-device-1' },
        { ip: '10.0.0.99' },
        { db: spiedLockoutDb, minDurationMs: 0 },
      ),
      'resource-exhausted',
    );
    expect(dbTouchesDuringLockout).toBe(0);

    await expectAppError(
      handleLoginWithTeamCode(
        { code: created.code, deviceId: 'clean-device-2' },
        { ip: '10.0.0.50' },
        { db, minDurationMs: 0 },
      ),
      'permission-denied',
    );

    const newLogin = await handleLoginWithTeamCode(
      { code: regenerated.code, deviceId: 'clean-device-2' },
      { ip: '10.0.0.50' },
      { db, minDurationMs: 0 },
    );
    expect(newLogin.teamId).toBe(created.teamId);
  });

  it('rejects all admin handlers when called with a team actor or unauthenticated', async () => {
    const { db, runTransaction } = harness;
    const tActor = teamActor('team-not-admin');

    await expectAppError(
      handleCreateTeam({ name: 'فريق دخيل' }, tActor, { db, runTransaction }),
      'permission-denied',
    );
    await expectAppError(
      handleCreateTeam({ name: 'فريق مجهول' }, undefined, { db, runTransaction }),
      'unauthenticated',
    );
    await expectAppError(
      handleRegenerateTeamCode({ teamId: 't1' }, tActor, { db, runTransaction }),
      'permission-denied',
    );
    await expectAppError(
      handleSetTeamActive({ teamId: 't1', active: false }, tActor, { db, runTransaction }),
      'permission-denied',
    );
    await expectAppError(
      handleUpdateTeamName({ teamId: 't1', name: 'اسم جديد' }, tActor, { db, runTransaction }),
      'permission-denied',
    );
    await expectAppError(
      handleAdjustCredit({ teamId: 't1', amount: 50, reason: 'محاولة' }, tActor, {
        db,
        runTransaction,
      }),
      'permission-denied',
    );
    await expectAppError(
      handleUpsertProduct(
        {
          name: 'حبل',
          category: 'ropes',
          price: 10,
          maxPerOrder: 2,
          imageKey: 'rope',
        },
        tActor,
        { db, runTransaction },
      ),
      'permission-denied',
    );
    await expectAppError(
      handleBulkImportProducts(
        {
          products: [
            {
              name: 'حبل',
              category: 'ropes',
              price: 10,
              maxPerOrder: 2,
              stock: 5,
              imageKey: 'rope',
            },
          ],
        },
        tActor,
        { db, runTransaction },
      ),
      'permission-denied',
    );
    await expectAppError(
      handleSetProductActive({ productId: 'p1', active: false }, tActor, { db, runTransaction }),
      'permission-denied',
    );
    await expectAppError(
      handleUpdateOrderStatus({ orderId: 'o1', status: 'preparing' }, tActor, {
        db,
        runTransaction,
      }),
      'permission-denied',
    );
    await expectAppError(
      handleCancelOrder({ orderId: 'o1' }, tActor, { db, runTransaction }),
      'permission-denied',
    );
    await expectAppError(
      handleSetStoreOpen({ storeOpen: true }, tActor, { db, runTransaction }),
      'permission-denied',
    );
  });

  it('enforces idempotency, tampering rejection, atomic rollback on low balance/stock, and cooldown in placeOrder', async () => {
    const { db, runTransaction, state } = harness;

    const team = await handleCreateTeam(
      { name: 'طليعة المرساة', initialBalance: 100 },
      ADMIN_ACTOR,
      { db, runTransaction },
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
      ADMIN_ACTOR,
      { db, runTransaction },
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
      ADMIN_ACTOR,
      { db, runTransaction },
    );

    const caller = teamActor(team.teamId);
    let fakeNow = 1_700_000_000_000;

    // 1. Store closed -> rejected
    await expectAppError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 1 }], idempotencyKey: randomUUID() },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );

    expect(state.settings.get(SETTINGS_ROW_ID)?.catalog_version).toBe(3);
    await handleSetStoreOpen({ storeOpen: true }, ADMIN_ACTOR, { db, runTransaction });

    // 2. Tampering tests rejected before any DB writes
    await expectAppError(
      handlePlaceOrder(
        {
          items: [{ productId: rope.productId, qty: 1, price: 1 }],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectAppError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: -2 }], idempotencyKey: randomUUID() },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectAppError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 1.5 }], idempotencyKey: randomUUID() },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectAppError(
      handlePlaceOrder(
        {
          items: [
            { productId: rope.productId, qty: 1 },
            { productId: rope.productId, qty: 1 },
          ],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectAppError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 1 }], idempotencyKey: 'not-a-uuid' },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'invalid-argument',
    );
    await expectAppError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 4 }], idempotencyKey: randomUUID() },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );

    // 3. Over-balance purchase -> rejected with zero partial mutations
    await expectAppError(
      handlePlaceOrder(
        {
          items: [
            { productId: rope.productId, qty: 3 },
            { productId: hammer.productId, qty: 1 },
          ],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );

    expect(state.inventory.get(rope.productId)?.stock).toBe(5);
    expect(state.inventory.get(hammer.productId)?.stock).toBe(1);

    // 4. Out-of-stock item names the product & touches nothing
    const stockErr = await expectAppError(
      handlePlaceOrder(
        {
          items: [
            { productId: rope.productId, qty: 1 },
            { productId: hammer.productId, qty: 2 },
          ],
          idempotencyKey: randomUUID(),
        },
        caller,
        { db, runTransaction, nowMs: () => fakeNow },
      ),
      'failed-precondition',
    );
    expect(stockErr.message).toContain('مطرقة خشبية');
    expect(state.inventory.get(rope.productId)?.stock).toBe(5);

    // 5. Valid order & idempotency replay
    const key1 = randomUUID();
    const order1 = await handlePlaceOrder(
      {
        items: [
          { productId: rope.productId, qty: 2 },
          { productId: hammer.productId, qty: 1 },
        ],
        idempotencyKey: key1,
      },
      caller,
      { db, runTransaction, nowMs: () => fakeNow },
    );

    expect(order1.replayed).toBe(false);
    expect(order1.total).toBe(85);
    expect(order1.newBalance).toBe(15);
    expect(order1.orderNumber).toMatch(/^ARK-[2-9A-HJ-NP-Z]{5}$/);

    const replay = await handlePlaceOrder(
      {
        items: [
          { productId: rope.productId, qty: 2 },
          { productId: hammer.productId, qty: 1 },
        ],
        idempotencyKey: key1,
      },
      caller,
      { db, runTransaction, nowMs: () => fakeNow + 500 },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.orderId).toBe(order1.orderId);
    expect(replay.newBalance).toBe(15);

    expect(state.orders.size).toBe(1);
    expect(state.inventory.get(rope.productId)?.stock).toBe(3);
    expect(state.inventory.get(hammer.productId)?.stock).toBe(0);

    // 6. Second order with different key inside cooldown fails
    await expectAppError(
      handlePlaceOrder(
        { items: [{ productId: rope.productId, qty: 1 }], idempotencyKey: randomUUID() },
        caller,
        { db, runTransaction, nowMs: () => fakeNow + 1000 },
      ),
      'resource-exhausted',
    );

    fakeNow += ORDER_COOLDOWN_MS + 100;
    await handleAdjustCredit(
      {
        teamId: team.teamId,
        amount: 20,
        reason: 'مهمة العقدة الرباعية',
        type: 'mission_reward',
      },
      ADMIN_ACTOR,
      { db, runTransaction },
    );

    const order2 = await handlePlaceOrder(
      { items: [{ productId: rope.productId, qty: 1 }], idempotencyKey: randomUUID() },
      caller,
      { db, runTransaction, nowMs: () => fakeNow },
    );
    expect(order2.total).toBe(30);
    expect(order2.newBalance).toBe(5);
  });

  it('handles order statuses, single cancelOrder refund+restock, bulk import, and strict ledger == balance reconciliation', async () => {
    const { db, runTransaction, state } = harness;

    const team = await handleCreateTeam(
      { name: 'طليعة الشراع', initialBalance: 150 },
      ADMIN_ACTOR,
      {
        db,
        runTransaction,
      },
    );

    await handleUpdateTeamName({ teamId: team.teamId, name: 'طليعة الشراع المعدل' }, ADMIN_ACTOR, {
      db,
      runTransaction,
    });
    expect(state.teams.get(team.teamId)?.name).toBe('طليعة الشراع المعدل');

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
      ADMIN_ACTOR,
      { db, runTransaction },
    );

    const bulkRes = await handleBulkImportProducts(
      {
        products: [
          {
            name: 'حبل تدريب',
            description: 'وصف',
            category: 'ropes',
            price: 20,
            maxPerOrder: 3,
            stock: 10,
            active: true,
            sortOrder: 5,
            imageKey: 'rope-coiled',
          },
        ],
      },
      ADMIN_ACTOR,
      { db, runTransaction },
    );
    expect(bulkRes.importedCount).toBe(1);

    await handleSetStoreOpen({ storeOpen: true }, ADMIN_ACTOR, { db, runTransaction });

    await handleAdjustCredit(
      {
        teamId: team.teamId,
        amount: 50,
        reason: 'إتمام جسر الكشافة',
        type: 'mission_reward',
      },
      ADMIN_ACTOR,
      { db, runTransaction },
    );
    await handleAdjustCredit(
      {
        teamId: team.teamId,
        amount: -10,
        reason: 'تصحيح إداري',
        type: 'manual_adjustment',
      },
      ADMIN_ACTOR,
      { db, runTransaction },
    );

    await expectAppError(
      handleAdjustCredit(
        {
          teamId: team.teamId,
          amount: -999,
          reason: 'خصم مبالغ فيه',
          type: 'manual_adjustment',
        },
        ADMIN_ACTOR,
        { db, runTransaction },
      ),
      'failed-precondition',
    );

    const caller = teamActor(team.teamId);
    const now = 1_700_000_010_000;

    const orderA = await handlePlaceOrder(
      { items: [{ productId: pole.productId, qty: 2 }], idempotencyKey: randomUUID() },
      caller,
      { db, runTransaction, nowMs: () => now },
    );
    const orderB = await handlePlaceOrder(
      { items: [{ productId: pole.productId, qty: 1 }], idempotencyKey: randomUUID() },
      caller,
      { db, runTransaction, nowMs: () => now + ORDER_COOLDOWN_MS + 500 },
    );

    await expectAppError(
      handleUpdateOrderStatus({ orderId: orderA.orderId, status: 'cancelled' }, ADMIN_ACTOR, {
        db,
        runTransaction,
      }),
      'invalid-argument',
    );

    await handleUpdateOrderStatus({ orderId: orderA.orderId, status: 'preparing' }, ADMIN_ACTOR, {
      db,
      runTransaction,
    });
    const cancel1 = await handleCancelOrder(
      { orderId: orderA.orderId, reason: 'طلب الفريق التعديل' },
      ADMIN_ACTOR,
      { db, runTransaction },
    );
    expect(cancel1.alreadyCancelled).toBe(false);
    expect(cancel1.refundedAmount).toBe(80);

    const cancel2 = await handleCancelOrder({ orderId: orderA.orderId }, ADMIN_ACTOR, {
      db,
      runTransaction,
    });
    expect(cancel2.alreadyCancelled).toBe(true);
    expect(cancel2.refundedAmount).toBe(0);

    await expectAppError(
      handleUpdateOrderStatus({ orderId: orderA.orderId, status: 'delivered' }, ADMIN_ACTOR, {
        db,
        runTransaction,
      }),
      'failed-precondition',
    );

    await handleUpdateOrderStatus({ orderId: orderB.orderId, status: 'delivered' }, ADMIN_ACTOR, {
      db,
      runTransaction,
    });
    await expectAppError(
      handleCancelOrder({ orderId: orderB.orderId }, ADMIN_ACTOR, { db, runTransaction }),
      'failed-precondition',
    );

    expect(state.inventory.get(pole.productId)?.stock).toBe(5);

    const toggleRes = await handleSetProductActive(
      { productId: pole.productId, active: false },
      ADMIN_ACTOR,
      { db, runTransaction },
    );
    expect(toggleRes.active).toBe(false);
    expect(toggleRes.catalogVersion).toBeGreaterThan(1);

    const teamRow = state.teams.get(team.teamId)!;
    const teamLedger = state.ledger.filter((entry) => entry.team_id === team.teamId);
    const ledgerSum = teamLedger.reduce((sum, entry) => sum + entry.amount, 0);

    expect(ledgerSum).toBe(150);
    expect(teamRow.balance).toBe(ledgerSum);
    expect(teamRow.missions_completed).toBe(1);
    expect(teamRow.purchases_completed).toBe(1);

    const nextSettings = await handleSetStoreOpen(
      {
        storeOpen: true,
        leaderboardEnabled: true,
        arkProgressRule: { missionsPerLayer: 1, includePurchases: true },
      },
      ADMIN_ACTOR,
      { db, runTransaction },
    );
    expect(
      computeArkLevel(
        teamRow.missions_completed,
        teamRow.purchases_completed,
        nextSettings.arkProgressRule,
      ),
    ).toBe(2);

    const actions = state.auditLog.map((entry) => entry.action);
    expect(actions).toContain('createTeam');
    expect(actions).toContain('updateTeamName');
    expect(actions).toContain('createProduct');
    expect(actions).toContain('bulkImportProducts');
    expect(actions).toContain('setStoreOpen');
    expect(actions).toContain('adjustCredit');
    expect(actions).toContain('updateOrderStatus');
    expect(actions).toContain('cancelOrder');
    expect(actions).toContain('setProductActive');
  });

  it('signs/verifies session tokens, hashes/verifies passwords, and validates mutation CSRF headers', async () => {
    const token = signSessionToken(ADMIN_ACTOR, 1_000_000);
    expect(verifySessionToken(token, 1_000_500)).toEqual(ADMIN_ACTOR);
    expect(verifySessionToken(`${token}tamper`, 1_000_500)).toBeNull();
    expect(verifySessionToken(token, 1_000_000 + 25 * 60 * 60 * 1000)).toBeNull();

    const pwHash = await hashPassword('StrongPass!2026');
    expect(await verifyPassword('StrongPass!2026', pwHash)).toBe(true);
    expect(await verifyPassword('WrongPass!2026', pwHash)).toBe(false);

    const makeReq = (headers: Record<string, string>) =>
      ({
        get: (name: string) => headers[name.toLowerCase()],
      }) as unknown as Request;

    expect(isMutationCsrfSafe(makeReq({ 'x-requested-with': 'XMLHttpRequest' }))).toBe(true);
    expect(
      isMutationCsrfSafe(
        makeReq({ origin: 'https://rally.example.com', host: 'rally.example.com' }),
      ),
    ).toBe(true);
    expect(
      isMutationCsrfSafe(
        makeReq({ origin: 'https://evil.example.com', host: 'rally.example.com' }),
      ),
    ).toBe(false);
    expect(isMutationCsrfSafe(makeReq({}))).toBe(false);
  });
});
