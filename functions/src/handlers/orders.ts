import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { COLLECTIONS, ORDER_COOLDOWN_MS } from '../constants.js';
import { generateOrderNumber } from '../lib/codes.js';
import { getCachedSettings } from '../lib/settingsCache.js';
import {
  PlaceOrderSchema,
  parseInput,
  requireTeam,
  type AuthContextLike,
} from '../lib/validators.js';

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

export async function handlePlaceOrder(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  deps: { db: Firestore; nowMs?: () => number },
): Promise<PlaceOrderResult> {
  const { teamId } = requireTeam(auth);
  const input = parseInput(PlaceOrderSchema, rawData);
  const nowProvider = deps.nowMs ?? (() => Date.now());

  const settings = await getCachedSettings(deps.db, nowProvider());
  if (!settings.storeOpen) {
    throw new HttpsError('failed-precondition', 'المتجر مغلق حالياً ولا يمكن إرسال طلبات.', {
      reasonCode: 'store_closed',
    });
  }

  const orderId = `${teamId}_${input.idempotencyKey}`;

  return deps.db.runTransaction(async (tx) => {
    const teamRef = deps.db.collection(COLLECTIONS.TEAMS).doc(teamId);
    const orderRef = deps.db.collection(COLLECTIONS.ORDERS).doc(orderId);

    const [teamSnap, existingOrderSnap] = await Promise.all([tx.get(teamRef), tx.get(orderRef)]);

    if (!teamSnap.exists || teamSnap.get('active') !== true) {
      throw new HttpsError('permission-denied', 'حساب الفريق غير نشط أو غير موجود.');
    }

    const currentBalanceRaw = teamSnap.get('balance');
    const currentBalance =
      typeof currentBalanceRaw === 'number' && Number.isInteger(currentBalanceRaw)
        ? currentBalanceRaw
        : 0;

    // Idempotency replay: return the existing order and charge nothing
    if (existingOrderSnap.exists) {
      const existingData = existingOrderSnap.data() ?? {};
      const createdAtTs = existingData.createdAt as Timestamp | undefined;
      return {
        orderId: existingOrderSnap.id,
        orderNumber: String(existingData.orderNumber ?? ''),
        items: Array.isArray(existingData.items)
          ? (existingData.items as OrderItemSnapshotResult[])
          : [],
        total: Number(existingData.total ?? 0),
        status: String(existingData.status ?? 'new'),
        newBalance: currentBalance,
        createdAtMs: createdAtTs ? createdAtTs.toMillis() : nowProvider(),
        replayed: true,
      };
    }

    const nowMs = nowProvider();
    const lastOrderAt = teamSnap.get('lastOrderAt') as Timestamp | null | undefined;
    if (lastOrderAt && nowMs - lastOrderAt.toMillis() < ORDER_COOLDOWN_MS) {
      throw new HttpsError('resource-exhausted', 'يرجى الانتظار بضع ثوانٍ قبل إرسال طلب جديد.');
    }

    // Read all products and inventory documents before any write
    const productRefs = input.items.map((item) =>
      deps.db.collection(COLLECTIONS.PRODUCTS).doc(item.productId),
    );
    const inventoryRefs = input.items.map((item) =>
      deps.db.collection(COLLECTIONS.INVENTORY).doc(item.productId),
    );

    const [productSnaps, inventorySnaps] = await Promise.all([
      Promise.all(productRefs.map((ref) => tx.get(ref))),
      Promise.all(inventoryRefs.map((ref) => tx.get(ref))),
    ]);

    const itemSnapshots: OrderItemSnapshotResult[] = [];
    const inventoryUpdates: Array<{
      ref: FirebaseFirestore.DocumentReference;
      nextStock: number;
    }> = [];
    let total = 0;

    for (let i = 0; i < input.items.length; i += 1) {
      const requested = input.items[i];
      const productSnap = productSnaps[i];
      const inventorySnap = inventorySnaps[i];

      if (!productSnap.exists) {
        throw new HttpsError('failed-precondition', 'أحد الأصناف المطلوبة غير موجود.', {
          reasonCode: 'product_unavailable',
          productId: requested.productId,
        });
      }

      const productName = String(productSnap.get('name') ?? '');
      const isActive = productSnap.get('active') === true;
      if (!isActive) {
        throw new HttpsError('failed-precondition', `الصنف غير متاح حالياً: ${productName}`, {
          reasonCode: 'product_unavailable',
          productId: requested.productId,
          productName,
        });
      }

      const unitPrice = productSnap.get('price');
      const maxPerOrder = productSnap.get('maxPerOrder');
      if (
        typeof unitPrice !== 'number' ||
        !Number.isInteger(unitPrice) ||
        unitPrice <= 0 ||
        typeof maxPerOrder !== 'number' ||
        !Number.isInteger(maxPerOrder) ||
        maxPerOrder <= 0
      ) {
        throw new HttpsError(
          'failed-precondition',
          `بيانات التسعير غير صالحة للصنف: ${productName}`,
        );
      }

      if (requested.qty > maxPerOrder) {
        throw new HttpsError(
          'failed-precondition',
          `الحد الأقصى للطلب الواحد من (${productName}) هو ${maxPerOrder}.`,
          {
            reasonCode: 'max_per_order',
            productId: requested.productId,
            productName,
            maxPerOrder,
          },
        );
      }

      if (!inventorySnap.exists) {
        throw new HttpsError(
          'failed-precondition',
          `الكمية المتوفرة غير كافية للصنف: ${productName}`,
          {
            reasonCode: 'out_of_stock',
            productId: requested.productId,
            productName,
            availableStock: 0,
          },
        );
      }

      const currentStock = inventorySnap.get('stock');
      if (
        typeof currentStock !== 'number' ||
        !Number.isInteger(currentStock) ||
        currentStock < requested.qty
      ) {
        throw new HttpsError(
          'failed-precondition',
          `الكمية المتوفرة غير كافية للصنف: ${productName}`,
          {
            reasonCode: 'out_of_stock',
            productId: requested.productId,
            productName,
            availableStock:
              typeof currentStock === 'number' && Number.isInteger(currentStock)
                ? Math.max(0, currentStock)
                : 0,
          },
        );
      }

      const lineTotal = unitPrice * requested.qty;
      if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(total + lineTotal)) {
        throw new HttpsError('failed-precondition', 'إجمالي الطلب خارج النطاق المسموح.');
      }

      total += lineTotal;
      itemSnapshots.push({
        productId: requested.productId,
        name: productName,
        unitPrice,
        qty: requested.qty,
        lineTotal,
      });
      inventoryUpdates.push({
        ref: inventorySnap.ref,
        nextStock: currentStock - requested.qty,
      });
    }

    if (currentBalance < total) {
      throw new HttpsError('failed-precondition', 'رصيد الفريق غير كافٍ لإتمام هذا الطلب.', {
        reasonCode: 'insufficient_balance',
        currentBalance,
        requiredTotal: total,
      });
    }

    // Reserve a unique short human-friendly order number using create-only doc
    let chosenOrderNumber: string | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateOrderNumber();
      const candidateRef = deps.db.collection(COLLECTIONS.ORDER_NUMBERS).doc(candidate);
      const candidateSnap = await tx.get(candidateRef);
      if (!candidateSnap.exists) {
        chosenOrderNumber = candidate;
        break;
      }
    }
    if (!chosenOrderNumber) {
      throw new HttpsError('aborted', 'تعذر حجز رقم طلب فريد، يرجى المحاولة مجدداً.');
    }

    const currentPurchasesRaw = teamSnap.get('purchasesCompleted');
    const currentPurchases =
      typeof currentPurchasesRaw === 'number' &&
      Number.isInteger(currentPurchasesRaw) &&
      currentPurchasesRaw >= 0
        ? currentPurchasesRaw
        : 0;

    const nowTs = Timestamp.fromMillis(nowMs);
    const teamName = String(teamSnap.get('name') ?? '');
    const newBalance = currentBalance - total;

    const orderNumberRef = deps.db.collection(COLLECTIONS.ORDER_NUMBERS).doc(chosenOrderNumber);
    const ledgerRef = deps.db.collection(COLLECTIONS.LEDGER).doc();

    // Execute all writes atomically
    for (const inv of inventoryUpdates) {
      tx.update(inv.ref, {
        stock: inv.nextStock,
        updatedAt: nowTs,
      });
    }

    tx.set(ledgerRef, {
      id: ledgerRef.id,
      teamId,
      type: 'purchase',
      amount: -total,
      reason: `شراء مستلزمات — طلب ${chosenOrderNumber}`,
      orderId,
      createdBy: teamId,
      createdAt: nowTs,
    });

    tx.update(teamRef, {
      balance: newBalance,
      purchasesCompleted: currentPurchases + 1,
      lastOrderAt: nowTs,
      updatedAt: nowTs,
    });

    tx.create(orderNumberRef, {
      orderId,
      teamId,
      createdAt: nowTs,
    });

    tx.create(orderRef, {
      id: orderId,
      teamId,
      teamName,
      idempotencyKey: input.idempotencyKey,
      items: itemSnapshots,
      total,
      status: 'new',
      orderNumber: chosenOrderNumber,
      createdAt: nowTs,
      updatedAt: nowTs,
    });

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
