import { describe, expect, it } from 'vitest';
import { SEED_PRODUCTS_DATA } from '../src/data/seedCatalog';
import {
  clampCartQuantity,
  filterAndSortProducts,
  reconcileCartWithFreshData,
  type CartItem,
  type CatalogProduct,
} from '../src/features/store/catalogCache';
import { PRODUCT_CATEGORIES, toCoarseStockStatus } from '../src/features/store/categories';

const CATALOG_FIXTURE: CatalogProduct[] = SEED_PRODUCTS_DATA.map((item) => ({
  id: item.id,
  name: item.name,
  description: item.description,
  category: item.category,
  price: item.price,
  maxPerOrder: item.maxPerOrder,
  active: item.active,
  sortOrder: item.sortOrder,
  imageKey: item.imageKey,
  imageUrl: null,
}));

describe('Stage 5 storefront catalog, stock, and Ark Cargo logic', () => {
  it('provides 12 to 15 valid Arabic seed products across all 5 categories', () => {
    expect(SEED_PRODUCTS_DATA.length).toBeGreaterThanOrEqual(12);
    expect(SEED_PRODUCTS_DATA.length).toBeLessThanOrEqual(15);

    const ids = new Set(SEED_PRODUCTS_DATA.map((p) => p.id));
    expect(ids.size).toBe(SEED_PRODUCTS_DATA.length);

    for (const cat of PRODUCT_CATEGORIES) {
      expect(SEED_PRODUCTS_DATA.some((p) => p.category === cat.id)).toBe(true);
    }

    for (const product of SEED_PRODUCTS_DATA) {
      expect(Number.isInteger(product.price)).toBe(true);
      expect(product.price).toBeGreaterThan(0);
      expect(Number.isInteger(product.maxPerOrder)).toBe(true);
      expect(product.maxPerOrder).toBeGreaterThan(0);
      expect(Number.isInteger(product.initialStock)).toBe(true);
      expect(product.initialStock).toBeGreaterThan(0);
    }
  });

  it('filters by category and Arabic search and sorts client-side with zero inactive leaks', () => {
    const withInactive: CatalogProduct[] = [
      ...CATALOG_FIXTURE,
      {
        id: 'hidden-item',
        name: 'حبل مخفي',
        description: 'غير مفعل',
        category: 'ropes',
        price: 10,
        maxPerOrder: 1,
        active: false,
        sortOrder: 0,
        imageKey: 'rope-coiled',
        imageUrl: null,
      },
    ];

    const ropeMatches = filterAndSortProducts(withInactive, {
      search: 'حبل',
      category: 'ropes',
      sort: 'price_asc',
    });

    expect(ropeMatches.every((p) => p.active && p.category === 'ropes')).toBe(true);
    expect(ropeMatches.some((p) => p.id === 'hidden-item')).toBe(false);
    expect(ropeMatches[0].price).toBeLessThanOrEqual(ropeMatches[1].price);

    const descSorted = filterAndSortProducts(withInactive, {
      search: '',
      category: 'all',
      sort: 'price_desc',
    });
    expect(descSorted[0].price).toBeGreaterThanOrEqual(descSorted[1].price);
  });

  it('strictly clamps cart quantities to min(maxPerOrder, stock)', () => {
    expect(clampCartQuantity(10, 4, 25)).toBe(4);
    expect(clampCartQuantity(10, 8, 3)).toBe(3);
    expect(clampCartQuantity(2, 4, 0)).toBe(0);
    expect(clampCartQuantity(-3, 4, 10)).toBe(0);
    expect(clampCartQuantity(2.9, 5, 5)).toBe(2);
  });

  it('re-validates cart items against fresh prices, reduced stock, and deactivated products', () => {
    const initialCart: CartItem[] = [
      {
        productId: 'rope-hemp-12m',
        name: 'حبل قنب مبروم (١٢ متر)',
        unitPrice: 45,
        qty: 4,
        maxPerOrder: 4,
        imageKey: 'rope-coiled',
        imageUrl: null,
      },
      {
        productId: 'tool-hammer-steel',
        name: 'مطرقة نجارة بمقبض خشبي',
        unitPrice: 75,
        qty: 1,
        maxPerOrder: 2,
        imageKey: 'hammer-carpenter',
        imageUrl: null,
      },
      {
        productId: 'other-camp-lantern',
        name: 'فانوس إضاءة نحاسي للورشة',
        unitPrice: 95,
        qty: 1,
        maxPerOrder: 2,
        imageKey: 'lantern-oil',
        imageUrl: null,
      },
    ];

    const result = reconcileCartWithFreshData(initialCart, {
      'rope-hemp-12m': {
        product: { ...CATALOG_FIXTURE[0], price: 60 },
        stock: 2,
      },
      'tool-hammer-steel': {
        product: { ...CATALOG_FIXTURE[6], active: false },
        stock: 5,
      },
      'other-camp-lantern': {
        product: CATALOG_FIXTURE[13],
        stock: 0,
      },
    });

    expect(result.changed).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].unitPrice).toBe(60);
    expect(result.items[0].qty).toBe(2);
    expect(result.notices.some((msg) => msg.includes('60'))).toBe(true);
    expect(result.notices.some((msg) => msg.includes('تعديل كمية'))).toBe(true);
    expect(result.notices.some((msg) => msg.includes('لم يعد متاحاً'))).toBe(true);
    expect(result.notices.some((msg) => msg.includes('لنفاد مخزونه'))).toBe(true);
  });

  it('computes coarse stock states accurately', () => {
    expect(toCoarseStockStatus(0)).toBe('out');
    expect(toCoarseStockStatus(undefined)).toBe('out');
    expect(toCoarseStockStatus(5)).toBe('low');
    expect(toCoarseStockStatus(1)).toBe('low');
    expect(toCoarseStockStatus(6)).toBe('available');
  });
});
