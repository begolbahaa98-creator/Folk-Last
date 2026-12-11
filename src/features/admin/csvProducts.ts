import { sanitizeImageUrl } from '../../lib/safeUrl';
import type { ProductCategory } from '../../types/firestore';
import type { BulkImportProductPayload } from './adminClient';

export interface CsvParseResult {
  validProducts: BulkImportProductPayload[];
  errors: Array<{ rowNumber: number; message: string }>;
}

const VALID_CATEGORIES = new Set<ProductCategory>(['ropes', 'poles', 'tools', 'hardware', 'other']);

const CATEGORY_ALIASES: Record<string, ProductCategory> = {
  ropes: 'ropes',
  rope: 'ropes',
  حبال: 'ropes',
  'الحبال والعقد': 'ropes',
  poles: 'poles',
  pole: 'poles',
  wood: 'poles',
  أخشاب: 'poles',
  'الأخشاب والأوتاد': 'poles',
  tools: 'tools',
  tool: 'tools',
  أدوات: 'tools',
  'الأدوات اليدوية': 'tools',
  hardware: 'hardware',
  nails: 'hardware',
  مسامير: 'hardware',
  'المسامير واللوازم': 'hardware',
  other: 'other',
  أخرى: 'other',
  'مستلزمات أخرى': 'other',
};

const DEFAULT_IMAGE_KEY_BY_CATEGORY: Record<ProductCategory, string> = {
  ropes: 'rope-coiled',
  poles: 'pole-long',
  tools: 'hammer-carpenter',
  hardware: 'nails-box',
  other: 'compass-nav',
};

function parseCsvMatrix(rawCsv: string): string[][] {
  const input = rawCsv.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }

  return rows;
}

function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function parseCategory(raw: string): ProductCategory | null {
  const direct = raw.trim().toLowerCase() as ProductCategory;
  if (VALID_CATEGORIES.has(direct)) return direct;
  const alias = CATEGORY_ALIASES[raw.trim()] ?? CATEGORY_ALIASES[raw.trim().toLowerCase()];
  return alias ?? null;
}

function parseBooleanCell(raw: string | undefined, defaultValue: boolean): boolean {
  if (!raw || !raw.trim()) return defaultValue;
  const norm = raw.trim().toLowerCase();
  if (['false', '0', 'no', 'لا', 'مخفي'].includes(norm)) return false;
  if (['true', '1', 'yes', 'نعم', 'متاح'].includes(norm)) return true;
  return defaultValue;
}

