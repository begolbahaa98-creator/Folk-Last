import { useState } from 'react';
import type { TeamDoc } from '../../types/firestore';
import { ArkIcon, CheckIcon, CopyIcon, PrintIcon } from '../icons';
import { Button, Modal } from '../ui';

export interface SessionIssuedCode {
  teamId: string;
  teamName: string;
  code: string;
  generatedAtMs: number;
}

export interface TeamCodeSheetModalProps {
  open: boolean;
  onClose: () => void;
  eventName: string;
  teams: TeamDoc[];
  sessionCodesByTeamId: Record<string, SessionIssuedCode>;
  onCopyCode: (code: string) => void;
}

export function TeamCodeSheetModal({
  open,
  onClose,
  eventName,
  teams,
  sessionCodesByTeamId,
  onCopyCode,
}: TeamCodeSheetModalProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const printableTeams = teams.filter((team) => Boolean(sessionCodesByTeamId[team.id]?.code));
  const teamsWithoutSessionCode = teams.filter((team) => !sessionCodesByTeamId[team.id]?.code);

  const handleCopy = (teamId: string, code: string) => {
    onCopyCode(code);
    setCopiedId(teamId);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === teamId ? null : prev));
    }, 1800);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="ورقة بطاقات أكواد الفرق"
      description="تظهر هنا الأكواد المُنشأة أو المُعاد توليدها خلال هذه الجلسة فقط — تختفي فور مغادرة الشاشة."
      className="print-sheet-root max-h-[90dvh] max-w-3xl overflow-y-auto"
      footer={
        <div className="no-print flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            إغلاق
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<PrintIcon size={16} />}
            disabled={printableTeams.length === 0}
            onClick={() => window.print()}
          >
            طباعة البطاقات ({printableTeams.length})
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="no-print rounded-[var(--radius-md)] border border-[var(--border-brass)] bg-[var(--color-brass-soft)]/55 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-primary)]">
          حفاظاً على السرية، لا يحتفظ النظام بنسخة مقروءة من كود أي طليعة بعد إغلاق هذه الجلسة. إذا
          احتجت كود طليعة قديمة، أعد توليد كود جديد لها من قائمة الفرق.
        </div>

        {printableTeams.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-wood-hairline)] px-4 py-8 text-center text-sm text-[var(--text-secondary)]">
            لم يتم إنشاء أو إعادة توليد أي أكواد في هذه الجلسة حتى الآن. أنشئ فريقاً أو اضغط «تغيير
            الكود» ليظهر هنا جاهزاً للطباعة.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {printableTeams.map((team) => {
              const entry = sessionCodesByTeamId[team.id];
              const isCopied = copiedId === team.id;
              return (
                <div
                  key={team.id}
                  className="print-code-card flex flex-col justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-4"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-[var(--border-wood-hairline)] pb-2.5">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        {eventName} — ورشة الفلك
                      </p>
                      <h3 className="truncate font-display text-lg font-bold text-[var(--text-primary)]">
                        {team.name}
                      </h3>
                    </div>
                    <ArkIcon size={20} className="shrink-0 text-[var(--color-brass)]" />
                  </div>

                  <div className="space-y-1.5 py-1 text-center">
                    <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      كود دخول الطليعة السري
                    </p>
                    <p
                      dir="ltr"
                      className="rounded-[var(--radius-sm)] border border-[var(--border-brass)] bg-[var(--surface-card)] px-2.5 py-2 font-mono text-base font-bold tracking-widest text-[var(--text-primary)] tabular-nums select-all"
                    >
                      {entry.code}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 text-xs text-[var(--text-secondary)]">
                    <span className="tabular-nums">
                      الرصيد: {team.balance.toLocaleString('en-US')} نقطة
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(team.id, entry.code)}
                      className="no-print inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card)] px-2.5 py-1 text-xs font-semibold text-[var(--text-accent-wood)] transition-colors hover:bg-[var(--surface-cream-muted)]"
                    >
                      {isCopied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                      <span>{isCopied ? 'تم النسخ' : 'نسخ'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {teamsWithoutSessionCode.length > 0 && (
          <div className="no-print space-y-2 border-t border-[var(--border-wood-hairline)] pt-3">
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              طلائع من جلسات سابقة (أكوادها مخفية للأمان — {teamsWithoutSessionCode.length}):
            </p>
            <div className="flex flex-wrap gap-2 text-xs text-[var(--text-secondary)]">
              {teamsWithoutSessionCode.map((team) => (
                <span
                  key={team.id}
                  className="rounded-[var(--radius-sm)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-2.5 py-1"
                >
                  {team.name}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
