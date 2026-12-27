import {
  GrowthLog,
  SeedLot,
  Variety,
  Vendor,
  VendorQuote,
} from '../types/seedledger';
import { isSeedItem } from './format';

export type OptimizerStrategy = 'smart' | 'split' | 'single';

export interface VarietyGrowthStats {
  avgGermPct: number;
  germSource: 'actual' | 'default';
  logCount: number;
  avgDaysToSprout: number | null;
  avgDaysToBloom: number | null;
  totalSown: number;
  totalSprouted: number;
}

export interface VarietyNeed {
  variety: Variety;
  stats: VarietyGrowthStats;
  usableLeftoverSeeds: number;
  expiredLeftoverSeeds: number;
  grossSeedsNeeded: number;
  netSeedsNeeded: number;
}

export interface PackSelectionOption {
  quote: VendorQuote;
  vendor: Vendor;
  quantity: number;
  totalSeeds: number;
  subtotalCents: number;
  costPerSeedCents: number;
  excessSeeds: number;
  overbuyWarning: boolean;
}

export interface PlannedLine {
  need: VarietyNeed;
  selection: PackSelectionOption;
  alternatives: PackSelectionOption[];
}

export interface VendorCartSummary {
  vendor: Vendor;
  lines: PlannedLine[];
  subtotalCents: number;
  shippingCents: number;
  freeShippingGapCents: number | null; // null if no threshold or already met
  freeShippingProgressPct: number;
  totalCents: number;
}

export interface OptimizationResult {
  strategy: OptimizerStrategy;
  vendorCarts: VendorCartSummary[];
  unquotedVarieties: VarietyNeed[];
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  overbuyCount: number;
  totalExcessSeeds: number;
  singleVendorBestName: string | null;
  singleVendorBestTotalCents: number | null;
  splitTotalCents: number | null;
  savingsVsSingleCents: number;
  splitNote: string | null;
}

/**
 * Computes exact shipping fee in integer cents for a vendor subtotal.
 */
export function computeVendorShippingCents(vendor: Vendor | undefined, subtotalCents: number): number {
  if (!vendor || subtotalCents <= 0) return 0;

  if (vendor.freeShippingMinCents > 0 && subtotalCents >= vendor.freeShippingMinCents) {
    return 0;
  }

  if (vendor.tiers && vendor.tiers.length > 0) {
    const sorted = [...vendor.tiers].sort((a, b) => a.minSubtotalCents - b.minSubtotalCents);
    for (const tier of sorted) {
      const aboveMin = subtotalCents >= tier.minSubtotalCents;
      const belowMax = tier.maxSubtotalCents === null || subtotalCents <= tier.maxSubtotalCents;
      if (aboveMin && belowMax) {
        return Math.max(0, Math.round(tier.shippingCents));
      }
    }
  }

  return Math.max(0, Math.round(vendor.flatShippingCents || 0));
}

export function computeFreeShippingGap(
  vendor: Vendor | undefined,
  subtotalCents: number
): { gapCents: number | null; progressPct: number } {
  if (!vendor || vendor.freeShippingMinCents <= 0) {
    return { gapCents: null, progressPct: 0 };
  }
  const threshold = vendor.freeShippingMinCents;
  const gap = Math.max(0, threshold - subtotalCents);
  const pct = Math.min(100, Math.round((subtotalCents / threshold) * 100));
  return { gapCents: gap > 0 ? gap : null, progressPct: pct };
}

/**
 * Summarizes real germination, days-to-sprout, and days-to-bloom metrics for a variety.
 */
