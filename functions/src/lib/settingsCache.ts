import type { Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  DEFAULT_ARK_PROGRESS_RULE,
  DEFAULT_EVENT_NAME,
  DEFAULT_HANDOUT_POINT_TEXT,
  SETTINGS_CACHE_TTL_MS,
  SETTINGS_DOC_ID,
} from '../constants.js';

export interface CachedSettings {
  storeOpen: boolean;
  eventName: string;
  handoutPointText: string;
  catalogVersion: number;
  leaderboardEnabled: boolean;
  arkProgressRule: {
    missionsPerLayer: number;
    includePurchases: boolean;
  };
}

interface SettingsCacheEntry {
  value: CachedSettings;
  loadedAtMs: number;
}

let settingsCache: SettingsCacheEntry | null = null;

export function getDefaultSettings(): CachedSettings {
  return {
    storeOpen: false,
    eventName: DEFAULT_EVENT_NAME,
    handoutPointText: DEFAULT_HANDOUT_POINT_TEXT,
    catalogVersion: 1,
    leaderboardEnabled: false,
    arkProgressRule: {
      missionsPerLayer: DEFAULT_ARK_PROGRESS_RULE.missionsPerLayer,
      includePurchases: DEFAULT_ARK_PROGRESS_RULE.includePurchases,
    },
  };
}

export async function getCachedSettings(
  db: Firestore,
  nowMs: number = Date.now(),
): Promise<CachedSettings> {
  if (settingsCache && nowMs - settingsCache.loadedAtMs < SETTINGS_CACHE_TTL_MS) {
    return settingsCache.value;
  }

  const snap = await db.collection(COLLECTIONS.SETTINGS).doc(SETTINGS_DOC_ID).get();
  const defaults = getDefaultSettings();

  if (!snap.exists) {
    settingsCache = { value: defaults, loadedAtMs: nowMs };
    return defaults;
  }

  const raw = snap.data() as Partial<CachedSettings> | undefined;
  const value: CachedSettings = {
    storeOpen: typeof raw?.storeOpen === 'boolean' ? raw.storeOpen : false,
    eventName: typeof raw?.eventName === 'string' ? raw.eventName : defaults.eventName,
    handoutPointText:
      typeof raw?.handoutPointText === 'string' ? raw.handoutPointText : defaults.handoutPointText,
    catalogVersion:
      typeof raw?.catalogVersion === 'number' && Number.isInteger(raw.catalogVersion)
        ? raw.catalogVersion
        : defaults.catalogVersion,
    leaderboardEnabled:
      typeof raw?.leaderboardEnabled === 'boolean' ? raw.leaderboardEnabled : false,
    arkProgressRule: {
      missionsPerLayer:
        typeof raw?.arkProgressRule?.missionsPerLayer === 'number' &&
        Number.isInteger(raw.arkProgressRule.missionsPerLayer) &&
        raw.arkProgressRule.missionsPerLayer >= 1
          ? raw.arkProgressRule.missionsPerLayer
          : defaults.arkProgressRule.missionsPerLayer,
      includePurchases:
        typeof raw?.arkProgressRule?.includePurchases === 'boolean'
          ? raw.arkProgressRule.includePurchases
          : defaults.arkProgressRule.includePurchases,
    },
  };

  settingsCache = { value, loadedAtMs: nowMs };
  return value;
}

export function invalidateSettingsCache(): void {
  settingsCache = null;
}
