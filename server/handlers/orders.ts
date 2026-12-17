import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { ORDER_COOLDOWN_MS } from '../constants.js';
import type { QueryExecutor } from '../db.js';
import { AppError } from '../errors.js';
import { generateOrderNumber } from '../lib/codes.js';
import { getCachedSettings } from '../lib/settingsCache.js';
import { PlaceOrderSchema, parseInput, requireTeam, type SessionActor } from '../lib/validators.js';

export interface OrderItemSnapshotResult {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
}

export interface PlaceOrderResult {
  orderId: string;
  orderNumber: string;
  items: OrderItemSnapshotResult[];
  total: number;
  status: string;
  newBalance: number;
  createdAtMs: number;
  replayed: boolean;
}

export type TransactionRunner = <T>(fn: (tx: QueryExecutor) => Promise<T>) => Promise<T>;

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

export async function handlePlaceOrder(
  rawData: unknown,
  actor: SessionActor | null | undefined,
  deps: {
    db: Pool | QueryExecutor;
    runTransaction?: TransactionRunner;
    nowMs?: () => number;
  },
): Promise<PlaceOrderResult> {
  const { teamId } = requireTeam(actor);
  const input = parseInput(PlaceOrderSchema, rawData);
  const nowProvider = deps.nowMs ?? (() => Date.now());

  const settings = await getCachedSettings(deps.db, nowProvider());
  if (!settings.storeOpen) {
    throw new AppError('failed-precondition', 'المتجر مغلق حالياً ولا يمكن إرسال طلبات.', {
      reasonCode: 'store_closed',
    });
  }

  const orderId = `${teamId}_${input.idempotencyKey}`;
  const runTx = deps.runTransaction ?? defaultTxRunner(deps.db as Pool);

  return runTx(async (tx) => {
    const teamRes = await tx.query<{
      id: string;
      name: string;
      active: boolean;
      balance: number;
      purchases_completed: number;
      last_order_at: Date | string | null;
    }>(
      `SELECT id, name, active, balance, purchases_completed, last_order_at
       FROM teams
       WHERE id = $1
       FOR UPDATE`,
      [teamId],
    );

    const teamRow = teamRes.rows[0];
    if (!teamRow || teamRow.active !== true) {
      throw new AppError('permission-denied', 'حساب الفريق غير نشط أو غير موجود.');
    }

    const currentBalance =
      typeof teamRow.balance === 'number' && Number.isInteger(teamRow.balance)
        ? teamRow.balance
        : 0;

    // Idempotency replay: return existing order and charge nothing
    const existingOrderRes = await tx.query<{
      id: string;
      order_number: string;
      items: OrderItemSnapshotResult[];
      total: number;
      status: string;
      created_at: Date | string;
    }>(
      `SELECT id, order_number, items, total, status, created_at
       FROM orders
       WHERE id = $1
       LIMIT 1`,
      [orderId],
    );

    if (existingOrderRes.rowCount && existingOrderRes.rows[0]) {
      const existing = existingOrderRes.rows[0];
      return {
        orderId: existing.id,
        orderNumber: existing.order_number,
        items: Array.isArray(existing.items) ? existing.items : [],
        total: Number(existing.total ?? 0),
        status: existing.status || 'new',
        newBalance: currentBalance,
        createdAtMs: existing.created_at ? new Date(existing.created_at).getTime() : nowProvider(),
        replayed: true,
      };
    }

    const nowMs = nowProvider();
    if (teamRow.last_order_at) {
      const lastOrderMs = new Date(teamRow.last_order_at).getTime();
      if (Number.isFinite(lastOrderMs) && nowMs - lastOrderMs < ORDER_COOLDOWN_MS) {
        throw new AppError('resource-exhausted', 'يرجى الانتظار بضع ثوانٍ قبل إرسال طلب جديد.');
      }
    }

    const productIds = input.items.map((i) => i.productId);
    const [productsRes, inventoryRes] = await Promise.all([
      tx.query<{
        id: string;
        name: string;
        price: number;
        max_per_order: number;
        active: boolean;
      }>(
        `SELECT id, name, price, max_per_order, active
         FROM products
         WHERE id = ANY($1::text[])`,
        [productIds],
      ),
      tx.query<{ product_id: string; stock: number }>(
        `SELECT product_id, stock
         FROM inventory
         WHERE product_id = ANY($1::text[])
         ORDER BY product_id ASC
         FOR UPDATE`,
        [productIds],
      ),
    ]);

    const productById = new Map(productsRes.rows.map((p) => [p.id, p]));
    const stockById = new Map(inventoryRes.rows.map((i) => [i.product_id, i.stock]));

    const itemSnapshots: OrderItemSnapshotResult[] = [];
    const inventoryUpdates: Array<{ productId: string; nextStock: number }> = [];
    let total = 0;

    for (const requested of input.items) {
      const product = productById.get(requested.productId);
      if (!product) {
        throw new AppError('failed-precondition', 'أحد الأصناف المطلوبة غير موجود.', {
          reasonCode: 'product_unavailable',
          productId: requested.productId,
        });
      }

      if (product.active !== true) {
        throw new AppError('failed-precondition', `الصنف غير متاح حالياً: ${product.name}`, {
          reasonCode: 'product_unavailable',
          productId: requested.productId,
          productName: product.name,
        });
      }

      if (
        !Number.isInteger(product.price) ||
        product.price <= 0 ||
        !Number.isInteger(product.max_per_order) ||
        product.max_per_order <= 0
      ) {
        throw new AppError(
          'failed-precondition',
          `بيانات التسعير غير صالحة للصنف: ${product.name}`,
        );
      }

      if (requested.qty > product.max_per_order) {
        throw new AppError(
          'failed-precondition',
          `الحد الأقصى للطلب الواحد من (${product.name}) هو ${product.max_per_order}.`,
          {
            reasonCode: 'max_per_order',
            productId: requested.productId,
            productName: product.name,
            maxPerOrder: product.max_per_order,
          },
        );
      }

      const currentStock = stockById.get(requested.productId);
      if (
        typeof currentStock !== 'number' ||
        !Number.isInteger(currentStock) ||
        currentStock < requested.qty
      ) {
        throw new AppError(
          'failed-precondition',
          `الكمية المتوفرة غير كافية للصنف: ${product.name}`,
          {
            reasonCode: 'out_of_stock',
            productId: requested.productId,
            productName: product.name,
            availableStock:
              typeof currentStock === 'number' && Number.isInteger(currentStock)
                ? Math.max(0, currentStock)
                : 0,
          },
        );
      }

      const lineTotal = product.price * requested.qty;
      if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(total + lineTotal)) {
        throw new AppError('failed-precondition', 'إجمالي الطلب خارج النطاق المسموح.');
      }

      total += lineTotal;
      itemSnapshots.push({
        productId: requested.productId,
        name: product.name,
        unitPrice: product.price,
        qty: requested.qty,
        lineTotal,
      });
      inventoryUpdates.push({
        productId: requested.productId,
        nextStock: currentStock - requested.qty,
      });
    }

    if (currentBalance < total) {
      throw new AppError('failed-precondition', 'رصيد الفريق غير كافٍ لإتمام هذا الطلب.', {
        reasonCode: 'insufficient_balance',
        currentBalance,
        requiredTotal: total,
      });
    }

    let chosenOrderNumber: string | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateOrderNumber();
      const conflict = await tx.query('SELECT 1 FROM orders WHERE order_number = $1 LIMIT 1', [
        candidate,
      ]);
      if (!conflict.rowCount) {
        chosenOrderNumber = candidate;
        break;
      }
    }
    if (!chosenOrderNumber) {
      throw new AppError('aborted', 'تعذر حجز رقم طلب فريد، يرجى المحاولة مجدداً.');
    }

    const nowDate = new Date(nowMs);
    const newBalance = currentBalance - total;
    const nextPurchases = Math.max(0, Number(teamRow.purchases_completed ?? 0)) + 1;

    for (const inv of inventoryUpdates) {
      await tx.query('UPDATE inventory SET stock = $1, updated_at = $2 WHERE product_id = $3', [
        inv.nextStock,
        nowDate,
        inv.productId,
      ]);
    }

    await tx.query(
      `INSERT INTO orders (
        id, team_id, team_name, idempotency_key, items, total, status, order_number, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'new', $7, $8, $8)`,
      [
        orderId,
        teamId,
        teamRow.name,
        input.idempotencyKey,
        JSON.stringify(itemSnapshots),
        total,
        chosenOrderNumber,
        nowDate,
      ],
    );

    await tx.query(
      `INSERT INTO ledger (id, team_id, type, amount, reason, order_id, created_by, created_at)
       VALUES ($1, $2, 'purchase', $3, $4, $5, $6, $7)`,
      [
        randomUUID(),
        teamId,
        -total,
        `شراء مستلزمات — طلب ${chosenOrderNumber}`,
        orderId,
        teamId,
        nowDate,
      ],
    );

    await tx.query(
      `UPDATE teams
       SET balance = $1,
           purchases_completed = $2,
           last_order_at = $3,
           updated_at = $3
       WHERE id = $4`,
      [newBalance, nextPurchases, nowDate, teamId],
    );

    return {
      orderId,
      orderNumber: chosenOrderNumber,
      items: itemSnapshots,
      total,
      status: 'new',
      newBalance,
      createdAtMs: nowMs,
      replayed: false,
    };
  });
}
