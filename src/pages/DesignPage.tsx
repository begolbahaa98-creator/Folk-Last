/**
 * Read budget:
 * - First load: 0 Firestore reads (static visual design guide page).
 * - Per interaction: 0 Firestore reads.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Layout } from '../app/Layout';
import { SkyThemeToggle } from '../components/SkyThemeToggle';
import {
  ArkIcon,
  BackIcon,
  CheckIcon,
  CloseIcon,
  CrateIcon,
  HammerIcon,
  LockIcon,
  MinusIcon,
  NailIcon,
  PlusIcon,
  PoleIcon,
  RopeIcon,
  ScrollIcon,
  SearchIcon,
} from '../components/icons';
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  PageTransition,
  Skeleton,
  ToastViewport,
} from '../components/ui';
import type { ToastItem, ToastTone } from '../components/ui';
import { useTheme } from '../lib/theme';

interface ColorSwatch {
  name: string;
  token: string;
  hex: string;
  textDark: boolean;
}

const PALETTE_SWATCHES: ColorSwatch[] = [
  { name: 'سماء عليا', token: '--color-sky-top', hex: '#B9C4E6', textDark: true },
  { name: 'أفق السماء', token: '--color-sky-horizon', hex: '#EDEFF5', textDark: true },
  { name: 'بحر الأفق', token: '--color-sea-horizon', hex: '#5C9AA0', textDark: false },
  { name: 'أعماق البحر', token: '--color-sea-deep', hex: '#1F4E5A', textDark: false },
  { name: 'خشب فاتح', token: '--color-wood-light', hex: '#B8683B', textDark: false },
  { name: 'خشب أوسط', token: '--color-wood-mid', hex: '#9A4F2B', textDark: false },
  { name: 'خشب داكن', token: '--color-wood-dark', hex: '#6B341C', textDark: false },
  { name: 'رقاع كريمي', token: '--color-cream', hex: '#F3E7D0', textDark: true },
  { name: 'حبر داكن', token: '--color-ink', hex: '#1E2B33', textDark: false },
  { name: 'نحاس ذهبي', token: '--color-brass', hex: '#C99A3E', textDark: true },
];

const ICON_SHOWCASE = [
  { name: 'حبل', key: 'RopeIcon', Icon: RopeIcon },
  { name: 'عمود / وتد', key: 'PoleIcon', Icon: PoleIcon },
  { name: 'مسمار', key: 'NailIcon', Icon: NailIcon },
  { name: 'مطرقة', key: 'HammerIcon', Icon: HammerIcon },
  { name: 'حمولة الفلك', key: 'CrateIcon', Icon: CrateIcon },
  { name: 'بحث', key: 'SearchIcon', Icon: SearchIcon },
  { name: 'رجوع', key: 'BackIcon', Icon: BackIcon },
  { name: 'إضافة', key: 'PlusIcon', Icon: PlusIcon },
  { name: 'إنقاص', key: 'MinusIcon', Icon: MinusIcon },
  { name: 'تأكيد', key: 'CheckIcon', Icon: CheckIcon },
  { name: 'قفل', key: 'LockIcon', Icon: LockIcon },
  { name: 'الطلبات', key: 'ScrollIcon', Icon: ScrollIcon },
  { name: 'الفلك', key: 'ArkIcon', Icon: ArkIcon },
  { name: 'إغلاق', key: 'CloseIcon', Icon: CloseIcon },
];

export function DesignPage() {
  const { isNight } = useTheme();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchValue, setSearchValue] = useState('');
  const [teamCode, setTeamCode] = useState('');
  const [sampleQty, setSampleQty] = useState(2);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [isButtonLoading, setIsButtonLoading] = useState(false);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      activeTimers.forEach((timerId) => window.clearTimeout(timerId));
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (title: string, message?: string, tone: ToastTone = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-2), { id, title, message, tone }]);
      const timerId = window.setTimeout(() => {
        dismissToast(id);
      }, 3600);
      timersRef.current.push(timerId);
    },
    [dismissToast],
  );

  const handleLoadingDemo = () => {
    setIsButtonLoading(true);
    const timerId = window.setTimeout(() => {
      setIsButtonLoading(false);
      pushToast('تمت المحاكاة بنجاح', 'استجابة الزر تعمل بسلاسة دون اهتزاز في التخطيط.', 'success');
    }, 900);
    timersRef.current.push(timerId);
  };

  return (
    <Layout
      showDesignNav
      headerAction={
        <Button
          size="sm"
          variant="primary"
          icon={<CrateIcon size={17} />}
          onClick={() => setIsModalOpen(true)}
        >
          معاينة الحمولة
        </Button>
      }
    >
      <PageTransition className="space-y-10">
        {/* Open horizon showcase window so Noah's Ark, clouds/stars, and 4 sea waves stay visible */}
        <section id="top" className="pt-44 sm:pt-52 md:pt-56">
          <Card variant="cream" className="max-w-2xl">
            <div className="space-y-3">
              <p className="text-xs font-semibold text-[var(--text-accent-mid)]">
                الرالي · المرحلة الأولى · دليل الهوية البصرية
              </p>
              <h1 className="font-display text-3xl font-bold leading-snug text-[var(--text-primary)] sm:text-4xl">
                ورشة الفلك — نظام التصميم
              </h1>
              <p className="text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
                صفحة مراجعة المكونات والألوان والخطوط العربية والرسوم المتحركة، مع إمكانية التبديل
                بين المشهد النهاري والمشهد الليلي بسلاسة كاملة.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button
                  variant="primary"
                  icon={<CheckIcon size={18} />}
                  onClick={() =>
                    pushToast(
                      'نظام التصميم جاهز',
                      'الألوان، الخطوط، والأيقونات الخطية متسقة في الوضعين النهاري والليلي.',
                      'success',
                    )
                  }
                >
                  اختبار التنبيه
                </Button>
                <Button
                  variant="secondary"
                  icon={<ScrollIcon size={18} />}
                  onClick={() => setIsModalOpen(true)}
                >
                  فتح نافذة الحوار
                </Button>
              </div>
            </div>
          </Card>
        </section>

        {/* Section 1: Palette & Typography */}
        <section id="palette" className="space-y-5 scroll-mt-20">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold text-[var(--color-cream)] drop-shadow-sm">
              لوحة الألوان والخطوط العربية
            </h2>
            <p className="text-sm text-[var(--color-cream)]/90">
              ألوان السماء، البحر، أخشاب الفلك، الرقاع الكريمي، ولمسات النحاس الذهبي.
            </p>
          </div>

          <Card variant="cream" className="space-y-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {PALETTE_SWATCHES.map((swatch) => (
                <div
                  key={swatch.token}
                  className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)]"
                >
                  <div
                    className="flex h-16 items-end justify-between p-2.5"
                    style={{ backgroundColor: swatch.hex }}
                  >
                    <span
                      dir="ltr"
                      className={
                        swatch.textDark
                          ? 'text-xs font-semibold tabular-nums text-[var(--color-ink)]'
                          : 'text-xs font-semibold tabular-nums text-[var(--color-cream)]'
                      }
                    >
                      {swatch.hex}
                    </span>
                  </div>
                  <div className="px-2.5 py-2">
                    <p className="text-xs font-bold text-[var(--text-primary)]">{swatch.name}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-6 border-t border-[var(--border-wood-hairline)] pt-5 md:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--text-accent-mid)]">
                  خط العناوين · Reem Kufi
                </p>
                <p className="font-display text-2xl font-bold text-[var(--text-primary)] sm:text-3xl">
                  اجمع عُدّة البناء واشدد أوتاد الفلك
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--text-accent-mid)]">
                  خط النصوص والأرقام · IBM Plex Sans Arabic
                </p>
                <p className="text-sm leading-relaxed text-[var(--text-primary)] sm:text-base">
                  رصيد الطليعة الحالي:{' '}
                  <span className="font-bold tabular-nums text-[var(--text-accent-wood)]">
                    1,450
                  </span>{' '}
                  نقطة — تسليم الطلبات يتم مباشرة عند نقطة التوزيع برقم الطلب.
                </p>
              </div>
            </div>
          </Card>
        </section>

        {/* Section 2: Custom Thin-Line SVG Icon Set */}
        <section id="icons" className="space-y-5 scroll-mt-20">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold text-[var(--color-cream)] drop-shadow-sm">
              الأيقونات الخطية المخصصة
            </h2>
            <p className="text-sm text-[var(--color-cream)]/90">
              رسوم متجهية خالصة بسُمك موحد دون أي مكتبات جاهزة أو رموز تعبيرية.
            </p>
          </div>

          <Card variant="cream">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-7">
              {ICON_SHOWCASE.map(({ name, key, Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => pushToast(`أيقونة ${name}`, `المكوّن البرمجي: ${key}`, 'info')}
                  className="flex min-h-[88px] cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-3 text-[var(--text-primary)] transition-[transform,border-color,background-color] duration-[var(--duration-fast)] hover:-translate-y-0.5 hover:border-[var(--color-brass)] hover:bg-[var(--surface-cream-muted)]"
                >
                  <Icon size={24} className="text-[var(--text-accent-wood)]" />
                  <span className="text-xs font-semibold">{name}</span>
                </button>
              ))}
            </div>
          </Card>
        </section>

        {/* Section 3: Buttons, Theme Switch, Inputs & Badges */}
        <section id="controls" className="space-y-5 scroll-mt-20">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold text-[var(--color-cream)] drop-shadow-sm">
              الأزرار، الحقول، والشارات
            </h2>
            <p className="text-sm text-[var(--color-cream)]/90">
              عناصر تفاعلية واضحة بمساحات لمس مريحة على الهاتف واستجابة فورية.
            </p>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card variant="cream" className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-4">
                <div className="space-y-0.5">
                  <h3 className="font-display text-base font-bold text-[var(--text-primary)]">
                    مبدّل السماء النهاري والليلي
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    الوضع الحالي:{' '}
                    <span className="font-semibold text-[var(--text-accent-wood)]">
                      {isNight
                        ? 'ليل النجوم والهلال (أنوار الفلك مضاءة)'
                        : 'نهار البحر الهادئ والغيوم'}
                    </span>
                  </p>
                </div>
                <SkyThemeToggle size="md" />
              </div>

              <div className="space-y-3 border-t border-[var(--border-wood-hairline)] pt-5">
                <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                  الأزرار
                </h3>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="primary"
                    icon={<PlusIcon size={17} />}
                    onClick={() =>
                      pushToast('زر نحاسي أساسي', 'يستخدم للإجراءات الرئيسية والشراء.', 'info')
                    }
                  >
                    إضافة إلى الحمولة
                  </Button>
                  <Button
                    variant="secondary"
                    icon={<BackIcon size={17} />}
                    onClick={() =>
                      pushToast('زر خشبي ثانوي', 'يستخدم للتنقل والعودة للخلف.', 'info')
                    }
                  >
                    العودة للمتجر
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => pushToast('زر بإطار هادئ', 'يستخدم للخيارات المساعدة.', 'info')}
                  >
                    التفاصيل
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => pushToast('زر شفاف', 'يستخدم للإلغاء أو التصفية.', 'info')}
                  >
                    إلغاء
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={isButtonLoading}
                    onClick={handleLoadingDemo}
                  >
                    تجربة التحميل
                  </Button>
                  <Button variant="secondary" size="sm" disabled>
                    غير متاح حالياً
                  </Button>
                </div>
              </div>

              <div className="space-y-3 border-t border-[var(--border-wood-hairline)] pt-5">
                <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                  الشارات والحالات
                </h3>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Badge tone="brass" icon={<ArkIcon size={14} />}>
                    1,200 نقطة
                  </Badge>
                  <Badge tone="success" icon={<CheckIcon size={14} />}>
                    متوفر في المخزن
                  </Badge>
                  <Badge tone="warning">كمية محدودة</Badge>
                  <Badge tone="danger">نفد المخزون</Badge>
                  <Badge tone="wood" icon={<CrateIcon size={14} />}>
                    جاهز للاستلام
                  </Badge>
                </div>
              </div>
            </Card>

            <Card variant="cream" className="space-y-5">
              <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                حقول الإدخال
              </h3>
              <Input
                label="البحث في ورشة الفلك"
                placeholder="ابحث عن حبال، أعمدة، أوتاد، مطارق..."
                value={searchValue}
                onChange={(event) => setSearchValue(event.target.value)}
                leadingIcon={<SearchIcon size={18} />}
                helperText="ابحث باسم الأداة أو تصنيف الريادة."
              />

              <Input
                label="الرمز السري للطليعة"
                type="password"
                placeholder="أدخل رمز الدخول الخاص بطليعتك"
                value={teamCode}
                onChange={(event) => setTeamCode(event.target.value)}
                leadingIcon={<LockIcon size={18} />}
              />

              <Input
                label="مثال لحالة الخطأ"
                defaultValue="كود غير صالح"
                leadingIcon={<LockIcon size={18} />}
                error="تعذر التحقق من رمز الطليعة؛ تأكد من القائد المسؤول."
              />
            </Card>
          </div>
        </section>

        {/* Section 4: Cards, Product Sample, Skeleton, Modal & Toast */}
        <section id="surfaces" className="space-y-5 scroll-mt-20">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-[var(--color-cream)] drop-shadow-sm">
                البطاقات، هيكل التحميل، والتنبيهات
              </h2>
              <p className="text-sm text-[var(--color-cream)]/90">
                بطاقة الرقاع الكريمي للمنتجات ولوحة الخشب الداكن للرصيد وملخص الحمولة.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setShowSkeleton((prev) => !prev)}>
              {showSkeleton ? 'عرض البطاقة الفعلية' : 'معاينة هيكل التحميل'}
            </Button>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {/* Adaptive Cream/Midnight Card: Sample Pioneering Item */}
            <Card variant="cream" interactive className="flex flex-col justify-between gap-5">
              {showSkeleton ? (
                <div className="space-y-4">
                  <Skeleton variant="rect" className="h-32" />
                  <Skeleton variant="text" className="w-2/3" />
                  <Skeleton variant="text" className="w-1/2" />
                  <div className="flex gap-3 pt-2">
                    <Skeleton variant="rect" className="h-11 w-28" />
                    <Skeleton variant="rect" className="h-11 flex-1" />
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-semibold text-[var(--text-accent-mid)]">
                        حبال وربط · متوفر (18)
                      </span>
                      <span className="text-base font-bold tabular-nums text-[var(--text-accent-wood)]">
                        120 نقطة
                      </span>
                    </div>

                    <div className="flex items-center gap-4 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-4">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--surface-cream-muted)] text-[var(--text-accent-wood)]">
                        <RopeIcon size={28} />
                      </div>
                      <div className="space-y-1">
                        <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                          حبل مانيلا مجدول — 20 متر
                        </h3>
                        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                          حبل ريادة متين مخصص للعقد المربعة والربط الإنشائي الثقيل.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-wood-hairline)] pt-4">
                    <div className="inline-flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-1">
                      <button
                        type="button"
                        aria-label="إنقاص الكمية"
                        onClick={() => setSampleQty((q) => Math.max(1, q - 1))}
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-cream-muted)]"
                      >
                        <MinusIcon size={16} />
                      </button>
                      <span className="min-w-[2.25rem] text-center text-sm font-bold tabular-nums text-[var(--text-primary)]">
                        {sampleQty}
                      </span>
                      <button
                        type="button"
                        aria-label="زيادة الكمية"
                        onClick={() => setSampleQty((q) => Math.min(18, q + 1))}
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-cream-muted)]"
                      >
                        <PlusIcon size={16} />
                      </button>
                    </div>

                    <Button
                      variant="primary"
                      icon={<CrateIcon size={18} />}
                      onClick={() =>
                        pushToast(
                          'أضيف إلى حمولة الفلك',
                          `حبل مانيلا مجدول × ${sampleQty} — الإجمالي ${sampleQty * 120} نقطة`,
                          'success',
                        )
                      }
                    >
                      أضف إلى حمولة الفلك
                    </Button>
                  </div>
                </>
              )}
            </Card>

            {/* Wood Panel Card: Ark Cargo & Balance Summary */}
            <Card variant="wood" className="flex flex-col justify-between gap-5">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-cream-hairline)] pb-3">
                  <div className="flex items-center gap-2.5">
                    <ArkIcon size={22} className="text-[var(--color-brass)]" />
                    <h3 className="font-display text-xl font-bold text-[var(--color-cream)]">
                      لوحة الطليعة وحمولة الفلك
                    </h3>
                  </div>
                  <span className="text-xs font-medium text-[var(--color-cream)]/80">
                    معاينة الشكل
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="rounded-[var(--radius-md)] border border-[var(--border-cream-hairline)] bg-[var(--surface-wood-inset)] p-3.5">
                    <p className="text-xs text-[var(--color-cream)]/80">الرصيد المتاح</p>
                    <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--color-brass)]">
                      1,450
                    </p>
                  </div>
                  <div className="rounded-[var(--radius-md)] border border-[var(--border-cream-hairline)] bg-[var(--surface-wood-inset)] p-3.5">
                    <p className="text-xs text-[var(--color-cream)]/80">قطع في الحمولة</p>
                    <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--color-cream)]">
                      {sampleQty}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border-cream-hairline)] pt-4">
                <Button
                  variant="primary"
                  size="sm"
                  icon={<CheckIcon size={16} />}
                  onClick={() => setIsModalOpen(true)}
                >
                  معاينة نافذة التأكيد
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    pushToast(
                      'تنبيه رصيد منخفض',
                      'مثال للتنبيهات التحذيرية أعلى شريط الآية.',
                      'warning',
                    )
                  }
                >
                  تجربة تنبيه تحذيري
                </Button>
              </div>
            </Card>
          </div>
        </section>
      </PageTransition>

      <Modal
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="معاينة نافذة تأكيد الحمولة"
        description="توضح هذه النافذة طريقة عرض الحوارات فوق مشهد الفلك دون حجب التباين."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsModalOpen(false)}>
              إغلاق
            </Button>
            <Button
              variant="primary"
              icon={<CheckIcon size={17} />}
              onClick={() => {
                setIsModalOpen(false);
                pushToast('تم التأكيد التجريبي', 'هذه معاينة تفاعلية للنافذة فقط.', 'success');
              }}
            >
              تأكيد المعاينة
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-4 py-3">
            <span className="font-semibold text-[var(--text-primary)]">
              حبل مانيلا مجدول — 20 متر
            </span>
            <span className="font-bold tabular-nums text-[var(--text-accent-wood)]">
              {sampleQty} × 120 = {sampleQty * 120} نقطة
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            يدعم مربع الحوار الإغلاق بزر الهروب (Esc) أو النقر على الخلفية، مع احترام تقليل الحركة
            تلقائياً.
          </p>
        </div>
      </Modal>

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </Layout>
  );
}
