import { Fragment, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  ColumnMapping,
  detectHeaderRowIndex,
  extractSpreadsheetId,
  fetchSheetValues,
  fetchSpreadsheetMeta,
  guessColumnMapping,
  MappingField,
  SheetsAuthError,
  SpreadsheetMeta,
} from '../lib/sheets';
import {
  extractSeedCountFromPackLabel,
  formatCurrency,
  getItemType,
  getItemTypeMeta,
  inferItemTypeFromText,
  ITEM_TYPES,
  parseDollarsToCents,
  parsePositiveInt,
} from '../lib/format';
import { commitSheetImport, SheetImportRow } from '../lib/workspaceStore';
import {
  ItemType,
  MemberRole,
  Variety,
  Vendor,
  VendorQuote,
  Workspace,
} from '../types/seedledger';
import { getAccessToken } from '../lib/firebase';

interface ImportSheetsViewProps {
  workspace: Workspace;
  userId: string;
  role: MemberRole;
  vendors: Vendor[];
  varieties: Variety[];
  quotes: VendorQuote[];
  onReconnectSheets: () => Promise<string | null>;
  onImported: () => Promise<void>;
}

const FIELD_META: { field: MappingField; label: string; required?: boolean; hint: string }[] = [
  { field: 'cropType', label: 'Type / Crop', hint: 'e.g. Snapdragon, Dahlia' },
  { field: 'variety', label: 'Variety / Series', hint: 'e.g. Potomac, Cafe au Lait' },
  { field: 'color', label: 'Color', hint: 'e.g. Red, White, Pink' },
  { field: 'itemType', label: 'Item Type', hint: 'Optional: Seed, Plug, Bulb, Corm, Tuber' },
  { field: 'vendor', label: 'Vendor / Supplier', hint: 'Optional if using tab name' },
  { field: 'price', label: 'Price Paid ($)', required: true, hint: 'Unit, tray, or pack cost' },
  { field: 'seedsPerPack', label: 'Count / Pack or Tray', hint: 'Seeds, plugs, bulbs, etc.' },
  { field: 'packLabel', label: 'Pack Size Label', hint: 'e.g. 500 seeds, 128-cell tray' },
  { field: 'quantity', label: 'Qty (Packs / Trays)', hint: 'Defaults to 1' },
  { field: 'shipping', label: 'Shipping ($)', hint: 'Per vendor order' },
  { field: 'seasonYear', label: 'Season / Year', hint: 'e.g. 2024' },
  { field: 'orderDate', label: 'Order Date', hint: 'YYYY-MM-DD' },
  { field: 'category', label: 'Category', hint: 'Cut flower, herb, etc.' },
  { field: 'germPct', label: 'Germ Rate (%)', hint: 'For seeds (optional)' },
  { field: 'daysToSprout', label: 'Days to Sprout', hint: 'Optional' },
  { field: 'daysToBloom', label: 'Days to Bloom', hint: 'Optional' },
  { field: 'notes', label: 'Notes', hint: 'Optional' },
];

interface ParsedTabResult {
  validRows: SheetImportRow[];
  duplicateCount: number;
  skippedCount: number;
  missingRequired: string[];
}

interface ScannedTab {
  sheetId: number;
  title: string;
  vendorName: string;
  itemType: ItemType;
  headerRowIdx: number;
  rowCount: number;
  rawRows: string[][];
  mapping: ColumnMapping;
  selected: boolean;
}

