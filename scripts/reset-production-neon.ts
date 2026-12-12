import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import { SETTINGS_ROW_ID } from '../server/constants.ts';
import { closePool, ensureSchemaAndSeed, NEON_TARGET, type QueryExecutor } from '../server/db.ts';
import type { TransactionRunner } from '../server/handlers/orders.ts';
import { invalidateSettingsCache } from '../server/lib/settingsCache.ts';
import {
  SEED_PRODUCTS_DATA,
  SEED_SETTINGS_DATA,
  type SeedProductSpec,
} from '../src/data/seedCatalog.ts';
import { reconcileDatabase, type ReconciliationResult } from './reconcile-neon.ts';

export interface ResetProductionOptions {
  storeOpen?: boolean;
  resetSettings?: boolean;
  catalogProducts?: SeedProductSpec[];
  runTransaction?: TransactionRunner;
}

export interface ResetProductionReport {
  ok: boolean;
  clearedTeams: number;
  clearedOrders: number;
  clearedLedger: number;
  clearedRateLimits: number;
  seededProducts: number;
  storeOpen: boolean;
  reconciliation: ReconciliationResult;
}

function defaultTxRunner(db: Pool | QueryExecutor): TransactionRunner {
  if ('connect' in db && typeof db.connect === 'function') {
    return async <T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> => {
      const client = await db.connect();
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
    };
  }
  return async <T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> => fn(db);
}

export async function resetProductionDatabase(
  db: Pool | QueryExecutor,
  options: ResetProductionOptions = {},
): Promise<ResetProductionReport> {
  const catalog = options.catalogProducts ?? SEED_PRODUCTS_DATA;
  const targetStoreOpen = options.storeOpen ?? false;
  const resetSettings = options.resetSettings ?? false;
  const runTx = options.runTransaction ?? defaultTxRunner(db);

  const counts = await runTx(async (tx) => {
    const ledgerDel = await tx.query('DELETE FROM ledger');
    const ordersDel = await tx.query('DELETE FROM orders');
    await tx.query('DELETE FROM team_security');
    const teamsDel = await tx.query('DELETE FROM teams');
    const rateLimitsDel = await tx.query('DELETE FROM rate_limits');
    await tx.query('DELETE FROM audit_log');

    const catalogIds = catalog.map((item) => item.id);
    if (catalogIds.length > 0) {
      await tx.query('DELETE FROM inventory WHERE product_id <> ALL($1::text[])', [catalogIds]);
      await tx.query('DELETE FROM products WHERE id <> ALL($1::text[])', [catalogIds]);
    } else {
      await tx.query('DELETE FROM inventory');
      await tx.query('DELETE FROM products');
    }

    for (const item of catalog) {
      await tx.query(
        `INSERT INTO products (
          id, name, description, category, price, max_per_order,
          active, sort_order, image_key, image_url, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          category = EXCLUDED.category,
          price = EXCLUDED.price,
          max_per_order = EXCLUDED.max_per_order,
          active = EXCLUDED.active,
          sort_order = EXCLUDED.sort_order,
          image_key = EXCLUDED.image_key,
          image_url = NULL,
          updated_at = NOW()`,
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

      await tx.query(
        `INSERT INTO inventory (product_id, stock, initial_stock, updated_at)
         VALUES ($1, $2, $2, NOW())
         ON CONFLICT (product_id) DO UPDATE SET
           stock = EXCLUDED.stock,
           initial_stock = EXCLUDED.initial_stock,
           updated_at = NOW()`,
        [item.id, item.initialStock],
      );
    }

    const existingSettings = await tx.query<{ catalog_version: number }>(
      'SELECT catalog_version FROM settings WHERE id = $1 LIMIT 1',
      [SETTINGS_ROW_ID],
    );

    if (resetSettings || !existingSettings.rowCount) {
      const nextVersion = (existingSettings.rows[0]?.catalog_version ?? 0) + 1;
      await tx.query(
        `INSERT INTO settings (
          id, store_open, event_name, handout_point_text,
          catalog_version, leaderboard_enabled, ark_progress_rule, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
        ON CONFLICT (id) DO UPDATE SET
          store_open = EXCLUDED.store_open,
          event_name = EXCLUDED.event_name,
          handout_point_text = EXCLUDED.handout_point_text,
          catalog_version = EXCLUDED.catalog_version,
          leaderboard_enabled = EXCLUDED.leaderboard_enabled,
          ark_progress_rule = EXCLUDED.ark_progress_rule,
          updated_at = NOW()`,
        [
          SETTINGS_ROW_ID,
          targetStoreOpen,
          SEED_SETTINGS_DATA.eventName,
          SEED_SETTINGS_DATA.handoutPointText,
          nextVersion,
          SEED_SETTINGS_DATA.leaderboardEnabled,
          JSON.stringify(SEED_SETTINGS_DATA.arkProgressRule),
        ],
      );
    } else {
      await tx.query(
        `UPDATE settings
         SET store_open = $1,
             catalog_version = catalog_version + 1,
             updated_at = NOW()
         WHERE id = $2`,
        [targetStoreOpen, SETTINGS_ROW_ID],
      );
    }

    await tx.query(
      `INSERT INTO audit_log (id, action, actor_uid, actor_email, target_type, target_id, details, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())`,
      [
        randomUUID(),
        'productionReset',
        'cli-script',
        'system@al-rally.local',
        'database',
        NEON_TARGET.projectId,
        JSON.stringify({
          clearedTeams: teamsDel.rowCount ?? 0,
          clearedOrders: ordersDel.rowCount ?? 0,
          clearedLedger: ledgerDel.rowCount ?? 0,
          seededProducts: catalog.length,
          storeOpen: targetStoreOpen,
          resetSettings,
        }),
      ],
    );

    return {
      clearedTeams: teamsDel.rowCount ?? 0,
      clearedOrders: ordersDel.rowCount ?? 0,
      clearedLedger: ledgerDel.rowCount ?? 0,
      clearedRateLimits: rateLimitsDel.rowCount ?? 0,
    };
  });

  invalidateSettingsCache();
  const reconciliation = await reconcileDatabase(db);

  return {
    ok: reconciliation.ok,
    ...counts,
    seededProducts: catalog.length,
    storeOpen: targetStoreOpen,
    reconciliation,
  };
}

async function runCli() {
  const args = process.argv.slice(2);
  if (!args.includes('--confirm-reset')) {
    console.error(
      [
        'Refusing to reset production database without explicit confirmation flag.',
        'Usage: npm run reset:prod -- --confirm-reset [--open] [--reset-settings]',
      ].join('\n'),
    );
    process.exitCode = 1;
    return;
  }

  const storeOpen = args.includes('--open');
  const resetSettings = args.includes('--reset-settings');

  const pool = await ensureSchemaAndSeed();
  const report = await resetProductionDatabase(pool, { storeOpen, resetSettings });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  runCli()
    .catch((err) => {
      console.error('Production reset failed:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    })
    .finally(() => {
      void closePool();
    });
}
