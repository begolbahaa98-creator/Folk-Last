import { ARK_TOTAL_LAYERS } from '../constants.js';
import type { CachedSettings } from './settingsCache.js';

export function computeArkLevel(
  missionsCompleted: number,
  purchasesCompleted: number,
  rule: CachedSettings['arkProgressRule'],
): number {
  const safeMissions =
    Number.isInteger(missionsCompleted) && missionsCompleted > 0 ? missionsCompleted : 0;
  const safePurchases =
    Number.isInteger(purchasesCompleted) && purchasesCompleted > 0 ? purchasesCompleted : 0;
  const missionsPerLayer =
    Number.isInteger(rule.missionsPerLayer) && rule.missionsPerLayer >= 1
      ? rule.missionsPerLayer
      : 1;
  const totalPoints = safeMissions + (rule.includePurchases ? safePurchases : 0);
  return Math.min(ARK_TOTAL_LAYERS, Math.floor(totalPoints / missionsPerLayer));
}
