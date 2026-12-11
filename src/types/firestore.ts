import type { Timestamp } from 'firebase/firestore';

export const COLLECTIONS = {
  TEAMS: 'teams',
  TEAM_PRIVATE: 'private',
  PRODUCTS: 'products',
  INVENTORY: 'inventory',
  ORDERS: 'orders',
  ORDER_NUMBERS: 'orderNumbers',
  LEDGER: 'ledger',
  SETTINGS: 'settings',
  LEADERBOARD: 'leaderboard',
  AUDIT_LOG: 'auditLog',
  RATE_LIMITS: 'rateLimits',
} as const;

export const TEAM_PRIVATE_DOC_ID = 'security';
export const SETTINGS_DOC_ID = 'global';
export const LEADERBOARD_DOC_ID = 'summary';

export type IntegerCredits = number;

export type ProductCategory = 'ropes' | 'poles' | 'tools' | 'hardware' | 'other';

export type OrderStatus = 'new' | 'preparing' | 'delivered' | 'cancelled';

export type LedgerEntryType =
  'initial' | 'purchase' | 'mission_reward' | 'refund' | 'manual_adjustment';

export type StockStatus = 'available' | 'low' | 'out';

export interface TeamDoc {
  id: string;
  name: string;
  active: boolean;
  balance: IntegerCredits;
  missionsCompleted: number;
  purchasesCompleted?: number;
  lastOrderAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TeamSecurityDoc {
  codeHash: string;
  failedAttempts: number;
  lastFailedAt: Timestamp | null;
  lockoutUntil: Timestamp | null;
  updatedAt: Timestamp;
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
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface InventoryDoc {
  productId: string;
  stock: number;
  initialStock: number;
  updatedAt: Timestamp;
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
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface OrderNumberDoc {
  orderId: string;
  teamId: string;
  createdAt: Timestamp;
}

export interface LedgerEntryDoc {
  id: string;
  teamId: string;
  type: LedgerEntryType;
  amount: IntegerCredits;
  reason: string;
  orderId: string | null;
  createdBy: string;
  createdAt: Timestamp;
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
  updatedAt: Timestamp;
}

export interface LeaderboardEntry {
  teamId: string;
  teamName: string;
  arkLevel: number;
  missionsCompleted: number;
}

export interface LeaderboardSummaryDoc {
  entries: LeaderboardEntry[];
  updatedAt: Timestamp;
}

export interface AuditLogDoc {
  id: string;
  action: string;
  actorUid: string;
  actorEmail: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: Timestamp;
}

export interface RateLimitDoc {
  scope: 'ip' | 'device';
  keyHash: string;
  failedAttempts: number;
  lockoutUntil: Timestamp;
  updatedAt: Timestamp;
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
