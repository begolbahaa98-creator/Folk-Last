export type IntegerCredits = number;

export type ProductCategory = 'ropes' | 'poles' | 'tools' | 'hardware' | 'other';

export type OrderStatus = 'new' | 'preparing' | 'delivered' | 'cancelled';

export type LedgerEntryType =
  | 'initial'
  | 'purchase'
  | 'mission_reward'
  | 'refund'
  | 'manual_adjustment';

export type StockStatus = 'available' | 'low' | 'out';

export type TimestampValue = string | number;

export interface CursorToken {
  createdAt: string;
  id: string;
}

export interface TeamDoc {
  id: string;
  name: string;
  active: boolean;
  balance: IntegerCredits;
  missionsCompleted: number;
  purchasesCompleted?: number;
  lastOrderAt: TimestampValue | null;
  createdAt: TimestampValue;
  updatedAt: TimestampValue;
}

export interface ProductDoc {
  id: string;
  name: string;
  description: string;
  category: ProductCategory;
  price: IntegerCredits;
  maxPerOrder: number;
  active: boolean;
  sortOrder: number;
  imageKey: string;
  imageUrl: string | null;
  createdAt: TimestampValue;
  updatedAt: TimestampValue;
}

export interface InventoryDoc {
  productId: string;
  stock: number;
  initialStock: number;
  updatedAt: TimestampValue;
}

export interface OrderItemSnapshot {
  productId: string;
  name: string;
  unitPrice: IntegerCredits;
  qty: number;
  lineTotal: IntegerCredits;
}

export interface OrderDoc {
  id: string;
  teamId: string;
  teamName: string;
  idempotencyKey: string;
  items: OrderItemSnapshot[];
  total: IntegerCredits;
  status: OrderStatus;
  orderNumber: string;
  createdAt: TimestampValue;
  updatedAt: TimestampValue;
}

export interface LedgerEntryDoc {
  id: string;
  teamId: string;
  type: LedgerEntryType;
  amount: IntegerCredits;
  reason: string;
  orderId: string | null;
  createdBy: string;
  createdAt: TimestampValue;
}

export interface ArkProgressRule {
  missionsPerLayer: number;
  includePurchases: boolean;
}

export interface SettingsDoc {
  storeOpen: boolean;
  eventName: string;
  handoutPointText: string;
  catalogVersion: number;
  leaderboardEnabled: boolean;
  arkProgressRule: ArkProgressRule;
  updatedAt: TimestampValue;
}

export interface LeaderboardEntry {
  teamId: string;
  teamName: string;
  arkLevel: number;
  missionsCompleted: number;
}

export interface AuditLogDoc {
  id: string;
  action: string;
  actorUid: string;
  actorEmail: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: TimestampValue;
}

export function isIntegerCredits(value: unknown): value is IntegerCredits {
  return typeof value === 'number' && Number.isInteger(value) && Number.isSafeInteger(value);
}

export function isPositiveInteger(value: unknown): value is number {
  return isIntegerCredits(value) && value > 0;
}

export function isNonNegativeInteger(value: unknown): value is number {
  return isIntegerCredits(value) && value >= 0;
}