export function computeVarietyGrowthStats(variety: Variety, logs: GrowthLog[]): VarietyGrowthStats {
  const rel = logs.filter((l) => l.varietyId === variety.id && l.seedsSown > 0);
  if (rel.length === 0) {
    const seed = isSeedItem(variety);
    return {
      avgGermPct: seed ? variety.defaultGermPct || 80 : 100,
      germSource: 'default',
      logCount: 0,
      avgDaysToSprout: variety.typicalDaysToSprout > 0 ? variety.typicalDaysToSprout : null,
      avgDaysToBloom: variety.typicalDaysToBloom > 0 ? variety.typicalDaysToBloom : null,
      totalSown: 0,
      totalSprouted: 0,
    };
  }

  const totalSown = rel.reduce((sum, l) => sum + l.seedsSown, 0);
  const totalSprouted = rel.reduce((sum, l) => sum + l.seedsSprouted, 0);
  const weightedGerm = totalSown > 0 ? Math.round((totalSprouted / totalSown) * 1000) / 10 : variety.defaultGermPct;

  const sproutLogs = rel.filter((l) => l.daysToSprout > 0);
  const bloomLogs = rel.filter((l) => l.daysToBloom > 0);

  return {
    avgGermPct: Math.min(100, Math.max(1, weightedGerm || variety.defaultGermPct)),
    germSource: 'actual',
    logCount: rel.length,
    avgDaysToSprout:
      sproutLogs.length > 0
        ? Math.round((sproutLogs.reduce((s, l) => s + l.daysToSprout, 0) / sproutLogs.length) * 10) / 10
        : variety.typicalDaysToSprout > 0
        ? variety.typicalDaysToSprout
        : null,
    avgDaysToBloom:
      bloomLogs.length > 0
        ? Math.round((bloomLogs.reduce((s, l) => s + l.daysToBloom, 0) / bloomLogs.length) * 10) / 10
        : variety.typicalDaysToBloom > 0
        ? variety.typicalDaysToBloom
        : null,
    totalSown,
    totalSprouted,
  };
}

/**
 * Computes net seeds needed for next season after subtracting viable leftover stock.
 */
export function computeVarietyNeed(
  variety: Variety,
  lots: SeedLot[],
  logs: GrowthLog[],
  planningSeasonYear: number,
  defaultBufferPct: number
): VarietyNeed {
  const stats = computeVarietyGrowthStats(variety, logs);
  const varLots = lots.filter((l) => l.varietyId === variety.id && l.leftoverSeeds > 0);

  let usableLeftoverSeeds = 0;
  let expiredLeftoverSeeds = 0;
  for (const lot of varLots) {
    if (lot.viabilityYear >= planningSeasonYear) {
      usableLeftoverSeeds += lot.leftoverSeeds;
    } else {
      expiredLeftoverSeeds += lot.leftoverSeeds;
    }
  }

  const bufferPct = variety.safetyBufferPct >= 0 ? variety.safetyBufferPct : defaultBufferPct;
  const seed = isSeedItem(variety);
  const germRate = seed ? Math.max(0.05, Math.min(1, stats.avgGermPct / 100)) : 1;
  const grossSeedsNeeded =
    variety.targetPlants > 0
      ? Math.ceil((variety.targetPlants / germRate) * (1 + bufferPct / 100))
      : 0;
  const netSeedsNeeded = Math.max(0, grossSeedsNeeded - usableLeftoverSeeds);

  return {
    variety,
    stats,
    usableLeftoverSeeds,
    expiredLeftoverSeeds,
    grossSeedsNeeded,
    netSeedsNeeded,
  };
}

/**
 * Evaluates best pack quantity for a given quote to satisfy needed seeds while balancing price and overbuy risk.
 */
function buildPackOption(
  quote: VendorQuote,
  vendor: Vendor,
  neededSeeds: number,
  overbuyRatioThreshold: number,
  isSeed: boolean
): PackSelectionOption {
  const qty = Math.max(1, Math.ceil(neededSeeds / Math.max(1, quote.seedsPerPack)));
  const totalSeeds = qty * quote.seedsPerPack;
  const subtotalCents = qty * quote.priceCents;
  const excessSeeds = Math.max(0, totalSeeds - neededSeeds);
  const ratio = neededSeeds > 0 ? totalSeeds / neededSeeds : 1;
  const minExcessFlag = isSeed ? 50 : 5;
  const overbuyWarning = neededSeeds > 0 && ratio > overbuyRatioThreshold && excessSeeds >= minExcessFlag;

  return {
    quote,
    vendor,
    quantity: qty,
    totalSeeds,
    subtotalCents,
    costPerSeedCents: totalSeeds > 0 ? subtotalCents / totalSeeds : 0,
    excessSeeds,
    overbuyWarning,
  };
}

