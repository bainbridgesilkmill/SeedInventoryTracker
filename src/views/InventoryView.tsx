import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  Edit3,
  Filter,
  Plus,
  RotateCcw,
  Sprout,
  Trash2,
  X,
} from 'lucide-react';
import {
  GrowthLog,
  LotStatus,
  MemberRole,
  SeedLot,
  Variety,
  Vendor,
  Workspace,
} from '../types/seedledger';
import {
  downloadCsv,
  formatCostPerSeed,
  formatCurrency,
  formatNumber,
  formatVarietyLabel,
  getItemTypeMeta,
  isSeedItem,
  parseDollarsToCents,
  parsePositiveInt,
  todayIsoDate,
} from '../lib/format';
import { computeVarietyGrowthStats } from '../lib/optimizer';
import { removeSeedLot, saveSeedLot } from '../lib/workspaceStore';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface InventoryViewProps {
  workspace: Workspace;
  userId: string;
  role: MemberRole;
  varieties: Variety[];
  vendors: Vendor[];
  seedLots: SeedLot[];
  growthLogs: GrowthLog[];
  onRefresh: () => Promise<void>;
  onLogSowing: (lotId: string) => void;
}

const STATUS_LABEL: Record<LotStatus, { text: string; className: string }> = {
  active: { text: 'Active', className: 'text-[#16A34A]' },
  low: { text: 'Low Stock', className: 'text-[#D97706]' },
  expiring: { text: 'Expiring Soon', className: 'text-[#D97706]' },
  expired: { text: 'Expired', className: 'text-[#DC2626]' },
  empty: { text: 'Empty', className: 'text-[#6B7280]' },
};

const STATUS_ORDER: Record<LotStatus, number> = {
  active: 0,
  low: 1,
  expiring: 2,
  expired: 3,
  empty: 4,
};

type SortColumn =
  | 'variety'
  | 'vendor'
  | 'leftover'
  | 'viabilityYear'
  | 'costPerUnit'
  | 'germPct'
  | 'daysToSprout'
  | 'daysToBloom'
  | 'status';

type SortDir = 'asc' | 'desc';

function matchesNumericFilter(
  value: number | null,
  raw: string,
  defaultOp: '>=' | '<='
): boolean {
  const cleaned = raw.trim().replace(/[$,%d,\s]/gi, '');
  if (!cleaned) return true;
  if (value === null || Number.isNaN(value)) return false;

  const rangeMatch = cleaned.match(/^(-?\d*\.?\d+)-(-?\d*\.?\d+)$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (Number.isNaN(a) || Number.isNaN(b)) return true;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return value >= lo && value <= hi;
  }

  const opMatch = cleaned.match(/^(>=|<=|>|<|=)?(-?\d*\.?\d+)$/);
  if (!opMatch) return false;
  const op = opMatch[1] || defaultOp;
  const num = Number(opMatch[2]);
  if (Number.isNaN(num)) return true;

  switch (op) {
    case '>=':
      return value >= num;
    case '<=':
      return value <= num;
    case '>':
      return value > num;
    case '<':
      return value < num;
    case '=':
      return value === num;
    default:
      return true;
  }
}

function compareNullableNumbers(a: number | null, b: number | null, dir: SortDir): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return dir === 'asc' ? a - b : b - a;
}

