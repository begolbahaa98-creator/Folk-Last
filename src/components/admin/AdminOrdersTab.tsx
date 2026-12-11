import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useMemo, useState, type FormEvent } from 'react';
import {
  adminCancelOrder,
  adminUpdateOrderStatus,
  formatAdminCallableError,
} from '../../features/admin/adminClient';
import { formatArabicTimestamp, getOrderStatusMeta } from '../../features/orders/orderDisplay';
import { getFirebaseDb } from '../../lib/firebase';
import { COLLECTIONS, type OrderDoc, type OrderStatus } from '../../types/firestore';
import { CheckIcon, CloseIcon, QrCodeIcon, SearchIcon } from '../icons';
import { Badge, Button, Card, Input, Modal, type BadgeTone } from '../ui';
import { AdminQrScannerModal } from './AdminQrScannerModal';

export interface AdminOrdersTabProps {
  liveOrders: OrderDoc[];
  liveOrdersLoading: boolean;
  lastLiveOrderCursor: QueryDocumentSnapshot | null;
  hasMoreThanLiveLimit: boolean;
  onNotify: (message: string, tone: 'success' | 'error' | 'info') => void;
}

type OrderFilter = 'all' | OrderStatus;

function statusBadgeTone(status: OrderStatus): BadgeTone {
  switch (status) {
    case 'new':
      return 'brass';
    case 'preparing':
      return 'warning';
    case 'delivered':
      return 'success';
    case 'cancelled':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function AdminOrdersTab({
  liveOrders,
  liveOrdersLoading,
  lastLiveOrderCursor,
  hasMoreThanLiveLimit,
  onNotify,
}: AdminOrdersTabProps) {
  const [statusFilter, setStatusFilter] = useState<OrderFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [handoutInput, setHandoutInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);

  // Older orders loaded on demand beyond the newest-50 live listener
  const [olderOrders, setOlderOrders] = useState<OrderDoc[]>([]);
  const [olderCursor, setOlderCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(true);

  // QR Scanner & focused handout modal
  const [scannerOpen, setScannerOpen] = useState(false);
  const [focusedOrder, setFocusedOrder] = useState<OrderDoc | null>(null);

  // Action busy state per order (prevents duplicate taps)
  const [actionBusyByOrderId, setActionBusyByOrderId] = useState<Record<string, boolean>>({});

  // Cancel confirmation modal
  const [cancelTarget, setCancelTarget] = useState<OrderDoc | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const combinedOrders = useMemo(() => {
    const seen = new Set<string>();
    const merged: OrderDoc[] = [];
    for (const order of liveOrders) {
      if (!seen.has(order.id)) {
        seen.add(order.id);
        merged.push(order);
      }
    }
    for (const order of olderOrders) {
      if (!seen.has(order.id)) {
        seen.add(order.id);
        merged.push(order);
      }
    }
    return merged;
  }, [liveOrders, olderOrders]);

  // Keep focusedOrder synced if live listener updates its status
  const activeFocusedOrder = useMemo(() => {
    if (!focusedOrder) return null;
    return combinedOrders.find((o) => o.id === focusedOrder.id) ?? focusedOrder;
  }, [focusedOrder, combinedOrders]);

  const counts = useMemo(() => {
    const map: Record<OrderFilter, number> = {
      all: combinedOrders.length,
      new: 0,
      preparing: 0,
      delivered: 0,
      cancelled: 0,
    };
    for (const order of combinedOrders) {
      if (order.status in map) {
        map[order.status] += 1;
      }
    }
    return map;
  }, [combinedOrders]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedOrders.filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (!q) return true;
      return (
        order.orderNumber.toLowerCase().includes(q) ||
        order.teamName.toLowerCase().includes(q) ||
        order.id.toLowerCase().includes(q)
      );
    });
  }, [combinedOrders, statusFilter, searchQuery]);

  const lookupOrderByCodeOrId = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) return;
    const upper = trimmed.toUpperCase();

    // 1. Check loaded orders first (0 extra Firestore reads)
    const inMemory = combinedOrders.find(
      (o) => o.id === trimmed || o.orderNumber.toUpperCase() === upper,
    );
    if (inMemory) {
      setFocusedOrder(inMemory);
      return;
    }

    // 2. Query Firestore on demand
    setLookupBusy(true);
    try {
      const db = getFirebaseDb();

      if (upper.startsWith('ARK-')) {
        const snap = await getDocs(
          query(collection(db, COLLECTIONS.ORDERS), where('orderNumber', '==', upper), limit(1)),
        );
        if (!snap.empty) {
          const d = snap.docs[0];
          setFocusedOrder({ ...(d.data() as Omit<OrderDoc, 'id'>), id: d.id });
          return;
        }
      } else {
        const directSnap = await getDoc(doc(db, COLLECTIONS.ORDERS, trimmed));
        if (directSnap.exists()) {
          setFocusedOrder({ ...(directSnap.data() as Omit<OrderDoc, 'id'>), id: directSnap.id });
          return;
        }
        const fallbackByNumber = await getDocs(
          query(collection(db, COLLECTIONS.ORDERS), where('orderNumber', '==', upper), limit(1)),
        );
        if (!fallbackByNumber.empty) {
          const d = fallbackByNumber.docs[0];
          setFocusedOrder({ ...(d.data() as Omit<OrderDoc, 'id'>), id: d.id });
          return;
        }
      }

      onNotify(`لم يتم العثور على طلب بالرمز: ${trimmed}`, 'error');
    } catch {
      onNotify('تعذر البحث عن الطلب حالياً.', 'error');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleHandoutSubmit = (event: FormEvent) => {
    event.preventDefault();
    void lookupOrderByCodeOrId(handoutInput);
  };

  const handleLoadOlder = async () => {
    const cursor = olderCursor ?? lastLiveOrderCursor;
    if (!cursor) return;
    setLoadingOlder(true);
    try {
      const db = getFirebaseDb();
      const snap = await getDocs(
        query(
          collection(db, COLLECTIONS.ORDERS),
          orderBy('createdAt', 'desc'),
          startAfter(cursor),
          limit(25),
        ),
      );
      const docs: OrderDoc[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<OrderDoc, 'id'>),
        id: d.id,
      }));
      setOlderOrders((prev) => [...prev, ...docs]);
      setOlderCursor(snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null);
      setHasMoreOlder(snap.docs.length === 25);
    } catch {
      onNotify('تعذر تحميل الطلبات الأقدم.', 'error');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleStatusChange = async (order: OrderDoc, nextStatus: 'preparing' | 'delivered') => {
    if (actionBusyByOrderId[order.id]) return;
    setActionBusyByOrderId((prev) => ({ ...prev, [order.id]: true }));
    try {
      await adminUpdateOrderStatus(order.id, nextStatus);
      setOlderOrders((prev) =>
        prev.map((item) => (item.id === order.id ? { ...item, status: nextStatus } : item)),
      );
      setFocusedOrder((prev) =>
        prev && prev.id === order.id ? { ...prev, status: nextStatus } : prev,
      );
      onNotify(
        nextStatus === 'preparing'
          ? `الطلب ${order.orderNumber} الآن قيد التجهيز.`
          : `تم تسليم الطلب ${order.orderNumber} بنجاح.`,
        'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر تحديث حالة الطلب.'), 'error');
    } finally {
      setActionBusyByOrderId((prev) => ({ ...prev, [order.id]: false }));
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || cancelling) return;
    const target = cancelTarget;
    setCancelling(true);
    setActionBusyByOrderId((prev) => ({ ...prev, [target.id]: true }));
    try {
      const res = await adminCancelOrder(target.id, cancelReason);
      setOlderOrders((prev) =>
        prev.map((item) => (item.id === target.id ? { ...item, status: 'cancelled' } : item)),
      );
      setFocusedOrder((prev) =>
        prev && prev.id === target.id ? { ...prev, status: 'cancelled' } : prev,
      );
      setCancelTarget(null);
      setCancelReason('');
      onNotify(
        res.alreadyCancelled
          ? `الطلب ${target.orderNumber} ملغى مسبقاً — لم تتكرر عملية الاسترداد.`
          : `تم إلغاء ${target.orderNumber} واسترداد ${res.refundedAmount} نقطة وإرجاع المخزون.`,
        res.alreadyCancelled ? 'info' : 'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر إلغاء الطلب.'), 'error');
    } finally {
      setCancelling(false);
      setActionBusyByOrderId((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const renderOrderActions = (order: OrderDoc) => {
    const busy = Boolean(actionBusyByOrderId[order.id]);
    if (order.status === 'delivered' || order.status === 'cancelled') {
      return null;
    }

    return (
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-wood-hairline)] pt-3">
        {order.status === 'new' && (
          <Button
            variant="outline"
            size="sm"
            loading={busy}
            onClick={() => void handleStatusChange(order, 'preparing')}
          >
            بدء التجهيز
          </Button>
        )}
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          icon={<CheckIcon size={15} />}
          onClick={() => void handleStatusChange(order, 'delivered')}
        >
          تم التسليم
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          icon={<CloseIcon size={14} />}
          className="text-[var(--color-danger)] hover:bg-[var(--color-danger-bg)]"
          onClick={() => {
            setCancelReason('');
            setCancelTarget(order);
          }}
        >
          إلغاء ورد النقاط
        </Button>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Handout Point Fast QR + OrderNumber Bar */}
      <Card variant="wood" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[var(--color-cream)]">
              نقطة التسليم السريع (QR أو رقم الطلب)
            </h2>
            <p className="text-xs text-[var(--color-cream-muted)]">
              امسح رمز QR من جوال الطليعة أو أدخل رقم الطلب (مثل ARK-7K3M9) لفتحه وتسليمه فوراً.
            </p>
          </div>
          <Button
            variant="primary"
            size="md"
            icon={<QrCodeIcon size={18} />}
            onClick={() => setScannerOpen(true)}
          >
            مسح رمز QR
          </Button>
        </div>

        <form onSubmit={handleHandoutSubmit} className="flex flex-col gap-2.5 sm:flex-row">
          <div className="flex-1">
            <Input
              aria-label="أدخل رقم الطلب أو معرفه"
              placeholder="مثال: ARK-7K3M9"
              value={handoutInput}
              onChange={(e) => setHandoutInput(e.target.value)}
              dir="ltr"
              className="font-mono uppercase"
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="md"
            loading={lookupBusy}
            icon={<SearchIcon size={16} />}
          >
            فتح الطلب
          </Button>
        </form>
      </Card>

      {/* Queue Filter Tabs & Search */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="تصفية الطلبات حسب الحالة"
          className="flex flex-wrap items-center gap-2"
        >
          {(
            [
              ['all', 'الكل'],
              ['new', 'جديد'],
              ['preparing', 'قيد التجهيز'],
              ['delivered', 'تم التسليم'],
              ['cancelled', 'ملغى'],
            ] as Array<[OrderFilter, string]>
          ).map(([key, label]) => {
            const active = statusFilter === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(key)}
                className={`min-h-[40px] cursor-pointer rounded-[var(--radius-md)] border px-3 text-xs font-bold tabular-nums transition-colors ${
                  active
                    ? 'border-[var(--color-brass)] bg-[var(--color-brass-soft)] text-[var(--text-accent-wood)]'
                    : 'border-[var(--border-wood-hairline)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:bg-[var(--surface-cream-muted)]'
                }`}
              >
                {label} ({counts[key]})
              </button>
            );
          })}
        </div>

        <div className="sm:w-72">
          <Input
            placeholder="تصفية سريعة برقم الطلب أو الطليعة..."
            leadingIcon={<SearchIcon size={15} />}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Live Queue List */}
      {liveOrdersLoading && combinedOrders.length === 0 ? (
        <Card variant="cream" className="py-10 text-center text-sm text-[var(--text-secondary)]">
          جارٍ الاتصال بطابور الطلبات الحي...
        </Card>
      ) : filteredOrders.length === 0 ? (
        <Card variant="cream" className="py-10 text-center text-sm text-[var(--text-secondary)]">
          لا توجد طلبات ضمن هذا التبويب حالياً.
        </Card>
      ) : (
        <div className="space-y-3.5">
          {filteredOrders.map((order) => {
            const meta = getOrderStatusMeta(order.status);
            return (
              <Card key={order.id} variant="cream" className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="ltr"
                        className="font-mono text-lg font-bold tracking-wider text-[var(--color-brass)] tabular-nums"
                      >
                        {order.orderNumber}
                      </span>
                      <Badge tone={statusBadgeTone(order.status)}>{meta.label}</Badge>
                    </div>
                    <p className="text-sm font-bold text-[var(--text-primary)]">{order.teamName}</p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {formatArabicTimestamp(order.createdAt)}
                    </p>
                  </div>

                  <div className="text-end">
                    <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      الإجمالي
                    </p>
                    <p className="font-display text-xl font-bold tabular-nums text-[var(--text-primary)]">
                      {order.total.toLocaleString('en-US')} نقطة
                    </p>
                  </div>
                </div>

                <ul className="divide-y divide-[var(--border-wood-hairline)] rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3">
                  {(order.items ?? []).map((item) => (
                    <li
                      key={`${order.id}-${item.productId}`}
                      className="flex items-center justify-between gap-2 py-2 text-xs sm:text-sm"
                    >
                      <span className="font-medium text-[var(--text-primary)]">
                        {item.name} × <strong className="tabular-nums">{item.qty}</strong>
                      </span>
                      <span className="font-semibold tabular-nums text-[var(--text-secondary)]">
                        {item.lineTotal.toLocaleString('en-US')} نقطة
                      </span>
                    </li>
                  ))}
                </ul>

                {renderOrderActions(order)}
              </Card>
            );
          })}

          {hasMoreThanLiveLimit && hasMoreOlder && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                size="sm"
                loading={loadingOlder}
                onClick={() => void handleLoadOlder()}
              >
                عرض طلبات أقدم من آخر 50
              </Button>
            </div>
          )}
        </div>
      )}

      {/* QR Scanner Modal */}
      <AdminQrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(raw) => {
          setHandoutInput(raw);
          void lookupOrderByCodeOrId(raw);
        }}
      />

      {/* Focused Handout Modal (when opened by QR or OrderNumber lookup) */}
      <Modal
        open={Boolean(activeFocusedOrder)}
        onClose={() => setFocusedOrder(null)}
        title={`بطاقة تسليم ${activeFocusedOrder?.orderNumber ?? ''}`}
        description={activeFocusedOrder?.teamName}
        className="max-h-[90dvh] max-w-lg overflow-y-auto"
        footer={
          <Button variant="outline" size="sm" onClick={() => setFocusedOrder(null)}>
            إغلاق
          </Button>
        }
      >
        {activeFocusedOrder && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <Badge tone={statusBadgeTone(activeFocusedOrder.status)}>
                {getOrderStatusMeta(activeFocusedOrder.status).label}
              </Badge>
              <span className="font-display text-lg font-bold tabular-nums text-[var(--color-brass)]">
                {activeFocusedOrder.total.toLocaleString('en-US')} نقطة
              </span>
            </div>

            <ul className="divide-y divide-[var(--border-wood-hairline)] rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3">
              {(activeFocusedOrder.items ?? []).map((item) => (
                <li
                  key={item.productId}
                  className="flex items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <span className="font-semibold text-[var(--text-primary)]">
                    {item.name} × <span className="tabular-nums">{item.qty}</span>
                  </span>
                  <span className="tabular-nums text-[var(--text-secondary)]">
                    {item.lineTotal.toLocaleString('en-US')} نقطة
                  </span>
                </li>
              ))}
            </ul>

            {renderOrderActions(activeFocusedOrder)}
          </div>
        )}
      </Modal>

      {/* Cancel Order Confirmation Modal */}
      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => {
          if (!cancelling) setCancelTarget(null);
        }}
        title={`إلغاء الطلب ${cancelTarget?.orderNumber ?? ''}`}
        description={`سيتم رد ${cancelTarget?.total.toLocaleString('en-US') ?? 0} نقطة إلى رصيد «${cancelTarget?.teamName ?? ''}» وإرجاع الأصناف للمخزون.`}
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={cancelling}
              onClick={() => setCancelTarget(null)}
            >
              تراجع
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={cancelling}
              onClick={() => void handleConfirmCancel()}
            >
              تأكيد الإلغاء والاسترداد
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="سبب الإلغاء (اختياري)"
            placeholder="مثال: استبدال الصنف أو طلب الفريق الإلغاء"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            maxLength={160}
          />
          <p className="text-xs text-[var(--text-secondary)]">
            تُنفّذ عملية الإلغاء والاسترداد مرة واحدة فقط بأمان تام على الخادم.
          </p>
        </div>
      </Modal>
    </div>
  );
}
