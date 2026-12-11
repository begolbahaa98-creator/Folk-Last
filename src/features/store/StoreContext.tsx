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
import { apiRequest, subscribeServerEvents } from '../../lib/api';
import { sanitizeImageUrl } from '../../lib/safeUrl';
import type { ArkProgressRule, SettingsDoc } from '../../types/models';
import { useTeamSession } from '../auth/TeamSessionContext';
import {
  readCachedCatalog,
  writeCachedCatalog,
  type CatalogProduct,
  type FreshProductSnapshot,
} from './catalogCache';

export const STOCK_REFRESH_COOLDOWN_SECONDS = 30;
const STORE_CACHE_NAMESPACE = 'al-rally-neon';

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

function normalizeCatalogProduct(raw: Record<string, unknown>): CatalogProduct {
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    name: typeof raw.name === 'string' ? raw.name : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    category:
      raw.category === 'ropes' ||
      raw.category === 'poles' ||
      raw.category === 'tools' ||
      raw.category === 'hardware' ||
      raw.category === 'other'
        ? raw.category
        : 'other',
    price: typeof raw.price === 'number' && Number.isFinite(raw.price) ? Math.round(raw.price) : 0,
    maxPerOrder:
      typeof raw.maxPerOrder === 'number' && Number.isFinite(raw.maxPerOrder)
        ? Math.max(1, Math.floor(raw.maxPerOrder))
        : 1,
    active: raw.active === true,
    sortOrder:
      typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder)
        ? Math.floor(raw.sortOrder)
        : 999,
    imageKey: typeof raw.imageKey === 'string' ? raw.imageKey : 'default',
    imageUrl: typeof raw.imageUrl === 'string' ? sanitizeImageUrl(raw.imageUrl) : null,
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

  useEffect(() => {
    if (stockRefreshCooldownSeconds <= 0) return;
    const intervalId = window.setInterval(() => {
      setStockRefreshCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [stockRefreshCooldownSeconds]);

  useEffect(() => {
    if (!isTeamAuthenticated) {
      return;
    }

    let mounted = true;

    const syncCatalogForVersion = (targetVersion: number) => {
      if (loadedCatalogVersionRef.current === targetVersion) {
        return;
      }

      const cached = readCachedCatalog(STORE_CACHE_NAMESPACE, targetVersion);
      if (cached && cached.length > 0) {
        loadedCatalogVersionRef.current = targetVersion;
        setProducts(cached);
        setCatalogError(null);
        setIsCatalogLoading(false);
        return;
      }

      setIsCatalogLoading(true);
      setCatalogError(null);

      void apiRequest<{ products: Array<Record<string, unknown>> }>('/api/store/products')
        .then((res) => {
          if (!mounted) return;
          const nextProducts = (res.products ?? []).map(normalizeCatalogProduct);
          loadedCatalogVersionRef.current = targetVersion;
          setProducts(nextProducts);
          if (nextProducts.length > 0) {
            writeCachedCatalog(STORE_CACHE_NAMESPACE, targetVersion, nextProducts);
          }
          setIsCatalogLoading(false);
        })
        .catch(() => {
          if (!mounted) return;
          setCatalogError('تعذر تحميل قائمة مستلزمات الورشة. تحقق من الاتصال ثم حاول مجدداً.');
          setIsCatalogLoading(false);
        });
    };

    const fetchSettings = () => {
      void apiRequest<Partial<SettingsDoc>>('/api/store/settings')
        .then((raw) => {
          if (!mounted) return;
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
        })
        .catch(() => {
          if (!mounted) return;
          syncCatalogForVersion(DEFAULT_STORE_SETTINGS.catalogVersion);
        });
    };

    fetchSettings();
    const unsubscribeSse = subscribeServerEvents({
      onSettingsUpdated: () => {
        fetchSettings();
      },
    });

    return () => {
      mounted = false;
      unsubscribeSse();
    };
  }, [isTeamAuthenticated]);

  const executeCoarseInventoryRead = useCallback(async () => {
    const res = await apiRequest<{ stockByProductId: Record<string, number> }>(
      '/api/store/inventory',
    );
    const nextStock: Record<string, number> = {};
    for (const [productId, stockVal] of Object.entries(res.stockByProductId ?? {})) {
      nextStock[productId] =
        typeof stockVal === 'number' && Number.isFinite(stockVal)
          ? Math.max(0, Math.floor(stockVal))
          : 0;
    }
    setStockByProductId(nextStock);
    setLastStockRefreshAt(Date.now());
  }, []);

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
      const cachedProduct: CatalogProduct | null =
        productsRef.current.find((item) => item.id === productId) ?? null;

      try {
        const res = await apiRequest<{
          product: Record<string, unknown> | null;
          stock: number;
        }>(`/api/store/products/${encodeURIComponent(productId)}`);

        const resolvedProduct = res.product ? normalizeCatalogProduct(res.product) : cachedProduct;
        const stock =
          typeof res.stock === 'number' && Number.isFinite(res.stock)
            ? Math.max(0, Math.floor(res.stock))
            : (stockByProductIdRef.current[productId] ?? 0);

        setStockByProductId((prev) => ({
          ...prev,
          [productId]: stock,
        }));

        return {
          product: resolvedProduct,
          stock,
        };
      } catch {
        return cachedProduct
          ? {
              product: cachedProduct,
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

      try {
        const res = await apiRequest<{
          items: Record<string, { product: Record<string, unknown> | null; stock: number }>;
        }>('/api/store/products/batch', {
          method: 'POST',
          body: { productIds: uniqueIds },
        });

        const result: Record<string, FreshProductSnapshot> = {};
        const stockPatch: Record<string, number> = {};

        for (const id of uniqueIds) {
          const entry = res.items?.[id];
          if (!entry || !entry.product) {
            result[id] = { product: null, stock: 0 };
            stockPatch[id] = 0;
            continue;
          }
          const normalized = normalizeCatalogProduct(entry.product);
          const stock =
            typeof entry.stock === 'number' && Number.isFinite(entry.stock)
              ? Math.max(0, Math.floor(entry.stock))
              : 0;
          result[id] = { product: normalized, stock };
          stockPatch[id] = stock;
        }

        if (Object.keys(stockPatch).length > 0) {
          setStockByProductId((prev) => ({
            ...prev,
            ...stockPatch,
          }));
        }

        return result;
      } catch {
        return {};
      }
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
