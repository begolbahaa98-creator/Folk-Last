/**
 * Read budget (Organizer Control Center):
 * - Initial mount: 1 point read (`settings/global`) + bounded `teams` (`limit(200)`) + bounded `products` (`limit(100)`) + bounded `inventory` (`limit(100)`).
 * - Live queue: exactly 1 `onSnapshot` listener on `orders` (`orderBy('createdAt', 'desc')`, `limit(50)`), cleanly unsubscribed when leaving `/admin`.
 * - Audit log: 0 reads until tab opened; strictly paginated `getDocs` (`limit(25)`), never live.
 * - Team ledger: 0 reads until opened; strictly paginated `getDocs` (`limit(20)`).
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminAuditTab } from '../components/admin/AdminAuditTab';
import { AdminDashboardTab, type AdminTabKey } from '../components/admin/AdminDashboardTab';
import { AdminOrdersTab } from '../components/admin/AdminOrdersTab';
import { AdminProductsTab } from '../components/admin/AdminProductsTab';
import { AdminTeamsTab } from '../components/admin/AdminTeamsTab';
import type { SessionIssuedCode } from '../components/admin/TeamCodeSheetModal';
import {
  ArkIcon,
  CrateIcon,
  LogoutIcon,
  RefreshIcon,
  ScrollIcon,
  SettingsIcon,
  ShieldIcon,
  UsersIcon,
} from '../components/icons';
import { SceneBackground } from '../components/SceneBackground';
import { SkyThemeToggle } from '../components/SkyThemeToggle';
import { Badge, Button, Skeleton, ToastViewport, type ToastItem } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { getFirebaseDb } from '../lib/firebase';
import {
  COLLECTIONS,
  SETTINGS_DOC_ID,
  type OrderDoc,
  type ProductDoc,
  type SettingsDoc,
  type TeamDoc,
} from '../types/firestore';

const INITIAL_SETTINGS: SettingsDoc = {
  storeOpen: true,
  eventName: 'الرالي — ورشة الفلك',
  handoutPointText: 'خيمة الإمداد الرئيسية',
  catalogVersion: 1,
  leaderboardEnabled: true,
  arkProgressRule: {
    missionsPerLayer: 1,
    includePurchases: false,
  },
  updatedAt: { toDate: () => new Date(), toMillis: () => Date.now() } as SettingsDoc['updatedAt'],
};

const TABS: Array<{ key: AdminTabKey; label: string; shortLabel: string }> = [
  { key: 'dashboard', label: 'لوحة التحكم', shortLabel: 'الرئيسية' },
  { key: 'orders', label: 'الطلبات والتسليم', shortLabel: 'الطلبات' },
  { key: 'teams', label: 'الطلائع والنقاط', shortLabel: 'الفرق' },
  { key: 'products', label: 'المستلزمات والمخزون', shortLabel: 'الكتالوج' },
  { key: 'audit', label: 'سجل التدقيق', shortLabel: 'التدقيق' },
];

function TabIcon({ tabKey, size = 18 }: { tabKey: AdminTabKey; size?: number }) {
  switch (tabKey) {
    case 'dashboard':
      return <SettingsIcon size={size} />;
    case 'orders':
      return <ScrollIcon size={size} />;
    case 'teams':
      return <UsersIcon size={size} />;
    case 'products':
      return <CrateIcon size={size} />;
    case 'audit':
      return <ShieldIcon size={size} />;
  }
}

export function AdminShellPage() {
  const { user, logout } = useTeamSession();
  const [activeTab, setActiveTab] = useState<AdminTabKey>('dashboard');

  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [settingsSyncKey, setSettingsSyncKey] = useState(0);

  const [settings, setSettings] = useState<SettingsDoc>(INITIAL_SETTINGS);
  const [teams, setTeams] = useState<TeamDoc[]>([]);
  const [products, setProducts] = useState<ProductDoc[]>([]);
  const [stockByProductId, setStockByProductId] = useState<Record<string, number>>({});

  // RAM-only session codes (wiped automatically when component unmounts / admin leaves)
  const [sessionCodesByTeamId, setSessionCodesByTeamId] = useState<
    Record<string, SessionIssuedCode>
  >({});

  // Single bounded live orders listener (limit 50)
  const [liveOrders, setLiveOrders] = useState<OrderDoc[]>([]);
  const [liveOrdersLoading, setLiveOrdersLoading] = useState(true);
  const [lastLiveOrderCursor, setLastLiveOrderCursor] = useState<QueryDocumentSnapshot | null>(
    null,
  );
  const [hasMoreThanLiveLimit, setHasMoreThanLiveLimit] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info') => {
    toastCounterRef.current += 1;
    const id = `admin-toast-${toastCounterRef.current}`;
    const mappedTone = tone === 'error' ? 'danger' : tone;
    const title = tone === 'success' ? 'تم التنفيذ' : tone === 'error' ? 'تنبيه' : 'معلومة';

    setToasts((prev) => [...prev.slice(-2), { id, title, message, tone: mappedTone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const readAdminTeams = useCallback(async (): Promise<TeamDoc[]> => {
    const db = getFirebaseDb();
    const snap = await getDocs(
      query(collection(db, COLLECTIONS.TEAMS), orderBy('name', 'asc'), limit(200)),
    );
    return snap.docs.map((d) => ({
      ...(d.data() as Omit<TeamDoc, 'id'>),
      id: d.id,
    }));
  }, []);

  const readAdminCatalogAndInventory = useCallback(async (): Promise<{
    products: ProductDoc[];
    stockMap: Record<string, number>;
  }> => {
    const db = getFirebaseDb();
    const [prodSnap, invSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.PRODUCTS), orderBy('sortOrder', 'asc'), limit(100))),
      getDocs(query(collection(db, COLLECTIONS.INVENTORY), limit(100))),
    ]);

    const loadedProducts: ProductDoc[] = prodSnap.docs.map((d) => ({
      ...(d.data() as Omit<ProductDoc, 'id'>),
      id: d.id,
    }));
    const stockMap: Record<string, number> = {};
    for (const invDoc of invSnap.docs) {
      const val = invDoc.get('stock');
      stockMap[invDoc.id] =
        typeof val === 'number' && Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
    }

    return { products: loadedProducts, stockMap };
  }, []);

  const readAdminSettings = useCallback(async (): Promise<Partial<SettingsDoc> | null> => {
    const db = getFirebaseDb();
    const snap = await getDoc(doc(db, COLLECTIONS.SETTINGS, SETTINGS_DOC_ID));
    if (!snap.exists()) return null;
    return snap.data() as Partial<SettingsDoc>;
  }, []);

  const fetchTeams = useCallback(async () => {
    const loaded = await readAdminTeams();
    setTeams(loaded);
  }, [readAdminTeams]);

  const fetchCatalogAndInventory = useCallback(async () => {
    const { products: loadedProducts, stockMap } = await readAdminCatalogAndInventory();
    setProducts(loadedProducts);
    setStockByProductId(stockMap);
  }, [readAdminCatalogAndInventory]);

  const applyFetchedSettings = useCallback((raw: Partial<SettingsDoc> | null) => {
    if (!raw) return;
    setSettings((prev) => ({
      ...prev,
      ...raw,
      storeOpen: raw.storeOpen !== false,
      leaderboardEnabled: raw.leaderboardEnabled !== false,
      arkProgressRule: {
        missionsPerLayer: raw.arkProgressRule?.missionsPerLayer ?? 1,
        includePurchases: Boolean(raw.arkProgressRule?.includePurchases),
      },
    }));
  }, []);

  const refreshAllStatic = useCallback(async () => {
    setRefreshingAll(true);
    try {
      const [rawSettings, loadedTeams, catalogData] = await Promise.all([
        readAdminSettings(),
        readAdminTeams(),
        readAdminCatalogAndInventory(),
      ]);
      applyFetchedSettings(rawSettings);
      setTeams(loadedTeams);
      setProducts(catalogData.products);
      setStockByProductId(catalogData.stockMap);
      setSettingsSyncKey((k) => k + 1);
    } catch {
      notify('تعذر تحديث بعض بيانات لوحة التحكم.', 'error');
    } finally {
      setInitialLoading(false);
      setRefreshingAll(false);
    }
  }, [
    readAdminSettings,
    readAdminTeams,
    readAdminCatalogAndInventory,
    applyFetchedSettings,
    notify,
  ]);

  // Initial static load (bounded getDocs, state updates only inside async continuation)
  useEffect(() => {
    let mounted = true;
    void Promise.all([readAdminSettings(), readAdminTeams(), readAdminCatalogAndInventory()])
      .then(([rawSettings, loadedTeams, catalogData]) => {
        if (!mounted) return;
        applyFetchedSettings(rawSettings);
        setTeams(loadedTeams);
        setProducts(catalogData.products);
        setStockByProductId(catalogData.stockMap);
        setSettingsSyncKey((k) => k + 1);
      })
      .catch(() => {
        if (mounted) {
          notify('تعذر تحديث بعض بيانات لوحة التحكم.', 'error');
        }
      })
      .finally(() => {
        if (mounted) {
          setInitialLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [
    readAdminSettings,
    readAdminTeams,
    readAdminCatalogAndInventory,
    applyFetchedSettings,
    notify,
  ]);

  // Wipe RAM-only generated team codes immediately when leaving admin screen
  useEffect(() => {
    return () => {
      setSessionCodesByTeamId({});
    };
  }, []);

  // Single bounded live listener on newest 50 orders; strictly unsubscribed on unmount
  useEffect(() => {
    const db = getFirebaseDb();
    const ordersQuery = query(
      collection(db, COLLECTIONS.ORDERS),
      orderBy('createdAt', 'desc'),
      limit(50),
    );

    const unsubscribe = onSnapshot(
      ordersQuery,
      (snapshot) => {
        const docs: OrderDoc[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<OrderDoc, 'id'>),
          id: d.id,
        }));
        setLiveOrders(docs);
        setLastLiveOrderCursor(
          snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null,
        );
        setHasMoreThanLiveLimit(snapshot.docs.length === 50);
        setLiveOrdersLoading(false);
      },
      () => {
        setLiveOrdersLoading(false);
        notify('تعذر ربط طابور الطلبات الحي حالياً.', 'error');
      },
    );

    return () => {
      unsubscribe();
    };
  }, [notify]);

  const waitingOrdersBadge = liveOrders.filter(
    (o) => o.status === 'new' || o.status === 'preparing',
  ).length;

  const handleSettingsUpdated = useCallback((patch: Partial<SettingsDoc>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleTeamCreated = useCallback((team: TeamDoc, code: string) => {
    setTeams((prev) => [...prev, team].sort((a, b) => a.name.localeCompare(b.name, 'ar')));
    setSessionCodesByTeamId((prev) => ({
      ...prev,
      [team.id]: {
        teamId: team.id,
        teamName: team.name,
        code,
        generatedAtMs: Date.now(),
      },
    }));
  }, []);

  const handleTeamUpdated = useCallback((teamId: string, patch: Partial<TeamDoc>) => {
    setTeams((prev) =>
      prev
        .map((t) => (t.id === teamId ? { ...t, ...patch } : t))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    );
  }, []);

  const handleSessionCodeRecorded = useCallback((entry: SessionIssuedCode) => {
    setSessionCodesByTeamId((prev) => ({
      ...prev,
      [entry.teamId]: entry,
    }));
  }, []);

  const handleProductActiveChanged = useCallback((productId: string, active: boolean) => {
    setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, active } : p)));
  }, []);

  return (
    <div className="relative min-h-dvh w-full">
      <div className="no-print">
        <SceneBackground />
      </div>

      {/* Compact Sticky Organizer Header (no-print) */}
      <header className="no-print sticky top-0 z-[var(--z-header)] border-b border-[var(--border-wood-hairline)] bg-[var(--surface-header)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <ArkIcon size={22} className="shrink-0 text-[var(--color-brass)]" />
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold text-[var(--text-primary)]">
                مركز قيادة المنظمين
              </p>
              {user?.email && (
                <p
                  dir="ltr"
                  className="hidden truncate font-mono text-[11px] text-[var(--text-secondary)] sm:block"
                >
                  {user.email}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Badge
              tone={settings.storeOpen ? 'success' : 'danger'}
              className="hidden sm:inline-flex"
            >
              {settings.storeOpen ? 'الورشة مفتوحة' : 'الورشة مغلقة'}
            </Badge>

            <SkyThemeToggle size="sm" />

            <Button
              variant="outline"
              size="sm"
              loading={refreshingAll}
              icon={<RefreshIcon size={15} />}
              onClick={() => void refreshAllStatic()}
              aria-label="تحديث البيانات"
            >
              <span className="hidden sm:inline">تحديث</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              icon={<LogoutIcon size={15} />}
              onClick={() => {
                setSessionCodesByTeamId({});
                void logout();
              }}
              aria-label="تسجيل الخروج"
            >
              <span className="hidden sm:inline">خروج</span>
            </Button>
          </div>
        </div>

        {/* Desktop Tab Strip */}
        <nav
          aria-label="أقسام لوحة المنظمين"
          className="hidden border-t border-[var(--border-wood-hairline)] md:block"
        >
          <div className="mx-auto flex max-w-6xl items-center gap-1 px-4 sm:px-6 lg:px-8">
            {TABS.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`relative inline-flex min-h-[44px] cursor-pointer items-center gap-2 border-b-2 px-4 text-sm font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'border-[var(--color-brass)] text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <TabIcon tabKey={tab.key} size={16} />
                  <span>{tab.label}</span>
                  {tab.key === 'orders' && waitingOrdersBadge > 0 && (
                    <span className="rounded-[var(--radius-sm)] bg-[var(--color-brass)] px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-[var(--text-on-brass)]">
                      {waitingOrdersBadge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Main Organizer Content (bottom padded on mobile so fixed tab bar never covers actions) */}
      <main className="relative z-[var(--z-content)] mx-auto w-full max-w-6xl px-4 pt-5 pb-24 sm:px-6 md:pb-12 lg:px-8">
        {initialLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-36 w-full rounded-[var(--radius-xl)]" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          </div>
        ) : (
          <>
            {activeTab === 'dashboard' && (
              <AdminDashboardTab
                key={settingsSyncKey}
                settings={settings}
                teams={teams}
                orders={liveOrders}
                products={products}
                onSettingsUpdated={handleSettingsUpdated}
                onNavigateTab={setActiveTab}
                onNotify={notify}
              />
            )}

            {activeTab === 'orders' && (
              <AdminOrdersTab
                liveOrders={liveOrders}
                liveOrdersLoading={liveOrdersLoading}
                lastLiveOrderCursor={lastLiveOrderCursor}
                hasMoreThanLiveLimit={hasMoreThanLiveLimit}
                onNotify={notify}
              />
            )}

            {activeTab === 'teams' && (
              <AdminTeamsTab
                teams={teams}
                eventName={settings.eventName}
                sessionCodesByTeamId={sessionCodesByTeamId}
                onTeamCreated={handleTeamCreated}
                onTeamUpdated={handleTeamUpdated}
                onSessionCodeRecorded={handleSessionCodeRecorded}
                onRefreshTeams={fetchTeams}
                onNotify={notify}
              />
            )}

            {activeTab === 'products' && (
              <AdminProductsTab
                products={products}
                stockByProductId={stockByProductId}
                onRefreshCatalog={fetchCatalogAndInventory}
                onProductActiveChanged={handleProductActiveChanged}
                onNotify={notify}
              />
            )}

            {activeTab === 'audit' && <AdminAuditTab onNotify={notify} />}
          </>
        )}
      </main>

      {/* Phone-first Thumb Bottom Tab Bar (< 15% viewport sticky height, no-print) */}
      <nav
        aria-label="التنقل السريع للمنظم"
        className="no-print fixed inset-x-0 bottom-0 z-[var(--z-header)] grid h-16 grid-cols-5 border-t border-[var(--border-wood-hairline)] bg-[var(--surface-header)] backdrop-blur-md md:hidden"
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`relative flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-bold transition-colors ${
                active ? 'text-[var(--color-brass)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <span className="relative inline-flex">
                <TabIcon tabKey={tab.key} size={19} />
                {tab.key === 'orders' && waitingOrdersBadge > 0 && (
                  <span className="absolute -top-1.5 -left-2.5 rounded-[var(--radius-sm)] bg-[var(--color-brass)] px-1 text-[10px] leading-tight font-bold tabular-nums text-[var(--text-on-brass)]">
                    {waitingOrdersBadge}
                  </span>
                )}
              </span>
              <span className="truncate max-w-full">{tab.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      <div className="no-print">
        <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      </div>
    </div>
  );
}
