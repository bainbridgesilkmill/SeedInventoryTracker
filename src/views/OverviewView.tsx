import { useMemo } from 'react';
import { ArrowRight, FileSpreadsheet, Plus } from 'lucide-react';
import {
  AppView,
  GrowthLog,
  PurchaseOrder,
  SeedLot,
  Variety,
  Vendor,
  VendorQuote,
  Workspace,
} from '../types/seedledger';
import { formatCurrency, formatNumber, formatVarietyLabel, getItemTypeMeta } from '../lib/format';
import { optimizeSeedOrder } from '../lib/optimizer';

interface OverviewViewProps {
  workspace: Workspace;
  vendors: Vendor[];
  varieties: Variety[];
  quotes: VendorQuote[];
  seedLots: SeedLot[];
  orders: PurchaseOrder[];
  growthLogs: GrowthLog[];
  onNavigate: (view: AppView) => void;
}

export function OverviewView({
  workspace,
  vendors,
  varieties,
  quotes,
  seedLots,
  orders,
  growthLogs,
  onNavigate,
}: OverviewViewProps) {
  const activeLots = seedLots.filter((l) => l.status !== 'empty' && l.status !== 'expired');
  const expiringOrLow = seedLots.filter((l) => l.status === 'expiring' || l.status === 'low');

  const viableInventoryValueCents = useMemo(
    () =>
      activeLots.reduce((sum, lot) => {
        const share = lot.originalSeeds > 0 ? lot.leftoverSeeds / lot.originalSeeds : 0;
        return sum + Math.round((lot.packCostCents + lot.allocatedShippingCents) * share);
      }, 0),
    [activeLots]
  );

  const avgGermPct = useMemo(() => {
    const sown = growthLogs.reduce((s, l) => s + l.seedsSown, 0);
    const sprouted = growthLogs.reduce((s, l) => s + l.seedsSprouted, 0);
    if (sown === 0) return null;
    return Math.round((sprouted / sown) * 1000) / 10;
  }, [growthLogs]);

  const planSummary = useMemo(
    () =>
      optimizeSeedOrder({
        varieties,
        vendors,
        quotes,
        seedLots,
        growthLogs,
        planningSeasonYear: workspace.defaultSeason,
        defaultBufferPct: workspace.defaultBufferPct,
        minSplitSavingsCents: workspace.minSplitSavingsCents,
        overbuyRatioThreshold: workspace.overbuyRatioThreshold,
        strategy: 'smart',
      }),
    [varieties, vendors, quotes, seedLots, growthLogs, workspace]
  );

  const varMap = useMemo(() => new Map(varieties.map((v) => [v.id, v])), [varieties]);
  const isEmpty = vendors.length === 0 && varieties.length === 0 && seedLots.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">
            {workspace.name}
          </h1>
          <p className="text-sm text-[#4B5563] mt-1">
            Planning {workspace.defaultSeason} season
            <span className="mx-1.5">·</span>
            {vendors.length} supplier{vendors.length === 1 ? '' : 's'}
            <span className="mx-1.5">·</span>
            {varieties.length} variet{varieties.length === 1 ? 'y' : 'ies'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="px-3.5 py-2 text-sm font-medium text-[#111827] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Import Google Sheet
          </button>
          <button
            type="button"
            onClick={() => onNavigate('planner')}
            className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            Open order planner
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E5E7EB] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E5E7EB]">
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">Active Seed Lots</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#111827] mt-1">
            {activeLots.length}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">
            {expiringOrLow.length > 0
              ? `${expiringOrLow.length} low or expiring`
              : 'All stock viable'}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">Viable Inventory Value</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#111827] mt-1">
            {formatCurrency(viableInventoryValueCents)}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">Includes allocated shipping</p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">Avg. Germination Rate</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#111827] mt-1">
            {avgGermPct !== null ? `${avgGermPct}%` : '—'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">
            {growthLogs.length} sowing log{growthLogs.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">{workspace.defaultSeason} Est. Order</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#111827] mt-1">
            {formatCurrency(planSummary.totalCents)}
          </p>
          <p className="text-xs text-[#6B7280] mt-1 font-mono tabular-nums">
            Ship {formatCurrency(planSummary.shippingCents)} · {planSummary.vendorCarts.length} vendor(s)
          </p>
        </div>
      </section>

      {isEmpty ? (
        <section className="bg-white border border-[#E5E7EB] rounded-lg p-8 sm:p-10 grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-[#111827]">
              Start by bringing in your past seed spreadsheets
            </h2>
            <p className="text-sm text-[#4B5563] leading-relaxed">
              SeedLedger works best with your historical data. Paste any Google Sheet URL to import
              past vendors, varieties, packet prices, and shipping costs—or add your first supplier
              manually.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('import')}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer inline-flex items-center gap-2"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Connect a Google Sheet
              </button>
              <button
                type="button"
                onClick={() => onNavigate('vendors')}
                className="px-4 py-2 text-sm font-medium text-[#111827] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] cursor-pointer inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                Add vendor manually
              </button>
            </div>
          </div>
          <ol className="space-y-3 text-sm text-[#4B5563] border-t md:border-t-0 md:border-l border-[#E5E7EB] pt-6 md:pt-0 md:pl-8">
            <li>
              <strong className="text-[#111827]">01. Import past orders</strong> from Google Sheets
              to establish vendor pricing history.
            </li>
            <li>
              <strong className="text-[#111827]">02. Set shipping rules</strong> and free-shipping
              minimums for each seed supplier.
            </li>
            <li>
              <strong className="text-[#111827]">03. Right-size next season</strong> using actual
              leftover stock and germination rates.
            </li>
            <li>
              <strong className="text-[#111827]">04. Invite staff</strong> to log sowings, days to
              sprout, and days to bloom.
            </li>
          </ol>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Attention items */}
          <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">Stock &amp; viability watch</h2>
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer"
              >
                View inventory
              </button>
            </div>
            {expiringOrLow.length === 0 ? (
              <p className="p-5 text-sm text-[#6B7280]">No low-stock or expiring seed lots right now.</p>
            ) : (
              <div className="divide-y divide-[#E5E7EB]">
                {expiringOrLow.slice(0, 6).map((lot) => (
                  <div key={lot.id} className="px-5 py-3 flex items-center justify-between text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-[#111827] truncate">
                        {formatVarietyLabel(varMap.get(lot.varietyId))}
                      </p>
                      <p className="text-xs text-[#6B7280] font-mono tabular-nums">
                        {formatNumber(lot.leftoverSeeds)}{' '}
                        {getItemTypeMeta(varMap.get(lot.varietyId)?.itemType).unitPlural} left · Viable thru{' '}
                        {lot.viabilityYear}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-[#D97706] whitespace-nowrap">
                      {lot.status === 'expiring' ? 'Expiring soon' : 'Low stock'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent orders */}
          <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">Recent purchase orders</h2>
              <button
                type="button"
                onClick={() => onNavigate('orders')}
                className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer"
              >
                View all
              </button>
            </div>
            {orders.length === 0 ? (
              <p className="p-5 text-sm text-[#6B7280]">No purchase orders recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E7EB]">
                {orders.slice(0, 6).map((order) => (
                  <div key={order.id} className="px-5 py-3 flex items-center justify-between text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-[#111827] truncate">{order.vendorName}</p>
                      <p className="text-xs text-[#6B7280] capitalize">
                        {order.seasonYear} · {order.status} · {order.items.length} item(s)
                      </p>
                    </div>
                    <span className="font-mono tabular-nums font-medium text-[#111827] whitespace-nowrap">
                      {formatCurrency(order.totalCents)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
