import { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Sprout, Trash2, X } from 'lucide-react';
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

  const filteredLots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return seedLots.filter((lot) => {
      if (filter !== 'all' && lot.status !== filter) return false;
      if (!q) return true;
      const v = varMap.get(lot.varietyId);
      const vCrop = (v?.cropType || '').toLowerCase();
      const vName = v?.name.toLowerCase() || '';
      const vColor = (v?.color || '').toLowerCase();
      const vItem = getItemTypeMeta(v?.itemType).label.toLowerCase();
      const vndName = vndMap.get(lot.vendorId)?.name.toLowerCase() || '';
      return (
        vCrop.includes(q) ||
        vName.includes(q) ||
        vColor.includes(q) ||
        vItem.includes(q) ||
        vndName.includes(q) ||
        lot.lotCode.toLowerCase().includes(q) ||
        lot.storageLocation.toLowerCase().includes(q)
      );
    });
  }, [seedLots, filter, search, varMap, vndMap]);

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
      filteredLots.map((lot) => {
        const v = varMap.get(lot.varietyId);
        const st = statsMap.get(lot.varietyId);
        const seed = isSeedItem(v);
        return [
          getItemTypeMeta(v?.itemType).label,
          v?.cropType || '',
          v?.name || '',
          v?.color || '',
          vndMap.get(lot.vendorId)?.name || '',
          lot.lotCode,
          lot.seasonYear,
          lot.originalSeeds,
          lot.leftoverSeeds,
          lot.viabilityYear,
          (lot.costPerSeedCents / 100).toFixed(4),
          seed ? st?.avgGermPct ?? v?.defaultGermPct ?? '' : '',
          seed ? st?.avgDaysToSprout ?? '' : '',
          st?.avgDaysToBloom ?? '',
          lot.storageLocation,
          lot.status,
        ];
      })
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
            disabled={filteredLots.length === 0}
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
      <div className="flex flex-wrap items-center justify-between gap-4">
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

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search type, variety, color, lot…"
          className="h-9 w-64 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827] placeholder:text-[#9CA3AF]"
        />
      </div>

      {filteredLots.length === 0 ? (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-12 text-center">
          <h2 className="text-base font-semibold text-[#111827]">
            {seedLots.length === 0 ? 'No seed lots recorded yet' : 'No seed lots match this filter'}
          </h2>
          <p className="text-sm text-[#4B5563] mt-1 max-w-md mx-auto">
            {seedLots.length === 0
              ? 'Seed lots are created automatically when you import a Google Sheet or mark a purchase order as received, or you can add one manually.'
              : 'Clear your search or choose another status filter.'}
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E5E7EB] rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                <th className="py-2.5 px-4">Variety</th>
                <th className="py-2.5 px-4">Vendor / Lot</th>
                <th className="py-2.5 px-4 text-right">Leftover</th>
                <th className="py-2.5 px-4 text-right">Viable Thru</th>
                <th className="py-2.5 px-4 text-right">Cost / Unit</th>
                <th className="py-2.5 px-4 text-right">Germ %</th>
                <th className="py-2.5 px-4 text-right">Sprout</th>
                <th className="py-2.5 px-4 text-right">Bloom</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] text-sm">
              {filteredLots.map((lot) => {
                const v = varMap.get(lot.varietyId);
                const vnd = vndMap.get(lot.vendorId);
                const st = statsMap.get(lot.varietyId);
                const seed = isSeedItem(v);
                const itemMeta = getItemTypeMeta(v?.itemType);
                const statusMeta = STATUS_LABEL[lot.status];
                return (
                  <tr key={lot.id} className="hover:bg-[#F9FAFB]">
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-[#111827]">
                        {formatVarietyLabel(v)}
                      </div>
                      <div className="text-xs text-[#6B7280]">
                        {!seed && `${itemMeta.label} · `}
                        {lot.storageLocation || '—'} · {lot.seasonYear}
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="text-[#374151]">{vnd?.name || 'Unknown'}</div>
                      <div className="text-xs font-mono text-[#6B7280]">{lot.lotCode || '—'}</div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#111827]">
                      {formatNumber(lot.leftoverSeeds)}
                      <span className="text-xs text-[#9CA3AF]">
                        /{formatNumber(lot.originalSeeds)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                      {lot.viabilityYear}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                      {formatCostPerSeed(lot.costPerSeedCents)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                      {seed ? `${st?.avgGermPct ?? v?.defaultGermPct ?? '—'}%` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {seed && st?.avgDaysToSprout !== null && st?.avgDaysToSprout !== undefined
                        ? `${st.avgDaysToSprout}d`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {st?.avgDaysToBloom !== null && st?.avgDaysToBloom !== undefined
                        ? `${st.avgDaysToBloom}d`
                        : '—'}
                    </td>
                    <td className={`py-2.5 px-4 text-xs font-medium whitespace-nowrap ${statusMeta.className}`}>
                      {statusMeta.text}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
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
              })}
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
