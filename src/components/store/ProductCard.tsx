import { motion, useReducedMotion } from 'framer-motion';
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn';
import { useCart } from '../../features/cart/CartContext';
import { useFlyToCrate } from '../../features/cart/FlyToCrateContext';
import type { CatalogProduct } from '../../features/store/catalogCache';
import {
  getCategoryLabel,
  getCoarseStockLabel,
  toCoarseStockStatus,
} from '../../features/store/categories';
import { ProductIllustration } from '../illustrations/ProductIllustration';
import { CrateIcon, PlusIcon } from '../icons';
import { Button } from '../ui';

interface ProductCardProps {
  product: CatalogProduct;
  stockCount?: number;
}

export function ProductCard({ product, stockCount }: ProductCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const { items, addItem } = useCart();
  const { launchFlyToCrate } = useFlyToCrate();
  const illustrationRef = useRef<HTMLDivElement | null>(null);

  const coarseStatus = toCoarseStockStatus(stockCount);
  const coarseLabel = getCoarseStockLabel(coarseStatus);
  const existingInCart = items.find((item) => item.productId === product.id)?.qty ?? 0;

  const effectiveLimit =
    typeof stockCount === 'number'
      ? Math.min(product.maxPerOrder, stockCount)
      : product.maxPerOrder;

  const isOut = coarseStatus === 'out';
  const atLimit = !isOut && existingInCart >= effectiveLimit;

  const handleQuickAdd = () => {
    if (isOut || atLimit) return;
    const outcome = addItem(product, 1, stockCount);
    if (outcome.added > 0) {
      launchFlyToCrate(illustrationRef.current, product.imageKey, product.imageUrl);
    }
  };

  return (
    <motion.article
      whileHover={prefersReducedMotion ? undefined : { y: -3 }}
      whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="surface-cream-card flex flex-col justify-between rounded-[var(--radius-lg)] p-4"
    >
      <div className="space-y-3">
        <Link to={`/product/${product.id}`} className="block">
          <div ref={illustrationRef} className="aspect-[4/3] w-full">
            <ProductIllustration
              imageKey={product.imageKey}
              imageUrl={product.imageUrl}
              alt={product.name}
              className="h-full w-full transition-transform duration-200 hover:scale-[1.02]"
            />
          </div>
        </Link>

        {/* Unboxed clean metadata row (no pill sandwiches) */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-medium text-[var(--text-secondary)]">
            {getCategoryLabel(product.category)}
          </span>
          <span
            className={cn(
              'shrink-0 font-semibold whitespace-nowrap',
              coarseStatus === 'out'
                ? 'text-[var(--color-danger)]'
                : coarseStatus === 'low'
                  ? 'text-[var(--color-warning)]'
                  : 'text-[var(--color-success)]',
            )}
          >
            {coarseLabel}
          </span>
        </div>

        <Link to={`/product/${product.id}`} className="block">
          <h3 className="font-display text-base sm:text-lg font-bold leading-snug text-[var(--text-primary)] line-clamp-2 hover:underline">
            {product.name}
          </h3>
        </Link>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--border-wood-hairline)] pt-3">
        <div>
          <p className="font-display text-lg font-bold tabular-nums text-[var(--color-brass)]">
            {product.price.toLocaleString('en-US')}{' '}
            <span className="text-xs font-medium text-[var(--text-secondary)]">نقطة</span>
          </p>
          {existingInCart > 0 && (
            <p className="text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
              في الحمولة: {existingInCart}
            </p>
          )}
        </div>

        <Button
          variant={isOut || atLimit ? 'outline' : 'primary'}
          size="sm"
          disabled={isOut || atLimit}
          icon={isOut || atLimit ? <CrateIcon size={15} /> : <PlusIcon size={15} />}
          onClick={handleQuickAdd}
        >
          {isOut ? 'نفد' : atLimit ? 'الحد الأقصى' : 'أضف للحمولة'}
        </Button>
      </div>
    </motion.article>
  );
}
