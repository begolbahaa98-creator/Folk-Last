/**
 * Read budget:
 * - Orders tab first load: 1 live `onSnapshot` query on `orders` filtered by `teamId`, ordered by `createdAt desc`, `limit(20)` (max 20 initial reads + live deltas only for latest 20 orders).
 * - Orders Load More: up to 20 Firestore reads per click via `getDocs` + `startAfter`.
 * - Ledger tab: non-live `getDocs` (`limit(20)`) on first tab open + up to 20 reads per Load More click.
 */

import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { CheckIcon, CloseIcon, ScrollIcon } from '../components/icons';
import { OrderQrCode } from '../components/orders/OrderQrCode';
import { Button, Card, Modal, PageTransition, Skeleton } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import {
  formatArabicTimestamp,
  getLedgerTypeLabel,
  getOrderStatusMeta,
} from '../features/orders/orderDisplay';
import { useStore } from '../features/store/StoreContext';
import { getFirebaseDb } from '../lib/firebase';
import { COLLECTIONS, type LedgerEntryDoc, type OrderDoc } from '../types/firestore';

const PAGE_SIZE = 20;

type ActiveTab = 'orders' | 'ledger';

export function OrdersPage() {
  const { teamId, team } = useTeamSession();
  const { settings } = useStore();

  const [activeTab, setActiveTab] = useState<ActiveTab>('orders');

  // Latest 20 orders (live via single bounded onSnapshot listener)
  const [liveOrders, setLiveOrders] = useState<OrderDoc[]>([]);
  const [liveLastDoc, setLiveLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMoreFromLiveWindow, setHasMoreFromLiveWindow] = useState(false);
  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  // Older paginated orders fetched on demand via Load more
  const [olderOrders, setOlderOrders] = useState<OrderDoc[]>([]);
  const [olderLastDoc, setOlderLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [isLoadingMoreOrders, setIsLoadingMoreOrders] = useState(false);

  // Selected order details modal
  const [selectedOrder, setSelectedOrder] = useState<OrderDoc | null>(null);

  // Ledger history (paginated, 20 per page, NOT live)
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntryDoc[]>([]);
  const [ledgerLastDoc, setLedgerLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [ledgerHasLoadedOnce, setLedgerHasLoadedOnce] = useState(false);
  const [hasMoreLedger, setHasMoreLedger] = useState(false);
  const [isLedgerLoading, setIsLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  // Subscribe strictly to latest 20 orders for this team; unsubscribe cleanly on unmount
  useEffect(() => {
    if (!teamId) return;

    const db = getFirebaseDb();
    let mounted = true;
    const latestOrdersQuery = query(
      collection(db, COLLECTIONS.ORDERS),
      where('teamId', '==', teamId),
      orderBy('createdAt', 'desc'),
      limit(PAGE_SIZE),
    );

    const unsubscribe = onSnapshot(
      latestOrdersQuery,
      (snapshot) => {
        if (!mounted) return;
        const rows = snapshot.docs.map((docSnap) => ({
          ...(docSnap.data() as OrderDoc),
          id: docSnap.id,
        }));
        setLiveOrders(rows);
        setLiveLastDoc(snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null);
        setHasMoreFromLiveWindow(snapshot.docs.length === PAGE_SIZE);
        setOrdersError(null);
        setIsOrdersLoading(false);
      },
      () => {
        if (!mounted) return;
        setOrdersError('تعذر تحميل قائمة الطلبات حالياً. تحقق من الاتصال وحاول مجدداً.');
        setIsOrdersLoading(false);
      },
    );

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [teamId]);

  const combinedOrders = useMemo(() => {
    if (olderOrders.length === 0) return liveOrders;
    const seen = new Set(liveOrders.map((order) => order.id));
    return [...liveOrders, ...olderOrders.filter((order) => !seen.has(order.id))];
  }, [liveOrders, olderOrders]);

  const canLoadMoreOrders = olderOrders.length > 0 ? hasMoreOlder : hasMoreFromLiveWindow;
  const nextOrdersCursor = olderLastDoc ?? liveLastDoc;

  const handleLoadMoreOrders = async () => {
    if (!teamId || !nextOrdersCursor || isLoadingMoreOrders) return;

    setIsLoadingMoreOrders(true);
    try {
      const db = getFirebaseDb();
      const nextQuery = query(
        collection(db, COLLECTIONS.ORDERS),
        where('teamId', '==', teamId),
        orderBy('createdAt', 'desc'),
        startAfter(nextOrdersCursor),
        limit(PAGE_SIZE),
      );
      const snapshot = await getDocs(nextQuery);
      const nextRows = snapshot.docs.map((docSnap) => ({
        ...(docSnap.data() as OrderDoc),
        id: docSnap.id,
      }));
      setOlderOrders((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...nextRows.filter((item) => !seen.has(item.id))];
      });
      setOlderLastDoc(
        snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : nextOrdersCursor,
      );
      setHasMoreOlder(snapshot.docs.length === PAGE_SIZE);
    } catch {
      setOrdersError('تعذر تحميل الطلبات الأقدم. يرجى المحاولة مجدداً.');
    } finally {
      setIsLoadingMoreOrders(false);
    }
  };

  const fetchLedgerPage = useCallback(
    async (cursor: QueryDocumentSnapshot | null, append: boolean) => {
      if (!teamId) return;
      setIsLedgerLoading(true);
      setLedgerError(null);
      try {
        const db = getFirebaseDb();
        const ledgerQuery = cursor
          ? query(
              collection(db, COLLECTIONS.LEDGER),
              where('teamId', '==', teamId),
              orderBy('createdAt', 'desc'),
              startAfter(cursor),
              limit(PAGE_SIZE),
            )
          : query(
              collection(db, COLLECTIONS.LEDGER),
              where('teamId', '==', teamId),
              orderBy('createdAt', 'desc'),
              limit(PAGE_SIZE),
            );

        const snapshot = await getDocs(ledgerQuery);
        const rows = snapshot.docs.map((docSnap) => ({
          ...(docSnap.data() as LedgerEntryDoc),
          id: docSnap.id,
        }));

        setLedgerEntries((prev) => {
          if (!append) return rows;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...rows.filter((item) => !seen.has(item.id))];
        });
        setLedgerLastDoc(
          snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : cursor,
        );
        setHasMoreLedger(snapshot.docs.length === PAGE_SIZE);
        setLedgerHasLoadedOnce(true);
      } catch {
        setLedgerError('تعذر تحميل سجل النقاط. تحقق من الاتصال وحاول مجدداً.');
      } finally {
        setIsLedgerLoading(false);
      }
    },
    [teamId],
  );

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    if (tab === 'ledger' && !ledgerHasLoadedOnce && !isLedgerLoading) {
      void fetchLedgerPage(null, false);
    }
  };

  const activeSelectedOrder = useMemo(() => {
    if (!selectedOrder) return null;
    return combinedOrders.find((item) => item.id === selectedOrder.id) ?? selectedOrder;
  }, [selectedOrder, combinedOrders]);

  return (
    <Layout>
      <PageTransition className="space-y-6 pt-2">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              سجل الطليعة · رصيدكم الحالي:{' '}
              <span className="font-bold tabular-nums text-[var(--color-brass)]">
                {(team?.balance ?? 0).toLocaleString('en-US')} نقطة
              </span>
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
              طلباتي وسجل النقاط
            </h1>
          </div>

          <div
            role="tablist"
            aria-label="عرض الطلبات أو سجل النقاط"
            className="inline-flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-wood)] bg-[var(--surface-cream-muted)]/70 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'orders'}
              onClick={() => handleSelectTab('orders')}
              className={`cursor-pointer rounded-[var(--radius-sm)] px-4 py-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap ${
                activeTab === 'orders'
                  ? 'bg-[var(--surface-cream-solid)] text-[var(--text-primary)] shadow-[var(--shadow-card)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              الطلبات
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ledger'}
              onClick={() => handleSelectTab('ledger')}
              className={`cursor-pointer rounded-[var(--radius-sm)] px-4 py-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap ${
                activeTab === 'ledger'
                  ? 'bg-[var(--surface-cream-solid)] text-[var(--text-primary)] shadow-[var(--shadow-card)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              سجل النقاط
            </button>
          </div>
        </div>

        {activeTab === 'orders' ? (
          <section aria-label="قائمة الطلبات" className="space-y-4">
            {ordersError && (
              <div
                role="alert"
                className="rounded-[var(--radius-md)] border border-[rgba(148,50,43,0.4)] bg-[var(--color-danger-bg)] px-4 py-3 text-sm text-[var(--color-danger)]"
              >
                {ordersError}
              </div>
            )}

            {isOrdersLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, idx) => (
                  <Card key={idx} variant="cream" className="space-y-3">
                    <Skeleton variant="text" className="w-1/3" />
                    <Skeleton variant="text" className="w-2/3" />
                  </Card>
                ))}
              </div>
            ) : combinedOrders.length === 0 ? (
              <Card variant="cream" className="py-12 text-center space-y-4">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--surface-cream-muted)] text-[var(--text-accent-mid)]">
                  <ScrollIcon size={28} />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                    لا توجد طلبات مسجلة بعد
                  </h2>
                  <p className="text-sm text-[var(--text-secondary)]">
                    عند إتمام أول طلب من حمولة الفلك سيظهر هنا برقم التسليم ومتابعة حالته مباشرة.
                  </p>
                </div>
                <Link to="/catalog">
                  <Button variant="primary" size="md">
                    تصفح الكتالوج
                  </Button>
                </Link>
              </Card>
            ) : (
              <div className="space-y-3">
                {combinedOrders.map((order) => {
                  const statusMeta = getOrderStatusMeta(order.status);
                  const totalPieces = Array.isArray(order.items)
                    ? order.items.reduce((sum, item) => sum + item.qty, 0)
                    : 0;

                  return (
                    <Card key={order.id} variant="cream" className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                            <span
                              dir="ltr"
                              className="font-display text-base font-bold tabular-nums text-[var(--text-primary)]"
                            >
                              {order.orderNumber}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatArabicTimestamp(order.createdAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`inline-flex items-center gap-1 font-bold ${statusMeta.toneClass}`}
                            >
                              {order.status === 'delivered' && <CheckIcon size={13} />}
                              {order.status === 'cancelled' && <CloseIcon size={13} />}
                              <span>{statusMeta.label}</span>
                            </span>
                          </div>
                          <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                            {totalPieces} قطعة · الإجمالي{' '}
                            <strong className="text-[var(--color-brass)]">
                              {order.total.toLocaleString('en-US')} نقطة
                            </strong>
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSelectedOrder(order)}
                          >
                            التفاصيل والـ QR
                          </Button>
                        </div>
                      </div>

                      {Array.isArray(order.items) && order.items.length > 0 && (
                        <div className="border-t border-[var(--border-wood-hairline)] pt-2.5 text-xs text-[var(--text-secondary)]">
                          {order.items.map((item) => `${item.name} (${item.qty})`).join(' · ')}
                        </div>
                      )}
                    </Card>
                  );
                })}

                {canLoadMoreOrders && (
                  <div className="pt-2 text-center">
                    <Button
                      variant="outline"
                      size="md"
                      loading={isLoadingMoreOrders}
                      onClick={() => void handleLoadMoreOrders()}
                    >
                      عرض طلبات أقدم
                    </Button>
                  </div>
                )}
              </div>
            )}
          </section>
        ) : (
          <section aria-label="سجل النقاط" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
              <span>سجل حركات النقاط المعتمد (يُحمّل عند الطلب بواقع 20 حركة في كل صفحة)</span>
              <button
                type="button"
                disabled={isLedgerLoading}
                onClick={() => void fetchLedgerPage(null, false)}
                className="cursor-pointer font-semibold text-[var(--text-accent-mid)] underline disabled:opacity-50"
              >
                تحديث السجل
              </button>
            </div>

            {ledgerError && (
              <div
                role="alert"
                className="rounded-[var(--radius-md)] border border-[rgba(148,50,43,0.4)] bg-[var(--color-danger-bg)] px-4 py-3 text-sm text-[var(--color-danger)]"
              >
                {ledgerError}
              </div>
            )}

            {isLedgerLoading && ledgerEntries.length === 0 ? (
              <Card variant="cream" className="space-y-3">
                <Skeleton variant="text" className="w-1/2" />
                <Skeleton variant="text" className="w-full" />
                <Skeleton variant="text" className="w-4/5" />
              </Card>
            ) : ledgerEntries.length === 0 ? (
              <Card
                variant="cream"
                className="py-10 text-center text-sm text-[var(--text-secondary)]"
              >
                لا توجد حركات مسجلة في دفتر النقاط حتى الآن.
              </Card>
            ) : (
              <Card variant="cream" className="space-y-3">
                <ul className="divide-y divide-[var(--border-wood-hairline)]">
                  {ledgerEntries.map((entry) => {
                    const isPositive = entry.amount >= 0;
                    return (
                      <li
                        key={entry.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                            <span className="font-bold text-[var(--text-primary)]">
                              {getLedgerTypeLabel(entry.type)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatArabicTimestamp(entry.createdAt)}</span>
                          </div>
                          <p className="text-sm text-[var(--text-secondary)]">{entry.reason}</p>
                        </div>

                        <span
                          dir="ltr"
                          className={`font-display text-base font-bold tabular-nums ${
                            isPositive
                              ? 'text-[var(--color-success)]'
                              : 'text-[var(--color-danger)]'
                          }`}
                        >
                          {isPositive ? '+' : ''}
                          {entry.amount.toLocaleString('en-US')} نقطة
                        </span>
                      </li>
                    );
                  })}
                </ul>

                {hasMoreLedger && (
                  <div className="border-t border-[var(--border-wood-hairline)] pt-3 text-center">
                    <Button
                      variant="outline"
                      size="md"
                      loading={isLedgerLoading}
                      onClick={() => void fetchLedgerPage(ledgerLastDoc, true)}
                    >
                      تحميل حركات أقدم
                    </Button>
                  </div>
                )}
              </Card>
            )}
          </section>
        )}

        <Modal
          open={activeSelectedOrder !== null}
          onClose={() => setSelectedOrder(null)}
          title={
            activeSelectedOrder ? `تفاصيل الطلب ${activeSelectedOrder.orderNumber}` : 'تفاصيل الطلب'
          }
          className="max-w-lg"
        >
          {activeSelectedOrder && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span>{formatArabicTimestamp(activeSelectedOrder.createdAt)}</span>
                <span
                  className={`font-bold ${getOrderStatusMeta(activeSelectedOrder.status).toneClass}`}
                >
                  {getOrderStatusMeta(activeSelectedOrder.status).label}
                </span>
              </div>

              {activeSelectedOrder.status !== 'cancelled' && (
                <div className="flex flex-col items-center gap-2 rounded-[var(--radius-md)] bg-[var(--surface-cream-muted)]/55 p-4 text-center">
                  <OrderQrCode value={activeSelectedOrder.id} size={156} />
                  <p className="text-xs text-[var(--text-secondary)]">
                    نقطة الاستلام:{' '}
                    <strong className="text-[var(--text-primary)]">
                      {settings.handoutPointText}
                    </strong>
                  </p>
                </div>
              )}

              <ul className="divide-y divide-[var(--border-wood-hairline)] rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] px-3.5">
                {activeSelectedOrder.items.map((item) => (
                  <li
                    key={item.productId}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm"
                  >
                    <span className="text-[var(--text-primary)]">
                      {item.name} × <span className="tabular-nums">{item.qty}</span>
                    </span>
                    <span className="font-bold tabular-nums text-[var(--color-brass)]">
                      {item.lineTotal.toLocaleString('en-US')} نقطة
                    </span>
                  </li>
                ))}
              </ul>

              <div className="flex items-center justify-between border-t border-[var(--border-wood-hairline)] pt-3 text-sm font-bold">
                <span className="text-[var(--text-primary)]">الإجمالي المدفوع</span>
                <span className="tabular-nums text-[var(--color-brass)]">
                  {activeSelectedOrder.total.toLocaleString('en-US')} نقطة
                </span>
              </div>
            </div>
          )}
        </Modal>
      </PageTransition>
    </Layout>
  );
}
