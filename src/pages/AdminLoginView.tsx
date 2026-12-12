import { useEffect, useState, type FormEvent } from 'react';
import { SceneBackground } from '../components/SceneBackground';
import { SkyThemeToggle } from '../components/SkyThemeToggle';
import { VerseBar } from '../components/VerseBar';
import { LockIcon } from '../components/icons';
import { Button, Card, Input } from '../components/ui';
import { useTeamSession } from '../features/auth/TeamSessionContext';
import { apiRequest } from '../lib/api';

interface AdminStatusResponse {
  databaseConfigured: boolean;
  needsBootstrap: boolean;
  envConfigured: boolean;
}

export function AdminLoginView() {
  const {
    databaseConfigured,
    neonProjectId,
    isOffline,
    loginAsAdmin,
    bootstrapAdmin,
  } = useTeamSession();

  const [statusLoading, setStatusLoading] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void apiRequest<AdminStatusResponse>('/api/auth/admin-status')
      .then((res) => {
        if (!mounted) return;
        setNeedsBootstrap(Boolean(res.databaseConfigured && res.needsBootstrap));
      })
      .catch(() => {
        if (!mounted) return;
        setNeedsBootstrap(false);
      })
      .finally(() => {
        if (mounted) setStatusLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!databaseConfigured || isSubmitting) return;

    setErrorMessage(null);

    if (needsBootstrap) {
      if (password.length < 8) {
        setErrorMessage('كلمة المرور يجب أن تكون 8 أحرف على الأقل.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage('كلمتا المرور غير متطابقتين.');
        return;
      }

      setIsSubmitting(true);
      const outcome = await bootstrapAdmin(email, password);
      setIsSubmitting(false);
      if (!outcome.ok) {
        setErrorMessage(outcome.message);
      }
      return;
    }

    setIsSubmitting(true);
    const outcome = await loginAsAdmin(email, password);
    setIsSubmitting(false);

    if (!outcome.ok) {
      setErrorMessage(outcome.message);
    }
  };

  return (
    <div className="relative flex min-h-dvh w-full flex-col justify-between overflow-x-clip">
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
              {needsBootstrap ? 'تفعيل حساب المشرف الأول' : 'بوابة المشرفين'}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              {needsBootstrap
                ? 'لا يوجد حساب مشرف مسجل بعد — أنشئ حسابك الإداري الآن لفتح مركز القيادة.'
                : 'تسجيل دخول منظمي الرالي بحساب البريد الإلكتروني المصرّح له'}
            </p>
          </div>

          {!databaseConfigured && (
            <div
              role="status"
              className="rounded-[var(--radius-md)] border border-[rgba(201,154,62,0.45)] bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-center text-xs leading-relaxed font-medium text-[var(--color-warning)]"
            >
              أضف رابط قاعدة بيانات Neon (<span dir="ltr" className="font-mono font-bold">DATABASE_URL</span>) لمشروع{' '}
              <span dir="ltr" className="font-mono font-bold">
                {neonProjectId}
              </span>{' '}
              في قائمة Secrets أولاً لتفعيل بوابة المشرفين.
            </div>
          )}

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
              disabled={!databaseConfigured || statusLoading || isSubmitting}
              onChange={(event) => {
                setEmail(event.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
            />

            <Input
              label={needsBootstrap ? 'كلمة المرور (8 أحرف على الأقل)' : 'كلمة المرور'}
              type="password"
              dir="ltr"
              autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
              placeholder="••••••••"
              value={password}
              disabled={!databaseConfigured || statusLoading || isSubmitting}
              onChange={(event) => {
                setPassword(event.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
            />

            {needsBootstrap && (
              <Input
                label="تأكيد كلمة المرور"
                type="password"
                dir="ltr"
                autoComplete="new-password"
                placeholder="••••••••"
                value={confirmPassword}
                disabled={!databaseConfigured || statusLoading || isSubmitting}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
              />
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isSubmitting || statusLoading}
              disabled={
                !databaseConfigured ||
                statusLoading ||
                isSubmitting ||
                !email.trim() ||
                !password ||
                (needsBootstrap && !confirmPassword)
              }
              className="w-full"
            >
              {isSubmitting
                ? 'جاري التحقق...'
                : needsBootstrap
                  ? 'إنشاء حساب المشرف والدخول'
                  : 'دخول لوحة التحكم'}
            </Button>
          </form>
        </Card>
      </main>

      <VerseBar />
    </div>
  );
}
