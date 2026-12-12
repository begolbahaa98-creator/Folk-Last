import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { closePool, ensureSchemaAndSeed, type QueryExecutor } from '../server/db.ts';

export interface ReconciliationResult {
  ok: boolean;
  checkedTeams: number;
  checkedProducts: number;
  checkedOrders: number;
  problems: string[];
}

export async function reconcileDatabase(db: QueryExecutor): Promise<ReconciliationResult> {
  const problems: string[] = [];

  const [teamsRes, ledgerAggRes, invRes, ordersRes, ledgerOrderRes] = await Promise.all([
    db.query<{ id: string; name: string; balance: number }>(
      'SELECT id, name, balance FROM teams ORDER BY id ASC',
    ),
    db.query<{ team_id: string; ledger_sum: number }>(
      'SELECT team_id, COALESCE(SUM(amount), 0)::int AS ledger_sum FROM ledger GROUP BY team_id',
    ),
    db.query<{
      product_id: string;
      name: string | null;
      stock: number;
      initial_stock: number;
    }>(
      `SELECT i.product_id, p.name, i.stock, i.initial_stock
       FROM inventory i
       LEFT JOIN products p ON p.id = i.product_id
       ORDER BY i.product_id ASC`,
    ),
    db.query<{
      id: string;
      team_id: string;
      order_number: string;
      status: string;
      total: number;
      items: Array<{ productId?: string; qty?: number; lineTotal?: number }>;
    }>('SELECT id, team_id, order_number, status, total, items FROM orders ORDER BY created_at ASC'),
    db.query<{
      order_id: string;
      purchase_sum: number;
      refund_sum: number;
    }>(
      `SELECT
         order_id,
         COALESCE(SUM(CASE WHEN type = 'purchase' THEN amount ELSE 0 END), 0)::int AS purchase_sum,
         COALESCE(SUM(CASE WHEN type = 'refund' THEN amount ELSE 0 END), 0)::int AS refund_sum
       FROM ledger
       WHERE order_id IS NOT NULL
       GROUP BY order_id`,
    ),
  ]);

  const ledgerSumByTeam = new Map(
    ledgerAggRes.rows.map((r) => [r.team_id, Number(r.ledger_sum ?? 0)]),
  );

  for (const team of teamsRes.rows) {
    const balance = Number(team.balance ?? 0);
    const ledgerSum = ledgerSumByTeam.get(team.id) ?? 0;

    if (!Number.isInteger(balance) || balance < 0) {
      problems.push(`Team ${team.id} (${team.name}) has invalid negative balance: ${balance}`);
    }
    if (ledgerSum !== balance) {
      problems.push(
        `Team ${team.id} (${team.name}) ledger sum (${ledgerSum}) !== balance (${balance})`,
      );
    }
  }

  const orderedQtyByProduct = new Map<string, number>();
  const ledgerByOrder = new Map(ledgerOrderRes.rows.map((r) => [r.order_id, r]));

  for (const order of ordersRes.rows) {
    const orderTotal = Number(order.total ?? 0);
    const items = Array.isArray(order.items) ? order.items : [];
    const itemsSum = items.reduce((sum, item) => sum + Number(item.lineTotal ?? 0), 0);

    if (!Number.isInteger(orderTotal) || orderTotal < 0) {
      problems.push(`Order ${order.id} (${order.order_number}) has invalid total: ${orderTotal}`);
    }
    if (itemsSum !== orderTotal) {
      problems.push(
        `Order ${order.id} (${order.order_number}) items lineTotal sum (${itemsSum}) !== order.total (${orderTotal})`,
      );
    }

    const orderLedger = ledgerByOrder.get(order.id);
    if (!orderLedger || orderLedger.purchase_sum !== -orderTotal) {
      problems.push(
        `Order ${order.id} (${order.order_number}) missing/mismatched purchase ledger entry (expected ${-orderTotal}, got ${orderLedger?.purchase_sum ?? 0})`,
      );
    }

    if (order.status === 'cancelled') {
      if (!orderLedger || orderLedger.refund_sum !== orderTotal) {
        problems.push(
          `Cancelled order ${order.id} (${order.order_number}) missing/mismatched refund ledger entry (expected ${orderTotal}, got ${orderLedger?.refund_sum ?? 0})`,
        );
      }
      continue;
    }

    if (orderLedger && orderLedger.refund_sum !== 0) {
      problems.push(
        `Non-cancelled order ${order.id} (${order.order_number}) unexpectedly has refund ledger entries (${orderLedger.refund_sum})`,
      );
    }

    for (const item of items) {
      const productId = typeof item.productId === 'string' ? item.productId : '';
      const qty = Number(item.qty ?? 0);
      if (!productId || !Number.isInteger(qty) || qty <= 0) {
        problems.push(`Order ${order.id} contains invalid item snapshot`);
        continue;
      }
      orderedQtyByProduct.set(productId, (orderedQtyByProduct.get(productId) ?? 0) + qty);
    }
  }

  for (const inv of invRes.rows) {
    const stock = Number(inv.stock ?? 0);
    const initialStock = Number(inv.initial_stock ?? 0);
    const orderedQty = orderedQtyByProduct.get(inv.product_id) ?? 0;
    const label = inv.name ? `${inv.product_id} (${inv.name})` : inv.product_id;

    if (!Number.isInteger(stock) || stock < 0) {
      problems.push(`Product ${label} has negative stock: ${stock}`);
    }
    if (!Number.isInteger(initialStock) || initialStock < 0) {
      problems.push(`Product ${label} has negative initial_stock: ${initialStock}`);
    }
    if (orderedQty + stock !== initialStock) {
      problems.push(
        `Product ${label} stock mismatch: ordered (${orderedQty}) + remaining (${stock}) = ${orderedQty + stock} !== initial_stock (${initialStock})`,
      );
    }
  }

  return {
    ok: problems.length === 0,
    checkedTeams: teamsRes.rows.length,
    checkedProducts: invRes.rows.length,
    checkedOrders: ordersRes.rows.length,
    problems,
  };
}

async function runCli() {
  const pool = await ensureSchemaAndSeed();
  const report = await reconcileDatabase(pool);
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
      console.error(
        'Reconciliation failed:',
        err instanceof Error ? err.message : String(err),
      );
      process.exitCode = 1;
    })
    .finally(() => {
      void closePool();
    });
}
