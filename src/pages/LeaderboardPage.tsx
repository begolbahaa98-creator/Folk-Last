/**
 * Read budget:
 * - First load: 1 Firestore `getDoc` read on `leaderboard/summary` when `settings.leaderboardEnabled` is true (0 reads when disabled).
 * - Per interaction: 1 Firestore `getDoc` read on manual refresh button click, enforced with a strict 30-second cooldown.
 * - Zero `onSnapshot` listeners and zero queries over the `teams` collection.
 */

import { doc, getDoc, type Timestamp } from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Layout } from '../app/Layout';
import { ArkIcon, BackIcon, LockIcon, RefreshIcon, TrophyIcon } from '../components/icons';
import { Button, Card, PageTransition, Skeleton } from '../components/ui';
import { ARK_TOTAL_LAYERS, getArkLayerByLevel } from '../features/ark/arkProgress';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { formatArabicTimestamp } from '../features/orders/orderDisplay';
import { useStore } from '../features/store/StoreContext';
import { cn } from '../lib/cn';
import { getFirebaseDb } from '../lib/firebase';
import {
  COLLECTIONS,
  LEADERBOARD_DOC_ID,
  type LeaderboardEntry,
  type LeaderboardSummaryDoc,
} from '../types/firestore';

export const LEADERBOARD_REFRESH_COOLDOWN_SECONDS = 30;

