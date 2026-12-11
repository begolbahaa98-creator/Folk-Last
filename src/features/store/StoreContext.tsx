import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getFirebaseApp, getFirebaseDb } from '../../lib/firebase';
import { sanitizeImageUrl } from '../../lib/safeUrl';
import {
  COLLECTIONS,
  SETTINGS_DOC_ID,
  type ArkProgressRule,
  type SettingsDoc,
} from '../../types/firestore';
import { useTeamSession } from '../auth/TeamSessionContext';
import {
  readCachedCatalog,
  writeCachedCatalog,
  type CatalogProduct,
  type FreshProductSnapshot,
} from './catalogCache';

/**
 * Read budget documentation (Quota Rules 1–6):
 * - Settings: 1 shared onSnapshot listener on `settings/global` per team session (1 initial read + updates only on admin edits).
 * - Catalog: 0 reads if `localStorage` matches `settings.catalogVersion`; otherwise 1 bounded query (`limit(100)`) per version change.
 * - Coarse stock: 1 bounded `inventory` read (`limit(100)`) on first session load + manual refresh with strict 30s cooldown.
 * - Targeted point reads (`getDoc` on product/inventory): only on Product Detail page open and Cart open/re-validate.
 */

export const STOCK_REFRESH_COOLDOWN_SECONDS = 30;

export interface StoreSettingsState {
  storeOpen: boolean;
  eventName: string;
  handoutPointText: string;
  catalogVersion: number;
  leaderboardEnabled: boolean;
  arkProgressRule: ArkProgressRule;
}

const DEFAULT_STORE_SETTINGS: StoreSettingsState = {
  storeOpen: true,
  eventName: 'الرالي — ورشة الفلك',
  handoutPointText: 'خيمة الإمداد الرئيسية',
  catalogVersion: 1,
  leaderboardEnabled: true,
  arkProgressRule: {
    missionsPerLayer: 1,
    includePurchases: false,
  },
};

