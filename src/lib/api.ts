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

export function subscribeServerEvents(handlers: {
  onTeamUpdated?: () => void;
  onSettingsUpdated?: () => void;
  onOrdersUpdated?: () => void;
}): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }

  const source = new EventSource('/api/events', { withCredentials: true });
  if (handlers.onTeamUpdated) {
    source.addEventListener('team_updated', handlers.onTeamUpdated);
  }
  if (handlers.onSettingsUpdated) {
    source.addEventListener('settings_updated', handlers.onSettingsUpdated);
  }
  if (handlers.onOrdersUpdated) {
    source.addEventListener('orders_updated', handlers.onOrdersUpdated);
  }

  return () => {
    source.close();
  };
}
