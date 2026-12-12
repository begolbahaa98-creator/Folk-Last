const SENSITIVE_KEY_RE =
  /^(password|passwordhash|code|plaintextcode|codehash|token|sessiontoken|customtoken|secret|team_code_pepper|session_secret|database_url|authorization|cookie|set-cookie)$/i;

const MAX_RECENT_ERRORS = 50;

export interface MonitoringErrorEntry {
  ts: string;
  requestId: string | null;
  method: string | null;
  path: string | null;
  status: number;
  code: string;
  message: string;
}

const recentErrors: MonitoringErrorEntry[] = [];
const errorCountsByCode = new Map<string, number>();
let totalRequests = 0;
let totalClientErrors = 0;
let totalServerErrors = 0;

export function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('postgresql://') || value.startsWith('postgres://')) {
      return '[redacted-connection-string]';
    }
    return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Error) {
    return value.message;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeLogValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = '[redacted]';
      } else {
        out[key] = sanitizeLogValue(val, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function emitStructuredLog(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields?: Record<string, unknown>,
): void {
  if (process.env.VITEST && level === 'info' && process.env.LOG_LEVEL !== 'debug') {
    return;
  }

  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(fields ? (sanitizeLogValue(fields) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function logInfo(event: string, fields?: Record<string, unknown>): void {
  emitStructuredLog('info', event, fields);
}

export function logWarn(event: string, fields?: Record<string, unknown>): void {
  emitStructuredLog('warn', event, fields);
}

export function logError(event: string, fields?: Record<string, unknown>): void {
  emitStructuredLog('error', event, fields);
}

export function recordRequestOutcome(params: {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  actorRole?: string | null;
  actorId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}): void {
  totalRequests += 1;
  if (params.status >= 500) {
    totalServerErrors += 1;
  } else if (params.status >= 400) {
    totalClientErrors += 1;
  }

  if (params.status >= 500 || params.errorCode === 'internal') {
    recordMonitoringError({
      requestId: params.requestId,
      method: params.method,
      path: params.path,
      status: params.status,
      code: params.errorCode ?? 'internal',
      message: params.errorMessage ?? 'Internal server error',
    });
  } else if (params.status === 401 || params.status === 403 || params.status === 429) {
    logWarn('api_security_event', {
      requestId: params.requestId,
      method: params.method,
      path: params.path,
      status: params.status,
      durationMs: params.durationMs,
      actorRole: params.actorRole ?? 'anonymous',
      actorId: params.actorId ?? null,
      errorCode: params.errorCode ?? null,
    });
  } else if (params.status < 400 && process.env.LOG_LEVEL === 'debug') {
    logInfo('api_request', {
      requestId: params.requestId,
      method: params.method,
      path: params.path,
      status: params.status,
      durationMs: params.durationMs,
      actorRole: params.actorRole ?? 'anonymous',
    });
  }
}

export function recordMonitoringError(entry: Omit<MonitoringErrorEntry, 'ts'>): void {
  const full: MonitoringErrorEntry = {
    ts: new Date().toISOString(),
    ...entry,
    message: typeof entry.message === 'string' ? entry.message.slice(0, 300) : 'Unknown error',
  };
  recentErrors.push(full);
  if (recentErrors.length > MAX_RECENT_ERRORS) {
    recentErrors.shift();
  }
  errorCountsByCode.set(full.code, (errorCountsByCode.get(full.code) ?? 0) + 1);
  logError('api_error', { ...full });
}

export function getMonitoringSnapshot(activeSseClients: number) {
  return {
    uptimeSeconds: Math.floor(process.uptime()),
    totalRequests,
    totalClientErrors,
    totalServerErrors,
    activeSseClients,
    errorCountsByCode: Object.fromEntries(errorCountsByCode.entries()),
    recentErrors: [...recentErrors].reverse(),
  };
}

export function resetMonitoringForTests(): void {
  recentErrors.length = 0;
  errorCountsByCode.clear();
  totalRequests = 0;
  totalClientErrors = 0;
  totalServerErrors = 0;
}
