import { useMemo, useState, type FormEvent } from 'react';
import {
  adminAdjustCredit,
  adminCreateTeam,
  adminDeleteTeam,
  adminRegenerateTeamCode,
  adminSetTeamActive,
  adminUpdateTeamName,
  fetchAdminTeamLedger,
  formatAdminCallableError,
  type CursorToken,
} from '../../features/admin/adminClient';
import { formatArabicTimestamp, getLedgerTypeLabel } from '../../features/orders/orderDisplay';
import type { LedgerEntryDoc, TeamDoc } from '../../types/models';
import {
  CheckIcon,
  CloseIcon,
  CoinIcon,
  CopyIcon,
  EditIcon,
  LockIcon,
  PlusIcon,
  PrintIcon,
  RefreshIcon,
  ScrollIcon,
  SearchIcon,
} from '../icons';
import { Badge, Button, Card, Input, Modal } from '../ui';
import { TeamCodeSheetModal, type SessionIssuedCode } from './TeamCodeSheetModal';

export interface AdminTeamsTabProps {
  teams: TeamDoc[];
  eventName: string;
  sessionCodesByTeamId: Record<string, SessionIssuedCode>;
  onTeamCreated: (team: TeamDoc, code: string) => void;
  onTeamUpdated: (teamId: string, patch: Partial<TeamDoc>) => void;
  onTeamDeleted: (teamId: string) => void;
  onSessionCodeRecorded: (entry: SessionIssuedCode) => void;
  onRefreshTeams: () => Promise<void>;
  onNotify: (message: string, tone: 'success' | 'error' | 'info') => void;
}

const LEDGER_PAGE_SIZE = 20;

