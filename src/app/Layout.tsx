import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '../lib/cn';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { useCart } from '../features/cart/CartContext';
import { useFlyToCrate } from '../features/cart/FlyToCrateContext';
import { useStore } from '../features/store/StoreContext';
import { SceneBackground } from '../components/SceneBackground';
import { SkyThemeToggle } from '../components/SkyThemeToggle';
import { VerseBar } from '../components/VerseBar';
import { ArkIcon, CrateIcon, LogoutIcon } from '../components/icons';
import { CartDrawer } from '../components/store/CartDrawer';
import { Button } from '../components/ui';

interface LayoutProps {
  children: ReactNode;
  headerAction?: ReactNode;
  showDesignNav?: boolean;
}

export function Layout({ children, headerAction, showDesignNav = false }: LayoutProps) {
  const prefersReducedMotion = useReducedMotion();
  const location = useLocation();
  const { status, team, logout } = useTeamSession();
  const { totalCount, cratePulseKey, openDrawer } = useCart();
  const { registerCrateTarget } = useFlyToCrate();
  const { settings } = useStore();
  const isTeamSession = status === 'team' && team !== null;

  return (
    <div className="relative min-h-dvh w-full">
      <SceneBackground />

      <header className="sticky top-0 z-[var(--z-header)] border-b border-[var(--border-wood-hairline)] bg-[var(--surface-header)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:gap-6 sm:px-6 lg:px-8">
          <Link
            to={isTeamSession ? '/' : '/design'}
            className="inline-flex items-center gap-2 text-base sm:text-lg font-bold text-[var(--text-primary)] whitespace-nowrap shrink-0"
          >
            <ArkIcon size={22} className="text-[var(--text-accent-mid)]" />
            <span className="font-display">ورشة الفلك</span>
          </Link>

          {showDesignNav ? (
            <nav
              aria-label="أقسام نظام التصميم"
              className="hidden md:flex items-center gap-6 text-sm font-medium text-[var(--text-secondary)]"
            >
              <a
                href="#palette"
                className="whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]"
              >
                الألوان والخطوط
              </a>
              <a
                href="#icons"
                className="whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]"
              >
                الأيقونات
              </a>
              <a
                href="#controls"
                className="whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]"
              >
                عناصر التحكم
              </a>
              <a
                href="#surfaces"
                className="whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]"
              >
                البطاقات والنوافذ
              </a>
            </nav>
          ) : isTeamSession ? (
            <div className="flex min-w-0 items-center gap-5">
              <nav
                aria-label="التنقل الرئيسي"
                className="hidden md:flex items-center gap-5 text-sm font-medium text-[var(--text-secondary)]"
              >
                <Link
                  to="/"
                  className={cn(
                    'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                    location.pathname === '/' &&
                      'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
                  )}
                >
                  الرئيسية
                </Link>
                <Link
                  to="/catalog"
                  className={cn(
                    'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                    (location.pathname.startsWith('/catalog') ||
                      location.pathname.startsWith('/product')) &&
                      'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
                  )}
                >
                  الكتالوج
                </Link>
                <Link
                  to="/cart"
                  className={cn(
                    'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                    location.pathname === '/cart' &&
                      'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
                  )}
                >
                  الحمولة
                </Link>
                <Link
                  to="/orders"
                  className={cn(
                    'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                    (location.pathname.startsWith('/orders') ||
                      location.pathname.startsWith('/order-confirmation')) &&
                      'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
                  )}
                >
                  طلباتي
                </Link>
                {settings.leaderboardEnabled && (
                  <Link
                    to="/leaderboard"
                    className={cn(
                      'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                      location.pathname === '/leaderboard' &&
                        'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
                    )}
                  >
                    الترتيب
                  </Link>
                )}
              </nav>

              <div className="flex min-w-0 items-center gap-1.5 text-xs sm:gap-2 sm:text-sm">
                <span className="hidden sm:inline truncate max-w-[140px] font-semibold text-[var(--text-primary)]">
                  {team.name}
                </span>
                <span aria-hidden="true" className="hidden sm:inline text-[var(--text-secondary)]">
                  ·
                </span>
                <span className="whitespace-nowrap shrink-0 font-bold tabular-nums text-[var(--color-brass)]">
                  {team.balance.toLocaleString('en-US')} نقطة
                </span>
              </div>
            </div>
          ) : (
            <div className="hidden md:block" />
          )}

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <SkyThemeToggle size="sm" />
            {headerAction}
            {isTeamSession && (
              <>
                <motion.button
                  key={cratePulseKey}
                  ref={registerCrateTarget}
                  type="button"
                  onClick={openDrawer}
                  initial={false}
                  animate={
                    cratePulseKey > 0 && !prefersReducedMotion
                      ? { scale: [1, 1.18, 0.94, 1] }
                      : { scale: 1 }
                  }
                  transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  aria-label="فتح حمولة الفلك"
                  className="relative inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-brass)] bg-[var(--color-brass-soft)] px-2.5 text-xs font-bold text-[var(--text-primary)] transition-colors hover:bg-[var(--color-brass)]/25 whitespace-nowrap shrink-0"
                >
                  <CrateIcon size={18} className="text-[var(--text-accent-wood)]" />
                  <span className="hidden sm:inline">الحمولة</span>
                  <span className="tabular-nums font-bold text-[var(--color-brass)]">
                    ({totalCount})
                  </span>
                </motion.button>

                <div className="hidden md:block">
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<LogoutIcon size={16} />}
                    onClick={() => void logout()}
                    aria-label="تسجيل الخروج"
                  >
                    <span className="hidden sm:inline">خروج</span>
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>

        {!showDesignNav && isTeamSession && (
          <nav
            aria-label="التنقل السريع للهاتف"
            className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-[var(--border-wood-hairline)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)]"
          >
            <Link
              to="/"
              className={cn(
                'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                location.pathname === '/' &&
                  'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
              )}
            >
              الرئيسية
            </Link>
            <Link
              to="/catalog"
              className={cn(
                'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                (location.pathname.startsWith('/catalog') ||
                  location.pathname.startsWith('/product')) &&
                  'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
              )}
            >
              الكتالوج
            </Link>
            <Link
              to="/cart"
              className={cn(
                'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                location.pathname === '/cart' &&
                  'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
              )}
            >
              الحمولة
            </Link>
            <Link
              to="/orders"
              className={cn(
                'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                (location.pathname.startsWith('/orders') ||
                  location.pathname.startsWith('/order-confirmation')) &&
                  'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
              )}
            >
              طلباتي
            </Link>
            {settings.leaderboardEnabled && (
              <Link
                to="/leaderboard"
                className={cn(
                  'whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)]',
                  location.pathname === '/leaderboard' &&
                    'font-bold text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--color-brass)]',
                )}
              >
                الترتيب
              </Link>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="ms-auto shrink-0 cursor-pointer whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              خروج
            </button>
          </nav>
        )}
      </header>

      <main className="relative z-[var(--z-content)] mx-auto w-full max-w-6xl px-4 pt-5 pb-[calc(var(--verse-bar-height)+2.5rem)] sm:px-6 lg:px-8">
        {children}
      </main>

      {isTeamSession && <CartDrawer />}

      <VerseBar />
    </div>
  );
}
