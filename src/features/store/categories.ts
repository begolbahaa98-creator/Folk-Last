import type { ProductCategory, StockStatus } from '../../types/firestore';

export interface CategoryMeta {
  id: ProductCategory;
  label: string;
  subtitle: string;
  sampleKey: string;
}

export const PRODUCT_CATEGORIES: CategoryMeta[] = [
  {
    id: 'ropes',
    label: 'الحبال والعقد',
    subtitle: 'حبال قنب وسيزال للربطات الكشفية والجسور',
    sampleKey: 'rope-coiled',
  },
  {
    id: 'poles',
    label: 'الأخشاب والأوتاد',
    subtitle: 'سواري وألواح وأوتاد لبناء هيكل الفلك',
    sampleKey: 'pole-long',
  },
  {
    id: 'tools',
    label: 'الأدوات اليدوية',
    subtitle: 'مطارق ومناشير وأدوات نجارة للعمل الميداني',
    sampleKey: 'hammer-carpenter',
  },
  {
    id: 'hardware',
    label: 'المسامير واللوازم',
    subtitle: 'مسامير وزوايا نحاسية وبراغي تثبيت متينة',
    sampleKey: 'nails-box',
  },
  {
    id: 'other',
    label: 'مستلزمات أخرى',
    subtitle: 'إضاءة وملاحة ولوازم مساندة للورشة',
    sampleKey: 'compass-nav',
  },
];

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  ropes: 'الحبال والعقد',
  poles: 'الأخشاب والأوتاد',
  tools: 'الأدوات اليدوية',
  hardware: 'المسامير واللوازم',
  other: 'مستلزمات أخرى',
};

export function getCategoryLabel(category: ProductCategory): string {
  return CATEGORY_LABELS[category] ?? 'مستلزمات أخرى';
}

export const LOW_STOCK_THRESHOLD = 5;

export function toCoarseStockStatus(stock: number | undefined): StockStatus {
  if (typeof stock !== 'number' || stock <= 0) return 'out';
  if (stock <= LOW_STOCK_THRESHOLD) return 'low';
  return 'available';
}

export function getCoarseStockLabel(status: StockStatus): string {
  if (status === 'out') return 'نفد المخزون';
  if (status === 'low') return 'كمية محدودة';
  return 'متوفر';
}
