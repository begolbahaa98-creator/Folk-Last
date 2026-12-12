import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { QueryResultRow } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reconcileDatabase } from '../scripts/reconcile-neon.ts';
import { resetProductionDatabase } from '../scripts/reset-production-neon.ts';
import { SETTINGS_ROW_ID } from '../server/constants.ts';
import type { QueryExecutor } from '../server/db.ts';
import {
  handleCancelOrder,
  handleCreateTeam,
  handleDeleteTeam,
  handleSetStoreOpen,
  handleUpdateOrderStatus,
  handleUpsertProduct,
} from '../server/handlers/admin.ts';
import { handlePlaceOrder, type TransactionRunner } from '../server/handlers/orders.ts';
import { getSessionSecret, signSessionToken } from '../server/lib/session.ts';
import { invalidateSettingsCache } from '../server/lib/settingsCache.ts';
import { invalidateTeamStatusCache } from '../server/lib/teamStatusCache.ts';
import type { SessionActor } from '../server/lib/validators.ts';
import { SEED_PRODUCTS_DATA } from '../src/data/seedCatalog.ts';
import {
  buildFullPaperBackupCsv,
  buildOrdersBackupCsv,
  buildTeamsBackupCsv,
  parseBackupCsvRows,
  sanitizeCsvCell,
  type AdminFullExportPayload,
} from '../src/features/admin/adminExport.ts';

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

interface AdminRecord {
  id: string;
  email: string;
  password_hash: string;
  created_at: Date;
}

interface MemoryDbState {
  admins: Map<string, AdminRecord>;
  settings: Map<string, SettingsRecord>;
  teams: Map<string, TeamRecord>;
  teamSecurity: Map<string, TeamSecurityRecord>;
  products: Map<string, ProductRecord>;
  inventory: Map<string, InventoryRecord>;
  orders: Map<string, OrderRecord>;
  ledger: LedgerRecord[];
  auditLog: AuditRecord[];
  rateLimits: Map<string, { id: string }>;
}