interface StoreContextValue {
  settings: StoreSettingsState;
  products: CatalogProduct[];
  stockByProductId: Record<string, number>;
  isCatalogLoading: boolean;
  isStockRefreshing: boolean;
  catalogError: string | null;
  stockRefreshCooldownSeconds: number;
  lastStockRefreshAt: number | null;
  refreshCoarseStock: () => Promise<{ ok: boolean; remainingSeconds: number }>;
  fetchProductExact: (productId: string) => Promise<FreshProductSnapshot | null>;
  fetchFreshCartTargets: (productIds: string[]) => Promise<Record<string, FreshProductSnapshot>>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

function mapDocToCatalogProduct(id: string, data: Record<string, unknown>): CatalogProduct {
  return {
    id,
    name: typeof data.name === 'string' ? data.name : '',
    description: typeof data.description === 'string' ? data.description : '',
    category:
      data.category === 'ropes' ||
      data.category === 'poles' ||
      data.category === 'tools' ||
      data.category === 'hardware' ||
      data.category === 'other'
        ? data.category
        : 'other',
    price:
      typeof data.price === 'number' && Number.isFinite(data.price) ? Math.round(data.price) : 0,
    maxPerOrder:
      typeof data.maxPerOrder === 'number' && Number.isFinite(data.maxPerOrder)
        ? Math.max(1, Math.floor(data.maxPerOrder))
        : 1,
    active: data.active === true,
    sortOrder:
      typeof data.sortOrder === 'number' && Number.isFinite(data.sortOrder)
        ? Math.floor(data.sortOrder)
        : 999,
    imageKey: typeof data.imageKey === 'string' ? data.imageKey : 'default',
    imageUrl: typeof data.imageUrl === 'string' ? sanitizeImageUrl(data.imageUrl) : null,
  };
}

function StoreSessionProvider({
  isTeamAuthenticated,
  children,
}: {
  isTeamAuthenticated: boolean;
  children: ReactNode;
}) {
  const [settings, setSettings] = useState<StoreSettingsState>(DEFAULT_STORE_SETTINGS);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [stockByProductId, setStockByProductId] = useState<Record<string, number>>({});
  const [isCatalogLoading, setIsCatalogLoading] = useState<boolean>(isTeamAuthenticated);
  const [isStockRefreshing, setIsStockRefreshing] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [stockRefreshCooldownSeconds, setStockRefreshCooldownSeconds] = useState(0);
  const [lastStockRefreshAt, setLastStockRefreshAt] = useState<number | null>(null);

  const loadedCatalogVersionRef = useRef<number | null>(null);
  const initialStockLoadedRef = useRef(false);
  const productsRef = useRef<CatalogProduct[]>(products);
  const stockByProductIdRef = useRef<Record<string, number>>(stockByProductId);

  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  useEffect(() => {
    stockByProductIdRef.current = stockByProductId;
  }, [stockByProductId]);

  // Countdown tick for manual stock refresh 30-second cooldown
  useEffect(() => {
    if (stockRefreshCooldownSeconds <= 0) return;
    const intervalId = window.setInterval(() => {
      setStockRefreshCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [stockRefreshCooldownSeconds]);

  // Listen only to settings/global and load catalog cleanly inside the external listener callback
  useEffect(() => {
    if (!isTeamAuthenticated) {
      return;
    }

    const db = getFirebaseDb();
    const projectId = getFirebaseApp().options.projectId || 'al-rally';
    let mounted = true;
    const settingsRef = doc(db, COLLECTIONS.SETTINGS, SETTINGS_DOC_ID);

    const syncCatalogForVersion = (targetVersion: number) => {
      if (loadedCatalogVersionRef.current === targetVersion) {
        return;
      }

      const cached = readCachedCatalog(projectId, targetVersion);
      if (cached && cached.length > 0) {
        loadedCatalogVersionRef.current = targetVersion;
        setProducts(cached);
        setCatalogError(null);
        setIsCatalogLoading(false);
        return;
      }

      setIsCatalogLoading(true);
      setCatalogError(null);
      const productsQuery = query(
        collection(db, COLLECTIONS.PRODUCTS),
        where('active', '==', true),
        orderBy('sortOrder', 'asc'),
        limit(100),
      );

      void getDocs(productsQuery)
        .then((snapshot) => {
          if (!mounted) return;
          const nextProducts = snapshot.docs.map((itemDoc) =>
            mapDocToCatalogProduct(itemDoc.id, itemDoc.data() as Record<string, unknown>),
          );
          loadedCatalogVersionRef.current = targetVersion;
          setProducts(nextProducts);
          if (nextProducts.length > 0) {
            writeCachedCatalog(projectId, targetVersion, nextProducts);
          }
          setIsCatalogLoading(false);
        })
        .catch(() => {
          if (!mounted) return;
          setCatalogError('تعذر تحميل قائمة مستلزمات الورشة. تحقق من الاتصال ثم حاول مجدداً.');
          setIsCatalogLoading(false);
        });
    };

    const unsubscribe = onSnapshot(
      settingsRef,
      (snapshot) => {
        if (!mounted) return;
        if (!snapshot.exists()) {
          setSettings(DEFAULT_STORE_SETTINGS);
          syncCatalogForVersion(DEFAULT_STORE_SETTINGS.catalogVersion);
          return;
        }
        const raw = snapshot.data() as Partial<SettingsDoc>;
        const nextVersion =
          typeof raw.catalogVersion === 'number' && Number.isFinite(raw.catalogVersion)
            ? Math.floor(raw.catalogVersion)
            : 1;

        const rawRule = raw.arkProgressRule;
        const parsedMissionsPerLayer =
          typeof rawRule?.missionsPerLayer === 'number' &&
          Number.isInteger(rawRule.missionsPerLayer) &&
          rawRule.missionsPerLayer >= 1
            ? rawRule.missionsPerLayer
            : DEFAULT_STORE_SETTINGS.arkProgressRule.missionsPerLayer;
        const parsedIncludePurchases =
          typeof rawRule?.includePurchases === 'boolean'
            ? rawRule.includePurchases
            : DEFAULT_STORE_SETTINGS.arkProgressRule.includePurchases;

        setSettings({
          storeOpen: raw.storeOpen !== false,
          eventName:
            typeof raw.eventName === 'string' && raw.eventName.trim()
              ? raw.eventName
              : DEFAULT_STORE_SETTINGS.eventName,
          handoutPointText:
            typeof raw.handoutPointText === 'string' && raw.handoutPointText.trim()
              ? raw.handoutPointText
              : DEFAULT_STORE_SETTINGS.handoutPointText,
          catalogVersion: nextVersion,
          leaderboardEnabled: raw.leaderboardEnabled !== false,
          arkProgressRule: {
            missionsPerLayer: parsedMissionsPerLayer,
            includePurchases: parsedIncludePurchases,
          },
        });
        syncCatalogForVersion(nextVersion);
      },
      () => {
        if (!mounted) return;
        syncCatalogForVersion(DEFAULT_STORE_SETTINGS.catalogVersion);
      },
    );

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [isTeamAuthenticated]);

  const executeCoarseInventoryRead = useCallback(async () => {
    const db = getFirebaseDb();
    const inventoryQuery = query(collection(db, COLLECTIONS.INVENTORY), limit(100));
    const snapshot = await getDocs(inventoryQuery);
    const nextStock: Record<string, number> = {};
    for (const invDoc of snapshot.docs) {
      const stockVal = invDoc.get('stock');
      nextStock[invDoc.id] =
        typeof stockVal === 'number' && Number.isFinite(stockVal)
          ? Math.max(0, Math.floor(stockVal))
          : 0;
    }
    setStockByProductId(nextStock);
    setLastStockRefreshAt(Date.now());
  }, []);

  // Load coarse stock once per session when authenticated
  useEffect(() => {
    if (!isTeamAuthenticated || initialStockLoadedRef.current) return;
    initialStockLoadedRef.current = true;
    void executeCoarseInventoryRead().catch(() => {
      // Keep graceful empty stock map if offline; manual refresh lets team retry
    });
  }, [isTeamAuthenticated, executeCoarseInventoryRead]);

  const refreshCoarseStock = useCallback(async () => {
    if (stockRefreshCooldownSeconds > 0 || isStockRefreshing) {
      return { ok: false, remainingSeconds: stockRefreshCooldownSeconds };
    }
    setIsStockRefreshing(true);
    try {
      await executeCoarseInventoryRead();
      setStockRefreshCooldownSeconds(STOCK_REFRESH_COOLDOWN_SECONDS);
      return { ok: true, remainingSeconds: STOCK_REFRESH_COOLDOWN_SECONDS };
    } catch {
      return { ok: false, remainingSeconds: 0 };
    } finally {
      setIsStockRefreshing(false);
    }
  }, [stockRefreshCooldownSeconds, isStockRefreshing, executeCoarseInventoryRead]);

  const fetchProductExact = useCallback(
    async (productId: string): Promise<FreshProductSnapshot | null> => {
      const db = getFirebaseDb();
      let resolvedProduct: CatalogProduct | null =
        productsRef.current.find((item) => item.id === productId) ?? null;

      try {
        const [prodSnap, invSnap] = await Promise.all([
          resolvedProduct
            ? Promise.resolve(null)
            : getDoc(doc(db, COLLECTIONS.PRODUCTS, productId)).catch(() => null),
          getDoc(doc(db, COLLECTIONS.INVENTORY, productId)).catch(() => null),
        ]);

        if (!resolvedProduct && prodSnap && prodSnap.exists()) {
          resolvedProduct = mapDocToCatalogProduct(
            prodSnap.id,
            prodSnap.data() as Record<string, unknown>,
          );
        }

        const stockRaw = invSnap && invSnap.exists() ? invSnap.get('stock') : undefined;
        const stock =
          typeof stockRaw === 'number' && Number.isFinite(stockRaw)
            ? Math.max(0, Math.floor(stockRaw))
            : (stockByProductIdRef.current[productId] ?? 0);

        if (invSnap && invSnap.exists()) {
          setStockByProductId((prev) => ({
            ...prev,
            [productId]: stock,
          }));
        }

        return {
          product: resolvedProduct,
          stock,
        };
      } catch {
        return resolvedProduct
          ? {
              product: resolvedProduct,
              stock: stockByProductIdRef.current[productId] ?? 0,
            }
          : null;
      }
    },
    [],
  );

  const fetchFreshCartTargets = useCallback(
    async (productIds: string[]): Promise<Record<string, FreshProductSnapshot>> => {
      const uniqueIds = Array.from(new Set(productIds)).slice(0, 25);
      if (uniqueIds.length === 0) return {};

      const db = getFirebaseDb();
      const entries = await Promise.all(
        uniqueIds.map(async (id): Promise<[string, FreshProductSnapshot] | null> => {
          try {
            const [prodSnap, invSnap] = await Promise.all([
              getDoc(doc(db, COLLECTIONS.PRODUCTS, id)).catch((err: { code?: string }) => {
                // In Firestore Rules, inactive products return permission-denied on get()
                if (err?.code === 'permission-denied') return 'deactivated' as const;
                throw err;
              }),
              getDoc(doc(db, COLLECTIONS.INVENTORY, id)),
            ]);

            if (prodSnap === 'deactivated' || !prodSnap.exists()) {
              return [id, { product: null, stock: 0 }];
            }

            const freshProduct = mapDocToCatalogProduct(
              prodSnap.id,
              prodSnap.data() as Record<string, unknown>,
            );
            const stockRaw = invSnap.exists() ? invSnap.get('stock') : 0;
            const stock =
              typeof stockRaw === 'number' && Number.isFinite(stockRaw)
                ? Math.max(0, Math.floor(stockRaw))
                : 0;

            return [id, { product: freshProduct, stock }];
          } catch {
            // Network/transient error: omit so re-validation preserves cart item safely
            return null;
          }
        }),
      );

      const result: Record<string, FreshProductSnapshot> = {};
      const stockPatch: Record<string, number> = {};

      for (const entry of entries) {
        if (!entry) continue;
        const [id, snapshot] = entry;
        result[id] = snapshot;
        stockPatch[id] = snapshot.stock;
      }

      if (Object.keys(stockPatch).length > 0) {
        setStockByProductId((prev) => ({
          ...prev,
          ...stockPatch,
        }));
      }

      return result;
    },
    [],
  );

  const value = useMemo<StoreContextValue>(
    () => ({
      settings,
      products,
      stockByProductId,
      isCatalogLoading,
      isStockRefreshing,
      catalogError,
      stockRefreshCooldownSeconds,
      lastStockRefreshAt,
      refreshCoarseStock,
      fetchProductExact,
      fetchFreshCartTargets,
    }),
    [
      settings,
      products,
      stockByProductId,
      isCatalogLoading,
      isStockRefreshing,
      catalogError,
      stockRefreshCooldownSeconds,
      lastStockRefreshAt,
      refreshCoarseStock,
      fetchProductExact,
      fetchFreshCartTargets,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const { status } = useTeamSession();
  const isTeamAuthenticated = status === 'team';

  return (
    <StoreSessionProvider
      key={isTeamAuthenticated ? 'team' : 'guest'}
      isTeamAuthenticated={isTeamAuthenticated}
    >
      {children}
    </StoreSessionProvider>
  );
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore must be used inside StoreProvider');
  }
  return ctx;
}
