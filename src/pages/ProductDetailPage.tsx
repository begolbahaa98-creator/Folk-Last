/**
 * Read budget:
 * - First load: 1 Firestore point read for `inventory/{productId}` (+ 0 reads for product if already cached, or 1 point read on deep link).
 * - Per quantity step or add-to-cart: 0 Firestore reads.
 */

import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { ProductIllustration } from '../components/illustrations/ProductIllustration';
import { BackIcon, CheckIcon, CrateIcon, LockIcon, MinusIcon, PlusIcon } from '../components/icons';
import { Button, Card, PageTransition, Skeleton } from '../components/ui';
import { useCart } from '../features/cart/CartContext';
import { useFlyToCrate } from '../features/cart/FlyToCrateContext';
import { useStore } from '../features/store/StoreContext';
import type { CatalogProduct } from '../features/store/catalogCache';
import { getCategoryLabel } from '../features/store/categories';

export function ProductDetailPage() {
  const { productId } = useParams<{ productId: string }>();
  const { settings, products, stockByProductId, fetchProductExact } = useStore();
  const { items, addItem, openDrawer } = useCart();
  const { launchFlyToCrate } = useFlyToCrate();

  const cachedProduct = products.find((item) => item.id === productId) ?? null;
  const [fetchedProduct, setFetchedProduct] = useState<CatalogProduct | null>(null);
  const [exactStock, setExactStock] = useState<number | null>(null);
  const [completedProductId, setCompletedProductId] = useState<string | null>(null);
  const [qty, setQty] = useState<number>(1);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  const illustrationRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!productId) return;
    let active = true;

    void fetchProductExact(productId).then((snapshot) => {
      if (!active) return;
      if (snapshot) {
        if (snapshot.product) {
          setFetchedProduct(snapshot.product);
        }
        setExactStock(snapshot.stock);
      }
      setCompletedProductId(productId);
    });

    return () => {
      active = false;
    };
  }, [productId, fetchProductExact]);

  const product = cachedProduct ?? fetchedProduct;
  const resolvedStock =
    exactStock !== null ? exactStock : productId ? (stockByProductId[productId] ?? 0) : 0;
  const isLoading = !product && completedProductId !== productId;

  const existingInCart = product
    ? (items.find((item) => item.productId === product.id)?.qty ?? 0)
    : 0;

  const totalCap = product ? Math.min(product.maxPerOrder, resolvedStock) : 0;
  const remainingAddable = Math.max(0, totalCap - existingInCart);
  const effectiveQty = remainingAddable <= 0 ? 0 : Math.min(Math.max(1, qty), remainingAddable);

  const handleAdd = () => {
    if (!product || remainingAddable <= 0 || effectiveQty <= 0) return;
    const outcome = addItem(product, effectiveQty, resolvedStock);
    if (outcome.added > 0) {
      launchFlyToCrate(illustrationRef.current, product.imageKey, product.imageUrl);
      setAddedFeedback(`تمت إضافة ${outcome.added} إلى حمولة الفلك`);
    }
  };

  return (
    <Layout>
      <PageTransition className="space-y-6 pt-2">
        <div>
          <Link
            to="/catalog"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-accent-mid)] hover:underline"
          >
            <BackIcon size={16} />
            <span>العودة إلى الكتالوج</span>
          </Link>
        </div>

        {!settings.storeOpen && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-4 py-3 text-xs sm:text-sm font-medium text-[var(--color-warning)]"
          >
            <LockIcon size={17} className="shrink-0" />
            <span>الورشة مغلقة حالياً؛ يمكنك إضافة المستلزمات للحمولة وتأكيدها عند الفتح.</span>
          </div>
        )}

        {isLoading ? (
          <Card variant="cream">
            <div className="grid gap-8 md:grid-cols-2">
              <Skeleton className="aspect-[4/3] w-full" />
              <div className="space-y-4">
                <Skeleton variant="text" className="w-1/4" />
                <Skeleton variant="text" className="w-3/4 h-7" />
                <Skeleton variant="text" className="w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            </div>
          </Card>
        ) : !product ? (
          <Card variant="cream" className="py-12 text-center space-y-3">
            <p className="font-display text-xl font-bold text-[var(--text-primary)]">
              هذا المستلزم غير متوفر حالياً
            </p>
            <Link to="/catalog">
              <Button variant="primary" size="md">
                العودة للكتالوج
              </Button>
            </Link>
          </Card>
        ) : (
          <Card variant="cream">
            <div className="grid gap-8 md:grid-cols-2 items-stretch">
              <div ref={illustrationRef} className="aspect-[4/3] w-full md:sticky md:top-20">
                <ProductIllustration
                  imageKey={product.imageKey}
                  imageUrl={product.imageUrl}
                  alt={product.name}
                  className="h-full w-full"
                />
              </div>

              <div className="flex flex-col justify-between gap-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
                    <span>{getCategoryLabel(product.category)}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        resolvedStock <= 0
                          ? 'font-bold text-[var(--color-danger)]'
                          : resolvedStock <= 5
                            ? 'font-bold text-[var(--color-warning)]'
                            : 'font-bold text-[var(--color-success)]'
                      }
                    >
                      {resolvedStock <= 0
                        ? 'نفد المخزون'
                        : `المتوفر بالمخزن: ${resolvedStock.toLocaleString('en-US')} قطعة`}
                    </span>
                  </div>

                  <h1 className="font-display text-2xl sm:text-3xl font-bold leading-snug text-[var(--text-primary)]">
                    {product.name}
                  </h1>

                  <p className="font-display text-3xl font-bold tabular-nums text-[var(--color-brass)]">
                    {product.price.toLocaleString('en-US')}{' '}
                    <span className="text-sm font-medium text-[var(--text-secondary)]">نقطة</span>
                  </p>

                  <p className="text-sm sm:text-base leading-relaxed text-[var(--text-secondary)]">
                    {product.description}
                  </p>

                  <div className="space-y-1 border-t border-[var(--border-wood-hairline)] pt-3 text-xs text-[var(--text-secondary)]">
                    <p className="tabular-nums">
                      الحد الأقصى للطلب الواحد:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {product.maxPerOrder.toLocaleString('en-US')}
                      </strong>
                    </p>
                    {existingInCart > 0 && (
                      <p className="tabular-nums text-[var(--text-accent-mid)] font-semibold">
                        لديك حالياً {existingInCart.toLocaleString('en-US')} في حمولة الفلك
                      </p>
                    )}
                  </div>
                </div>

                {/* Contiguous purchase module */}
                <div className="space-y-3 border-t border-[var(--border-wood-hairline)] pt-4">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      الكمية المطلوبة
                    </span>

                    <div className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-wood)] bg-[var(--surface-cream-muted)]/60 p-1">
                      <button
                        type="button"
                        aria-label="إنقاص الكمية"
                        disabled={remainingAddable <= 0 || effectiveQty <= 1}
                        onClick={() => setQty(Math.max(1, effectiveQty - 1))}
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] hover:bg-[var(--surface-cream-solid)] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <MinusIcon size={16} />
                      </button>
                      <span className="min-w-[2.25rem] text-center text-base font-bold tabular-nums text-[var(--text-primary)]">
                        {effectiveQty}
                      </span>
                      <button
                        type="button"
                        aria-label="زيادة الكمية"
                        disabled={remainingAddable <= 0 || effectiveQty >= remainingAddable}
                        onClick={() => setQty(Math.min(remainingAddable, effectiveQty + 1))}
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] hover:bg-[var(--surface-cream-solid)] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <PlusIcon size={16} />
                      </button>
                    </div>
                  </div>

                  {addedFeedback && (
                    <div
                      role="status"
                      className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[rgba(43,107,82,0.34)] bg-[var(--color-success-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--color-success)]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <CheckIcon size={15} />
                        {addedFeedback}
                      </span>
                      <button
                        type="button"
                        onClick={openDrawer}
                        className="cursor-pointer underline hover:opacity-80"
                      >
                        فتح الحمولة
                      </button>
                    </div>
                  )}

                  <Button
                    variant="primary"
                    size="lg"
                    disabled={remainingAddable <= 0}
                    icon={<CrateIcon size={19} />}
                    onClick={handleAdd}
                    className="w-full"
                  >
                    {resolvedStock <= 0
                      ? 'نفد المخزون'
                      : remainingAddable <= 0
                        ? 'وصلت للحد الأقصى المسموح في الحمولة'
                        : 'إضافة إلى حمولة الفلك'}
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        )}
      </PageTransition>
    </Layout>
  );
}
