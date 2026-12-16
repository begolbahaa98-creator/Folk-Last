import {
  DEFAULT_ARK_PROGRESS_RULE,
  DEFAULT_EVENT_NAME,
  DEFAULT_HANDOUT_POINT_TEXT,
  SETTINGS_CACHE_TTL_MS,
  SETTINGS_ROW_ID,
} from '../constants.ts';
import type { QueryExecutor } from '../db.ts';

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
  updatedAt: string;
}

interface SettingsRow {
  store_open: boolean;
  event_name: string;
  handout_point_text: string;
  catalog_version: number;
  leaderboard_enabled: boolean;
  ark_progress_rule: {
    missionsPerLayer?: number;
    includePurchases?: boolean;
  } | null;
  updated_at: Date | string;
}

let settingsCache: { value: CachedSettings; loadedAtMs: number } | null = null;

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
    updatedAt: new Date().toISOString(),
  };
}

export function mapSettingsRow(row: SettingsRow): CachedSettings {
  const defaults = getDefaultSettings();
  const rawRule = row.ark_progress_rule;
  return {
    storeOpen: row.store_open === true,
    eventName:
      typeof row.event_name === 'string' && row.event_name ? row.event_name : defaults.eventName,
    handoutPointText:
      typeof row.handout_point_text === 'string' && row.handout_point_text
        ? row.handout_point_text
        : defaults.handoutPointText,
    catalogVersion:
      typeof row.catalog_version === 'number' && Number.isInteger(row.catalog_version)
        ? row.catalog_version
        : defaults.catalogVersion,
    leaderboardEnabled: row.leaderboard_enabled === true,
    arkProgressRule: {
      missionsPerLayer:
        typeof rawRule?.missionsPerLayer === 'number' &&
        Number.isInteger(rawRule.missionsPerLayer) &&
        rawRule.missionsPerLayer >= 1
          ? rawRule.missionsPerLayer
          : defaults.arkProgressRule.missionsPerLayer,
      includePurchases:
        typeof rawRule?.includePurchases === 'boolean'
          ? rawRule.includePurchases
          : defaults.arkProgressRule.includePurchases,
    },
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : defaults.updatedAt,
  };
}

export async function getCachedSettings(
  db: QueryExecutor,
  nowMs: number = Date.now(),
): Promise<CachedSettings> {
  if (settingsCache && nowMs - settingsCache.loadedAtMs < SETTINGS_CACHE_TTL_MS) {
    return settingsCache.value;
  }

  const res = await db.query<SettingsRow>(
    `SELECT store_open, event_name, handout_point_text, catalog_version,
            leaderboard_enabled, ark_progress_rule, updated_at
     FROM settings WHERE id = $1 LIMIT 1`,
    [SETTINGS_ROW_ID],
  );

  if (res.rowCount === 0 || !res.rows[0]) {
    const defaults = getDefaultSettings();
    settingsCache = { value: defaults, loadedAtMs: nowMs };
    return defaults;
  }

  const value = mapSettingsRow(res.rows[0]);
  settingsCache = { value, loadedAtMs: nowMs };
  return value;
}

export function invalidateSettingsCache(): void {
  settingsCache = null;
}
