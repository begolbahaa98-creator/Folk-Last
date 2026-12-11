import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiClientError,
  apiRequest,
  extractCallableError,
  getOrCreateAnonymousDeviceId,
  setInMemorySessionToken,
  subscribeServerEvents,
} from '../../lib/api';
import type { TeamDoc } from '../../types/models';
import { clearAllCheckoutIdempotencyKeys } from '../orders/checkoutIdempotency';

export type SessionStatus = 'loading' | 'anonymous' | 'team' | 'admin';

export type LoginAttemptOutcome =
  | { ok: true; teamId: string; teamName: string }
  | {
      ok: false;
      kind: 'wrong_code' | 'lockout' | 'offline' | 'server_error';
      message: string;
      retryAfterSeconds?: number;
    };

interface LoginWithTeamCodeResponse {
  sessionToken: string;
  teamId: string;
  teamName: string;
  team: TeamDoc | null;
}

interface SessionDiscoveryResponse {
  databaseConfigured: boolean;
  neonProjectId: string;
  neonOrgId: string;
  status: 'anonymous' | 'team' | 'admin';
  teamId: string | null;
  team: TeamDoc | null;
  email: string | null;
  notice?: string;
}

export type AdminLoginOutcome =
  | { ok: true; email: string }
  | {
      ok: false;
      message: string;
    };

interface TeamSessionContextValue {
  status: SessionStatus;
  adminEmail: string | null;
  databaseConfigured: boolean;
  neonProjectId: string;
  neonOrgId: string;
  teamId: string | null;
  team: TeamDoc | null;
  isOffline: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  refreshTeamProfile: () => Promise<void>;
  loginWithCode: (code: string) => Promise<LoginAttemptOutcome>;
  loginAsAdmin: (email: string, password: string) => Promise<AdminLoginOutcome>;
  bootstrapAdmin: (email: string, password: string) => Promise<AdminLoginOutcome>;
  logout: () => Promise<void>;
}

const TeamSessionContext = createContext<TeamSessionContextValue | null>(null);

