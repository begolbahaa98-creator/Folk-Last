import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { SEED_PRODUCTS_DATA, SEED_SETTINGS_DATA } from '../src/data/seedCatalog.ts';
import { SETTINGS_ROW_ID } from './constants.ts';
import { AppError } from './errors.ts';

import { logError } from './lib/logger.ts';

export interface QueryExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

let pool: Pool | null = null;
let poolConnectionString: string | null = null;
let schemaReadyPromise: Promise<void> | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function shouldUseSsl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    if (parsed.searchParams.get('sslmode') === 'disable') {
      return false;
    }
  } catch {
    // Default to TLS for non-local managed Postgres like Neon
  }
  return true;
}

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new AppError(
      'unavailable',
      'قاعدة بيانات Neon غير مربوطة بعد. أضف DATABASE_URL في إعدادات Secrets ثم أعد المحاولة.',
      { reasonCode: 'database_not_configured' },
    );
  }

  if (pool && poolConnectionString === connectionString) {
    return pool;
  }

  if (pool) {
    void pool.end().catch(() => undefined);
    schemaReadyPromise = null;
  }

  poolConnectionString = connectionString;
  pool = new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 15_000,
    ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: true } : false,
  });

  pool.on('error', (err) => {
    logError('neon_pool_error', {
      message: err instanceof Error ? err.message : String(err),
    });
  });

  return pool;
}

export async function ensureSchemaAndSeed(targetPool?: Pool): Promise<Pool> {
  const activePool = targetPool ?? getPool();
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const ddl = `
        CREATE TABLE IF NOT EXISTS settings (
          id TEXT PRIMARY KEY,
          store_open BOOLEAN NOT NULL DEFAULT FALSE,
          event_name TEXT NOT NULL DEFAULT 'الرالي — ورشة الفلك',
          handout_point_text TEXT NOT NULL DEFAULT 'خيمة الإمداد الرئيسية',
          catalog_version INTEGER NOT NULL DEFAULT 1,
          leaderboard_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          ark_progress_rule JSONB NOT NULL DEFAULT '{"missionsPerLayer":1,"includePurchases":false}'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS admins (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS teams (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
          missions_completed INTEGER NOT NULL DEFAULT 0 CHECK (missions_completed >= 0),
          purchases_completed INTEGER NOT NULL DEFAULT 0 CHECK (purchases_completed >= 0),
          last_order_at TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_teams_name ON teams (name);

        CREATE TABLE IF NOT EXISTS team_security (
          team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
          code_hash TEXT NOT NULL UNIQUE,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          last_failed_at TIMESTAMPTZ NULL,
          lockout_until TIMESTAMPTZ NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS products (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL CHECK (category IN ('ropes', 'poles', 'tools', 'hardware', 'other')),
          price INTEGER NOT NULL CHECK (price > 0),
          max_per_order INTEGER NOT NULL CHECK (max_per_order > 0),
          active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 100,
          image_key TEXT NOT NULL DEFAULT 'default',
          image_url TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_products_active_sort ON products (active, sort_order ASC);

        CREATE TABLE IF NOT EXISTS inventory (
          product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
          stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
          initial_stock INTEGER NOT NULL DEFAULT 0 CHECK (initial_stock >= 0),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS orders (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL REFERENCES teams(id),
          team_name TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          items JSONB NOT NULL,
          total INTEGER NOT NULL CHECK (total >= 0),
          status TEXT NOT NULL CHECK (status IN ('new', 'preparing', 'delivered', 'cancelled')),
          order_number TEXT NOT NULL UNIQUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (team_id, idempotency_key)
        );

        CREATE INDEX IF NOT EXISTS idx_orders_team_created ON orders (team_id, created_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_orders_created_desc ON orders (created_at DESC, id DESC);

        CREATE TABLE IF NOT EXISTS ledger (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL REFERENCES teams(id),
          type TEXT NOT NULL CHECK (type IN ('initial', 'purchase', 'mission_reward', 'refund', 'manual_adjustment')),
          amount INTEGER NOT NULL,
          reason TEXT NOT NULL,
          order_id TEXT NULL,
          created_by TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_ledger_team_created ON ledger (team_id, created_at DESC, id DESC);

        CREATE TABLE IF NOT EXISTS audit_log (
          id TEXT PRIMARY KEY,
          action TEXT NOT NULL,
          actor_uid TEXT NOT NULL,
          actor_email TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          details JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_audit_created_desc ON audit_log (created_at DESC, id DESC);

        CREATE TABLE IF NOT EXISTS rate_limits (
          id TEXT PRIMARY KEY,
          scope TEXT NOT NULL CHECK (scope IN ('ip', 'device')),
          key_hash TEXT NOT NULL,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          lockout_until TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `;

      const client = await activePool.connect();
      try {
        await client.query(ddl);

        // Idempotent first-run seed of global settings & workshop catalog
        const existingSettings = await client.query(
          'SELECT id FROM settings WHERE id = $1 LIMIT 1',
          [SETTINGS_ROW_ID],
        );
        if (existingSettings.rowCount === 0) {
          await client.query('BEGIN');
          try {
            await client.query(
              `INSERT INTO settings (
                id, store_open, event_name, handout_point_text,
                catalog_version, leaderboard_enabled, ark_progress_rule, updated_at
              ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
              ON CONFLICT (id) DO NOTHING`,
              [
                SETTINGS_ROW_ID,
                SEED_SETTINGS_DATA.storeOpen,
                SEED_SETTINGS_DATA.eventName,
                SEED_SETTINGS_DATA.handoutPointText,
                SEED_SETTINGS_DATA.catalogVersion,
                SEED_SETTINGS_DATA.leaderboardEnabled,
                JSON.stringify(SEED_SETTINGS_DATA.arkProgressRule),
              ],
            );

            for (const item of SEED_PRODUCTS_DATA) {
              await client.query(
                `INSERT INTO products (
                  id, name, description, category, price, max_per_order,
                  active, sort_order, image_key, image_url, created_at, updated_at
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, NOW(), NOW())
                ON CONFLICT (id) DO NOTHING`,
                [
                  item.id,
                  item.name,
                  item.description,
                  item.category,
                  item.price,
                  item.maxPerOrder,
                  item.active,
                  item.sortOrder,
                  item.imageKey,
                ],
              );

              await client.query(
                `INSERT INTO inventory (product_id, stock, initial_stock, updated_at)
                 VALUES ($1, $2, $3, NOW())
                 ON CONFLICT (product_id) DO NOTHING`,
                [item.id, item.initialStock, item.initialStock],
              );
            }

            await client.query('COMMIT');
          } catch (seedErr) {
            await client.query('ROLLBACK');
            throw seedErr;
          }
        }
      } finally {
        client.release();
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }

  await schemaReadyPromise;
  return activePool;
}

export async function withTransaction<T>(
  activePool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await activePool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    const closing = pool;
    pool = null;
    poolConnectionString = null;
    schemaReadyPromise = null;
    await closing.end().catch(() => undefined);
  }
}
