import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { SceneBackground } from '../../components/SceneBackground';
import { VerseBar } from '../../components/VerseBar';
import { ArkIcon } from '../../components/icons';
import { Card, Skeleton } from '../../components/ui';
import { AdminLoginView } from '../../pages/AdminLoginView';
import { useTeamSession } from './TeamSessionContext';

function SessionLoadingScreen() {
  return (
    <div className="relative flex min-h-dvh w-full items-center justify-center px-4 pb-[var(--verse-bar-height)]">
      <SceneBackground variant="login" />
      <Card variant="cream" className="relative z-[var(--z-content)] w-full max-w-sm">
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-brass-soft)] text-[var(--color-brass)]">
            <ArkIcon size={24} />
          </div>
          <p className="font-display text-lg font-bold text-[var(--text-primary)]">
            جاري تجهيز ورشة الفلك...
          </p>
          <div className="w-full space-y-2">
            <Skeleton variant="text" className="w-3/4 mx-auto" />
            <Skeleton variant="text" className="w-1/2 mx-auto" />
          </div>
        </div>
      </Card>
      <VerseBar />
    </div>
  );
}

export function TeamRouteGuard({ children }: { children: ReactNode }) {
  const { status, team } = useTeamSession();

  if (status === 'loading') {
    return <SessionLoadingScreen />;
  }

  if (status === 'admin') {
    return <Navigate to="/admin" replace />;
  }

  if (status !== 'team') {
    return <Navigate to="/login" replace />;
  }

  // Wait cleanly for initial live team document confirmation (verifies team.active === true)
  if (!team) {
    return <SessionLoadingScreen />;
  }

  return <>{children}</>;
}

export function AdminRouteGuard({ children }: { children: ReactNode }) {
  const { status } = useTeamSession();

  if (status === 'loading') {
    return <SessionLoadingScreen />;
  }

  if (status === 'team') {
    return <Navigate to="/" replace />;
  }

  if (status !== 'admin') {
    return <AdminLoginView />;
  }

  return <>{children}</>;
}
