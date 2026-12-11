/**
 * Read budget:
 * - First load: 0 Firestore reads (renders admin email/password authentication screen only).
 * - Per submit: 0 Firestore reads (Firebase Auth signInWithEmailAndPassword + role=admin claim check).
 */

import { useState, type FormEvent } from 'react';
import { SceneBackground } from '../components/SceneBackground';
import { SkyThemeToggle } from '../components/SkyThemeToggle';
import { VerseBar } from '../components/VerseBar';
import { LockIcon } from '../components/icons';
import { Button, Card, Input } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';

export function AdminLoginView() {
  const { isOffline, loginAsAdmin } = useTeamSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    setErrorMessage(null);
    setIsSubmitting(true);
    const outcome = await loginAsAdmin(email, password);
    setIsSubmitting(false);

    if (!outcome.ok) {
      setErrorMessage(outcome.message);
    }
  };

  return (
    <div className="relative flex min-h-dvh w-full flex-col justify-between overflow-hidden">
      <SceneBackground variant="login" />

      <div className="relative z-[var(--z-header)] mx-auto flex w-full max-w-6xl items-center justify-end px-4 pt-4 sm:px-6">
        <SkyThemeToggle size="sm" />
      </div>

      <main className="relative z-[var(--z-content)] mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 pb-[calc(var(--verse-bar-height)+2rem)] pt-28 sm:pt-36">
        <Card variant="cream" className="w-full space-y-6">
          <div className="space-y-2 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-brass)] bg-[var(--color-brass-soft)] text-[var(--text-accent-wood)]">
              <LockIcon size={22} />
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
              بوابة المشرفين
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              تسجيل دخول منظمي الرالي بحساب البريد الإلكتروني المصرّح له
            </p>
          </div>

          {isOffline && (
            <div
              role="status"
              className="rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.4)] bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-center text-xs font-medium text-[var(--color-warning)]"
            >
              لا يوجد اتصال بالإنترنت حالياً؛ تحقق من الشبكة قبل الدخول.
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[rgba(148,50,43,0.4)] bg-[var(--color-danger-bg)] px-3.5 py-2.5 text-center text-xs font-semibold text-[var(--color-danger)]"
            >
              {errorMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <Input
              label="البريد الإلكتروني للمشرف"
              type="email"
              dir="ltr"
              autoComplete="email"
              placeholder="organizer@example.com"
              value={email}
              disabled={isSubmitting}
              onChange={(event) => {
                setEmail(event.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
            />

            <Input
              label="كلمة المرور"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              disabled={isSubmitting}
              onChange={(event) => {
                setPassword(event.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
            />

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isSubmitting}
              disabled={isSubmitting || !email.trim() || !password}
              className="w-full"
            >
              {isSubmitting ? 'جاري التحقق...' : 'دخول لوحة التحكم'}
            </Button>
          </form>
        </Card>
      </main>

      <VerseBar />
    </div>
  );
}