export function AdminTeamsTab({
  teams,
  eventName,
  sessionCodesByTeamId,
  onTeamCreated,
  onTeamUpdated,
  onTeamDeleted,
  onSessionCodeRecorded,
  onRefreshTeams,
  onNotify,
}: AdminTeamsTabProps) {
  const [searchTerm, setSearchTerm] = useState('');

  // Fast Award / Deduct Credit state
  const [creditTeamId, setCreditTeamId] = useState<string>('');
  const [creditType, setCreditType] = useState<'mission_reward' | 'manual_adjustment'>(
    'mission_reward',
  );
  const [creditAmount, setCreditAmount] = useState<string>('50');
  const [creditReason, setCreditReason] = useState<string>('');
  const [creditSubmitting, setCreditSubmitting] = useState(false);

  // Create team modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');
  const [newInitialBalance, setNewInitialBalance] = useState('100');
  const [newTeamActive, setNewTeamActive] = useState(true);
  const [creatingTeam, setCreatingTeam] = useState(false);

  // One-time code reveal modal
  const [revealedCodeInfo, setRevealedCodeInfo] = useState<{
    teamName: string;
    code: string;
    isRegenerated: boolean;
  } | null>(null);
  const [revealedCopied, setRevealedCopied] = useState(false);

  // Print sheet modal
  const [sheetOpen, setSheetOpen] = useState(false);

  // Rename team modal
  const [renameTarget, setRenameTarget] = useState<TeamDoc | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  // Regenerate confirm modal
  const [regenTarget, setRegenTarget] = useState<TeamDoc | null>(null);
  const [regenerating, setRegenerating] = useState(false);

  // Toggle active busy map
  const [togglingTeamId, setTogglingTeamId] = useState<string | null>(null);

  // Safe test-team deletion modal
  const [deleteTarget, setDeleteTarget] = useState<TeamDoc | null>(null);
  const [deletingTeam, setDeletingTeam] = useState(false);

  // Full Team Ledger modal
  const [ledgerTeam, setLedgerTeam] = useState<TeamDoc | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntryDoc[]>([]);
  const [ledgerCursor, setLedgerCursor] = useState<CursorToken | null>(null);
  const [ledgerHasMore, setLedgerHasMore] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const selectedCreditTeam = useMemo(() => {
    if (creditTeamId) {
      return teams.find((t) => t.id === creditTeamId) ?? teams[0] ?? null;
    }
    return teams[0] ?? null;
  }, [teams, creditTeamId]);

  const filteredTeams = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return teams;
    return teams.filter((team) => team.name.toLowerCase().includes(q));
  }, [teams, searchTerm]);

  const copyText = (text: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
      onNotify('تم نسخ كود الدخول.', 'info');
    }
  };

  const handleAdjustCredit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedCreditTeam) {
      onNotify('أضف فريقاً أولاً لتتمكن من تعديل الرصيد.', 'error');
      return;
    }

    const parsedAmount = Number(creditAmount);
    if (!Number.isInteger(parsedAmount) || parsedAmount === 0) {
      onNotify('أدخل مبلغ نقاط صحيحاً غير صفري.', 'error');
      return;
    }

    if (creditType === 'mission_reward' && parsedAmount <= 0) {
      onNotify('مكافأة المهمة يجب أن تكون برقم موجب. للخصم اختر «تعديل أو خصم يدوي».', 'error');
      return;
    }

    if (selectedCreditTeam.balance + parsedAmount < 0) {
      onNotify(
        `لا يمكن خصم ${Math.abs(parsedAmount)} نقطة لأن الرصيد الحالي للطليعة هو ${selectedCreditTeam.balance} فقط.`,
        'error',
      );
      return;
    }

    const reason = creditReason.trim();
    if (reason.length < 2) {
      onNotify('اكتب سبباً واضحاً للحركة (اسم المهمة أو سبب الخصم).', 'error');
      return;
    }

    setCreditSubmitting(true);
    try {
      const res = await adminAdjustCredit({
        teamId: selectedCreditTeam.id,
        amount: parsedAmount,
        reason,
        type: creditType,
      });

      onTeamUpdated(selectedCreditTeam.id, {
        balance: res.newBalance,
        missionsCompleted: res.missionsCompleted,
      });
      setCreditReason('');
      onNotify(
        `تم تحديث رصيد ${selectedCreditTeam.name} إلى ${res.newBalance.toLocaleString('en-US')} نقطة.`,
        'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر تعديل رصيد الطليعة.'), 'error');
    } finally {
      setCreditSubmitting(false);
    }
  };

  const handleCreateTeam = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = newTeamName.trim();
    const parsedInitial = Number(newInitialBalance);

    if (trimmedName.length < 2) {
      onNotify('اسم الطليعة يجب أن لا يقل عن حرفين.', 'error');
      return;
    }
    if (!Number.isInteger(parsedInitial) || parsedInitial < 0) {
      onNotify('الرصيد الافتتاحي يجب أن يكون عدداً صحيحاً غير سالب.', 'error');
      return;
    }

    setCreatingTeam(true);
    try {
      const res = await adminCreateTeam({
        name: trimmedName,
        initialBalance: parsedInitial,
        active: newTeamActive,
      });

      const nowIso = new Date().toISOString();
      const createdTeam: TeamDoc = {
        id: res.teamId,
        name: res.name,
        active: res.active,
        balance: res.balance,
        missionsCompleted: 0,
        purchasesCompleted: 0,
        lastOrderAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      onTeamCreated(createdTeam, res.code);
      setCreditTeamId(res.teamId);
      setCreateOpen(false);
      setNewTeamName('');
      setNewInitialBalance('100');
      setNewTeamActive(true);
      setRevealedCopied(false);
      setRevealedCodeInfo({
        teamName: res.name,
        code: res.code,
        isRegenerated: false,
      });
      onNotify(`تم إنشاء «${res.name}» بنجاح.`, 'success');
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر إنشاء الطليعة الجديدة.'), 'error');
    } finally {
      setCreatingTeam(false);
    }
  };

  const handleConfirmRegenerate = async () => {
    if (!regenTarget) return;
    setRegenerating(true);
    try {
      const res = await adminRegenerateTeamCode(regenTarget.id);
      onSessionCodeRecorded({
        teamId: regenTarget.id,
        teamName: regenTarget.name,
        code: res.code,
        generatedAtMs: Date.now(),
      });
      setRegenTarget(null);
      setRevealedCopied(false);
      setRevealedCodeInfo({
        teamName: regenTarget.name,
        code: res.code,
        isRegenerated: true,
      });
      onNotify(`تم توليد كود جديد للطليعة «${regenTarget.name}».`, 'success');
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر إعادة توليد الكود.'), 'error');
    } finally {
      setRegenerating(false);
    }
  };

  const handleToggleTeamActive = async (team: TeamDoc) => {
    setTogglingTeamId(team.id);
    try {
      const nextActive = !team.active;
      await adminSetTeamActive(team.id, nextActive);
      onTeamUpdated(team.id, { active: nextActive });
      onNotify(
        nextActive ? `تم تفعيل حساب «${team.name}».` : `تم تعطيل دخول «${team.name}».`,
        'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر تغيير حالة الطليعة.'), 'error');
    } finally {
      setTogglingTeamId(null);
    }
  };

  const handleRenameSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (trimmed.length < 2) {
      onNotify('الاسم يجب أن لا يقل عن حرفين.', 'error');
      return;
    }

    setRenaming(true);
    try {
      await adminUpdateTeamName(renameTarget.id, trimmed);
      onTeamUpdated(renameTarget.id, { name: trimmed });
      if (sessionCodesByTeamId[renameTarget.id]) {
        onSessionCodeRecorded({
          ...sessionCodesByTeamId[renameTarget.id],
          teamName: trimmed,
        });
      }
      setRenameTarget(null);
      onNotify('تم تحديث اسم الطليعة.', 'success');
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر تحديث اسم الطليعة.'), 'error');
    } finally {
      setRenaming(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingTeam(true);
    try {
      await adminDeleteTeam(deleteTarget.id);
      onTeamDeleted(deleteTarget.id);
      if (creditTeamId === deleteTarget.id) {
        setCreditTeamId('');
      }
      onNotify(`تم حذف الطليعة التجريبية «${deleteTarget.name}» بنجاح.`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      onNotify(
        formatAdminCallableError(err, 'تعذر حذف الطليعة. تأكد من إلغاء أي طلبات غير مكتملة أولاً.'),
        'error',
      );
    } finally {
      setDeletingTeam(false);
    }
  };

  const loadLedgerPage = async (team: TeamDoc, cursor: CursorToken | null) => {
    setLedgerLoading(true);
    try {
      const res = await fetchAdminTeamLedger(team.id, LEDGER_PAGE_SIZE, cursor);
      const docs = res.entries ?? [];
      setLedgerEntries((prev) => {
        if (!cursor) return docs;
        const seen = new Set(prev.map((entry) => entry.id));
        return [...prev, ...docs.filter((entry) => !seen.has(entry.id))];
      });
      setLedgerCursor(res.nextCursor ?? null);
      setLedgerHasMore(Boolean(res.hasMore));
    } catch {
      onNotify('تعذر تحميل سجل حركات الطليعة.', 'error');
    } finally {
      setLedgerLoading(false);
    }
  };

  const openLedgerModal = (team: TeamDoc) => {
    setLedgerTeam(team);
    setLedgerEntries([]);
    setLedgerCursor(null);
    setLedgerHasMore(false);
    void loadLedgerPage(team, null);
  };

  const sessionCodeCount = Object.keys(sessionCodesByTeamId).length;

  return (
    <div className="space-y-6">
      {/* Fast Award / Deduct Credit Card */}
      <Card variant="cream" className="space-y-4 border-[var(--border-brass)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-wood-hairline)] pb-3">
          <div className="flex items-center gap-2.5">
            <CoinIcon size={20} className="text-[var(--color-brass)]" />
            <div>
              <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                منح أو تعديل نقاط الطليعة
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                يحدّث رصيد الطليعة لحظياً ويسجّل حركة غير قابلة للتعديل في السجل المالي.
              </p>
            </div>
          </div>

          {selectedCreditTeam && (
            <div className="rounded-[var(--radius-md)] border border-[var(--border-brass)] bg-[var(--color-brass-soft)]/55 px-3 py-1.5 text-xs font-bold tabular-nums text-[var(--text-accent-wood)]">
              الرصيد الحالي: {selectedCreditTeam.balance.toLocaleString('en-US')} نقطة
            </div>
          )}
        </div>

        <form onSubmit={(e) => void handleAdjustCredit(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="credit-team-select"
                className="text-sm font-semibold text-[var(--text-primary)]"
              >
                اختر الطليعة
              </label>
              <select
                id="credit-team-select"
                value={selectedCreditTeam?.id ?? ''}
                onChange={(e) => setCreditTeamId(e.target.value)}
                className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3 text-sm font-medium text-[var(--text-primary)] focus:border-[var(--color-brass)] focus:outline-none"
              >
                {teams.length === 0 ? (
                  <option value="">لا توجد طلائع بعد</option>
                ) : (
                  teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name} ({team.balance.toLocaleString('en-US')} نقطة)
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-[var(--text-primary)]">نوع الحركة</span>
              <div className="grid min-h-[44px] grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreditType('mission_reward');
                    if (Number(creditAmount) < 0) {
                      setCreditAmount(String(Math.abs(Number(creditAmount))));
                    }
                  }}
                  className={`min-h-[44px] cursor-pointer rounded-[var(--radius-md)] border px-2.5 text-xs font-bold transition-colors ${
                    creditType === 'mission_reward'
                      ? 'border-[var(--color-brass)] bg-[var(--color-brass-soft)] text-[var(--text-accent-wood)]'
                      : 'border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] text-[var(--text-secondary)]'
                  }`}
                >
                  مكافأة مهمة (+)
                </button>
                <button
                  type="button"
                  onClick={() => setCreditType('manual_adjustment')}
                  className={`min-h-[44px] cursor-pointer rounded-[var(--radius-md)] border px-2.5 text-xs font-bold transition-colors ${
                    creditType === 'manual_adjustment'
                      ? 'border-[var(--color-brass)] bg-[var(--color-brass-soft)] text-[var(--text-accent-wood)]'
                      : 'border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] text-[var(--text-secondary)]'
                  }`}
                >
                  تعديل / خصم يدوي
                </button>
              </div>
            </div>

            <Input
              label="عدد النقاط"
              type="number"
              value={creditAmount}
              onChange={(e) => setCreditAmount(e.target.value)}
              dir="ltr"
              className="tabular-nums"
              helperText={
                creditType === 'manual_adjustment'
                  ? 'استخدم إشارة سالب (-) للخصم من الرصيد'
                  : 'أدخل عدداً موجباً لمكافأة المهمة'
              }
              required
            />
          </div>

          {/* Quick Amount Chips */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">مبالغ سريعة:</span>
            {[25, 50, 100, 150, 200].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setCreditAmount(String(val))}
                className="min-h-[36px] cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3 text-xs font-bold tabular-nums text-[var(--text-accent-wood)] hover:bg-[var(--surface-cream-muted)]"
              >
                +{val}
              </button>
            ))}
            {creditType === 'manual_adjustment' &&
              [-25, -50, -100].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setCreditAmount(String(val))}
                  className="min-h-[36px] cursor-pointer rounded-[var(--radius-sm)] border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] px-3 text-xs font-bold tabular-nums text-[var(--color-danger)]"
                >
                  {val}
                </button>
              ))}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Input
                label="السبب (إلزامي)"
                placeholder={
                  creditType === 'mission_reward'
                    ? 'مثال: إتمام جسر الحبال السداسي بنجاح'
                    : 'مثال: خصم رسوم تلف أداة أو تصحيح رصيد'
                }
                value={creditReason}
                onChange={(e) => setCreditReason(e.target.value)}
                maxLength={160}
                required
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={creditSubmitting}
              disabled={!selectedCreditTeam}
            >
              اعتماد الحركة الآن
            </Button>
          </div>
        </form>
      </Card>

      {/* Teams Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex-1 sm:max-w-xs">
          <Input
            placeholder="بحث باسم الطليعة..."
            leadingIcon={<SearchIcon size={16} />}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            icon={<RefreshIcon size={15} />}
            onClick={() => void onRefreshTeams()}
          >
            تحديث
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<PrintIcon size={15} />}
            onClick={() => setSheetOpen(true)}
          >
            بطاقات الأكواد ({sessionCodeCount})
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<PlusIcon size={16} />}
            onClick={() => setCreateOpen(true)}
          >
            إضافة طليعة
          </Button>
        </div>
      </div>

      {/* Teams Cards Grid */}
      {filteredTeams.length === 0 ? (
        <Card variant="cream" className="py-10 text-center text-sm text-[var(--text-secondary)]">
          {teams.length === 0
            ? 'لا توجد طلائع مسجلة بعد. اضغط «إضافة طليعة» لإنشاء أول طليعة وتوليد كودها.'
            : 'لا توجد نتائج مطابقة للبحث.'}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredTeams.map((team) => {
            const hasSessionCode = Boolean(sessionCodesByTeamId[team.id]?.code);
            return (
              <Card key={team.id} variant="cream" className="flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate font-display text-lg font-bold text-[var(--text-primary)]">
                        {team.name}
                      </h3>
                      <Badge tone={team.active ? 'success' : 'danger'}>
                        {team.active ? 'مفعّل' : 'معطّل'}
                      </Badge>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                      المهام المنجزة: {team.missionsCompleted ?? 0} · المشتريات:{' '}
                      {team.purchasesCompleted ?? 0}
                    </p>
                  </div>

                  <div className="shrink-0 text-end">
                    <p className="text-[11px] font-semibold text-[var(--text-secondary)]">الرصيد</p>
                    <p className="font-display text-2xl font-bold tabular-nums text-[var(--color-brass)]">
                      {(team.balance ?? 0).toLocaleString('en-US')}
                    </p>
                  </div>
                </div>

                {hasSessionCode && (
                  <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border-brass)] bg-[var(--color-brass-soft)]/45 px-2.5 py-1.5 text-xs">
                    <span dir="ltr" className="font-mono font-bold text-[var(--text-primary)]">
                      {sessionCodesByTeamId[team.id].code}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(sessionCodesByTeamId[team.id].code)}
                      className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 font-semibold text-[var(--text-accent-wood)]"
                    >
                      <CopyIcon size={13} />
                      <span>نسخ</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-wood-hairline)] pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<ScrollIcon size={14} />}
                    onClick={() => openLedgerModal(team)}
                  >
                    السجل
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<EditIcon size={14} />}
                    onClick={() => {
                      setRenameTarget(team);
                      setRenameValue(team.name);
                    }}
                  >
                    الاسم
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<RefreshIcon size={14} />}
                    onClick={() => setRegenTarget(team)}
                  >
                    كود جديد
                  </Button>
                  <Button
                    variant={team.active ? 'ghost' : 'secondary'}
                    size="sm"
                    loading={togglingTeamId === team.id}
                    icon={<LockIcon size={14} />}
                    onClick={() => void handleToggleTeamActive(team)}
                  >
                    {team.active ? 'تعطيل' : 'تفعيل'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<CloseIcon size={14} />}
                    className="text-[var(--color-danger)] hover:bg-[var(--color-danger-bg)]"
                    onClick={() => setDeleteTarget(team)}
                  >
                    حذف
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create Team Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="إنشاء طليعة جديدة"
        description="سيتم توليد كود دخول عشوائي آمن يظهر مرة واحدة فقط بعد الإنشاء."
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              إلغاء
            </Button>
            <Button
              type="submit"
              form="create-team-form"
              variant="primary"
              size="sm"
              loading={creatingTeam}
            >
              إنشاء وتوليد الكود
            </Button>
          </>
        }
      >
        <form
          id="create-team-form"
          onSubmit={(e) => void handleCreateTeam(e)}
          className="space-y-4"
        >
          <Input
            label="اسم الطليعة"
            placeholder="مثال: طليعة النسور"
            value={newTeamName}
            onChange={(e) => setNewTeamName(e.target.value)}
            maxLength={60}
            required
          />
          <Input
            label="الرصيد الافتتاحي (نقاط)"
            type="number"
            min={0}
            value={newInitialBalance}
            onChange={(e) => setNewInitialBalance(e.target.value)}
            dir="ltr"
            className="tabular-nums"
            required
          />
          <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)]">
            <span>تفعيل حساب الطليعة فوراً</span>
            <input
              type="checkbox"
              checked={newTeamActive}
              onChange={(e) => setNewTeamActive(e.target.checked)}
              className="h-5 w-5 accent-[var(--color-brass)]"
            />
          </label>
        </form>
      </Modal>

      {/* One-Time Code Reveal Modal */}
      <Modal
        open={Boolean(revealedCodeInfo)}
        onClose={() => setRevealedCodeInfo(null)}
        title={
          revealedCodeInfo?.isRegenerated ? 'تم توليد كود دخول جديد' : 'كود دخول الطليعة الجديد'
        }
        description={`انسخ الكود الآن وسلمه لقائد ${revealedCodeInfo?.teamName ?? ''} — لن يظهر مجدداً بعد إغلاق الجلسة.`}
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              icon={<PrintIcon size={15} />}
              onClick={() => {
                setRevealedCodeInfo(null);
                setSheetOpen(true);
              }}
            >
              عرض ورقة الطباعة
            </Button>
            <Button variant="primary" size="sm" onClick={() => setRevealedCodeInfo(null)}>
              تم الحفظ
            </Button>
          </>
        }
      >
        {revealedCodeInfo && (
          <div className="space-y-4 text-center">
            <div className="rounded-[var(--radius-lg)] border-2 border-[var(--color-brass)] bg-[var(--surface-card-alt)] p-4">
              <p className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">
                كود الدخول السري ({revealedCodeInfo.teamName})
              </p>
              <p
                dir="ltr"
                className="font-mono text-2xl font-bold tracking-widest text-[var(--text-primary)] select-all"
              >
                {revealedCodeInfo.code}
              </p>
            </div>
            <Button
              variant="secondary"
              size="md"
              icon={revealedCopied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
              onClick={() => {
                copyText(revealedCodeInfo.code);
                setRevealedCopied(true);
              }}
            >
              {revealedCopied ? 'تم النسخ إلى الحافظة' : 'نسخ الكود'}
            </Button>
            <p className="text-xs leading-relaxed text-[var(--color-warning)]">
              تنبيه أمني: يُخزّن الخادم بصمة مشفرة فقط من الكود. إذا فُقد الكود بعد مغادرة هذه الشاشة،
              ستحتاج لتوليد كود جديد.
            </p>
          </div>
        )}
      </Modal>

      {/* Printable Code Sheet Modal */}
      <TeamCodeSheetModal
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        eventName={eventName}
        teams={teams}
        sessionCodesByTeamId={sessionCodesByTeamId}
        onCopyCode={copyText}
      />

      {/* Rename Team Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="تعديل اسم الطليعة"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setRenameTarget(null)}>
              إلغاء
            </Button>
            <Button
              type="submit"
              form="rename-team-form"
              variant="primary"
              size="sm"
              loading={renaming}
            >
              حفظ الاسم
            </Button>
          </>
        }
      >
        <form id="rename-team-form" onSubmit={(e) => void handleRenameSubmit(e)}>
          <Input
            label="الاسم الجديد"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            maxLength={60}
            required
          />
        </form>
      </Modal>

      {/* Regenerate Confirmation Modal */}
      <Modal
        open={Boolean(regenTarget)}
        onClose={() => setRegenTarget(null)}
        title="تأكيد إعادة توليد الكود"
        description={`سيتم إبطال الكود القديم للطليعة «${regenTarget?.name ?? ''}» فوراً واستبداله بكود جديد.`}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setRegenTarget(null)}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={regenerating}
              onClick={() => void handleConfirmRegenerate()}
            >
              تأكيد وتوليد كود جديد
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--text-secondary)]">
          أي جهاز مسجّل حالياً سيبقى داخل جلسته حتى انتهائها، بينما لن يعمل الكود القديم عند أي تسجيل
          دخول جديد.
        </p>
      </Modal>

      {/* Safe Test-Team Deletion Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="حذف طليعة تجريبية"
        description={`هل تريد حذف الطليعة «${deleteTarget?.name ?? ''}» نهائياً؟`}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              إلغاء
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={deletingTeam}
              className="border-[var(--color-danger)]/45 bg-[var(--color-danger-bg)] text-[var(--color-danger)] hover:bg-[var(--color-danger)]/15"
              onClick={() => void handleConfirmDelete()}
            >
              تأكيد الحذف
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          يُسمح بالحذف فقط للطلائع التي لا تملك طلبات نشطة أو مسلّمة (مثل الطليعة التجريبية بعد إلغاء
          طلب الاختبار). إذا كانت هناك طلبات غير ملغاة، قم بإلغائها أولاً من تبويب الطلبات.
        </p>
      </Modal>

      {/* Team Full Paginated Ledger Modal */}
      <Modal
        open={Boolean(ledgerTeam)}
        onClose={() => setLedgerTeam(null)}
        title={`السجل المالي — ${ledgerTeam?.name ?? ''}`}
        description={`الرصيد الحالي: ${(ledgerTeam?.balance ?? 0).toLocaleString('en-US')} نقطة`}
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
        footer={
          <Button variant="outline" size="sm" onClick={() => setLedgerTeam(null)}>
            إغلاق
          </Button>
        }
      >
        <div className="space-y-3">
          {ledgerEntries.length === 0 && !ledgerLoading ? (
            <p className="py-8 text-center text-sm text-[var(--text-secondary)]">
              لا توجد حركات مسجلة لهذه الطليعة بعد.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-wood-hairline)] rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)]">
              {ledgerEntries.map((entry) => {
                const isPositive = entry.amount >= 0;
                return (
                  <li key={entry.id} className="flex items-start justify-between gap-3 px-3.5 py-3">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-bold text-[var(--text-primary)]">
                        {getLedgerTypeLabel(entry.type)}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)]">{entry.reason}</p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {formatArabicTimestamp(entry.createdAt)}
                      </p>
                    </div>
                    <span
                      dir="ltr"
                      className={`shrink-0 font-display text-base font-bold tabular-nums ${
                        isPositive ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'
                      }`}
                    >
                      {isPositive ? `+${entry.amount}` : entry.amount}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {ledgerHasMore && ledgerTeam && (
            <div className="flex justify-center pt-1">
              <Button
                variant="outline"
                size="sm"
                loading={ledgerLoading}
                onClick={() => void loadLedgerPage(ledgerTeam, ledgerCursor)}
              >
                تحميل حركات أقدم
              </Button>
            </div>
          )}
          {ledgerLoading && ledgerEntries.length === 0 && (
            <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
              جارٍ تحميل السجل...
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