export function LeaderboardPage() {
  const { teamId } = useTeamSession();
  const { settings } = useStore();

  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [summaryUpdatedAt, setSummaryUpdatedAt] = useState<Timestamp | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(settings.leaderboardEnabled);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const hasInitialFetchedRef = useRef(false);

  // Countdown tick for the 30-second manual pull cooldown
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timerId = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [cooldownSeconds]);

  const fetchSummaryOnce = useCallback(async () => {
    const db = getFirebaseDb();
    const summaryRef = doc(db, COLLECTIONS.LEADERBOARD, LEADERBOARD_DOC_ID);
    const snap = await getDoc(summaryRef);
    if (!snap.exists()) {
      return { entries: [] as LeaderboardEntry[], updatedAt: null };
    }
    const data = snap.data() as Partial<LeaderboardSummaryDoc>;
    const rawEntries = Array.isArray(data.entries) ? data.entries : [];
    const sorted = [...rawEntries].sort((a, b) => {
      if (b.arkLevel !== a.arkLevel) return b.arkLevel - a.arkLevel;
      if (b.missionsCompleted !== a.missionsCompleted) {
        return b.missionsCompleted - a.missionsCompleted;
      }
      return String(a.teamName ?? '').localeCompare(String(b.teamName ?? ''), 'ar');
    });
    return {
      entries: sorted,
      updatedAt: data.updatedAt ?? null,
    };
  }, []);

  // Load summary doc once on mount when enabled (StrictMode-safe with cleanup cancellation)
  useEffect(() => {
    if (!settings.leaderboardEnabled) {
      hasInitialFetchedRef.current = false;
      return;
    }
    if (hasInitialFetchedRef.current) {
      return;
    }

    let mounted = true;
    void fetchSummaryOnce()
      .then((res) => {
        if (!mounted) return;
        hasInitialFetchedRef.current = true;
        setEntries(res.entries);
        setSummaryUpdatedAt(res.updatedAt);
        setError(null);
        setIsLoading(false);
      })
      .catch((err: { code?: string }) => {
        if (!mounted) return;
        if (err?.code === 'permission-denied') {
          setError('لوحة ترتيب الطلائع متوقفة حالياً من قِبل المشرف.');
        } else {
          setError('تعذر تحميل ترتيب الطلائع حالياً. تحقق من الاتصال ثم أعد المحاولة.');
        }
        setIsLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [fetchSummaryOnce, settings.leaderboardEnabled]);

  const handleManualRefresh = async () => {
    if (!settings.leaderboardEnabled || cooldownSeconds > 0 || isRefreshing) {
      return;
    }
    setIsRefreshing(true);
    setError(null);
    try {
      const res = await fetchSummaryOnce();
      setEntries(res.entries);
      setSummaryUpdatedAt(res.updatedAt);
      setCooldownSeconds(LEADERBOARD_REFRESH_COOLDOWN_SECONDS);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'permission-denied') {
        setError('لوحة ترتيب الطلائع متوقفة حالياً من قِبل المشرف.');
      } else {
        setError('تعذر تحديث الترتيب حالياً. تحقق من الاتصال وحاول بعد قليل.');
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <Layout>
      <PageTransition className="space-y-6">
        <section className="pt-2 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[var(--text-accent-mid)]">
                <TrophyIcon size={20} />
                <span className="text-xs font-semibold">{settings.eventName}</span>
              </div>
              <h1 className="font-display text-3xl font-bold text-[var(--text-primary)]">
                ترتيب بناء الفلك
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {settings.leaderboardEnabled && (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<RefreshIcon size={16} />}
                  loading={isRefreshing}
                  disabled={cooldownSeconds > 0}
                  onClick={() => void handleManualRefresh()}
                >
                  {cooldownSeconds > 0 ? `تحديث متاح بعد ${cooldownSeconds} ث` : 'تحديث الترتيب'}
                </Button>
              )}

              <Link to="/">
                <Button variant="outline" size="sm" icon={<BackIcon size={16} />}>
                  العودة إلى الورشة
                </Button>
              </Link>
            </div>
          </div>

          {!settings.leaderboardEnabled ? (
            <Card variant="cream" className="py-12 text-center space-y-3">
              <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-brass)] bg-[var(--color-brass-soft)] text-[var(--text-accent-mid)]">
                <LockIcon size={22} />
              </div>
              <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                لوحة الترتيب متوقفة حالياً
              </h2>
              <p className="mx-auto max-w-md text-sm text-[var(--text-secondary)]">
                أغلق المشرف عرض الترتيب العام مؤقتاً؛ ويمكنك متابعة بناء فلك طليعتك من الصفحة
                الرئيسية.
              </p>
              <div className="pt-2">
                <Link to="/">
                  <Button variant="primary" size="md">
                    العودة إلى الورشة
                  </Button>
                </Link>
              </div>
            </Card>
          ) : (
            <div className="space-y-4">
              {error && (
                <Card variant="cream">
                  <p className="text-sm font-medium text-[var(--color-danger)]">{error}</p>
                </Card>
              )}

              {isLoading ? (
                <Card variant="cream" className="space-y-3">
                  {[1, 2, 3, 4].map((row) => (
                    <Skeleton key={row} className="h-16 w-full" />
                  ))}
                </Card>
              ) : entries.length === 0 ? (
                <Card variant="cream" className="py-10 text-center space-y-2">
                  <ArkIcon size={28} className="mx-auto text-[var(--text-accent-mid)]" />
                  <p className="font-display text-lg font-bold text-[var(--text-primary)]">
                    لا توجد بيانات ترتيب مسجلة بعد
                  </p>
                  <p className="text-sm text-[var(--text-secondary)]">
                    ستظهر الطلائع هنا فور إضافة الفرق واحتساب المهام المكتملة.
                  </p>
                </Card>
              ) : (
                <Card variant="cream" padding="none" className="overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-wood-hairline)] px-5 py-3 text-xs text-[var(--text-secondary)]">
                    <span>
                      الطلائع المشاركة:{' '}
                      <strong className="font-bold tabular-nums text-[var(--text-primary)]">
                        {entries.length.toLocaleString('en-US')}
                      </strong>
                    </span>
                    {summaryUpdatedAt !== null && (
                      <span>آخر تحديث للوحة: {formatArabicTimestamp(summaryUpdatedAt)}</span>
                    )}
                  </div>

                  <ul className="divide-y divide-[var(--border-wood-hairline)]">
                    {entries.map((entry, idx) => {
                      const rank = idx + 1;
                      const safeLevel = Math.max(
                        0,
                        Math.min(ARK_TOTAL_LAYERS, Math.floor(entry.arkLevel ?? 0)),
                      );
                      const layerSpec = getArkLayerByLevel(safeLevel);
                      const isCurrentTeam = entry.teamId === teamId;

                      return (
                        <li
                          key={entry.teamId}
                          className={cn(
                            'flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between',
                            isCurrentTeam && 'bg-[var(--color-brass-soft)]/55',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-3.5">
                            <span
                              className={cn(
                                'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-bold tabular-nums',
                                rank === 1
                                  ? 'border-[var(--color-brass)] bg-[var(--color-brass)] text-[var(--color-ink)]'
                                  : rank <= 3
                                    ? 'border-[var(--border-brass)] bg-[var(--color-brass-soft)] text-[var(--text-primary)]'
                                    : 'border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)] text-[var(--text-secondary)]',
                              )}
                            >
                              {rank}
                            </span>

                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <h2 className="truncate font-display text-base font-bold text-[var(--text-primary)]">
                                  {entry.teamName}
                                </h2>
                                {isCurrentTeam && (
                                  <span className="text-xs font-bold text-[var(--text-accent-mid)]">
                                    · طليعتك
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[var(--text-secondary)]">
                                {layerSpec
                                  ? `المرحلة الحالية: ${layerSpec.label}`
                                  : 'في مرحلة التحضير الأولي'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-4 sm:min-w-[230px] sm:justify-end">
                            <div className="flex-1 sm:w-32">
                              <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
                                <span>
                                  {safeLevel} / {ARK_TOTAL_LAYERS} طبقات
                                </span>
                                <span>{entry.missionsCompleted} مهمة</span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]">
                                <div
                                  className="h-full rounded-full bg-[var(--color-brass)]"
                                  style={{
                                    width: '100%',
                                    transform: `scaleX(${safeLevel / ARK_TOTAL_LAYERS})`,
                                    transformOrigin: 'right center',
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              )}
            </div>
          )}
        </section>
      </PageTransition>
    </Layout>
  );
}