function normKeyPart(value: string | undefined): string {
  return (value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function makeQuoteDupKey(
  cropType: string | undefined,
  varietyName: string,
  color: string | undefined,
  itemType: ItemType | undefined,
  vendorName: string,
  seasonYear: number,
  seedsPerPack: number,
  priceCents: number
): string {
  const normalizedItem = getItemType({ itemType });
  return [
    normKeyPart(cropType),
    normKeyPart(varietyName),
    normKeyPart(color),
    normalizedItem === 'seed' ? '' : normalizedItem,
    normKeyPart(vendorName),
    seasonYear,
    seedsPerPack,
    priceCents,
  ].join('|');
}

function deriveTabMapping(
  tabHeaders: string[],
  templateHeaders: string[],
  templateMapping: ColumnMapping
): ColumnMapping {
  const normalizedTab = tabHeaders.map((h) => h.trim().toLowerCase());
  const guessed = guessColumnMapping(tabHeaders);
  const result: ColumnMapping = {};

  for (const [field, tplIdx] of Object.entries(templateMapping) as [MappingField, number][]) {
    if (tplIdx === undefined) continue;
    const tplName = (templateHeaders[tplIdx] || '').trim().toLowerCase();
    if (tplName) {
      const matchIdx = normalizedTab.indexOf(tplName);
      if (matchIdx !== -1) {
        result[field] = matchIdx;
        continue;
      }
    }
    if (tplIdx < tabHeaders.length && tabHeaders.length === templateHeaders.length) {
      result[field] = tplIdx;
    }
  }

  const tplHeaderSet = new Set(
    templateHeaders.map((h) => h.trim().toLowerCase()).filter(Boolean)
  );
  for (const [field, guessIdx] of Object.entries(guessed) as [MappingField, number][]) {
    if (result[field] !== undefined) continue;
    const guessHeaderName = (tabHeaders[guessIdx] || '').trim().toLowerCase();
    if (templateMapping[field] === undefined && tplHeaderSet.has(guessHeaderName)) {
      continue;
    }
    result[field] = guessIdx;
  }

  return result;
}

function parseTabRows(params: {
  dataRows: string[][];
  mapping: ColumnMapping;
  vendorMode: 'column' | 'tab';
  tabVendorName: string;
  tabItemType: ItemType;
  defaultYear: string;
  defaultSeeds: string;
  existingQuoteKeys: Set<string>;
  seenBatchKeys?: Set<string>;
}): ParsedTabResult {
  const {
    dataRows,
    mapping,
    vendorMode,
    tabVendorName,
    tabItemType,
    defaultYear,
    defaultSeeds,
    existingQuoteKeys,
    seenBatchKeys,
  } = params;
  const effectiveTabVendor = tabVendorName.trim();
  const hasPlantNameMapping = mapping.variety !== undefined || mapping.cropType !== undefined;
  const hasVendor =
    vendorMode === 'tab' ? effectiveTabVendor.length > 0 : mapping.vendor !== undefined;
  const missingRequired: string[] = [];
  if (!hasPlantNameMapping) missingRequired.push('Type / Variety');
  if (mapping.price === undefined) missingRequired.push('Price');
  if (!hasVendor) missingRequired.push(vendorMode === 'tab' ? 'Tab vendor name' : 'Vendor');

  if (missingRequired.length > 0) {
    return { validRows: [], duplicateCount: 0, skippedCount: 0, missingRequired };
  }

  const validRows: SheetImportRow[] = [];
  let duplicateCount = 0;
  let skippedCount = 0;
  const fallbackYear = parsePositiveInt(defaultYear, new Date().getFullYear() - 1);
  const fallbackSeeds = Math.max(1, parsePositiveInt(defaultSeeds, tabItemType === 'seed' ? 100 : 1));

  for (const row of dataRows) {
    const get = (field: MappingField) => {
      const idx = mapping[field];
      return idx === undefined ? '' : (row[idx] ?? '').trim();
    };
    const cropType = get('cropType');
    const rawVariety = get('variety');
    const color = get('color');
    const rawItemType = get('itemType');
    const itemType: ItemType = inferItemTypeFromText(rawItemType) || tabItemType;
    const itemMeta = getItemTypeMeta(itemType);
    const varietyName = rawVariety || cropType;
    const vendorName =
      vendorMode === 'tab' ? effectiveTabVendor : get('vendor') || effectiveTabVendor;
    const priceRaw = get('price');
    if (!varietyName || !vendorName || !priceRaw) {
      if (row.some((c) => c.trim().length > 0)) skippedCount++;
      continue;
    }

    const packLabel = get('packLabel');
    const seedsExplicit = parsePositiveInt(get('seedsPerPack'), 0);
    const seedsParsed =
      seedsExplicit > 0
        ? seedsExplicit
        : extractSeedCountFromPackLabel(packLabel) || fallbackSeeds;
    const quantity = Math.max(1, parsePositiveInt(get('quantity'), 1));
    const priceCents = parseDollarsToCents(priceRaw);
    const shippingCents = parseDollarsToCents(get('shipping'));
    const yrRaw = get('seasonYear');
    const yrMatch = yrRaw.match(/\b(20\d{2})\b/);
    const seasonYear = yrMatch ? Number.parseInt(yrMatch[1], 10) : fallbackYear;
    const orderDate = get('orderDate');
    const germRaw = get('germPct');
    const germVal = germRaw ? Number.parseFloat(germRaw.replace(/[^0-9.]/g, '')) : NaN;
    const germPct =
      itemMeta.isSeed && Number.isFinite(germVal) && germVal > 0 && germVal <= 100
        ? germVal
        : null;
    const sproutVal = parsePositiveInt(get('daysToSprout'), 0);
    const bloomVal = parsePositiveInt(get('daysToBloom'), 0);

    const dupKey = makeQuoteDupKey(
      cropType,
      varietyName,
      color,
      itemType,
      vendorName,
      seasonYear,
      seedsParsed,
      priceCents
    );
    if (existingQuoteKeys.has(dupKey) || seenBatchKeys?.has(dupKey)) {
      duplicateCount++;
      continue;
    }
    seenBatchKeys?.add(dupKey);

    validRows.push({
      cropType,
      varietyName,
      color,
      itemType,
      category: get('category') || (itemMeta.isSeed ? 'Cut Flower — Annual' : 'Cut Flower — Perennial'),
      vendorName,
      packLabel:
        packLabel || `${seedsParsed} ${seedsParsed === 1 ? itemMeta.unit : itemMeta.unitPlural}`,
      seedsPerPack: seedsParsed,
      quantity,
      priceCents,
      shippingCents,
      seasonYear,
      orderDate: /^\d{4}-\d{2}-\d{2}$/.test(orderDate) ? orderDate : `${seasonYear}-01-15`,
      germPct,
      daysToSprout: itemMeta.isSeed && sproutVal > 0 ? sproutVal : null,
      daysToBloom: bloomVal > 0 ? bloomVal : null,
      notes: get('notes'),
    });
  }

  return { validRows, duplicateCount, skippedCount, missingRequired: [] };
}

export function ImportSheetsView({
  workspace,
  userId,
  role,
  vendors,
  varieties,
  quotes,
  onReconnectSheets,
  onImported,
}: ImportSheetsViewProps) {
  const [sheetInput, setSheetInput] = useState('');
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [meta, setMeta] = useState<SpreadsheetMeta | null>(null);
  const [selectedTab, setSelectedTab] = useState('');
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [headerRowIdx, setHeaderRowIdx] = useState(0);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [vendorMode, setVendorMode] = useState<'column' | 'tab'>('tab');
  const [tabVendorName, setTabVendorName] = useState('');
  const [tabItemType, setTabItemType] = useState<ItemType>('seed');
  const [defaultYear, setDefaultYear] = useState(String(new Date().getFullYear() - 1));
  const [defaultSeeds, setDefaultSeeds] = useState('100');
  const [createLots, setCreateLots] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [scanningAll, setScanningAll] = useState(false);
  const [scanProgress, setScanProgress] = useState('');
  const [scannedTabs, setScannedTabs] = useState<ScannedTab[] | null>(null);
  const [expandedScanTabId, setExpandedScanTabId] = useState<number | null>(null);

  const ensureToken = async (): Promise<string | null> => {
    const existing = getAccessToken();
    if (existing) return existing;
    setNeedsReconnect(true);
    setError('Please reconnect Google Sheets to authorize reading your spreadsheet.');
    return null;
  };

  const handleLoadSpreadsheet = async (overrideToken?: string) => {
    setError(null);
    setResultMsg(null);
    const id = extractSpreadsheetId(sheetInput);
    if (!id) {
      setError('Paste a valid Google Sheets URL or spreadsheet ID.');
      return;
    }
    const token = overrideToken || (await ensureToken());
    if (!token) return;

    setLoadingMeta(true);
    setNeedsReconnect(false);
    setScannedTabs(null);
    try {
      const loaded = await fetchSpreadsheetMeta(id, token);
      setMeta(loaded);
      const titleYr = loaded.title.match(/\b(20\d{2})\b/);
      if (titleYr) {
        setDefaultYear(titleYr[1]);
      }
      if (loaded.tabs.length > 0) {
        const firstTab = loaded.tabs[0].title;
        setSelectedTab(firstTab);
        setTabVendorName(firstTab.trim());
        await loadTabRows(id, firstTab, token);
      } else {
        setError('This spreadsheet does not contain any tabs.');
      }
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        setNeedsReconnect(true);
      }
      setError(err instanceof Error ? err.message : 'Unable to load spreadsheet.');
    } finally {
      setLoadingMeta(false);
    }
  };

  const loadTabRows = async (spreadsheetId: string, tabTitle: string, overrideToken?: string) => {
    const token = overrideToken || (await ensureToken());
    if (!token) return;
    setLoadingRows(true);
    setError(null);
    try {
      const values = await fetchSheetValues(spreadsheetId, tabTitle, token);
      setRawRows(values);
      setTabVendorName(tabTitle.trim());
      setTabItemType(inferItemTypeFromText(tabTitle) || 'seed');
      if (values.length > 0) {
        const detected = detectHeaderRowIndex(values);
        const guessed = guessColumnMapping(values[detected] || []);
        setHeaderRowIdx(detected);
        setMapping(guessed);
        // Automatically use the tab name when no Vendor column is detected in the sheet.
        setVendorMode(guessed.vendor !== undefined ? 'column' : 'tab');
      } else {
        setMapping({});
        setVendorMode('tab');
      }
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        setNeedsReconnect(true);
      }
      setError(err instanceof Error ? err.message : 'Unable to read selected tab.');
    } finally {
      setLoadingRows(false);
    }
  };

  const handleReconnect = async () => {
    setError(null);
    const newToken = await onReconnectSheets();
    if (newToken) {
      setNeedsReconnect(false);
      if (sheetInput.trim()) {
        await handleLoadSpreadsheet(newToken);
      }
    }
  };

  const headers = rawRows[headerRowIdx] || [];
  const dataRows = useMemo(() => rawRows.slice(headerRowIdx + 1), [rawRows, headerRowIdx]);

  const existingQuoteKeys = useMemo(() => {
    const varMap = new Map(varieties.map((v) => [v.id, v]));
    const vndMap = new Map(vendors.map((v) => [v.id, v.name]));
    return new Set(
      quotes.map((q) => {
        const v = varMap.get(q.varietyId);
        return makeQuoteDupKey(
          v?.cropType,
          v?.name || '',
          v?.color,
          v?.itemType,
          vndMap.get(q.vendorId) || '',
          q.seasonYear,
          q.seedsPerPack,
          q.priceCents
        );
      })
    );
  }, [quotes, varieties, vendors]);

  const effectiveTabVendor = tabVendorName.trim();
  const hasPlantNameMapping = mapping.variety !== undefined || mapping.cropType !== undefined;

  const parsedPreview = useMemo(
    () =>
      parseTabRows({
        dataRows,
        mapping,
        vendorMode,
        tabVendorName: effectiveTabVendor,
        tabItemType,
        defaultYear,
        defaultSeeds,
        existingQuoteKeys,
      }),
    [dataRows, mapping, vendorMode, effectiveTabVendor, tabItemType, defaultYear, defaultSeeds, existingQuoteKeys]
  );

  // Compute live per-tab previews whenever scannedTabs, vendorMode, defaults, or existing quotes change.
  const scannedPreviews = useMemo(() => {
    if (!scannedTabs) return [];
    const seenBatchKeys = new Set<string>();
    return scannedTabs.map((tab) => {
      const tabDataRows = tab.rawRows.slice(tab.headerRowIdx + 1);
      const parsed = parseTabRows({
        dataRows: tabDataRows,
        mapping: tab.mapping,
        vendorMode,
        tabVendorName: tab.vendorName,
        tabItemType: tab.itemType,
        defaultYear,
        defaultSeeds,
        existingQuoteKeys,
        seenBatchKeys: tab.selected ? seenBatchKeys : undefined,
      });
      return { tab, parsed };
    });
  }, [scannedTabs, vendorMode, defaultYear, defaultSeeds, existingQuoteKeys]);

  const selectedAllTabRows = useMemo(
    () =>
      scannedPreviews
        .filter(({ tab, parsed }) => tab.selected && parsed.validRows.length > 0)
        .flatMap(({ parsed }) => parsed.validRows),
    [scannedPreviews]
  );

  const selectedAllTabCount = useMemo(
    () =>
      scannedPreviews.filter(({ tab, parsed }) => tab.selected && parsed.validRows.length > 0)
        .length,
    [scannedPreviews]
  );

  const handleScanAllTabs = async () => {
    if (!meta || meta.tabs.length === 0) return;
    const token = await ensureToken();
    if (!token) return;

    setScanningAll(true);
    setError(null);
    setResultMsg(null);
    setExpandedScanTabId(null);
    const results: ScannedTab[] = [];
    const seenBatchKeys = new Set<string>();

    try {
      for (let i = 0; i < meta.tabs.length; i++) {
        const t = meta.tabs[i];
        setScanProgress(`Reading tab ${i + 1} of ${meta.tabs.length}: ${t.title}…`);
        // Reuse already loaded rows for the active tab to save an API call.
        const values =
          t.title === selectedTab && rawRows.length > 0
            ? rawRows
            : await fetchSheetValues(meta.spreadsheetId, t.title, token);

        const detectedHeaderIdx = values.length > 0 ? detectHeaderRowIndex(values) : 0;
        const tabHeaders = values[detectedHeaderIdx] || [];
        const derivedMapping =
          t.title === selectedTab
            ? mapping
            : tabHeaders.length > 0
            ? deriveTabMapping(tabHeaders, headers, mapping)
            : {};
        const tabVendor =
          t.title === selectedTab && effectiveTabVendor ? effectiveTabVendor : t.title.trim();
        const inferredItemType =
          t.title === selectedTab ? tabItemType : inferItemTypeFromText(t.title) || 'seed';

        const preview = parseTabRows({
          dataRows: values.slice(detectedHeaderIdx + 1),
          mapping: derivedMapping,
          vendorMode,
          tabVendorName: tabVendor,
          tabItemType: inferredItemType,
          defaultYear,
          defaultSeeds,
          existingQuoteKeys,
          seenBatchKeys,
        });

        results.push({
          sheetId: t.sheetId,
          title: t.title,
          vendorName: tabVendor,
          itemType: inferredItemType,
          headerRowIdx: detectedHeaderIdx,
          rowCount: values.length,
          rawRows: values,
          mapping: derivedMapping,
          selected: preview.validRows.length > 0,
        });
      }
      setScannedTabs(results);
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        setNeedsReconnect(true);
      }
      setError(err instanceof Error ? err.message : 'Unable to scan all spreadsheet tabs.');
    } finally {
      setScanningAll(false);
      setScanProgress('');
    }
  };

  const handleCommit = async () => {
    if (!meta || parsedPreview.validRows.length === 0) return;
    setCommitting(true);
    setError(null);
    setResultMsg(null);
    try {
      const summary = await commitSheetImport({
        workspaceId: workspace.id,
        uid: userId,
        existingVendors: vendors,
        existingVarieties: varieties,
        rows: parsedPreview.validRows,
        sourceName: `${meta.title} (${selectedTab})`,
        createInventoryLots: createLots,
      });
      setResultMsg(
        `Imported from "${selectedTab}": ${summary.ordersAdded} order(s), ${summary.quotesAdded} quote(s), ${summary.vendorsAdded} new vendor(s), ${summary.varietiesAdded} new variety(ies)${
          summary.lotsAdded > 0 ? `, and ${summary.lotsAdded} seed lot(s)` : ''
        }. Switch to the next tab above or click Import all tabs.`
      );
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed. Please try again.');
    } finally {
      setCommitting(false);
    }
  };

  const handleCommitAllTabs = async () => {
    if (!meta || selectedAllTabRows.length === 0) return;
    setCommitting(true);
    setError(null);
    setResultMsg(null);
    const totalDupes = scannedPreviews
      .filter(({ tab }) => tab.selected)
      .reduce((sum, { parsed }) => sum + parsed.duplicateCount, 0);
    try {
      const summary = await commitSheetImport({
        workspaceId: workspace.id,
        uid: userId,
        existingVendors: vendors,
        existingVarieties: varieties,
        rows: selectedAllTabRows,
        sourceName: `${meta.title} (${selectedAllTabCount} tabs)`,
        createInventoryLots: createLots,
      });
      setResultMsg(
        `Imported ${selectedAllTabCount} tab(s): ${summary.ordersAdded} order(s), ${summary.quotesAdded} quote(s), ${summary.vendorsAdded} new vendor(s), ${summary.varietiesAdded} new variety(ies)${
          summary.lotsAdded > 0 ? `, and ${summary.lotsAdded} seed lot(s)` : ''
        }${totalDupes > 0 ? ` (${totalDupes} duplicate row(s) skipped)` : ''}.`
      );
      setScannedTabs(null);
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Multi-tab import failed. Please try again.');
    } finally {
      setCommitting(false);
    }
  };

  const hasVendorSource =
    vendorMode === 'tab' ? effectiveTabVendor.length > 0 : mapping.vendor !== undefined;
  const hasRequiredMappings =
    hasPlantNameMapping && hasVendorSource && mapping.price !== undefined;

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">
          Import Past Google Spreadsheets
        </h1>
        <p className="text-sm text-[#4B5563] mt-1 max-w-2xl">
          Paste the link to any previous season’s Google Sheet. SeedLedger reads the tabs directly
          (read-only), skips duplicate quotes, and populates your vendors, varieties, pricing
          history, and orders.
        </p>
      </div>

      {role !== 'owner' && (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-5 text-sm text-[#4B5563]">
          Staff members can view imported orders and log sowing results. Ask a workspace Owner if a
          historical Google Sheet needs to be imported.
        </div>
      )}

      {/* Step 1: URL Input */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1 min-w-0">
            <label htmlFor="sheet-url" className="block text-sm font-medium text-[#111827] mb-1.5">
              Google Sheet URL or Spreadsheet ID
            </label>
            <input
              id="sheet-url"
              type="text"
              value={sheetInput}
              onChange={(e) => setSheetInput(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit"
              className="w-full h-10 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827] placeholder:text-[#9CA3AF]"
            />
          </div>
          <button
            type="button"
            onClick={() => handleLoadSpreadsheet()}
            disabled={loadingMeta || !sheetInput.trim()}
            className="h-10 px-5 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            {loadingMeta ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            Load spreadsheet
          </button>
          {needsReconnect && (
            <button
              type="button"
              onClick={handleReconnect}
              className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium text-[#1B4332] bg-[#E9F2EE] rounded-md hover:bg-[#DCECE4] transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              Reconnect Google Sheets
            </button>
          )}
        </div>

        {!getAccessToken() && !needsReconnect && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E7EB]">
            <p className="text-xs text-[#6B7280]">
              Google Sheets session token is not currently active in memory. Connect once to load
              sheets.
            </p>
            <button
              type="button"
              onClick={handleReconnect}
              className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer whitespace-nowrap"
            >
              Connect Google Sheets
            </button>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 text-sm text-[#DC2626] pt-1" role="alert">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {resultMsg && (
          <div className="flex items-start gap-2 text-sm text-[#16A34A] pt-1" role="status">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{resultMsg}</span>
          </div>
        )}
      </section>

      {/* Step 2: Tab & Header Selection */}
      {meta && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E7EB]">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">{meta.title}</h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                {meta.tabs.length} tab{meta.tabs.length === 1 ? '' : 's'} found
                <span className="mx-1.5">·</span>
                {rawRows.length} rows loaded
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="sheet-tab" className="block text-xs font-medium text-[#4B5563] mb-1">
                  Sheet tab
                </label>
                <select
                  id="sheet-tab"
                  value={selectedTab}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSelectedTab(next);
                    loadTabRows(meta.spreadsheetId, next);
                  }}
                  className="h-9 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
                >
                  {meta.tabs.map((tab) => (
                    <option key={tab.sheetId} value={tab.title}>
                      {tab.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="header-row" className="block text-xs font-medium text-[#4B5563] mb-1">
                  Header row
                </label>
                <select
                  id="header-row"
                  value={headerRowIdx}
                  onChange={(e) => {
                    const idx = Number.parseInt(e.target.value, 10);
                    const guessed = guessColumnMapping(rawRows[idx] || []);
                    setHeaderRowIdx(idx);
                    setMapping(guessed);
                    setVendorMode(guessed.vendor !== undefined ? 'column' : 'tab');
                  }}
                  className="h-9 px-3 text-sm font-mono bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
                >
                  {rawRows.slice(0, 8).map((_, idx) => (
                    <option key={idx} value={idx}>
                      Row {idx + 1}
                    </option>
                  ))}
                </select>
              </div>
              {meta.tabs.length > 1 && (
                <button
                  type="button"
                  onClick={handleScanAllTabs}
                  disabled={scanningAll || loadingRows || !hasRequiredMappings}
                  title={
                    !hasRequiredMappings
                      ? 'Finish mapping the required columns on this tab first'
                      : 'Scan every tab using these column settings and skip duplicates'
                  }
                  className="h-9 px-3.5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1B4332] bg-[#E9F2EE] rounded-md hover:bg-[#DCECE4] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {scanningAll ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Layers className="w-4 h-4" />
                  )}
                  {scanningAll ? 'Scanning…' : `Review all ${meta.tabs.length} tabs`}
                </button>
              )}
            </div>
          </div>

          {scanProgress && (
            <p className="text-xs text-[#4B5563] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {scanProgress}
            </p>
          )}

          {loadingRows ? (
            <div className="py-8 flex items-center justify-center gap-2 text-sm text-[#6B7280]">
              <Loader2 className="w-4 h-4 animate-spin" />
              Reading tab rows…
            </div>
          ) : headers.length === 0 ? (
            <p className="text-sm text-[#6B7280] py-6">
              This tab appears empty. Choose another tab above.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#E5E7EB]">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[#374151]">
                    Vendor source for this tab
                  </span>
                  <div className="inline-flex items-center gap-1 p-1 bg-[#EAECEF] rounded-md">
                    <button
                      type="button"
                      onClick={() => setVendorMode('tab')}
                      className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        vendorMode === 'tab'
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      Use tab name
                    </button>
                    <button
                      type="button"
                      onClick={() => setVendorMode('column')}
                      className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        vendorMode === 'column'
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      Column in sheet
                    </button>
                  </div>
                </div>

                {vendorMode === 'tab' && (
                  <div className="flex-1 min-w-[200px] max-w-xs">
                    <label
                      htmlFor="tab-vendor-name"
                      className="block text-xs font-medium text-[#374151] mb-1"
                    >
                      Vendor name for this tab
                    </label>
                    <input
                      id="tab-vendor-name"
                      type="text"
                      maxLength={120}
                      value={tabVendorName}
                      onChange={(e) => setTabVendorName(e.target.value)}
                      placeholder="e.g., Johnny's Selected Seeds"
                      className="w-full h-9 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
                    />
                  </div>
                )}

                <div className="min-w-[160px]">
                  <label
                    htmlFor="tab-item-type"
                    className="block text-xs font-medium text-[#374151] mb-1"
                  >
                    Default item type
                  </label>
                  <select
                    id="tab-item-type"
                    value={tabItemType}
                    onChange={(e) => setTabItemType(e.target.value as ItemType)}
                    className="w-full h-9 px-2.5 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
                  >
                    {ITEM_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.plural}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-[#111827] mb-3">
                  Map spreadsheet columns
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {FIELD_META.filter(({ field }) => !(field === 'vendor' && vendorMode === 'tab')).map(
                    ({ field, label, required, hint }) => {
                      const isReq =
                        required ||
                        (field === 'vendor' && vendorMode === 'column') ||
                        (!hasPlantNameMapping && (field === 'cropType' || field === 'variety'));
                      return (
                        <div key={field}>
                          <label className="block text-xs font-medium text-[#374151] mb-1">
                            {label}
                            {isReq && <span className="text-[#DC2626] ml-0.5">*</span>}
                          </label>
                          <select
                            value={mapping[field] === undefined ? '' : String(mapping[field])}
                            onChange={(e) => {
                              const val = e.target.value;
                              setMapping((prev) => {
                                const next = { ...prev };
                                if (val === '') delete next[field];
                                else next[field] = Number.parseInt(val, 10);
                                return next;
                              });
                            }}
                            className="w-full h-9 px-2.5 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
                          >
                            <option value="">Not mapped ({hint})</option>
                            {headers.map((h, i) => (
                              <option key={i} value={i}>
                                {h || `Column ${i + 1}`}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-6 pt-4 border-t border-[#E5E7EB]">
                <div>
                  <label htmlFor="fallback-year" className="block text-xs font-medium text-[#4B5563] mb-1">
                    Default season year
                  </label>
                  <input
                    id="fallback-year"
                    type="number"
                    min={2000}
                    max={2100}
                    value={defaultYear}
                    onChange={(e) => setDefaultYear(e.target.value)}
                    className="w-28 h-9 px-3 text-sm font-mono tabular-nums bg-white border border-[#D1D5DB] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="fallback-seeds" className="block text-xs font-medium text-[#4B5563] mb-1">
                    Default seeds per pack
                  </label>
                  <input
                    id="fallback-seeds"
                    type="number"
                    min={1}
                    value={defaultSeeds}
                    onChange={(e) => setDefaultSeeds(e.target.value)}
                    className="w-28 h-9 px-3 text-sm font-mono tabular-nums bg-white border border-[#D1D5DB] rounded-md"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-sm text-[#374151] pb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createLots}
                    onChange={(e) => setCreateLots(e.target.checked)}
                    className="w-4 h-4 accent-[#1B4332]"
                  />
                  Also add imported orders to Seed Inventory
                </label>
              </div>
            </>
          )}
        </section>
      )}

      {/* Step 3: Preview & Commit */}
      {meta && headers.length > 0 && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden">
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E7EB]">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Import preview</h2>
              <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                {parsedPreview.validRows.length} ready to import
                <span className="mx-1.5">·</span>
                {parsedPreview.duplicateCount} duplicate skipped
                <span className="mx-1.5">·</span>
                {parsedPreview.skippedCount} incomplete skipped
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {meta.tabs.length > 1 && (
                <button
                  type="button"
                  disabled={!hasRequiredMappings || scanningAll || committing}
                  onClick={handleScanAllTabs}
                  className="px-3.5 py-2 text-sm font-medium text-[#1B4332] bg-white border border-[#1B4332]/40 rounded-md hover:bg-[#E9F2EE] transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {scanningAll ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Layers className="w-4 h-4" />
                  )}
                  Import all tabs
                </button>
              )}
              <button
                type="button"
                disabled={!hasRequiredMappings || parsedPreview.validRows.length === 0 || committing || role !== 'owner'}
                onClick={handleCommit}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {committing
                  ? 'Importing…'
                  : `Import ${parsedPreview.validRows.length} row${parsedPreview.validRows.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>

          {!hasRequiredMappings ? (
            <p className="px-6 py-8 text-sm text-[#6B7280]">
              Map <strong>Type / Crop</strong> or <strong>Variety / Series</strong>, plus{' '}
              <strong>Price Paid ($)</strong>
              {vendorMode === 'column' ? (
                <>
                  , and <strong>Vendor / Supplier</strong>
                </>
              ) : (
                <>
                  , and enter a <strong>Vendor name for this tab</strong>
                </>
              )}{' '}
              to preview rows.
            </p>
          ) : parsedPreview.validRows.length === 0 ? (
            <p className="px-6 py-8 text-sm text-[#6B7280]">
              No new rows found to import from this tab.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                    <th className="py-2.5 px-4">Item</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Variety</th>
                    <th className="py-2.5 px-4">Color</th>
                    <th className="py-2.5 px-4">Vendor</th>
                    <th className="py-2.5 px-4">Pack</th>
                    <th className="py-2.5 px-4 text-right">Units</th>
                    <th className="py-2.5 px-4 text-right">Qty</th>
                    <th className="py-2.5 px-4 text-right">Price</th>
                    <th className="py-2.5 px-4 text-right">Shipping</th>
                    <th className="py-2.5 px-4 text-right">Season</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB] text-sm">
                  {parsedPreview.validRows.slice(0, 40).map((r, i) => (
                    <tr key={i} className="hover:bg-[#F9FAFB]">
                      <td className="py-2.5 px-4 text-xs text-[#6B7280]">
                        {getItemTypeMeta(r.itemType).label}
                      </td>
                      <td className="py-2.5 px-4 text-[#374151]">{r.cropType || '—'}</td>
                      <td className="py-2.5 px-4 font-medium text-[#111827]">{r.varietyName}</td>
                      <td className="py-2.5 px-4 text-[#4B5563]">{r.color || '—'}</td>
                      <td className="py-2.5 px-4 text-[#4B5563]">{r.vendorName}</td>
                      <td className="py-2.5 px-4 text-[#4B5563]">{r.packLabel}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                        {r.seedsPerPack.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                        {r.quantity}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#111827]">
                        {formatCurrency(r.priceCents)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#6B7280]">
                        {r.shippingCents > 0 ? formatCurrency(r.shippingCents) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                        {r.seasonYear}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {parsedPreview.validRows.length > 40 && (
                <p className="px-6 py-3 text-xs text-[#6B7280] border-t border-[#E5E7EB]">
                  Showing first 40 of {parsedPreview.validRows.length} rows ready to import.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Step 4: All-Tabs Batch Review & Import */}
      {meta && scannedTabs && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden">
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E7EB]">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                All-tabs import review ({scannedTabs.length} tabs)
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                {selectedAllTabRows.length} new row{selectedAllTabRows.length === 1 ? '' : 's'}{' '}
                selected across {selectedAllTabCount} tab{selectedAllTabCount === 1 ? '' : 's'}
                <span className="mx-1.5">·</span>
                Duplicates matching already-imported quotes are automatically skipped
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setScannedTabs(null)}
                disabled={committing}
                className="px-3 py-2 text-sm font-medium text-[#374151] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
              <button
                type="button"
                disabled={selectedAllTabRows.length === 0 || committing || role !== 'owner'}
                onClick={handleCommitAllTabs}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {committing
                  ? 'Importing…'
                  : `Import ${selectedAllTabRows.length} row${
                      selectedAllTabRows.length === 1 ? '' : 's'
                    } (${selectedAllTabCount} tab${selectedAllTabCount === 1 ? '' : 's'})`}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                  <th className="py-2.5 px-4 w-10">
                    <span className="sr-only">Include</span>
                  </th>
                  <th className="py-2.5 px-4">Tab</th>
                  <th className="py-2.5 px-4">Item Type</th>
                  {vendorMode === 'tab' && <th className="py-2.5 px-4">Vendor Name</th>}
                  <th className="py-2.5 px-4 text-right">Ready</th>
                  <th className="py-2.5 px-4 text-right">Duplicates</th>
                  <th className="py-2.5 px-4 text-right">Incomplete</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Columns</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] text-sm">
                {scannedPreviews.map(({ tab, parsed }) => {
                  const canSelect = parsed.validRows.length > 0;
                  const isExpanded = expandedScanTabId === tab.sheetId;
                  const tabHeaders = tab.rawRows[tab.headerRowIdx] || [];
                  const colCount = vendorMode === 'tab' ? 8 : 7;
                  let statusText = 'Ready to import';
                  let statusClass = 'text-[#16A34A]';
                  if (parsed.missingRequired.length > 0) {
                    statusText = `Missing ${parsed.missingRequired.join(', ')}`;
                    statusClass = 'text-[#DC2626]';
                  } else if (parsed.validRows.length === 0 && parsed.duplicateCount > 0) {
                    statusText = 'Already imported (all duplicates skipped)';
                    statusClass = 'text-[#6B7280]';
                  } else if (parsed.validRows.length === 0) {
                    statusText = 'No importable rows';
                    statusClass = 'text-[#6B7280]';
                  } else if (parsed.duplicateCount > 0) {
                    statusText = 'Ready (duplicates excluded)';
                    statusClass = 'text-[#16A34A]';
                  }

                  return (
                    <Fragment key={tab.sheetId}>
                      <tr className="hover:bg-[#F9FAFB]">
                        <td className="py-2.5 px-4">
                          <input
                            type="checkbox"
                            checked={tab.selected && canSelect}
                            disabled={!canSelect}
                            aria-label={`Include tab ${tab.title}`}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setScannedTabs((prev) =>
                                prev
                                  ? prev.map((item) =>
                                      item.sheetId === tab.sheetId
                                        ? { ...item, selected: checked }
                                        : item
                                    )
                                  : prev
                              );
                            }}
                            className="w-4 h-4 accent-[#1B4332] disabled:opacity-40"
                          />
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[#111827]">{tab.title}</div>
                          <div className="text-xs text-[#6B7280] font-mono tabular-nums">
                            Header row {tab.headerRowIdx + 1} · {tab.rowCount} rows
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <select
                            aria-label={`Item type for ${tab.title}`}
                            value={tab.itemType}
                            onChange={(e) => {
                              const nextType = e.target.value as ItemType;
                              setScannedTabs((prev) =>
                                prev
                                  ? prev.map((item) =>
                                      item.sheetId === tab.sheetId
                                        ? { ...item, itemType: nextType }
                                        : item
                                    )
                                  : prev
                              );
                            }}
                            className="h-8 px-2 text-xs bg-white border border-[#D1D5DB] rounded text-[#111827]"
                          >
                            {ITEM_TYPES.map((t) => (
                              <option key={t.value} value={t.value}>
                                {t.plural}
                              </option>
                            ))}
                          </select>
                        </td>
                        {vendorMode === 'tab' && (
                          <td className="py-2.5 px-4">
                            <input
                              type="text"
                              maxLength={120}
                              value={tab.vendorName}
                              onChange={(e) => {
                                const nextName = e.target.value;
                                setScannedTabs((prev) =>
                                  prev
                                    ? prev.map((item) =>
                                        item.sheetId === tab.sheetId
                                          ? { ...item, vendorName: nextName }
                                          : item
                                      )
                                    : prev
                                );
                              }}
                              className="w-full min-w-[150px] h-8 px-2.5 text-sm bg-white border border-[#D1D5DB] rounded text-[#111827]"
                            />
                          </td>
                        )}
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-[#111827]">
                          {parsed.validRows.length}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#6B7280]">
                          {parsed.duplicateCount}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#6B7280]">
                          {parsed.skippedCount}
                        </td>
                        <td className={`py-2.5 px-4 text-xs ${statusClass}`}>{statusText}</td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {tab.rawRows.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedScanTabId(isExpanded ? null : tab.sheetId)
                              }
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] hover:underline cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              {isExpanded ? 'Hide' : 'Map'}
                            </button>
                          )}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#F9FAFB]">
                          <td colSpan={colCount} className="px-6 py-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <span className="text-xs font-semibold text-[#111827]">
                                Column mapping for “{tab.title}”
                              </span>
                              <label className="inline-flex items-center gap-2 text-xs text-[#4B5563]">
                                Header row
                                <select
                                  value={tab.headerRowIdx}
                                  onChange={(e) => {
                                    const nextIdx = Number.parseInt(e.target.value, 10);
                                    const guessed = guessColumnMapping(tab.rawRows[nextIdx] || []);
                                    setScannedTabs((prev) =>
                                      prev
                                        ? prev.map((item) =>
                                            item.sheetId === tab.sheetId
                                              ? {
                                                  ...item,
                                                  headerRowIdx: nextIdx,
                                                  mapping: guessed,
                                                }
                                              : item
                                          )
                                        : prev
                                    );
                                  }}
                                  className="h-7 px-2 text-xs font-mono bg-white border border-[#D1D5DB] rounded"
                                >
                                  {tab.rawRows.slice(0, 8).map((_, idx) => (
                                    <option key={idx} value={idx}>
                                      Row {idx + 1}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              {FIELD_META.filter(
                                ({ field }) => !(field === 'vendor' && vendorMode === 'tab')
                              ).map(({ field, label, hint }) => (
                                <div key={field}>
                                  <label className="block text-[11px] font-medium text-[#4B5563] mb-1">
                                    {label}
                                  </label>
                                  <select
                                    value={
                                      tab.mapping[field] === undefined
                                        ? ''
                                        : String(tab.mapping[field])
                                    }
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setScannedTabs((prev) =>
                                        prev
                                          ? prev.map((item) => {
                                              if (item.sheetId !== tab.sheetId) return item;
                                              const nextMap = { ...item.mapping };
                                              if (val === '') delete nextMap[field];
                                              else nextMap[field] = Number.parseInt(val, 10);
                                              return { ...item, mapping: nextMap };
                                            })
                                          : prev
                                      );
                                    }}
                                    className="w-full h-8 px-2 text-xs bg-white border border-[#D1D5DB] rounded text-[#111827]"
                                  >
                                    <option value="">Not mapped ({hint})</option>
                                    {tabHeaders.map((h, i) => (
                                      <option key={i} value={i}>
                                        {h || `Column ${i + 1}`}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