export function parseProductsCsv(rawCsv: string): CsvParseResult {
  const matrix = parseCsvMatrix(rawCsv);
  if (matrix.length < 2) {
    return {
      validProducts: [],
      errors: [{ rowNumber: 1, message: 'الملف فارغ أو لا يحتوي على صفوف بيانات بعد العناوين.' }],
    };
  }

  const headers = matrix[0].map(normalizeHeader);
  const colIndex = (candidates: string[]): number => {
    for (const candidate of candidates) {
      const idx = headers.indexOf(normalizeHeader(candidate));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const nameIdx = colIndex(['name', 'title', 'الاسم', 'اسمالمستلزم']);
  const descIdx = colIndex(['description', 'desc', 'الوصف']);
  const catIdx = colIndex(['category', 'cat', 'التصنيف', 'القسم']);
  const priceIdx = colIndex(['price', 'credits', 'السعر', 'النقاط']);
  const maxIdx = colIndex(['maxPerOrder', 'max_per_order', 'limit', 'الحدالأقصى', 'الحد']);
  const stockIdx = colIndex(['stock', 'quantity', 'qty', 'المخزون', 'الكمية']);
  const activeIdx = colIndex(['active', 'enabled', 'متاح', 'مفعل']);
  const sortIdx = colIndex(['sortOrder', 'sort_order', 'order', 'الترتيب']);
  const imageKeyIdx = colIndex(['imageKey', 'image_key', 'icon', 'مفتاحالصورة']);
  const imageUrlIdx = colIndex(['imageUrl', 'image_url', 'رابطالصورة']);

  if (nameIdx === -1 || catIdx === -1 || priceIdx === -1) {
    return {
      validProducts: [],
      errors: [
        {
          rowNumber: 1,
          message:
            'الأعمدة الأساسية المطلوبة هي: name (أو الاسم), category (أو التصنيف), price (أو السعر).',
        },
      ],
    };
  }

  const validProducts: BulkImportProductPayload[] = [];
  const errors: Array<{ rowNumber: number; message: string }> = [];

  const dataRows = matrix.slice(1);
  if (dataRows.length > 50) {
    errors.push({
      rowNumber: 1,
      message: `الحد الأقصى للاستيراد في الدفعة الواحدة هو 50 صنفاً (الملف يحتوي على ${dataRows.length}).`,
    });
    return { validProducts: [], errors };
  }

  for (let i = 0; i < dataRows.length; i += 1) {
    const rowNumber = i + 2;
    const cells = dataRows[i];

    const name = (cells[nameIdx] ?? '').trim();
    if (name.length < 2 || name.length > 100) {
      errors.push({ rowNumber, message: 'اسم الصنف يجب أن يكون بين حرفين و100 حرف.' });
      continue;
    }

    const category = parseCategory(cells[catIdx] ?? '');
    if (!category) {
      errors.push({
        rowNumber,
        message: `تصنيف غير معروف: "${cells[catIdx] ?? ''}". المسموح: ropes, poles, tools, hardware, other.`,
      });
      continue;
    }

    const price = Number(cells[priceIdx] ?? '');
    if (!Number.isInteger(price) || price < 1 || price > 1_000_000) {
      errors.push({ rowNumber, message: 'السعر يجب أن يكون عدداً صحيحاً موجباً.' });
      continue;
    }

    const rawMax = maxIdx !== -1 && cells[maxIdx] ? Number(cells[maxIdx]) : 5;
    if (!Number.isInteger(rawMax) || rawMax < 1 || rawMax > 500) {
      errors.push({ rowNumber, message: 'الحد الأقصى للطلب يجب أن يكون بين 1 و500.' });
      continue;
    }

    const rawStock = stockIdx !== -1 && cells[stockIdx] ? Number(cells[stockIdx]) : 0;
    if (!Number.isInteger(rawStock) || rawStock < 0 || rawStock > 1_000_000) {
      errors.push({ rowNumber, message: 'المخزون يجب أن يكون عدداً صحيحاً غير سالب.' });
      continue;
    }

    const rawSort = sortIdx !== -1 && cells[sortIdx] ? Number(cells[sortIdx]) : 100 + i;
    const sortOrder =
      Number.isInteger(rawSort) && rawSort >= 0 && rawSort <= 10_000 ? rawSort : 100 + i;

    const description = descIdx !== -1 ? (cells[descIdx] ?? '').trim().slice(0, 500) : '';
    const active = parseBooleanCell(activeIdx !== -1 ? cells[activeIdx] : undefined, true);
    const imageKey =
      imageKeyIdx !== -1 && cells[imageKeyIdx]?.trim()
        ? cells[imageKeyIdx].trim().slice(0, 64)
        : DEFAULT_IMAGE_KEY_BY_CATEGORY[category];

    const rawImgUrl = imageUrlIdx !== -1 ? (cells[imageUrlIdx] ?? '').trim() : '';
    let imageUrl: string | null = null;
    if (rawImgUrl) {
      const safeUrl = sanitizeImageUrl(rawImgUrl);
      if (!safeUrl || !safeUrl.startsWith('https://')) {
        errors.push({
          rowNumber,
          message: 'رابط الصورة غير صالح (يجب أن يبدأ بـ https://).',
        });
        continue;
      }
      imageUrl = safeUrl;
    }

    validProducts.push({
      name,
      description,
      category,
      price,
      maxPerOrder: rawMax,
      stock: rawStock,
      active,
      sortOrder,
      imageKey,
      imageUrl,
    });
  }

  return { validProducts, errors };
}

export const SAMPLE_PRODUCTS_CSV = [
  'name,description,category,price,stock,maxPerOrder,active,sortOrder,imageKey',
  'حبل قنب مانيلا 15م,حبل متين للجسور والربطات الكشفية,ropes,55,20,3,true,10,rope-coiled',
  'سارية خشبية 3م,سارية زان متينة للبرج الكشفي,poles,80,15,4,true,20,pole-long',
  'مطرقة نجارة متينة,مطرقة بمقبض خشبي مريح,tools,70,12,2,true,30,hammer-carpenter',
  'علبة مسامير 100 قطعة,مسامير صلب مجلفنة,hardware,30,30,5,true,40,nails-box',
].join('\n');
