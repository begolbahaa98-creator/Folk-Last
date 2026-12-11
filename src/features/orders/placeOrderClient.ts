import {
  callCloudFunction,
  extractCallableError,
  extractCallableErrorDetails,
} from '../../lib/firebase';
import type { OrderItemSnapshot } from '../../types/firestore';

export interface PlaceOrderPayload {
  items: Array<{ productId: string; qty: number }>;
  idempotencyKey: string;
}

export interface PlaceOrderResponse {
  orderId: string;
  orderNumber: string;
  items: OrderItemSnapshot[];
  total: number;
  status: string;
  newBalance: number;
  createdAtMs: number;
  replayed: boolean;
}

export type PlaceOrderOutcome =
  | {
      ok: true;
      order: PlaceOrderResponse;
    }
  | {
      ok: false;
      kind:
        | 'store_closed'
        | 'insufficient_balance'
        | 'out_of_stock'
        | 'max_per_order'
        | 'product_unavailable'
        | 'session_expired'
        | 'rate_limited'
        | 'network_error'
        | 'server_error';
      message: string;
      productName?: string;
    };

export const MAX_ORDER_ATTEMPTS = 3;

function isTransientNetworkFailure(code: string, error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (code === 'unavailable' || code === 'deadline-exceeded' || code === 'aborted') {
    return true;
  }
  if (error instanceof Error) {
    const msg = `${error.name} ${error.message}`.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('failed to fetch') ||
      msg.includes('load failed') ||
      msg.includes('timeout')
    );
  }
  return false;
}

function computeBackoffWithJitterMs(attemptIndex: number): number {
  const base = 350 * Math.pow(2, attemptIndex);
  const jitter = Math.floor(Math.random() * 220);
  return base + jitter;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function classifyPlaceOrderError(error: unknown): PlaceOrderOutcome & { ok: false } {
  const parsed = extractCallableError(error);
  const details = extractCallableErrorDetails(error);
  const reasonCode = typeof details?.reasonCode === 'string' ? details.reasonCode : '';
  const productName = typeof details?.productName === 'string' ? details.productName : undefined;

  if (parsed.code === 'resource-exhausted' || parsed.code === 'too-many-requests') {
    return {
      ok: false,
      kind: 'rate_limited',
      message: 'تم إرسال طلبات متتالية بسرعة. يرجى الانتظار لحظة ثم المحاولة مجدداً.',
    };
  }

  if (parsed.code === 'unauthenticated' || parsed.code === 'permission-denied') {
    return {
      ok: false,
      kind: 'session_expired',
      message: 'انتهت صلاحية جلسة الفريق أو تم إيقاف التفعيل. يرجى إعادة تسجيل الدخول.',
    };
  }

  if (parsed.code === 'failed-precondition') {
    if (reasonCode === 'store_closed' || parsed.message.includes('مغلق')) {
      return {
        ok: false,
        kind: 'store_closed',
        message: 'الورشة مغلقة حالياً من قِبل المشرف ولا يمكن إرسال طلبات جديدة.',
      };
    }

    if (reasonCode === 'insufficient_balance' || parsed.message.includes('رصيد')) {
      return {
        ok: false,
        kind: 'insufficient_balance',
        message: 'رصيد الطليعة الحالي غير كافٍ لإتمام هذا الطلب.',
      };
    }

    if (reasonCode === 'out_of_stock' || parsed.message.includes('الكمية المتوفرة')) {
      return {
        ok: false,
        kind: 'out_of_stock',
        productName,
        message: productName
          ? `الكمية المتوفرة غير كافية للصنف: «${productName}».`
          : parsed.message || 'الكمية المتوفرة غير كافية لأحد الأصناف المطلوبة.',
      };
    }

    if (reasonCode === 'max_per_order' || parsed.message.includes('الحد الأقصى')) {
      return {
        ok: false,
        kind: 'max_per_order',
        productName,
        message: parsed.message || 'تجاوزت الكمية الحد الأقصى المسموح به للطلب.',
      };
    }

    if (reasonCode === 'product_unavailable' || parsed.message.includes('غير متاح')) {
      return {
        ok: false,
        kind: 'product_unavailable',
        productName,
        message: productName
          ? `الصنف «${productName}» لم يعد متاحاً في الورشة.`
          : parsed.message || 'أحد الأصناف لم يعد متاحاً حالياً.',
      };
    }
  }

  if (isTransientNetworkFailure(parsed.code, error)) {
    return {
      ok: false,
      kind: 'network_error',
      message:
        'تعذر الوصول للخادم بسبب ضعف الشبكة. يمكنك إعادة المحاولة بأمان بنفس رمز الطلب ولن يتكرر الخصم.',
    };
  }

  return {
    ok: false,
    kind: 'server_error',
    message: 'حدث خطأ مؤقت أثناء معالجة الطلب. يمكنك إعادة المحاولة بأمان الآن.',
  };
}

export async function submitPlaceOrderWithRetry(
  payload: PlaceOrderPayload,
  deps?: {
    invoke?: (req: PlaceOrderPayload) => Promise<PlaceOrderResponse>;
    waitMs?: (ms: number) => Promise<void>;
    onRetryAttempt?: (nextAttempt: number) => void;
  },
): Promise<PlaceOrderOutcome> {
  const invoke =
    deps?.invoke ??
    ((req: PlaceOrderPayload) =>
      callCloudFunction<PlaceOrderPayload, PlaceOrderResponse>('placeOrder', req));
  const waitMs = deps?.waitMs ?? sleep;

  for (let attempt = 0; attempt < MAX_ORDER_ATTEMPTS; attempt += 1) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false && attempt === 0) {
      return {
        ok: false,
        kind: 'network_error',
        message:
          'لا يوجد اتصال بالإنترنت حالياً. أعد الاتصال واضغط تأكيد مجدداً بأمان بنفس مفتاح الطلب.',
      };
    }

    try {
      const order = await invoke(payload);
      return { ok: true, order };
    } catch (error) {
      const parsed = extractCallableError(error);

      // Resilience Rule 14: STOP immediately on rate-limited / resource-exhausted errors
      if (parsed.code === 'resource-exhausted' || parsed.code === 'too-many-requests') {
        return classifyPlaceOrderError(error);
      }

      const canRetry =
        attempt < MAX_ORDER_ATTEMPTS - 1 && isTransientNetworkFailure(parsed.code, error);

      if (canRetry) {
        deps?.onRetryAttempt?.(attempt + 2);
        await waitMs(computeBackoffWithJitterMs(attempt));
        continue;
      }

      return classifyPlaceOrderError(error);
    }
  }

  return {
    ok: false,
    kind: 'network_error',
    message:
      'تعذر إتمام الاتصال بالخادم بعد عدة محاولات. يمكنك المحاولة مجدداً بأمان بنفس مفتاح الطلب.',
  };
}
