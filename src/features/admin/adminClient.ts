import { apiRequest, extractCallableError } from '../../lib/api';
import type {
  ArkProgressRule,
  AuditLogDoc,
  CursorToken,
  LedgerEntryDoc,
  OrderDoc,
  ProductCategory,
  ProductDoc,
  SettingsDoc,
  TeamDoc,
} from '../../types/models';
import type { AdminFullExportPayload } from './adminExport';

export type { CursorToken };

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

export interface AdminBootstrapResponse {
  settings: SettingsDoc;
  teams: TeamDoc[];
  products: ProductDoc[];
  stockByProductId: Record<string, number>;
  liveOrders: OrderDoc[];
  hasMoreOrders: boolean;
  lastOrderCursor: CursorToken | null;
}

function buildCursorQuery(limit: number, cursor: CursorToken | null): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) {
    params.set('cursorCreatedAt', cursor.createdAt);
    params.set('cursorId', cursor.id);
  }
  return params.toString();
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

export async function fetchAdminBootstrap(): Promise<AdminBootstrapResponse> {
  return apiRequest<AdminBootstrapResponse>('/api/admin/bootstrap');
}

export async function fetchAdminFullExport(): Promise<AdminFullExportPayload> {
  return apiRequest<AdminFullExportPayload>('/api/admin/export');
}

export async function fetchAdminTeams(): Promise<{ teams: TeamDoc[] }> {
  return apiRequest<{ teams: TeamDoc[] }>('/api/admin/teams');
}

export async function fetchAdminCatalogAndInventory(): Promise<{
  products: ProductDoc[];
  stockByProductId: Record<string, number>;
}> {
  return apiRequest<{
    products: ProductDoc[];
    stockByProductId: Record<string, number>;
  }>('/api/admin/products');
}

export async function fetchAdminOrdersPage(limit: number, cursor: CursorToken | null) {
  return apiRequest<{
    orders: OrderDoc[];
    hasMore: boolean;
    nextCursor: CursorToken | null;
  }>(`/api/admin/orders?${buildCursorQuery(limit, cursor)}`);
}

export async function lookupAdminOrder(rawQuery: string): Promise<OrderDoc> {
  const params = new URLSearchParams({ q: rawQuery });
  return apiRequest<OrderDoc>(`/api/admin/orders/lookup?${params.toString()}`);
}

export async function fetchAdminTeamLedger(
  teamId: string,
  limit: number,
  cursor: CursorToken | null,
) {
  return apiRequest<{
    entries: LedgerEntryDoc[];
    hasMore: boolean;
    nextCursor: CursorToken | null;
  }>(`/api/admin/teams/${encodeURIComponent(teamId)}/ledger?${buildCursorQuery(limit, cursor)}`);
}

export async function fetchAdminAuditLog(limit: number, cursor: CursorToken | null) {
  return apiRequest<{
    entries: AuditLogDoc[];
    hasMore: boolean;
    nextCursor: CursorToken | null;
  }>(`/api/admin/audit?${buildCursorQuery(limit, cursor)}`);
}

export async function adminCreateTeam(payload: CreateTeamPayload): Promise<CreateTeamResponse> {
  return apiRequest<CreateTeamResponse>('/api/admin/teams', {
    method: 'POST',
    body: payload,
  });
}

export async function adminRegenerateTeamCode(teamId: string): Promise<RegenerateTeamCodeResponse> {
  return apiRequest<RegenerateTeamCodeResponse>(
    `/api/admin/teams/${encodeURIComponent(teamId)}/regenerate-code`,
    { method: 'POST', body: {} },
  );
}

export async function adminSetTeamActive(teamId: string, active: boolean) {
  return apiRequest<{ teamId: string; active: boolean }>(
    `/api/admin/teams/${encodeURIComponent(teamId)}/active`,
    { method: 'PATCH', body: { active } },
  );
}

export async function adminUpdateTeamName(teamId: string, name: string) {
  return apiRequest<{ teamId: string; name: string }>(
    `/api/admin/teams/${encodeURIComponent(teamId)}/name`,
    { method: 'PATCH', body: { name } },
  );
}

export async function adminDeleteTeam(teamId: string) {
  return apiRequest<{ teamId: string; teamName: string; deleted: boolean }>(
    `/api/admin/teams/${encodeURIComponent(teamId)}`,
    { method: 'DELETE' },
  );
}

export async function adminAdjustCredit(
  payload: AdjustCreditPayload,
): Promise<AdjustCreditResponse> {
  return apiRequest<AdjustCreditResponse>('/api/admin/credit', {
    method: 'POST',
    body: payload,
  });
}

export async function adminUpsertProduct(payload: UpsertProductPayload) {
  return apiRequest<{ productId: string; catalogVersion: number }>('/api/admin/products', {
    method: 'POST',
    body: payload,
  });
}

export async function adminBulkImportProducts(products: BulkImportProductPayload[]) {
  return apiRequest<{ importedCount: number; productIds: string[]; catalogVersion: number }>(
    '/api/admin/products/bulk',
    { method: 'POST', body: { products } },
  );
}

export async function adminSetProductActive(productId: string, active: boolean) {
  return apiRequest<{ productId: string; active: boolean; catalogVersion: number }>(
    `/api/admin/products/${encodeURIComponent(productId)}/active`,
    { method: 'PATCH', body: { active } },
  );
}

export async function adminUpdateOrderStatus(orderId: string, status: 'preparing' | 'delivered') {
  return apiRequest<{ orderId: string; status: string; changed: boolean }>(
    `/api/admin/orders/${encodeURIComponent(orderId)}/status`,
    { method: 'PATCH', body: { status } },
  );
}

export async function adminCancelOrder(orderId: string, reason?: string) {
  return apiRequest<{
    orderId: string;
    status: 'cancelled';
    alreadyCancelled: boolean;
    refundedAmount: number;
  }>(`/api/admin/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    body: reason?.trim() ? { reason: reason.trim() } : {},
  });
}

export async function adminSetStoreOpen(payload: SetStoreOpenPayload) {
  return apiRequest<SetStoreOpenPayload>('/api/admin/settings', {
    method: 'PUT',
    body: payload,
  });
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
    case 'deleteTeam':
      return 'حذف طليعة تجريبية';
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
    case 'bootstrapAdmin':
      return 'تفعيل حساب المشرف الأول';
    case 'productionReset':
      return 'تصفير بيانات التجربة قبل الإطلاق';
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
