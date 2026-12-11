export const SETTINGS_ROW_ID = 'global';

export const SETTINGS_CACHE_TTL_MS = 60_000;
export const ORDER_COOLDOWN_MS = 4_000;

export const LOGIN_WINDOW_MS = 10 * 60_000;
export const LOGIN_LOCKOUT_MS = 5 * 60_000;
export const LOGIN_MAX_FAILURES_PER_DEVICE = 5;
export const LOGIN_MAX_FAILURES_PER_IP = 8;
export const LOGIN_MIN_DURATION_MS = 250;

export const ARK_TOTAL_LAYERS = 8;

export const DEFAULT_EVENT_NAME = 'الرالي — ورشة الفلك';
export const DEFAULT_HANDOUT_POINT_TEXT = 'نقطة التسليم الرئيسية بالمعسكر';
export const DEFAULT_ARK_PROGRESS_RULE = {
  missionsPerLayer: 1,
  includePurchases: false,
} as const;
