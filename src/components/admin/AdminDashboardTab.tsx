import { useState, type FormEvent } from 'react';
import {
  adminSetStoreOpen,
  fetchAdminFullExport,
  formatAdminCallableError,
  type SetStoreOpenPayload,
} from '../../features/admin/adminClient';
import {
  buildFullPaperBackupCsv,
  buildOrdersBackupCsv,
  buildTeamsBackupCsv,
  downloadCsvFile,
} from '../../features/admin/adminExport';
import { formatArabicTimestamp } from '../../features/orders/orderDisplay';
import type { OrderDoc, ProductDoc, SettingsDoc, TeamDoc } from '../../types/models';
import {
  CheckIcon,
  CoinIcon,
  CrateIcon,
  LockIcon,
  PrintIcon,
  QrCodeIcon,
  ScrollIcon,
  SettingsIcon,
  ShieldIcon,
  UsersIcon,
} from '../icons';
import { Badge, Button, Card, Input } from '../ui';

export type AdminTabKey = 'dashboard' | 'teams' | 'products' | 'orders' | 'audit';

export interface AdminDashboardTabProps {
  settings: SettingsDoc;
  teams: TeamDoc[];
  orders: OrderDoc[];
  products: ProductDoc[];
  onSettingsUpdated: (next: Partial<SettingsDoc>) => void;
  onNavigateTab: (tab: AdminTabKey) => void;
  onNotify: (message: string, tone: 'success' | 'error' | 'info') => void;
}

