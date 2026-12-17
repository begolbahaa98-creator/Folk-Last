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
      // Use __dirname for absolute path inside the Vercel function environment
      // On Vercel, the file is usually at /var/task/sql/schema.sql
      // In local Node, it resolves relative to this file's compiled location
      const schemaPath = path.resolve(process.cwd(), 'sql', 'schema.sql');

      let ddl: string;
      try {
        ddl = fs.readFileSync(schemaPath, 'utf8');
      } catch (err) {
        // Fallback for different Vercel structure if process.cwd() fails
        const fallbackPath = path.join(process.cwd(), 'api', 'sql', 'schema.sql');
        try {
          ddl = fs.readFileSync(fallbackPath, 'utf8');
        } catch (err2) {
          logError('database_schema_load_failed', {
            path: schemaPath,
            fallback: fallbackPath,
            cwd: process.cwd()
          });
          throw new AppError('internal', 'تعذر تحميل ملف قواعد البيانات (schema.sql). تأكد من وجوده في المجلد الصحيح.');
        }
      }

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