function getBestOptionForVendor(
  quotes: VendorQuote[],
  vendor: Vendor,
  neededSeeds: number,
  overbuyRatioThreshold: number,
  isSeed: boolean
): PackSelectionOption | null {
  const options = quotes
    .filter((q) => q.vendorId === vendor.id && q.inStock && q.seedsPerPack > 0)
    .map((q) => buildPackOption(q, vendor, neededSeeds, overbuyRatioThreshold, isSeed));
  if (options.length === 0) return null;
  // Prefer lowest total spend to cover need; break ties by lower excess seeds.
  options.sort((a, b) => a.subtotalCents - b.subtotalCents || a.excessSeeds - b.excessSeeds);
  return options[0];
}

function summarizePlan(
  strategy: OptimizerStrategy,
  chosenLines: PlannedLine[],
  unquotedVarieties: VarietyNeed[],
  singleVendorBestName: string | null,
  singleVendorBestTotalCents: number | null,
  splitTotalCents: number | null,
  splitNote: string | null
): OptimizationResult {
  const byVendor = new Map<string, VendorCartSummary>();

  for (const line of chosenLines) {
    const v = line.selection.vendor;
    const existing = byVendor.get(v.id);
    if (existing) {
      existing.lines.push(line);
      existing.subtotalCents += line.selection.subtotalCents;
    } else {
      byVendor.set(v.id, {
        vendor: v,
        lines: [line],
        subtotalCents: line.selection.subtotalCents,
        shippingCents: 0,
        freeShippingGapCents: null,
        freeShippingProgressPct: 0,
        totalCents: 0,
      });
    }
  }

  const vendorCarts = Array.from(byVendor.values())
    .map((cart) => {
      const shippingCents = computeVendorShippingCents(cart.vendor, cart.subtotalCents);
      const freeInfo = computeFreeShippingGap(cart.vendor, cart.subtotalCents);
      return {
        ...cart,
        shippingCents,
        freeShippingGapCents: freeInfo.gapCents,
        freeShippingProgressPct: freeInfo.progressPct,
        totalCents: cart.subtotalCents + shippingCents,
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents);

  const subtotalCents = vendorCarts.reduce((s, c) => s + c.subtotalCents, 0);
  const shippingCents = vendorCarts.reduce((s, c) => s + c.shippingCents, 0);
  const totalCents = subtotalCents + shippingCents;
  const overbuyCount = chosenLines.filter((l) => l.selection.overbuyWarning).length;
  const totalExcessSeeds = chosenLines.reduce((s, l) => s + l.selection.excessSeeds, 0);
  const savingsVsSingleCents =
    singleVendorBestTotalCents !== null ? Math.max(0, singleVendorBestTotalCents - totalCents) : 0;

  return {
    strategy,
    vendorCarts,
    unquotedVarieties,
    subtotalCents,
    shippingCents,
    totalCents,
    overbuyCount,
    totalExcessSeeds,
    singleVendorBestName,
    singleVendorBestTotalCents,
    splitTotalCents,
    savingsVsSingleCents,
    splitNote,
  };
}

/**
 * Optimizes a seed order plan across vendors accounting for packet sizes, shipping tiers, and free-shipping minimums.
 */
export function optimizeSeedOrder(params: {
  varieties: Variety[];
  vendors: Vendor[];
  quotes: VendorQuote[];
  seedLots: SeedLot[];
  growthLogs: GrowthLog[];
  planningSeasonYear: number;
  defaultBufferPct: number;
  minSplitSavingsCents: number;
  overbuyRatioThreshold: number;
  strategy: OptimizerStrategy;
  vendorOverrides?: Record<string, string>; // varietyId -> quoteId
}): OptimizationResult {
  const {
    varieties,
    vendors,
    quotes,
    seedLots,
    growthLogs,
    planningSeasonYear,
    defaultBufferPct,
    minSplitSavingsCents,
    overbuyRatioThreshold,
    strategy,
    vendorOverrides = {},
  } = params;

  const vendorMap = new Map(vendors.map((v) => [v.id, v]));

  // Only include varieties with net seeds needed > 0
  const activeNeeds = varieties
    .map((v) => computeVarietyNeed(v, seedLots, growthLogs, planningSeasonYear, defaultBufferPct))
    .filter((n) => n.netSeedsNeeded > 0);

  const quotable: { need: VarietyNeed; options: PackSelectionOption[] }[] = [];
  const unquoted: VarietyNeed[] = [];

  for (const need of activeNeeds) {
    const varQuotes = quotes.filter((q) => q.varietyId === need.variety.id && q.inStock && q.seedsPerPack > 0);
    const seed = isSeedItem(need.variety);
    const byVendorBest: PackSelectionOption[] = [];
    for (const vendor of vendors) {
      const best = getBestOptionForVendor(varQuotes, vendor, need.netSeedsNeeded, overbuyRatioThreshold, seed);
      if (best) byVendorBest.push(best);
    }
    byVendorBest.sort((a, b) => a.subtotalCents - b.subtotalCents || a.costPerSeedCents - b.costPerSeedCents);

    if (byVendorBest.length === 0) {
      unquoted.push(need);
    } else {
      quotable.push({ need, options: byVendorBest });
    }
  }

  // Evaluate pure single-vendor plans (cover all quotable items if possible, otherwise count coverage).
  let bestSingle: { vendor: Vendor; lines: PlannedLine[]; totalCents: number } | null = null;
  for (const vendor of vendors) {
    const lines: PlannedLine[] = [];
    let coversAll = true;
    for (const entry of quotable) {
      const opt = entry.options.find((o) => o.vendor.id === vendor.id);
      if (!opt) {
        coversAll = false;
        break;
      }
      lines.push({ need: entry.need, selection: opt, alternatives: entry.options });
    }
    if (coversAll && lines.length > 0) {
      const sub = lines.reduce((s, l) => s + l.selection.subtotalCents, 0);
      const ship = computeVendorShippingCents(vendor, sub);
      const total = sub + ship;
      if (!bestSingle || total < bestSingle.totalCents) {
        bestSingle = { vendor, lines, totalCents: total };
      }
    }
  }

  // Build cheapest-packet split baseline
  const splitLines: PlannedLine[] = quotable.map((entry) => {
    const overrideQuoteId = vendorOverrides[entry.need.variety.id];
    const overrideQuote = overrideQuoteId
      ? quotes.find((q) => q.id === overrideQuoteId && q.varietyId === entry.need.variety.id)
      : undefined;
    const overrideVendor = overrideQuote ? vendorMap.get(overrideQuote.vendorId) : undefined;
    const selection =
      overrideQuote && overrideVendor
        ? buildPackOption(
            overrideQuote,
            overrideVendor,
            entry.need.netSeedsNeeded,
            overbuyRatioThreshold,
            isSeedItem(entry.need.variety)
          )
        : entry.options[0];
    return { need: entry.need, selection, alternatives: entry.options };
  });

  // Iterative shipping-aware local optimization (tries moving items & whole tiny vendor carts to save shipping)
  const calcTotal = (lines: PlannedLine[]): number => {
    const subs = new Map<string, number>();
    for (const l of lines) {
      subs.set(l.selection.vendor.id, (subs.get(l.selection.vendor.id) || 0) + l.selection.subtotalCents);
    }
    let total = 0;
    for (const [vid, sub] of subs.entries()) {
      total += sub + computeVendorShippingCents(vendorMap.get(vid), sub);
    }
    return total;
  };

  let optimizedSplit = [...splitLines];
  let currentTotal = calcTotal(optimizedSplit);

  // Greedy pass 1: move individual non-overridden items if moving reduces TOTAL landed cost (including free-shipping unlocks!)
  let improved = true;
  let guard = 0;
  while (improved && guard < 6) {
    improved = false;
    guard++;
    for (let i = 0; i < optimizedSplit.length; i++) {
      const line = optimizedSplit[i];
      if (vendorOverrides[line.need.variety.id]) continue;
      let bestOpt = line.selection;
      let bestTotal = currentTotal;

      for (const alt of line.alternatives) {
        if (alt.quote.id === line.selection.quote.id) continue;
        const trial = [...optimizedSplit];
        trial[i] = { ...line, selection: alt };
        const trialTotal = calcTotal(trial);
        if (trialTotal < bestTotal) {
          bestTotal = trialTotal;
          bestOpt = alt;
        }
      }

      if (bestOpt.quote.id !== line.selection.quote.id) {
        optimizedSplit[i] = { ...line, selection: bestOpt };
        currentTotal = bestTotal;
        improved = true;
      }
    }
  }

  // Greedy pass 2 (consolidating small vendor orders): try merging every vendor cart into another vendor if net cost drops (or stays within minSplitSavingsCents for smart mode)
  const tryConsolidate = (lines: PlannedLine[], toleranceCents: number): PlannedLine[] => {
    let working = [...lines];
    let merged = true;
    let passes = 0;
    while (merged && passes < 5) {
      merged = false;
      passes++;
      const vendorIds = Array.from(new Set(working.map((l) => l.selection.vendor.id)));
      if (vendorIds.length <= 1) break;
      const baseTotal = calcTotal(working);

      for (const sourceVid of vendorIds) {
        const sourceLines = working.filter((l) => l.selection.vendor.id === sourceVid);
        if (sourceLines.some((l) => Boolean(vendorOverrides[l.need.variety.id]))) continue;

        for (const targetVid of vendorIds) {
          if (targetVid === sourceVid) continue;
          const canMoveAll = sourceLines.every((l) =>
            l.alternatives.some((a) => a.vendor.id === targetVid)
          );
          if (!canMoveAll) continue;

          const trial = working.map((l) => {
            if (l.selection.vendor.id !== sourceVid) return l;
            const alt = l.alternatives.find((a) => a.vendor.id === targetVid)!;
            return { ...l, selection: alt };
          });
          const trialTotal = calcTotal(trial);
          if (trialTotal <= baseTotal + toleranceCents) {
            working = trial;
            merged = true;
            break;
          }
        }
        if (merged) break;
      }
    }
    return working;
  };

  optimizedSplit = tryConsolidate(optimizedSplit, 0);
  const trueLowestSplitTotal = calcTotal(optimizedSplit);

  let chosenLines = optimizedSplit;
  let splitNote: string | null = null;

  if (strategy === 'single' && bestSingle) {
    // Apply manual overrides on top of single vendor only if explicitly requested
    chosenLines = bestSingle.lines;
    if (trueLowestSplitTotal < bestSingle.totalCents) {
      splitNote = `Splitting across multiple vendors could save ${(
        (bestSingle.totalCents - trueLowestSplitTotal) /
        100
      ).toFixed(2)} in total landed cost.`;
    }
  } else if (strategy === 'smart') {
    const consolidated = tryConsolidate(optimizedSplit, minSplitSavingsCents);
    const consolidatedTotal = calcTotal(consolidated);
    const vendorCountOpt = new Set(optimizedSplit.map((l) => l.selection.vendor.id)).size;
    const vendorCountSmart = new Set(consolidated.map((l) => l.selection.vendor.id)).size;

    if (vendorCountSmart < vendorCountOpt) {
      chosenLines = consolidated;
      const diff = (consolidatedTotal - trueLowestSplitTotal) / 100;
      splitNote = `Consolidated from ${vendorCountOpt} to ${vendorCountSmart} vendor(s) to reduce extra shipments (within $${diff.toFixed(
        2
      )} of the absolute split minimum).`;
    } else if (bestSingle && bestSingle.totalCents - trueLowestSplitTotal <= minSplitSavingsCents) {
      chosenLines = bestSingle.lines;
      splitNote = `Kept all items with ${bestSingle.vendor.name} because splitting saves less than $${(
        minSplitSavingsCents / 100
      ).toFixed(2)}.`;
    } else if (vendorCountOpt > 1 && bestSingle) {
      splitNote = `Split across ${vendorCountOpt} vendors — saves $${(
        (bestSingle.totalCents - trueLowestSplitTotal) /
        100
      ).toFixed(2)} after shipping compared to ${bestSingle.vendor.name}.`;
    }
  }

  return summarizePlan(
    strategy,
    chosenLines,
    unquoted,
    bestSingle?.vendor.name ?? null,
    bestSingle?.totalCents ?? null,
    trueLowestSplitTotal,
    splitNote
  );
}
