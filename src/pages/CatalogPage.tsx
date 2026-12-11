/**
 * Read budget:
 * - First load: 0 additional Firestore reads (consumes cached catalog & coarse inventory from StoreContext).
 * - Search, category filter, and sorting: 0 Firestore reads (pure client-side computation).
 * - Manual stock refresh button: 1 bounded `inventory` read with enforced 30-second cooldown.
 */

import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { BackIcon, LockIcon, SearchIcon } from '../components/icons';
import { ProductCard } from '../components/store/ProductCard';
import { Button, Card, Input, PageTransition, Skeleton } from '../components/ui';
import { useStore } from '../features/store/StoreContext';
import { filterAndSortProducts, type CatalogSortOption } from '../features/store/catalogCache';
import { PRODUCT_CATEGORIES } from '../features/store/categories';
import { cn } from '../lib/cn';
import type { ProductCategory } from '../types/firestore';

function parseCategoryParam(raw: string | null): ProductCategory | 'all' {
  if (
    raw === 'ropes' ||
    raw === 'poles' ||
    raw === 'tools' ||
    raw === 'hardware' ||
    raw === 'other'
  ) {
    return raw;
  }
  return 'all';
}

export function CatalogPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    settings,
    products,
    stockByProductId,
    isCatalogLoading,
    isStockRefreshing,
    catalogError,
    stockRefreshCooldownSeconds,
    refreshCoarseStock,
  } = useStore();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortOption, setSortOption] = useState<CatalogSortOption>('featured');
  const selectedCategory = parseCategoryParam(searchParams.get('category'));

  // Subtle 150ms debounce while keeping typing instant
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const handleCategoryChange = (nextCategory: ProductCategory | 'all') => {
    if (nextCategory === 'all') {
      searchParams.delete('category');
      setSearchParams(searchParams, { replace: true });
    } else {
      setSearchParams({ category: nextCategory }, { replace: true });
    }
  };

  const visibleProducts = useMemo(
    () =>
      filterAndSortProducts(products, {
        search: debouncedSearch,
        category: selectedCategory,
        sort: sortOption,
      }),
    [products, debouncedSearch, selectedCategory, sortOption],
  );

  return (
    <Layout>
      <PageTransition className="space-y-6 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-accent-mid)] hover:underline"
            >
              <BackIcon size={14} />
              <span>العودة للرئيسية</span>
            </Link>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
              كتالوج ورشة الفلك
            </h1>
          </div>

          <Button
            variant="outline"
            size="sm"
            loading={isStockRefreshing}
            disabled={stockRefreshCooldownSeconds > 0 || isStockRefreshing}
            onClick={() => void refreshCoarseStock()}
          >
            {stockRefreshCooldownSeconds > 0
              ? `تحديث المخزون (${stockRefreshCooldownSeconds}ث)`
              : 'تحديث المخزون'}
          </Button>
        </div>

        {!settings.storeOpen && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-4 py-3 text-xs sm:text-sm font-medium text-[var(--color-warning)]"
          >
            <LockIcon size={17} className="shrink-0" />
            <span>المتجر مغلق حالياً؛ يمكنك استعراض المستلزمات وتجهيز الحمولة فقط.</span>
          </div>
        )}

        {/* Search, category filters, and sorting */}
        <Card variant="cream" className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <Input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="ابحث عن حبل، ساري، مطرقة، مسامير..."
                leadingIcon={<SearchIcon size={17} />}
                aria-label="بحث في الكتالوج"
              />
            </div>

            <div>
              <label htmlFor="catalog-sort" className="sr-only">
                ترتيب المستلزمات
              </label>
              <select
                id="catalog-sort"
                value={sortOption}
                onChange={(event) => setSortOption(event.target.value as CatalogSortOption)}
                className="h-11 w-full rounded-[var(--radius-md)] border border-[var(--border-wood)] bg-[var(--surface-cream-solid)] px-3.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-brass)]"
              >
                <option value="featured">الترتيب: الافتراضي</option>
                <option value="price_asc">السعر: من الأقل للأعلى</option>
                <option value="price_desc">السعر: من الأعلى للأقل</option>
                <option value="name_asc">الاسم: أ - ي</option>
              </select>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="تصنيف المستلزمات"
            className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--surface-cream-muted)]/75 p-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedCategory === 'all'}
              onClick={() => handleCategoryChange('all')}
              className={cn(
                'cursor-pointer rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
                selectedCategory === 'all'
                  ? 'bg-[var(--surface-cream-solid)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              الكل ({products.length})
            </button>

            {PRODUCT_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                role="tab"
                aria-selected={selectedCategory === category.id}
                onClick={() => handleCategoryChange(category.id)}
                className={cn(
                  'cursor-pointer rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
                  selectedCategory === category.id
                    ? 'bg-[var(--surface-cream-solid)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {category.label}
              </button>
            ))}
          </div>
        </Card>

        {catalogError && (
          <Card variant="cream">
            <p className="text-sm font-medium text-[var(--color-danger)]">{catalogError}</p>
          </Card>
        )}

        {isCatalogLoading && products.length === 0 ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <Card key={idx} variant="cream" className="space-y-3">
                <Skeleton className="aspect-[4/3] w-full" />
                <Skeleton variant="text" className="w-1/3" />
                <Skeleton variant="text" className="w-3/4" />
                <Skeleton className="h-9 w-full" />
              </Card>
            ))}
          </div>
        ) : visibleProducts.length === 0 ? (
          <Card variant="cream" className="py-12 text-center space-y-3">
            <p className="font-display text-lg font-bold text-[var(--text-primary)]">
              لم نجد مستلزمات تطابق بحثك
            </p>
            <p className="text-sm text-[var(--text-secondary)]">
              جرّب تعديل كلمة البحث أو اختيار تصنيف آخر.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearchInput('');
                setDebouncedSearch('');
                handleCategoryChange('all');
                setSortOption('featured');
              }}
            >
              إعادة ضبط الفلاتر
            </Button>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {visibleProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                stockCount={stockByProductId[product.id]}
              />
            ))}
          </div>
        )}
      </PageTransition>
    </Layout>
  );
}