export function TeamSessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [databaseConfigured, setDatabaseConfigured] = useState<boolean>(true);
  const [neonProjectId, setNeonProjectId] = useState<string>('dawn-tree-79096730');
  const [neonOrgId, setNeonOrgId] = useState<string>('org-frosty-queen-96544898');
  const [teamId, setTeamId] = useState<string | null>(null);
  const [team, setTeam] = useState<TeamDoc | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Hydrate initial session from HttpOnly cookie via /api/auth/session
  useEffect(() => {
    let mounted = true;
    void apiRequest<SessionDiscoveryResponse>('/api/auth/session')
      .then((data) => {
        if (!mounted) return;
        setDatabaseConfigured(data.databaseConfigured !== false);
        if (data.neonProjectId) setNeonProjectId(data.neonProjectId);
        if (data.neonOrgId) setNeonOrgId(data.neonOrgId);

        if (data.notice) {
          setSessionNotice(data.notice);
        }

        if (data.status === 'admin') {
          setAdminEmail(data.email ?? 'admin');
          setTeamId(null);
          setTeam(null);
          setStatus('admin');
          return;
        }

        if (data.status === 'team' && data.teamId && data.team) {
          setAdminEmail(null);
          setTeamId(data.teamId);
          setTeam(data.team);
          setStatus('team');
          return;
        }

        setAdminEmail(null);
        setTeamId(null);
        setTeam(null);
        setStatus('anonymous');
      })
      .catch(() => {
        if (!mounted) return;
        setAdminEmail(null);
        setTeamId(null);
        setTeam(null);
        setStatus('anonymous');
      });

    return () => {
      mounted = false;
    };
  }, []);

  const refreshTeamProfile = useCallback(async () => {
    try {
      const nextTeam = await apiRequest<TeamDoc>('/api/team/me');
      setTeam(nextTeam);
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        (error.code === 'permission-denied' || error.code === 'unauthenticated')
      ) {
        setInMemorySessionToken(null);
        setTeamId(null);
        setTeam(null);
        setStatus('anonymous');
        setSessionNotice(
          error.message || 'انتهت صلاحية جلسة الفريق. يرجى إعادة تسجيل الدخول.',
        );
      }
    }
  }, []);

  // Live team balance & activation updates via SSE + low-overhead 15s visible-tab fallback
  useEffect(() => {
    if (status !== 'team' || !teamId) {
      return;
    }

    const unsubscribeSse = subscribeServerEvents({
      onTeamUpdated: () => {
        void refreshTeamProfile();
      },
    });

    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refreshTeamProfile();
      }
    };

    const pollId = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refreshTeamProfile();
      }
    }, 15_000);

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      unsubscribeSse();
      window.clearInterval(pollId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [status, teamId, refreshTeamProfile]);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  const loginWithCode = useCallback(async (rawCode: string): Promise<LoginAttemptOutcome> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        ok: false,
        kind: 'offline',
        message: 'لا يوجد اتصال بالإنترنت حالياً. تحقق من الشبكة ثم حاول مجدداً.',
      };
    }

    const trimmed = rawCode.trim();
    if (!trimmed) {
      return {
        ok: false,
        kind: 'wrong_code',
        message: 'رمز الفريق غير صحيح أو غير مفعل.',
      };
    }

    try {
      setSessionNotice(null);
      const response = await apiRequest<LoginWithTeamCodeResponse>('/api/auth/team-login', {
        method: 'POST',
        body: {
          code: trimmed,
          deviceId: getOrCreateAnonymousDeviceId(),
        },
      });

      setInMemorySessionToken(response.sessionToken);
      setAdminEmail(null);
      setTeamId(response.teamId);
      setTeam(response.team);
      setStatus('team');

      if (!response.team) {
        void apiRequest<TeamDoc>('/api/team/me')
          .then((profile) => setTeam(profile))
          .catch(() => undefined);
      }

      return {
        ok: true,
        teamId: response.teamId,
        teamName: response.teamName,
      };
    } catch (error) {
      const parsed = extractCallableError(error);
      const rawErrStr =
        error instanceof Error ? `${error.name} ${error.message}`.toLowerCase() : '';

      if (parsed.code === 'resource-exhausted' || parsed.code === 'too-many-requests') {
        return {
          ok: false,
          kind: 'lockout',
          message: 'تم إيقاف محاولات الدخول مؤقتاً. يرجى الانتظار بهدوء قبل المحاولة مجدداً.',
          retryAfterSeconds: parsed.retryAfterSeconds ?? 300,
        };
      }

      if (
        parsed.code === 'permission-denied' ||
        parsed.code === 'unauthenticated' ||
        parsed.code === 'invalid-argument'
      ) {
        return {
          ok: false,
          kind: 'wrong_code',
          message: 'رمز الفريق غير صحيح أو غير مفعل.',
        };
      }

      if (
        parsed.code === 'unavailable' ||
        rawErrStr.includes('network') ||
        rawErrStr.includes('failed to fetch') ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      ) {
        return {
          ok: false,
          kind: 'offline',
          message: 'تعذر الوصول إلى الخادم. تحقق من الاتصال بالإنترنت وحاول مرة أخرى.',
        };
      }

      return {
        ok: false,
        kind: 'server_error',
        message: parsed.message || 'حدث خطأ مؤقت في الخادم. يرجى المحاولة بعد قليل.',
      };
    }
  }, []);

  const loginAsAdmin = useCallback(
    async (rawEmail: string, password: string): Promise<AdminLoginOutcome> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return {
          ok: false,
          message: 'لا يوجد اتصال بالإنترنت حالياً. تحقق من الشبكة ثم حاول مجدداً.',
        };
      }

      const email = rawEmail.trim();
      if (!email || !password) {
        return {
          ok: false,
          message: 'يرجى إدخال البريد الإلكتروني وكلمة المرور.',
        };
      }

      try {
        setSessionNotice(null);
        const res = await apiRequest<{ sessionToken: string; email: string }>(
          '/api/auth/admin-login',
          {
            method: 'POST',
            body: { email, password },
          },
        );
        setInMemorySessionToken(res.sessionToken);
        setTeamId(null);
        setTeam(null);
        setAdminEmail(res.email ?? email);
        setStatus('admin');
        return {
          ok: true,
          email: res.email ?? email,
        };
      } catch (error) {
        const parsed = extractCallableError(error);
        if (parsed.code === 'resource-exhausted') {
          return {
            ok: false,
            message: 'محاولات دخول متكررة بسرعة. يرجى الانتظار قليلاً ثم المحاولة.',
          };
        }
        if (parsed.code === 'unavailable') {
          return {
            ok: false,
            message: 'تعذر الوصول إلى الخادم. تحقق من الاتصال بالإنترنت.',
          };
        }
        return {
          ok: false,
          message: parsed.message || 'بيانات الدخول غير صحيحة.',
        };
      }
    },
    [],
  );

  const bootstrapAdmin = useCallback(
    async (rawEmail: string, password: string): Promise<AdminLoginOutcome> => {
      const email = rawEmail.trim();
      if (!email || password.length < 8) {
        return {
          ok: false,
          message: 'أدخل بريداً إلكترونياً صالحاً وكلمة مرور من 8 أحرف على الأقل.',
        };
      }

      try {
        setSessionNotice(null);
        const res = await apiRequest<{ sessionToken: string; email: string }>(
          '/api/auth/admin-bootstrap',
          {
            method: 'POST',
            body: { email, password },
          },
        );
        setInMemorySessionToken(res.sessionToken);
        setTeamId(null);
        setTeam(null);
        setAdminEmail(res.email ?? email);
        setStatus('admin');
        return {
          ok: true,
          email: res.email ?? email,
        };
      } catch (error) {
        const parsed = extractCallableError(error);
        return {
          ok: false,
          message: parsed.message || 'تعذر إنشاء حساب المشرف الأول.',
        };
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    clearAllCheckoutIdempotencyKeys();
    setSessionNotice(null);
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless of network failure
    }
    setInMemorySessionToken(null);
    setAdminEmail(null);
    setTeamId(null);
    setTeam(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo<TeamSessionContextValue>(
    () => ({
      status,
      adminEmail,
      databaseConfigured,
      neonProjectId,
      neonOrgId,
      teamId,
      team,
      isOffline,
      sessionNotice,
      clearSessionNotice,
      refreshTeamProfile,
      loginWithCode,
      loginAsAdmin,
      bootstrapAdmin,
      logout,
    }),
    [
      status,
      adminEmail,
      databaseConfigured,
      neonProjectId,
      neonOrgId,
      teamId,
      team,
      isOffline,
      sessionNotice,
      clearSessionNotice,
      refreshTeamProfile,
      loginWithCode,
      loginAsAdmin,
      bootstrapAdmin,
      logout,
    ],
  );

  return <TeamSessionContext.Provider value={value}>{children}</TeamSessionContext.Provider>;
}

export function useTeamSession(): TeamSessionContextValue {
  const ctx = useContext(TeamSessionContext);
  if (!ctx) {
    throw new Error('useTeamSession must be used inside TeamSessionProvider');
  }
  return ctx;
}
