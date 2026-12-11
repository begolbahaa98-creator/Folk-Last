/**
 * Read budget:
 * - First load: 2 * K Firestore point reads (fresh product + inventory check for each of the K distinct items in cart).
 * - Per quantity change / item removal: 0 Firestore reads.
 */

import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { ProductIllustration } from '../components/illustrations/ProductIllustration';
import { BackIcon, CloseIcon, CrateIcon, LockIcon, MinusIcon, PlusIcon } from '../components/icons';
import { Button, Card, PageTransition } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { useCart } from '../features/cart/CartContext';
import { useStore } from '../features/store/StoreContext';

export function CartPage() {
  const { team } = useTeamSession();
  const { settings, stockByProductId } = useStore();
  const {
    items,
    totalCount,
    totalCredits,
    remainingBalance,
    exceedsBalance,
    isRevalidating,
    notices,
    dismissNotices,
    updateItemQty,
    removeItem,
    clearCart,
    revalidateCart,
  } = useCart();

  // Re-validate fresh prices, active states, and exact stock when the full cart page opens
  useEffect(() => {
    void revalidateCart();
  }, [revalidateCart]);

  const canCheckout = settings.storeOpen && items.length > 0 && !exceedsBalance && !isRevalidating;

  return (
    <Layout>
      <PageTransition className="space-y-6 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link
              to="/catalog"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-accent-mid)] hover:underline"
            >
              <BackIcon size={14} />
              <span>مواصلة التسوق</span>
            </Link>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
              حمولة الفلك
            </h1>
          </div>

          {items.length > 0 && (
            <Button variant="outline" size="sm" onClick={clearCart}>
              تفريغ الحمولة
            </Button>
          )}
        </div>

        {!settings.storeOpen && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-4 py-3 text-xs sm:text-sm font-medium text-[var(--color-warning)]"
          >
            <LockIcon size={17} className="shrink-0" />
            <span>
              الورشة مغلقة حالياً من قِبل المشرف؛ تم تعطيل تأكيد الطلب مع إتاحة تعديل الحمولة.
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
                تحديثات تلقائية من الورشة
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

        {items.length === 0 ? (
          <Card variant="cream" className="py-14 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--surface-cream-muted)] text-[var(--text-accent-mid)]">
              <CrateIcon size={28} />
            </div>
            <div className="space-y-1">
              <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                حمولة الفلك فارغة حالياً
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">
                تصفح مستلزمات الورشة وأضف ما تحتاجه طليعتك لبناء الفلك.
              </p>
            </div>
            <Link to="/catalog">
              <Button variant="primary" size="md">
                الذهاب إلى الكتالوج
              </Button>
            </Link>
          </Card>
        ) : (
          <div className="grid gap-6 lg:grid-cols-3 items-start">
            <Card variant="cream" className="lg:col-span-2">
              <div className="mb-3 flex items-center justify-between border-b border-[var(--border-wood-hairline)] pb-3 text-xs text-[var(--text-secondary)]">
                <span className="tabular-nums">عدد القطع: {totalCount}</span>
                <span>
                  {isRevalidating ? 'جاري التحقق من الأسعار...' : 'تم التحقق من البيانات'}
                </span>
              </div>

              <ul className="divide-y divide-[var(--border-wood-hairline)]">
                {items.map((item) => {
                  const knownStock = stockByProductId[item.productId];
                  const effectiveCap =
                    typeof knownStock === 'number'
                      ? Math.min(item.maxPerOrder, knownStock)
                      : item.maxPerOrder;

                  return (
                    <li
                      key={item.productId}
                      className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <Link to={`/product/${item.productId}`} className="h-20 w-24 shrink-0">
                          <ProductIllustration
                            imageKey={item.imageKey}
                            imageUrl={item.imageUrl}
                            alt={item.name}
                            className="h-full w-full"
                          />
                        </Link>

                        <div className="min-w-0 space-y-1">
                          <Link
                            to={`/product/${item.productId}`}
                            className="block truncate font-display text-base font-bold text-[var(--text-primary)] hover:underline"
                          >
                            {item.name}
                          </Link>
                          <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                            سعر الوحدة: {item.unitPrice.toLocaleString('en-US')} نقطة · الحد المتاح:{' '}
                            {effectiveCap}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 sm:justify-end">
                        <div className="inline-flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]/60 p-0.5">
                          <button
                            type="button"
                            aria-label={`إنقاص ${item.name}`}
                            onClick={() => updateItemQty(item.productId, item.qty - 1)}
                            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] hover:bg-[var(--surface-cream-solid)]"
                          >
                            <MinusIcon size={14} />
                          </button>
                          <span className="min-w-[2rem] text-center text-sm font-bold tabular-nums text-[var(--text-primary)]">
                            {item.qty}
                          </span>
                          <button
                            type="button"
                            aria-label={`زيادة ${item.name}`}
                            disabled={item.qty >= effectiveCap}
                            onClick={() => updateItemQty(item.productId, item.qty + 1)}
                            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] hover:bg-[var(--surface-cream-solid)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <PlusIcon size={14} />
                          </button>
                        </div>

                        <p className="min-w-[4.5rem] text-end font-display text-base font-bold tabular-nums text-[var(--color-brass)]">
                          {(item.unitPrice * item.qty).toLocaleString('en-US')}
                        </p>

                        <button
                          type="button"
                          aria-label={`حذف ${item.name}`}
                          onClick={() => removeItem(item.productId)}
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--color-danger-bg)] hover:text-[var(--color-danger)]"
                        >
                          <CloseIcon size={15} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>

            <Card variant="wood" className="space-y-4">
              <h2 className="font-display text-xl font-bold text-[var(--color-cream)] border-b border-[var(--border-cream-hairline)] pb-3">
                ملخص الحمولة
              </h2>

              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between text-[var(--color-cream)]/80">
                  <span>الإجمالي المطلوب</span>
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
                  <span className="font-semibold text-[var(--color-cream)]">
                    الرصيد المتبقي بعد الشراء
                  </span>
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
                  {Math.abs(remainingBalance).toLocaleString('en-US')} نقطة. قلّل الكميات للمتابعة.
                </div>
              )}

              {canCheckout ? (
                <Link to="/checkout" className="block w-full">
                  <Button variant="primary" size="lg" className="w-full">
                    متابعة لإتمام الطلب
                  </Button>
                </Link>
              ) : (
                <Button variant="primary" size="lg" disabled className="w-full">
                  {settings.storeOpen ? 'متابعة لإتمام الطلب' : 'المتجر مغلق'}
                </Button>
              )}
            </Card>
          </div>
        )}
      </PageTransition>
    </Layout>
  );
}
