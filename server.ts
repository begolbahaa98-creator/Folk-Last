import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { closePool, ensureSchemaAndSeed, isDatabaseConfigured } from './server/db.js';
import { AppError } from './server/errors.js';
import {
  handleAdjustCredit,
  handleBulkImportProducts,
  handleCancelOrder,
  handleCreateTeam,
  handleDeleteTeam,
  handleRegenerateTeamCode,
  handleSetProductActive,
  handleSetStoreOpen,
  handleSetTeamActive,
  handleUpdateOrderStatus,
  handleUpdateTeamName,
  handleUpsertProduct,
} from './server/handlers/admin.js';
import {
  handleAdminBootstrap,
  handleAdminLogin,
  handleAdminStatus,
  handleLoginWithTeamCode,
} from './server/handlers/auth.js';
import { handlePlaceOrder } from './server/handlers/orders.js';
import { computeArkLevel } from './server/lib/arkProgress.js';
import {
  getMonitoringSnapshot,
  logError,
  logInfo,
  recordMonitoringError,
  recordRequestOutcome,
} from './server/lib/logger.js';
import {
  broadcastRealtimeEvent,
  disconnectTeamSseClients,
  getSseClientCount,
  registerSseClient,
} from './server/lib/realtime.js';
import {
  clearSessionCookie,
  extractSessionFromRequest,
  isMutationCsrfSafe,
  setSessionCookie,
} from './server/lib/session.js';
import { getCachedSettings } from './server/lib/settingsCache.js';
import { assertTeamActorActive } from './server/lib/teamStatusCache.js';
import {
  DocIdSchema,
  requireAdmin,
  requireTeam,
  type SessionActor,
} from './server/lib/validators.js';
import { z } from 'zod';

interface RequestWithAuth extends Request {
  actor: SessionActor | null;
  usedCookie: boolean;
  requestId: string;
  errorCode?: string;
  errorMessage?: string;
}

function isLoopbackIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === '::ffff:127.0.0.1';
}

/**
 * Resolve caller IP safely against X-Forwarded-For spoofing:
 * - Prefer Express's proxy-aware req.ip (resolved via `trust proxy: 1`).
 * - Only read X-Forwarded-For if req.ip is absent, taking the rightmost proxy hop (never index 0).
 */
export function getClientIp(req: Request): string {
  const trustedIp = typeof req.ip === 'string' ? req.ip.trim() : '';
  if (trustedIp && !isLoopbackIp(trustedIp)) {
    return trustedIp;
  }

  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const hops = xff
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const rightmost = hops[hops.length - 1];
    if (rightmost) {
      return rightmost;
    }
  }

  return trustedIp || 'unknown-ip';
}

function getAllowedOriginsSet(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS?.trim() ?? '';
  if (!raw) return new Set();
  const allowed = new Set<string>();
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // Ignore malformed origin entries
    }
  }
  return allowed;
}

function evaluateApiOrigin(req: Request): {
  allowed: boolean;
  corsOriginToEcho: string | null;
} {
  const originHeader = req.get('origin')?.trim();
  if (!originHeader) {
    return { allowed: true, corsOriginToEcho: null };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return { allowed: false, corsOriginToEcho: null };
  }

  const requestHost = (req.get('x-forwarded-host') || req.get('host') || '').trim().toLowerCase();
  if (requestHost && parsedOrigin.host.toLowerCase() === requestHost) {
    return { allowed: true, corsOriginToEcho: null };
  }

  const allowlist = getAllowedOriginsSet();
  if (allowlist.has(parsedOrigin.origin.toLowerCase())) {
    return { allowed: true, corsOriginToEcho: parsedOrigin.origin };
  }

  return { allowed: false, corsOriginToEcho: null };
}

