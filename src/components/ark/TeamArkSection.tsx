import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import {
  ARK_LAYERS,
  calculateArkProgress,
  readSeenArkLevel,
  writeSeenArkLevel,
} from '../../features/ark/arkProgress';
import { getFirebaseApp } from '../../lib/firebase';
import { cn } from '../../lib/cn';
import type { ArkProgressRule, TeamDoc } from '../../types/firestore';
import { ArkIcon, CheckIcon } from '../icons';
import { Button, Card } from '../ui';
import { ArkProgressSvg } from './ArkProgressSvg';

interface TeamArkSectionProps {
  team: TeamDoc;
  arkProgressRule: ArkProgressRule;
  leaderboardEnabled: boolean;
}

export function TeamArkSection({ team, arkProgressRule, leaderboardEnabled }: TeamArkSectionProps) {
  const prefersReducedMotion = useReducedMotion();
  const projectId = getFirebaseApp().options.projectId || 'al-rally';

  const progress = calculateArkProgress({
    missionsCompleted: team.missionsCompleted,
    purchasesCompleted: team.purchasesCompleted ?? 0,
    rule: arkProgressRule,
  });

  // Snapshot the persisted seen level on mount so any layer > initialSeenLevel
  // animates cleanly (both on initial view and on live mission awards),
  // while reloads read the persisted value and never replay the unlock animation.
  const [initialSeenLevel] = useState<number>(() => readSeenArkLevel(projectId, team.id));
  const [selectedLayerLevel, setSelectedLayerLevel] = useState<number | null>(null);

  useEffect(() => {
    if (progress.unlockedCount <= initialSeenLevel) {
      return;
    }

    const nextTarget = progress.unlockedCount;
    // Wait briefly so React StrictMode's immediate unmount clears the first pass timer,
    // then persist the new seen level in localStorage so reloads never replay the unlock.
    const commitTimer = window.setTimeout(() => {
      writeSeenArkLevel(projectId, team.id, nextTarget);
    }, 400);

    return () => {
      window.clearTimeout(commitTimer);
    };
  }, [initialSeenLevel, progress.unlockedCount, projectId, team.id]);

  const activeStepSpec =
    selectedLayerLevel !== null
      ? (ARK_LAYERS.find((layer) => layer.level === selectedLayerLevel) ?? null)
      : progress.nextLayer;

  const isFreshUnlockBanner = progress.unlockedCount > initialSeenLevel && !prefersReducedMotion;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
            فلك الطليعة
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            كل {progress.missionsPerLayer}{' '}
            {progress.missionsPerLayer === 1 ? 'مهمة مكتملة' : 'مهام مكتملة'}
            {progress.includePurchases ? ' أو طلب مشتريات مؤكد' : ''} يضيف طبقة جديدة إلى الفلك
          </p>
        </div>

        {leaderboardEnabled && (
          <Link to="/leaderboard">
            <Button variant="outline" size="sm" icon={<ArkIcon size={16} />}>
              ترتيب الطلائع
            </Button>
          </Link>
        )}
      </div>

      <Card variant="cream" className="grid gap-6 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7 space-y-3">
          <ArkProgressSvg
            unlockedCount={progress.unlockedCount}
            newlyUnlockedFrom={initialSeenLevel}
            highlightedLayer={selectedLayerLevel}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <span>
              التقدم الحالي:{' '}
              <strong className="font-bold tabular-nums text-[var(--text-primary)]">
                {progress.unlockedCount} / {progress.totalLayers} طبقات
              </strong>
            </span>
            <span className="tabular-nums font-bold text-[var(--text-accent-mid)]">
              {progress.percentComplete}% مكتمل
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={progress.unlockedCount}
            aria-valuemin={0}
            aria-valuemax={progress.totalLayers}
            aria-label="نسبة اكتمال بناء الفلك"
            className="h-2.5 w-full overflow-hidden rounded-full border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]"
          >
            <div
              className="h-full rounded-full bg-[var(--color-brass)] transition-transform duration-500 ease-out"
              style={{
                width: '100%',
                transform: `scaleX(${progress.unlockedCount / progress.totalLayers})`,
                transformOrigin: 'right center',
              }}
            />
          </div>
        </div>

        <div className="lg:col-span-5 flex flex-col justify-between gap-4">
          <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]/55 p-4">
            {progress.isComplete ? (
              <div className="space-y-1">
                <p className="text-xs font-bold text-[var(--color-success)]">اكتمل بناء الفلك</p>
                <p className="font-display text-lg font-bold text-[var(--text-primary)]">
                  حلّقت الحمامة بغصن الزيتون
                </p>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  أتمّت طليعتكم جميع مراحل البناء الثماني بنجاح واستعداد كامل للإبحار.
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[var(--text-accent-mid)]">
                  {isFreshUnlockBanner ? 'تم تركيب طبقة جديدة الآن' : 'المرحلة القادمة'}
                </p>
                <p className="font-display text-lg font-bold text-[var(--text-primary)]">
                  {progress.unlockedCount + 1}. {progress.nextLayer?.label}
                </p>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {activeStepSpec?.description}
                </p>
                <p className="pt-1 text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                  متبقي {progress.pointsNeededForNextLayer}{' '}
                  {progress.includePurchases ? 'مهمة أو طلب شراء' : 'مهمة'} لفتح هذه الطبقة
                </p>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>مراحل البناء ({progress.totalLayers})</span>
              <span className="tabular-nums">
                {progress.missionsCompleted.toLocaleString('en-US')} مهمة
                {progress.includePurchases
                  ? ` · ${progress.purchasesCompleted.toLocaleString('en-US')} شراء`
                  : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-2">
              {ARK_LAYERS.map((layer) => {
                const unlocked = layer.level <= progress.unlockedCount;
                const isNext = !progress.isComplete && layer.level === progress.unlockedCount + 1;
                const isSelected = selectedLayerLevel === layer.level;

                return (
                  <button
                    key={layer.key}
                    type="button"
                    onClick={() =>
                      setSelectedLayerLevel((prev) => (prev === layer.level ? null : layer.level))
                    }
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-2.5 py-2 text-right text-xs transition-colors',
                      unlocked
                        ? 'border-[var(--border-brass)] bg-[var(--color-brass-soft)] text-[var(--text-primary)] font-semibold'
                        : isNext
                          ? 'border-[var(--border-wood)] bg-[var(--surface-cream-card)] text-[var(--text-primary)]'
                          : 'border-[var(--border-wood-hairline)] bg-transparent text-[var(--text-secondary)]',
                      isSelected && 'ring-1 ring-[var(--color-brass)]',
                    )}
                  >
                    <span className="truncate">
                      <span className="tabular-nums opacity-70">{layer.level}.</span> {layer.label}
                    </span>
                    {unlocked && (
                      <CheckIcon size={13} className="shrink-0 text-[var(--color-success)]" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </Card>
    </section>
  );
}
