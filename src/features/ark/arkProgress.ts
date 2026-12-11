import type { ArkProgressRule } from '../../types/firestore';

export const ARK_TOTAL_LAYERS = 8;

export type ArkLayerKey =
  'keel' | 'ribs' | 'hull_planks' | 'deck' | 'cabin' | 'roof' | 'mast' | 'dove';

export interface ArkLayerSpec {
  level: number;
  key: ArkLayerKey;
  label: string;
  description: string;
}

export const ARK_LAYERS: readonly ArkLayerSpec[] = [
  {
    level: 1,
    key: 'keel',
    label: 'العارضة السفلية',
    description: 'العمود الأساسي الذي يحمل هيكل الفلك بأكمله.',
  },
  {
    level: 2,
    key: 'ribs',
    label: 'الضلوع المقوّسة',
    description: 'الأضلاع الخشبية المتينة التي تشكّل انحناء السفينة.',
  },
  {
    level: 3,
    key: 'hull_planks',
    label: 'ألواح البدن',
    description: 'صفوف الألواح الخشبية المشدودة حول الهيكل.',
  },
  {
    level: 4,
    key: 'deck',
    label: 'سطح الفلك',
    description: 'الأرضية الرئيسية المتماسكة لحركة الطليعة والحمولة.',
  },
  {
    level: 5,
    key: 'cabin',
    label: 'المقصورة',
    description: 'جدران المقصورة الوسطى وباب الحمولة والنوافذ.',
  },
  {
    level: 6,
    key: 'roof',
    label: 'السقف',
    description: 'السقف الخشبي المائل لحماية الفلك من الأمطار.',
  },
  {
    level: 7,
    key: 'mast',
    label: 'الصاري والشراع',
    description: 'الصاري المرتفع والشراع الكشفي المشدود بالربطات.',
  },
  {
    level: 8,
    key: 'dove',
    label: 'الحمامة وغصن الزيتون',
    description: 'اكتمال بناء الفلك وتحلّق الحمامة ببشارة السلام.',
  },
] as const;

export interface ArkProgressSummary {
  missionsCompleted: number;
  purchasesCompleted: number;
  missionsPerLayer: number;
  includePurchases: boolean;
  totalPoints: number;
  unlockedCount: number;
  totalLayers: number;
  percentComplete: number;
  nextLayer: ArkLayerSpec | null;
  pointsIntoCurrentLayer: number;
  pointsNeededForNextLayer: number;
  isComplete: boolean;
}

function clampNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

export function calculateArkProgress(input: {
  missionsCompleted?: number;
  purchasesCompleted?: number;
  rule?: ArkProgressRule;
}): ArkProgressSummary {
  const missionsCompleted = clampNonNegativeInt(input.missionsCompleted);
  const purchasesCompleted = clampNonNegativeInt(input.purchasesCompleted);
  const missionsPerLayer = Math.max(1, clampNonNegativeInt(input.rule?.missionsPerLayer ?? 1) || 1);
  const includePurchases = input.rule?.includePurchases === true;

  const totalPoints = missionsCompleted + (includePurchases ? purchasesCompleted : 0);
  const unlockedCount = Math.min(ARK_TOTAL_LAYERS, Math.floor(totalPoints / missionsPerLayer));
  const percentComplete = Math.round((unlockedCount / ARK_TOTAL_LAYERS) * 100);
  const isComplete = unlockedCount >= ARK_TOTAL_LAYERS;
  const nextLayer = !isComplete ? (ARK_LAYERS[unlockedCount] ?? null) : null;
  const pointsIntoCurrentLayer = isComplete ? missionsPerLayer : totalPoints % missionsPerLayer;
  const pointsNeededForNextLayer = isComplete ? 0 : missionsPerLayer - pointsIntoCurrentLayer;

  return {
    missionsCompleted,
    purchasesCompleted,
    missionsPerLayer,
    includePurchases,
    totalPoints,
    unlockedCount,
    totalLayers: ARK_TOTAL_LAYERS,
    percentComplete,
    nextLayer,
    pointsIntoCurrentLayer,
    pointsNeededForNextLayer,
    isComplete,
  };
}

export function getArkLayerByLevel(level: number): ArkLayerSpec | null {
  if (!Number.isInteger(level) || level < 1 || level > ARK_TOTAL_LAYERS) {
    return null;
  }
  return ARK_LAYERS[level - 1] ?? null;
}

export function getArkSeenStorageKey(projectId: string, teamId: string): string {
  return `al-rally-ark-seen-v1:${projectId}:${teamId}`;
}

export function readSeenArkLevel(projectId: string, teamId: string): number {
  if (typeof window === 'undefined' || !teamId) return 0;
  try {
    const raw = window.localStorage.getItem(getArkSeenStorageKey(projectId, teamId));
    if (!raw) return 0;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0) return 0;
    return Math.min(ARK_TOTAL_LAYERS, parsed);
  } catch {
    return 0;
  }
}

export function writeSeenArkLevel(projectId: string, teamId: string, level: number): void {
  if (typeof window === 'undefined' || !teamId) return;
  const clamped = Math.max(0, Math.min(ARK_TOTAL_LAYERS, Math.floor(level)));
  try {
    window.localStorage.setItem(getArkSeenStorageKey(projectId, teamId), String(clamped));
  } catch {
    // Ignore storage quota or private-mode restriction
  }
}
