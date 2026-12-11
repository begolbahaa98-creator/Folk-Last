import { callCloudFunction, extractCallableError } from '../../lib/firebase';
import type { ArkProgressRule, ProductCategory } from '../../types/firestore';

export interface CreateTeamPayload {
  name: string;
  initialBalance: number;
  active: boolean;
}

export interface CreateTeamResponse {
  teamId: string;
  name: string;
  active: boolean;
  balance: number;
  code: string;
}

export interface RegenerateTeamCodeResponse {
  teamId: string;
  code: string;
}

export interface AdjustCreditPayload {
  teamId: string;
  amount: number;
  reason: string;
  type?: 'mission_reward' | 'manual_adjustment';
}

export interface AdjustCreditResponse {
  teamId: string;
  newBalance: number;
  missionsCompleted: number;
  ledgerId: string;
}

export interface UpsertProductPayload {
  productId?: string;
  name: string;
  description: string;
  category: ProductCategory;
  price: number;
  maxPerOrder: number;
  stock?: number;
  active: boolean;
  sortOrder: number;
  imageKey: string;
  imageUrl?: string | null;
}

export interface BulkImportProductPayload {
  name: string;
  description: string;
  category: ProductCategory;
  price: number;
  maxPerOrder: number;
  stock?: number;
  active: boolean;
  sortOrder: number;
  imageKey: string;
  imageUrl?: string | null;
}

export interface SetStoreOpenPayload {
  storeOpen: boolean;
  eventName?: string;
  handoutPointText?: string;
  leaderboardEnabled?: boolean;
  arkProgressRule?: ArkProgressRule;
}

export function formatAdminCallableError(error: unknown, fallback: string): string {
  const parsed = extractCallableError(error);
  if (parsed.code === 'unauthenticated') {
    return 'انتهت جلسة المشرف. يرجى إعادة تسجيل الدخول.';
  }
  if (parsed.code === 'permission-denied') {
    return 'هذه العملية مخصصة لحسابات المشرفين فقط.';
  }
  if (parsed.code === 'resource-exhausted') {
    return 'طلبات متتالية بسرعة. انتظر لحظة وحاول مجدداً.';
  }
  if (parsed.code === 'unavailable' || parsed.code === 'deadline-exceeded') {
    return 'تعذر الاتصال بالخادم حالياً. تحقق من الشبكة وحاول مجدداً.';
  }
  if (parsed.message && !parsed.message.toLowerCase().includes('internal')) {
    return parsed.message;
  }
  return fallback;
}

export async function adminCreateTeam(payload: CreateTeamPayload): Promise<CreateTeamResponse> {
  return callCloudFunction<CreateTeamPayload, CreateTeamResponse>('createTeam', payload);
}

export async function adminRegenerateTeamCode(teamId: string): Promise<RegenerateTeamCodeResponse> {
  return callCloudFunction<{ teamId: string }, RegenerateTeamCodeResponse>('regenerateTeamCode', {
    teamId,
  });
}

export async function adminSetTeamActive(teamId: string, active: boolean) {
  return callCloudFunction<
    { teamId: string; active: boolean },
    { teamId: string; active: boolean }
  >('setTeamActive', { teamId, active });
}

export async function adminUpdateTeamName(teamId: string, name: string) {
  return callCloudFunction<{ teamId: string; name: string }, { teamId: string; name: string }>(
    'updateTeamName',
    { teamId, name },
  );
}

export async function adminAdjustCredit(
  payload: AdjustCreditPayload,
): Promise<AdjustCreditResponse> {
  return callCloudFunction<AdjustCreditPayload, AdjustCreditResponse>('adjustCredit', payload);
}

export async function adminUpsertProduct(payload: UpsertProductPayload) {
  return callCloudFunction<UpsertProductPayload, { productId: string; catalogVersion: number }>(
    'upsertProduct',
    payload,
  );
}

export async function adminBulkImportProducts(products: BulkImportProductPayload[]) {
  return callCloudFunction<
    { products: BulkImportProductPayload[] },
    { importedCount: number; productIds: string[]; catalogVersion: number }
  >('bulkImportProducts', { products });
}

export async function adminSetProductActive(productId: string, active: boolean) {
  return callCloudFunction<
    { productId: string; active: boolean },
    { productId: string; active: boolean; catalogVersion: number }
  >('setProductActive', { productId, active });
}

export async function adminUpdateOrderStatus(orderId: string, status: 'preparing' | 'delivered') {
  return callCloudFunction<
    { orderId: string; status: 'preparing' | 'delivered' },
    { orderId: string; status: string; changed: boolean }
  >('updateOrderStatus', { orderId, status });
}

export async function adminCancelOrder(orderId: string, reason?: string) {
  return callCloudFunction<
    { orderId: string; reason?: string },
    { orderId: string; status: 'cancelled'; alreadyCancelled: boolean; refundedAmount: number }
  >('cancelOrder', reason?.trim() ? { orderId, reason: reason.trim() } : { orderId });
}

export async function adminSetStoreOpen(payload: SetStoreOpenPayload) {
  return callCloudFunction<SetStoreOpenPayload, SetStoreOpenPayload>('setStoreOpen', payload);
}

export function getAuditActionLabel(action: string): string {
  switch (action) {
    case 'createTeam':
      return 'إنشاء فريق جديد';
    case 'regenerateTeamCode':
      return 'إعادة توليد رمز دخول';
    case 'setTeamActive':
      return 'تغيير حالة تفعيل فريق';
    case 'updateTeamName':
      return 'تعديل اسم فريق';
    case 'adjustCredit':
      return 'تعديل رصيد نقاط';
    case 'createProduct':
      return 'إضافة مستلزم للكتالوج';
    case 'updateProduct':
      return 'تعديل مستلزم';
    case 'bulkImportProducts':
      return 'استيراد جماعي من CSV';
    case 'setProductActive':
      return 'إظهار / إخفاء مستلزم';
    case 'updateOrderStatus':
      return 'تحديث حالة طلب';
    case 'cancelOrder':
      return 'إلغاء طلب واسترداد النقاط';
    case 'setStoreOpen':
      return 'تحديث إعدادات الورشة';
    default:
      return action;
  }
}

export const PRODUCT_IMAGE_KEY_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'rope-coiled', label: 'حبل مانيلا ملفوف' },
  { key: 'rope-sisal', label: 'حبل سيزال مجدول' },
  { key: 'rope-lashing', label: 'بكرة حبل تثبيت' },
  { key: 'pole-long', label: 'سارية خشبية طويلة' },
  { key: 'pole-short', label: 'أوتاد خشبية' },
  { key: 'plank-deck', label: 'ألواح سطح خشبية' },
  { key: 'hammer-carpenter', label: 'مطرقة نجارة' },
  { key: 'saw-hand', label: 'منشار يدوي' },
  { key: 'mallet-wood', label: 'مدق خشبي' },
  { key: 'nails-box', label: 'علبة مسامير' },
  { key: 'brackets-brass', label: 'زوايا نحاسية' },
  { key: 'bolts-set', label: 'براغي وصواميل' },
  { key: 'compass-nav', label: 'بوصلة ملاحة' },
  { key: 'lantern-oil', label: 'فانوس إضاءة' },
  { key: 'default', label: 'صندوق إمداد عام' },
];