export function InventoryView({
  workspace,
  userId,
  role,
  varieties,
  vendors,
  seedLots,
  growthLogs,
  onRefresh,
  onLogSowing,
}: InventoryViewProps) {
  const isOwner = role === 'owner';
  const [filter, setFilter] = useState<'all' | LotStatus>('all');
  const [search, setSearch] = useState('');
  const [showColFilters, setShowColFilters] = useState(true);
  const [sortCol, setSortCol] = useState<SortColumn | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [colVariety, setColVariety] = useState('');
  const [colVendor, setColVendor] = useState('');
  const [colLeftover, setColLeftover] = useState('');
  const [colViableYear, setColViableYear] = useState('all');
  const [colCost, setColCost] = useState('');
  const [colGerm, setColGerm] = useState('');
  const [colSprout, setColSprout] = useState('');
  const [colBloom, setColBloom] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SeedLot | null>(null);
  const [varietyId, setVarietyId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [lotCode, setLotCode] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIsoDate());
  const [seasonYear, setSeasonYear] = useState(String(new Date().getFullYear()));
  const [originalSeeds, setOriginalSeeds] = useState('500');
  const [leftoverSeeds, setLeftoverSeeds] = useState('500');
  const [packCost, setPackCost] = useState('');
  const [allocShip, setAllocShip] = useState('0');
  const [viabilityYear, setViabilityYear] = useState(String(new Date().getFullYear() + 3));
  const [storage, setStorage] = useState('Seed Cooler');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SeedLot | null>(null);

  const varMap = useMemo(() => new Map(varieties.map((v) => [v.id, v])), [varieties]);
  const vndMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const statsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeVarietyGrowthStats>>();
    for (const v of varieties) {
      map.set(v.id, computeVarietyGrowthStats(v, growthLogs));
    }
    return map;
  }, [varieties, growthLogs]);

  const availableViableYears = useMemo(() => {
    const years = new Set<number>();
    for (const lot of seedLots) {
      if (lot.viabilityYear) years.add(lot.viabilityYear);
    }
    return Array.from(years).sort((a, b) => a - b);
  }, [seedLots]);

  const enrichedLots = useMemo(() => {
    return seedLots.map((lot) => {
      const variety = varMap.get(lot.varietyId);
      const vendorName = vndMap.get(lot.vendorId)?.name || 'Unknown';
      const st = statsMap.get(lot.varietyId);
      const isSeed = isSeedItem(variety);
      const itemMeta = getItemTypeMeta(variety?.itemType);
      const varietyLabel = formatVarietyLabel(variety);
      const germPct = isSeed ? (st?.avgGermPct ?? variety?.defaultGermPct ?? null) : null;
      const daysToSprout = isSeed ? (st?.avgDaysToSprout ?? null) : null;
      const daysToBloom = st?.avgDaysToBloom ?? null;
      return {
        lot,
        variety,
        vendorName,
        itemMeta,
        isSeed,
        varietyLabel,
        germPct,
        daysToSprout,
        daysToBloom,
      };
    });
  }, [seedLots, varMap, vndMap, statsMap]);

  const displayedLots = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fVar = colVariety.trim().toLowerCase();
    const fVnd = colVendor.trim().toLowerCase();

    const filtered = enrichedLots.filter((row) => {
      const { lot, variety, vendorName, itemMeta, varietyLabel, germPct, daysToSprout, daysToBloom } =
        row;
      if (filter !== 'all' && lot.status !== filter) return false;
      if (colViableYear !== 'all' && String(lot.viabilityYear) !== colViableYear) return false;

      if (q) {
        const hitGlobal =
          (variety?.cropType || '').toLowerCase().includes(q) ||
          (variety?.name || '').toLowerCase().includes(q) ||
          (variety?.color || '').toLowerCase().includes(q) ||
          itemMeta.label.toLowerCase().includes(q) ||
          vendorName.toLowerCase().includes(q) ||
          lot.lotCode.toLowerCase().includes(q) ||
          lot.storageLocation.toLowerCase().includes(q);
        if (!hitGlobal) return false;
      }

      if (fVar) {
        const hitVar =
          varietyLabel.toLowerCase().includes(fVar) ||
          (variety?.cropType || '').toLowerCase().includes(fVar) ||
          (variety?.name || '').toLowerCase().includes(fVar) ||
          (variety?.color || '').toLowerCase().includes(fVar) ||
          itemMeta.label.toLowerCase().includes(fVar) ||
          lot.storageLocation.toLowerCase().includes(fVar) ||
          String(lot.seasonYear).includes(fVar);
        if (!hitVar) return false;
      }

      if (fVnd) {
        const hitVnd =
          vendorName.toLowerCase().includes(fVnd) || lot.lotCode.toLowerCase().includes(fVnd);
        if (!hitVnd) return false;
      }

      if (!matchesNumericFilter(lot.leftoverSeeds, colLeftover, '>=')) return false;
      if (!matchesNumericFilter(lot.costPerSeedCents / 100, colCost, '<=')) return false;
      if (!matchesNumericFilter(germPct, colGerm, '>=')) return false;
      if (!matchesNumericFilter(daysToSprout, colSprout, '<=')) return false;
      if (!matchesNumericFilter(daysToBloom, colBloom, '<=')) return false;

      return true;
    });

    if (!sortCol) return filtered;

    return [...filtered].sort((a, b) => {
      switch (sortCol) {
        case 'variety': {
          const cmp = a.varietyLabel.localeCompare(b.varietyLabel);
          return sortDir === 'asc' ? cmp : -cmp;
        }
        case 'vendor': {
          const cmp =
            a.vendorName.localeCompare(b.vendorName) ||
            a.lot.lotCode.localeCompare(b.lot.lotCode);
          return sortDir === 'asc' ? cmp : -cmp;
        }
        case 'leftover':
          return compareNullableNumbers(a.lot.leftoverSeeds, b.lot.leftoverSeeds, sortDir);
        case 'viabilityYear':
          return compareNullableNumbers(a.lot.viabilityYear, b.lot.viabilityYear, sortDir);
        case 'costPerUnit':
          return compareNullableNumbers(
            a.lot.costPerSeedCents,
            b.lot.costPerSeedCents,
            sortDir
          );
        case 'germPct':
          return compareNullableNumbers(a.germPct, b.germPct, sortDir);
        case 'daysToSprout':
          return compareNullableNumbers(a.daysToSprout, b.daysToSprout, sortDir);
        case 'daysToBloom':
          return compareNullableNumbers(a.daysToBloom, b.daysToBloom, sortDir);
        case 'status': {
          const cmp = STATUS_ORDER[a.lot.status] - STATUS_ORDER[b.lot.status];
          return sortDir === 'asc' ? cmp : -cmp;
        }
        default:
          return 0;
      }
    });
  }, [
    enrichedLots,
    filter,
    search,
    colVariety,
    colVendor,
    colLeftover,
    colViableYear,
    colCost,
    colGerm,
    colSprout,
    colBloom,
    sortCol,
    sortDir,
  ]);

  const activeFilterCount =
    (filter !== 'all' ? 1 : 0) +
    (search.trim() ? 1 : 0) +
    (colVariety.trim() ? 1 : 0) +
    (colVendor.trim() ? 1 : 0) +
    (colLeftover.trim() ? 1 : 0) +
    (colViableYear !== 'all' ? 1 : 0) +
    (colCost.trim() ? 1 : 0) +
    (colGerm.trim() ? 1 : 0) +
    (colSprout.trim() ? 1 : 0) +
    (colBloom.trim() ? 1 : 0);

  const clearAllFilters = () => {
    setFilter('all');
    setSearch('');
    setColVariety('');
    setColVendor('');
    setColLeftover('');
    setColViableYear('all');
    setColCost('');
    setColGerm('');
    setColSprout('');
    setColBloom('');
  };

  const toggleSort = (col: SortColumn) => {
    if (sortCol !== col) {
      setSortCol(col);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortCol(null);
      setSortDir('asc');
    }
  };

  const getAriaSort = (col: SortColumn): 'ascending' | 'descending' | 'none' => {
    if (sortCol !== col) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  };

  const renderSortIcon = (col: SortColumn) => {
    if (sortCol !== col) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
    );
  };

  const openNew = () => {
    setEditing(null);
    setVarietyId(varieties[0]?.id || '');
    setVendorId(vendors[0]?.id || '');
    setLotCode('');
    setPurchaseDate(todayIsoDate());
    setSeasonYear(String(new Date().getFullYear()));
    setOriginalSeeds('500');
    setLeftoverSeeds('500');
    setPackCost('');
    setAllocShip('0');
    const yr = new Date().getFullYear() + (varieties[0]?.viabilityYears || 3);
    setViabilityYear(String(yr));
    setStorage('Seed Cooler');
    setNotes('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (lot: SeedLot) => {
    setEditing(lot);
    setVarietyId(lot.varietyId);
    setVendorId(lot.vendorId);
    setLotCode(lot.lotCode);
    setPurchaseDate(lot.purchaseDate);
    setSeasonYear(String(lot.seasonYear));
    setOriginalSeeds(String(lot.originalSeeds));
    setLeftoverSeeds(String(lot.leftoverSeeds));
    setPackCost((lot.packCostCents / 100).toFixed(2));
    setAllocShip((lot.allocatedShippingCents / 100).toFixed(2));
    setViabilityYear(String(lot.viabilityYear));
    setStorage(lot.storageLocation);
    setNotes(lot.notes);
    setFormErr(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!varietyId || !vendorId) {
      setFormErr('Choose both a variety and a vendor.');
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      await saveSeedLot(
        workspace.id,
        userId,
        {
          id: editing?.id,
          varietyId,
          vendorId,
          orderId: editing?.orderId || '',
          lotCode,
          purchaseDate,
          seasonYear: parsePositiveInt(seasonYear, new Date().getFullYear()),
          originalSeeds: parsePositiveInt(originalSeeds, 0),
          leftoverSeeds: parsePositiveInt(leftoverSeeds, 0),
          packCostCents: parseDollarsToCents(packCost),
          allocatedShippingCents: parseDollarsToCents(allocShip),
          viabilityYear: parsePositiveInt(viabilityYear, new Date().getFullYear() + 3),
          storageLocation: storage,
          notes,
        },
        Boolean(editing),
        isOwner
      );
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Could not save seed lot.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `seedledger-inventory-${todayIsoDate()}.csv`,
      [
        'Item Type',
        'Crop Type',
        'Variety',
        'Color',
        'Vendor',
        'Lot Code',
        'Season',
        'Original Units',
        'Leftover Units',
        'Viability Year',
        'Cost / Unit ($)',
        'Germ %',
        'Days to Sprout',
        'Days to Bloom',
        'Storage',
        'Status',
      ],
      displayedLots.map(({ lot, variety: v, vendorName, itemMeta, germPct, daysToSprout, daysToBloom }) => [
        itemMeta.label,
        v?.cropType || '',
        v?.name || '',
        v?.color || '',
        vendorName === 'Unknown' ? '' : vendorName,
        lot.lotCode,
        lot.seasonYear,
        lot.originalSeeds,
        lot.leftoverSeeds,
        lot.viabilityYear,
        (lot.costPerSeedCents / 100).toFixed(4),
        germPct ?? '',
        daysToSprout ?? '',
        daysToBloom ?? '',
        lot.storageLocation,
        lot.status,
      ])
    );
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await removeSeedLot(workspace.id, deleteTarget.id);
      setDeleteTarget(null);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">Seed Inventory</h1>
          <p className="text-sm text-[#4B5563] mt-1">
            Track leftover seed counts, viability years, cost per seed, and actual growth metrics
            for every purchased lot.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={displayedLots.length === 0}
            onClick={handleExportCsv}
            className="px-3.5 py-2 text-sm font-medium text-[#111827] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            disabled={varieties.length === 0 || vendors.length === 0}
            onClick={openNew}
            className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Add seed lot
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#EAECEF] rounded-md">
          {(
            [
              ['all', 'All'],
              ['active', 'Active'],
              ['low', 'Low'],
              ['expiring', 'Expiring'],
              ['expired', 'Expired'],
              ['empty', 'Empty'],
            ] as ['all' | LotStatus, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                filter === key
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {seedLots.length > 0 && (
            <span className="text-xs text-[#6B7280] font-mono tabular-nums mr-1">
              {displayedLots.length} of {seedLots.length}
            </span>
          )}
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="h-9 px-3 text-xs font-medium text-[#4B5563] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] hover:text-[#111827] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear filters
            </button>
          )}
          {seedLots.length > 0 && (
            <button
              type="button"
              onClick={() => setShowColFilters((prev) => !prev)}
              aria-pressed={showColFilters}
              className={`h-9 px-3 text-xs font-medium border rounded-md cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                showColFilters
                  ? 'bg-[#E9F2EE] border-[#1B4332]/30 text-[#1B4332]'
                  : 'bg-white border-[#D1D5DB] text-[#4B5563] hover:bg-[#F9FAFB]'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              Column filters
            </button>
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search type, variety, color, lot…"
            className="h-9 w-64 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827] placeholder:text-[#9CA3AF]"
          />
        </div>
      </div>

      {seedLots.length === 0 ? (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-12 text-center">
          <h2 className="text-base font-semibold text-[#111827]">No seed lots recorded yet</h2>
          <p className="text-sm text-[#4B5563] mt-1 max-w-md mx-auto">
            Seed lots are created automatically when you import a Google Sheet or mark a purchase
            order as received, or you can add one manually.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E5E7EB] rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                <th className="py-2.5 px-3" aria-sort={getAriaSort('variety')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('variety')}
                    className={`inline-flex items-center gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'variety' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Variety
                    {renderSortIcon('variety')}
                  </button>
                </th>
                <th className="py-2.5 px-3" aria-sort={getAriaSort('vendor')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('vendor')}
                    className={`inline-flex items-center gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'vendor' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Vendor / Lot
                    {renderSortIcon('vendor')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right" aria-sort={getAriaSort('leftover')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('leftover')}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'leftover' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Leftover
                    {renderSortIcon('leftover')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right" aria-sort={getAriaSort('viabilityYear')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('viabilityYear')}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'viabilityYear' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Viable Thru
                    {renderSortIcon('viabilityYear')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right" aria-sort={getAriaSort('costPerUnit')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('costPerUnit')}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'costPerUnit' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Cost / Unit
                    {renderSortIcon('costPerUnit')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right" aria-sort={getAriaSort('germPct')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('germPct')}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'germPct' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Germ %
                    {renderSortIcon('germPct')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right" aria-sort={getAriaSort('daysToSprout')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('daysToSprout')}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'daysToSprout' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Sprout
                    {renderSortIcon('daysToSprout')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right" aria-sort={getAriaSort('daysToBloom')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('daysToBloom')}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'daysToBloom' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Bloom
                    {renderSortIcon('daysToBloom')}
                  </button>
                </th>
                <th className="py-2.5 px-3" aria-sort={getAriaSort('status')}>
                  <button
                    type="button"
                    onClick={() => toggleSort('status')}
                    className={`inline-flex items-center gap-1 cursor-pointer whitespace-nowrap hover:text-[#111827] ${
                      sortCol === 'status' ? 'text-[#111827]' : ''
                    }`}
                  >
                    Status
                    {renderSortIcon('status')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>

              {showColFilters && (
                <tr className="border-b border-[#E5E7EB] bg-white text-xs">
                  <th className="py-1.5 px-3 font-normal">
                    <input
                      type="text"
                      value={colVariety}
                      onChange={(e) => setColVariety(e.target.value)}
                      placeholder="Filter variety…"
                      aria-label="Filter variety column"
                      className="h-7 w-full min-w-[120px] px-2 text-xs bg-white border border-[#D1D5DB] rounded text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1B4332]"
                    />
                  </th>
                  <th className="py-1.5 px-3 font-normal">
                    <input
                      type="text"
                      value={colVendor}
                      onChange={(e) => setColVendor(e.target.value)}
                      placeholder="Vendor / lot…"
                      aria-label="Filter vendor or lot column"
                      className="h-7 w-full min-w-[110px] px-2 text-xs bg-white border border-[#D1D5DB] rounded text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1B4332]"
                    />
                  </th>
                  <th className="py-1.5 px-3 font-normal text-right">
                    <input
                      type="text"
                      value={colLeftover}
                      onChange={(e) => setColLeftover(e.target.value)}
                      placeholder="≥ min"
                      title="Examples: 100 (≥100), <50, 10-100"
                      aria-label="Filter leftover count"
                      className="h-7 w-20 px-2 text-xs text-right font-mono tabular-nums bg-white border border-[#D1D5DB] rounded text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1B4332]"
                    />
                  </th>
                  <th className="py-1.5 px-3 font-normal text-right">
                    <select
                      value={colViableYear}
                      onChange={(e) => setColViableYear(e.target.value)}
                      aria-label="Filter viability year"
                      className="h-7 w-20 px-1.5 text-xs font-mono tabular-nums bg-white border border-[#D1D5DB] rounded text-[#111827] focus:outline-none focus:border-[#1B4332]"
                    >
                      <option value="all">All</option>
                      {availableViableYears.map((yr) => (
                        <option key={yr} value={String(yr)}>
                          {yr}
                        </option>
                      ))}
                    </select>
                  </th>
                  <th className="py-1.5 px-3 font-normal text-right">
                    <input
                      type="text"
                      value={colCost}
                      onChange={(e) => setColCost(e.target.value)}
                      placeholder="≤ $"
                      title="Examples: 0.05 (≤$0.05), >0.10, 0.02-0.08"
                      aria-label="Filter cost per unit"
                      className="h-7 w-20 px-2 text-xs text-right font-mono tabular-nums bg-white border border-[#D1D5DB] rounded text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1B4332]"
                    />
                  </th>
                  <th className="py-1.5 px-3 font-normal text-right">
                    <input
                      type="text"
                      value={colGerm}
                      onChange={(e) => setColGerm(e.target.value)}
                      placeholder="≥ %"
                      title="Examples: 80 (≥80%), <70, 75-95"
                      aria-label="Filter germination percentage"
                      className="h-7 w-16 px-2 text-xs text-right font-mono tabular-nums bg-white border border-[#D1D5DB] rounded text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1B4332]"
                    />
                  </th>
                  <th className="py-1.5 px-3 font-normal text-right">
                    <input
                      type="text"
                      value={colSprout}
                      onChange={(e) => setColSprout(e.target.value)}
                      placeholder="≤ d"
                      title="Examples: 14 (≤14d), >7, 7-14"
                      aria-label="Filter days to sprout"
                      className="h-7 w-16 px-2 text-xs text-right font-mono tabular-nums bg-white border border-[#D1D5DB] rounded text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1B4332]"
                    />
                  </th>
                  <th className="py-1.5 px-3 font-normal text-right">
                    <input
                      type="text"
                      value={colBloom}
                      onChange={(e) => setColBloom(e.target.value)}
                      placeholder="≤ d"
                      title="Examples: 90 (≤90d), 60-90"
                      aria-label="Filter days to bloom"
                      className="h-7 w-16 px-2 text-xs text-right font-mono tabular-nums bg-white border border-[#D1D5DB] rounded text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1B4332]"
                    />
                  </th>
                  <th className="py-1.5 px-3 font-normal">
                    <select
                      value={filter}
                      onChange={(e) => setFilter(e.target.value as 'all' | LotStatus)}
                      aria-label="Filter status column"
                      className="h-7 w-full min-w-[96px] px-1.5 text-xs bg-white border border-[#D1D5DB] rounded text-[#111827] focus:outline-none focus:border-[#1B4332]"
                    >
                      <option value="all">All</option>
                      <option value="active">Active</option>
                      <option value="low">Low Stock</option>
                      <option value="expiring">Expiring Soon</option>
                      <option value="expired">Expired</option>
                      <option value="empty">Empty</option>
                    </select>
                  </th>
                  <th className="py-1.5 px-3 font-normal text-right">
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className="text-[11px] font-medium text-[#1B4332] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Reset
                      </button>
                    )}
                  </th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] text-sm">
              {displayedLots.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 px-4 text-center">
                    <p className="text-sm font-medium text-[#111827]">
                      No seed lots match these filters
                    </p>
                    <p className="text-xs text-[#6B7280] mt-1">
                      Adjust a column filter or reset all filters to view your full inventory.
                    </p>
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="mt-3 px-3 py-1.5 text-xs font-medium text-[#1B4332] bg-[#E9F2EE] rounded-md hover:bg-[#D8EAE2] cursor-pointer"
                    >
                      Clear all filters
                    </button>
                  </td>
                </tr>
              ) : (
                displayedLots.map(
                  ({
                    lot,
                    vendorName,
                    itemMeta,
                    isSeed,
                    varietyLabel,
                    germPct,
                    daysToSprout,
                    daysToBloom,
                  }) => {
                    const statusMeta = STATUS_LABEL[lot.status];
                    return (
                      <tr key={lot.id} className="hover:bg-[#F9FAFB]">
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-[#111827]">{varietyLabel}</div>
                          <div className="text-xs text-[#6B7280]">
                            {!isSeed && `${itemMeta.label} · `}
                            {lot.storageLocation || '—'} · {lot.seasonYear}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="text-[#374151]">{vendorName}</div>
                          <div className="text-xs font-mono text-[#6B7280]">
                            {lot.lotCode || '—'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#111827]">
                          {formatNumber(lot.leftoverSeeds)}
                          <span className="text-xs text-[#9CA3AF]">
                            /{formatNumber(lot.originalSeeds)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#374151]">
                          {lot.viabilityYear}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#374151]">
                          {formatCostPerSeed(lot.costPerSeedCents)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#374151]">
                          {germPct !== null ? `${germPct}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#4B5563]">
                          {daysToSprout !== null ? `${daysToSprout}d` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#4B5563]">
                          {daysToBloom !== null ? `${daysToBloom}d` : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-xs font-medium whitespace-nowrap ${statusMeta.className}`}
                        >
                          {statusMeta.text}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onLogSowing(lot.id)}
                            className="p-1.5 text-[#1B4332] hover:bg-[#E9F2EE] rounded cursor-pointer"
                            title="Log sowing / germination"
                            aria-label="Log sowing"
                          >
                            <Sprout className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(lot)}
                            className="p-1.5 text-[#4B5563] hover:text-[#111827] cursor-pointer ml-0.5"
                            aria-label="Edit lot"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(lot)}
                              className="p-1.5 text-[#6B7280] hover:text-[#DC2626] cursor-pointer ml-0.5"
                              aria-label="Delete lot"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  }
                )
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Seed Lot Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="w-full max-w-lg bg-white border border-[#E5E7EB] rounded-lg shadow-lg p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                {editing ? 'Update Seed Lot' : 'Add Seed Lot'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Variety</label>
                <select
                  value={varietyId}
                  disabled={Boolean(editing && !isOwner)}
                  onChange={(e) => setVarietyId(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                >
                  {varieties.map((v) => (
                    <option key={v.id} value={v.id}>
                      {formatVarietyLabel(v)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Vendor</label>
                <select
                  value={vendorId}
                  disabled={Boolean(editing && !isOwner)}
                  onChange={(e) => setVendorId(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                >
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Lot code</label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={Boolean(editing && !isOwner)}
                  value={lotCode}
                  onChange={(e) => setLotCode(e.target.value)}
                  placeholder="e.g., J2026-04"
                  className="w-full h-9 px-3 text-sm font-mono border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Viability year
                </label>
                <input
                  type="number"
                  min={2000}
                  max={2120}
                  disabled={Boolean(editing && !isOwner)}
                  value={viabilityYear}
                  onChange={(e) => setViabilityYear(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Original seed count
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={Boolean(editing && !isOwner)}
                  value={originalSeeds}
                  onChange={(e) => setOriginalSeeds(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Leftover seed count
                </label>
                <input
                  type="number"
                  min={0}
                  value={leftoverSeeds}
                  onChange={(e) => setLeftoverSeeds(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Pack cost ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={Boolean(editing && !isOwner)}
                  value={packCost}
                  onChange={(e) => setPackCost(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Allocated shipping ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={Boolean(editing && !isOwner)}
                  value={allocShip}
                  onChange={(e) => setAllocShip(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Purchase date
                </label>
                <input
                  type="date"
                  disabled={Boolean(editing && !isOwner)}
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Storage location
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={storage}
                  onChange={(e) => setStorage(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                />
              </div>
            </div>
            {editing && (
              <p className="text-xs text-[#6B7280] font-mono tabular-nums">
                Recorded cost: {formatCurrency(editing.packCostCents)} +{' '}
                {formatCurrency(editing.allocatedShippingCents)} ship (
                {formatCostPerSeed(editing.costPerSeedCents)}/seed)
              </p>
            )}
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Notes</label>
              <textarea
                rows={2}
                maxLength={1000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D1D5DB] rounded-md"
              />
            </div>
            {formErr && <p className="text-xs text-[#DC2626]">{formErr}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-[#374151] bg-white border border-[#D1D5DB] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save lot'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete seed lot?"
        description={`Remove lot ${deleteTarget?.lotCode || ''} (${
          deleteTarget ? formatVarietyLabel(varMap.get(deleteTarget.varietyId)) : ''
        }) from inventory? This cannot be undone.`}
        confirmLabel="Delete"
        destructive
        busy={saving}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
