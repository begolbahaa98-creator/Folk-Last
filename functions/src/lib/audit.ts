import type { Timestamp } from 'firebase-admin/firestore';

const FORBIDDEN_AUDIT_KEYS = new Set([
  'code',
  'plaintextCode',
  'codeHash',
  'customToken',
  'password',
  'token',
]);

function sanitizeDetails(details: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (FORBIDDEN_AUDIT_KEYS.has(key)) {
      continue;
    }
    if (value !== undefined) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export interface AuditLogPayload {
  id: string;
  action: string;
  actorUid: string;
  actorEmail: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: Timestamp;
}

export function buildAuditLogEntry(params: {
  id: string;
  action: string;
  actorUid: string;
  actorEmail: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  createdAt: Timestamp;
}): AuditLogPayload {
  return {
    id: params.id,
    action: params.action,
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    targetType: params.targetType,
    targetId: params.targetId,
    details: sanitizeDetails(params.details ?? {}),
    createdAt: params.createdAt,
  };
}