const stage10Harness = vi.hoisted(() => {
  const state: MemoryDbState = {
    admins: new Map(),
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

  function resetState() {
    state.admins.clear();
    state.settings.clear();
    state.teams.clear();
    state.teamSecurity.clear();
    state.products.clear();
    state.inventory.clear();
    state.orders.clear();
    state.ledger.length = 0;
    state.auditLog.length = 0;
    state.rateLimits.clear();
  }

  async function executeSql<T extends QueryResultRow = QueryResultRow>(
    target: MemoryDbState,
    text: string,
    values: unknown[] = [],
  ): Promise<{ rows: T[]; rowCount: number | null }> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql === 'SELECT 1') {
      return { rows: [], rowCount: 0 };
    }

    // SETTINGS
    if (sql === 'SELECT catalog_version FROM settings WHERE id = $1 LIMIT 1') {
      const row = target.settings.get(values[0] as string);
      return row
        ? { rows: [{ catalog_version: row.catalog_version } as unknown as T], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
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
        ark_progress_rule: JSON.parse(values[6] as string) as SettingsRecord['ark_progress_rule'],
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
        ark_progress_rule: JSON.parse(values[6] as string) as SettingsRecord['ark_progress_rule'],
        updated_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (
      sql.startsWith('UPDATE settings SET store_open = $1, catalog_version = catalog_version + 1')
    ) {
      const row = target.settings.get(values[1] as string);
      if (!row) return { rows: [], rowCount: 0 };
      row.store_open = Boolean(values[0]);
      row.catalog_version += 1;
      row.updated_at = new Date();
      return { rows: [], rowCount: 1 };
    }

    // TEAMS
    if (sql === 'SELECT active FROM teams WHERE id = $1 LIMIT 1') {
      const row = target.teams.get(values[0] as string);
      return row
        ? { rows: [{ active: row.active } as unknown as T], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (sql === 'SELECT id, name FROM teams WHERE id = $1 FOR UPDATE') {
      const row = target.teams.get(values[0] as string);
      return row
        ? { rows: [{ id: row.id, name: row.name } as unknown as T], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (sql === 'SELECT id, name, balance FROM teams ORDER BY id ASC') {
      const rows = Array.from(target.teams.values()).sort((a, b) => a.id.localeCompare(b.id));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql.startsWith('SELECT id, name, active, balance, missions_completed, purchases_completed') &&
      sql.includes('FROM teams ORDER BY name ASC')
    ) {
      const rows = Array.from(target.teams.values()).sort((a, b) => a.name.localeCompare(b.name));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql.startsWith('SELECT id, name, active, balance,') &&
      sql.includes('FROM teams WHERE id = $1')
    ) {
      const row = target.teams.get(values[0] as string);
      return row ? { rows: [row as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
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
    if (sql.startsWith('INSERT INTO teams')) {
      const now = new Date();
      target.teams.set(values[0] as string, {
        id: values[0] as string,
        name: values[1] as string,
        active: Boolean(values[2]),
        balance: Number(values[3]),
        missions_completed: 0,
        purchases_completed: 0,
        last_order_at: null,
        created_at: now,
        updated_at: now,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO team_security')) {
      target.teamSecurity.set(values[0] as string, {
        team_id: values[0] as string,
        code_hash: values[1] as string,
        failed_attempts: 0,
        last_failed_at: null,
        lockout_until: null,
        updated_at: new Date(),
      });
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
    if (
      sql ===
      'UPDATE teams SET balance = $1, purchases_completed = $2, updated_at = NOW() WHERE id = $3'
    ) {
      const row = target.teams.get(values[2] as string);
      if (!row) return { rows: [], rowCount: 0 };
      row.balance = Number(values[0]);
      row.purchases_completed = Number(values[1]);
      row.updated_at = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (sql === 'DELETE FROM teams WHERE id = $1') {
      const existed = target.teams.delete(values[0] as string);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }
    if (sql === 'DELETE FROM teams') {
      const count = target.teams.size;
      target.teams.clear();
      return { rows: [], rowCount: count };
    }
    if (sql === 'DELETE FROM team_security WHERE team_id = $1') {
      const existed = target.teamSecurity.delete(values[0] as string);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }
    if (sql === 'DELETE FROM team_security') {
      const count = target.teamSecurity.size;
      target.teamSecurity.clear();
      return { rows: [], rowCount: count };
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
        image_url: sql.includes('NULL, NOW(), NOW()')
          ? null
          : ((values[9] as string | null) ?? null),
        created_at: existing?.created_at ?? now,
        updated_at: now,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM products ORDER BY sort_order ASC')) {
      const rows = Array.from(target.products.values()).sort(
        (a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id),
      );
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (
      sql.startsWith('SELECT id, name, price, max_per_order, active FROM products WHERE id = ANY')
    ) {
      const ids = new Set(values[0] as string[]);
      const rows = Array.from(target.products.values()).filter((p) => ids.has(p.id));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql === 'DELETE FROM products WHERE id <> ALL($1::text[])') {
      const keep = new Set(values[0] as string[]);
      let count = 0;
      for (const id of Array.from(target.products.keys())) {
        if (!keep.has(id)) {
          target.products.delete(id);
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (sql === 'DELETE FROM products') {
      const count = target.products.size;
      target.products.clear();
      return { rows: [], rowCount: count };
    }
    if (sql.startsWith('INSERT INTO inventory')) {
      const productId = values[0] as string;
      const existing = target.inventory.get(productId);
      if (sql.includes('DO NOTHING') && existing) {
        return { rows: [], rowCount: 0 };
      }
      const stock = Number(values[1]);
      let nextInitial = stock;
      if (!sql.includes('initial_stock = EXCLUDED.initial_stock') && existing) {
        nextInitial = Math.max(stock, existing.initial_stock + (stock - existing.stock));
      }
      target.inventory.set(productId, {
        product_id: productId,
        stock,
        initial_stock: nextInitial,
        updated_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (
      sql === 'SELECT product_id, stock FROM inventory' ||
      sql === 'SELECT product_id, stock FROM inventory LIMIT 100'
    ) {
      const rows = Array.from(target.inventory.values());
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.startsWith('SELECT product_id FROM inventory WHERE product_id = ANY')) {
      const ids = new Set(values[0] as string[]);
      const rows = Array.from(target.inventory.values()).filter((i) => ids.has(i.product_id));
      return { rows: rows as unknown as T[], rowCount: rows.length };
    }
    if (sql.startsWith('SELECT product_id, stock FROM inventory WHERE product_id = ANY')) {
      const ids = new Set(values[0] as string[]);
      const rows = Array.from(target.inventory.values()).filter((i) => ids.has(i.product_id));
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
    if (
      sql === 'UPDATE inventory SET stock = stock + $1, updated_at = NOW() WHERE product_id = $2'
    ) {
      const inv = target.inventory.get(values[1] as string);
      if (!inv) return { rows: [], rowCount: 0 };
      inv.stock += Number(values[0]);
      inv.updated_at = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (sql === 'DELETE FROM inventory WHERE product_id <> ALL($1::text[])') {
      const keep = new Set(values[0] as string[]);
      let count = 0;
      for (const id of Array.from(target.inventory.keys())) {
        if (!keep.has(id)) {
          target.inventory.delete(id);
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (sql === 'DELETE FROM inventory') {
      const count = target.inventory.size;
      target.inventory.clear();
      return { rows: [], rowCount: count };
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
    if (
      sql ===
      "SELECT COUNT(*)::int AS active_order_count FROM orders WHERE team_id = $1 AND status <> 'cancelled'"
    ) {
      const teamId = values[0] as string;
      const count = Array.from(target.orders.values()).filter(
        (o) => o.team_id === teamId && o.status !== 'cancelled',
      ).length;
      return { rows: [{ active_order_count: count } as unknown as T], rowCount: 1 };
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
      return row ? { rows: [row as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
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
    if (sql === 'SELECT team_id FROM orders WHERE id = $1 LIMIT 1') {
      const row = target.orders.get(values[0] as string);
      return row
        ? { rows: [{ team_id: row.team_id } as unknown as T], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM orders ORDER BY created_at DESC')) {
      const rows = Array.from(target.orders.values()).sort(
        (a, b) => b.created_at.getTime() - a.created_at.getTime() || b.id.localeCompare(a.id),
      );
      const sliced = sql.includes('LIMIT $1')
        ? rows.slice(0, Number(values[0]))
        : sql.includes('LIMIT 50')
          ? rows.slice(0, 50)
          : rows;
      return { rows: sliced as unknown as T[], rowCount: sliced.length };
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
    if (sql === 'DELETE FROM orders WHERE team_id = $1') {
      let count = 0;
      for (const [id, order] of Array.from(target.orders.entries())) {
        if (order.team_id === values[0]) {
          target.orders.delete(id);
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (sql === 'DELETE FROM orders') {
      const count = target.orders.size;
      target.orders.clear();
      return { rows: [], rowCount: count };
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
      } else if (sql.includes("'refund'")) {
        target.ledger.push({
          id: values[0] as string,
          team_id: values[1] as string,
          type: 'refund',
          amount: Number(values[2]),
          reason: values[3] as string,
          order_id: values[4] as string,
          created_by: values[5] as string,
          created_at: new Date(),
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
    if (sql === 'DELETE FROM ledger WHERE team_id = $1') {
      const before = target.ledger.length;
      const kept = target.ledger.filter((entry) => entry.team_id !== values[0]);
      target.ledger.length = 0;
      target.ledger.push(...kept);
      return { rows: [], rowCount: before - kept.length };
    }
    if (sql === 'DELETE FROM ledger') {
      const count = target.ledger.length;
      target.ledger.length = 0;
      return { rows: [], rowCount: count };
    }

    // RATE LIMITS & AUDIT LOG
    if (sql === 'DELETE FROM rate_limits') {
      const count = target.rateLimits.size;
      target.rateLimits.clear();
      return { rows: [], rowCount: count };
    }
    if (sql === 'DELETE FROM audit_log') {
      const count = target.auditLog.length;
      target.auditLog.length = 0;
      return { rows: [], rowCount: count };
    }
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

    throw new Error(`Unmocked Stage10 SQL: ${sql}`);
  }

  const testPool: QueryExecutor & {
    connect: () => Promise<{ query: QueryExecutor['query']; release: () => void }>;
  } = {
    query: (text, values) => executeSql(state, text, values),
    connect: async () => ({
      query: (text, values) => executeSql(state, text, values),
      release: () => undefined,
    }),
  };

  const runTransaction: TransactionRunner = async (fn) => fn(testPool);

  return { state, resetState, testPool, runTransaction };
});

vi.mock('../server/db.ts', () => ({
  NEON_TARGET: {
    projectId: 'dawn-tree-79096730',
    orgId: 'org-frosty-queen-96544898',
  },
  isDatabaseConfigured: () => true,
  ensureSchemaAndSeed: async () => stage10Harness.testPool,
  getPool: () => stage10Harness.testPool,
  closePool: async () => undefined,
}));

const ADMIN_ACTOR: SessionActor = {
  uid: 'admin-stage10',
  role: 'admin',
  email: 'organizer@al-rally.org',
};

let serverInstance: ReturnType<
  ReturnType<(typeof import('../server.ts'))['createApp']>['listen']
> | null = null;
let baseUrl = '';
let adminToken = '';

beforeAll(async () => {
  process.env.SESSION_SECRET = 'stage10-launch-test-session-secret-64chars';
  process.env.TEAM_CODE_PEPPER = 'stage10-launch-test-team-pepper-64chars';
  const { createApp } = await import('../server.ts');
  const app = createApp();
  serverInstance = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => {
    serverInstance!.once('listening', () => resolve());
  });
  const addr = serverInstance.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  adminToken = signSessionToken(ADMIN_ACTOR);
});

afterAll(async () => {
  if (serverInstance) {
    await new Promise<void>((resolve) => {
      serverInstance!.close(() => resolve());
    });
  }
});

beforeEach(() => {
  stage10Harness.resetState();
  invalidateSettingsCache();
  stage10Harness.state.settings.set(SETTINGS_ROW_ID, {
    id: SETTINGS_ROW_ID,
    store_open: true,
    event_name: 'بروفة الرالي',
    handout_point_text: 'خيمة الإمداد',
    catalog_version: 1,
    leaderboard_enabled: true,
    ark_progress_rule: { missionsPerLayer: 1, includePurchases: false },
    updated_at: new Date(),
  });
});

describe('Stage 10 — Rehearsal, Reset, Paper Backup Export, & Safe Pre-Opening Cleanup', () => {
  it('GET /api/admin/export requires admin and returns ALL orders (>50) without truncation', async () => {
    await handleUpsertProduct(
      {
        productId: 'prod_rope',
        name: 'حبل كشفي',
        description: 'حبل للربط',
        category: 'ropes',
        price: 10,
        maxPerOrder: 5,
        stock: 200,
        active: true,
        sortOrder: 1,
        imageKey: 'rope-coiled',
      },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );

    const team = await handleCreateTeam(
      { name: 'طليعة البحر', initialBalance: 5000, active: true },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );

    // Seed 65 orders to verify /api/admin/export returns all 65 (unlike bootstrap's 50-row live window)
    const baseMs = Date.now() - 100_000;
    for (let i = 0; i < 65; i += 1) {
      const createdAt = new Date(baseMs + i * 1000);
      stage10Harness.state.orders.set(`order_${i}`, {
        id: `order_${i}`,
        team_id: team.teamId,
        team_name: team.name,
        idempotency_key: randomUUID(),
        items: [
          {
            productId: 'prod_rope',
            name: 'حبل كشفي',
            unitPrice: 10,
            qty: 1,
            lineTotal: 10,
          },
        ],
        total: 10,
        status: i % 3 === 0 ? 'delivered' : 'preparing',
        order_number: `ARK-${String(10000 + i)}`,
        created_at: createdAt,
        updated_at: createdAt,
      });
    }

    // Anonymous and team callers are rejected
    const anonRes = await fetch(`${baseUrl}/api/admin/export`);
    expect(anonRes.status).toBe(401);

    const teamToken = signSessionToken({ uid: team.teamId, role: 'team', teamId: team.teamId });
    const teamRes = await fetch(`${baseUrl}/api/admin/export`, {
      headers: { Authorization: `Bearer ${teamToken}` },
    });
    expect(teamRes.status).toBe(403);

    const bootstrapRes = await fetch(`${baseUrl}/api/admin/bootstrap`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(bootstrapRes.status).toBe(200);
    const bootstrapBody = (await bootstrapRes.json()) as { liveOrders: unknown[] };
    expect(bootstrapBody.liveOrders).toHaveLength(50);

    const exportRes = await fetch(`${baseUrl}/api/admin/export`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(exportRes.status).toBe(200);
    const payload = (await exportRes.json()) as AdminFullExportPayload;

    expect(payload.teams).toHaveLength(1);
    expect(payload.products).toHaveLength(1);
    expect(payload.stockByProductId.prod_rope).toBe(200);
    expect(payload.orders).toHaveLength(65);
    expect(payload.orders[0].orderNumber).toBe('ARK-10064');
    expect(payload.orders[64].orderNumber).toBe('ARK-10000');
  });

  it('generates Arabic-safe BOM CSV exports with formula-injection protection and complete roundtrip read-back', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(sanitizeCsvCell('+2+2')).toBe("'+2+2");
    expect(sanitizeCsvCell('-SUM(A1:A2)')).toBe("'-SUM(A1:A2)");
    expect(sanitizeCsvCell('@evil')).toBe("'@evil");
    expect(sanitizeCsvCell(250)).toBe('250');

    const payload: AdminFullExportPayload = {
      exportedAt: '2026-12-12T10:00:00.000Z',
      settings: {
        storeOpen: true,
        eventName: 'الرالي — ورشة الفلك',
        handoutPointText: 'خيمة الإمداد',
        catalogVersion: 3,
        leaderboardEnabled: true,
        arkProgressRule: { missionsPerLayer: 2, includePurchases: true },
        updatedAt: '2026-12-12T09:50:00.000Z',
      },
      teams: [
        {
          id: 'team_1',
          name: 'طليعة الصقر، الأول',
          active: true,
          balance: 450,
          missionsCompleted: 3,
          purchasesCompleted: 2,
          lastOrderAt: '2026-12-12T09:40:00.000Z',
          createdAt: '2026-12-12T08:00:00.000Z',
          updatedAt: '2026-12-12T09:40:00.000Z',
        },
        {
          id: 'team_2',
          name: '=1+1 طليعة',
          active: false,
          balance: 120,
          missionsCompleted: 1,
          purchasesCompleted: 0,
          lastOrderAt: null,
          createdAt: '2026-12-12T08:05:00.000Z',
          updatedAt: '2026-12-12T08:05:00.000Z',
        },
      ],
      products: [
        {
          id: 'prod_1',
          name: 'حبل مانيلا',
          description: 'حبل قوي',
          category: 'ropes',
          price: 50,
          maxPerOrder: 3,
          active: true,
          sortOrder: 1,
          imageKey: 'rope-coiled',
          imageUrl: null,
          createdAt: '2026-12-12T07:00:00.000Z',
          updatedAt: '2026-12-12T07:00:00.000Z',
        },
      ],
      stockByProductId: { prod_1: 14 },
      orders: Array.from({ length: 60 }, (_, idx) => ({
        id: `ord_${idx + 1}`,
        teamId: 'team_1',
        teamName: 'طليعة الصقر، الأول',
        idempotencyKey: `idem-${idx + 1}`,
        items: [
          {
            productId: 'prod_1',
            name: 'حبل مانيلا',
            unitPrice: 50,
            qty: 1,
            lineTotal: 50,
          },
        ],
        total: 50,
        status: idx % 2 === 0 ? 'new' : 'delivered',
        orderNumber: `ARK-T${String(idx + 1).padStart(4, '0')}`,
        createdAt: '2026-12-12T09:40:00.000Z',
        updatedAt: '2026-12-12T09:40:00.000Z',
      })),
    };

    const fullCsv = buildFullPaperBackupCsv(payload);
    expect(fullCsv.startsWith('\uFEFF')).toBe(true);
    const fullRows = parseBackupCsvRows(fullCsv);
    // 1 header + 1 SETTINGS + 2 TEAM + 1 PRODUCT + 60 ORDER = 65 rows
    expect(fullRows).toHaveLength(65);
    expect(fullRows.filter((r) => r[0] === 'TEAM')).toHaveLength(2);
    expect(fullRows.filter((r) => r[0] === 'PRODUCT')).toHaveLength(1);
    expect(fullRows.filter((r) => r[0] === 'ORDER')).toHaveLength(60);
    // Verify formula neutralization survived CSV roundtrip
    const secondTeamRow = fullRows.find((r) => r[1] === 'team_2');
    expect(secondTeamRow?.[2]).toBe("'=1+1 طليعة");

    const teamsCsv = buildTeamsBackupCsv(payload.teams, payload.exportedAt);
    const teamsRows = parseBackupCsvRows(teamsCsv);
    expect(teamsRows).toHaveLength(3);
    expect(teamsRows[1][1]).toBe('طليعة الصقر، الأول');
    expect(teamsRows[1][3]).toBe('450');

    const ordersCsv = buildOrdersBackupCsv(payload.orders, payload.exportedAt);
    const ordersRows = parseBackupCsvRows(ordersCsv);
    expect(ordersRows).toHaveLength(61);
    expect(ordersRows[60][0]).toBe('ARK-T0060');
  });

  it('supports the pre-opening smoke drill: open -> place test order -> cancel -> delete test team & blocks deleting teams with active/delivered orders', async () => {
    await handleUpsertProduct(
      {
        productId: 'prod_hammer',
        name: 'مطرقة نجارة',
        description: 'مطرقة اختبار',
        category: 'tools',
        price: 75,
        maxPerOrder: 2,
        stock: 10,
        active: true,
        sortOrder: 1,
        imageKey: 'hammer-carpenter',
      },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );

    const testTeam = await handleCreateTeam(
      { name: 'طليعة اختبار الافتتاح', initialBalance: 300, active: true },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );
    invalidateTeamStatusCache(testTeam.teamId);

    const placed = await handlePlaceOrder(
      {
        items: [{ productId: 'prod_hammer', qty: 2 }],
        idempotencyKey: randomUUID(),
      },
      { uid: testTeam.teamId, role: 'team', teamId: testTeam.teamId },
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );

    // While order is still active ('new'), deleting the team must be blocked
    await expect(
      handleDeleteTeam({ teamId: testTeam.teamId }, ADMIN_ACTOR, {
        db: stage10Harness.testPool,
        runTransaction: stage10Harness.runTransaction,
      }),
    ).rejects.toMatchObject({ code: 'failed-precondition' });

    // Cancel the test order first, restoring stock (10) and balance (300)
    await handleCancelOrder(
      { orderId: placed.orderId, reason: 'اختبار ما قبل الافتتاح' },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );
    expect(stage10Harness.state.inventory.get('prod_hammer')?.stock).toBe(10);

    // Now delete via HTTP DELETE /api/admin/teams/:teamId
    const delRes = await fetch(`${baseUrl}/api/admin/teams/${testTeam.teamId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as { deleted: boolean; teamId: string };
    expect(delBody).toMatchObject({ deleted: true, teamId: testTeam.teamId });

    expect(stage10Harness.state.teams.has(testTeam.teamId)).toBe(false);
    expect(stage10Harness.state.orders.size).toBe(0);
    expect(stage10Harness.state.ledger).toHaveLength(0);

    // Reconciliation remains completely clean after deleting cancelled test team
    const reconcileReport = await reconcileDatabase(stage10Harness.testPool);
    expect(reconcileReport.ok).toBe(true);
    expect(reconcileReport.problems).toEqual([]);

    // Now test delivered order protection on another team
    const realTeam = await handleCreateTeam(
      { name: 'طليعة حقيقية', initialBalance: 200, active: true },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );
    const realOrder = await handlePlaceOrder(
      { items: [{ productId: 'prod_hammer', qty: 1 }], idempotencyKey: randomUUID() },
      { uid: realTeam.teamId, role: 'team', teamId: realTeam.teamId },
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );
    await handleUpdateOrderStatus(
      { orderId: realOrder.orderId, status: 'delivered' },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );

    const blockedDelRes = await fetch(`${baseUrl}/api/admin/teams/${realTeam.teamId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(blockedDelRes.status).toBe(412);
    expect(stage10Harness.state.teams.has(realTeam.teamId)).toBe(true);
  });

  it('resetProductionDatabase clears rehearsal data, preserves admins, re-seeds catalog & stock, and passes reconcileDatabase', async () => {
    stage10Harness.state.admins.set('admin_1', {
      id: 'admin_1',
      email: 'freefir98@gmail.com',
      password_hash: 'salt:hash',
      created_at: new Date(),
    });
    stage10Harness.state.rateLimits.set('rl_1', { id: 'rl_1' });

    // Seed stale product + test team + order + settings
    await handleSetStoreOpen({ storeOpen: true, eventName: 'فعالية حقيقية' }, ADMIN_ACTOR, {
      db: stage10Harness.testPool,
      runTransaction: stage10Harness.runTransaction,
    });
    await handleUpsertProduct(
      {
        productId: 'prod_rehearsal_only',
        name: 'منتج بروفة قديم',
        description: 'يجب مسحه',
        category: 'other',
        price: 15,
        maxPerOrder: 4,
        stock: 9,
        active: true,
        sortOrder: 99,
        imageKey: 'default',
      },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );
    const rehearsalTeam = await handleCreateTeam(
      { name: 'طليعة البروفة 1', initialBalance: 400, active: true },
      ADMIN_ACTOR,
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );
    await handlePlaceOrder(
      { items: [{ productId: 'prod_rehearsal_only', qty: 3 }], idempotencyKey: randomUUID() },
      { uid: rehearsalTeam.teamId, role: 'team', teamId: rehearsalTeam.teamId },
      { db: stage10Harness.testPool, runTransaction: stage10Harness.runTransaction },
    );

    const report = await resetProductionDatabase(stage10Harness.testPool, {
      runTransaction: stage10Harness.runTransaction,
    });

    expect(report.ok).toBe(true);
    expect(report.clearedTeams).toBe(1);
    expect(report.clearedOrders).toBe(1);
    expect(report.clearedRateLimits).toBe(1);
    expect(report.seededProducts).toBe(SEED_PRODUCTS_DATA.length);
    expect(report.storeOpen).toBe(false);
    expect(report.reconciliation.ok).toBe(true);
    expect(report.reconciliation.checkedTeams).toBe(0);
    expect(report.reconciliation.checkedOrders).toBe(0);
    expect(report.reconciliation.checkedProducts).toBe(SEED_PRODUCTS_DATA.length);
    expect(report.reconciliation.problems).toEqual([]);

    // Admins & customized eventName preserved while store_open reset to false and catalog re-seeded cleanly
    expect(stage10Harness.state.admins.size).toBe(1);
    expect(stage10Harness.state.products.has('prod_rehearsal_only')).toBe(false);
    expect(stage10Harness.state.settings.get(SETTINGS_ROW_ID)?.event_name).toBe('فعالية حقيقية');
    expect(stage10Harness.state.settings.get(SETTINGS_ROW_ID)?.store_open).toBe(false);
    for (const item of SEED_PRODUCTS_DATA) {
      const inv = stage10Harness.state.inventory.get(item.id);
      expect(inv?.stock).toBe(item.initialStock);
      expect(inv?.initial_stock).toBe(item.initialStock);
    }
    expect(stage10Harness.state.auditLog).toHaveLength(1);
    expect(stage10Harness.state.auditLog[0].action).toBe('productionReset');
  });

  it('reset-production-neon CLI refuses to run without --confirm-reset', () => {
    const res = spawnSync('npx', ['tsx', 'scripts/reset-production-neon.ts'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('--confirm-reset');
  });

  it('enforces explicit SESSION_SECRET in production outside Vitest', () => {
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      VITEST: process.env.VITEST,
      SESSION_SECRET: process.env.SESSION_SECRET,
    };

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.VITEST;
      delete process.env.SESSION_SECRET;

      expect(() => getSessionSecret()).toThrowError(/SESSION_SECRET/);

      process.env.SESSION_SECRET = 'too-short';
      expect(() => getSessionSecret()).toThrowError(/SESSION_SECRET/);

      process.env.SESSION_SECRET = 'production-strong-secret-at-least-16-chars';
      expect(getSessionSecret()).toBe('production-strong-secret-at-least-16-chars');
    } finally {
      process.env.NODE_ENV = prevEnv.NODE_ENV;
      if (prevEnv.VITEST !== undefined) process.env.VITEST = prevEnv.VITEST;
      else delete process.env.VITEST;
      if (prevEnv.SESSION_SECRET !== undefined) process.env.SESSION_SECRET = prevEnv.SESSION_SECRET;
      else delete process.env.SESSION_SECRET;
    }
  });

  it('includes complete Arabic organizer cheat sheet and rehearsal/launch documentation', () => {
    const cheatSheet = fs.readFileSync(
      path.resolve(process.cwd(), 'docs/ORGANIZER_CHEAT_SHEET_AR.md'),
      'utf8',
    );
    expect(cheatSheet).toContain('فتح وإغلاق الورشة');
    expect(cheatSheet).toContain('منح نقاط');
    expect(cheatSheet).toContain('نقطة التسليم');
    expect(cheatSheet).toContain('إلغاء طلب');
    expect(cheatSheet).toContain('تسرّب كود');
    expect(cheatSheet).toContain('انقطع الإنترنت');
    expect(cheatSheet).toContain('CSV');

    const checklist = fs.readFileSync(
      path.resolve(process.cwd(), 'docs/REHEARSAL_AND_LAUNCH_CHECKLIST.md'),
      'utf8',
    );
    expect(checklist).toContain('freefir98@gmail.com');
    expect(checklist).toContain('minInstances = 1');
    expect(checklist).toContain('maxInstances');
    expect(checklist).toContain('npm run reset:prod -- --confirm-reset');
    expect(checklist).toContain('npm run reconcile:neon');
  });
});
