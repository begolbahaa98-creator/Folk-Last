import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTeamSession } from '../../features/auth/TeamSessionContext';
import { useCart } from '../../features/cart/CartContext';
import { useStore } from '../../features/store/StoreContext';
import { ProductIllustration } from '../illustrations/ProductIllustration';
import { CloseIcon, CrateIcon, LockIcon, MinusIcon, PlusIcon } from '../icons';
import { Button } from '../ui';

export function CartDrawer() {
  const prefersReducedMotion = useReducedMotion();
  const { team } = useTeamSession();
  const { settings, stockByProductId } = useStore();
  const {
    items,
    totalCount,
    totalCredits,
    remainingBalance,
    exceedsBalance,
    isDrawerOpen,
    isRevalidating,
    notices,
    closeDrawer,
    dismissNotices,
    updateItemQty,
    removeItem,
  } = useCart();

  useEffect(() => {
    if (!isDrawerOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeDrawer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDrawerOpen, closeDrawer]);

  const canCheckout = settings.storeOpen && items.length > 0 && !exceedsBalance && !isRevalidating;

  return (
    <AnimatePresence>
      {isDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="حمولة الفلك"
          className="fixed inset-0 z-[var(--z-modal)] flex justify-end"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.22 }}
            onClick={closeDrawer}
            className="fixed inset-0 bg-[var(--surface-modal-backdrop)] backdrop-blur-[2px]"
          />

          <motion.aside
            initial={prefersReducedMotion ? { opacity: 0 } : { x: '-100%' }}
            animate={prefersReducedMotion ? { opacity: 1 } : { x: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { x: '-100%' }}
            transition={{ duration: prefersReducedMotion ? 0.1 : 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="surface-cream-card relative z-10 flex h-full w-full max-w-md flex-col shadow-[var(--shadow-elevated)]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-wood-hairline)] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <CrateIcon size={22} className="text-[var(--text-accent-mid)]" />
                <div>
                  <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                    حمولة الفلك
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                    {totalCount} {totalCount === 1 ? 'قطعة' : 'قطع'} ·{' '}
                    {isRevalidating ? 'جاري التحقق من الأسعار...' : 'محدّثة من الورشة'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                aria-label="إغلاق الحمولة"
                className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-cream-muted)]"
              >
                <CloseIcon size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {!settings.storeOpen && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-3.5 py-3 text-xs font-medium text-[var(--color-warning)]"
                >
                  <LockIcon size={16} className="mt-0.5 shrink-0" />
                  <span>
                    الورشة مغلقة حالياً من قِبل المشرف. يمكنك مراجعة الحمولة ولكن تم إيقاف إتمام الطلب
                    مؤقتاً.
                  </span>
                </div>
              )}

              {notices.length > 0 && (
                <div
                  role="status"
                  className="space-y-2 rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-3.5 py-3 text-xs text-[var(--text-primary)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--color-warning)]">
                      تنبيه تحديث البيانات
                    </span>
                    <button
                      type="button"
                      onClick={dismissNotices}
                      className="cursor-pointer text-[11px] font-semibold text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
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
                <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--surface-cream-muted)] text-[var(--text-accent-mid)]">
                    <CrateIcon size={28} />
                  </div>
                  <p className="font-display text-lg font-bold text-[var(--text-primary)]">
                    حمولة الفلك فارغة
                  </p>
                  <p className="max-w-xs text-xs leading-relaxed text-[var(--text-secondary)]">
                    تصفح مستلزمات الورشة وأضف الحبال والأخشاب والأدوات لتجهيز رحلة الطليعة.
                  </p>
                  <Link to="/catalog" onClick={closeDrawer}>
                    <Button variant="primary" size="sm">
                      استكشف الكتالوج
                    </Button>
                  </Link>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-wood-hairline)]">
                  {items.map((item) => {
                    const knownStock = stockByProductId[item.productId];
                    const effectiveCap =
                      typeof knownStock === 'number'
                        ? Math.min(item.maxPerOrder, knownStock)
                        : item.maxPerOrder;

                    return (
                      <li key={item.productId} className="flex items-center gap-3 py-3.5">
                        <Link
                          to={`/product/${item.productId}`}
                          onClick={closeDrawer}
                          className="h-16 w-20 shrink-0"
                        >
                          <ProductIllustration
                            imageKey={item.imageKey}
                            imageUrl={item.imageUrl}
                            alt={item.name}
                            className="h-full w-full"
                          />
                        </Link>

                        <div className="min-w-0 flex-1 space-y-1">
                          <Link
                            to={`/product/${item.productId}`}
                            onClick={closeDrawer}
                            className="block truncate text-sm font-bold text-[var(--text-primary)] hover:underline"
                          >
                            {item.name}
                          </Link>
                          <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                            {item.unitPrice.toLocaleString('en-US')} نقطة / قطعة · الحد:{' '}
                            {effectiveCap}
                          </p>

                          <div className="flex items-center justify-between pt-1">
                            <div className="inline-flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]/60 p-0.5">
                              <button
                                type="button"
                                aria-label={`إنقاص كمية ${item.name}`}
                                onClick={() => updateItemQty(item.productId, item.qty - 1)}
                                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] hover:bg-[var(--surface-cream-solid)]"
                              >
                                <MinusIcon size={14} />
                              </button>
                              <span className="min-w-[1.75rem] text-center text-sm font-bold tabular-nums text-[var(--text-primary)]">
                                {item.qty}
                              </span>
                              <button
                                type="button"
                                aria-label={`زيادة كمية ${item.name}`}
                                disabled={item.qty >= effectiveCap}
                                onClick={() => updateItemQty(item.productId, item.qty + 1)}
                                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] hover:bg-[var(--surface-cream-solid)] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <PlusIcon size={14} />
                              </button>
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold tabular-nums text-[var(--color-brass)]">
                                {(item.unitPrice * item.qty).toLocaleString('en-US')}
                              </span>
                              <button
                                type="button"
                                aria-label={`إزالة ${item.name}`}
                                onClick={() => removeItem(item.productId)}
                                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--color-danger-bg)] hover:text-[var(--color-danger)]"
                              >
                                <CloseIcon size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Footer Summary */}
            <div className="space-y-3 border-t border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]/45 px-5 py-4">
              <div className="space-y-1.5 text-sm">
                <div className="flex items-center justify-between text-[var(--text-secondary)]">
                  <span>إجمالي الحمولة</span>
                  <span className="font-bold tabular-nums text-[var(--text-primary)]">
                    {totalCredits.toLocaleString('en-US')} نقطة
                  </span>
                </div>
                <div className="flex items-center justify-between text-[var(--text-secondary)]">
                  <span>رصيد الطليعة الحالي</span>
                  <span className="font-bold tabular-nums text-[var(--text-primary)]">
                    {(team?.balance ?? 0).toLocaleString('en-US')} نقطة
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-[var(--border-wood-hairline)] pt-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    الرصيد بعد الشراء
                  </span>
                  <span
                    className={`font-bold tabular-nums ${
                      exceedsBalance ? 'text-[var(--color-danger)]' : 'text-[var(--color-success)]'
                    }`}
                  >
                    {remainingBalance.toLocaleString('en-US')} نقطة
                  </span>
                </div>
              </div>

              {exceedsBalance && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-md)] border border-[rgba(148,50,43,0.4)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--color-danger)]"
                >
                  إجمالي الحمولة يتجاوز الرصيد المتاح بمقدار{' '}
                  {Math.abs(remainingBalance).toLocaleString('en-US')} نقطة.
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <Link to="/cart" onClick={closeDrawer} className="w-full">
                  <Button variant="outline" size="md" className="w-full">
                    صفحة الحمولة
                  </Button>
                </Link>
                {canCheckout ? (
                  <Link to="/checkout" onClick={closeDrawer} className="w-full">
                    <Button variant="primary" size="md" className="w-full">
                      إتمام الطلب
                    </Button>
                  </Link>
                ) : (
                  <Button variant="primary" size="md" disabled className="w-full">
                    {settings.storeOpen ? 'إتمام الطلب' : 'المتجر مغلق'}
                  </Button>
                )}
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