export function AdminDashboardTab({
  settings,
  teams,
  orders,
  products,
  onSettingsUpdated,
  onNavigateTab,
  onNotify,
}: AdminDashboardTabProps) {
  const [togglePending, setTogglePending] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [exportKindPending, setExportKindPending] = useState<'full' | 'teams' | 'orders' | null>(
    null,
  );
  const [lastExportSummary, setLastExportSummary] = useState<string | null>(null);

  const [eventName, setEventName] = useState(settings.eventName);
  const [handoutPointText, setHandoutPointText] = useState(settings.handoutPointText);
  const [leaderboardEnabled, setLeaderboardEnabled] = useState(settings.leaderboardEnabled);
  const [missionsPerLayer, setMissionsPerLayer] = useState(
    String(settings.arkProgressRule?.missionsPerLayer ?? 1),
  );
  const [includePurchases, setIncludePurchases] = useState(
    Boolean(settings.arkProgressRule?.includePurchases),
  );

  const activeTeamsCount = teams.filter((t) => t.active).length;
  const waitingOrdersCount = orders.filter(
    (o) => o.status === 'new' || o.status === 'preparing',
  ).length;
  const totalCredits = teams.reduce((sum, t) => sum + (t.balance ?? 0), 0);
  const activeProductsCount = products.filter((p) => p.active).length;

  const handleToggleStore = async () => {
    const nextOpen = !settings.storeOpen;
    setTogglePending(true);
    try {
      await adminSetStoreOpen({ storeOpen: nextOpen });
      onSettingsUpdated({ storeOpen: nextOpen });
      onNotify(
        nextOpen ? 'تم فتح الورشة أمام الطلائع بنجاح.' : 'تم إغلاق الورشة مؤقتاً.',
        'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر تحديث حالة فتح الورشة.'), 'error');
    } finally {
      setTogglePending(false);
    }
  };

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault();
    const parsedMissions = Number(missionsPerLayer);
    if (!Number.isInteger(parsedMissions) || parsedMissions < 1 || parsedMissions > 50) {
      onNotify('عدد المهام لكل طبقة يجب أن يكون رقماً صحيحاً بين 1 و50.', 'error');
      return;
    }

    const payload: SetStoreOpenPayload = {
      storeOpen: settings.storeOpen,
      eventName: eventName.trim() || 'الرالي الكشفي',
      handoutPointText: handoutPointText.trim() || 'خيمة الإمداد الرئيسية',
      leaderboardEnabled,
      arkProgressRule: {
        missionsPerLayer: parsedMissions,
        includePurchases,
      },
    };

    setSavingSettings(true);
    try {
      await adminSetStoreOpen(payload);
      onSettingsUpdated({
        eventName: payload.eventName,
        handoutPointText: payload.handoutPointText,
        leaderboardEnabled: payload.leaderboardEnabled,
        arkProgressRule: payload.arkProgressRule,
      });
      onNotify('تم حفظ إعدادات الفعالية والورشة.', 'success');
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر حفظ الإعدادات.'), 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDownloadBackup = async (kind: 'full' | 'teams' | 'orders') => {
    setExportKindPending(kind);
    try {
      const snapshot = await fetchAdminFullExport();
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

      if (kind === 'teams') {
        downloadCsvFile(
          `al-rally-teams-balances-${stamp}.csv`,
          buildTeamsBackupCsv(snapshot.teams, snapshot.exportedAt),
        );
      } else if (kind === 'orders') {
        downloadCsvFile(
          `al-rally-all-orders-${stamp}.csv`,
          buildOrdersBackupCsv(snapshot.orders, snapshot.exportedAt),
        );
      } else {
        downloadCsvFile(
          `al-rally-emergency-backup-${stamp}.csv`,
          buildFullPaperBackupCsv(snapshot),
        );
      }

      const summary = `آخر نسخة: ${formatArabicTimestamp(snapshot.exportedAt)} (${snapshot.teams.length} طليعة · ${snapshot.orders.length} طلب · ${snapshot.products.length} صنف)`;
      setLastExportSummary(summary);
      onNotify(
        `تم تنزيل ملف الطوارئ CSV بنجاح (${snapshot.teams.length} طليعة و${snapshot.orders.length} طلب).`,
        'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر تصدير النسخة الاحتياطية الآن.'), 'error');
    } finally {
      setExportKindPending(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Primary Store Switch Banner */}
      <Card variant="wood" className="space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={settings.storeOpen ? 'success' : 'danger'}>
                {settings.storeOpen ? 'المتجر مفتوح الآن' : 'المتجر مغلق حالياً'}
              </Badge>
              <span className="text-xs text-[var(--color-cream-muted)]">
                نسخة الكتالوج: <strong className="tabular-nums">v{settings.catalogVersion}</strong>
              </span>
            </div>
            <h2 className="font-display text-2xl font-bold text-[var(--color-cream)]">
              التحكم الفوري في الورشة
            </h2>
            <p className="text-xs sm:text-sm text-[var(--color-cream-muted)]">
              {settings.storeOpen
                ? 'يمكن للطلائع إرسال الطلبات الآن. أغلق الورشة في وقت الراحة أو إيقاف التسليم.'
                : 'التصفح متاح للطلائع لكن إتمام الطلبات معطّل حتى تعيد فتح الورشة.'}
            </p>
          </div>

          <Button
            variant={settings.storeOpen ? 'outline' : 'primary'}
            size="lg"
            loading={togglePending}
            icon={settings.storeOpen ? <LockIcon size={18} /> : <CheckIcon size={18} />}
            onClick={() => void handleToggleStore()}
            className={
              settings.storeOpen
                ? 'border-[var(--color-cream)]/40 bg-[var(--color-wood-dark)] text-[var(--color-cream)] hover:bg-[var(--color-wood-mid)]'
                : ''
            }
          >
            {settings.storeOpen ? 'إغلاق الورشة مؤقتاً' : 'فتح الورشة للطلبات'}
          </Button>
        </div>

        {/* Fast Field Actions */}
        <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--border-cream-hairline)] pt-4 sm:grid-cols-3">
          <Button
            variant="primary"
            size="md"
            icon={<QrCodeIcon size={17} />}
            onClick={() => onNavigateTab('orders')}
          >
            طابور الطلبات ومسح QR
          </Button>
          <Button
            variant="secondary"
            size="md"
            icon={<CoinIcon size={17} />}
            onClick={() => onNavigateTab('teams')}
          >
            منح نقاط وإدارة الفرق
          </Button>
          <Button
            variant="secondary"
            size="md"
            icon={<CrateIcon size={17} />}
            onClick={() => onNavigateTab('products')}
          >
            المخزون واستيراد CSV
          </Button>
        </div>
      </Card>

      {/* Core Live Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Card variant="cream" className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
            <span>عدد الطلائع</span>
            <UsersIcon size={16} className="text-[var(--color-brass)]" />
          </div>
          <p className="font-display text-3xl font-bold tabular-nums text-[var(--text-primary)]">
            {teams.length.toLocaleString('en-US')}
          </p>
          <p className="text-xs text-[var(--text-secondary)] tabular-nums">
            {activeTeamsCount} طليعة مفعّلة
          </p>
        </Card>

        <Card variant="cream" className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
            <span>طلبات بالانتظار</span>
            <ScrollIcon size={16} className="text-[var(--color-brass)]" />
          </div>
          <p className="font-display text-3xl font-bold tabular-nums text-[var(--text-primary)]">
            {waitingOrdersCount.toLocaleString('en-US')}
          </p>
          <p className="text-xs text-[var(--text-secondary)]">جديد أو قيد التجهيز</p>
        </Card>

        <Card variant="cream" className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
            <span>إجمالي النقاط المتداولة</span>
            <CoinIcon size={16} className="text-[var(--color-brass)]" />
          </div>
          <p className="font-display text-3xl font-bold tabular-nums text-[var(--color-brass)]">
            {totalCredits.toLocaleString('en-US')}
          </p>
          <p className="text-xs text-[var(--text-secondary)]">في أرصدة جميع الفرق</p>
        </Card>

        <Card variant="cream" className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
            <span>الأصناف المتاحة</span>
            <CrateIcon size={16} className="text-[var(--color-brass)]" />
          </div>
          <p className="font-display text-3xl font-bold tabular-nums text-[var(--text-primary)]">
            {activeProductsCount.toLocaleString('en-US')}
          </p>
          <p className="text-xs text-[var(--text-secondary)] tabular-nums">
            من أصل {products.length} مستلزم
          </p>
        </Card>
      </div>

      {/* Event & Ark Rule Settings */}
      <Card variant="cream" className="space-y-4">
        <div className="flex items-center gap-2.5 border-b border-[var(--border-wood-hairline)] pb-3">
          <SettingsIcon size={18} className="text-[var(--color-brass)]" />
          <div>
            <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
              إعدادات الفعالية ولوحة الصدارة
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              تظهر هذه البيانات لجميع الطلائع في الورشة وإيصالات الطلب.
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="اسم الفعالية"
              value={eventName}
              onChange={(e) => setEventName(e.target.value)}
              maxLength={80}
              required
            />
            <Input
              label="وصف نقطة التسليم"
              value={handoutPointText}
              onChange={(e) => setHandoutPointText(e.target.value)}
              maxLength={120}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="عدد المهام لكل طبقة في الفلك"
              type="number"
              min={1}
              max={50}
              value={missionsPerLayer}
              onChange={(e) => setMissionsPerLayer(e.target.value)}
              dir="ltr"
              className="tabular-nums"
            />

            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)]">
              <span>إظهار لوحة الصدارة للفرق</span>
              <input
                type="checkbox"
                checked={leaderboardEnabled}
                onChange={(e) => setLeaderboardEnabled(e.target.checked)}
                className="h-5 w-5 accent-[var(--color-brass)]"
              />
            </label>

            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)]">
              <span>احتساب المشتريات ببناء الفلك</span>
              <input
                type="checkbox"
                checked={includePurchases}
                onChange={(e) => setIncludePurchases(e.target.checked)}
                className="h-5 w-5 accent-[var(--color-brass)]"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <Button type="submit" variant="primary" size="md" loading={savingSettings}>
              حفظ الإعدادات
            </Button>
          </div>
        </form>
      </Card>

      {/* Emergency Paper-Fallback CSV Export */}
      <Card variant="cream" className="space-y-4 border-[var(--border-brass)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-wood-hairline)] pb-3">
          <div className="flex items-center gap-2.5">
            <ShieldIcon size={18} className="text-[var(--color-brass)]" />
            <div>
              <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                خطة الطوارئ والنسخ الاحتياطي الورقي (CSV)
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                يُنزّل جميع الطلائع والأرصدة والمخزون وكل الطلبات منذ بداية الفعالية دون حد الـ 50
                طلباً، لمتابعة الفعالية على الورق أو Excel إذا انقطع الإنترنت.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Button
            variant="primary"
            size="md"
            loading={exportKindPending === 'full'}
            disabled={exportKindPending !== null && exportKindPending !== 'full'}
            icon={<PrintIcon size={16} />}
            onClick={() => void handleDownloadBackup('full')}
          >
            تصدير ملف الطوارئ الشامل (CSV)
          </Button>
          <Button
            variant="outline"
            size="md"
            loading={exportKindPending === 'teams'}
            disabled={exportKindPending !== null && exportKindPending !== 'teams'}
            icon={<UsersIcon size={16} />}
            onClick={() => void handleDownloadBackup('teams')}
          >
            أرصدة الطلائع فقط (CSV)
          </Button>
          <Button
            variant="outline"
            size="md"
            loading={exportKindPending === 'orders'}
            disabled={exportKindPending !== null && exportKindPending !== 'orders'}
            icon={<ScrollIcon size={16} />}
            onClick={() => void handleDownloadBackup('orders')}
          >
            سجل كل الطلبات (CSV)
          </Button>
        </div>

        {lastExportSummary && (
          <p className="rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)]">
            {lastExportSummary}
          </p>
        )}
      </Card>
    </div>
  );
}
