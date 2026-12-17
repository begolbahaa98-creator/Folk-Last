import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { SETTINGS_ROW_ID } from '../constants.js';
import type { QueryExecutor } from '../db.js';
import { AppError } from '../errors.js';
import { sanitizeAuditDetails } from '../lib/audit.js';
import { generateTeamCode, hashTeamCode, normalizeTeamCode } from '../lib/codes.js';
import {
  getDefaultSettings,
  invalidateSettingsCache,
  mapSettingsRow,
} from '../lib/settingsCache.js';
import { invalidateTeamStatusCache } from '../lib/teamStatusCache.js';
import {
  AdjustCreditSchema,
  BulkImportProductsSchema,
  CancelOrderSchema,
  CreateTeamSchema,
  DeleteTeamSchema,
  RegenerateTeamCodeSchema,
  SetProductActiveSchema,
  SetStoreOpenSchema,
  SetTeamActiveSchema,
  UpdateOrderStatusSchema,
  UpdateTeamNameSchema,
  UpsertProductSchema,
  parseInput,
  requireAdmin,
  type SessionActor,
} from '../lib/validators.js';
import type { TransactionRunner } from './orders.js';

function defaultTxRunner(pool: Pool): TransactionRunner {
  return async <T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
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

async function writeAuditLog(
  tx: QueryExecutor,
  params: {
    action: string;
    actorUid: string;
    actorEmail: string;
    targetType: string;
    targetId: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_log (id, action, actor_uid, actor_email, target_type, target_id, details, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())`,
    [
      randomUUID(),
      params.action,
      params.actorUid,
      params.actorEmail,
      params.targetType,
      params.targetId,
      JSON.stringify(sanitizeAuditDetails(params.details)),
    ],
  );
}

export interface AdminHandlerDeps {
  db: Pool | QueryExecutor;
  runTransaction?: TransactionRunner;
}

export async function handleCreateTeam(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(CreateTeamSchema, rawData);

  const plaintextCode = generateTeamCode();
  const codeHash = hashTeamCode(normalizeTeamCode(plaintextCode));
  const teamId = `team_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  await runTx(async (tx) => {
    await tx.query(
      `INSERT INTO teams (
        id, name, active, balance, missions_completed, purchases_completed, last_order_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, 0, 0, NULL, NOW(), NOW())`,
      [teamId, input.name, input.active, input.initialBalance],
    );

    await tx.query(
      `INSERT INTO team_security (team_id, code_hash, failed_attempts, last_failed_at, lockout_until, updated_at)
       VALUES ($1, $2, 0, NULL, NULL, NOW())`,
      [teamId, codeHash],
    );

    if (input.initialBalance > 0) {
      await tx.query(
        `INSERT INTO ledger (id, team_id, type, amount, reason, order_id, created_by, created_at)
         VALUES ($1, $2, 'initial', $3, 'رصيد افتتاحي للفريق', NULL, $4, NOW())`,
        [randomUUID(), teamId, input.initialBalance, admin.uid],
      );
    }

    await writeAuditLog(tx, {
      action: 'createTeam',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'team',
      targetId: teamId,
      details: {
        name: input.name,
        initialBalance: input.initialBalance,
        active: input.active,
      },
    });
  });

  return {
    teamId,
    name: input.name,
    active: input.active,
    balance: input.initialBalance,
    code: plaintextCode,
  };
}

export async function handleRegenerateTeamCode(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(RegenerateTeamCodeSchema, rawData);

  const plaintextCode = generateTeamCode();
  const codeHash = hashTeamCode(normalizeTeamCode(plaintextCode));

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  await runTx(async (tx) => {
    const teamRes = await tx.query<{ name: string }>(
      'SELECT name FROM teams WHERE id = $1 FOR UPDATE',
      [input.teamId],
    );
    if (!teamRes.rowCount || !teamRes.rows[0]) {
      throw new AppError('not-found', 'الفريق غير موجود.');
    }

    await tx.query(
      `INSERT INTO team_security (team_id, code_hash, failed_attempts, last_failed_at, lockout_until, updated_at)
       VALUES ($1, $2, 0, NULL, NULL, NOW())
       ON CONFLICT (team_id) DO UPDATE SET
         code_hash = EXCLUDED.code_hash,
         failed_attempts = 0,
         last_failed_at = NULL,
         lockout_until = NULL,
         updated_at = NOW()`,
      [input.teamId, codeHash],
    );

    await writeAuditLog(tx, {
      action: 'regenerateTeamCode',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'team',
      targetId: input.teamId,
      details: { teamName: teamRes.rows[0].name },
    });
  });

  invalidateTeamStatusCache(input.teamId);

  return {
    teamId: input.teamId,
    code: plaintextCode,
  };
}

export async function handleSetTeamActive(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(SetTeamActiveSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  await runTx(async (tx) => {
    const teamRes = await tx.query<{ name: string }>(
      'UPDATE teams SET active = $1, updated_at = NOW() WHERE id = $2 RETURNING name',
      [input.active, input.teamId],
    );
    if (!teamRes.rowCount || !teamRes.rows[0]) {
      throw new AppError('not-found', 'الفريق غير موجود.');
    }

    await writeAuditLog(tx, {
      action: 'setTeamActive',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'team',
      targetId: input.teamId,
      details: {
        teamName: teamRes.rows[0].name,
        active: input.active,
      },
    });
  });

  invalidateTeamStatusCache(input.teamId);

  return {
    teamId: input.teamId,
    active: input.active,
  };
}

export async function handleUpdateTeamName(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(UpdateTeamNameSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  await runTx(async (tx) => {
    const existingRes = await tx.query<{ name: string }>(
      'SELECT name FROM teams WHERE id = $1 FOR UPDATE',
      [input.teamId],
    );
    if (!existingRes.rowCount || !existingRes.rows[0]) {
      throw new AppError('not-found', 'الفريق غير موجود.');
    }

    const previousName = existingRes.rows[0].name;
    await tx.query('UPDATE teams SET name = $1, updated_at = NOW() WHERE id = $2', [
      input.name,
      input.teamId,
    ]);

    await writeAuditLog(tx, {
      action: 'updateTeamName',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'team',
      targetId: input.teamId,
      details: { previousName, newName: input.name },
    });
  });

  return {
    teamId: input.teamId,
    name: input.name,
  };
}

export async function handleDeleteTeam(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(DeleteTeamSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  const deletedResult = await runTx(async (tx) => {
    const teamRes = await tx.query<{ id: string; name: string }>(
      'SELECT id, name FROM teams WHERE id = $1 FOR UPDATE',
      [input.teamId],
    );
    if (!teamRes.rowCount || !teamRes.rows[0]) {
      throw new AppError('not-found', 'الفريق غير موجود.');
    }
    const teamName = teamRes.rows[0].name;

    const ordersCheck = await tx.query<{ active_order_count: number }>(
      "SELECT COUNT(*)::int AS active_order_count FROM orders WHERE team_id = $1 AND status <> 'cancelled'",
      [input.teamId],
    );
    const activeCount = Number(ordersCheck.rows[0]?.active_order_count ?? 0);
    if (activeCount > 0) {
      throw new AppError(
        'failed-precondition',
        'لا يمكن حذف طليعة لديها طلبات نشطة أو مسلّمة. ألغِ الطلبات غير المسلّمة أو عطّل الطليعة بدلاً من حذفها.',
      );
    }

    await tx.query('DELETE FROM ledger WHERE team_id = $1', [input.teamId]);
    await tx.query('DELETE FROM orders WHERE team_id = $1', [input.teamId]);
    await tx.query('DELETE FROM team_security WHERE team_id = $1', [input.teamId]);
    await tx.query('DELETE FROM teams WHERE id = $1', [input.teamId]);

    await writeAuditLog(tx, {
      action: 'deleteTeam',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'team',
      targetId: input.teamId,
      details: {
        teamName,
      },
    });

    return {
      teamId: input.teamId,
      teamName,
      deleted: true,
    };
  });

  invalidateTeamStatusCache(input.teamId);
  return deletedResult;
}

export async function handleAdjustCredit(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(AdjustCreditSchema, rawData);

  const entryType = input.type ?? (input.amount > 0 ? 'mission_reward' : 'manual_adjustment');
  const ledgerId = randomUUID();

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  return runTx(async (tx) => {
    const teamRes = await tx.query<{
      balance: number;
      missions_completed: number;
    }>('SELECT balance, missions_completed FROM teams WHERE id = $1 FOR UPDATE', [input.teamId]);

    if (!teamRes.rowCount || !teamRes.rows[0]) {
      throw new AppError('not-found', 'الفريق غير موجود.');
    }

    const currentBalance = Number(teamRes.rows[0].balance ?? 0);
    const nextBalance = currentBalance + input.amount;
    if (!Number.isSafeInteger(nextBalance) || nextBalance < 0) {
      throw new AppError('failed-precondition', 'لا يمكن أن يصبح رصيد الفريق سالباً.');
    }

    const currentMissions = Number(teamRes.rows[0].missions_completed ?? 0);
    const nextMissions =
      entryType === 'mission_reward' && input.amount > 0 ? currentMissions + 1 : currentMissions;

    await tx.query(
      `UPDATE teams
       SET balance = $1, missions_completed = $2, updated_at = NOW()
       WHERE id = $3`,
      [nextBalance, nextMissions, input.teamId],
    );

    await tx.query(
      `INSERT INTO ledger (id, team_id, type, amount, reason, order_id, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, NULL, $6, NOW())`,
      [ledgerId, input.teamId, entryType, input.amount, input.reason, admin.uid],
    );

    await writeAuditLog(tx, {
      action: 'adjustCredit',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'team',
      targetId: input.teamId,
      details: {
        amount: input.amount,
        type: entryType,
        reason: input.reason,
        previousBalance: currentBalance,
        newBalance: nextBalance,
      },
    });

    return {
      teamId: input.teamId,
      newBalance: nextBalance,
      missionsCompleted: nextMissions,
      ledgerId,
    };
  });
}

async function bumpCatalogVersion(tx: QueryExecutor): Promise<number> {
  const defaults = getDefaultSettings();
  const res = await tx.query<{ catalog_version: number }>(
    `INSERT INTO settings (
      id, store_open, event_name, handout_point_text,
      catalog_version, leaderboard_enabled, ark_progress_rule, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
    ON CONFLICT (id) DO UPDATE SET
      catalog_version = settings.catalog_version + 1,
      updated_at = NOW()
    RETURNING catalog_version`,
    [
      SETTINGS_ROW_ID,
      defaults.storeOpen,
      defaults.eventName,
      defaults.handoutPointText,
      defaults.catalogVersion + 1,
      defaults.leaderboardEnabled,
      JSON.stringify(defaults.arkProgressRule),
    ],
  );
  return res.rows[0]?.catalog_version ?? defaults.catalogVersion + 1;
}

export async function handleUpsertProduct(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(UpsertProductSchema, rawData);

  const isNew = !input.productId;
  const productId = input.productId ?? `prod_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  const result = await runTx(async (tx) => {
    await tx.query(
      `INSERT INTO products (
        id, name, description, category, price, max_per_order,
        active, sort_order, image_key, image_url, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        category = EXCLUDED.category,
        price = EXCLUDED.price,
        max_per_order = EXCLUDED.max_per_order,
        active = EXCLUDED.active,
        sort_order = EXCLUDED.sort_order,
        image_key = EXCLUDED.image_key,
        image_url = EXCLUDED.image_url,
        updated_at = NOW()`,
      [
        productId,
        input.name,
        input.description,
        input.category,
        input.price,
        input.maxPerOrder,
        input.active,
        input.sortOrder,
        input.imageKey,
        input.imageUrl ?? null,
      ],
    );

    if (input.stock !== undefined) {
      await tx.query(
        `INSERT INTO inventory (product_id, stock, initial_stock, updated_at)
         VALUES ($1, $2, $2, NOW())
         ON CONFLICT (product_id) DO UPDATE SET
           initial_stock = GREATEST(EXCLUDED.stock, inventory.initial_stock + (EXCLUDED.stock - inventory.stock)),
           stock = EXCLUDED.stock,
           updated_at = NOW()`,
        [productId, input.stock],
      );
    } else {
      await tx.query(
        `INSERT INTO inventory (product_id, stock, initial_stock, updated_at)
         VALUES ($1, 0, 0, NOW())
         ON CONFLICT (product_id) DO NOTHING`,
        [productId],
      );
    }

    const nextCatalogVersion = await bumpCatalogVersion(tx);

    await writeAuditLog(tx, {
      action: isNew ? 'createProduct' : 'updateProduct',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'product',
      targetId: productId,
      details: {
        name: input.name,
        category: input.category,
        price: input.price,
        maxPerOrder: input.maxPerOrder,
        active: input.active,
        stock: input.stock,
        catalogVersion: nextCatalogVersion,
      },
    });

    return {
      productId,
      catalogVersion: nextCatalogVersion,
    };
  });

  invalidateSettingsCache();
  return result;
}

export async function handleBulkImportProducts(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(BulkImportProductsSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  const result = await runTx(async (tx) => {
    const createdIds: string[] = [];

    for (const item of input.products) {
      const productId = `prod_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const stockValue = item.stock ?? 0;

      await tx.query(
        `INSERT INTO products (
          id, name, description, category, price, max_per_order,
          active, sort_order, image_key, image_url, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())`,
        [
          productId,
          item.name,
          item.description,
          item.category,
          item.price,
          item.maxPerOrder,
          item.active,
          item.sortOrder,
          item.imageKey,
          item.imageUrl ?? null,
        ],
      );

      await tx.query(
        `INSERT INTO inventory (product_id, stock, initial_stock, updated_at)
         VALUES ($1, $2, $2, NOW())`,
        [productId, stockValue],
      );

      createdIds.push(productId);
    }

    const nextCatalogVersion = await bumpCatalogVersion(tx);

    await writeAuditLog(tx, {
      action: 'bulkImportProducts',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'product',
      targetId: 'bulk',
      details: {
        importedCount: createdIds.length,
        catalogVersion: nextCatalogVersion,
      },
    });

    return {
      importedCount: createdIds.length,
      productIds: createdIds,
      catalogVersion: nextCatalogVersion,
    };
  });

  invalidateSettingsCache();
  return result;
}

export async function handleSetProductActive(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(SetProductActiveSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  const result = await runTx(async (tx) => {
    const prodRes = await tx.query<{ name: string }>(
      'UPDATE products SET active = $1, updated_at = NOW() WHERE id = $2 RETURNING name',
      [input.active, input.productId],
    );
    if (!prodRes.rowCount || !prodRes.rows[0]) {
      throw new AppError('not-found', 'المنتج غير موجود.');
    }

    const nextCatalogVersion = await bumpCatalogVersion(tx);

    await writeAuditLog(tx, {
      action: 'setProductActive',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'product',
      targetId: input.productId,
      details: {
        name: prodRes.rows[0].name,
        active: input.active,
        catalogVersion: nextCatalogVersion,
      },
    });

    return {
      productId: input.productId,
      active: input.active,
      catalogVersion: nextCatalogVersion,
    };
  });

  invalidateSettingsCache();
  return result;
}

export async function handleUpdateOrderStatus(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(UpdateOrderStatusSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  return runTx(async (tx) => {
    const orderRes = await tx.query<{ status: string; order_number: string }>(
      'SELECT status, order_number FROM orders WHERE id = $1 FOR UPDATE',
      [input.orderId],
    );
    if (!orderRes.rowCount || !orderRes.rows[0]) {
      throw new AppError('not-found', 'الطلب غير موجود.');
    }

    const currentStatus = orderRes.rows[0].status;
    if (currentStatus === 'cancelled') {
      throw new AppError('failed-precondition', 'لا يمكن تعديل طلب ملغى.');
    }
    if (currentStatus === 'delivered' && input.status !== 'delivered') {
      throw new AppError('failed-precondition', 'لا يمكن إرجاع حالة طلب تم تسليمه بالفعل.');
    }
    if (currentStatus === input.status) {
      return {
        orderId: input.orderId,
        status: currentStatus,
        changed: false,
      };
    }

    await tx.query('UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2', [
      input.status,
      input.orderId,
    ]);

    await writeAuditLog(tx, {
      action: 'updateOrderStatus',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'order',
      targetId: input.orderId,
      details: {
        orderNumber: orderRes.rows[0].order_number,
        previousStatus: currentStatus,
        newStatus: input.status,
      },
    });

    return {
      orderId: input.orderId,
      status: input.status,
      changed: true,
    };
  });
}

export async function handleCancelOrder(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(CancelOrderSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  return runTx(async (tx) => {
    const orderRes = await tx.query<{
      status: string;
      team_id: string;
      order_number: string;
      total: number;
      items: Array<{ productId?: string; qty?: number }>;
    }>('SELECT status, team_id, order_number, total, items FROM orders WHERE id = $1 FOR UPDATE', [
      input.orderId,
    ]);
    if (!orderRes.rowCount || !orderRes.rows[0]) {
      throw new AppError('not-found', 'الطلب غير موجود.');
    }

    const order = orderRes.rows[0];
    if (order.status === 'cancelled') {
      return {
        orderId: input.orderId,
        status: 'cancelled',
        alreadyCancelled: true,
        refundedAmount: 0,
      };
    }
    if (order.status === 'delivered') {
      throw new AppError('failed-precondition', 'لا يمكن إلغاء طلب تم تسليمه بالفعل.');
    }

    const orderTotal = Number(order.total ?? 0);
    if (!Number.isInteger(orderTotal) || orderTotal < 0) {
      throw new AppError('failed-precondition', 'قيمة الطلب غير صالحة للاسترداد.');
    }

    const teamRes = await tx.query<{ balance: number; purchases_completed: number }>(
      'SELECT balance, purchases_completed FROM teams WHERE id = $1 FOR UPDATE',
      [order.team_id],
    );
    if (!teamRes.rowCount || !teamRes.rows[0]) {
      throw new AppError('not-found', 'الفريق المرتبط بالطلب غير موجود.');
    }

    const itemsToRestore = (Array.isArray(order.items) ? order.items : [])
      .filter(
        (i): i is { productId: string; qty: number } =>
          typeof i.productId === 'string' &&
          typeof i.qty === 'number' &&
          Number.isInteger(i.qty) &&
          i.qty > 0,
      )
      .sort((a, b) => a.productId.localeCompare(b.productId));

    if (itemsToRestore.length > 0) {
      const productIds = itemsToRestore.map((i) => i.productId);
      await tx.query(
        'SELECT product_id FROM inventory WHERE product_id = ANY($1::text[]) ORDER BY product_id ASC FOR UPDATE',
        [productIds],
      );

      for (const item of itemsToRestore) {
        await tx.query(
          'UPDATE inventory SET stock = stock + $1, updated_at = NOW() WHERE product_id = $2',
          [item.qty, item.productId],
        );
      }
    }

    const currentBalance = Number(teamRes.rows[0].balance ?? 0);
    const nextBalance = currentBalance + orderTotal;
    const nextPurchases = Math.max(0, Number(teamRes.rows[0].purchases_completed ?? 0) - 1);

    await tx.query(
      'UPDATE teams SET balance = $1, purchases_completed = $2, updated_at = NOW() WHERE id = $3',
      [nextBalance, nextPurchases, order.team_id],
    );

    await tx.query(
      `INSERT INTO ledger (id, team_id, type, amount, reason, order_id, created_by, created_at)
       VALUES ($1, $2, 'refund', $3, $4, $5, $6, NOW())`,
      [
        randomUUID(),
        order.team_id,
        orderTotal,
        input.reason ?? `استرداد قيمة طلب ملغى ${order.order_number}`,
        input.orderId,
        admin.uid,
      ],
    );

    await tx.query("UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1", [
      input.orderId,
    ]);

    await writeAuditLog(tx, {
      action: 'cancelOrder',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'order',
      targetId: input.orderId,
      details: {
        orderNumber: order.order_number,
        teamId: order.team_id,
        previousStatus: order.status,
        refundedAmount: orderTotal,
        reason: input.reason ?? 'إلغاء من المشرف',
      },
    });

    return {
      orderId: input.orderId,
      status: 'cancelled',
      alreadyCancelled: false,
      refundedAmount: orderTotal,
      teamId: order.team_id,
    };
  });
}

export async function handleSetStoreOpen(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: AdminHandlerDeps,
) {
  const admin = requireAdmin(actor);
  const input = parseInput(SetStoreOpenSchema, rawData);

  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);
  const result = await runTx(async (tx) => {
    const existingRes = await tx.query<{
      store_open: boolean;
      event_name: string;
      handout_point_text: string;
      catalog_version: number;
      leaderboard_enabled: boolean;
      ark_progress_rule: { missionsPerLayer: number; includePurchases: boolean };
      updated_at: Date | string;
    }>(
      `SELECT store_open, event_name, handout_point_text, catalog_version,
              leaderboard_enabled, ark_progress_rule, updated_at
       FROM settings WHERE id = $1 FOR UPDATE`,
      [SETTINGS_ROW_ID],
    );

    const defaults = getDefaultSettings();
    const existing = existingRes.rows[0] ? mapSettingsRow(existingRes.rows[0]) : defaults;

    const nextSettings = {
      storeOpen: input.storeOpen,
      eventName: input.eventName ?? existing.eventName,
      handoutPointText: input.handoutPointText ?? existing.handoutPointText,
      catalogVersion: existing.catalogVersion,
      leaderboardEnabled: input.leaderboardEnabled ?? existing.leaderboardEnabled,
      arkProgressRule: input.arkProgressRule ?? existing.arkProgressRule,
    };

    await tx.query(
      `INSERT INTO settings (
        id, store_open, event_name, handout_point_text,
        catalog_version, leaderboard_enabled, ark_progress_rule, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE SET
        store_open = EXCLUDED.store_open,
        event_name = EXCLUDED.event_name,
        handout_point_text = EXCLUDED.handout_point_text,
        leaderboard_enabled = EXCLUDED.leaderboard_enabled,
        ark_progress_rule = EXCLUDED.ark_progress_rule,
        updated_at = NOW()`,
      [
        SETTINGS_ROW_ID,
        nextSettings.storeOpen,
        nextSettings.eventName,
        nextSettings.handoutPointText,
        nextSettings.catalogVersion,
        nextSettings.leaderboardEnabled,
        JSON.stringify(nextSettings.arkProgressRule),
      ],
    );

    await writeAuditLog(tx, {
      action: 'setStoreOpen',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetType: 'settings',
      targetId: SETTINGS_ROW_ID,
      details: {
        storeOpen: nextSettings.storeOpen,
        leaderboardEnabled: nextSettings.leaderboardEnabled,
        eventName: nextSettings.eventName,
        arkProgressRule: nextSettings.arkProgressRule,
      },
    });

    return {
      ...nextSettings,
      updatedAt: new Date().toISOString(),
    };
  });

  invalidateSettingsCache();
  return result;
}
