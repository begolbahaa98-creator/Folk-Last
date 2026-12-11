import { randomUUID } from 'node:crypto';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { MAX_INSTANCES } from './constants.js';
import { getAdminAuth, getDb } from './firebase.js';
import {
  handleAdjustCredit,
  handleBulkImportProducts,
  handleCancelOrder,
  handleCreateTeam,
  handleRegenerateTeamCode,
  handleSetProductActive,
  handleSetStoreOpen,
  handleSetTeamActive,
  handleUpdateOrderStatus,
  handleUpdateTeamName,
  handleUpsertProduct,
} from './handlers/admin.js';
import { handleLoginWithTeamCode } from './handlers/auth.js';
import { handlePlaceOrder } from './handlers/orders.js';
import type { AuthContextLike } from './lib/validators.js';

function getAllowedOrigins(): string[] | undefined {
  const raw = process.env.ALLOWED_ORIGINS?.trim();
  if (!raw) return undefined;
  const list = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  return list.length > 0 ? list : undefined;
}

const allowedOrigins = getAllowedOrigins();

const callableOptions = {
  maxInstances: MAX_INSTANCES,
  ...(allowedOrigins ? { cors: allowedOrigins } : {}),
};

function extractClientIp(request: CallableRequest<unknown>): string {
  const rawReq = request.rawRequest as
    | {
        ip?: string;
        headers?: Record<string, string | string[] | undefined>;
      }
    | undefined;

  // Prefer Express / Cloud Functions trust-proxy resolved IP over raw header index 0,
  // because clients can prepend fake IPs to X-Forwarded-For.
  const directIp = rawReq?.ip?.trim();
  if (directIp && directIp !== '127.0.0.1' && directIp !== '::1') {
    return directIp;
  }

  const forwarded = rawReq?.headers?.['x-forwarded-for'];
  const headerStr = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
  if (typeof headerStr === 'string' && headerStr.trim().length > 0) {
    const hops = headerStr
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (hops.length > 0) {
      return hops[hops.length - 1];
    }
  }
  return directIp || 'unknown-ip';
}

function toAuthContext(request: CallableRequest<unknown>): AuthContextLike | undefined {
  if (!request.auth) return undefined;
  return {
    uid: request.auth.uid,
    token: request.auth.token as Record<string, unknown>,
  };
}

// Central callable wrapper: assigns a requestId, redacts payloads, logs errors server-side,
// and guarantees no stack traces or internal DB details leak to clients.
async function runSafely<T>(
  functionName: string,
  request: CallableRequest<unknown>,
  executor: () => Promise<T>,
): Promise<T> {
  const requestId = randomUUID();
  const actorUid = request.auth?.uid ?? 'anonymous';

  try {
    return await executor();
  } catch (error) {
    if (error instanceof HttpsError) {
      if (error.code === 'permission-denied' || error.code === 'resource-exhausted') {
        logger.warn('callable_rejected', {
          requestId,
          functionName,
          actorUid,
          code: error.code,
        });
      }
      throw error;
    }

    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error('callable_unexpected_failure', {
      requestId,
      functionName,
      actorUid,
      errorMessage: message,
    });
    throw new HttpsError('internal', 'حدث خطأ داخلي غير متوقع. يرجى المحاولة لاحقاً.');
  }
}

export const loginWithTeamCode = onCall(callableOptions, async (request) => {
  return runSafely('loginWithTeamCode', request, () =>
    handleLoginWithTeamCode(
      request.data,
      { ip: extractClientIp(request) },
      { db: getDb(), auth: getAdminAuth() },
    ),
  );
});

export const placeOrder = onCall(callableOptions, async (request) => {
  return runSafely('placeOrder', request, () =>
    handlePlaceOrder(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const createTeam = onCall(callableOptions, async (request) => {
  return runSafely('createTeam', request, () =>
    handleCreateTeam(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const regenerateTeamCode = onCall(callableOptions, async (request) => {
  return runSafely('regenerateTeamCode', request, () =>
    handleRegenerateTeamCode(request.data, toAuthContext(request), {
      db: getDb(),
    }),
  );
});

export const setTeamActive = onCall(callableOptions, async (request) => {
  return runSafely('setTeamActive', request, () =>
    handleSetTeamActive(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const updateTeamName = onCall(callableOptions, async (request) => {
  return runSafely('updateTeamName', request, () =>
    handleUpdateTeamName(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const adjustCredit = onCall(callableOptions, async (request) => {
  return runSafely('adjustCredit', request, () =>
    handleAdjustCredit(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const upsertProduct = onCall(callableOptions, async (request) => {
  return runSafely('upsertProduct', request, () =>
    handleUpsertProduct(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const bulkImportProducts = onCall(callableOptions, async (request) => {
  return runSafely('bulkImportProducts', request, () =>
    handleBulkImportProducts(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const setProductActive = onCall(callableOptions, async (request) => {
  return runSafely('setProductActive', request, () =>
    handleSetProductActive(request.data, toAuthContext(request), {
      db: getDb(),
    }),
  );
});

export const updateOrderStatus = onCall(callableOptions, async (request) => {
  return runSafely('updateOrderStatus', request, () =>
    handleUpdateOrderStatus(request.data, toAuthContext(request), {
      db: getDb(),
    }),
  );
});

export const cancelOrder = onCall(callableOptions, async (request) => {
  return runSafely('cancelOrder', request, () =>
    handleCancelOrder(request.data, toAuthContext(request), { db: getDb() }),
  );
});

export const setStoreOpen = onCall(callableOptions, async (request) => {
  return runSafely('setStoreOpen', request, () =>
    handleSetStoreOpen(request.data, toAuthContext(request), { db: getDb() }),
  );
});
