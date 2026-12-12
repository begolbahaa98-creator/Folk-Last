import { getOrderStatusMeta } from '../orders/orderDisplay';
import type { OrderDoc, ProductDoc, SettingsDoc, TeamDoc } from '../../types/models';

export interface AdminFullExportPayload {
  exportedAt: string;
  settings: SettingsDoc;
  teams: TeamDoc[];
  products: ProductDoc[];
  stockByProductId: Record<string, number>;
  orders: OrderDoc[];
}

export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let text =
    typeof value === 'number' || typeof value === 'boolean' ? String(value) : String(value);

  // Defend against CSV/Excel formula injection on non-number cells
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function encodeCsvRows(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map((cell) => sanitizeCsvCell(cell)).join(','),
    ...rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function formatOrderItemsSummary(order: OrderDoc): string {
  return order.items.map((item) => `${item.name} × ${item.qty} (${item.lineTotal})`).join(' | ');
}

export function buildTeamsBackupCsv(teams: TeamDoc[], exportedAt: string): string {
  const headers = [
    'teamId',
    'teamName',
    'active',
    'balance',
    'missionsCompleted',
    'purchasesCompleted',
    'lastOrderAt',
    'exportedAt',
  ];

  const rows = teams.map((team) => [
    team.id,
    team.name,
    team.active ? 'مفعل' : 'معطل',
    team.balance,
    team.missionsCompleted,
    team.purchasesCompleted,
    team.lastOrderAt ?? '',
    exportedAt,
  ]);

  return encodeCsvRows(headers, rows);
}

export function buildOrdersBackupCsv(orders: OrderDoc[], exportedAt: string): string {
  const headers = [
    'orderNumber',
    'orderId',
    'teamId',
    'teamName',
    'status',
    'statusLabel',
    'total',
    'itemsCount',
    'itemsSummary',
    'createdAt',
    'updatedAt',
    'exportedAt',
  ];

  const rows = orders.map((order) => [
    order.orderNumber,
    order.id,
    order.teamId,
    order.teamName,
    order.status,
    getOrderStatusMeta(order.status).label,
    order.total,
    order.items.reduce((sum, item) => sum + item.qty, 0),
    formatOrderItemsSummary(order),
    order.createdAt,
    order.updatedAt,
    exportedAt,
  ]);

  return encodeCsvRows(headers, rows);
}

export function buildFullPaperBackupCsv(payload: AdminFullExportPayload): string {
  const headers = [
    'recordType',
    'id',
    'primaryLabel',
    'secondaryLabel',
    'status',
    'pointsOrStock',
    'details',
    'timestamp',
  ];

  const rows: unknown[][] = [];

  rows.push([
    'SETTINGS',
    'global',
    payload.settings.eventName,
    payload.settings.handoutPointText,
    payload.settings.storeOpen ? 'مفتوح' : 'مغلق',
    payload.settings.catalogVersion,
    `leaderboard=${payload.settings.leaderboardEnabled ? 'on' : 'off'}`,
    payload.exportedAt,
  ]);

  for (const team of payload.teams) {
    rows.push([
      'TEAM',
      team.id,
      team.name,
      `مهام:${team.missionsCompleted} / مشتريات:${team.purchasesCompleted}`,
      team.active ? 'مفعل' : 'معطل',
      team.balance,
      'رصيد حالي بالنقاط',
      team.lastOrderAt ?? payload.exportedAt,
    ]);
  }

  for (const product of payload.products) {
    const stock = payload.stockByProductId[product.id] ?? 0;
    rows.push([
      'PRODUCT',
      product.id,
      product.name,
      product.category,
      product.active ? 'متاح' : 'مخفي',
      stock,
      `السعر:${product.price} | الحد:${product.maxPerOrder}`,
      product.updatedAt,
    ]);
  }

  for (const order of payload.orders) {
    rows.push([
      'ORDER',
      order.id,
      order.orderNumber,
      order.teamName,
      getOrderStatusMeta(order.status).label,
      order.total,
      formatOrderItemsSummary(order),
      order.createdAt,
    ]);
  }

  return encodeCsvRows(headers, rows);
}

export function parseBackupCsvRows(csvText: string): string[][] {
  const input = csvText.replace(/^\uFEFF/, '');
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
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  return rows;
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
