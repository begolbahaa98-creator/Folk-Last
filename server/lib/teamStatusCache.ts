import type { QueryExecutor } from '../db.js';
import { AppError } from '../errors.js';
import type { SessionActor } from './validators.js';

const TEAM_STATUS_CACHE_TTL_MS = 15_000;
const MAX_CACHE_SIZE = 500;

interface TeamStatusEntry {
  active: boolean;
  cachedAtMs: number;
}

const teamStatusCache = new Map<string, TeamStatusEntry>();

export function invalidateTeamStatusCache(teamId?: string): void {
  if (teamId) {
    teamStatusCache.delete(teamId);
    return;
  }
  teamStatusCache.clear();
}

export async function isTeamActiveCached(
  db: QueryExecutor,
  teamId: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const cached = teamStatusCache.get(teamId);
  if (cached && nowMs - cached.cachedAtMs < TEAM_STATUS_CACHE_TTL_MS) {
    return cached.active;
  }

  const res = await db.query<{ active: boolean }>(
    'SELECT active FROM teams WHERE id = $1 LIMIT 1',
    [teamId],
  );
  const active = Boolean(res.rowCount && res.rows[0]?.active === true);

  if (teamStatusCache.size >= MAX_CACHE_SIZE) {
    teamStatusCache.clear();
  }
  teamStatusCache.set(teamId, { active, cachedAtMs: nowMs });
  return active;
}

export async function assertTeamActorActive(
  db: QueryExecutor,
  actor: SessionActor | null | undefined,
  nowMs: number = Date.now(),
): Promise<void> {
  if (!actor) {
    throw new AppError('unauthenticated', 'يجب تسجيل الدخول أولاً.');
  }
  if (actor.role !== 'team' || !actor.teamId) {
    return;
  }
  const active = await isTeamActiveCached(db, actor.teamId, nowMs);
  if (!active) {
    throw new AppError('permission-denied', 'تم إيقاف تفعيل حساب الفريق من قبل المشرف.');
  }
}
