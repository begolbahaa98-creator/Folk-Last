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
import { useTeamSession } from '../auth/TeamSessionContext';
import { useStore } from '../store/StoreContext';
import {
  clampCartQuantity,
  reconcileCartWithFreshData,
  type CartItem,
  type CatalogProduct,
} from '../store/catalogCache';

/**
 * Local cart storage + server re-validation:
 * - Stored in localStorage per teamId solely for UI convenience across reloads.
 * - Server Cloud Function `placeOrder` remains the sole source of truth for prices, stock, and totals.
 * - Re-validates fresh prices, active flags, and exact stock whenever drawer opens or /cart mounts.
 */

interface CartContextValue {
  items: CartItem[];
  totalCount: number;
  totalCredits: number;
  remainingBalance: number;
  exceedsBalance: boolean;
  isDrawerOpen: boolean;
  isRevalidating: boolean;
  notices: string[];
  cratePulseKey: number;
  openDrawer: () => void;
  closeDrawer: () => void;
  dismissNotices: () => void;
  addItem: (
    product: CatalogProduct,
    qtyToAdd: number,
    knownStock?: number,
  ) => { added: number; capped: boolean };
  updateItemQty: (productId: string, nextQty: number) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
  revalidateCart: () => Promise<void>;
  triggerCrateBounce: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function getCartStorageKey(teamId: string): string {
  return `al-rally-cargo-v1:${teamId}`;
}

function readStoredCart(teamId: string): CartItem[] {
  try {
    const raw = window.localStorage.getItem(getCartStorageKey(teamId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CartItem =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.productId === 'string' &&
        typeof item.name === 'string' &&
        typeof item.unitPrice === 'number' &&
        typeof item.qty === 'number' &&
        item.qty > 0 &&
        typeof item.maxPerOrder === 'number',
    );
  } catch {
    return [];
  }
}

function CartSessionProvider({ teamId, children }: { teamId: string | null; children: ReactNode }) {
  const { team } = useTeamSession();
  const { products, stockByProductId, fetchFreshCartTargets } = useStore();

  const [items, setItems] = useState<CartItem[]>(() => (teamId ? readStoredCart(teamId) : []));
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const [cratePulseKey, setCratePulseKey] = useState(0);

  const itemsRef = useRef<CartItem[]>(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Persist cart to localStorage for convenience
  useEffect(() => {
    if (!teamId) return;
    try {
      window.localStorage.setItem(getCartStorageKey(teamId), JSON.stringify(items));
    } catch {
      // Ignore storage write errors
    }
  }, [teamId, items]);

  const revalidateCart = useCallback(async () => {
    const currentItems = itemsRef.current;
    if (!teamId || currentItems.length === 0) return;

    setIsRevalidating(true);
    try {
      const freshMap = await fetchFreshCartTargets(currentItems.map((item) => item.productId));
      if (Object.keys(freshMap).length === 0) return;

      setItems((prev) => {
        const result = reconcileCartWithFreshData(prev, freshMap);
        if (result.notices.length > 0) {
          setNotices(result.notices);
        }
        return result.changed ? result.items : prev;
      });
    } finally {
      setIsRevalidating(false);
    }
  }, [teamId, fetchFreshCartTargets]);

  const openDrawer = useCallback(() => {
    setIsDrawerOpen(true);
    void revalidateCart();
  }, [revalidateCart]);

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
  }, []);

  const dismissNotices = useCallback(() => {
    setNotices([]);
  }, []);

  const triggerCrateBounce = useCallback(() => {
    setCratePulseKey((prev) => prev + 1);
  }, []);

  const addItem = useCallback(
    (
      product: CatalogProduct,
      qtyToAdd: number,
      knownStock?: number,
    ): { added: number; capped: boolean } => {
      const stockLimit =
        typeof knownStock === 'number'
          ? knownStock
          : (stockByProductId[product.id] ?? product.maxPerOrder);

      let actualAdded = 0;
      let wasCapped = false;

      setItems((prev) => {
        const existing = prev.find((item) => item.productId === product.id);
        const currentQty = existing ? existing.qty : 0;
        const desiredTotal = currentQty + Math.max(1, Math.floor(qtyToAdd));
        const clampedTotal = clampCartQuantity(desiredTotal, product.maxPerOrder, stockLimit);

        actualAdded = Math.max(0, clampedTotal - currentQty);
        wasCapped = clampedTotal < desiredTotal;

        if (clampedTotal <= 0) {
          return prev;
        }

        const nextEntry: CartItem = {
          productId: product.id,
          name: product.name,
          unitPrice: product.price,
          qty: clampedTotal,
          maxPerOrder: product.maxPerOrder,
          imageKey: product.imageKey,
          imageUrl: product.imageUrl,
        };

        if (existing) {
          return prev.map((item) => (item.productId === product.id ? nextEntry : item));
        }
        return [...prev, nextEntry];
      });

      return { added: actualAdded, capped: wasCapped };
    },
    [stockByProductId],
  );

  const updateItemQty = useCallback(
    (productId: string, nextQty: number) => {
      setItems((prev) => {
        const target = prev.find((item) => item.productId === productId);
        if (!target) return prev;
        if (nextQty <= 0) {
          return prev.filter((item) => item.productId !== productId);
        }
        const liveProduct = products.find((p) => p.id === productId);
        const maxPerOrder = liveProduct ? liveProduct.maxPerOrder : target.maxPerOrder;
        const knownStock = stockByProductId[productId] ?? maxPerOrder;
        const clamped = clampCartQuantity(nextQty, maxPerOrder, knownStock);

        if (clamped <= 0) {
          return prev.filter((item) => item.productId !== productId);
        }

        return prev.map((item) =>
          item.productId === productId ? { ...item, qty: clamped, maxPerOrder } : item,
        );
      });
    },
    [products, stockByProductId],
  );

  const removeItem = useCallback((productId: string) => {
    setItems((prev) => prev.filter((item) => item.productId !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
    setNotices([]);
  }, []);

  const totalCount = useMemo(() => items.reduce((sum, item) => sum + item.qty, 0), [items]);

  const totalCredits = useMemo(
    () => items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0),
    [items],
  );

  const teamBalance = team?.balance ?? 0;
  const remainingBalance = teamBalance - totalCredits;
  const exceedsBalance = totalCredits > teamBalance;

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      totalCount,
      totalCredits,
      remainingBalance,
      exceedsBalance,
      isDrawerOpen,
      isRevalidating,
      notices,
      cratePulseKey,
      openDrawer,
      closeDrawer,
      dismissNotices,
      addItem,
      updateItemQty,
      removeItem,
      clearCart,
      revalidateCart,
      triggerCrateBounce,
    }),
    [
      items,
      totalCount,
      totalCredits,
      remainingBalance,
      exceedsBalance,
      isDrawerOpen,
      isRevalidating,
      notices,
      cratePulseKey,
      openDrawer,
      closeDrawer,
      dismissNotices,
      addItem,
      updateItemQty,
      removeItem,
      clearCart,
      revalidateCart,
      triggerCrateBounce,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { teamId } = useTeamSession();
  return (
    <CartSessionProvider key={teamId ?? 'anon'} teamId={teamId}>
      {children}
    </CartSessionProvider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used inside CartProvider');
  }
  return ctx;
}
