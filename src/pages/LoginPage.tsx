import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { SceneBackground } from '../components/SceneBackground';
import { SkyThemeToggle } from '../components/SkyThemeToggle';
import { VerseBar } from '../components/VerseBar';
import { ArkIcon, LockIcon } from '../components/icons';
import { Button, Card, Input } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LoginPage() {
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();
  const {
    status,
    databaseConfigured,
    neonProjectId,
    isOffline,
    sessionNotice,
    clearSessionNotice,
    loginWithCode,
  } = useTeamSession();

  const [code, setCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSurging, setIsSurging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);
  const [shakeCount, setShakeCount] = useState(0);

  const surgeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (surgeTimerRef.current !== null) {
        window.clearTimeout(surgeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const intervalId = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [lockoutSeconds]);

  // If user already holds an active session and isn't mid-submit or mid-surge, route cleanly
  if (status === 'team' && !isSurging && !isSubmitting) {
    return <Navigate to="/" replace />;
  }

  if (status === 'admin' && !isSurging && !isSubmitting) {
    return <Navigate to="/admin" replace />;
  }

  const isLockedOut = lockoutSeconds > 0;
  const isDisabled =
    !databaseConfigured || isSubmitting || isSurging || isLockedOut || !code.trim();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!databaseConfigured || isSubmitting || isSurging || isLockedOut) return;

    clearSessionNotice();
    setErrorMessage(null);
    setIsSubmitting(true);

    const outcome = await loginWithCode(code);

    if (outcome.ok) {
      setCode('');
      setIsSurging(true);
      setIsSubmitting(false);
      const delayMs = prefersReducedMotion ? 120 : 820;
      surgeTimerRef.current = window.setTimeout(() => {
        navigate('/', { replace: true });
      }, delayMs);
      return;
    }

    setIsSubmitting(false);

    if (outcome.kind === 'lockout') {
      setLockoutSeconds(outcome.retryAfterSeconds ?? 300);
      setErrorMessage(null);
      return;
    }

    if (outcome.kind === 'wrong_code') {
      setShakeCount((prev) => prev + 1);
    }
    setErrorMessage(outcome.message);
  };

  return (
    <div className="relative flex min-h-dvh w-full flex-col justify-between overflow-hidden">
      <SceneBackground variant="login" surging={isSurging} />

      {/* Minimal top corner theme switch */}
      <div className="relative z-[var(--z-header)] mx-auto flex w-full max-w-6xl items-center justify-end px-4 pt-4 sm:px-6">
        <SkyThemeToggle size="sm" />
      </div>

      {/* Workshop opening glow overlay on login success */}
      <motion.div
        aria-hidden="true"
        initial={false}
        animate={{ opacity: isSurging ? 0.24 : 0 }}
        transition={{ duration: prefersReducedMotion ? 0 : 0.65 }}
        className="pointer-events-none fixed inset-0 z-[5] bg-[var(--color-cream)]"
      />

      <main className="relative z-[var(--z-content)] mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-end px-4 pb-[calc(var(--verse-bar-height)+2rem)] pt-32 sm:justify-center sm:pt-44">
        <motion.div
          key={shakeCount}
          animate={
            shakeCount > 0 && !prefersReducedMotion ? { x: [0, -9, 9, -6, 6, -3, 0] } : { x: 0 }
          }
          transition={{ duration: 0.42, ease: 'easeInOut' }}
          className="w-full"
        >
          <motion.div
            initial={false}
            animate={
              isSurging && !prefersReducedMotion
                ? { opacity: 0, y: -14, scale: 0.98 }
                : { opacity: 1, y: 0, scale: 1 }
            }
            transition={{ duration: prefersReducedMotion ? 0 : 0.55 }}
          >
            <Card variant="cream" className="w-full space-y-6">
              <div className="space-y-2 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-brass)] bg-[var(--color-brass-soft)] text-[var(--text-accent-wood)]">
                  <ArkIcon size={24} />
                </div>
                <h1 className="font-display text-3xl font-bold text-[var(--text-primary)]">
                  الرالي
                </h1>
                <p className="text-sm font-medium text-[var(--text-secondary)]">
                  ورشة الفلك — بوابة دخول الفرق
                </p>
              </div>

              {status !== 'loading' && !databaseConfigured && (
                <div
                  role="status"
                  className="rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-center text-xs leading-relaxed font-medium text-[var(--color-warning)]"
                >
                  بانتظار ربط قاعدة بيانات Neon: أضف{' '}
                  <span dir="ltr" className="font-mono font-bold">
                    DATABASE_URL
                  </span>{' '}
                  للمشروع{' '}
                  <span dir="ltr" className="font-mono font-bold">
                    {neonProjectId}
                  </span>{' '}
                  من إعدادات الأسرار في المنصة.
                </div>
              )}

              {isOffline && (
                <div
                  role="status"
                  className="rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.4)] bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-center text-xs font-medium text-[var(--color-warning)]"
                >
                  أنت غير متصل بالإنترنت حالياً؛ تأكد من الشبكة قبل الدخول.
                </div>
              )}

              {sessionNotice && !isLockedOut && !errorMessage && (
                <div
                  role="status"
                  className="rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.4)] bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-center text-xs font-medium text-[var(--color-warning)]"
                >
                  {sessionNotice}
                </div>
              )}

              {isLockedOut && (
                <div
                  role="status"
                  aria-live="polite"
                  className="space-y-1 rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-4 py-3 text-center"
                >
                  <p className="text-xs font-semibold text-[var(--color-warning)]">
                    تم إيقاف محاولات الدخول مؤقتاً. يرجى الانتظار قبل المحاولة مجدداً.
                  </p>
                  <p
                    dir="ltr"
                    className="font-display text-lg font-bold tabular-nums text-[var(--text-primary)]"
                  >
                    {formatCountdown(lockoutSeconds)}
                  </p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <Input
                  label="رمز الفريق السري"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  dir="ltr"
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  value={code}
                  disabled={!databaseConfigured || isSubmitting || isSurging || isLockedOut}
                  onChange={(event) => {
                    setCode(event.target.value);
                    if (errorMessage) setErrorMessage(null);
                    if (sessionNotice) clearSessionNotice();
                  }}
                  leadingIcon={<LockIcon size={18} />}
                  error={errorMessage ?? undefined}
                  className="text-center tracking-wider font-semibold"
                />

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  loading={isSubmitting || isSurging}
                  disabled={isDisabled}
                  className="w-full"
                >
                  {isSurging
                    ? 'جاري فتح الورشة...'
                    : isSubmitting
                      ? 'جاري التحقق...'
                      : 'دخول الورشة'}
                </Button>
              </form>
            </Card>
          </motion.div>
        </motion.div>
      </main>

      <VerseBar />
    </div>
  );
}
