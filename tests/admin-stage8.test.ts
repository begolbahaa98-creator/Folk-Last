import { describe, expect, it } from 'vitest';
import { BulkImportProductsSchema, UpdateTeamNameSchema } from '../functions/src/lib/validators';
import { getAuditActionLabel } from '../src/features/admin/adminClient';
import { parseProductsCsv, SAMPLE_PRODUCTS_CSV } from '../src/features/admin/csvProducts';

describe('Stage 8: Organizer Control Center utilities & validators', () => {
  it('parses the sample CSV template cleanly with zero errors', () => {
    const result = parseProductsCsv(SAMPLE_PRODUCTS_CSV);
    expect(result.errors).toHaveLength(0);
    expect(result.validProducts).toHaveLength(4);
    expect(result.validProducts[0]).toMatchObject({
      name: 'حبل قنب مانيلا 15م',
      category: 'ropes',
      price: 55,
      stock: 20,
      maxPerOrder: 3,
      active: true,
      sortOrder: 10,
      imageKey: 'rope-coiled',
      imageUrl: null,
    });
  });

  it('supports Arabic headers, UTF-8 BOM, quoted commas, and rejects unsafe imageUrl schemes', () => {
    const csv = [
      '\uFEFFالاسم,الوصف,التصنيف,السعر,المخزون,الحد,متاح,رابطالصورة',
      '"حبل مقوى, 20م",حبل للبرج الكشفي,حبال,65,12,2,نعم,https://example.com/rope.png',
      'صنف خطير,وصف,tools,20,5,1,true,javascript:alert(1)',
      'صنف مجاني,سعر غير صالح,أخرى,0,5,1,true,',
    ].join('\n');

    const result = parseProductsCsv(csv);
    expect(result.validProducts).toHaveLength(1);
    expect(result.validProducts[0]).toMatchObject({
      name: 'حبل مقوى, 20م',
      category: 'ropes',
      price: 65,
      stock: 12,
      maxPerOrder: 2,
      active: true,
      imageUrl: 'https://example.com/rope.png',
    });
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]?.rowNumber).toBe(3);
    expect(result.errors[1]?.rowNumber).toBe(4);
  });

  it('rejects CSV batches larger than 50 rows', () => {
    const rows = ['name,category,price'];
    for (let i = 0; i < 51; i += 1) {
      rows.push(`صنف ${i},tools,10`);
    }
    const result = parseProductsCsv(rows.join('\n'));
    expect(result.validProducts).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('validates UpdateTeamNameSchema and BulkImportProductsSchema strictly', () => {
    expect(
      UpdateTeamNameSchema.safeParse({
        teamId: 'team-1',
        name: 'طليعة العقاب',
      }).success,
    ).toBe(true);

    expect(
      UpdateTeamNameSchema.safeParse({
        teamId: 'team-1',
        name: 'طليعة العقاب',
        balance: 999,
      }).success,
    ).toBe(false);

    expect(
      BulkImportProductsSchema.safeParse({
        products: [
          {
            name: 'مطرقة خشبية',
            description: '',
            category: 'tools',
            price: 45,
            maxPerOrder: 2,
            stock: 8,
            active: true,
            sortOrder: 10,
            imageKey: 'hammer-carpenter',
          },
        ],
      }).success,
    ).toBe(true);

    expect(BulkImportProductsSchema.safeParse({ products: [] }).success).toBe(false);
  });

  it('translates all admin audit actions into Arabic labels', () => {
    expect(getAuditActionLabel('createTeam')).toBe('إنشاء فريق جديد');
    expect(getAuditActionLabel('updateTeamName')).toBe('تعديل اسم فريق');
    expect(getAuditActionLabel('bulkImportProducts')).toBe('استيراد جماعي من CSV');
    expect(getAuditActionLabel('cancelOrder')).toBe('إلغاء طلب واسترداد النقاط');
  });
});
