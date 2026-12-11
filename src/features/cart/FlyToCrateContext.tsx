import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ProductIllustration } from '../../components/illustrations/ProductIllustration';
import { useCart } from './CartContext';

interface FlyingToken {
  id: string;
  imageKey: string;
  imageUrl?: string | null;
  startX: number;
  startY: number;
  deltaX: number;
  deltaY: number;
}

interface FlyToCrateContextValue {
  registerCrateTarget: (element: HTMLElement | null) => void;
  launchFlyToCrate: (
    sourceElement: HTMLElement | null,
    imageKey: string,
    imageUrl?: string | null,
  ) => void;
}

const FlyToCrateContext = createContext<FlyToCrateContextValue | null>(null);

export function FlyToCrateProvider({ children }: { children: ReactNode }) {
  const prefersReducedMotion = useReducedMotion();
  const { triggerCrateBounce } = useCart();
  const crateTargetRef = useRef<HTMLElement | null>(null);
  const [tokens, setTokens] = useState<FlyingToken[]>([]);

  const registerCrateTarget = useCallback((element: HTMLElement | null) => {
    crateTargetRef.current = element;
  }, []);

  const launchFlyToCrate = useCallback(
    (sourceElement: HTMLElement | null, imageKey: string, imageUrl?: string | null) => {
      const targetEl = crateTargetRef.current;

      if (prefersReducedMotion || !sourceElement || !targetEl) {
        triggerCrateBounce();
        return;
      }

      const srcRect = sourceElement.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();

      const startX = srcRect.left + srcRect.width / 2 - 22;
      const startY = srcRect.top + srcRect.height / 2 - 22;
      const targetX = targetRect.left + targetRect.width / 2 - 22;
      const targetY = targetRect.top + targetRect.height / 2 - 22;

      const tokenId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setTokens((prev) => [
        ...prev.slice(-3),
        {
          id: tokenId,
          imageKey,
          imageUrl,
          startX,
          startY,
          deltaX: targetX - startX,
          deltaY: targetY - startY,
        },
      ]);

      window.setTimeout(() => {
        triggerCrateBounce();
      }, 420);

      window.setTimeout(() => {
        setTokens((prev) => prev.filter((token) => token.id !== tokenId));
      }, 540);
    },
    [prefersReducedMotion, triggerCrateBounce],
  );

  const value = useMemo<FlyToCrateContextValue>(
    () => ({
      registerCrateTarget,
      launchFlyToCrate,
    }),
    [registerCrateTarget, launchFlyToCrate],
  );

  return (
    <FlyToCrateContext.Provider value={value}>
      {children}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[var(--z-toast)] overflow-hidden"
      >
        <AnimatePresence>
          {tokens.map((token) => (
            <motion.div
              key={token.id}
              initial={{
                x: token.startX,
                y: token.startY,
                scale: 1,
                opacity: 0.96,
              }}
              animate={{
                x: token.startX + token.deltaX,
                y: token.startY + token.deltaY,
                scale: 0.36,
                opacity: 0.25,
              }}
              exit={{ opacity: 0 }}
              transition={{
                duration: 0.48,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="fixed top-0 left-0 h-11 w-11 rounded-full border-2 border-[var(--color-brass)] bg-[var(--surface-cream-solid)] p-1 shadow-[var(--shadow-brass)] will-change-transform"
            >
              <ProductIllustration
                imageKey={token.imageKey}
                imageUrl={token.imageUrl}
                alt=""
                className="h-full w-full rounded-full border-0 bg-transparent"
              />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </FlyToCrateContext.Provider>
  );
}

export function useFlyToCrate(): FlyToCrateContextValue {
  const ctx = useContext(FlyToCrateContext);
  if (!ctx) {
    throw new Error('useFlyToCrate must be used inside FlyToCrateProvider');
  }
  return ctx;
}
