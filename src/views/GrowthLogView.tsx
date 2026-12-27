import { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { Edit3, Plus, Trash2, X } from 'lucide-react';
import {
  GrowthLog,
  MemberRole,
  SeedLot,
  Variety,
  Vendor,
  Workspace,
} from '../types/seedledger';
import {
  diffDaysBetween,
  formatNumber,
  formatVarietyLabel,
  parsePositiveInt,
  todayIsoDate,
} from '../lib/format';
import {
  createGrowthLog,
  removeGrowthLog,
  updateGrowthLog,
} from '../lib/workspaceStore';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface GrowthLogViewProps {
  workspace: Workspace;
  user: User;
  memberName: string;
  role: MemberRole;
  varieties: Variety[];
  vendors: Vendor[];
  seedLots: SeedLot[];
  growthLogs: GrowthLog[];
  preselectedLotId: string | null;
  onClearPreselectedLot: () => void;
  onRefresh: () => Promise<void>;
}

export function GrowthLogView({
  workspace,
  user,
  memberName,
  role,
  varieties,
  vendors,
  seedLots,
  growthLogs,
  preselectedLotId,
  onClearPreselectedLot,
  onRefresh,
}: GrowthLogViewProps) {
  const isOwner = role === 'owner';
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<GrowthLog | null>(null);

  const [seedLotId, setSeedLotId] = useState('');
  const [trayLabel, setTrayLabel] = useState('');
  const [dateSown, setDateSown] = useState(todayIsoDate());
  const [seedsSown, setSeedsSown] = useState('72');
  const [seedsSprouted, setSeedsSprouted] = useState('0');
  const [sproutDate, setSproutDate] = useState('');
  const [daysToSprout, setDaysToSprout] = useState('0');
  const [bloomDate, setBloomDate] = useState('');
  const [daysToBloom, setDaysToBloom] = useState('0');
  const [decrementStock, setDecrementStock] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GrowthLog | null>(null);

  const varMap = useMemo(() => new Map(varieties.map((v) => [v.id, v])), [varieties]);
  const vndMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const lotMap = useMemo(() => new Map(seedLots.map((l) => [l.id, l])), [seedLots]);

  const openNew = (defaultLotId?: string) => {
    setEditing(null);
    setSeedLotId(defaultLotId || seedLots[0]?.id || '');
    setTrayLabel('');
    setDateSown(todayIsoDate());
    setSeedsSown('72');
    setSeedsSprouted('0');
    setSproutDate('');
    setDaysToSprout('0');
    setBloomDate('');
    setDaysToBloom('0');
    setDecrementStock(true);
    setNotes('');
    setFormErr(null);
    setModalOpen(true);
  };

  useEffect(() => {
    if (preselectedLotId) {
      openNew(preselectedLotId);
      onClearPreselectedLot();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedLotId]);

  const openEdit = (log: GrowthLog) => {
    setEditing(log);
    setSeedLotId(log.seedLotId);
    setTrayLabel(log.trayLabel);
    setDateSown(log.dateSown);
    setSeedsSown(String(log.seedsSown));
    setSeedsSprouted(String(log.seedsSprouted));
    setSproutDate('');
    setDaysToSprout(String(log.daysToSprout));
    setBloomDate('');
    setDaysToBloom(String(log.daysToBloom));
    setDecrementStock(false);
    setNotes(log.notes);
    setFormErr(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const sown = parsePositiveInt(seedsSown, 0);
    const sprouted = parsePositiveInt(seedsSprouted, 0);
    if (sown <= 0) {
      setFormErr('Seeds sown must be at least 1.');
      return;
    }
    if (sprouted > sown) {
      setFormErr('Seeds sprouted cannot exceed seeds sown.');
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      const calcSproutDays = sproutDate
        ? diffDaysBetween(dateSown, sproutDate)
        : parsePositiveInt(daysToSprout, 0);
      const calcBloomDays = bloomDate
        ? diffDaysBetween(dateSown, bloomDate)
        : parsePositiveInt(daysToBloom, 0);

      if (editing) {
        await updateGrowthLog(workspace.id, editing.id, {
          trayLabel,
          dateSown,
          seedsSown: sown,
          seedsSprouted: sprouted,
          daysToSprout: calcSproutDays,
          daysToBloom: calcBloomDays,
          notes,
        });
      } else {
        const lot = lotMap.get(seedLotId);
        if (!lot) {
          setFormErr('Select a seed lot.');
          return;
        }
        await createGrowthLog(
          workspace.id,
          user,
          memberName,
          lot,
          {
            trayLabel,
            dateSown,
            seedsSown: sown,
            seedsSprouted: sprouted,
            daysToSprout: calcSproutDays,
            daysToBloom: calcBloomDays,
            notes,
          },
          decrementStock
        );
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Could not save growth log.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await removeGrowthLog(workspace.id, deleteTarget.id);
      setDeleteTarget(null);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const liveGermPct =
    parsePositiveInt(seedsSown, 0) > 0
      ? Math.round(
          (Math.min(parsePositiveInt(seedsSprouted, 0), parsePositiveInt(seedsSown, 1)) /
            parsePositiveInt(seedsSown, 1)) *
            1000
        ) / 10
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">
            Germination &amp; Growth Log
          </h1>
          <p className="text-sm text-[#4B5563] mt-1 max-w-2xl">
            Record sowings, sprouting counts, days to sprout, and days to bloom. Real germination
            averages automatically feed back into next season’s Order Planner.
          </p>
        </div>

        <button
          type="button"
          disabled={seedLots.length === 0}
          onClick={() => openNew()}
          className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          Log sowing
        </button>
      </div>

      {growthLogs.length === 0 ? (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-12 text-center">
          <h2 className="text-base font-semibold text-[#111827]">No sowing logs recorded yet</h2>
          <p className="text-sm text-[#4B5563] mt-1 mb-5 max-w-md mx-auto">
            {seedLots.length === 0
              ? 'Add or receive a seed lot first, then log tray sowings and bloom dates here.'
              : 'Log your first tray to start tracking real germination percentages, days to sprout, and days to bloom.'}
          </p>
          {seedLots.length > 0 && (
            <button
              type="button"
              onClick={() => openNew()}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer"
            >
              Log first sowing
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-[#E5E7EB] rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                <th className="py-2.5 px-4">Date Sown</th>
                <th className="py-2.5 px-4">Variety / Tray</th>
                <th className="py-2.5 px-4 text-right">Planted</th>
                <th className="py-2.5 px-4 text-right">Emerged</th>
                <th className="py-2.5 px-4 text-right">Germ %</th>
                <th className="py-2.5 px-4 text-right">Days to Sprout</th>
                <th className="py-2.5 px-4 text-right">Days to Bloom</th>
                <th className="py-2.5 px-4">Logged By</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] text-sm">
              {growthLogs.map((log) => {
                const v = varMap.get(log.varietyId);
                const germColor =
                  log.germPct >= 80
                    ? 'text-[#16A34A]'
                    : log.germPct >= 60
                    ? 'text-[#D97706]'
                    : 'text-[#DC2626]';
                const canModify = isOwner || log.createdBy === user.uid;
                return (
                  <tr key={log.id} className="hover:bg-[#F9FAFB]">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#374151] whitespace-nowrap">
                      {log.dateSown}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-[#111827]">{formatVarietyLabel(v)}</div>
                      <div className="text-xs text-[#6B7280]">{log.trayLabel || 'No tray label'}</div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                      {formatNumber(log.seedsSown)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#374151]">
                      {formatNumber(log.seedsSprouted)}
                    </td>
                    <td className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${germColor}`}>
                      {log.germPct}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {log.daysToSprout > 0 ? `${log.daysToSprout}d` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#4B5563]">
                      {log.daysToBloom > 0 ? `${log.daysToBloom}d` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-[#6B7280] truncate max-w-[140px]">
                      {log.loggedByName}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {canModify && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEdit(log)}
                            className="p-1.5 text-[#4B5563] hover:text-[#111827] cursor-pointer"
                            aria-label="Edit log"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(log)}
                            className="p-1.5 text-[#6B7280] hover:text-[#DC2626] cursor-pointer ml-0.5"
                            aria-label="Delete log"
                          >
                            <Trash2 className="w-4 h-4" />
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

      {/* Sowing / Growth Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="w-full max-w-lg bg-white border border-[#E5E7EB] rounded-lg shadow-lg p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                {editing ? 'Update Growth Log' : 'Log Sowing & Growth'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editing && (
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Seed lot</label>
                <select
                  value={seedLotId}
                  onChange={(e) => setSeedLotId(e.target.value)}
                  required
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                >
                  {seedLots.map((l) => {
                    const vName = formatVarietyLabel(varMap.get(l.varietyId));
                    const vndName = vndMap.get(l.vendorId)?.name || 'Vendor';
                    return (
                      <option key={l.id} value={l.id}>
                        {vName} — {vndName} ({formatNumber(l.leftoverSeeds)} left)
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Tray / bed</label>
                <input
                  type="text"
                  maxLength={80}
                  value={trayLabel}
                  onChange={(e) => setTrayLabel(e.target.value)}
                  placeholder="e.g., 72-cell Tray A3"
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Date sown</label>
                <input
                  type="date"
                  required
                  value={dateSown}
                  onChange={(e) => setDateSown(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Qty sown / planted
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={seedsSown}
                  onChange={(e) => setSeedsSown(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Sprouted / emerged ({liveGermPct}%)
                </label>
                <input
                  type="number"
                  min={0}
                  value={seedsSprouted}
                  onChange={(e) => setSeedsSprouted(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Sprout date (optional)
                </label>
                <input
                  type="date"
                  value={sproutDate}
                  onChange={(e) => {
                    setSproutDate(e.target.value);
                    if (e.target.value) {
                      setDaysToSprout(String(diffDaysBetween(dateSown, e.target.value)));
                    }
                  }}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Days to sprout
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={daysToSprout}
                  onChange={(e) => setDaysToSprout(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  First bloom date (optional)
                </label>
                <input
                  type="date"
                  value={bloomDate}
                  onChange={(e) => {
                    setBloomDate(e.target.value);
                    if (e.target.value) {
                      setDaysToBloom(String(diffDaysBetween(dateSown, e.target.value)));
                    }
                  }}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Days to bloom
                </label>
                <input
                  type="number"
                  min={0}
                  max={730}
                  value={daysToBloom}
                  onChange={(e) => setDaysToBloom(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
            </div>

            {!editing && (
              <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
                <input
                  type="checkbox"
                  checked={decrementStock}
                  onChange={(e) => setDecrementStock(e.target.checked)}
                  className="w-4 h-4 accent-[#1B4332]"
                />
                Subtract {formatNumber(parsePositiveInt(seedsSown, 0))} seeds from leftover count
              </label>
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
                {saving ? 'Saving…' : 'Save log'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete growth log?"
        description="Delete this germination and bloom entry? Leftover seed count will not be automatically reverted."
        confirmLabel="Delete"
        destructive
        busy={saving}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
