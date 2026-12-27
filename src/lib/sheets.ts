export interface SheetTab {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  tabs: SheetTab[];
}

export type MappingField =
  | 'cropType'
  | 'variety'
  | 'color'
  | 'itemType'
  | 'category'
  | 'vendor'
  | 'packLabel'
  | 'seedsPerPack'
  | 'quantity'
  | 'price'
  | 'shipping'
  | 'seasonYear'
  | 'orderDate'
  | 'germPct'
  | 'daysToSprout'
  | 'daysToBloom'
  | 'notes';

export type ColumnMapping = Partial<Record<MappingField, number>>;

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Full Google Sheets URL
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch) return urlMatch[1];
  // Direct spreadsheet ID
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export class SheetsAuthError extends Error {
  constructor(message = 'Your Google Sheets session expired. Please reconnect your Google account.') {
    super(message);
    this.name = 'SheetsAuthError';
  }
}

export async function fetchSpreadsheetMeta(
  spreadsheetId: string,
  accessToken: string
): Promise<SpreadsheetMeta> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=properties.title,sheets(properties(sheetId,title,gridProperties))`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401 || res.status === 403) {
    throw new SheetsAuthError(
      res.status === 401
        ? 'Your Google Sheets session expired. Please click Reconnect Google Sheets.'
        : 'Access denied to this spreadsheet. Make sure your signed-in Google account has view access.'
    );
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      res.status === 404
        ? 'Spreadsheet not found. Double-check the URL or spreadsheet ID.'
        : `Could not read spreadsheet metadata (${res.status}): ${body.slice(0, 140)}`
    );
  }

  const data = await res.json();
  const tabs: SheetTab[] = (data.sheets || []).map((s: any) => ({
    sheetId: s.properties?.sheetId ?? 0,
    title: s.properties?.title ?? 'Untitled',
    rowCount: s.properties?.gridProperties?.rowCount ?? 0,
    columnCount: s.properties?.gridProperties?.columnCount ?? 0,
  }));

  return {
    spreadsheetId,
    title: data.properties?.title ?? 'Untitled Spreadsheet',
    tabs,
  };
}

export async function fetchSheetValues(
  spreadsheetId: string,
  sheetTitle: string,
  accessToken: string
): Promise<string[][]> {
  const safeTitle = sheetTitle.replace(/'/g, "''");
  const range = `'${safeTitle}'!A1:Z1000`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401 || res.status === 403) {
    throw new SheetsAuthError(
      res.status === 401
        ? 'Your Google Sheets session expired. Please reconnect your Google account.'
        : 'Permission denied reading this sheet tab.'
    );
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch sheet rows (${res.status}).`);
  }

  const data = await res.json();
  const values: string[][] = Array.isArray(data.values)
    ? data.values.map((row: unknown[]) => (Array.isArray(row) ? row.map((c) => String(c ?? '').trim()) : []))
    : [];
  return values;
}

export function guessColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const patterns: [MappingField, RegExp][] = [
    ['cropType', /\b(crop|flower|plant\s*type|^type$|species|kind)\b/i],
    ['color', /\b(color|colour|shade|hue)\b/i],
    ['itemType', /\b(item\s*type|material|product\s*type|seed\s*or\s*plug)\b/i],
    ['variety', /\b(variety|cultivar|series|sub\s*variety|seed\s*name|item|^name$)\b/i],
    ['category', /\b(category|group|class|habit)\b/i],
    ['vendor', /vendor|supplier|company|source|store|from|brand/i],
    ['packLabel', /pack\s*size|packet|unit\s*size|tray\s*type|bulb\s*size|caliber|grade|\bsize\b|\bform\b|\bstage\b/i],
    ['seedsPerPack', /(?:seeds?|units?|plugs?|bulbs?|corms?|tubers?|roots?)\s*(?:per|\/)\s*(?:pack|pkt|tray|bag|box|case)|per\s*(?:pkt|tray|bag|pack)|tray\s*size|cell\s*size|seed\s*count|pack\s*count|#\s*(?:seeds?|units?|plugs?|bulbs?|corms?|tubers?)|\bcount\b/i],
    ['quantity', /^qty$|^quantity$|packs?|trays?|bags?|boxes?|cases?|ordered|num\s*packs/i],
    ['price', /unit\s*price|pack\s*price|tray\s*price|price\s*each|each\s*price|unit\s*cost|cost\s*(?:per|\/)\s*(?:tray|bag|pack|unit|ea)|^price$|^cost$|amount|total/i],
    ['shipping', /ship/i],
    ['seasonYear', /season|year|^yr$/i],
    ['orderDate', /order\s*date|^date$|purchased/i],
    ['germPct', /germ|germination/i],
    ['daysToSprout', /sprout|emerg/i],
    ['daysToBloom', /bloom|harvest|maturity|dtm/i],
    ['notes', /note|comment|memo/i],
  ];

  headers.forEach((header, idx) => {
    const clean = header.trim();
    if (!clean) return;
    for (const [field, regex] of patterns) {
      if (mapping[field] === undefined && regex.test(clean)) {
        mapping[field] = idx;
        break;
      }
    }
  });

  return mapping;
}

export function detectHeaderRowIndex(rows: string[][]): number {
  const maxCheck = Math.min(8, rows.length);
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < maxCheck; i++) {
    const row = rows[i] || [];
    const nonEmpty = row.filter((c) => c.trim().length > 0).length;
    const textScore = row.filter((c) => /[a-zA-Z]/.test(c)).length;
    const guessMatches = Object.keys(guessColumnMapping(row)).length * 3;
    const score = nonEmpty + textScore + guessMatches;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}
