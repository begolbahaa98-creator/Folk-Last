import { sanitizeImageUrl } from '../../lib/safeUrl';
import type { ProductCategory } from '../../types/firestore';

export interface CatalogProduct {
  id: string;
  name: string;
  description: string;
  category: ProductCategory;
  price: number;
  maxPerOrder: number;
  active: boolean;
  sortOrder: number;
  imageKey: string;
  imageUrl: string | null;
}

export type CatalogSortOption = 'featured' | 'price_asc' | 'price_desc' | 'name_asc';

export interface CartItem {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
  maxPerOrder: number;
  imageKey: string;
  imageUrl: string | null;
}

export interface FreshProductSnapshot {
  product: CatalogProduct | null;
  stock: number;
}

export interface CartRevalidationResult {
  items: CartItem[];
  notices: string[];
  changed: boolean;
}

interface StoredCatalogPayload {
  catalogVersion: number;
  products: CatalogProduct[];
}

const CATALOG_CACHE_KEY_PREFIX = 'al-rally-catalog-v1';

function getCatalogCacheKey(projectId: string): string {
  return `${CATALOG_CACHE_KEY_PREFIX}:${projectId}`;
}

export function readCachedCatalog(
  projectId: string,
  expectedVersion: number,
): CatalogProduct[] | null {
  try {
    const raw = window.localStorage.getItem(getCatalogCacheKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCatalogPayload>;
    if (
      typeof parsed.catalogVersion !== 'number' ||
      parsed.catalogVersion !== expectedVersion ||
      !Array.isArray(parsed.products)
    ) {
      return null;
    }
    return parsed.products.map((item) => ({
      ...item,
      imageUrl: sanitizeImageUrl(item.imageUrl),
    }));
  } catch {
    return null;
  }
}

export function writeCachedCatalog(
  projectId: string,
  catalogVersion: number,
  products: CatalogProduct[],
): void {
  try {
    const payload: StoredCatalogPayload = {
      catalogVersion,
      products,
    };
    window.localStorage.setItem(getCatalogCacheKey(projectId), JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota or private-browsing failures safely
  }
}

export function filterAndSortProducts(
  products: CatalogProduct[],
  options: {
    search: string;
    category: ProductCategory | 'all';
    sort: CatalogSortOption;
  },
): CatalogProduct[] {
  const normalizedSearch = options.search.trim().toLowerCase();

  const filtered = products.filter((product) => {
    if (!product.active) return false;
    if (options.category !== 'all' && product.category !== options.category) {
      return false;
    }
    if (!normalizedSearch) return true;
    const haystack = `${product.name} ${product.description}`.toLowerCase();
    return haystack.includes(normalizedSearch);
  });

  const sorted = [...filtered];
  if (options.sort === 'price_asc') {
    sorted.sort((a, b) => a.price - b.price || a.sortOrder - b.sortOrder);
  } else if (options.sort === 'price_desc') {
    sorted.sort((a, b) => b.price - a.price || a.sortOrder - b.sortOrder);
  } else if (options.sort === 'name_asc') {
    sorted.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  } else {
    sorted.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  return sorted;
}

export function clampCartQuantity(
  requestedQty: number,
  maxPerOrder: number,
  availableStock: number,
): number {
  if (!Number.isFinite(requestedQty) || requestedQty <= 0) return 0;
  const maxSafe = Math.max(0, Math.min(Math.floor(maxPerOrder), Math.floor(availableStock)));
  if (maxSafe <= 0) return 0;
  return Math.min(Math.floor(requestedQty), maxSafe);
}

export function reconcileCartWithFreshData(
  items: CartItem[],
  freshMap: Record<string, FreshProductSnapshot>,
): CartRevalidationResult {
  const nextItems: CartItem[] = [];
  const notices: string[] = [];
  let changed = false;

  for (const item of items) {
    const fresh = freshMap[item.productId];
    // If product check did not run (e.g. partial network error), keep item untouched
    if (!fresh) {
      nextItems.push(item);
      continue;
    }

    const { product, stock } = fresh;
    if (!product || !product.active) {
      changed = true;
      notices.push(`تمت إزالة «${item.name}» لأنه لم يعد متاحاً في الورشة.`);
      continue;
    }

    if (stock <= 0) {
      changed = true;
      notices.push(`تمت إزالة «${product.name}» لنفاد مخزونه حالياً.`);
      continue;
    }

    const maxAllowed = Math.min(product.maxPerOrder, stock);
    const nextQty = Math.min(item.qty, maxAllowed);

    if (product.price !== item.unitPrice) {
      changed = true;
      notices.push(
        `تغيّر سعر «${product.name}» من ${item.unitPrice.toLocaleString('en-US')} إلى ${product.price.toLocaleString('en-US')} نقطة.`,
      );
    }

    if (nextQty < item.qty) {
      changed = true;
      notices.push(
        `تم تعديل كمية «${product.name}» من ${item.qty} إلى ${nextQty} لتوافق المخزون والحد المتاح.`,
      );
    }

    if (
      product.name !== item.name ||
      product.maxPerOrder !== item.maxPerOrder ||
      product.imageKey !== item.imageKey ||
      product.imageUrl !== item.imageUrl
    ) {
      changed = true;
    }

    nextItems.push({
      productId: product.id,
      name: product.name,
      unitPrice: product.price,
      qty: nextQty,
      maxPerOrder: product.maxPerOrder,
      imageKey: product.imageKey,
      imageUrl: product.imageUrl,
    });
  }

  return {
    items: nextItems,
    notices,
    changed,
  };
}
