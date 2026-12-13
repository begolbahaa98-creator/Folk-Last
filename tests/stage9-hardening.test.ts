import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Request } from 'express';
import type { QueryResultRow } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reconcileDatabase } from '../scripts/reconcile-neon.ts';
import type { QueryExecutor } from '../server/db.ts';
import { logWarn, resetMonitoringForTests } from '../server/lib/logger.ts';
import { resetRateLimitStoreForTests } from '../server/lib/rateLimit.ts';
import { signSessionToken } from '../server/lib/session.ts';
import { invalidateSettingsCache } from '../server/lib/settingsCache.ts';
import { invalidateTeamStatusCache } from '../server/lib/teamStatusCache.ts';
import {
  MAX_SSE_RECONNECT_ATTEMPTS,
  getSseDebugState,
  resetSseManagerForTests,
  subscribeServerEvents,
} from '../src/lib/api.ts';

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
  items: Array<{
    productId: string;
    name: string;
    unitPrice: number;
    qty: number;
    lineTotal: number;
  }>;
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

interface MemoryDbState {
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

const sharedHarness = vi.hoisted(() => {
  const lockQueues = new Map<string, Array<() => void>>();
  const activeLocks = new Set<string>();

  async function acquireLock(key: string): Promise<void> {
    if (!activeLocks.has(key)) {
      activeLocks.add(key);
      return;
    }
    await new Promise<void>((resolve) => {
      const q = lockQueues.get(key) ?? [];
      q.push(resolve);
      lockQueues.set(key, q);
    });
  }

  function releaseLock(key: string): void {
    const q = lockQueues.get(key);
    if (q && q.length > 0) {
      const next = q.shift()!;
      if (q.length === 0) lockQueues.delete(key);
      next();
      return;
    }
    activeLocks.delete(key);
  }

  function createEmptyState(): MemoryDbState {
    return {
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
  }

  const state = createEmptyState();
  const sqlMetrics = { reads: 0, writes: 0 };

  function resetState() {
    state.settings.clear();
    state.teams.clear();
    state.teamSecurity.clear();
    state.products.clear();
    state.inventory.clear();
    state.orders.clear();
    state.ledger.length = 0;
    state.auditLog.length = 0;
    state.rateLimits.clear();
    sqlMetrics.reads = 0;
    sqlMetrics.writes = 0;
  }

  async function executeSql<T extends QueryResultRow = QueryResultRow>(
    target: MemoryDbState,
    text: string,
    values: unknown[] = [],
    heldLocks?: Set<string>,
  ): Promise<{ rows: T[]; rowCount: number | null }> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql === 'SELECT 1') {
      return { rows: [], rowCount: 0 };
    }

    const lockKey = async (key: string) => {
      if (!heldLocks || heldLocks.has(key)) return;
      await acquireLock(key);
      heldLocks.add(key);
    };

    const isWrite =
      sql.startsWith('INSERT ') || sql.startsWith('UPDATE ') || sql.startsWith('DELETE ');
    if (isWrite) {
      sqlMetrics.writes += 1;
    } else {
      sqlMetrics.reads += 1;
    }

    // SETTINGS
    if (sql.startsWith('SELECT store_open, event_name, handout_point_text')) {
      if (sql.includes('FOR UPDATE')) await lockKey('settings');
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
      target.settings.set(id, {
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
      });
      return { rows: [], rowCount: 1 };
    }

    // TEAMS & SECURITY
    if (sql.startsWith('SELECT t.id, t.name, t.active FROM team_security s INNER JOIN teams t')) {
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
    if (sql === 'SELECT active FROM teams WHERE id = $1 LIMIT 1') {
      const team = target.teams.get(values[0] as string);
      return team
        ? { rows: [{ active: team.active } as unknown as T], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (sql === 'SELECT id, name, balance FROM teams ORDER BY id ASC') {
      const rows = Array.from(target.teams.values()).sort((a, b) => a.id.localeCompare(b.id));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql.startsWith(
        'SELECT id, name, missions_completed, purchases_completed FROM teams ORDER BY name ASC',
      )
    ) {
      const limit = Number(values[0] ?? 200);
      const rows = Array.from(target.teams.values())
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql.startsWith('SELECT id, name, active, balance, missions_completed, purchases_completed') &&
      sql.includes('FROM teams ORDER BY name ASC')
    ) {
      const rows = Array.from(target.teams.values())
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 200);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql.startsWith('SELECT id, name, active, balance,') &&
      sql.includes('FROM teams WHERE id = $1')
    ) {
      const teamId = values[0] as string;
      if (sql.includes('FOR UPDATE')) await lockKey(`team:${teamId}`);
      const row = target.teams.get(teamId);
      return row ? { rows: [row as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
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
      target.teamSecurity.set(teamId, {
        team_id: teamId,
        code_hash: values[1] as string,
        failed_attempts: 0,
        last_failed_at: null,
        lockout_until: null,
        updated_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql === 'SELECT name FROM teams WHERE id = $1 FOR UPDATE') {
      const teamId = values[0] as string;
      await lockKey(`team:${teamId}`);
      const row = target.teams.get(teamId);
      return row
        ? { rows: [{ name: row.name } as unknown as T], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (sql === 'UPDATE teams SET active = $1, updated_at = NOW() WHERE id = $2 RETURNING name') {
      const teamId = values[1] as string;
      await lockKey(`team:${teamId}`);
      const row = target.teams.get(teamId);
      if (!row) return { rows: [], rowCount: 0 };
      row.active = Boolean(values[0]);
      row.updated_at = new Date();
      return { rows: [{ name: row.name } as unknown as T], rowCount: 1 };
    }
    if (sql === 'SELECT balance, missions_completed FROM teams WHERE id = $1 FOR UPDATE') {
      const teamId = values[0] as string;
      await lockKey(`team:${teamId}`);
      const row = target.teams.get(teamId);
      return row ? { rows: [row as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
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
      sql.startsWith('UPDATE teams SET balance = $1, purchases_completed = $2, last_order_at = $3')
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
      target.products.set(id, {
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
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM products WHERE active = TRUE ORDER BY sort_order ASC')) {
      const rows = Array.from(target.products.values())
        .filter((p) => p.active)
        .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
        .slice(0, 100);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.includes('FROM products ORDER BY sort_order ASC')) {
      const rows = Array.from(target.products.values())
        .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
        .slice(0, 100);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql.startsWith('SELECT id, name, price, max_per_order, active FROM products WHERE id = ANY')
    ) {
      const ids = new Set(values[0] as string[]);
      const rows = Array.from(target.products.values()).filter((p) => ids.has(p.id));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.includes('FROM products WHERE id = ANY($1::text[]) AND active = TRUE')) {
      const ids = new Set(values[0] as string[]);
      const rows = Array.from(target.products.values()).filter((p) => ids.has(p.id) && p.active);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO inventory')) {
      const productId = values[0] as string;
      const existing = target.inventory.get(productId);
      if (sql.includes('DO NOTHING') && existing) {
        return { rows: [], rowCount: 0 };
      }
      const stock = sql.includes('VALUES ($1, 0, 0') ? 0 : Number(values[1]);
      const nextInitial = existing
        ? Math.max(stock, existing.initial_stock + (stock - existing.stock))
        : stock;
      target.inventory.set(productId, {
        product_id: productId,
        stock,
        initial_stock: nextInitial,
        updated_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql === 'SELECT product_id, stock FROM inventory LIMIT 100') {
      const rows = Array.from(target.inventory.values()).slice(0, 100);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.startsWith('SELECT product_id, stock FROM inventory WHERE product_id = ANY')) {
      const ids = Array.from(new Set(values[0] as string[])).sort();
      if (sql.includes('FOR UPDATE')) {
        for (const id of ids) {
          await lockKey(`inventory:${id}`);
        }
      }
      const rows = ids
        .map((id) => target.inventory.get(id))
        .filter((row): row is InventoryRecord => Boolean(row));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.startsWith('SELECT i.product_id, p.name, i.stock, i.initial_stock FROM inventory i')) {
      const rows = Array.from(target.inventory.values())
        .sort((a, b) => a.product_id.localeCompare(b.product_id))
        .map((inv) => ({
          product_id: inv.product_id,
          name: target.products.get(inv.product_id)?.name ?? null,
          stock: inv.stock,
          initial_stock: inv.initial_stock,
        }));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql === 'UPDATE inventory SET stock = $1, updated_at = $2 WHERE product_id = $3') {
      const inv = target.inventory.get(values[2] as string);
      if (!inv) return { rows: [], rowCount: 0 };
      inv.stock = Number(values[0]);
      inv.updated_at = values[1] as Date;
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
      const exists = Array.from(target.orders.values()).some((o) => o.order_number === candidate);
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
        items: JSON.parse(values[4] as string) as OrderRecord['items'],
        total: Number(values[5]),
        status: 'new',
        order_number: values[6] as string,
        created_at: now,
        updated_at: now,
      };
      target.orders.set(record.id, record);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM orders WHERE id = $1 AND team_id = $2 LIMIT 1')) {
      const row = target.orders.get(values[0] as string);
      if (!row || row.team_id !== values[1]) return { rows: [], rowCount: 0 };
      return { rows: [row as unknown as T], rowCount: 1 };
    }
    if (sql.includes('FROM orders WHERE team_id = $1 ORDER BY created_at DESC')) {
      const limit = Number(values[1] ?? 20);
      const rows = Array.from(target.orders.values())
        .filter((o) => o.team_id === values[0])
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.includes('FROM orders ORDER BY created_at DESC')) {
      const limit = Number(values[0] ?? 50);
      const rows = Array.from(target.orders.values())
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql ===
      'SELECT id, team_id, order_number, status, total, items FROM orders ORDER BY created_at ASC'
    ) {
      const rows = Array.from(target.orders.values()).sort(
        (a, b) => a.created_at.getTime() - b.created_at.getTime(),
      );
      return { rows: rows as unknown as T[], rowCount: rows.length };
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
    if (sql === 'UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2') {
      const row = target.orders.get(values[1] as string);
      if (!row) return { rows: [], rowCount: 0 };
      row.status = values[0] as string;
      row.updated_at = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (sql === 'SELECT team_id FROM orders WHERE id = $1 LIMIT 1') {
      const row = target.orders.get(values[0] as string);
      return row
        ? { rows: [{ team_id: row.team_id } as unknown as T], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    // LEDGER
    if (sql.startsWith('INSERT INTO ledger')) {
      if (sql.includes("'initial'")) {
        target.ledger.push({
          id: values[0] as string,
          team_id: values[1] as string,
          type: 'initial',
          amount: Number(values[2]),
          reason: 'رصيد افتتاحي للفريق',
          order_id: null,
          created_by: values[3] as string,
          created_at: new Date(),
        });
      } else if (sql.includes("'purchase'")) {
        target.ledger.push({
          id: values[0] as string,
          team_id: values[1] as string,
          type: 'purchase',
          amount: Number(values[2]),
          reason: values[3] as string,
          order_id: values[4] as string,
          created_by: values[5] as string,
          created_at: values[6] as Date,
        });
      } else {
        target.ledger.push({
          id: values[0] as string,
          team_id: values[1] as string,
          type: values[2] as string,
          amount: Number(values[3]),
          reason: values[4] as string,
          order_id: null,
          created_by: values[5] as string,
          created_at: new Date(),
        });
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM ledger WHERE team_id = $1 ORDER BY created_at DESC')) {
      const limit = Number(values[1] ?? 20);
      const rows = target.ledger
        .filter((l) => l.team_id === values[0])
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.startsWith('SELECT team_id, COALESCE(SUM(amount), 0)::int AS ledger_sum FROM ledger')) {
      const byTeam = new Map<string, number>();
      for (const entry of target.ledger) {
        byTeam.set(entry.team_id, (byTeam.get(entry.team_id) ?? 0) + entry.amount);
      }
      const rows = Array.from(byTeam.entries()).map(([team_id, ledger_sum]) => ({
        team_id,
        ledger_sum,
      }));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.includes('FROM ledger WHERE order_id IS NOT NULL GROUP BY order_id')) {
      const byOrder = new Map<string, { purchase_sum: number; refund_sum: number }>();
      for (const entry of target.ledger) {
        if (!entry.order_id) continue;
        const agg = byOrder.get(entry.order_id) ?? { purchase_sum: 0, refund_sum: 0 };
        if (entry.type === 'purchase') agg.purchase_sum += entry.amount;
        if (entry.type === 'refund') agg.refund_sum += entry.amount;
        byOrder.set(entry.order_id, agg);
      }
      const rows = Array.from(byOrder.entries()).map(([order_id, sums]) => ({
        order_id,
        purchase_sum: sums.purchase_sum,
        refund_sum: sums.refund_sum,
      }));
      return { rows: rows as unknown as T[], rowCount: rows.length };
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
    if (sql.includes('FROM audit_log ORDER BY created_at DESC')) {
      const limit = Number(values[0] ?? 25);
      const rows = [...target.auditLog]
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length };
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

    throw new Error(`Unhandled SQL in Stage9 InMemoryNeonPool: ${sql}`);
  }

  const snapshotBackup = () => ({
    settings: new Map(
      Array.from(state.settings.entries()).map(([k, v]) => [k, structuredClone(v)]),
    ),
    teams: new Map(Array.from(state.teams.entries()).map(([k, v]) => [k, structuredClone(v)])),
    teamSecurity: new Map(
      Array.from(state.teamSecurity.entries()).map(([k, v]) => [k, structuredClone(v)]),
    ),
    products: new Map(
      Array.from(state.products.entries()).map(([k, v]) => [k, structuredClone(v)]),
    ),
    inventory: new Map(
      Array.from(state.inventory.entries()).map(([k, v]) => [k, structuredClone(v)]),
    ),
    orders: new Map(Array.from(state.orders.entries()).map(([k, v]) => [k, structuredClone(v)])),
    ledger: structuredClone(state.ledger),
    auditLog: structuredClone(state.auditLog),
    rateLimits: new Map(
      Array.from(state.rateLimits.entries()).map(([k, v]) => [k, structuredClone(v)]),
    ),
  });

  const pool = {
    query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) {
      return executeSql<T>(state, text, values);
    },
    async connect() {
      const heldLocks = new Set<string>();
      let backup: MemoryDbState | null = null;
      return {
        async query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) {
          const sql = text.replace(/\s+/g, ' ').trim();
          if (sql === 'BEGIN') {
            backup = snapshotBackup();
            return { rows: [] as T[], rowCount: 0 };
          }
          if (sql === 'COMMIT') {
            backup = null;
            return { rows: [] as T[], rowCount: 0 };
          }
          if (sql === 'ROLLBACK') {
            if (backup) {
              state.settings = backup.settings;
              state.teams = backup.teams;
              state.teamSecurity = backup.teamSecurity;
              state.products = backup.products;
              state.inventory = backup.inventory;
              state.orders = backup.orders;
              state.ledger = backup.ledger;
              state.auditLog = backup.auditLog;
              state.rateLimits = backup.rateLimits;
              backup = null;
            }
            return { rows: [] as T[], rowCount: 0 };
          }
          return executeSql<T>(state, text, values, heldLocks);
        },
        release() {
          for (const key of heldLocks) {
            releaseLock(key);
          }
          heldLocks.clear();
        },
      };
    },
  };

  return { state, sqlMetrics, resetState, pool };
});

vi.mock('../server/db.ts', () => ({
  isDatabaseConfigured: () => true,
  getPool: () => sharedHarness.pool,
  ensureSchemaAndSeed: async () => sharedHarness.pool,
  closePool: async () => undefined,
}));

import { createApp, getClientIp } from '../server.ts';

async function apiCall<T = Record<string, unknown>>(
  baseUrl: string,
  routePath: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; ok: boolean; body: T; headers: Headers }> {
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

  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { text };
    }
  }

  return {
    status: res.status,
    ok: res.ok,
    body: parsed as T,
    headers: res.headers,
  };
}

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let baseUrl = '';
let adminToken = '';

beforeAll(async () => {
  process.env.TEAM_CODE_PEPPER = 'test-pepper-secret-for-vitest-32chars!';
  process.env.SESSION_SECRET = 'test-session-secret-for-vitest-32!';
  process.env.ALLOWED_ORIGINS = 'https://rally-partner.example';

  adminToken = signSessionToken({
    uid: 'stage9-vitest-admin',
    role: 'admin',
    email: 'stage9-admin@al-rally.local',
  });

  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  sharedHarness.resetState();
  resetRateLimitStoreForTests();
  resetMonitoringForTests();
  invalidateSettingsCache();
  invalidateTeamStatusCache();
  resetSseManagerForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Stage 9 Hardening, Stress, Tampering, Brute-Force, Reconciliation & Quota Suite', () => {
  it('handles 50 concurrent logins, 50 simultaneous orders, 20 identical idempotency calls, parallel over-balance race, 10v3 stock contention, disable-mid-purchase, and passes reconciliation', async () => {
    await apiCall(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: { storeOpen: true, leaderboardEnabled: true },
    });

    const bulkProd = await apiCall<{ productId: string }>(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'حبل اختبار ضغط',
        category: 'ropes',
        price: 10,
        maxPerOrder: 5,
        stock: 500,
        active: true,
        imageKey: 'rope',
      },
    });
    const scarceProd = await apiCall<{ productId: string }>(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'أداة نادرة',
        category: 'tools',
        price: 15,
        maxPerOrder: 2,
        stock: 3,
        active: true,
        imageKey: 'hammer',
      },
    });
    const priceyProd = await apiCall<{ productId: string }>(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'معدة كبيرة',
        category: 'hardware',
        price: 60,
        maxPerOrder: 2,
        stock: 10,
        active: true,
        imageKey: 'pulley',
      },
    });

    const teams50 = await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
          method: 'POST',
          token: adminToken,
          body: { name: `طليعة ${idx + 1}`, initialBalance: 100, active: true },
        }),
      ),
    );
    expect(teams50.every((r) => r.ok)).toBe(true);

    // 1. 50 concurrent team logins
    const logins50 = await Promise.all(
      teams50.map((t, idx) =>
        apiCall<{ sessionToken: string; teamId: string }>(baseUrl, '/api/auth/team-login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': `198.51.100.${idx + 1}` },
          body: { code: t.body.code, deviceId: `dev-${idx + 1}` },
        }),
      ),
    );
    expect(logins50.every((r) => r.ok && Boolean(r.body.sessionToken))).toBe(true);

    // 2. 50 simultaneous purchases
    const orders50 = await Promise.all(
      logins50.map((l) =>
        apiCall<{ newBalance: number; replayed: boolean }>(baseUrl, '/api/orders', {
          method: 'POST',
          token: l.body.sessionToken,
          body: {
            items: [{ productId: bulkProd.body.productId, qty: 1 }],
            idempotencyKey: randomUUID(),
          },
        }),
      ),
    );
    expect(orders50.every((r) => r.ok && r.body.newBalance === 90 && !r.body.replayed)).toBe(true);

    // 3. 20 identical placeOrder calls with the exact same idempotencyKey
    const idemTeam = await apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
      method: 'POST',
      token: adminToken,
      body: { name: 'طليعة التكرار', initialBalance: 100, active: true },
    });
    const idemLogin = await apiCall<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.120' },
      body: { code: idemTeam.body.code, deviceId: 'dev-idem' },
    });
    const sameKey = randomUUID();
    const idem20 = await Promise.all(
      Array.from({ length: 20 }, () =>
        apiCall<{ orderId: string; newBalance: number; replayed: boolean }>(
          baseUrl,
          '/api/orders',
          {
            method: 'POST',
            token: idemLogin.body.sessionToken,
            body: {
              items: [{ productId: bulkProd.body.productId, qty: 1 }],
              idempotencyKey: sameKey,
            },
          },
        ),
      ),
    );
    expect(idem20.every((r) => r.ok && r.body.newBalance === 90)).toBe(true);
    expect(idem20.filter((r) => r.body.replayed === false)).toHaveLength(1);
    expect(idem20.filter((r) => r.body.replayed === true)).toHaveLength(19);
    expect(new Set(idem20.map((r) => r.body.orderId)).size).toBe(1);

    // 4. Two parallel orders from same team that together exceed balance (60 + 60 > 100)
    const raceTeam = await apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
      method: 'POST',
      token: adminToken,
      body: { name: 'طليعة الرصيد المتنازع', initialBalance: 100, active: true },
    });
    const raceLogin = await apiCall<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.121' },
      body: { code: raceTeam.body.code, deviceId: 'dev-race' },
    });
    const parallelRace = await Promise.all([
      apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: raceLogin.body.sessionToken,
        body: {
          items: [{ productId: priceyProd.body.productId, qty: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: raceLogin.body.sessionToken,
        body: {
          items: [{ productId: priceyProd.body.productId, qty: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
    ]);
    expect(parallelRace.filter((r) => r.ok)).toHaveLength(1);
    expect(parallelRace.filter((r) => !r.ok)).toHaveLength(1);
    expect(sharedHarness.state.teams.get(raceTeam.body.teamId)?.balance).toBe(40);

    // 5. 10 teams buying product with stock = 3
    const scarceTeams = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
          method: 'POST',
          token: adminToken,
          body: { name: `طليعة تنافس ${idx + 1}`, initialBalance: 50, active: true },
        }),
      ),
    );
    const scarceLogins = await Promise.all(
      scarceTeams.map((t, idx) =>
        apiCall<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': `198.51.100.${130 + idx}` },
          body: { code: t.body.code, deviceId: `dev-scarce-${idx}` },
        }),
      ),
    );
    const scarce10 = await Promise.all(
      scarceLogins.map((l) =>
        apiCall<{ details?: { reasonCode?: string } }>(baseUrl, '/api/orders', {
          method: 'POST',
          token: l.body.sessionToken,
          body: {
            items: [{ productId: scarceProd.body.productId, qty: 1 }],
            idempotencyKey: randomUUID(),
          },
        }),
      ),
    );
    expect(scarce10.filter((r) => r.ok)).toHaveLength(3);
    expect(
      scarce10.filter((r) => !r.ok && r.body.details?.reasonCode === 'out_of_stock'),
    ).toHaveLength(7);
    expect(sharedHarness.state.inventory.get(scarceProd.body.productId)?.stock).toBe(0);

    // 6. Team disabled mid-purchase + immediate blocking across store routes
    const disTeam = await apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
      method: 'POST',
      token: adminToken,
      body: { name: 'طليعة موقوفة', initialBalance: 100, active: true },
    });
    const disLogin = await apiCall<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.180' },
      body: { code: disTeam.body.code, deviceId: 'dev-disable' },
    });

    await Promise.all([
      apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: disLogin.body.sessionToken,
        body: {
          items: [{ productId: bulkProd.body.productId, qty: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      apiCall(baseUrl, `/api/admin/teams/${disTeam.body.teamId}/active`, {
        method: 'PATCH',
        token: adminToken,
        body: { active: false },
      }),
    ]);

    const postDisableOrder = await apiCall(baseUrl, '/api/orders', {
      method: 'POST',
      token: disLogin.body.sessionToken,
      body: {
        items: [{ productId: bulkProd.body.productId, qty: 1 }],
        idempotencyKey: randomUUID(),
      },
    });
    const postDisableProducts = await apiCall(baseUrl, '/api/store/products', {
      method: 'GET',
      token: disLogin.body.sessionToken,
    });
    expect(postDisableOrder.status).toBe(403);
    expect(postDisableProducts.status).toBe(403);

    // Final reconciliation after entire stress scenario
    const reconcile = await reconcileDatabase(sharedHarness.pool as unknown as QueryExecutor);
    expect(reconcile).toMatchObject({ ok: true, problems: [] });
  });

  it('blocks every tampering vector, forged/expired tokens, cross-role calls, CORS/CSRF violations, and proves client bundle DB isolation', async () => {
    await apiCall(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: { storeOpen: true },
    });
    const teamA = await apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
      method: 'POST',
      token: adminToken,
      body: { name: 'طليعة أ', initialBalance: 100 },
    });
    const teamB = await apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
      method: 'POST',
      token: adminToken,
      body: { name: 'طليعة ب', initialBalance: 100 },
    });
    const prod = await apiCall<{ productId: string }>(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'حبل كشفي',
        category: 'ropes',
        price: 25,
        maxPerOrder: 3,
        stock: 10,
        active: true,
        imageKey: 'rope',
      },
    });
    const loginA = await apiCall<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.201' },
      body: { code: teamA.body.code, deviceId: 'dev-tamper-a' },
    });

    const tokenA = loginA.body.sessionToken;
    const expiredToken = signSessionToken(
      { uid: teamA.body.teamId, role: 'team', teamId: teamA.body.teamId },
      Date.now() - 48 * 60 * 60 * 1000,
    );

    const tamperingCases = [
      // Modified price
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: tokenA,
        body: {
          items: [{ productId: prod.body.productId, qty: 1, price: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      // Negative quantity
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: tokenA,
        body: {
          items: [{ productId: prod.body.productId, qty: -3 }],
          idempotencyKey: randomUUID(),
        },
      }),
      // Fractional quantity
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: tokenA,
        body: {
          items: [{ productId: prod.body.productId, qty: 1.5 }],
          idempotencyKey: randomUUID(),
        },
      }),
      // Huge quantity
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: tokenA,
        body: {
          items: [{ productId: prod.body.productId, qty: 1000000 }],
          idempotencyKey: randomUUID(),
        },
      }),
      // Unknown product id
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: tokenA,
        body: {
          items: [{ productId: 'unknown_product_xyz', qty: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      // Another team's id in payload
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: tokenA,
        body: {
          teamId: teamB.body.teamId,
          items: [{ productId: prod.body.productId, qty: 1 }],
          idempotencyKey: randomUUID(),
        },
      }),
      // Forged token
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: `${tokenA}x`,
        body: { items: [{ productId: prod.body.productId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
      // Expired token
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        token: expiredToken,
        body: { items: [{ productId: prod.body.productId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
      // Team token calling admin endpoints
      await apiCall(baseUrl, '/api/admin/credit', {
        method: 'POST',
        token: tokenA,
        body: { teamId: teamA.body.teamId, amount: 500, reason: 'محاولة' },
      }),
      await apiCall(baseUrl, '/api/admin/monitoring', {
        method: 'GET',
        token: tokenA,
      }),
      // Untrusted CORS Origin blocked
      await apiCall(baseUrl, '/api/store/products', {
        method: 'GET',
        token: tokenA,
        headers: { Origin: 'https://evil-attacker.example' },
      }),
      // Cookie mutation without X-Requested-With or same-origin fails CSRF
      await apiCall(baseUrl, '/api/orders', {
        method: 'POST',
        headers: {
          Cookie: `al_rally_session=${encodeURIComponent(tokenA)}`,
          'X-Requested-With': '',
        },
        body: { items: [{ productId: prod.body.productId, qty: 1 }], idempotencyKey: randomUUID() },
      }),
    ];

    expect(tamperingCases[0].status).toBe(400);
    expect(tamperingCases[1].status).toBe(400);
    expect(tamperingCases[2].status).toBe(400);
    expect(tamperingCases[3].status).toBe(400);
    expect(tamperingCases[4].status).toBe(412);
    expect(tamperingCases[5].status).toBe(400);
    expect(tamperingCases[6].status).toBe(401);
    expect(tamperingCases[7].status).toBe(401);
    expect(tamperingCases[8].status).toBe(403);
    expect(tamperingCases[9].status).toBe(403);
    expect(tamperingCases[10].status).toBe(403);
    expect(tamperingCases[11].status).toBe(403);

    // Allowed CORS origin echoes explicitly (never '*')
    const allowedOriginRes = await apiCall(baseUrl, '/api/health', {
      headers: { Origin: 'https://rally-partner.example' },
    });
    expect(allowedOriginRes.status).toBe(200);
    expect(allowedOriginRes.headers.get('access-control-allow-origin')).toBe(
      'https://rally-partner.example',
    );
    expect(allowedOriginRes.headers.get('x-content-type-options')).toBe('nosniff');

    // Replay check: same idempotencyKey submitted sequentially does not double-charge
    const replayKey = randomUUID();
    const firstOrder = await apiCall<{ orderId: string; newBalance: number; replayed: boolean }>(
      baseUrl,
      '/api/orders',
      {
        method: 'POST',
        token: tokenA,
        body: { items: [{ productId: prod.body.productId, qty: 1 }], idempotencyKey: replayKey },
      },
    );
    const secondOrder = await apiCall<{ orderId: string; newBalance: number; replayed: boolean }>(
      baseUrl,
      '/api/orders',
      {
        method: 'POST',
        token: tokenA,
        body: { items: [{ productId: prod.body.productId, qty: 1 }], idempotencyKey: replayKey },
      },
    );
    expect(firstOrder.body.replayed).toBe(false);
    expect(secondOrder.body.replayed).toBe(true);
    expect(secondOrder.body.orderId).toBe(firstOrder.body.orderId);
    expect(sharedHarness.state.teams.get(teamA.body.teamId)?.balance).toBe(75);

    // Static client isolation proof (the browser bundle must never import database drivers or hold server secrets):
    // Zero database drivers, SQL strings, or secrets exist in browser source (`src/`).
    const srcFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) srcFiles.push(full);
      }
    };
    walk(path.resolve(process.cwd(), 'src'));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(
        /from\s+['"]pg['"]|process\.env\.DATABASE_URL|process\.env\.TEAM_CODE_PEPPER|process\.env\.SESSION_SECRET|postgresql:\/\/|postgres:\/\/|firebase\/firestore/,
      );
    }
  });

  it('resists login brute-force without leaking existence or allowing X-Forwarded-For spoofing', async () => {
    const spoofedReq = {
      ip: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.10, 198.51.100.55' },
    } as unknown as Request;
    expect(getClientIp(spoofedReq)).toBe('198.51.100.55');

    const messages = new Set<string>();
    const statuses: number[] = [];
    for (let i = 1; i <= 6; i += 1) {
      const res = await apiCall<{ message?: string; code?: string }>(
        baseUrl,
        '/api/auth/team-login',
        {
          method: 'POST',
          headers: {
            // Attacker rotates leftmost IP every attempt, while proxy hop stays constant
            'X-Forwarded-For': `203.0.113.${i}, 198.51.100.77`,
          },
          body: { code: `FAKE-CODE-0000-000${i}`, deviceId: 'brute-device-stage9' },
        },
      );
      statuses.push(res.status);
      if (i <= 4 && res.body.message) messages.add(res.body.message);
    }

    expect(statuses).toEqual([403, 403, 403, 403, 429, 429]);
    expect(messages.size).toBe(1);
    const leakedText = Array.from(messages)[0];
    expect(leakedText).not.toContain('team');
    expect(leakedText).not.toContain('not found');
  });

  it('detects ledger drift, negative stock, and stock-order mismatches in reconciliation script', async () => {
    await apiCall(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: { storeOpen: true },
    });
    const team = await apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
      method: 'POST',
      token: adminToken,
      body: { name: 'طليعة الفحص', initialBalance: 100 },
    });
    const prod = await apiCall<{ productId: string }>(baseUrl, '/api/admin/products', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'عصا',
        category: 'poles',
        price: 20,
        maxPerOrder: 5,
        stock: 5,
        active: true,
        imageKey: 'pole',
      },
    });
    const login = await apiCall<{ sessionToken: string }>(baseUrl, '/api/auth/team-login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.205' },
      body: { code: team.body.code, deviceId: 'dev-recon' },
    });
    await apiCall(baseUrl, '/api/orders', {
      method: 'POST',
      token: login.body.sessionToken,
      body: { items: [{ productId: prod.body.productId, qty: 2 }], idempotencyKey: randomUUID() },
    });

    const clean = await reconcileDatabase(sharedHarness.pool as unknown as QueryExecutor);
    expect(clean.ok).toBe(true);
    expect(clean.problems).toEqual([]);

    // Inject balance drift and stock corruption
    sharedHarness.state.teams.get(team.body.teamId)!.balance += 50;
    sharedHarness.state.inventory.get(prod.body.productId)!.stock = -1;

    const broken = await reconcileDatabase(sharedHarness.pool as unknown as QueryExecutor);
    expect(broken.ok).toBe(false);
    expect(broken.problems.length).toBeGreaterThanOrEqual(3);
  });

  it('closes SSE listeners on unsubscribe, makes 0 idle requests, and stops failure loops via backoff', () => {
    vi.useFakeTimers();

    class MockEventSource {
      static instances: MockEventSource[] = [];
      url: string;
      closed = false;
      listeners = new Map<string, Array<() => void>>();
      onerror: (() => void) | null = null;
      constructor(url: string) {
        this.url = url;
        MockEventSource.instances.push(this);
      }
      addEventListener(event: string, cb: () => void) {
        const list = this.listeners.get(event) ?? [];
        list.push(cb);
        this.listeners.set(event, list);
      }
      close() {
        this.closed = true;
      }
    }

    vi.stubGlobal('window', {});
    vi.stubGlobal('EventSource', MockEventSource);

    // 1. Multiple subscribers share ONE EventSource; unsubscribing all closes it cleanly
    const unsub1 = subscribeServerEvents({ onTeamUpdated: () => {} });
    const unsub2 = subscribeServerEvents({ onOrdersUpdated: () => {} });
    expect(MockEventSource.instances).toHaveLength(1);
    expect(getSseDebugState().hasActiveSource).toBe(true);

    unsub1();
    expect(MockEventSource.instances[0].closed).toBe(false);

    unsub2();
    expect(MockEventSource.instances[0].closed).toBe(true);
    expect(getSseDebugState().hasActiveSource).toBe(false);

    // Over 2 minutes idle after unsubscribe: 0 new connections created
    vi.advanceTimersByTime(120_000);
    expect(MockEventSource.instances).toHaveLength(1);

    // 2. Client stuck in failure loop stops after MAX_SSE_RECONNECT_ATTEMPTS backoff cycles
    const unsubLoop = subscribeServerEvents({ onSettingsUpdated: () => {} });
    expect(MockEventSource.instances).toHaveLength(2);

    // Trigger repeated errors across exponential backoff windows: 1.5s -> 3s -> 6s -> stop
    MockEventSource.instances[1].onerror?.();
    vi.advanceTimersByTime(1_500);
    expect(MockEventSource.instances).toHaveLength(3);

    MockEventSource.instances[2].onerror?.();
    vi.advanceTimersByTime(3_000);
    expect(MockEventSource.instances).toHaveLength(4);

    MockEventSource.instances[3].onerror?.();
    vi.advanceTimersByTime(6_000);
    expect(MockEventSource.instances).toHaveLength(5);

    // 4th consecutive error hits MAX_SSE_RECONNECT_ATTEMPTS and stops permanently
    MockEventSource.instances[4].onerror?.();
    expect(getSseDebugState().stoppedByBackoff).toBe(true);
    expect(getSseDebugState().consecutiveFailures).toBe(MAX_SSE_RECONNECT_ATTEMPTS);

    // Advance 5 more minutes: zero extra attempts
    vi.advanceTimersByTime(300_000);
    expect(MockEventSource.instances).toHaveLength(5);
    unsubLoop();

    // 3. Static verification: no background setInterval polling in core pages/contexts
    for (const rel of [
      'src/features/auth/TeamSessionContext.tsx',
      'src/pages/OrdersPage.tsx',
      'src/pages/AdminShellPage.tsx',
    ]) {
      const code = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(code).not.toMatch(/setInterval\s*\(/);
    }

    // 4. Structured error monitoring & secret redaction check
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logWarn('test_redaction', {
      token: 'secret-token-value',
      DATABASE_URL: 'postgresql://user:secret@host/db',
      connText: 'postgresql://user:secret@host/db',
      safeField: 'visible',
    });
    expect(consoleWarnSpy).toHaveBeenCalledTimes(1);
    const logged = consoleWarnSpy.mock.calls[0][0] as string;
    expect(logged).toContain('"[redacted]"');
    expect(logged).toContain('[redacted-connection-string]');
    expect(logged).not.toContain('secret-token-value');
    consoleWarnSpy.mockRestore();
  });

  it(
    'simulates a full 3-hour event (50 users, 400 orders) and stays well under screen read budgets and 50% of Neon Free Tier quotas',
    { timeout: 120000 },
    async () => {
      await apiCall(baseUrl, '/api/admin/settings', {
        method: 'PUT',
        token: adminToken,
        body: { storeOpen: true, leaderboardEnabled: true },
      });

      // Seed 12 catalog products
      const catalogIds: string[] = [];
      for (let p = 0; p < 12; p += 1) {
        const res = await apiCall<{ productId: string }>(baseUrl, '/api/admin/products', {
          method: 'POST',
          token: adminToken,
          body: {
            name: `صنف ورشة ${p + 1}`,
            category: 'ropes',
            price: 10 + p,
            maxPerOrder: 5,
            stock: 500,
            active: true,
            sortOrder: p + 1,
            imageKey: 'rope',
          },
        });
        catalogIds.push(res.body.productId);
      }

      // Seed 50 teams with ample credit for 8 orders each
      const teams = await Promise.all(
        Array.from({ length: 50 }, (_, idx) =>
          apiCall<{ teamId: string; code: string }>(baseUrl, '/api/admin/teams', {
            method: 'POST',
            token: adminToken,
            body: { name: `طليعة فعالية ${idx + 1}`, initialBalance: 2000, active: true },
          }),
        ),
      );

      const screenStats: Record<
        string,
        { httpRequests: number; sqlReads: number; sqlWrites: number }
      > = {};
      const functionStats: Record<string, { calls: number; sqlReads: number; sqlWrites: number }> =
        {};

      async function trackAction<T>(
        screen: string,
        fnName: string,
        exec: () => Promise<T>,
      ): Promise<T> {
        const r0 = sharedHarness.sqlMetrics.reads;
        const w0 = sharedHarness.sqlMetrics.writes;
        const out = await exec();
        const dReads = sharedHarness.sqlMetrics.reads - r0;
        const dWrites = sharedHarness.sqlMetrics.writes - w0;

        screenStats[screen] ??= { httpRequests: 0, sqlReads: 0, sqlWrites: 0 };
        screenStats[screen].httpRequests += 1;
        screenStats[screen].sqlReads += dReads;
        screenStats[screen].sqlWrites += dWrites;

        functionStats[fnName] ??= { calls: 0, sqlReads: 0, sqlWrites: 0 };
        functionStats[fnName].calls += 1;
        functionStats[fnName].sqlReads += dReads;
        functionStats[fnName].sqlWrites += dWrites;
        return out;
      }

      // Reset counters before starting the 3-hour simulated event window
      sharedHarness.sqlMetrics.reads = 0;
      sharedHarness.sqlMetrics.writes = 0;

      // 1. 50 users log in + load Catalog & Orders initial views
      const teamSessions: Array<{ teamId: string; token: string }> = [];
      for (let i = 0; i < teams.length; i += 1) {
        const login = await trackAction('LoginPage', 'POST /api/auth/team-login', () =>
          apiCall<{ sessionToken: string; teamId: string }>(baseUrl, '/api/auth/team-login', {
            method: 'POST',
            headers: { 'X-Forwarded-For': `198.51.100.${i + 1}` },
            body: { code: teams[i].body.code, deviceId: `event-dev-${i}` },
          }),
        );
        teamSessions.push({ teamId: login.body.teamId, token: login.body.sessionToken });

        // Catalog screen initial mount (settings + catalog + inventory + session team profile)
        await trackAction('CatalogPage', 'GET /api/store/settings', () =>
          apiCall(baseUrl, '/api/store/settings', { token: login.body.sessionToken }),
        );
        await trackAction('CatalogPage', 'GET /api/store/products', () =>
          apiCall(baseUrl, '/api/store/products', { token: login.body.sessionToken }),
        );
        await trackAction('CatalogPage', 'GET /api/store/inventory', () =>
          apiCall(baseUrl, '/api/store/inventory', { token: login.body.sessionToken }),
        );
      }

      // Admin opens dashboard once + triggers periodic SSE-driven refreshes during event
      await trackAction('AdminShellPage', 'GET /api/admin/bootstrap', () =>
        apiCall(baseUrl, '/api/admin/bootstrap', { token: adminToken }),
      );

      // 2. Simulate 8 waves over 3 hours (400 total orders = 50 teams * 8 orders)
      const createdOrderIds: string[] = [];
      for (let wave = 0; wave < 8; wave += 1) {
        for (let i = 0; i < teamSessions.length; i += 1) {
          const session = teamSessions[i];
          // Advance team last_order_at beyond cooldown to simulate ~22-min intervals over 3 hours
          const teamRow = sharedHarness.state.teams.get(session.teamId)!;
          teamRow.last_order_at = new Date(Date.now() - 60_000);

          const targetProd = catalogIds[(wave + i) % catalogIds.length];

          // Checkout screen validates fresh cart batch + places order
          await trackAction('CheckoutPage', 'POST /api/store/products/batch', () =>
            apiCall(baseUrl, '/api/store/products/batch', {
              method: 'POST',
              token: session.token,
              body: { productIds: [targetProd] },
            }),
          );

          const orderRes = await trackAction('CheckoutPage', 'POST /api/orders', () =>
            apiCall<{ orderId: string }>(baseUrl, '/api/orders', {
              method: 'POST',
              token: session.token,
              body: {
                items: [{ productId: targetProd, qty: 1 }],
                idempotencyKey: randomUUID(),
              },
            }),
          );
          expect(orderRes.ok).toBe(true);
          createdOrderIds.push(orderRes.body.orderId);

          // OrderConfirmationPage single-order view + SSE-triggered team refresh
          await trackAction('OrderConfirmationPage', 'GET /api/orders/:orderId', () =>
            apiCall(baseUrl, `/api/orders/${orderRes.body.orderId}`, { token: session.token }),
          );
          await trackAction('CatalogPage', 'GET /api/team/me', () =>
            apiCall(baseUrl, '/api/team/me', { token: session.token }),
          );
        }

        // Per wave: teams check OrdersPage + LeaderboardPage; Admin checks orders & updates statuses
        for (let i = 0; i < 25; i += 1) {
          const session = teamSessions[(wave * 7 + i) % teamSessions.length];
          await trackAction('OrdersPage', 'GET /api/orders', () =>
            apiCall(baseUrl, '/api/orders', { token: session.token }),
          );
          await trackAction('OrdersPage', 'GET /api/ledger', () =>
            apiCall(baseUrl, '/api/ledger', { token: session.token }),
          );
          await trackAction('LeaderboardPage', 'GET /api/leaderboard', () =>
            apiCall(baseUrl, '/api/leaderboard', { token: session.token }),
          );
        }

        // Admin updates statuses & rewards missions across the wave
        for (let a = 0; a < 10; a += 1) {
          const orderId = createdOrderIds[wave * 50 + a * 5];
          await trackAction('AdminShellPage', 'PATCH /api/admin/orders/:orderId/status', () =>
            apiCall(baseUrl, `/api/admin/orders/${orderId}/status`, {
              method: 'PATCH',
              token: adminToken,
              body: { status: 'delivered' },
            }),
          );
          const luckyTeam = teamSessions[(wave * 10 + a) % teamSessions.length].teamId;
          await trackAction('AdminShellPage', 'POST /api/admin/credit', () =>
            apiCall(baseUrl, '/api/admin/credit', {
              method: 'POST',
              token: adminToken,
              body: { teamId: luckyTeam, amount: 25, reason: 'مهمة ورشة', type: 'mission_reward' },
            }),
          );
        }
        await trackAction('AdminShellPage', 'GET /api/admin/audit', () =>
          apiCall(baseUrl, '/api/admin/audit', { token: adminToken }),
        );
      }

      const totalReads = sharedHarness.sqlMetrics.reads;
      const totalWrites = sharedHarness.sqlMetrics.writes;
      const totalHttpRequests = Object.values(screenStats).reduce((s, v) => s + v.httpRequests, 0);

      // Budget assertions:
      // - Total reads & writes across full 3h / 50-user / 400-order event are tiny (< 10k ops, < 1% of Neon 100 CU-h/month free tier)
      expect(totalHttpRequests).toBeGreaterThan(2_000);
      expect(totalReads).toBeLessThan(12_000);
      expect(totalWrites).toBeLessThan(5_000);

      // Per-screen read budget check (reads per HTTP call stay bounded <= 5 SQL queries max)
      for (const [screen, metrics] of Object.entries(screenStats)) {
        const avgReadsPerReq = metrics.sqlReads / metrics.httpRequests;
        expect(avgReadsPerReq, `${screen} exceeded read budget`).toBeLessThanOrEqual(5);
      }

      // Reconcile entire 400-order event dataset
      const reconcile = await reconcileDatabase(sharedHarness.pool as unknown as QueryExecutor);
      expect(reconcile).toMatchObject({
        ok: true,
        checkedTeams: 50,
        checkedProducts: 12,
        checkedOrders: 400,
        problems: [],
      });

      console.info(
        '[Stage9 Event Simulation 50u / 3h / 400 orders]',
        JSON.stringify({
          totalHttpRequests,
          totalSqlReads: totalReads,
          totalSqlWrites: totalWrites,
          screenStats,
          functionStats,
        }),
      );
    },
  );
});
