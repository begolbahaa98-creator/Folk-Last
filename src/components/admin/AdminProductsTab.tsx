import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  adminBulkImportProducts,
  adminSetProductActive,
  adminUpsertProduct,
  formatAdminCallableError,
  PRODUCT_IMAGE_KEY_OPTIONS,
} from '../../features/admin/adminClient';
import {
  parseProductsCsv,
  SAMPLE_PRODUCTS_CSV,
  type CsvParseResult,
} from '../../features/admin/csvProducts';
import { PRODUCT_CATEGORIES } from '../../features/store/categories';
import type { ProductCategory, ProductDoc } from '../../types/firestore';
import {
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  UploadIcon,
} from '../icons';
import { ProductIllustration } from '../illustrations/ProductIllustration';
import { Badge, Button, Card, Input, Modal } from '../ui';

export interface AdminProductsTabProps {
  products: ProductDoc[];
  stockByProductId: Record<string, number>;
  onRefreshCatalog: () => Promise<void>;
  onProductActiveChanged: (productId: string, active: boolean) => void;
  onNotify: (message: string, tone: 'success' | 'error' | 'info') => void;
}

interface ProductFormState {
  productId?: string;
  name: string;
  description: string;
  category: ProductCategory;
  price: string;
  maxPerOrder: string;
  stock: string;
  sortOrder: string;
  active: boolean;
  imageKey: string;
  imageUrl: string;
}

const DEFAULT_FORM: ProductFormState = {
  name: '',
  description: '',
  category: 'ropes',
  price: '30',
  maxPerOrder: '3',
  stock: '15',
  sortOrder: '100',
  active: true,
  imageKey: 'rope-coiled',
  imageUrl: '',
};

