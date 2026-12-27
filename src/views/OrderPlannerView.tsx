import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShoppingCart } from 'lucide-react';
import {
  GrowthLog,
  SeedLot,
  Variety,
  Vendor,
  VendorQuote,
  Workspace,
} from '../types/seedledger';
import {
  computeVarietyNeed,
  optimizeSeedOrder,
  OptimizerStrategy,
} from '../lib/optimizer';
import {
  formatCostPerSeed,
  formatCurrency,
  formatNumber,
  formatVarietyLabel,
  getItemTypeMeta,
  isSeedItem,
  todayIsoDate,
} from '../lib/format';
import { createPurchaseOrder, updateVarietyTarget } from '../lib/workspaceStore';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface OrderPlannerViewProps {
  workspace: Workspace;
  userId: string;
  varieties: Variety[];
  vendors: Vendor[];
  quotes: VendorQuote[];
  seedLots: SeedLot[];
  growthLogs: GrowthLog[];
  onRefresh: () => Promise<void>;
  onNavigate: (view: 'vendors' | 'orders') => void;
}

export function OrderPlannerView({
  workspace,
  userId,
  varieties,
  vendors,
  quotes,
  seedLots,
  growthLogs,
  onRefresh,
  onNavigate,
}: OrderPlannerViewProps) {
  const [strategy, setStrategy] = useState<OptimizerStrategy>('smart');
  const [minSplitDollars, setMinSplitDollars] = useState(
    (workspace.minSplitSavingsCents / 100).toFixed(2)
  );
  const [draftTargets, setDraftTargets] = useState<Record<string, string>>({});
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [savingTargetId, setSavingTargetId] = useState<string | null>(null);
  const [confirmCreateOpen, setConfirmCreateOpen] = useState(false);
  const [creatingOrders, setCreatingOrders] = useState(false);
  const [createdMessage, setCreatedMessage] = useState<string | null>(null);

  const effectiveVarieties = useMemo(
    () =>
      varieties.map((v) => {
        const draft = draftTargets[v.id];
        if (draft === undefined) return v;
        const parsed = Number.parseInt(draft, 10);
        return { ...v, targetPlants: Number.isFinite(parsed) && parsed >= 0 ? parsed : v.targetPlants };
      }),
    [varieties, draftTargets]
  );

  const minSplitCents = Math.max(0, Math.round((Number.parseFloat(minSplitDollars) || 0) * 100));

  const optimization = useMemo(
    () =>
      optimizeSeedOrder({
        varieties: effectiveVarieties,
        vendors,
        quotes,
        seedLots,
        growthLogs,
        planningSeasonYear: workspace.defaultSeason,
        defaultBufferPct: workspace.defaultBufferPct,
        minSplitSavingsCents: minSplitCents,
        overbuyRatioThreshold: workspace.overbuyRatioThreshold,
        strategy,
        vendorOverrides: overrides,
      }),
    [
      effectiveVarieties,
      vendors,
      quotes,
      seedLots,
      growthLogs,
      workspace.defaultSeason,
      workspace.defaultBufferPct,
      workspace.overbuyRatioThreshold,
      minSplitCents,
      strategy,
      overrides,
    ]
  );

  const allNeeds = useMemo(
    () =>
      effectiveVarieties.map((v) =>
        computeVarietyNeed(v, seedLots, growthLogs, workspace.defaultSeason, workspace.defaultBufferPct)
      ),
    [effectiveVarieties, seedLots, growthLogs, workspace.defaultSeason, workspace.defaultBufferPct]
  );

  const commitTargetBlur = async (v: Variety) => {
    const raw = draftTargets[v.id];
    if (raw === undefined) return;
    const parsed = Math.max(0, Number.parseInt(raw, 10) || 0);
    setDraftTargets((prev) => {
      const next = { ...prev };
      delete next[v.id];
      return next;
    });
    if (parsed === v.targetPlants) return;
    setSavingTargetId(v.id);
    try {
      await updateVarietyTarget(workspace.id, v.id, parsed);
      await onRefresh();
    } finally {
      setSavingTargetId(null);
    }
  };

  const handleCreateOrders = async () => {
    if (optimization.vendorCarts.length === 0) return;
    setCreatingOrders(true);
    setCreatedMessage(null);
    try {
      for (const cart of optimization.vendorCarts) {
        await createPurchaseOrder(workspace.id, userId, {
          vendorId: cart.vendor.id,
          vendorName: cart.vendor.name,
          seasonYear: workspace.defaultSeason,
          orderDate: todayIsoDate(),
          status: 'planned',
          items: cart.lines.map((l) => ({
            varietyId: l.need.variety.id,
            varietyName: formatVarietyLabel(l.need.variety),
            quoteId: l.selection.quote.id,
            packLabel: l.selection.quote.packLabel,
            seedsPerPack: l.selection.quote.seedsPerPack,
            quantity: l.selection.quantity,
            unitPriceCents: l.selection.quote.priceCents,
            lineTotalCents: l.selection.subtotalCents,
          })),
          shippingCents: cart.shippingCents,
          taxCents: 0,
          invoiceRef: '',
          notes: `Generated from ${workspace.defaultSeason} Order Planner (${strategy} strategy)`,
        });
      }
      setConfirmCreateOpen(false);
      setCreatedMessage(
        `Created ${optimization.vendorCarts.length} planned purchase order(s) for ${workspace.defaultSeason}.`
      );
      await onRefresh();
    } finally {
      setCreatingOrders(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">
            {workspace.defaultSeason} Order Planner &amp; Optimizer
          </h1>
          <p className="text-sm text-[#4B5563] mt-1 max-w-2xl">
            Enter target plant counts to right-size seeds using actual germination rates and viable
            leftovers, then compare total cost after shipping and free-shipping minimums.
          </p>
        </div>

        <button
          type="button"
          disabled={optimization.vendorCarts.length === 0}
          onClick={() => setConfirmCreateOpen(true)}
          className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap inline-flex items-center gap-2 disabled:opacity-50"
        >
          <ShoppingCart className="w-4 h-4" />
          Create purchase orders ({optimization.vendorCarts.length})
        </button>
      </div>

      {createdMessage && (
        <div className="bg-white border border-[#16A34A]/40 rounded-lg px-5 py-3 flex items-center justify-between gap-4 text-sm text-[#16A34A]">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {createdMessage}
          </span>
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer whitespace-nowrap"
          >
            View purchase orders
          </button>
        </div>
      )}

      {/* Strategy toolbar */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 flex flex-wrap items-center justify-between gap-5">
        <div className="inline-flex items-center gap-1 p-1 bg-[#EAECEF] rounded-md">
          {(
            [
              ['smart', 'Smart Consolidated'],
              ['split', 'Lowest Split Cost'],
              ['single', 'Single Vendor'],
            ] as [OptimizerStrategy, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStrategy(key)}
              className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                strategy === key
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-sm">
          {strategy === 'smart' && (
            <label className="inline-flex items-center gap-2 text-xs text-[#4B5563]">
              Min savings to split ($)
              <input
                type="number"
                step="0.50"
                min="0"
                value={minSplitDollars}
                onChange={(e) => setMinSplitDollars(e.target.value)}
                className="w-20 h-8 px-2 text-xs font-mono tabular-nums text-[#111827] border border-[#D1D5DB] rounded"
              />
            </label>
          )}
          {Object.keys(overrides).length > 0 && (
            <button
              type="button"
              onClick={() => setOverrides({})}
              className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer"
            >
              Reset vendor overrides ({Object.keys(overrides).length})
            </button>
          )}
        </div>
      </section>

      {/* Summary KPI strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E5E7EB] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E5E7EB]">
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">Est. Total (with Shipping)</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#111827] mt-1">
            {formatCurrency(optimization.totalCents)}
          </p>
          <p className="text-xs text-[#6B7280] mt-1 font-mono tabular-nums">
            Seeds {formatCurrency(optimization.subtotalCents)} · Ship{' '}
            {formatCurrency(optimization.shippingCents)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">Vendors in Plan</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#111827] mt-1">
            {optimization.vendorCarts.length}
          </p>
          <p className="text-xs text-[#6B7280] mt-1 truncate">
            {optimization.singleVendorBestTotalCents !== null
              ? `Best single: ${optimization.singleVendorBestName} (${formatCurrency(
                  optimization.singleVendorBestTotalCents
                )})`
              : 'No single vendor covers all items'}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">Saved vs. Single Vendor</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#16A34A] mt-1">
            {optimization.savingsVsSingleCents > 0
              ? formatCurrency(optimization.savingsVsSingleCents)
              : '$0.00'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">
            {optimization.splitTotalCents !== null && strategy !== 'split'
              ? `Floor split: ${formatCurrency(optimization.splitTotalCents)}`
              : 'Includes shipping math'}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#6B7280]">Overbuy Risk Flags</p>
          <p
            className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${
              optimization.overbuyCount > 0 ? 'text-[#D97706]' : 'text-[#111827]'
            }`}
          >
            {optimization.overbuyCount}
          </p>
          <p className="text-xs text-[#6B7280] mt-1 font-mono tabular-nums">
            {formatNumber(optimization.totalExcessSeeds)} extra units total
          </p>
        </div>
      </section>

      {optimization.splitNote && (
        <p className="text-sm text-[#4B5563] px-1">{optimization.splitNote}</p>
      )}

      {/* Recommended Vendor Carts */}
      {optimization.vendorCarts.length > 0 && (
        <div className="space-y-4">
          {optimization.vendorCarts.map((cart) => (
            <section
              key={cart.vendor.id}
              className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-[#111827]">{cart.vendor.name}</h2>
                  <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                    {cart.lines.length} item{cart.lines.length === 1 ? '' : 's'}
                    <span className="mx-1.5">·</span>
                    Lead time {cart.vendor.leadTimeDays}d
                    {cart.vendor.freeShippingMinCents > 0 && (
                      <>
                        <span className="mx-1.5">·</span>
                        {cart.freeShippingGapCents === null ? (
                          <span className="text-[#16A34A]">Free shipping unlocked</span>
                        ) : (
                          <span className="text-[#D97706]">
                            Add {formatCurrency(cart.freeShippingGapCents)} for free shipping
                          </span>
                        )}
                      </>
                    )}
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-base font-semibold text-[#111827]">
                    {formatCurrency(cart.totalCents)}
                  </div>
                  <div className="text-xs text-[#6B7280]">
                    Subtotal {formatCurrency(cart.subtotalCents)} · Ship{' '}
                    {cart.shippingCents === 0 ? 'Free' : formatCurrency(cart.shippingCents)}
                  </div>
                </div>
              </div>

              {cart.vendor.freeShippingMinCents > 0 && cart.freeShippingGapCents !== null && (
                <div className="h-1 bg-[#F3F4F6] w-full">
                  <div
                    className="h-1 bg-[#D97706] transition-all"
                    style={{ width: `${cart.freeShippingProgressPct}%` }}
                  />
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                      <th className="py-2.5 px-5">Variety</th>
                      <th className="py-2.5 px-4">Selected Pack</th>
                      <th className="py-2.5 px-4 text-right">Need</th>
                      <th className="py-2.5 px-4 text-right">Qty</th>
                      <th className="py-2.5 px-4 text-right">Units Bought</th>
                      <th className="py-2.5 px-4 text-right">Cost / Unit</th>
                      <th className="py-2.5 px-4 text-right">Line Total</th>
                      <th className="py-2.5 px-4">Check</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] text-sm">
                    {cart.lines.map((line) => {
                      const varAllQuotes = quotes.filter(
                        (q) => q.varietyId === line.need.variety.id && q.inStock
                      );
                      return (
                        <tr key={line.need.variety.id} className="hover:bg-[#F9FAFB]">
                          <td className="py-2.5 px-5">
                            <div className="font-medium text-[#111827]">
                              {formatVarietyLabel(line.need.variety)}
                            </div>
                            <div className="text-xs text-[#6B7280] tabular-nums">
                              {isSeedItem(line.need.variety)
                                ? `${line.need.stats.avgGermPct}% germ (${
                                    line.need.stats.germSource === 'actual' ? 'actual' : 'default'
                                  })`
                                : getItemTypeMeta(line.need.variety.itemType).label}
                              {line.need.usableLeftoverSeeds > 0 &&
                                ` · ${formatNumber(line.need.usableLeftoverSeeds)} leftover used`}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            {varAllQuotes.length > 1 ? (
                              <select
                                value={line.selection.quote.id}
                                onChange={(e) =>
                                  setOverrides((prev) => ({
                                    ...prev,
                                    [line.need.variety.id]: e.target.value,
                                  }))
                                }
                                className="h-8 px-2 text-xs bg-white border border-[#D1D5DB] rounded max-w-[230px]"
                              >
                                {varAllQuotes.map((q) => {
                                  const vnd = vendors.find((v) => v.id === q.vendorId);
                                  return (
                                    <option key={q.id} value={q.id}>
                                      {vnd?.name} — {q.packLabel} ({formatCurrency(q.priceCents)})
                                    </option>
                                  );
                                })}
                              </select>
                            ) : (
                              <span className="text-[#4B5563]">{line.selection.quote.packLabel}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                            {formatNumber(line.need.netSeedsNeeded)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#111827]">
                            {line.selection.quantity}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                            {formatNumber(line.selection.totalSeeds)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                            {formatCostPerSeed(line.selection.costPerSeedCents)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-[#111827]">
                            {formatCurrency(line.selection.subtotalCents)}
                          </td>
                          <td className="py-2.5 px-4 text-xs">
                            {line.selection.overbuyWarning ? (
                              <span className="inline-flex items-center gap-1 text-[#D97706]">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                +{formatNumber(line.selection.excessSeeds)} extra
                              </span>
                            ) : (
                              <span className="text-[#16A34A]">Right-sized</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}

      {optimization.unquotedVarieties.length > 0 && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg p-5">
          <h2 className="text-sm font-semibold text-[#111827]">
            Missing vendor quotes ({optimization.unquotedVarieties.length})
          </h2>
          <p className="text-xs text-[#4B5563] mt-1 mb-3">
            These varieties need seeds for {workspace.defaultSeason} but don’t have an in-stock
            packet quote yet.
          </p>
          <div className="divide-y divide-[#E5E7EB] border-t border-[#E5E7EB]">
            {optimization.unquotedVarieties.map((u) => (
              <div key={u.variety.id} className="py-2.5 flex items-center justify-between text-sm">
                <span className="text-[#111827]">{formatVarietyLabel(u.variety)}</span>
                <span className="font-mono tabular-nums text-xs text-[#6B7280]">
                  Need {formatNumber(u.netSeedsNeeded)}{' '}
                  {getItemTypeMeta(u.variety.itemType).unitPlural}
                </span>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('vendors')}
            className="mt-3 text-xs font-medium text-[#1B4332] hover:underline cursor-pointer"
          >
            Add quotes in Vendors &amp; Quotes
          </button>
        </section>
      )}

      {/* Target Plants Worksheet */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E7EB]">
          <h2 className="text-base font-semibold text-[#111827]">
            Seed sizing worksheet ({varieties.length})
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Adjust target plant counts for {workspace.defaultSeason}. Formula: (Target ÷ Germ%) × (1
            + Buffer%) − Viable Leftovers.
          </p>
        </div>

        {varieties.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-[#4B5563] mb-4">
              Add varieties and vendor quotes (or import a Google Sheet) to build your optimized
              seed order.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('vendors')}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer"
            >
              Go to Vendors &amp; Quotes
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                  <th className="py-2.5 px-5">Variety</th>
                  <th className="py-2.5 px-4 text-right">Target Plants</th>
                  <th className="py-2.5 px-4 text-right">Germ %</th>
                  <th className="py-2.5 px-4 text-right">Gross Units</th>
                  <th className="py-2.5 px-4 text-right">Viable Leftover</th>
                  <th className="py-2.5 px-4 text-right">Expired Stock</th>
                  <th className="py-2.5 px-5 text-right">Net To Buy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] text-sm">
                {allNeeds.map((n) => {
                  const seed = isSeedItem(n.variety);
                  const meta = getItemTypeMeta(n.variety.itemType);
                  return (
                  <tr key={n.variety.id} className="hover:bg-[#F9FAFB]">
                    <td className="py-2.5 px-5">
                      <div className="font-medium text-[#111827]">
                        {formatVarietyLabel(n.variety)}
                      </div>
                      {!seed && (
                        <div className="text-xs text-[#6B7280]">{meta.label}</div>
                      )}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <input
                        type="number"
                        min={0}
                        value={
                          draftTargets[n.variety.id] !== undefined
                            ? draftTargets[n.variety.id]
                            : String(n.variety.targetPlants)
                        }
                        onChange={(e) =>
                          setDraftTargets((prev) => ({
                            ...prev,
                            [n.variety.id]: e.target.value,
                          }))
                        }
                        onBlur={() => commitTargetBlur(n.variety)}
                        disabled={savingTargetId === n.variety.id}
                        className="w-24 h-8 px-2 text-right font-mono tabular-nums text-sm border border-[#D1D5DB] rounded bg-white"
                      />
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                      {seed ? (
                        <>
                          {n.stats.avgGermPct}%
                          <span className="ml-1 text-[11px] font-sans text-[#6B7280]">
                            {n.stats.germSource === 'actual' ? 'act.' : 'def.'}
                          </span>
                        </>
                      ) : (
                        <span className="text-[#9CA3AF]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {formatNumber(n.grossSeedsNeeded)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#16A34A]">
                      {formatNumber(n.usableLeftoverSeeds)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#6B7280]">
                      {n.expiredLeftoverSeeds > 0 ? formatNumber(n.expiredLeftoverSeeds) : '—'}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums font-semibold text-[#111827]">
                      {formatNumber(n.netSeedsNeeded)}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmCreateOpen}
        title={`Create ${optimization.vendorCarts.length} planned purchase order(s)?`}
        description={`Total estimated landed cost is ${formatCurrency(
          optimization.totalCents
        )} (including ${formatCurrency(
          optimization.shippingCents
        )} shipping). You can review, adjust, and mark them ordered anytime under Purchase Orders.`}
        confirmLabel="Create orders"
        busy={creatingOrders}
        onConfirm={handleCreateOrders}
        onCancel={() => setConfirmCreateOpen(false)}
      />
    </div>
  );
}
