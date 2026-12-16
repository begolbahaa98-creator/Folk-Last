import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';

export type ArkTheme = 'light' | 'dark';

const THEME_STORAGE_KEY = 'al-rally-theme';

interface ThemeContextValue {
  theme: ArkTheme;
  isNight: boolean;
  setTheme: (theme: ArkTheme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): ArkTheme {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return 'light';
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * True when the day/night switch is done as ONE GPU cross-fade of two page snapshots
 * (View Transitions API). Animating colors on every element was too heavy for phones.
 * Browsers without support, or users who prefer reduced motion, get an instant switch.
 */
export function canUseThemeViewTransition(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof document.startViewTransition === 'function' &&
    !prefersReducedMotion()
  );
}

function applyThemeToDom(theme: ArkTheme) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  root.dataset.theme = theme === 'dark' ? 'night' : 'day';
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage write errors
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ArkTheme>(readInitialTheme);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  const switchTheme = useCallback((next: ArkTheme) => {
    if (!canUseThemeViewTransition()) {
      applyThemeToDom(next);
      setThemeState(next);
      return;
    }

    const root = document.documentElement;
    root.dataset.themeSwitching = 'true';
    // Rendering is paused while this callback runs, so it must stay synchronous
    // (awaiting requestAnimationFrame here would freeze the page until the 4s timeout).
    const transition = document.startViewTransition(() => {
      applyThemeToDom(next);
      flushSync(() => setThemeState(next));
    });
    const clear = () => {
      delete root.dataset.themeSwitching;
    };
    transition.finished.then(clear, clear);
  }, []);

  const setTheme = useCallback((nextTheme: ArkTheme) => switchTheme(nextTheme), [switchTheme]);

  const toggleTheme = useCallback(() => {
    switchTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
  }, [switchTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isNight: theme === 'dark',
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}