export function AdminProductsTab({
  products,
  stockByProductId,
  onRefreshCatalog,
  onProductActiveChanged,
  onNotify,
}: AdminProductsTabProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Add/Edit Product Modal
  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState<ProductFormState>(DEFAULT_FORM);
  const [savingProduct, setSavingProduct] = useState(false);

  // CSV Bulk Import Modal
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
    });
  }, [products, selectedCategory, searchTerm]);

  const csvPreview: CsvParseResult | null = useMemo(() => {
    if (!csvText.trim()) return null;
    return parseProductsCsv(csvText);
  }, [csvText]);

  const openCreateModal = () => {
    setFormState(DEFAULT_FORM);
    setFormOpen(true);
  };

  const openEditModal = (product: ProductDoc) => {
    setFormState({
      productId: product.id,
      name: product.name,
      description: product.description ?? '',
      category: product.category,
      price: String(product.price),
      maxPerOrder: String(product.maxPerOrder),
      stock: String(stockByProductId[product.id] ?? 0),
      sortOrder: String(product.sortOrder ?? 100),
      active: product.active,
      imageKey: product.imageKey || 'default',
      imageUrl: product.imageUrl ?? '',
    });
    setFormOpen(true);
  };

  const handleSaveProduct = async (event: FormEvent) => {
    event.preventDefault();
    const price = Number(formState.price);
    const maxPerOrder = Number(formState.maxPerOrder);
    const stock = Number(formState.stock);
    const sortOrder = Number(formState.sortOrder);

    if (formState.name.trim().length < 2) {
      onNotify('اسم المستلزم يجب أن لا يقل عن حرفين.', 'error');
      return;
    }
    if (!Number.isInteger(price) || price < 1) {
      onNotify('السعر يجب أن يكون عدداً صحيحاً موجباً.', 'error');
      return;
    }
    if (!Number.isInteger(maxPerOrder) || maxPerOrder < 1) {
      onNotify('الحد الأقصى للطلب يجب أن يكون 1 على الأقل.', 'error');
      return;
    }
    if (!Number.isInteger(stock) || stock < 0) {
      onNotify('المخزون يجب أن يكون عدداً صحيحاً غير سالب.', 'error');
      return;
    }

    const trimmedUrl = formState.imageUrl.trim();
    if (trimmedUrl && !trimmedUrl.startsWith('https://')) {
      onNotify('رابط الصورة الاختياري يجب أن يبدأ بـ https://', 'error');
      return;
    }

    setSavingProduct(true);
    try {
      await adminUpsertProduct({
        productId: formState.productId,
        name: formState.name.trim(),
        description: formState.description.trim(),
        category: formState.category,
        price,
        maxPerOrder,
        stock,
        active: formState.active,
        sortOrder: Number.isInteger(sortOrder) && sortOrder >= 0 ? sortOrder : 100,
        imageKey: formState.imageKey || 'default',
        imageUrl: trimmedUrl ? trimmedUrl : null,
      });

      await onRefreshCatalog();
      setFormOpen(false);
      onNotify(
        formState.productId ? 'تم تحديث بيانات المستلزم والمخزون.' : 'تمت إضافة المستلزم للكتالوج.',
        'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر حفظ المستلزم.'), 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleProductActive = async (product: ProductDoc) => {
    setTogglingId(product.id);
    try {
      const res = await adminSetProductActive(product.id, !product.active);
      onProductActiveChanged(product.id, res.active);
      onNotify(
        res.active ? `تم إظهار «${product.name}» في المتجر.` : `تم إخفاء «${product.name}».`,
        'success',
      );
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'تعذر تغيير حالة ظهور الصنف.'), 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleCsvFileSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      onNotify('حجم ملف CSV كبير جداً (الحد الأقصى 512 كيلوبايت).', 'error');
      return;
    }
    const content = await file.text();
    setCsvText(content);
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([`\uFEFF${SAMPLE_PRODUCTS_CSV}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'al-rally-products-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleCommitCsvImport = async () => {
    if (!csvPreview || csvPreview.validProducts.length === 0) {
      onNotify('لا توجد صفوف صالحة للاستيراد.', 'error');
      return;
    }

    setImportingCsv(true);
    try {
      const res = await adminBulkImportProducts(csvPreview.validProducts);
      await onRefreshCatalog();
      setCsvOpen(false);
      setCsvText('');
      onNotify(`تم استيراد ${res.importedCount} مستلزم بنجاح إلى الكتالوج.`, 'success');
    } catch (err) {
      onNotify(formatAdminCallableError(err, 'فشل استيراد ملف CSV.'), 'error');
    } finally {
      setImportingCsv(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="min-w-[200px] flex-1 sm:max-w-xs">
            <Input
              placeholder="بحث في الكتالوج..."
              leadingIcon={<SearchIcon size={16} />}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <select
            aria-label="تصفية حسب الفئة"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3 text-sm font-medium text-[var(--text-primary)]"
          >
            <option value="all">كل الفئات</option>
            {PRODUCT_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            icon={<RefreshIcon size={15} />}
            onClick={() => void onRefreshCatalog()}
          >
            تحديث
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<UploadIcon size={15} />}
            onClick={() => setCsvOpen(true)}
          >
            استيراد CSV
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<PlusIcon size={16} />}
            onClick={openCreateModal}
          >
            إضافة مستلزم
          </Button>
        </div>
      </div>

      {/* Product Grid */}
      {filteredProducts.length === 0 ? (
        <Card variant="cream" className="py-10 text-center text-sm text-[var(--text-secondary)]">
          لا توجد مستلزمات مطابقة حالياً. يمكنك إضافة مستلزم أو استيراد قائمة CSV.
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredProducts.map((product) => {
            const stock = stockByProductId[product.id] ?? 0;
            return (
              <Card
                key={product.id}
                variant="cream"
                className="flex items-start justify-between gap-3"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-1.5">
                    <ProductIllustration
                      imageKey={product.imageKey}
                      imageUrl={product.imageUrl}
                      alt={product.name}
                      className="h-full w-full"
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate font-display text-base font-bold text-[var(--text-primary)]">
                        {product.name}
                      </h3>
                      <Badge tone={product.active ? 'success' : 'neutral'}>
                        {product.active ? 'ظاهر' : 'مخفي'}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                      <span className="font-bold text-[var(--color-brass)]">
                        {product.price.toLocaleString('en-US')} نقطة
                      </span>
                      <span
                        className={
                          stock === 0
                            ? 'font-bold text-[var(--color-danger)]'
                            : stock <= 3
                              ? 'font-bold text-[var(--color-warning)]'
                              : 'text-[var(--text-secondary)]'
                        }
                      >
                        المخزون: {stock}
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        الحد للطلب: {product.maxPerOrder}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <Button
                        variant="outline"
                        size="sm"
                        icon={<EditIcon size={14} />}
                        onClick={() => openEditModal(product)}
                      >
                        تعديل
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={togglingId === product.id}
                        icon={product.active ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
                        onClick={() => void handleToggleProductActive(product)}
                      >
                        {product.active ? 'إخفاء' : 'إظهار'}
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Add / Edit Product Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={formState.productId ? 'تعديل مستلزم بالكتالوج' : 'إضافة مستلزم جديد'}
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setFormOpen(false)}>
              إلغاء
            </Button>
            <Button
              type="submit"
              form="product-upsert-form"
              variant="primary"
              size="sm"
              loading={savingProduct}
            >
              {formState.productId ? 'حفظ التعديلات' : 'إضافة للكتالوج'}
            </Button>
          </>
        }
      >
        <form
          id="product-upsert-form"
          onSubmit={(e) => void handleSaveProduct(e)}
          className="space-y-4"
        >
          <div className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card)] p-1">
              <ProductIllustration
                imageKey={formState.imageKey}
                imageUrl={formState.imageUrl.trim() || null}
                alt={formState.name || 'صورة المستلزم'}
                className="h-full w-full"
              />
            </div>
            <div className="flex-1">
              <label
                htmlFor="product-image-key"
                className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
              >
                شكل الرسمة الكشفية
              </label>
              <select
                id="product-image-key"
                value={formState.imageKey}
                onChange={(e) => setFormState((s) => ({ ...s, imageKey: e.target.value }))}
                className="min-h-[40px] w-full rounded-[var(--radius-sm)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card)] px-2.5 text-sm text-[var(--text-primary)]"
              >
                {PRODUCT_IMAGE_KEY_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="اسم المستلزم"
              value={formState.name}
              onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
              maxLength={100}
              required
            />

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="product-category-select"
                className="text-sm font-semibold text-[var(--text-primary)]"
              >
                الفئة
              </label>
              <select
                id="product-category-select"
                value={formState.category}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, category: e.target.value as ProductCategory }))
                }
                className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3 text-sm text-[var(--text-primary)]"
              >
                {PRODUCT_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Input
            label="وصف مختصر"
            value={formState.description}
            onChange={(e) => setFormState((s) => ({ ...s, description: e.target.value }))}
            maxLength={500}
          />

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Input
              label="السعر (نقطة)"
              type="number"
              min={1}
              value={formState.price}
              onChange={(e) => setFormState((s) => ({ ...s, price: e.target.value }))}
              dir="ltr"
              className="tabular-nums"
              required
            />
            <Input
              label="المخزون"
              type="number"
              min={0}
              value={formState.stock}
              onChange={(e) => setFormState((s) => ({ ...s, stock: e.target.value }))}
              dir="ltr"
              className="tabular-nums"
              required
            />
            <Input
              label="الحد لكل طلب"
              type="number"
              min={1}
              max={500}
              value={formState.maxPerOrder}
              onChange={(e) => setFormState((s) => ({ ...s, maxPerOrder: e.target.value }))}
              dir="ltr"
              className="tabular-nums"
              required
            />
            <Input
              label="الترتيب"
              type="number"
              min={0}
              value={formState.sortOrder}
              onChange={(e) => setFormState((s) => ({ ...s, sortOrder: e.target.value }))}
              dir="ltr"
              className="tabular-nums"
            />
          </div>

          <Input
            label="رابط صورة خارجي (اختياري HTTPS فقط)"
            placeholder="https://..."
            value={formState.imageUrl}
            onChange={(e) => setFormState((s) => ({ ...s, imageUrl: e.target.value }))}
            dir="ltr"
          />

          <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)]">
            <span>إظهار المستلزم للفرق في المتجر</span>
            <input
              type="checkbox"
              checked={formState.active}
              onChange={(e) => setFormState((s) => ({ ...s, active: e.target.checked }))}
              className="h-5 w-5 accent-[var(--color-brass)]"
            />
          </label>
        </form>
      </Modal>

      {/* CSV Bulk Import Modal */}
      <Modal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        title="استيراد مستلزمات من ملف CSV"
        description="أعمدة مدعومة: name, description, category, price, stock, maxPerOrder, active, sortOrder, imageKey (حتى 50 صنفاً بالدفعة)."
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setCsvOpen(false)}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={importingCsv}
              disabled={!csvPreview || csvPreview.validProducts.length === 0}
              onClick={() => void handleCommitCsvImport()}
            >
              استيراد ({csvPreview?.validProducts.length ?? 0}) صنف
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              ref={csvFileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleCsvFileSelect(e)}
              className="hidden"
            />
            <Button
              variant="secondary"
              size="sm"
              icon={<UploadIcon size={15} />}
              onClick={() => csvFileInputRef.current?.click()}
            >
              اختيار ملف CSV
            </Button>
            <Button variant="outline" size="sm" onClick={handleDownloadSampleCsv}>
              تنزيل ملف نموذج جاهز
            </Button>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="csv-raw-textarea"
              className="text-xs font-semibold text-[var(--text-secondary)]"
            >
              أو الصق محتوى CSV مباشرة هنا:
            </label>
            <textarea
              id="csv-raw-textarea"
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              dir="ltr"
              placeholder={SAMPLE_PRODUCTS_CSV}
              className="w-full rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-3 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--color-brass)] focus:outline-none"
            />
          </div>

          {csvPreview && (
            <div className="space-y-3">
              {csvPreview.errors.length > 0 && (
                <div className="space-y-1 rounded-[var(--radius-md)] border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs text-[var(--color-danger)]">
                  <p className="font-bold">ملاحظات وأخطاء في الملف ({csvPreview.errors.length}):</p>
                  <ul className="list-disc space-y-0.5 ps-4">
                    {csvPreview.errors.slice(0, 8).map((err, idx) => (
                      <li key={`${err.rowNumber}-${idx}`}>
                        صف {err.rowNumber}: {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {csvPreview.validProducts.length > 0 && (
                <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-card-alt)] p-3">
                  <p className="text-xs font-bold text-[var(--color-success)]">
                    أصناف جاهزة للاستيراد ({csvPreview.validProducts.length}):
                  </p>
                  <div className="max-h-44 overflow-y-auto">
                    <ul className="divide-y divide-[var(--border-wood-hairline)] text-xs">
                      {csvPreview.validProducts.map((item, idx) => (
                        <li
                          key={`${item.name}-${idx}`}
                          className="flex items-center justify-between gap-2 py-1.5"
                        >
                          <span className="font-semibold text-[var(--text-primary)]">
                            {item.name}{' '}
                            <span className="text-[var(--text-secondary)]">({item.category})</span>
                          </span>
                          <span className="tabular-nums text-[var(--color-brass)]">
                            {item.price} نقطة · مخزون {item.stock ?? 0}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
