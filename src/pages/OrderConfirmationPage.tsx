/**
 * Read budget:
 * - First load right after checkout: 0 Firestore reads (renders passed navigation confirmation payload).
 * - Page refresh / direct link: 1 Firestore point read on `orders/{orderId}`.
 * - Never triggers `placeOrder` on load or refresh.
 */

import { motion, useReducedMotion } from 'framer-motion';
import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { ArkIcon, CheckIcon, ScrollIcon } from '../components/icons';
import { OrderQrCode } from '../components/orders/OrderQrCode';
import { Button, Card, PageTransition, Skeleton } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { getOrderStatusMeta } from '../features/orders/orderDisplay';
import type { PlaceOrderResponse } from '../features/orders/placeOrderClient';
import { useStore } from '../features/store/StoreContext';
import { getFirebaseDb } from '../lib/firebase';
import { ARK_EASE } from '../lib/motion';
import { COLLECTIONS, type OrderDoc, type OrderStatus } from '../types/firestore';

interface ConfirmationLocationState {
  confirmedOrder?: PlaceOrderResponse;
}

export function OrderConfirmationPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const location = useLocation();
  const prefersReducedMotion = useReducedMotion();
  const { team } = useTeamSession();
  const { settings } = useStore();

  const teamBalanceRef = useRef<number>(team?.balance ?? 0);
  useEffect(() => {
    if (typeof team?.balance === 'number') {
      teamBalanceRef.current = team.balance;
    }
  }, [team?.balance]);

  const navOrder = (location.state as ConfirmationLocationState | null)?.confirmedOrder ?? null;
  const initialOrder = navOrder && navOrder.orderId === orderId ? navOrder : null;

  const [fetchedOrder, setFetchedOrder] = useState<PlaceOrderResponse | null>(null);
  const [loadedOrderId, setLoadedOrderId] = useState<string | null>(
    initialOrder ? initialOrder.orderId : null,
  );
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!orderId || (initialOrder && initialOrder.orderId === orderId)) {
      return;
    }

    let active = true;
    const db = getFirebaseDb();

    void getDoc(doc(db, COLLECTIONS.ORDERS, orderId))
      .then((snap) => {
        if (!active) return;
        if (!snap.exists()) {
          setNotFound(true);
          setLoadedOrderId(orderId);
          return;
        }
        const data = snap.data() as OrderDoc;
        setFetchedOrder({
          orderId: snap.id,
          orderNumber: data.orderNumber,
          items: Array.isArray(data.items) ? data.items : [],
          total: data.total,
          status: data.status,
          newBalance: teamBalanceRef.current,
          createdAtMs: data.createdAt ? data.createdAt.toMillis() : Date.now(),
          replayed: true,
        });
        setLoadedOrderId(orderId);
      })
      .catch(() => {
        if (!active) return;
        setNotFound(true);
        setLoadedOrderId(orderId);
      });

    return () => {
      active = false;
    };
  }, [orderId, initialOrder]);

  const resolvedOrder = initialOrder ?? fetchedOrder;
  const isLoading = Boolean(orderId) && !resolvedOrder && loadedOrderId !== orderId && !notFound;
  const statusMeta = resolvedOrder ? getOrderStatusMeta(resolvedOrder.status as OrderStatus) : null;

  return (
    <Layout>
      <PageTransition className="pt-4">
        {isLoading ? (
          <Card variant="cream" className="mx-auto max-w-2xl space-y-5">
            <Skeleton variant="text" className="mx-auto h-8 w-1/2" />
            <Skeleton className="mx-auto h-44 w-44" />
            <Skeleton variant="text" className="w-full" />
            <Skeleton variant="text" className="w-3/4" />
          </Card>
        ) : notFound || !resolvedOrder ? (
          <Card variant="cream" className="mx-auto max-w-lg py-12 text-center space-y-4">
            <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              تعذر العثور على تفاصيل الطلب
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              يمكنك مراجعة جميع طلبات الطليعة المسجلة من صفحة طلباتي.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Link to="/orders">
                <Button variant="primary" size="md" icon={<ScrollIcon size={16} />}>
                  الذهاب إلى طلباتي
                </Button>
              </Link>
              <Link to="/">
                <Button variant="outline" size="md">
                  العودة للورشة
                </Button>
              </Link>
            </div>
          </Card>
        ) : (
          <Card variant="cream" className="mx-auto max-w-2xl space-y-6 text-center">
            {/* Cinematic golden brass stamp */}
            <div className="flex flex-col items-center gap-3 pt-2">
              <motion.div
                initial={
                  prefersReducedMotion
                    ? { opacity: 1 }
                    : { opacity: 0, scale: 2.1, rotate: -14, y: -16 }
                }
                animate={{ opacity: 1, scale: 1, rotate: -4, y: 0 }}
                transition={{
                  duration: prefersReducedMotion ? 0 : 0.45,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="inline-flex items-center gap-2 rounded-[var(--radius-md)] border-2 border-[var(--color-brass)] bg-[var(--color-brass-soft)] px-4 py-1.5 text-sm font-bold text-[var(--text-accent-wood)] shadow-[var(--shadow-brass)]"
              >
                <CheckIcon size={17} className="text-[var(--color-brass)]" />
                <span>تم اعتماد الطلب — خُتم بالورشة</span>
              </motion.div>

              <motion.div
                initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: prefersReducedMotion ? 0 : 0.32,
                  delay: prefersReducedMotion ? 0 : 0.22,
                  ease: ARK_EASE,
                }}
                className="space-y-1"
              >
                <p className="text-xs font-semibold text-[var(--text-secondary)]">
                  رقم تسليم الطلب
                </p>
                <p
                  dir="ltr"
                  className="font-display text-4xl sm:text-5xl font-bold tracking-wider tabular-nums text-[var(--color-brass)]"
                >
                  {resolvedOrder.orderNumber}
                </p>
                {statusMeta && (
                  <p className={`text-xs font-bold ${statusMeta.toneClass}`}>{statusMeta.label}</p>
                )}
              </motion.div>
            </div>

            {/* Scannable QR Code encoding exact orderId */}
            <motion.div
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{
                duration: prefersReducedMotion ? 0 : 0.32,
                delay: prefersReducedMotion ? 0 : 0.3,
                ease: ARK_EASE,
              }}
              className="flex flex-col items-center gap-2"
            >
              <OrderQrCode value={resolvedOrder.orderId} size={184} />
              <p className="text-xs text-[var(--text-secondary)]">
                أبرِز هذا الرمز للمشرف عند{' '}
                <strong className="text-[var(--text-primary)]">{settings.handoutPointText}</strong>
              </p>
            </motion.div>

            {/* Receipt Summary */}
            <div className="space-y-3 border-t border-[var(--border-wood-hairline)] pt-4 text-start">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>تفاصيل الحمولة المعتمدة</span>
                <span className="tabular-nums">
                  الإجمالي: {resolvedOrder.total.toLocaleString('en-US')} نقطة
                </span>
              </div>

              <ul className="divide-y divide-[var(--border-wood-hairline)] rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]/45 px-4">
                {resolvedOrder.items.map((item) => (
                  <li
                    key={item.productId}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm"
                  >
                    <span className="font-medium text-[var(--text-primary)]">
                      {item.name} × <span className="tabular-nums">{item.qty}</span>
                    </span>
                    <span className="font-bold tabular-nums text-[var(--color-brass)]">
                      {item.lineTotal.toLocaleString('en-US')} نقطة
                    </span>
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[var(--text-secondary)]">
                <span>الرصيد المتبقي للطليعة:</span>
                <span className="font-bold tabular-nums text-[var(--text-primary)]">
                  {(team?.balance ?? resolvedOrder.newBalance).toLocaleString('en-US')} نقطة
                </span>
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-center gap-3 border-t border-[var(--border-wood-hairline)] pt-4">
              <Link to="/">
                <Button variant="primary" size="lg" icon={<ArkIcon size={18} />}>
                  العودة إلى الورشة
                </Button>
              </Link>
              <Link to="/orders">
                <Button variant="outline" size="lg" icon={<ScrollIcon size={18} />}>
                  متابعة طلباتي
                </Button>
              </Link>
            </div>
          </Card>
        )}
      </PageTransition>
    </Layout>
  );
}
