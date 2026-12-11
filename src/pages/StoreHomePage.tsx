/**
 * Read budget:
 * - First load: 1 Firestore read for `settings/global` listener + 0 or 1 catalog query (cached by `catalogVersion`) + 1 bounded `inventory` read.
 * - Per interaction (category click, scroll, quick-add): 0 Firestore reads.
 */

import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { TeamArkSection } from '../components/ark/TeamArkSection';
import { ProductIllustration } from '../components/illustrations/ProductIllustration';
import { ArkIcon, CrateIcon, LockIcon, ScrollIcon, SearchIcon } from '../components/icons';
import { ProductCard } from '../components/store/ProductCard';
import { Button, Card, PageTransition, Skeleton } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { useCart } from '../features/cart/CartContext';
import { useStore } from '../features/store/StoreContext';
import { PRODUCT_CATEGORIES } from '../features/store/categories';

export function StoreHomePage() {
  const { team, isOffline } = useTeamSession();
  const { settings, products, stockByProductId, isCatalogLoading, catalogError } = useStore();
  const { totalCount, openDrawer } = useCart();

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const product of products) {
      counts[product.category] = (counts[product.category] ?? 0) + 1;
    }
    return counts;
  }, [products]);

  const featuredProducts = useMemo(() => products.slice(0, 6), [products]);

  if (!team) {
    return null;
  }

  return (
    <Layout>
      <PageTransition className="space-y-10">
        {/* Top Horizon Hero anchored cleanly below Noah's Ark */}
        <section className="pt-28 sm:pt-36">
          {!settings.storeOpen && (
            <div
              role="status"
              className="mb-5 flex items-center gap-3 rounded-[var(--radius-lg)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-4 py-3 text-sm font-medium text-[var(--color-warning)]"
            >
              <LockIcon size={18} className="shrink-0" />
              <span>
                الورشة مغلقة حالياً من قِبل المشرف؛ يمكنك تصفح المستلزمات وتجهيز الحمولة، وسيُفتح الطلب
                فور إعادة فتح المتجر.
              </span>
            </div>
          )}

          {isOffline && (
            <div
              role="status"
              className="mb-5 rounded-[var(--radius-lg)] border border-[rgba(201,154,62,0.4)] bg-[var(--color-warning-bg)] px-4 py-3 text-xs font-medium text-[var(--color-warning)]"
            >
              أنت غير متصل بالإنترنت حالياً؛ يتم عرض الكتالوج المحفوظ مؤقتاً حتى عودة الشبكة.
            </div>
          )}

          <div className="grid gap-6 md:grid-cols-5 items-stretch">
            <Card variant="cream" className="md:col-span-3 flex flex-col justify-between gap-5">
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-[var(--text-accent-mid)]">
                  {settings.eventName} · {team.name}
                </p>
                <h1 className="font-display text-3xl font-bold leading-snug text-[var(--text-primary)] sm:text-4xl">
                  تجهيز حمولة الفلك
                </h1>
                <p className="max-w-xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
                  اختر الحبال والأخشاب والأدوات اللازمة لبناء فلك طليعتك. الاستلام الفعلي من:{' '}
                  <span className="font-semibold text-[var(--text-primary)]">
                    {settings.handoutPointText}
                  </span>
                  .
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border-wood-hairline)] pt-4">
                <Link to="/catalog">
                  <Button variant="primary" size="md" icon={<SearchIcon size={17} />}>
                    تصفح الكتالوج الكامل
                  </Button>
                </Link>
                <Button
                  variant="outline"
                  size="md"
                  icon={<CrateIcon size={17} />}
                  onClick={openDrawer}
                >
                  عرض الحمولة ({totalCount})
                </Button>
                <Link to="/orders">
                  <Button variant="outline" size="md" icon={<ScrollIcon size={17} />}>
                    طلباتي
                  </Button>
                </Link>
              </div>
            </Card>

            <Card variant="wood" className="md:col-span-2 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between border-b border-[var(--border-cream-hairline)] pb-3">
                <div className="flex items-center gap-2">
                  <ArkIcon size={20} className="text-[var(--color-brass)]" />
                  <h2 className="font-display text-lg font-bold text-[var(--color-cream)]">
                    خزينة الطليعة
                  </h2>
                </div>
                <span className="text-xs text-[var(--color-cream)]/75">مباشر</span>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-[var(--color-cream)]/80">الرصيد المتاح للإنفاق</p>
                <p className="font-display text-3xl font-bold tabular-nums text-[var(--color-brass)]">
                  {team.balance.toLocaleString('en-US')}{' '}
                  <span className="text-sm font-medium text-[var(--color-cream)]/85">نقطة</span>
                </p>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--border-cream-hairline)] pt-3 text-xs text-[var(--color-cream)]/85">
                <span>الحالة الحالية للورشة</span>
                <span className="font-bold">
                  {settings.storeOpen ? 'مفتوحة للطلبات' : 'مغلقة مؤقتاً'}
                </span>
              </div>
            </Card>
          </div>
        </section>

        {/* Team Ark Progress Visualization (0 extra reads: derived from team + settings contexts) */}
        <TeamArkSection
          team={team}
          arkProgressRule={settings.arkProgressRule}
          leaderboardEnabled={settings.leaderboardEnabled}
        />

        {/* Category Shelves */}
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              أرفف المستلزمات
            </h2>
            <Link
              to="/catalog"
              className="text-sm font-semibold text-[var(--text-accent-mid)] hover:underline whitespace-nowrap shrink-0"
            >
              عرض الكل
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {PRODUCT_CATEGORIES.map((category) => (
              <Link
                key={category.id}
                to={`/catalog?category=${category.id}`}
                className="surface-cream-card group flex flex-col justify-between gap-3 rounded-[var(--radius-lg)] p-4 transition-transform duration-200 hover:-translate-y-0.5"
              >
                <div className="aspect-[4/3] w-full">
                  <ProductIllustration
                    imageKey={category.sampleKey}
                    alt={category.label}
                    className="h-full w-full"
                  />
                </div>
                <div className="space-y-1">
                  <h3 className="font-display text-base font-bold text-[var(--text-primary)] group-hover:underline">
                    {category.label}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] line-clamp-2">
                    {category.subtitle}
                  </p>
                  <p className="pt-1 text-[11px] font-semibold tabular-nums text-[var(--text-accent-mid)]">
                    {(categoryCounts[category.id] ?? 0).toLocaleString('en-US')} مستلزم
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* Featured Items */}
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              المستلزمات المميزة
            </h2>
            <Link
              to="/catalog"
              className="text-sm font-semibold text-[var(--text-accent-mid)] hover:underline whitespace-nowrap shrink-0"
            >
              استعراض الكتالوج
            </Link>
          </div>

          {catalogError && (
            <Card variant="cream">
              <p className="text-sm font-medium text-[var(--color-danger)]">{catalogError}</p>
            </Card>
          )}

          {isCatalogLoading && products.length === 0 ? (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((item) => (
                <Card key={item} variant="cream" className="space-y-3">
                  <Skeleton className="aspect-[4/3] w-full" />
                  <Skeleton variant="text" className="w-1/3" />
                  <Skeleton variant="text" className="w-2/3" />
                  <Skeleton className="h-9 w-full" />
                </Card>
              ))}
            </div>
          ) : featuredProducts.length === 0 ? (
            <Card variant="cream" className="text-center py-10 space-y-2">
              <p className="font-display text-lg font-bold text-[var(--text-primary)]">
                لا توجد مستلزمات منشورة في الورشة حالياً
              </p>
              <p className="text-sm text-[var(--text-secondary)]">
                بانتظار قيام المشرف بإضافة منتجات الكتالوج وتفعيلها.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {featuredProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  stockCount={stockByProductId[product.id]}
                />
              ))}
            </div>
          )}
        </section>
      </PageTransition>
    </Layout>
  );
}
