const DEVICE_ID_STORAGE_KEY = 'al-rally-device-id';

let inMemorySessionToken: string | null = null;

export function setInMemorySessionToken(token: string | null): void {
  inMemorySessionToken = token && token.trim() ? token.trim() : null;
}

export function getInMemorySessionToken(): string | null {
  return inMemorySessionToken;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown> | null;
  readonly status: number;

  constructor(
    code: string,
    message: string,
    status: number,
    details: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export async function apiRequest<TResponse>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<TResponse> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemorySessionToken) {
    headers.Authorization = `Bearer ${inMemorySessionToken}`;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new ApiClientError('unavailable', msg, 0, null);
  }

  const text = await response.text();
  let parsedBody: Record<string, unknown> | null = null;
  if (text) {
    try {
      parsedBody = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsedBody = null;
    }
  }

  if (!response.ok) {
    const code =
      typeof parsedBody?.code === 'string'
        ? parsedBody.code
        : response.status === 401
          ? 'unauthenticated'
          : response.status === 403
            ? 'permission-denied'
            : response.status === 429
              ? 'resource-exhausted'
              : response.status === 503
                ? 'unavailable'
                : 'unknown';
    const message =
      typeof parsedBody?.message === 'string'
        ? parsedBody.message
        : response.statusText || 'حدث خطأ في الاتصال بالخادم.';
    const details =
      typeof parsedBody?.details === 'object' && parsedBody.details !== null
        ? (parsedBody.details as Record<string, unknown>)
        : null;
    throw new ApiClientError(code, message, response.status, details);
  }

  return (parsedBody ?? {}) as TResponse;
}

export function getOrCreateAnonymousDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8 && existing.length <= 128) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev-${crypto.randomUUID()}`
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dev-ephemeral-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function extractCallableError(error: unknown): {
  code: string;
  message: string;
  retryAfterSeconds: number | null;
} {
  if (typeof error === 'object' && error !== null) {
    const err = error as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };
    const rawCode = typeof err.code === 'string' ? err.code : '';
    const normalizedCode = rawCode.replace(/^functions\//, '');
    const detailsObj =
      typeof err.details === 'object' && err.details !== null
        ? (err.details as Record<string, unknown>)
        : null;
    const retryAfterSeconds =
      detailsObj &&
      typeof detailsObj.retryAfterSeconds === 'number' &&
      Number.isFinite(detailsObj.retryAfterSeconds) &&
      detailsObj.retryAfterSeconds > 0
        ? Math.ceil(detailsObj.retryAfterSeconds)
        : null;

    return {
      code: normalizedCode || 'unknown',
      message: typeof err.message === 'string' ? err.message : '',
      retryAfterSeconds,
    };
  }

  return {
    code: 'unknown',
    message: '',
    retryAfterSeconds: null,
  };
}

export function extractCallableErrorDetails(error: unknown): Record<string, unknown> | null {
  if (typeof error === 'object' && error !== null) {
    const details = (error as { details?: unknown }).details;
    if (typeof details === 'object' && details !== null) {
      return details as Record<string, unknown>;
    }
  }
  return null;
}

export interface SseEventHandlers {
  onTeamUpdated?: () => void;
  onSettingsUpdated?: () => void;
  onOrdersUpdated?: () => void;
}

export const MAX_SSE_RECONNECT_ATTEMPTS = 4;
const SSE_BASE_BACKOFF_MS = 1_500;

interface SseManagerState {
  source: EventSource | null;
  subscribers: Set<SseEventHandlers>;
  consecutiveFailures: number;
  stoppedByBackoff: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  openCount: number;
  closeCount: number;
}

const sseManager: SseManagerState = {
  source: null,
  subscribers: new Set(),
  consecutiveFailures: 0,
  stoppedByBackoff: false,
  reconnectTimer: null,
  openCount: 0,
  closeCount: 0,
};

function clearSseReconnectTimer(): void {
  if (sseManager.reconnectTimer !== null) {
    clearTimeout(sseManager.reconnectTimer);
    sseManager.reconnectTimer = null;
  }
}

function closeActiveSseSource(): void {
  if (sseManager.source) {
    try {
      sseManager.source.close();
    } catch {
      // Ignore already-closed EventSource
    }
    sseManager.source = null;
    sseManager.closeCount += 1;
  }
}

function dispatchSseTopic(topic: 'team_updated' | 'settings_updated' | 'orders_updated'): void {
  for (const sub of sseManager.subscribers) {
    if (topic === 'team_updated') sub.onTeamUpdated?.();
    if (topic === 'settings_updated') sub.onSettingsUpdated?.();
    if (topic === 'orders_updated') sub.onOrdersUpdated?.();
  }
}

function openSharedSseConnection(): void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return;
  }
  if (sseManager.subscribers.size === 0 || sseManager.source || sseManager.stoppedByBackoff) {
    return;
  }

  clearSseReconnectTimer();

  const source = new EventSource('/api/events', { withCredentials: true });
  sseManager.source = source;
  sseManager.openCount += 1;

  source.addEventListener('open', () => {
    if (sseManager.source !== source) return;
    sseManager.consecutiveFailures = 0;
  });
  source.addEventListener('connected', () => {
    if (sseManager.source !== source) return;
    sseManager.consecutiveFailures = 0;
  });
  source.addEventListener('team_updated', () => dispatchSseTopic('team_updated'));
  source.addEventListener('settings_updated', () => dispatchSseTopic('settings_updated'));
  source.addEventListener('orders_updated', () => dispatchSseTopic('orders_updated'));

  source.onerror = () => {
    if (sseManager.source !== source) return;
    closeActiveSseSource();

    if (sseManager.subscribers.size === 0) {
      return;
    }

    sseManager.consecutiveFailures += 1;
    if (sseManager.consecutiveFailures >= MAX_SSE_RECONNECT_ATTEMPTS) {
      sseManager.stoppedByBackoff = true;
      return;
    }

    const delayMs = SSE_BASE_BACKOFF_MS * Math.pow(2, sseManager.consecutiveFailures - 1);
    sseManager.reconnectTimer = setTimeout(() => {
      sseManager.reconnectTimer = null;
      openSharedSseConnection();
    }, delayMs);
  };
}

export function subscribeServerEvents(handlers: SseEventHandlers): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }

  const wasEmpty = sseManager.subscribers.size === 0;
  sseManager.subscribers.add(handlers);

  if (wasEmpty) {
    sseManager.consecutiveFailures = 0;
    sseManager.stoppedByBackoff = false;
  }
  openSharedSseConnection();

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    sseManager.subscribers.delete(handlers);
    if (sseManager.subscribers.size === 0) {
      clearSseReconnectTimer();
      closeActiveSseSource();
      sseManager.consecutiveFailures = 0;
      sseManager.stoppedByBackoff = false;
    }
  };
}

export function getSseDebugState() {
  return {
    subscriberCount: sseManager.subscribers.size,
    hasActiveSource: sseManager.source !== null,
    consecutiveFailures: sseManager.consecutiveFailures,
    stoppedByBackoff: sseManager.stoppedByBackoff,
    openCount: sseManager.openCount,
    closeCount: sseManager.closeCount,
  };
}

export function resetSseManagerForTests(): void {
  clearSseReconnectTimer();
  closeActiveSseSource();
  sseManager.subscribers.clear();
  sseManager.consecutiveFailures = 0;
  sseManager.stoppedByBackoff = false;
  sseManager.openCount = 0;
  sseManager.closeCount = 0;
}