function mapTeamRow(row: {
  id: string;
  name: string;
  active: boolean;
  balance: number;
  missions_completed: number;
  purchases_completed: number;
  last_order_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}) {
  return {
    id: row.id,
    name: row.name,
    active: row.active === true,
    balance: Number(row.balance ?? 0),
    missionsCompleted: Number(row.missions_completed ?? 0),
    purchasesCompleted: Number(row.purchases_completed ?? 0),
    lastOrderAt: row.last_order_at ? new Date(row.last_order_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapProductRow(row: {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  max_per_order: number;
  active: boolean;
  sort_order: number;
  image_key: string;
  image_url: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    category: row.category,
    price: Number(row.price),
    maxPerOrder: Number(row.max_per_order),
    active: row.active === true,
    sortOrder: Number(row.sort_order ?? 100),
    imageKey: row.image_key || 'default',
    imageUrl: row.image_url ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapOrderRow(row: {
  id: string;
  team_id: string;
  team_name: string;
  idempotency_key: string;
  items: unknown;
  total: number;
  status: string;
  order_number: string;
  created_at: Date | string;
  updated_at: Date | string;
}) {
  return {
    id: row.id,
    teamId: row.team_id,
    teamName: row.team_name,
    idempotencyKey: row.idempotency_key,
    items: Array.isArray(row.items) ? row.items : [],
    total: Number(row.total),
    status: row.status,
    orderNumber: row.order_number,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapLedgerRow(row: {
  id: string;
  team_id: string;
  type: string;
  amount: number;
  reason: string;
  order_id: string | null;
  created_by: string;
  created_at: Date | string;
}) {
  return {
    id: row.id,
    teamId: row.team_id,
    type: row.type,
    amount: Number(row.amount),
    reason: row.reason,
    orderId: row.order_id ?? null,
    createdBy: row.created_by,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function mapAuditRow(row: {
  id: string;
  action: string;
  actor_uid: string;
  actor_email: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  created_at: Date | string;
}) {
  return {
    id: row.id,
    action: row.action,
    actorUid: row.actor_uid,
    actorEmail: row.actor_email,
    targetType: row.target_type,
    targetId: row.target_id,
    details: row.details ?? {},
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function parseLimit(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) return fallback;
  return Math.min(num, max);
}

function parseCursor(
  rawCreatedAt: unknown,
  rawId: unknown,
): { createdAt: Date; id: string } | null {
  if (typeof rawCreatedAt !== 'string' || typeof rawId !== 'string') return null;
  const trimmedId = rawId.trim();
  if (!trimmedId) return null;
  const date = new Date(rawCreatedAt);
  if (Number.isNaN(date.getTime())) return null;
  return { createdAt: date, id: trimmedId };
}

const BatchProductIdsSchema = z
  .object({
    productIds: z.array(DocIdSchema).min(1).max(25),
  })
  .strict();

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const isDev = process.env.NODE_ENV !== 'production';

  // Security headers via Helmet (CSP, HSTS, X-Frame-Options, etc.)
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          scriptSrc: isDev ? ["'self'", "'unsafe-inline'", "'unsafe-eval'"] : ["'self'"],
          styleSrc: isDev
            ? ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com']
            : ["'self'", "'unsafe-inline'"],
          styleSrcElem: isDev
            ? ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com']
            : ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          fontSrc: isDev
            ? ["'self'", 'https://fonts.gstatic.com', 'https://fonts.googleapis.com']
            : ["'self'"],
          connectSrc: isDev ? ["'self'", 'ws://localhost:*', 'wss://localhost:*'] : ["'self'"],
        },
      },
      hsts: isDev ? false : { maxAge: 31536000, includeSubDomains: true, preload: true },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.use((req, res, next) => {
    const authReq = req as RequestWithAuth;
    const incomingRequestId = req.get('x-request-id')?.trim();
    const requestId =
      incomingRequestId && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingRequestId)
        ? incomingRequestId
        : randomUUID();
    authReq.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-XSS-Protection', '0');

    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      const startMs = Date.now();
      res.on('finish', () => {
        if (req.path === '/api/events') return;
        recordRequestOutcome({
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - startMs,
          actorRole: authReq.actor?.role ?? 'anonymous',
          actorId: authReq.actor?.uid ?? null,
          errorCode: authReq.errorCode ?? null,
          errorMessage: authReq.errorMessage ?? null,
        });
      });

      const originCheck = evaluateApiOrigin(req);
      if (!originCheck.allowed) {
        authReq.errorCode = 'permission-denied';
        authReq.errorMessage = 'Untrusted request origin';
        res.status(403).json({
          code: 'permission-denied',
          message: 'المصدر غير مصرح له بالوصول إلى واجهة الخادم.',
        });
        return;
      }

      if (originCheck.corsOriginToEcho) {
        res.setHeader('Access-Control-Allow-Origin', originCheck.corsOriginToEcho);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Requested-With',
        );
      }

      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  });

  app.use(express.json({ limit: '256kb' }));

  app.use((req, res, next) => {
    const authReq = req as RequestWithAuth;
    const { actor, usedCookie } = extractSessionFromRequest(req);
    authReq.actor = actor;
    authReq.usedCookie = usedCookie;

    const isMutation =
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE';

    if (req.path.startsWith('/api/') && isMutation && usedCookie && !isMutationCsrfSafe(req)) {
      authReq.errorCode = 'permission-denied';
      authReq.errorMessage = 'CSRF origin/header check failed';
      res.status(403).json({
        code: 'permission-denied',
        message: 'تحقق الحماية (CSRF) رفض هذا الطلب.',
      });
      return;
    }

    next();
  });

  const asyncRoute =
    (handler: (req: RequestWithAuth, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      void handler(req as RequestWithAuth, res).catch(next);
    };

  async function requireActiveSessionActor(
    pool: Awaited<ReturnType<typeof ensureSchemaAndSeed>>,
    req: RequestWithAuth,
    res: Response,
  ): Promise<SessionActor> {
    if (!req.actor) {
      throw new AppError('unauthenticated', 'يجب تسجيل الدخول أولاً.');
    }
    try {
      await assertTeamActorActive(pool, req.actor);
    } catch (err) {
      if (err instanceof AppError && err.code === 'permission-denied') {
        clearSessionCookie(res);
      }
      throw err;
    }
    return req.actor;
  }

  // Health & DB linkage check
  app.get(
    '/api/health',
    asyncRoute(async (_req, res) => {
      const configured = isDatabaseConfigured();
      if (!configured) {
        res.json({
          ok: true,
          databaseConfigured: false,
          databaseReady: false,
        });
        return;
      }

      try {
        const pool = await ensureSchemaAndSeed();
        await pool.query('SELECT 1');
        res.json({
          ok: true,
          databaseConfigured: true,
          databaseReady: true,
        });
      } catch {
        res.status(503).json({
          ok: false,
          databaseConfigured: true,
          databaseReady: false,
        });
      }
    }),
  );

  // Session discovery (works even before DATABASE_URL is configured)
  app.get(
    '/api/auth/session',
    asyncRoute(async (req, res) => {
      const configured = isDatabaseConfigured();
      if (!configured) {
        res.json({
          databaseConfigured: false,
          status: 'anonymous',
          teamId: null,
          team: null,
          email: null,
        });
        return;
      }

      const pool = await ensureSchemaAndSeed();
      if (!req.actor) {
        res.json({
          databaseConfigured: true,
          status: 'anonymous',
          teamId: null,
          team: null,
          email: null,
        });
        return;
      }

      if (req.actor.role === 'admin') {
        res.json({
          databaseConfigured: true,
          status: 'admin',
          teamId: null,
          team: null,
          email: req.actor.email ?? 'admin',
        });
        return;
      }

      if (req.actor.role === 'team' && req.actor.teamId) {
        const teamRes = await pool.query<{
          id: string;
          name: string;
          active: boolean;
          balance: number;
          missions_completed: number;
          purchases_completed: number;
          last_order_at: Date | string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, active, balance, missions_completed, purchases_completed,
                  last_order_at, created_at, updated_at
           FROM teams WHERE id = $1 LIMIT 1`,
          [req.actor.teamId],
        );

        const row = teamRes.rows[0];
        if (!row || row.active !== true) {
          clearSessionCookie(res);
          res.json({
            databaseConfigured: true,
            status: 'anonymous',
            teamId: null,
            team: null,
            email: null,
            notice: row
              ? 'تم إيقاف تفعيل حساب الفريق من قبل المشرف.'
              : 'تعذر العثور على بيانات الفريق.',
          });
          return;
        }

        res.json({
          databaseConfigured: true,
          status: 'team',
          teamId: row.id,
          team: mapTeamRow(row),
          email: null,
        });
        return;
      }

      res.json({
        databaseConfigured: true,
        status: 'anonymous',
        teamId: null,
        team: null,
        email: null,
      });
    }),
  );

  app.get(
    '/api/auth/admin-status',
    asyncRoute(async (_req, res) => {
      if (!isDatabaseConfigured()) {
        res.json({
          databaseConfigured: false,
          needsBootstrap: false,
          envConfigured: false,
        });
        return;
      }
      const pool = await ensureSchemaAndSeed();
      const status = await handleAdminStatus(pool);
      res.json({
        databaseConfigured: true,
        ...status,
      });
    }),
  );

  app.post(
    '/api/auth/team-login',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleLoginWithTeamCode(
        req.body,
        { ip: getClientIp(req) },
        { db: pool },
      );
      const teamRes = await pool.query<{
        id: string;
        name: string;
        active: boolean;
        balance: number;
        missions_completed: number;
        purchases_completed: number;
        last_order_at: Date | string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, name, active, balance, missions_completed, purchases_completed,
                last_order_at, created_at, updated_at
         FROM teams WHERE id = $1 LIMIT 1`,
        [result.teamId],
      );

      setSessionCookie(res, result.sessionToken);
      res.json({
        sessionToken: result.sessionToken,
        teamId: result.teamId,
        teamName: result.teamName,
        team: teamRes.rows[0] ? mapTeamRow(teamRes.rows[0]) : null,
      });
    }),
  );

  app.post(
    '/api/auth/admin-bootstrap',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleAdminBootstrap(req.body, pool);
      setSessionCookie(res, result.sessionToken);
      res.json(result);
    }),
  );

  app.post(
    '/api/auth/admin-login',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleAdminLogin(req.body, { ip: getClientIp(req) }, { db: pool });
      setSessionCookie(res, result.sessionToken);
      res.json(result);
    }),
  );

  app.post('/api/auth/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // SSE stream for live updates
  app.get(
    '/api/events',
    asyncRoute(async (req, res) => {
      if (!req.actor) {
        res.status(401).json({ code: 'unauthenticated', message: 'يجب تسجيل الدخول أولاً.' });
        return;
      }

      if (isDatabaseConfigured() && req.actor.role === 'team') {
        const pool = await ensureSchemaAndSeed();
        await requireActiveSessionActor(pool, req, res);
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`event: connected\ndata: ${JSON.stringify({ role: req.actor.role })}\n\n`);

      const unsubscribe = registerSseClient({
        role: req.actor.role,
        teamId: req.actor.teamId,
        res,
      });

      req.on('close', () => {
        unsubscribe();
      });
    }),
  );

  // Authenticated team profile read
  app.get(
    '/api/team/me',
    asyncRoute(async (req, res) => {
      const { teamId } = requireTeam(req.actor);
      const pool = await ensureSchemaAndSeed();
      const result = await pool.query<{
        id: string;
        name: string;
        active: boolean;
        balance: number;
        missions_completed: number;
        purchases_completed: number;
        last_order_at: Date | string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, name, active, balance, missions_completed, purchases_completed,
                last_order_at, created_at, updated_at
         FROM teams WHERE id = $1 LIMIT 1`,
        [teamId],
      );

      const row = result.rows[0];
      if (!row) {
        clearSessionCookie(res);
        throw new AppError('permission-denied', 'تعذر العثور على بيانات الفريق. تم تسجيل الخروج.');
      }
      if (row.active !== true) {
        clearSessionCookie(res);
        throw new AppError('permission-denied', 'تم إيقاف تفعيل حساب الفريق من قبل المشرف.');
      }
      res.json(mapTeamRow(row));
    }),
  );

  // Storefront endpoints (authenticated team or admin)
  app.get(
    '/api/store/settings',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      await requireActiveSessionActor(pool, req, res);
      const settings = await getCachedSettings(pool);
      res.json(settings);
    }),
  );

  app.get(
    '/api/store/products',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      await requireActiveSessionActor(pool, req, res);
      const result = await pool.query<{
        id: string;
        name: string;
        description: string;
        category: string;
        price: number;
        max_per_order: number;
        active: boolean;
        sort_order: number;
        image_key: string;
        image_url: string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, name, description, category, price, max_per_order, active,
                sort_order, image_key, image_url, created_at, updated_at
         FROM products
         WHERE active = TRUE
         ORDER BY sort_order ASC, id ASC
         LIMIT 100`,
      );
      res.json({ products: result.rows.map(mapProductRow) });
    }),
  );

  app.get(
    '/api/store/inventory',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      await requireActiveSessionActor(pool, req, res);
      const result = await pool.query<{ product_id: string; stock: number }>(
        'SELECT product_id, stock FROM inventory LIMIT 100',
      );
      const stockByProductId: Record<string, number> = {};
      for (const row of result.rows) {
        stockByProductId[row.product_id] = Math.max(0, Number(row.stock ?? 0));
      }
      res.json({ stockByProductId });
    }),
  );

  app.get(
    '/api/store/products/:productId',
    asyncRoute(async (req, res) => {
      const parsedId = DocIdSchema.safeParse(req.params.productId);
      if (!parsedId.success) {
        throw new AppError('invalid-argument', 'معرف المنتج غير صالح.');
      }
      const pool = await ensureSchemaAndSeed();
      const actor = await requireActiveSessionActor(pool, req, res);
      const isAdmin = actor.role === 'admin';
      const [prodRes, invRes] = await Promise.all([
        pool.query<{
          id: string;
          name: string;
          description: string;
          category: string;
          price: number;
          max_per_order: number;
          active: boolean;
          sort_order: number;
          image_key: string;
          image_url: string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, description, category, price, max_per_order, active,
                  sort_order, image_key, image_url, created_at, updated_at
           FROM products
           WHERE id = $1 ${isAdmin ? '' : 'AND active = TRUE'}
           LIMIT 1`,
          [parsedId.data],
        ),
        pool.query<{ stock: number }>('SELECT stock FROM inventory WHERE product_id = $1 LIMIT 1', [
          parsedId.data,
        ]),
      ]);

      const product = prodRes.rows[0] ? mapProductRow(prodRes.rows[0]) : null;
      const stock = invRes.rows[0] ? Math.max(0, Number(invRes.rows[0].stock ?? 0)) : 0;
      res.json({ product, stock });
    }),
  );

  app.post(
    '/api/store/products/batch',
    asyncRoute(async (req, res) => {
      const parsed = BatchProductIdsSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('invalid-argument', 'قائمة معرفات المنتجات غير صالحة.');
      }
      const uniqueIds = Array.from(new Set(parsed.data.productIds));
      const pool = await ensureSchemaAndSeed();
      await requireActiveSessionActor(pool, req, res);

      const [prodRes, invRes] = await Promise.all([
        pool.query<{
          id: string;
          name: string;
          description: string;
          category: string;
          price: number;
          max_per_order: number;
          active: boolean;
          sort_order: number;
          image_key: string;
          image_url: string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, description, category, price, max_per_order, active,
                  sort_order, image_key, image_url, created_at, updated_at
           FROM products
           WHERE id = ANY($1::text[]) AND active = TRUE`,
          [uniqueIds],
        ),
        pool.query<{ product_id: string; stock: number }>(
          'SELECT product_id, stock FROM inventory WHERE product_id = ANY($1::text[])',
          [uniqueIds],
        ),
      ]);

      const productMap = new Map(prodRes.rows.map((p) => [p.id, mapProductRow(p)]));
      const stockMap = new Map(
        invRes.rows.map((i) => [i.product_id, Math.max(0, Number(i.stock ?? 0))]),
      );

      const items: Record<
        string,
        { product: ReturnType<typeof mapProductRow> | null; stock: number }
      > = {};
      for (const id of uniqueIds) {
        const product = productMap.get(id) ?? null;
        items[id] = {
          product,
          stock: product ? (stockMap.get(id) ?? 0) : 0,
        };
      }

      res.json({ items });
    }),
  );

  // Team orders & ledger
  app.post(
    '/api/orders',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handlePlaceOrder(req.body, req.actor, { db: pool });
      if (!result.replayed) {
        broadcastRealtimeEvent('orders_updated', req.actor?.teamId);
        broadcastRealtimeEvent('team_updated', req.actor?.teamId);
      }
      res.json(result);
    }),
  );

  app.get(
    '/api/orders',
    asyncRoute(async (req, res) => {
      const { teamId } = requireTeam(req.actor);
      const limit = parseLimit(req.query.limit, 20, 50);
      const cursor = parseCursor(req.query.cursorCreatedAt, req.query.cursorId);
      const pool = await ensureSchemaAndSeed();
      await requireActiveSessionActor(pool, req, res);

      const result = cursor
        ? await pool.query<{
            id: string;
            team_id: string;
            team_name: string;
            idempotency_key: string;
            items: unknown;
            total: number;
            status: string;
            order_number: string;
            created_at: Date | string;
            updated_at: Date | string;
          }>(
            `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                    order_number, created_at, updated_at
             FROM orders
             WHERE team_id = $1 AND (created_at, id) < ($2::timestamptz, $3)
             ORDER BY created_at DESC, id DESC
             LIMIT $4`,
            [teamId, cursor.createdAt.toISOString(), cursor.id, limit],
          )
        : await pool.query<{
            id: string;
            team_id: string;
            team_name: string;
            idempotency_key: string;
            items: unknown;
            total: number;
            status: string;
            order_number: string;
            created_at: Date | string;
            updated_at: Date | string;
          }>(
            `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                    order_number, created_at, updated_at
             FROM orders
             WHERE team_id = $1
             ORDER BY created_at DESC, id DESC
             LIMIT $2`,
            [teamId, limit],
          );

      const orders = result.rows.map(mapOrderRow);
      const last = orders[orders.length - 1];
      res.json({
        orders,
        hasMore: orders.length === limit,
        nextCursor: last ? { createdAt: last.createdAt, id: last.id } : null,
      });
    }),
  );

  app.get(
    '/api/orders/:orderId',
    asyncRoute(async (req, res) => {
      const { teamId } = requireTeam(req.actor);
      const parsedId = DocIdSchema.safeParse(req.params.orderId);
      if (!parsedId.success) {
        throw new AppError('invalid-argument', 'معرف الطلب غير صالح.');
      }
      const pool = await ensureSchemaAndSeed();
      await requireActiveSessionActor(pool, req, res);
      const result = await pool.query<{
        id: string;
        team_id: string;
        team_name: string;
        idempotency_key: string;
        items: unknown;
        total: number;
        status: string;
        order_number: string;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                order_number, created_at, updated_at
         FROM orders
         WHERE id = $1 AND team_id = $2
         LIMIT 1`,
        [parsedId.data, teamId],
      );
      if (!result.rowCount || !result.rows[0]) {
        throw new AppError('not-found', 'تعذر العثور على الطلب.');
      }
      res.json(mapOrderRow(result.rows[0]));
    }),
  );

  app.get(
    '/api/ledger',
    asyncRoute(async (req, res) => {
      const { teamId } = requireTeam(req.actor);
      const limit = parseLimit(req.query.limit, 20, 50);
      const cursor = parseCursor(req.query.cursorCreatedAt, req.query.cursorId);
      const pool = await ensureSchemaAndSeed();
      await requireActiveSessionActor(pool, req, res);

      const result = cursor
        ? await pool.query<{
            id: string;
            team_id: string;
            type: string;
            amount: number;
            reason: string;
            order_id: string | null;
            created_by: string;
            created_at: Date | string;
          }>(
            `SELECT id, team_id, type, amount, reason, order_id, created_by, created_at
             FROM ledger
             WHERE team_id = $1 AND (created_at, id) < ($2::timestamptz, $3)
             ORDER BY created_at DESC, id DESC
             LIMIT $4`,
            [teamId, cursor.createdAt.toISOString(), cursor.id, limit],
          )
        : await pool.query<{
            id: string;
            team_id: string;
            type: string;
            amount: number;
            reason: string;
            order_id: string | null;
            created_by: string;
            created_at: Date | string;
          }>(
            `SELECT id, team_id, type, amount, reason, order_id, created_by, created_at
             FROM ledger
             WHERE team_id = $1
             ORDER BY created_at DESC, id DESC
             LIMIT $2`,
            [teamId, limit],
          );

      const entries = result.rows.map(mapLedgerRow);
      const last = entries[entries.length - 1];
      res.json({
        entries,
        hasMore: entries.length === limit,
        nextCursor: last ? { createdAt: last.createdAt, id: last.id } : null,
      });
    }),
  );

  app.get(
    '/api/leaderboard',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const actor = await requireActiveSessionActor(pool, req, res);
      const settings = await getCachedSettings(pool);
      if (!settings.leaderboardEnabled && actor.role !== 'admin') {
        throw new AppError('permission-denied', 'لوحة ترتيب الطلائع متوقفة حالياً من قِبل المشرف.');
      }

      const teamsRes = await pool.query<{
        id: string;
        name: string;
        missions_completed: number;
        purchases_completed: number;
      }>(
        `SELECT id, name, missions_completed, purchases_completed
         FROM teams
         ORDER BY name ASC
         LIMIT 200`,
      );

      const entries = teamsRes.rows
        .map((row) => ({
          teamId: row.id,
          teamName: row.name,
          arkLevel: computeArkLevel(
            Number(row.missions_completed ?? 0),
            Number(row.purchases_completed ?? 0),
            settings.arkProgressRule,
          ),
          missionsCompleted: Number(row.missions_completed ?? 0),
        }))
        .sort((a, b) => {
          if (b.arkLevel !== a.arkLevel) return b.arkLevel - a.arkLevel;
          if (b.missionsCompleted !== a.missionsCompleted) {
            return b.missionsCompleted - a.missionsCompleted;
          }
          return a.teamName.localeCompare(b.teamName, 'ar');
        });

      res.json({
        entries,
        updatedAt: new Date().toISOString(),
      });
    }),
  );

  // Admin read endpoints
  app.get(
    '/api/admin/bootstrap',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const pool = await ensureSchemaAndSeed();
      const [settings, teamsRes, productsRes, invRes, ordersRes] = await Promise.all([
        getCachedSettings(pool),
        pool.query<{
          id: string;
          name: string;
          active: boolean;
          balance: number;
          missions_completed: number;
          purchases_completed: number;
          last_order_at: Date | string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, active, balance, missions_completed, purchases_completed,
                  last_order_at, created_at, updated_at
           FROM teams
           ORDER BY name ASC
           LIMIT 200`,
        ),
        pool.query<{
          id: string;
          name: string;
          description: string;
          category: string;
          price: number;
          max_per_order: number;
          active: boolean;
          sort_order: number;
          image_key: string;
          image_url: string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, description, category, price, max_per_order, active,
                  sort_order, image_key, image_url, created_at, updated_at
           FROM products
           ORDER BY sort_order ASC, id ASC
           LIMIT 100`,
        ),
        pool.query<{ product_id: string; stock: number }>(
          'SELECT product_id, stock FROM inventory LIMIT 100',
        ),
        pool.query<{
          id: string;
          team_id: string;
          team_name: string;
          idempotency_key: string;
          items: unknown;
          total: number;
          status: string;
          order_number: string;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                  order_number, created_at, updated_at
           FROM orders
           ORDER BY created_at DESC, id DESC
           LIMIT 50`,
        ),
      ]);

      const stockByProductId: Record<string, number> = {};
      for (const row of invRes.rows) {
        stockByProductId[row.product_id] = Math.max(0, Number(row.stock ?? 0));
      }

      const liveOrders = ordersRes.rows.map(mapOrderRow);
      const lastOrder = liveOrders[liveOrders.length - 1];

      res.json({
        settings,
        teams: teamsRes.rows.map(mapTeamRow),
        products: productsRes.rows.map(mapProductRow),
        stockByProductId,
        liveOrders,
        hasMoreOrders: liveOrders.length === 50,
        lastOrderCursor: lastOrder ? { createdAt: lastOrder.createdAt, id: lastOrder.id } : null,
      });
    }),
  );

  app.get(
    '/api/admin/teams',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const pool = await ensureSchemaAndSeed();
      const result = await pool.query<{
        id: string;
        name: string;
        active: boolean;
        balance: number;
        missions_completed: number;
        purchases_completed: number;
        last_order_at: Date | string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, name, active, balance, missions_completed, purchases_completed,
                last_order_at, created_at, updated_at
         FROM teams ORDER BY name ASC LIMIT 200`,
      );
      res.json({ teams: result.rows.map(mapTeamRow) });
    }),
  );

  app.get(
    '/api/admin/products',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const pool = await ensureSchemaAndSeed();
      const [prodRes, invRes] = await Promise.all([
        pool.query<{
          id: string;
          name: string;
          description: string;
          category: string;
          price: number;
          max_per_order: number;
          active: boolean;
          sort_order: number;
          image_key: string;
          image_url: string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, description, category, price, max_per_order, active,
                  sort_order, image_key, image_url, created_at, updated_at
           FROM products ORDER BY sort_order ASC, id ASC LIMIT 100`,
        ),
        pool.query<{ product_id: string; stock: number }>(
          'SELECT product_id, stock FROM inventory LIMIT 100',
        ),
      ]);

      const stockByProductId: Record<string, number> = {};
      for (const row of invRes.rows) {
        stockByProductId[row.product_id] = Math.max(0, Number(row.stock ?? 0));
      }
      res.json({
        products: prodRes.rows.map(mapProductRow),
        stockByProductId,
      });
    }),
  );

  app.get(
    '/api/admin/orders',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const limit = parseLimit(req.query.limit, 50, 50);
      const cursor = parseCursor(req.query.cursorCreatedAt, req.query.cursorId);
      const pool = await ensureSchemaAndSeed();

      const result = cursor
        ? await pool.query<{
            id: string;
            team_id: string;
            team_name: string;
            idempotency_key: string;
            items: unknown;
            total: number;
            status: string;
            order_number: string;
            created_at: Date | string;
            updated_at: Date | string;
          }>(
            `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                    order_number, created_at, updated_at
             FROM orders
             WHERE (created_at, id) < ($1::timestamptz, $2)
             ORDER BY created_at DESC, id DESC
             LIMIT $3`,
            [cursor.createdAt.toISOString(), cursor.id, limit],
          )
        : await pool.query<{
            id: string;
            team_id: string;
            team_name: string;
            idempotency_key: string;
            items: unknown;
            total: number;
            status: string;
            order_number: string;
            created_at: Date | string;
            updated_at: Date | string;
          }>(
            `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                    order_number, created_at, updated_at
             FROM orders
             ORDER BY created_at DESC, id DESC
             LIMIT $1`,
            [limit],
          );

      const orders = result.rows.map(mapOrderRow);
      const last = orders[orders.length - 1];
      res.json({
        orders,
        hasMore: orders.length === limit,
        nextCursor: last ? { createdAt: last.createdAt, id: last.id } : null,
      });
    }),
  );

  app.get(
    '/api/admin/orders/lookup',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const raw = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (!raw || raw.length > 160) {
        throw new AppError('invalid-argument', 'أدخل رقم طلب أو معرفاً صالحاً.');
      }
      const upper = raw.toUpperCase();
      const pool = await ensureSchemaAndSeed();
      const result = await pool.query<{
        id: string;
        team_id: string;
        team_name: string;
        idempotency_key: string;
        items: unknown;
        total: number;
        status: string;
        order_number: string;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                order_number, created_at, updated_at
         FROM orders
         WHERE id = $1 OR UPPER(order_number) = $2
         LIMIT 1`,
        [raw, upper],
      );

      if (!result.rowCount || !result.rows[0]) {
        throw new AppError('not-found', `لم يتم العثور على طلب بالرمز: ${raw}`);
      }
      res.json(mapOrderRow(result.rows[0]));
    }),
  );

  app.get(
    '/api/admin/teams/:teamId/ledger',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const parsedTeamId = DocIdSchema.safeParse(req.params.teamId);
      if (!parsedTeamId.success) {
        throw new AppError('invalid-argument', 'معرف الفريق غير صالح.');
      }
      const limit = parseLimit(req.query.limit, 20, 50);
      const cursor = parseCursor(req.query.cursorCreatedAt, req.query.cursorId);
      const pool = await ensureSchemaAndSeed();

      const result = cursor
        ? await pool.query<{
            id: string;
            team_id: string;
            type: string;
            amount: number;
            reason: string;
            order_id: string | null;
            created_by: string;
            created_at: Date | string;
          }>(
            `SELECT id, team_id, type, amount, reason, order_id, created_by, created_at
             FROM ledger
             WHERE team_id = $1 AND (created_at, id) < ($2::timestamptz, $3)
             ORDER BY created_at DESC, id DESC
             LIMIT $4`,
            [parsedTeamId.data, cursor.createdAt.toISOString(), cursor.id, limit],
          )
        : await pool.query<{
            id: string;
            team_id: string;
            type: string;
            amount: number;
            reason: string;
            order_id: string | null;
            created_by: string;
            created_at: Date | string;
          }>(
            `SELECT id, team_id, type, amount, reason, order_id, created_by, created_at
             FROM ledger
             WHERE team_id = $1
             ORDER BY created_at DESC, id DESC
             LIMIT $2`,
            [parsedTeamId.data, limit],
          );

      const entries = result.rows.map(mapLedgerRow);
      const last = entries[entries.length - 1];
      res.json({
        entries,
        hasMore: entries.length === limit,
        nextCursor: last ? { createdAt: last.createdAt, id: last.id } : null,
      });
    }),
  );

  app.get(
    '/api/admin/audit',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const limit = parseLimit(req.query.limit, 25, 50);
      const cursor = parseCursor(req.query.cursorCreatedAt, req.query.cursorId);
      const pool = await ensureSchemaAndSeed();

      const result = cursor
        ? await pool.query<{
            id: string;
            action: string;
            actor_uid: string;
            actor_email: string;
            target_type: string;
            target_id: string;
            details: Record<string, unknown>;
            created_at: Date | string;
          }>(
            `SELECT id, action, actor_uid, actor_email, target_type, target_id, details, created_at
             FROM audit_log
             WHERE (created_at, id) < ($1::timestamptz, $2)
             ORDER BY created_at DESC, id DESC
             LIMIT $3`,
            [cursor.createdAt.toISOString(), cursor.id, limit],
          )
        : await pool.query<{
            id: string;
            action: string;
            actor_uid: string;
            actor_email: string;
            target_type: string;
            target_id: string;
            details: Record<string, unknown>;
            created_at: Date | string;
          }>(
            `SELECT id, action, actor_uid, actor_email, target_type, target_id, details, created_at
             FROM audit_log
             ORDER BY created_at DESC, id DESC
             LIMIT $1`,
            [limit],
          );

      const entries = result.rows.map(mapAuditRow);
      const last = entries[entries.length - 1];
      res.json({
        entries,
        hasMore: entries.length === limit,
        nextCursor: last ? { createdAt: last.createdAt, id: last.id } : null,
      });
    }),
  );

  app.get('/api/admin/monitoring', (req, res) => {
    const authReq = req as RequestWithAuth;
    requireAdmin(authReq.actor);
    res.json(getMonitoringSnapshot(getSseClientCount()));
  });

  app.get(
    '/api/admin/export',
    asyncRoute(async (req, res) => {
      requireAdmin(req.actor);
      const pool = await ensureSchemaAndSeed();
      const [settings, teamsRes, productsRes, invRes, ordersRes] = await Promise.all([
        getCachedSettings(pool),
        pool.query<{
          id: string;
          name: string;
          active: boolean;
          balance: number;
          missions_completed: number;
          purchases_completed: number;
          last_order_at: Date | string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, active, balance, missions_completed, purchases_completed,
                  last_order_at, created_at, updated_at
           FROM teams
           ORDER BY name ASC`,
        ),
        pool.query<{
          id: string;
          name: string;
          description: string;
          category: string;
          price: number;
          max_per_order: number;
          active: boolean;
          sort_order: number;
          image_key: string;
          image_url: string | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, name, description, category, price, max_per_order, active,
                  sort_order, image_key, image_url, created_at, updated_at
           FROM products
           ORDER BY sort_order ASC, id ASC`,
        ),
        pool.query<{ product_id: string; stock: number }>(
          'SELECT product_id, stock FROM inventory',
        ),
        pool.query<{
          id: string;
          team_id: string;
          team_name: string;
          idempotency_key: string;
          items: unknown;
          total: number;
          status: string;
          order_number: string;
          created_at: Date | string;
          updated_at: Date | string;
        }>(
          `SELECT id, team_id, team_name, idempotency_key, items, total, status,
                  order_number, created_at, updated_at
           FROM orders
           ORDER BY created_at DESC, id DESC`,
        ),
      ]);

      const stockByProductId: Record<string, number> = {};
      for (const row of invRes.rows) {
        stockByProductId[row.product_id] = Math.max(0, Number(row.stock ?? 0));
      }

      res.json({
        exportedAt: new Date().toISOString(),
        settings,
        teams: teamsRes.rows.map(mapTeamRow),
        products: productsRes.rows.map(mapProductRow),
        stockByProductId,
        orders: ordersRes.rows.map(mapOrderRow),
      });
    }),
  );

  // Admin mutation endpoints (Admin mutation endpoints)
  app.post(
    '/api/admin/teams',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleCreateTeam(req.body, req.actor, { db: pool });
      res.json(result);
    }),
  );

  app.post(
    '/api/admin/teams/:teamId/regenerate-code',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleRegenerateTeamCode({ teamId: req.params.teamId }, req.actor, {
        db: pool,
      });
      res.json(result);
    }),
  );

  app.patch(
    '/api/admin/teams/:teamId/active',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleSetTeamActive(
        { teamId: req.params.teamId, active: req.body?.active },
        req.actor,
        { db: pool },
      );
      broadcastRealtimeEvent('team_updated', result.teamId);
      if (!result.active) {
        setTimeout(() => {
          disconnectTeamSseClients(result.teamId);
        }, 250);
      }
      res.json(result);
    }),
  );

  app.patch(
    '/api/admin/teams/:teamId/name',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleUpdateTeamName(
        { teamId: req.params.teamId, name: req.body?.name },
        req.actor,
        { db: pool },
      );
      broadcastRealtimeEvent('team_updated', result.teamId);
      res.json(result);
    }),
  );

  app.delete(
    '/api/admin/teams/:teamId',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleDeleteTeam({ teamId: req.params.teamId }, req.actor, { db: pool });
      setTimeout(() => {
        disconnectTeamSseClients(result.teamId);
      }, 150);
      broadcastRealtimeEvent('team_updated', result.teamId);
      broadcastRealtimeEvent('orders_updated', result.teamId);
      res.json(result);
    }),
  );

  app.post(
    '/api/admin/credit',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleAdjustCredit(req.body, req.actor, { db: pool });
      broadcastRealtimeEvent('team_updated', result.teamId);
      res.json(result);
    }),
  );

  app.post(
    '/api/admin/products',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleUpsertProduct(req.body, req.actor, { db: pool });
      broadcastRealtimeEvent('settings_updated');
      res.json(result);
    }),
  );

  app.post(
    '/api/admin/products/bulk',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleBulkImportProducts(req.body, req.actor, { db: pool });
      broadcastRealtimeEvent('settings_updated');
      res.json(result);
    }),
  );

  app.patch(
    '/api/admin/products/:productId/active',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleSetProductActive(
        { productId: req.params.productId, active: req.body?.active },
        req.actor,
        { db: pool },
      );
      broadcastRealtimeEvent('settings_updated');
      res.json(result);
    }),
  );

  app.patch(
    '/api/admin/orders/:orderId/status',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleUpdateOrderStatus(
        { orderId: req.params.orderId, status: req.body?.status },
        req.actor,
        { db: pool },
      );
      if (result.changed) {
        const ownerRes = await pool.query<{ team_id: string }>(
          'SELECT team_id FROM orders WHERE id = $1 LIMIT 1',
          [result.orderId],
        );
        broadcastRealtimeEvent('orders_updated', ownerRes.rows[0]?.team_id);
      }
      res.json(result);
    }),
  );

  app.post(
    '/api/admin/orders/:orderId/cancel',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const bodyReason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim()
          : undefined;
      const result = await handleCancelOrder(
        bodyReason
          ? { orderId: req.params.orderId, reason: bodyReason }
          : { orderId: req.params.orderId },
        req.actor,
        { db: pool },
      );
      if (!result.alreadyCancelled && 'teamId' in result) {
        broadcastRealtimeEvent('orders_updated', result.teamId);
        broadcastRealtimeEvent('team_updated', result.teamId);
      }
      res.json({
        orderId: result.orderId,
        status: result.status,
        alreadyCancelled: result.alreadyCancelled,
        refundedAmount: result.refundedAmount,
      });
    }),
  );

  app.put(
    '/api/admin/settings',
    asyncRoute(async (req, res) => {
      const pool = await ensureSchemaAndSeed();
      const result = await handleSetStoreOpen(req.body, req.actor, { db: pool });
      broadcastRealtimeEvent('settings_updated');
      res.json(result);
    }),
  );

  // Unknown API route guard
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ code: 'not-found', message: 'المسار غير موجود.' });
  });

  // Centralized error handler for /api/*
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }

    const authReq = req as RequestWithAuth;

    if (err instanceof AppError) {
      authReq.errorCode = err.code;
      authReq.errorMessage = err.message;
      res.status(err.status).json({
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }

    const errMsg = err instanceof Error ? err.message : 'unknown';
    authReq.errorCode = 'internal';
    authReq.errorMessage = errMsg;
    recordMonitoringError({
      requestId: authReq.requestId ?? null,
      method: req.method,
      path: req.path,
      status: 500,
      code: 'internal',
      message: errMsg,
    });
    res.status(500).json({
      code: 'internal',
      message: 'حدث خطأ مؤقت في الخادم. يرجى المحاولة بعد قليل.',
    });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = isProd ? Number(process.env.PORT) || 3000 : 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    logInfo('server_started', {
      port,
      env: isProd ? 'production' : 'development',
    });
  });

  process.on('unhandledRejection', (reason) => {
    logError('unhandled_rejection', {
      message: reason instanceof Error ? reason.message : String(reason),
    });
  });

  process.on('uncaughtException', (error) => {
    logError('uncaught_exception', {
      message: error.message,
    });
  });

  const shutdown = () => {
    server.close(() => {
      void closePool().finally(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const isServerEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isServerEntrypoint && !process.env.VITEST && process.env.SKIP_SERVER_LISTEN !== '1') {
  void startServer();
}
