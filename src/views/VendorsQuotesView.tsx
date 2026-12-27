import { useMemo, useState } from 'react';
import { Plus, Trash2, Edit3, X } from 'lucide-react';
import {
  ItemType,
  MemberRole,
  ShippingTier,
  Variety,
  Vendor,
  VendorQuote,
  Workspace,
} from '../types/seedledger';
import {
  CROP_CATEGORIES,
  DEFAULT_VIABILITY_BY_CATEGORY,
  formatCostPerSeed,
  formatCurrency,
  formatVarietyLabel,
  getItemType,
  getItemTypeMeta,
  ITEM_TYPES,
  parseDollarsToCents,
  parsePositiveInt,
} from '../lib/format';
import {
  removeVariety,
  removeVendor,
  removeVendorQuote,
  saveVariety,
  saveVendor,
  saveVendorQuote,
} from '../lib/workspaceStore';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface VendorsQuotesViewProps {
  workspace: Workspace;
  userId: string;
  role: MemberRole;
  vendors: Vendor[];
  varieties: Variety[];
  quotes: VendorQuote[];
  onRefresh: () => Promise<void>;
}

export function VendorsQuotesView({
  workspace,
  userId,
  role,
  vendors,
  varieties,
  quotes,
  onRefresh,
}: VendorsQuotesViewProps) {
  const isOwner = role === 'owner';
  const [tab, setTab] = useState<'quotes' | 'vendors'>('quotes');
  const [search, setSearch] = useState('');
  const [cropTypeFilter, setCropTypeFilter] = useState('all');
  const [itemTypeFilter, setItemTypeFilter] = useState<'all' | ItemType>('all');

  // Vendor modal state
  const [vendorModalOpen, setVendorModalOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [vName, setVName] = useState('');
  const [vWeb, setVWeb] = useState('');
  const [vFlat, setVFlat] = useState('0');
  const [vFreeMin, setVFreeMin] = useState('0');
  const [vLead, setVLead] = useState('7');
  const [vNotes, setVNotes] = useState('');
  const [vTiers, setVTiers] = useState<{ min: string; max: string; ship: string }[]>([]);

  // Variety modal state
  const [varModalOpen, setVarModalOpen] = useState(false);
  const [editingVar, setEditingVar] = useState<Variety | null>(null);
  const [varCropType, setVarCropType] = useState('');
  const [varName, setVarName] = useState('');
  const [varColor, setVarColor] = useState('');
  const [varItemType, setVarItemType] = useState<ItemType>('seed');
  const [varCat, setVarCat] = useState(CROP_CATEGORIES[0]);
  const [varGerm, setVarGerm] = useState('85');
  const [varSprout, setVarSprout] = useState('7');
  const [varBloom, setVarBloom] = useState('75');
  const [varViab, setVarViab] = useState('3');
  const [varTarget, setVarTarget] = useState('100');
  const [varBuffer, setVarBuffer] = useState(String(workspace.defaultBufferPct));
  const [varNotes, setVarNotes] = useState('');

  // Quote modal state
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [editingQuote, setEditingQuote] = useState<VendorQuote | null>(null);
  const [qVarId, setQVarId] = useState('');
  const [qVendorId, setQVendorId] = useState('');
  const [qPackLabel, setQPackLabel] = useState('');
  const [qSeeds, setQSeeds] = useState('100');
  const [qPrice, setQPrice] = useState('');
  const [qSeason, setQSeason] = useState(String(workspace.defaultSeason));
  const [qStock, setQStock] = useState(true);
  const [qSource, setQSource] = useState('Catalog');

  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'vendor' | 'variety' | 'quote';
    id: string;
    label: string;
  } | null>(null);

  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const cropTypes = useMemo(() => {
    const set = new Set<string>();
    for (const v of varieties) {
      const ct = (v.cropType || '').trim();
      if (ct) set.add(ct);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [varieties]);

  const presentItemTypes = useMemo(() => {
    const set = new Set<ItemType>();
    for (const v of varieties) {
      set.add(getItemType(v));
    }
    return ITEM_TYPES.filter((t) => set.has(t.value));
  }, [varieties]);

  const filteredVarieties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return varieties.filter((v) => {
      if (itemTypeFilter !== 'all' && getItemType(v) !== itemTypeFilter) {
        return false;
      }
      if (cropTypeFilter !== 'all' && (v.cropType || '').trim() !== cropTypeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (v.cropType || '').toLowerCase().includes(q) ||
        v.name.toLowerCase().includes(q) ||
        (v.color || '').toLowerCase().includes(q) ||
        getItemTypeMeta(v.itemType).label.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q)
      );
    });
  }, [varieties, search, cropTypeFilter, itemTypeFilter]);

  const openNewVendor = () => {
    setEditingVendor(null);
    setVName('');
    setVWeb('');
    setVFlat('9.95');
    setVFreeMin('0');
    setVLead('7');
    setVNotes('');
    setVTiers([]);
    setFormErr(null);
    setVendorModalOpen(true);
  };

  const openEditVendor = (v: Vendor) => {
    setEditingVendor(v);
    setVName(v.name);
    setVWeb(v.website);
    setVFlat((v.flatShippingCents / 100).toFixed(2));
    setVFreeMin((v.freeShippingMinCents / 100).toFixed(2));
    setVLead(String(v.leadTimeDays));
    setVNotes(v.notes);
    setVTiers(
      (v.tiers || []).map((t) => ({
        min: (t.minSubtotalCents / 100).toFixed(2),
        max: t.maxSubtotalCents === null ? '' : (t.maxSubtotalCents / 100).toFixed(2),
        ship: (t.shippingCents / 100).toFixed(2),
      }))
    );
    setFormErr(null);
    setVendorModalOpen(true);
  };

  const handleSaveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vName.trim()) {
      setFormErr('Vendor name is required.');
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      const tiers: ShippingTier[] = vTiers
        .filter((t) => t.ship.trim() !== '')
        .slice(0, 12)
        .map((t) => ({
          minSubtotalCents: parseDollarsToCents(t.min),
          maxSubtotalCents: t.max.trim() === '' ? null : parseDollarsToCents(t.max),
          shippingCents: parseDollarsToCents(t.ship),
        }));
      await saveVendor(
        workspace.id,
        userId,
        {
          id: editingVendor?.id,
          name: vName,
          website: vWeb,
          flatShippingCents: parseDollarsToCents(vFlat),
          freeShippingMinCents: parseDollarsToCents(vFreeMin),
          tiers,
          leadTimeDays: parsePositiveInt(vLead, 7),
          notes: vNotes,
        },
        Boolean(editingVendor),
        isOwner
      );
      setVendorModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Could not save vendor.');
    } finally {
      setSaving(false);
    }
  };

  const openNewVariety = () => {
    setEditingVar(null);
    setVarCropType('');
    setVarName('');
    setVarColor('');
    setVarItemType('seed');
    setVarCat(CROP_CATEGORIES[0]);
    setVarGerm('85');
    setVarSprout('7');
    setVarBloom('75');
    setVarViab('3');
    setVarTarget('100');
    setVarBuffer(String(workspace.defaultBufferPct));
    setVarNotes('');
    setFormErr(null);
    setVarModalOpen(true);
  };

  const openEditVariety = (v: Variety) => {
    setEditingVar(v);
    setVarCropType(v.cropType || '');
    setVarName(v.name);
    setVarColor(v.color || '');
    setVarItemType(getItemType(v));
    setVarCat(v.category);
    setVarGerm(String(v.defaultGermPct));
    setVarSprout(String(v.typicalDaysToSprout));
    setVarBloom(String(v.typicalDaysToBloom));
    setVarViab(String(v.viabilityYears));
    setVarTarget(String(v.targetPlants));
    setVarBuffer(String(v.safetyBufferPct));
    setVarNotes(v.notes);
    setFormErr(null);
    setVarModalOpen(true);
  };

  const handleSaveVariety = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!varName.trim()) {
      setFormErr('Variety name is required.');
      return;
    }
    setSaving(true);
    setFormErr(null);
    const meta = getItemTypeMeta(varItemType);
    try {
      await saveVariety(
        workspace.id,
        userId,
        {
          id: editingVar?.id,
          cropType: varCropType,
          name: varName,
          color: varColor,
          itemType: varItemType,
          category: varCat,
          defaultGermPct: meta.isSeed ? parsePositiveInt(varGerm, 85) : 100,
          typicalDaysToSprout: parsePositiveInt(varSprout, 0),
          typicalDaysToBloom: parsePositiveInt(varBloom, 0),
          viabilityYears: Math.max(1, parsePositiveInt(varViab, meta.isSeed ? 3 : 1)),
          targetPlants: parsePositiveInt(varTarget, 0),
          safetyBufferPct: parsePositiveInt(varBuffer, workspace.defaultBufferPct),
          notes: varNotes,
        },
        Boolean(editingVar),
        isOwner
      );
      setVarModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Could not save variety.');
    } finally {
      setSaving(false);
    }
  };

  const openNewQuote = (defaultVarietyId?: string) => {
    setEditingQuote(null);
    setQVarId(defaultVarietyId || varieties[0]?.id || '');
    setQVendorId(vendors[0]?.id || '');
    setQPackLabel('500 seeds');
    setQSeeds('500');
    setQPrice('');
    setQSeason(String(workspace.defaultSeason));
    setQStock(true);
    setQSource('Catalog');
    setFormErr(null);
    setQuoteModalOpen(true);
  };

  const openEditQuote = (q: VendorQuote) => {
    setEditingQuote(q);
    setQVarId(q.varietyId);
    setQVendorId(q.vendorId);
    setQPackLabel(q.packLabel);
    setQSeeds(String(q.seedsPerPack));
    setQPrice((q.priceCents / 100).toFixed(2));
    setQSeason(String(q.seasonYear));
    setQStock(q.inStock);
    setQSource(q.source);
    setFormErr(null);
    setQuoteModalOpen(true);
  };

  const handleSaveQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qVarId || !qVendorId) {
      setFormErr('Choose both a variety and a vendor.');
      return;
    }
    const seeds = parsePositiveInt(qSeeds, 0);
    if (seeds <= 0) {
      setFormErr('Seeds per pack must be at least 1.');
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      await saveVendorQuote(
        workspace.id,
        userId,
        {
          id: editingQuote?.id,
          varietyId: qVarId,
          vendorId: qVendorId,
          packLabel: qPackLabel || `${seeds} seeds`,
          seedsPerPack: seeds,
          priceCents: parseDollarsToCents(qPrice),
          seasonYear: parsePositiveInt(qSeason, workspace.defaultSeason),
          inStock: qStock,
          source: qSource,
        },
        Boolean(editingQuote)
      );
      setQuoteModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Could not save quote.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      if (deleteTarget.type === 'vendor') await removeVendor(workspace.id, deleteTarget.id);
      if (deleteTarget.type === 'variety') await removeVariety(workspace.id, deleteTarget.id);
      if (deleteTarget.type === 'quote') await removeVendorQuote(workspace.id, deleteTarget.id);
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
          <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">
            Vendors &amp; Quotes
          </h1>
          <p className="text-sm text-[#4B5563] mt-1">
            Compare cost per seed across packet sizes and configure each supplier’s shipping tiers
            and free-shipping minimums.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openNewVendor}
            className="px-3.5 py-2 text-sm font-medium text-[#111827] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add vendor
          </button>
          <button
            type="button"
            onClick={openNewVariety}
            className="px-3.5 py-2 text-sm font-medium text-[#111827] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add variety
          </button>
          <button
            type="button"
            onClick={() => openNewQuote()}
            disabled={vendors.length === 0 || varieties.length === 0}
            className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Add quote
          </button>
        </div>
      </div>

      {/* Segmented switcher & search */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-[#EAECEF] rounded-md">
          <button
            type="button"
            onClick={() => setTab('quotes')}
            className={`px-3.5 py-1.5 text-sm font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'quotes'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            Varieties &amp; Quotes ({varieties.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('vendors')}
            className={`px-3.5 py-1.5 text-sm font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'vendors'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            Suppliers &amp; Shipping ({vendors.length})
          </button>
        </div>

        {tab === 'quotes' && (
          <div className="flex flex-wrap items-center gap-2">
            {presentItemTypes.length > 1 && (
              <select
                aria-label="Filter by item type"
                value={itemTypeFilter}
                onChange={(e) => setItemTypeFilter(e.target.value as 'all' | ItemType)}
                className="h-9 px-2.5 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
              >
                <option value="all">All materials</option>
                {presentItemTypes.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.plural}
                  </option>
                ))}
              </select>
            )}
            {cropTypes.length > 1 && (
              <select
                aria-label="Filter by crop type"
                value={cropTypeFilter}
                onChange={(e) => setCropTypeFilter(e.target.value)}
                className="h-9 px-2.5 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
              >
                <option value="all">All types</option>
                {cropTypes.map((ct) => (
                  <option key={ct} value={ct}>
                    {ct}
                  </option>
                ))}
              </select>
            )}
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter type, variety, color…"
              className="h-9 w-64 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827] placeholder:text-[#9CA3AF]"
            />
          </div>
        )}
      </div>

      {tab === 'vendors' ? (
        vendors.length === 0 ? (
          <div className="bg-white border border-[#E5E7EB] rounded-lg p-12 text-center">
            <h2 className="text-base font-semibold text-[#111827]">No seed vendors yet</h2>
            <p className="text-sm text-[#4B5563] mt-1 mb-5 max-w-md mx-auto">
              Add suppliers with their flat shipping charge, free-shipping minimum, or tiered
              shipping brackets so SeedLedger can calculate true landed order totals.
            </p>
            <button
              type="button"
              onClick={openNewVendor}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer"
            >
              Add your first vendor
            </button>
          </div>
        ) : (
          <div className="bg-white border border-[#E5E7EB] rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                  <th className="py-2.5 px-4">Supplier</th>
                  <th className="py-2.5 px-4 text-right">Flat Shipping</th>
                  <th className="py-2.5 px-4 text-right">Free Shipping Over</th>
                  <th className="py-2.5 px-4 text-right">Tiers</th>
                  <th className="py-2.5 px-4 text-right">Lead Time</th>
                  <th className="py-2.5 px-4 text-right">Quotes</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] text-sm">
                {vendors.map((v) => {
                  const qCount = quotes.filter((q) => q.vendorId === v.id).length;
                  return (
                    <tr key={v.id} className="hover:bg-[#F9FAFB]">
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#111827]">{v.name}</div>
                        {v.notes && (
                          <div className="text-xs text-[#6B7280] mt-0.5 truncate max-w-xs">
                            {v.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#111827]">
                        {v.flatShippingCents === 0 ? 'Free' : formatCurrency(v.flatShippingCents)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#374151]">
                        {v.freeShippingMinCents > 0
                          ? formatCurrency(v.freeShippingMinCents)
                          : 'None'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                        {v.tiers?.length || 0}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                        {v.leadTimeDays}d
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                        {qCount}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditVendor(v)}
                          className="p-1.5 text-[#4B5563] hover:text-[#111827] cursor-pointer"
                          aria-label={`Edit ${v.name}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({ type: 'vendor', id: v.id, label: v.name })
                            }
                            className="p-1.5 text-[#6B7280] hover:text-[#DC2626] cursor-pointer ml-1"
                            aria-label={`Delete ${v.name}`}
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
        )
      ) : filteredVarieties.length === 0 ? (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-12 text-center">
          <h2 className="text-base font-semibold text-[#111827]">
            {varieties.length === 0 ? 'No varieties tracked yet' : 'No matching varieties'}
          </h2>
          <p className="text-sm text-[#4B5563] mt-1 mb-5 max-w-md mx-auto">
            {varieties.length === 0
              ? 'Add a flower or crop variety manually, or import your past Google Spreadsheets to populate varieties and vendor quotes automatically.'
              : 'Try a different search term.'}
          </p>
          {varieties.length === 0 && (
            <button
              type="button"
              onClick={openNewVariety}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer"
            >
              Add your first variety
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredVarieties.map((variety) => {
            const varQuotes = quotes
              .filter((q) => q.varietyId === variety.id)
              .map((q) => ({
                q,
                vendorName: vendorMap.get(q.vendorId)?.name || 'Unknown',
                cps: q.seedsPerPack > 0 ? q.priceCents / q.seedsPerPack : Infinity,
              }))
              .sort((a, b) => a.cps - b.cps);
            const lowestCps = varQuotes.length > 0 ? varQuotes[0].cps : null;
            const itemMeta = getItemTypeMeta(variety.itemType);

            return (
              <section
                key={variety.id}
                className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden"
              >
                <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">
                      {formatVarietyLabel(variety)}
                    </h2>
                    <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                      {itemMeta.label}
                      <span className="mx-1.5">·</span>
                      {variety.category}
                      {itemMeta.isSeed && (
                        <>
                          <span className="mx-1.5">·</span>
                          Default germ {variety.defaultGermPct}%
                        </>
                      )}
                      {itemMeta.isSeed && variety.typicalDaysToSprout > 0 && (
                        <>
                          <span className="mx-1.5">·</span>
                          {variety.typicalDaysToSprout}d to sprout
                        </>
                      )}
                      {variety.typicalDaysToBloom > 0 && (
                        <>
                          <span className="mx-1.5">·</span>
                          {variety.typicalDaysToBloom}d to bloom
                        </>
                      )}
                      {itemMeta.isSeed && (
                        <>
                          <span className="mx-1.5">·</span>
                          Viable {variety.viabilityYears} yr{variety.viabilityYears === 1 ? '' : 's'}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openNewQuote(variety.id)}
                      disabled={vendors.length === 0}
                      className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      + Add quote
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditVariety(variety)}
                      className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                      aria-label={`Edit ${formatVarietyLabel(variety)}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            type: 'variety',
                            id: variety.id,
                            label: formatVarietyLabel(variety),
                          })
                        }
                        className="p-1 text-[#6B7280] hover:text-[#DC2626] cursor-pointer"
                        aria-label={`Delete ${formatVarietyLabel(variety)}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {varQuotes.length === 0 ? (
                  <p className="px-5 py-4 text-xs text-[#6B7280]">
                    No vendor quotes recorded yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#6B7280]">
                          <th className="py-2 px-5">Vendor</th>
                          <th className="py-2 px-4">Pack Size</th>
                          <th className="py-2 px-4 text-right">
                            {itemMeta.isSeed ? 'Seeds / Pack' : 'Units / Pack'}
                          </th>
                          <th className="py-2 px-4 text-right">Pack Price</th>
                          <th className="py-2 px-4 text-right">
                            {itemMeta.isSeed ? 'Cost / Seed' : `Cost / ${itemMeta.label}`}
                          </th>
                          <th className="py-2 px-4 text-right">Season</th>
                          <th className="py-2 px-4">Status</th>
                          <th className="py-2 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E7EB] text-sm">
                        {varQuotes.map(({ q, vendorName, cps }) => {
                          const isBest = lowestCps !== null && cps === lowestCps && q.inStock;
                          return (
                            <tr key={q.id} className="hover:bg-[#F9FAFB]">
                              <td className="py-2.5 px-5 font-medium text-[#111827]">
                                {vendorName}
                              </td>
                              <td className="py-2.5 px-4 text-[#4B5563]">{q.packLabel}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                                {q.seedsPerPack.toLocaleString()}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#111827]">
                                {formatCurrency(q.priceCents)}
                              </td>
                              <td
                                className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${
                                  isBest ? 'text-[#16A34A]' : 'text-[#111827]'
                                }`}
                              >
                                {formatCostPerSeed(cps)}
                                {isBest && (
                                  <span className="ml-2 text-xs font-sans font-normal text-[#16A34A]">
                                    Lowest
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#6B7280]">
                                {q.seasonYear}
                              </td>
                              <td className="py-2.5 px-4 text-xs text-[#4B5563]">
                                {q.inStock ? 'In stock' : 'Out of stock'}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                {isOwner && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openEditQuote(q)}
                                      className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                                      aria-label="Edit quote"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDeleteTarget({
                                          type: 'quote',
                                          id: q.id,
                                          label: `${vendorName} ${q.packLabel}`,
                                        })
                                      }
                                      className="p-1 text-[#6B7280] hover:text-[#DC2626] cursor-pointer ml-1"
                                      aria-label="Delete quote"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Vendor Modal */}
      {vendorModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveVendor}
            className="w-full max-w-lg bg-white border border-[#E5E7EB] rounded-lg shadow-lg p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                {editingVendor ? 'Edit Vendor & Shipping' : 'Add Vendor'}
              </h2>
              <button
                type="button"
                onClick={() => setVendorModalOpen(false)}
                className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#374151] mb-1">Vendor name</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  disabled={Boolean(editingVendor && !isOwner)}
                  value={vName}
                  onChange={(e) => setVName(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Flat shipping ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={Boolean(editingVendor && !isOwner)}
                  value={vFlat}
                  onChange={(e) => setVFlat(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Free shipping minimum ($ — 0 = none)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={Boolean(editingVendor && !isOwner)}
                  value={vFreeMin}
                  onChange={(e) => setVFreeMin(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Lead time (days)
                </label>
                <input
                  type="number"
                  min="0"
                  disabled={Boolean(editingVendor && !isOwner)}
                  value={vLead}
                  onChange={(e) => setVLead(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Website</label>
                <input
                  type="text"
                  maxLength={300}
                  disabled={Boolean(editingVendor && !isOwner)}
                  value={vWeb}
                  onChange={(e) => setVWeb(e.target.value)}
                  placeholder="https://"
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
            </div>

            {(!editingVendor || isOwner) && (
              <div className="pt-2 border-t border-[#E5E7EB] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151]">
                    Optional tiered shipping brackets
                  </span>
                  <button
                    type="button"
                    disabled={vTiers.length >= 12}
                    onClick={() =>
                      setVTiers((prev) => [...prev, { min: '0', max: '', ship: '9.95' }])
                    }
                    className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer"
                  >
                    + Add bracket
                  </button>
                </div>
                {vTiers.map((t, idx) => (
                  <div key={idx} className="grid grid-cols-7 gap-2 items-center">
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Min $"
                      value={t.min}
                      onChange={(e) =>
                        setVTiers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, min: e.target.value } : row))
                        )
                      }
                      className="col-span-2 h-8 px-2 text-xs font-mono border border-[#D1D5DB] rounded"
                    />
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Max $ (opt)"
                      value={t.max}
                      onChange={(e) =>
                        setVTiers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, max: e.target.value } : row))
                        )
                      }
                      className="col-span-2 h-8 px-2 text-xs font-mono border border-[#D1D5DB] rounded"
                    />
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Ship $"
                      value={t.ship}
                      onChange={(e) =>
                        setVTiers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, ship: e.target.value } : row))
                        )
                      }
                      className="col-span-2 h-8 px-2 text-xs font-mono border border-[#D1D5DB] rounded"
                    />
                    <button
                      type="button"
                      onClick={() => setVTiers((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-[#6B7280] hover:text-[#DC2626] justify-self-center cursor-pointer"
                      aria-label="Remove bracket"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Notes</label>
              <textarea
                rows={2}
                maxLength={1000}
                value={vNotes}
                onChange={(e) => setVNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D1D5DB] rounded-md"
              />
            </div>

            {formErr && <p className="text-xs text-[#DC2626]">{formErr}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVendorModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-[#374151] bg-white border border-[#D1D5DB] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save vendor'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Variety Modal */}
      {varModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveVariety}
            className="w-full max-w-lg bg-white border border-[#E5E7EB] rounded-lg shadow-lg p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                {editingVar ? 'Edit Variety' : 'Add Variety'}
              </h2>
              <button
                type="button"
                onClick={() => setVarModalOpen(false)}
                className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Type / Crop
                </label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varCropType}
                  onChange={(e) => setVarCropType(e.target.value)}
                  placeholder="e.g., Snapdragon"
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Color</label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varColor}
                  onChange={(e) => setVarColor(e.target.value)}
                  placeholder="e.g., Red, White, Pink"
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Variety / Series
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varName}
                  onChange={(e) => setVarName(e.target.value)}
                  placeholder="e.g., Potomac, Madam Butterfly"
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Item type
                </label>
                <select
                  value={varItemType}
                  disabled={Boolean(editingVar && !isOwner)}
                  onChange={(e) => {
                    const next = e.target.value as ItemType;
                    setVarItemType(next);
                    if (!editingVar) {
                      setVarViab(getItemTypeMeta(next).isSeed ? '3' : '1');
                    }
                  }}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                >
                  {ITEM_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Category</label>
                <select
                  value={varCat}
                  disabled={Boolean(editingVar && !isOwner)}
                  onChange={(e) => {
                    setVarCat(e.target.value);
                    if (!editingVar && getItemTypeMeta(varItemType).isSeed) {
                      setVarViab(String(DEFAULT_VIABILITY_BY_CATEGORY[e.target.value] || 3));
                    }
                  }}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md disabled:bg-[#F9FAFB]"
                >
                  {CROP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Default germ rate (%)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varGerm}
                  onChange={(e) => setVarGerm(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Viability (years)
                </label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varViab}
                  onChange={(e) => setVarViab(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Typical days to sprout
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varSprout}
                  onChange={(e) => setVarSprout(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Typical days to bloom
                </label>
                <input
                  type="number"
                  min={0}
                  max={730}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varBloom}
                  onChange={(e) => setVarBloom(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Target plants ({workspace.defaultSeason})
                </label>
                <input
                  type="number"
                  min={0}
                  value={varTarget}
                  onChange={(e) => setVarTarget(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Safety buffer (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  disabled={Boolean(editingVar && !isOwner)}
                  value={varBuffer}
                  onChange={(e) => setVarBuffer(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Notes</label>
              <textarea
                rows={2}
                maxLength={1000}
                value={varNotes}
                onChange={(e) => setVarNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D1D5DB] rounded-md"
              />
            </div>
            {formErr && <p className="text-xs text-[#DC2626]">{formErr}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVarModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-[#374151] bg-white border border-[#D1D5DB] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save variety'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quote Modal */}
      {quoteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveQuote}
            className="w-full max-w-md bg-white border border-[#E5E7EB] rounded-lg shadow-lg p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                {editingQuote ? 'Edit Packet Quote' : 'Add Packet Quote'}
              </h2>
              <button
                type="button"
                onClick={() => setQuoteModalOpen(false)}
                className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Variety</label>
              <select
                value={qVarId}
                onChange={(e) => setQVarId(e.target.value)}
                required
                className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
              >
                <option value="">Select variety…</option>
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
                value={qVendorId}
                onChange={(e) => setQVendorId(e.target.value)}
                required
                className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
              >
                <option value="">Select vendor…</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Pack label</label>
                <input
                  type="text"
                  maxLength={80}
                  value={qPackLabel}
                  onChange={(e) => setQPackLabel(e.target.value)}
                  placeholder="e.g., 500 seeds"
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  {getItemTypeMeta(varieties.find((v) => v.id === qVarId)?.itemType).isSeed
                    ? 'Seeds per pack'
                    : 'Units per pack / tray'}
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={qSeeds}
                  onChange={(e) => setQSeeds(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Pack price ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={qPrice}
                  onChange={(e) => setQPrice(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Season year</label>
                <input
                  type="number"
                  min={2000}
                  max={2100}
                  value={qSeason}
                  onChange={(e) => setQSeason(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
            </div>
            {parsePositiveInt(qSeeds, 0) > 0 && parseDollarsToCents(qPrice) > 0 && (
              <p className="text-xs text-[#4B5563] font-mono tabular-nums">
                Effective cost per seed:{' '}
                <strong className="text-[#111827]">
                  {formatCostPerSeed(parseDollarsToCents(qPrice) / parsePositiveInt(qSeeds, 1))}
                </strong>
              </p>
            )}
            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
                <input
                  type="checkbox"
                  checked={qStock}
                  onChange={(e) => setQStock(e.target.checked)}
                  className="w-4 h-4 accent-[#1B4332]"
                />
                In stock
              </label>
              <input
                type="text"
                maxLength={120}
                value={qSource}
                onChange={(e) => setQSource(e.target.value)}
                placeholder="Source note"
                className="w-40 h-8 px-2.5 text-xs border border-[#D1D5DB] rounded"
              />
            </div>
            {formErr && <p className="text-xs text-[#DC2626]">{formErr}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setQuoteModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-[#374151] bg-white border border-[#D1D5DB] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save quote'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.type}?`}
        description={`Are you sure you want to permanently delete "${deleteTarget?.label}"? This action cannot be undone.`}
        confirmLabel="Delete"
        destructive
        busy={saving}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
