import { beforeEach, describe, expect, it } from 'vitest';
import { computeArkLevel } from '../functions/src/lib/arkProgress';
import {
  ARK_LAYERS,
  ARK_TOTAL_LAYERS,
  calculateArkProgress,
  getArkLayerByLevel,
  readSeenArkLevel,
  writeSeenArkLevel,
} from '../src/features/ark/arkProgress';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('Stage 7: Team Ark progress rules and seen-level persistence', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage },
      writable: true,
      configurable: true,
    });
  });

  it('defines the exact 8 ordered ark construction layers ending with dove & olive branch', () => {
    expect(ARK_TOTAL_LAYERS).toBe(8);
    expect(ARK_LAYERS.map((layer) => layer.key)).toEqual([
      'keel',
      'ribs',
      'hull_planks',
      'deck',
      'cabin',
      'roof',
      'mast',
      'dove',
    ]);
    expect(getArkLayerByLevel(8)?.key).toBe('dove');
    expect(getArkLayerByLevel(0)).toBeNull();
    expect(getArkLayerByLevel(9)).toBeNull();
  });

  it('computes layers based on missionsPerLayer and optional includePurchases toggle', () => {
    const missionsOnly = calculateArkProgress({
      missionsCompleted: 3,
      purchasesCompleted: 4,
      rule: { missionsPerLayer: 2, includePurchases: false },
    });
    expect(missionsOnly.unlockedCount).toBe(1);
    expect(missionsOnly.pointsIntoCurrentLayer).toBe(1);
    expect(missionsOnly.pointsNeededForNextLayer).toBe(1);
    expect(missionsOnly.nextLayer?.key).toBe('ribs');
    expect(missionsOnly.percentComplete).toBe(13);

    const withPurchases = calculateArkProgress({
      missionsCompleted: 3,
      purchasesCompleted: 4,
      rule: { missionsPerLayer: 2, includePurchases: true },
    });
    expect(withPurchases.totalPoints).toBe(7);
    expect(withPurchases.unlockedCount).toBe(3);
    expect(withPurchases.nextLayer?.key).toBe('deck');
    expect(withPurchases.pointsNeededForNextLayer).toBe(1);
  });

  it('caps unlocked layers cleanly at 8 and reports completion', () => {
    const complete = calculateArkProgress({
      missionsCompleted: 25,
      purchasesCompleted: 10,
      rule: { missionsPerLayer: 2, includePurchases: true },
    });
    expect(complete.unlockedCount).toBe(8);
    expect(complete.isComplete).toBe(true);
    expect(complete.percentComplete).toBe(100);
    expect(complete.nextLayer).toBeNull();
    expect(complete.pointsNeededForNextLayer).toBe(0);
  });

  it('keeps server computeArkLevel in exact parity with client calculation', () => {
    const cases = [
      { missions: 0, purchases: 0, rule: { missionsPerLayer: 1, includePurchases: false } },
      { missions: 2, purchases: 3, rule: { missionsPerLayer: 2, includePurchases: false } },
      { missions: 2, purchases: 3, rule: { missionsPerLayer: 2, includePurchases: true } },
      { missions: 15, purchases: 5, rule: { missionsPerLayer: 2, includePurchases: true } },
    ];

    for (const c of cases) {
      const client = calculateArkProgress({
        missionsCompleted: c.missions,
        purchasesCompleted: c.purchases,
        rule: c.rule,
      });
      const serverLevel = computeArkLevel(c.missions, c.purchases, c.rule);
      expect(serverLevel).toBe(client.unlockedCount);
    }
  });

  it('persists seen ark level per project and team cleanly without replaying reloads', () => {
    expect(readSeenArkLevel('proj-a', 'team-1')).toBe(0);

    writeSeenArkLevel('proj-a', 'team-1', 3);
    expect(readSeenArkLevel('proj-a', 'team-1')).toBe(3);
    expect(readSeenArkLevel('proj-a', 'team-2')).toBe(0);

    // Clamps out-of-range values cleanly
    writeSeenArkLevel('proj-a', 'team-1', 99);
    expect(readSeenArkLevel('proj-a', 'team-1')).toBe(8);
  });
});
