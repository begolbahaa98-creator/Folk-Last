import {
  getIdTokenResult,
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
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
  callCloudFunction,
  extractCallableError,
  getFirebaseAuth,
  getFirebaseDb,
  getOrCreateAnonymousDeviceId,
} from '../../lib/firebase';
import { COLLECTIONS, type TeamDoc } from '../../types/firestore';
import { clearAllCheckoutIdempotencyKeys } from '../orders/checkoutIdempotency';

/**
 * Read budget documentation (single always-on listener per device):
 * - First load: 1 Firestore read for `teams/{teamId}` once authenticated as a team.
 * - Per update: 1 read only when server writes change `teams/{teamId}` (e.g. balance or active flag).
 * - Anonymous or admin sessions attach 0 Firestore listeners in this context.
 */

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
  customToken: string;
  teamId: string;
  teamName: string;
}

export type AdminLoginOutcome =
  | { ok: true; email: string }
  | {
      ok: false;
      message: string;
    };

interface TeamSessionContextValue {
  status: SessionStatus;
  user: User | null;
  teamId: string | null;
  team: TeamDoc | null;
  isOffline: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  loginWithCode: (code: string) => Promise<LoginAttemptOutcome>;
  loginAsAdmin: (email: string, password: string) => Promise<AdminLoginOutcome>;
  logout: () => Promise<void>;
}

const TeamSessionContext = createContext<TeamSessionContextValue | null>(null);

export function TeamSessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<User | null>(null);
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

  useEffect(() => {
    const auth = getFirebaseAuth();
    const db = getFirebaseDb();
    let mounted = true;
    let unsubscribeTeamDoc: Unsubscribe | null = null;

    const cleanupTeamListener = () => {
      if (unsubscribeTeamDoc) {
        unsubscribeTeamDoc();
        unsubscribeTeamDoc = null;
      }
    };

    const unsubscribeAuth = onAuthStateChanged(auth, async (nextUser) => {
      cleanupTeamListener();
      if (!mounted) return;

      if (!nextUser) {
        setUser(null);
        setTeamId(null);
        setTeam(null);
        setStatus('anonymous');
        return;
      }

      try {
        const tokenResult = await getIdTokenResult(nextUser);
        if (!mounted) return;

        const role = tokenResult.claims.role;
        if (role === 'admin') {
          setUser(nextUser);
          setTeamId(null);
          setTeam(null);
          setStatus('admin');
          return;
        }

        if (role === 'team' && typeof tokenResult.claims.teamId === 'string') {
          const resolvedTeamId = tokenResult.claims.teamId;
          setUser(nextUser);
          setTeamId(resolvedTeamId);
          setTeam(null);
          setStatus('team');

          // Single always-on listener per team device (shared through this context)
          const teamDocRef = doc(db, COLLECTIONS.TEAMS, resolvedTeamId);
          unsubscribeTeamDoc = onSnapshot(
            teamDocRef,
            (snapshot) => {
              if (!mounted) return;
              if (!snapshot.exists()) {
                setSessionNotice('تعذر العثور على بيانات الفريق. تم تسجيل الخروج.');
                void signOut(auth);
                return;
              }
              const data = snapshot.data() as TeamDoc;
              if (data.active !== true) {
                setSessionNotice('تم إيقاف تفعيل حساب الفريق من قبل المشرف.');
                void signOut(auth);
                return;
              }
              setTeam({
                ...data,
                id: snapshot.id,
              });
            },
            (error) => {
              if (!mounted) return;
              if (error.code === 'permission-denied') {
                setSessionNotice('انتهت صلاحية جلسة الفريق. يرجى إعادة الدخول.');
                void signOut(auth);
              }
            },
          );
          return;
        }

        // Signed-in account has neither valid role claim
        setUser(null);
        setTeamId(null);
        setTeam(null);
        setStatus('anonymous');
        await signOut(auth);
      } catch {
        if (!mounted) return;
        setUser(null);
        setTeamId(null);
        setTeam(null);
        setStatus('anonymous');
      }
    });

    return () => {
      mounted = false;
      cleanupTeamListener();
      unsubscribeAuth();
    };
  }, []);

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
      const response = await callCloudFunction<
        { code: string; deviceId: string },
        LoginWithTeamCodeResponse
      >('loginWithTeamCode', {
        code: trimmed,
        deviceId: getOrCreateAnonymousDeviceId(),
      });

      const auth = getFirebaseAuth();
      await signInWithCustomToken(auth, response.customToken);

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
        message: 'حدث خطأ مؤقت في الخادم. يرجى المحاولة بعد قليل.',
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
        const auth = getFirebaseAuth();
        const credential = await signInWithEmailAndPassword(auth, email, password);
        const tokenResult = await getIdTokenResult(credential.user, true);
        if (tokenResult.claims.role !== 'admin') {
          await signOut(auth);
          return {
            ok: false,
            message: 'هذا الحساب لا يملك صلاحية المشرف. تأكد من تشغيل سكريبت تفعيل الصلاحية.',
          };
        }
        return {
          ok: true,
          email: credential.user.email ?? email,
        };
      } catch (error) {
        const parsed = extractCallableError(error);
        const rawCode =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? '')
            : parsed.code;

        if (rawCode.includes('too-many-requests')) {
          return {
            ok: false,
            message: 'محاولات دخول متكررة بسرعة. يرجى الانتظار قليلاً ثم المحاولة.',
          };
        }
        if (
          rawCode.includes('invalid-credential') ||
          rawCode.includes('wrong-password') ||
          rawCode.includes('user-not-found') ||
          rawCode.includes('invalid-email')
        ) {
          return {
            ok: false,
            message: 'بيانات الدخول غير صحيحة.',
          };
        }
        if (rawCode.includes('network-request-failed')) {
          return {
            ok: false,
            message: 'تعذر الوصول إلى خادم المصادقة. تحقق من الاتصال بالإنترنت.',
          };
        }
        return {
          ok: false,
          message: 'تعذر تسجيل الدخول حالياً. حاول مجدداً بعد قليل.',
        };
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    const auth = getFirebaseAuth();
    clearAllCheckoutIdempotencyKeys();
    setSessionNotice(null);
    await signOut(auth);
  }, []);

  const value = useMemo<TeamSessionContextValue>(
    () => ({
      status,
      user,
      teamId,
      team,
      isOffline,
      sessionNotice,
      clearSessionNotice,
      loginWithCode,
      loginAsAdmin,
      logout,
    }),
    [
      status,
      user,
      teamId,
      team,
      isOffline,
      sessionNotice,
      clearSessionNotice,
      loginWithCode,
      loginAsAdmin,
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
