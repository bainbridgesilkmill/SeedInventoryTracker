export function formatCurrency(cents: number): string {
  const dollars = (Number.isFinite(cents) ? cents : 0) / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

export function formatCostPerSeed(costPerSeedCents: number): string {
  if (!Number.isFinite(costPerSeedCents) || costPerSeedCents <= 0) return '—';
  const dollars = costPerSeedCents / 100;
  if (dollars < 0.01) {
    return `$${dollars.toFixed(4)}`;
  }
  if (dollars < 0.1) {
    return `$${dollars.toFixed(3)}`;
  }
  return `$${dollars.toFixed(2)}`;
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);
}

export function parseDollarsToCents(input: string): number {
  const cleaned = input.replace(/[^0-9.-]/g, '').trim();
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function parsePositiveInt(input: string, fallback = 0): number {
  const cleaned = input.replace(/[^0-9.-]/g, '').trim();
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function clampString(val: string, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

export function createDocId(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'rec';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${safePrefix}_${rand}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDaysBetween(startIso: string, endIso: string): number {
  if (!startIso || !endIso) return 0;
  const start = new Date(`${startIso}T00:00:00`);
  const end = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const diff = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

export function computeLotStatus(
  leftoverSeeds: number,
  originalSeeds: number,
  viabilityYear: number,
  currentYear: number
): 'active' | 'low' | 'expiring' | 'expired' | 'empty' {
  if (leftoverSeeds <= 0) return 'empty';
  if (viabilityYear < currentYear) return 'expired';
  if (viabilityYear === currentYear) return 'expiring';
  if (originalSeeds > 0 && leftoverSeeds <= Math.max(25, Math.round(originalSeeds * 0.2))) {
    return 'low';
  }
  return 'active';
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function extractSeedCountFromPackLabel(label: string): number | null {
  const text = label.trim().toLowerCase();
  if (!text) return null;
  const match = text.match(/(\d[\d,]*)\s*(?:seeds?|sds?|ct|count|pellet(?:s|ed)?|pkts?)?\b/);
  if (!match) return null;
  // Avoid interpreting "1/4 oz" as 1 seed
  if (/\boz\b|\bgram|\bg\b|\blb\b/.test(text) && !/seed|sd|ct/.test(text)) {
    return null;
  }
  const n = Number.parseInt(match[1].replace(/,/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const CROP_CATEGORIES = [
  'Cut Flower — Annual',
  'Cut Flower — Perennial',
  'Cut Flower — Biennial',
  'Foliage & Filler',
  'Dried Flower',
  'Herb',
  'Vegetable Start',
  'Bedding Plant',
  'Other',
];

export const DEFAULT_VIABILITY_BY_CATEGORY: Record<string, number> = {
  'Cut Flower — Annual': 3,
  'Cut Flower — Perennial': 2,
  'Cut Flower — Biennial': 2,
  'Foliage & Filler': 3,
  'Dried Flower': 3,
  'Herb': 2,
  'Vegetable Start': 3,
  'Bedding Plant': 3,
  'Other': 2,
};

export function formatVarietyLabel(v: { cropType?: string; name: string; color?: string } | undefined | null): string {
  if (!v) return 'Unknown Variety';
  const parts: string[] = [];
  const crop = (v.cropType || '').trim();
  const name = (v.name || '').trim();
  const color = (v.color || '').trim();
  if (crop && crop.toLowerCase() !== name.toLowerCase()) parts.push(crop);
  if (name) parts.push(name);
  if (color && color.toLowerCase() !== name.toLowerCase()) parts.push(color);
  return parts.join(' · ') || 'Unnamed Variety';
}

export const ITEM_TYPES: {
  value: 'seed' | 'plug' | 'bulb' | 'corm' | 'tuber' | 'root' | 'plant';
  label: string;
  plural: string;
  unit: string;
  unitPlural: string;
  isSeed: boolean;
}[] = [
  { value: 'seed', label: 'Seed', plural: 'Seeds', unit: 'seed', unitPlural: 'seeds', isSeed: true },
  { value: 'plug', label: 'Plug', plural: 'Plugs', unit: 'plug', unitPlural: 'plugs', isSeed: false },
  { value: 'bulb', label: 'Bulb', plural: 'Bulbs', unit: 'bulb', unitPlural: 'bulbs', isSeed: false },
  { value: 'corm', label: 'Corm', plural: 'Corms', unit: 'corm', unitPlural: 'corms', isSeed: false },
  { value: 'tuber', label: 'Tuber', plural: 'Tubers', unit: 'tuber', unitPlural: 'tubers', isSeed: false },
  { value: 'root', label: 'Bare Root', plural: 'Bare Roots', unit: 'root', unitPlural: 'roots', isSeed: false },
  { value: 'plant', label: 'Plant', plural: 'Plants', unit: 'plant', unitPlural: 'plants', isSeed: false },
];

export type ItemTypeValue = (typeof ITEM_TYPES)[number]['value'];

export function getItemType(v: { itemType?: string } | undefined | null): ItemTypeValue {
  const raw = (v?.itemType || '').trim().toLowerCase();
  const match = ITEM_TYPES.find((t) => t.value === raw);
  return match ? match.value : 'seed';
}

export function getItemTypeMeta(itemType: string | undefined | null) {
  const raw = (itemType || '').trim().toLowerCase();
  return ITEM_TYPES.find((t) => t.value === raw) || ITEM_TYPES[0];
}

export function isSeedItem(v: { itemType?: string } | undefined | null): boolean {
  return getItemTypeMeta(getItemType(v)).isSeed;
}

export function inferItemTypeFromText(text: string): ItemTypeValue | null {
  const clean = (text || '').trim().toLowerCase();
  if (!clean) return null;
  if (/\bplugs?\b|\bliners?\b/.test(clean)) return 'plug';
  if (/\bbulbs?\b/.test(clean)) return 'bulb';
  if (/\bcorms?\b/.test(clean)) return 'corm';
  if (/\btubers?\b/.test(clean)) return 'tuber';
  if (/\bbare\s*roots?\b|\brhizomes?\b|\bcrowns?\b|\broots?\b/.test(clean)) return 'root';
  if (/\bstarts?\b|\bseedlings?\b|\bplants?\b|\bpotted\b/.test(clean)) return 'plant';
  if (/\bseeds?\b/.test(clean)) return 'seed';
  return null;
}

export function varietyDedupeKey(
  cropType: string | undefined,
  name: string,
  color: string | undefined,
  itemType?: string | undefined
): string {
  const normalizedType = getItemType({ itemType });
  const base = `${(cropType || '').trim().toLowerCase()}|${(name || '').trim().toLowerCase()}|${(color || '').trim().toLowerCase()}`;
  // Keep seed keys identical to pre-itemType records so existing seed imports never duplicate.
  return normalizedType === 'seed' ? base : `${base}|${normalizedType}`;
}
