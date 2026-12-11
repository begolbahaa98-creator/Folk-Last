import type { LedgerEntryType, OrderStatus, TimestampValue } from '../../types/models';

export function getOrderStatusMeta(status: OrderStatus): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'new':
      return {
        label: 'جديد — بانتظار التجهيز',
        toneClass: 'text-[var(--text-accent-wood)]',
      };
    case 'preparing':
      return {
        label: 'قيد التجهيز بالورشة',
        toneClass: 'text-[var(--color-warning)]',
      };
    case 'delivered':
      return {
        label: 'تم التسليم',
        toneClass: 'text-[var(--color-success)]',
      };
    case 'cancelled':
      return {
        label: 'ملغى (تم رد النقاط)',
        toneClass: 'text-[var(--color-danger)]',
      };
    default:
      return {
        label: 'قيد المراجعة',
        toneClass: 'text-[var(--text-secondary)]',
      };
  }
}

export function getLedgerTypeLabel(type: LedgerEntryType): string {
  switch (type) {
    case 'initial':
      return 'رصيد افتتاحي';
    case 'purchase':
      return 'شراء مستلزمات';
    case 'mission_reward':
      return 'مكافأة مهمة';
    case 'refund':
      return 'استرداد قيمة طلب';
    case 'manual_adjustment':
      return 'تعديل إداري';
    default:
      return 'حركة رصيد';
  }
}

export function formatArabicTimestamp(
  ts: TimestampValue | Date | { toDate?: () => Date } | null | undefined,
): string {
  if (ts === null || ts === undefined) {
    return 'الآن';
  }

  let date: Date;
  if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts === 'string' || typeof ts === 'number') {
    date = new Date(ts);
  } else if (typeof ts === 'object' && typeof ts.toDate === 'function') {
    date = ts.toDate();
  } else {
    return 'الآن';
  }

  if (Number.isNaN(date.getTime())) {
    return 'الآن';
  }

  try {
    return new Intl.DateTimeFormat('ar-EG', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}
