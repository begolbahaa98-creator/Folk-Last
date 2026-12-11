/**
 * Read budget:
 * - First load: 2 * K Firestore point reads (fresh price + stock re-validation for the K distinct cart items).
 * - On Confirm click: 0 client Firestore reads; 1 `placeOrder` Cloud Function transaction (at most 3 retries on network failure with identical idempotencyKey).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { ProductIllustration } from '../components/illustrations/ProductIllustration';
import { BackIcon, CheckIcon, CrateIcon, LockIcon, ScrollIcon } from '../components/icons';
import { Button, Card, PageTransition } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { useCart } from '../features/cart/CartContext';
import {
  clearCheckoutIdempotencyKey,
  getOrCreateCheckoutIdempotencyKey,
} from '../features/orders/checkoutIdempotency';
import {
  submitPlaceOrderWithRetry,
  type PlaceOrderOutcome,
} from '../features/orders/placeOrderClient';
import { useStore } from '../features/store/StoreContext';

export function CheckoutPage() {
  const navigate = useNavigate();
  const { teamId, team, logout } = useTeamSession();
  const { settings } = useStore();
  const {
    items,
    totalCount,
    totalCredits,
    remainingBalance,
    exceedsBalance,
    isRevalidating,
    notices,
    dismissNotices,
    revalidateCart,
    clearCart,
  } = useCart();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [retryAttemptNumber, setRetryAttemptNumber] = useState<number | null>(null);
  const [submitOutcome, setSubmitOutcome] = useState<(PlaceOrderOutcome & { ok: false }) | null>(
    null,
  );

  // Synchronous ref guard prevents rapid double-clicks before React flushes disabled state
  const inFlightRef = useRef(false);

  // Re-validate fresh prices, availability, and stock when checkout opens
  useEffect(() => {
    void revalidateCart();
  }, [revalidateCart]);

  // One stable UUID per cart configuration, stored in memory + sessionStorage
  const idempotencyKey = useMemo(() => {
    if (!teamId || items.length === 0) return null;
    return getOrCreateCheckoutIdempotencyKey(teamId, items);
  }, [teamId, items]);

  const canConfirm =
    Boolean(teamId) &&
    Boolean(idempotencyKey) &&
    settings.storeOpen &&
    items.length > 0 &&
    !exceedsBalance &&
    !isRevalidating &&
    !isSubmitting;

  const handleConfirmOrder = async () => {
    if (!teamId || !idempotencyKey || !canConfirm || inFlightRef.current) {
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);
    setRetryAttemptNumber(null);
    setSubmitOutcome(null);

    try {
      const outcome = await submitPlaceOrderWithRetry(
        {
          items: items.map((item) => ({
            productId: item.productId,
            qty: item.qty,
          })),
          idempotencyKey,
        },
        {
          onRetryAttempt: (nextAttempt) => {
            setRetryAttemptNumber(nextAttempt);
          },
        },
      );

      if (outcome.ok) {
        clearCheckoutIdempotencyKey(teamId);
        clearCart();
        navigate(`/order-confirmation/${outcome.order.orderId}`, {
          replace: true,
          state: {
            confirmedOrder: outcome.order,
          },
        });
        return;
      }

      setSubmitOutcome(outcome);

      if (
        outcome.kind === 'out_of_stock' ||
        outcome.kind === 'max_per_order' ||
        outcome.kind === 'product_unavailable'
      ) {
        void revalidateCart();
      }
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
      setRetryAttemptNumber(null);
    }
  };

  return (
    <Layout>
      <PageTransition className="space-y-6 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link
              to="/cart"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-accent-mid)] hover:underline"
            >
              <BackIcon size={14} />
              <span>العودة إلى حمولة الفلك</span>
            </Link>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
              مراجعة وتأكيد الطلب
            </h1>
          </div>
        </div>

        {!settings.storeOpen && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-4 py-3 text-xs sm:text-sm font-medium text-[var(--color-warning)]"
          >
            <LockIcon size={17} className="shrink-0" />
            <span>
              الورشة مغلقة حالياً من قِبل المشرف؛ تم تعطيل تأكيد الطلب مؤقتاً حتى إعادة الفتح.
            </span>
          </div>
        )}

        {notices.length > 0 && (
          <div
            role="status"
            className="space-y-2 rounded-[var(--radius-lg)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-4 py-3 text-xs sm:text-sm text-[var(--text-primary)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[var(--color-warning)]">
                تم تحديث الحمولة تلقائياً من الورشة
              </span>
              <button
                type="button"
                onClick={dismissNotices}
                className="cursor-pointer text-xs font-semibold text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
              >
                إخفاء
              </button>
            </div>
            <ul className="space-y-1 text-[var(--text-secondary)]">
              {notices.map((notice, idx) => (
                <li key={idx}>• {notice}</li>
              ))}
            </ul>
          </div>
        )}

        {submitOutcome && (
          <div
            role="alert"
            className="space-y-2 rounded-[var(--radius-lg)] border border-[rgba(148,50,43,0.45)] bg-[var(--color-danger-bg)] px-4 py-3.5 text-sm text-[var(--color-danger)]"
          >
            <p className="font-bold">{submitOutcome.message}</p>
            {submitOutcome.kind === 'session_expired' && (
              <Button variant="secondary" size="sm" onClick={() => void logout()} className="mt-1">
                الانتقال لتسجيل الدخول
              </Button>
            )}
            {(submitOutcome.kind === 'out_of_stock' ||
              submitOutcome.kind === 'max_per_order' ||
              submitOutcome.kind === 'product_unavailable' ||
              submitOutcome.kind === 'insufficient_balance') && (
              <Link to="/cart" className="inline-block text-xs font-semibold underline">
                تعديل الأصناف في حمولة الفلك
              </Link>
            )}
          </div>
        )}

        {items.length === 0 ? (
          <Card variant="cream" className="py-14 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--surface-cream-muted)] text-[var(--text-accent-mid)]">
              <CrateIcon size={28} />
            </div>
            <div className="space-y-1">
              <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                لا توجد أصناف في حمولة الفلك حالياً
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">
                أضف مستلزمات الورشة أولاً ثم عد لتأكيد طلبك واستلام رقم التسليم.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link to="/catalog">
                <Button variant="primary" size="md">
                  تصفح الكتالوج
                </Button>
              </Link>
              <Link to="/orders">
                <Button variant="outline" size="md" icon={<ScrollIcon size={16} />}>
                  طلباتي السابقة
                </Button>
              </Link>
            </div>
          </Card>
        ) : (
          <div className="grid gap-6 lg:grid-cols-3 items-start">
            <Card variant="cream" className="lg:col-span-2 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border-wood-hairline)] pb-3">
                <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                  الأصناف المطلوبة ({totalCount})
                </h2>
                <span className="text-xs text-[var(--text-secondary)]">
                  {isRevalidating ? 'جاري التحقق من الأسعار...' : 'تم التحقق من البيانات'}
                </span>
              </div>

              <ul className="divide-y divide-[var(--border-wood-hairline)]">
                {items.map((item) => (
                  <li
                    key={item.productId}
                    className="flex items-center justify-between gap-3 py-3.5"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-14 w-18 shrink-0">
                        <ProductIllustration
                          imageKey={item.imageKey}
                          imageUrl={item.imageUrl}
                          alt={item.name}
                          className="h-full w-full"
                        />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate font-display text-sm sm:text-base font-bold text-[var(--text-primary)]">
                          {item.name}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                          {item.qty} × {item.unitPrice.toLocaleString('en-US')} نقطة
                        </p>
                      </div>
                    </div>

                    <p className="shrink-0 font-display text-base font-bold tabular-nums text-[var(--color-brass)]">
                      {(item.unitPrice * item.qty).toLocaleString('en-US')} نقطة
                    </p>
                  </li>
                ))}
              </ul>
            </Card>

            <Card variant="wood" className="space-y-4">
              <h2 className="font-display text-xl font-bold text-[var(--color-cream)] border-b border-[var(--border-cream-hairline)] pb-3">
                ملخص الدفع والاستلام
              </h2>

              <div className="rounded-[var(--radius-md)] border border-[var(--border-brass)] bg-[var(--surface-wood-inset)] px-3.5 py-3 text-xs space-y-1">
                <p className="font-bold text-[var(--color-brass)]">نقطة الاستلام</p>
                <p className="text-[var(--color-cream)] leading-relaxed">
                  {settings.handoutPointText}
                </p>
              </div>

              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between text-[var(--color-cream)]/80">
                  <span>إجمالي الطلب</span>
                  <span className="font-bold tabular-nums text-[var(--color-cream)]">
                    {totalCredits.toLocaleString('en-US')} نقطة
                  </span>
                </div>
                <div className="flex items-center justify-between text-[var(--color-cream)]/80">
                  <span>الرصيد الحالي</span>
                  <span className="font-bold tabular-nums text-[var(--color-cream)]">
                    {(team?.balance ?? 0).toLocaleString('en-US')} نقطة
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-[var(--border-cream-hairline)] pt-2.5">
                  <span className="font-semibold text-[var(--color-cream)]">الرصيد بعد الشراء</span>
                  <span
                    className={`font-bold tabular-nums ${
                      exceedsBalance ? 'text-[#F5B0A8]' : 'text-[var(--color-brass)]'
                    }`}
                  >
                    {remainingBalance.toLocaleString('en-US')} نقطة
                  </span>
                </div>
              </div>

              {exceedsBalance && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-md)] border border-[rgba(245,176,168,0.45)] bg-[rgba(148,50,43,0.38)] px-3 py-2.5 text-xs font-semibold text-[#FCE1DE]"
                >
                  الإجمالي يتجاوز رصيد الطليعة بمقدار{' '}
                  {Math.abs(remainingBalance).toLocaleString('en-US')} نقطة.
                </div>
              )}

              <Button
                variant="primary"
                size="lg"
                loading={isSubmitting}
                disabled={!canConfirm}
                icon={<CheckIcon size={18} />}
                onClick={() => void handleConfirmOrder()}
                className="w-full"
              >
                {isSubmitting
                  ? retryAttemptNumber
                    ? `جاري إعادة المحاولة (${retryAttemptNumber}/3)...`
                    : 'جاري تثبيت الطلب...'
                  : settings.storeOpen
                    ? 'تأكيد الطلب'
                    : 'المتجر مغلق'}
              </Button>
            </Card>
          </div>
        )}
      </PageTransition>
    </Layout>
  );
}
