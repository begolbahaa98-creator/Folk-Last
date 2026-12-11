import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAdminAuditLog,
  getAuditActionLabel,
  type CursorToken,
} from '../../features/admin/adminClient';
import { formatArabicTimestamp } from '../../features/orders/orderDisplay';
import type { AuditLogDoc } from '../../types/models';
import { RefreshIcon, ShieldIcon } from '../icons';
import { Badge, Button, Card } from '../ui';

const AUDIT_PAGE_SIZE = 25;

export interface AdminAuditTabProps {
  onNotify: (message: string, tone: 'success' | 'error' | 'info') => void;
}

function summarizeDetails(details: Record<string, unknown> | undefined): string {
  if (!details || typeof details !== 'object') return '';
  const entries = Object.entries(details).filter(
    ([, val]) => val !== null && val !== undefined && val !== '',
  );
  if (entries.length === 0) return '';
  return entries
    .map(([key, val]) => {
      if (typeof val === 'object') {
        return `${key}: ${JSON.stringify(val)}`;
      }
      return `${key}: ${String(val)}`;
    })
    .join(' · ');
}

export function AdminAuditTab({ onNotify }: AdminAuditTabProps) {
  const [entries, setEntries] = useState<AuditLogDoc[]>([]);
  const [cursorToken, setCursorToken] = useState<CursorToken | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const initialLoadedRef = useRef(false);

  const loadPage = useCallback(
    async (cursor: CursorToken | null) => {
      setLoading(true);
      try {
        const res = await fetchAdminAuditLog(AUDIT_PAGE_SIZE, cursor);
        const docs = res.entries ?? [];
        setEntries((prev) => {
          if (!cursor) return docs;
          const seen = new Set(prev.map((entry) => entry.id));
          return [...prev, ...docs.filter((entry) => !seen.has(entry.id))];
        });
        setCursorToken(res.nextCursor ?? null);
        setHasMore(Boolean(res.hasMore));
      } catch {
        onNotify('تعذر تحميل سجل التدقيق الإداري.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    if (initialLoadedRef.current) return;
    initialLoadedRef.current = true;
    void loadPage(null);
  }, [loadPage]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldIcon size={20} className="text-[var(--color-brass)]" />
          <div>
            <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
              سجل تدقيق المشرفين
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              يُحمّل عند الطلب بصفحات (25 سجلاً لكل صفحة) لتوثيق كل إجراء إداري بالوقت والفاعل.
            </p>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          loading={loading && entries.length === 0}
          icon={<RefreshIcon size={15} />}
          onClick={() => void loadPage(null)}
        >
          تحديث السجل
        </Button>
      </div>

      {loading && entries.length === 0 ? (
        <Card variant="cream" className="py-10 text-center text-sm text-[var(--text-secondary)]">
          جارٍ تحميل سجل التدقيق...
        </Card>
      ) : entries.length === 0 ? (
        <Card variant="cream" className="py-10 text-center text-sm text-[var(--text-secondary)]">
          لا توجد سجلات تدقيق حتى الآن.
        </Card>
      ) : (
        <Card variant="cream" className="space-y-3 p-0 sm:p-0">
          <ul className="divide-y divide-[var(--border-wood-hairline)]">
            {entries.map((entry) => {
              const detailLine = summarizeDetails(entry.details);
              return (
                <li key={entry.id} className="space-y-1.5 px-4 py-3.5 sm:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="brass">{getAuditActionLabel(entry.action)}</Badge>
                      <span dir="ltr" className="font-mono text-xs text-[var(--text-secondary)]">
                        {entry.actorEmail || entry.actorUid}
                      </span>
                    </div>
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      {formatArabicTimestamp(entry.createdAt)}
                    </span>
                  </div>

                  <p className="text-xs text-[var(--text-secondary)]">
                    الهدف:{' '}
                    <span dir="ltr" className="font-mono text-[var(--text-primary)]">
                      {entry.targetType}/{entry.targetId}
                    </span>
                  </p>

                  {detailLine && (
                    <p
                      dir="auto"
                      className="rounded-[var(--radius-sm)] bg-[var(--surface-card-alt)] px-2.5 py-1.5 font-mono text-[11px] break-all text-[var(--text-secondary)]"
                    >
                      {detailLine}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>

          {hasMore && (
            <div className="flex justify-center border-t border-[var(--border-wood-hairline)] p-4">
              <Button
                variant="outline"
                size="sm"
                loading={loading}
                onClick={() => void loadPage(cursorToken)}
              >
                عرض 25 سجلاً أقدم
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
