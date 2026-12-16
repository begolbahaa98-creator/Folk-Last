const FORBIDDEN_AUDIT_KEYS = new Set([
  'code',
  'plaintextCode',
  'codeHash',
  'customToken',
  'password',
  'passwordHash',
  'token',
  'sessionToken',
]);

export function sanitizeAuditDetails(
  details: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!details) return {};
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
