import { useState } from 'react';
import { UserPlus, Trash2, CheckCircle2 } from 'lucide-react';
import {
  MemberRole,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
} from '../types/seedledger';
import {
  inviteTeamMember,
  removeMember,
  revokeInvite,
  updateMemberRole,
  updateWorkspaceSettings,
} from '../lib/workspaceStore';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface TeamAccessViewProps {
  workspace: Workspace;
  userId: string;
  role: MemberRole;
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
  onRefresh: () => Promise<void>;
  onWorkspaceUpdated: (updated: Workspace) => void;
}

export function TeamAccessView({
  workspace,
  userId,
  role,
  members,
  invites,
  onRefresh,
  onWorkspaceUpdated,
}: TeamAccessViewProps) {
  const isOwner = role === 'owner';

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>('staff');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [wsName, setWsName] = useState(workspace.name);
  const [defaultSeason, setDefaultSeason] = useState(String(workspace.defaultSeason));
  const [defaultBuffer, setDefaultBuffer] = useState(String(workspace.defaultBufferPct));
  const [minSplitDollars, setMinSplitDollars] = useState(
    (workspace.minSplitSavingsCents / 100).toFixed(2)
  );
  const [overbuyRatio, setOverbuyRatio] = useState(String(workspace.overbuyRatioThreshold));
  const [settingsSaved, setSettingsSaved] = useState(false);

  const [confirmRemove, setConfirmRemove] = useState<{
    type: 'member' | 'invite';
    id: string;
    label: string;
  } | null>(null);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inviteEmail.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@')) {
      setError('Enter a valid Google email address.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await inviteTeamMember(workspace, userId, cleaned, inviteRole);
      setInviteEmail('');
      setNotice(`Invitation saved for ${cleaned}. They’ll join automatically when signing in with Google.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send invitation.');
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (member: WorkspaceMember, nextRole: MemberRole) => {
    setBusy(true);
    try {
      await updateMemberRole(workspace.id, member.uid, nextRole, member.displayName);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!confirmRemove) return;
    setBusy(true);
    try {
      if (confirmRemove.type === 'member') {
        await removeMember(workspace.id, confirmRemove.id);
      } else {
        await revokeInvite(confirmRemove.id);
      }
      setConfirmRemove(null);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSettingsSaved(false);
    try {
      const updates = {
        name: wsName.trim() || workspace.name,
        defaultSeason: Number.parseInt(defaultSeason, 10) || workspace.defaultSeason,
        defaultBufferPct: Math.max(0, Math.min(100, Number.parseInt(defaultBuffer, 10) || 15)),
        minSplitSavingsCents: Math.max(
          0,
          Math.round((Number.parseFloat(minSplitDollars) || 0) * 100)
        ),
        overbuyRatioThreshold: Math.max(1, Number.parseFloat(overbuyRatio) || 1.5),
      };
      await updateWorkspaceSettings(workspace.id, updates);
      onWorkspaceUpdated({ ...workspace, ...updates });
      setSettingsSaved(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold text-[#111827] tracking-tight">
          Team Access &amp; Settings
        </h1>
        <p className="text-sm text-[#4B5563] mt-1">
          Manage who can view and update your shared nursery ledger, plus default ordering rules.
        </p>
      </div>

      {/* Members */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E7EB]">
          <h2 className="text-base font-semibold text-[#111827]">
            Workspace members ({members.length})
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Owners manage imports, supplier contracts, deletes, and invites · Staff update leftover
            counts, growth logs, and draft orders.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-xs font-medium text-[#4B5563]">
                <th className="py-2.5 px-6">Name</th>
                <th className="py-2.5 px-4">Email</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] text-sm">
              {members.map((m) => (
                <tr key={m.uid}>
                  <td className="py-3 px-6 font-medium text-[#111827]">
                    {m.displayName}
                    {m.uid === userId && (
                      <span className="ml-2 text-xs font-normal text-[#6B7280]">(You)</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-[#4B5563]">{m.email}</td>
                  <td className="py-3 px-4">
                    {isOwner && m.uid !== userId ? (
                      <select
                        value={m.role}
                        onChange={(e) => handleRoleChange(m, e.target.value as MemberRole)}
                        className="h-8 px-2 text-xs bg-white border border-[#D1D5DB] rounded"
                      >
                        <option value="staff">Staff</option>
                        <option value="owner">Owner</option>
                      </select>
                    ) : (
                      <span className="text-xs text-[#374151] capitalize">{m.role}</span>
                    )}
                  </td>
                  <td className="py-3 px-6 text-right">
                    {isOwner && m.uid !== userId && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmRemove({
                            type: 'member',
                            id: m.uid,
                            label: m.displayName,
                          })
                        }
                        className="p-1.5 text-[#6B7280] hover:text-[#DC2626] cursor-pointer"
                        aria-label={`Remove ${m.displayName}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Invite staff (Owner only) */}
      {isOwner && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Invite staff or co-owner</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Enter their Google email. The next time they sign in to SeedLedger, they’ll see an
              invitation to join {workspace.name}.
            </p>
          </div>
          <form onSubmit={handleInvite} className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[240px]">
              <label htmlFor="inv-email" className="block text-xs font-medium text-[#374151] mb-1">
                Google email address
              </label>
              <input
                id="inv-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="grower@example.com"
                className="w-full h-10 px-3 text-sm border border-[#D1D5DB] rounded-md"
              />
            </div>
            <div>
              <label htmlFor="inv-role" className="block text-xs font-medium text-[#374151] mb-1">
                Role
              </label>
              <select
                id="inv-role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as MemberRole)}
                className="h-10 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md"
              >
                <option value="staff">Staff</option>
                <option value="owner">Owner</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="h-10 px-4 inline-flex items-center gap-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <UserPlus className="w-4 h-4" />
              Add invite
            </button>
          </form>

          {error && <p className="text-xs text-[#DC2626]">{error}</p>}
          {notice && <p className="text-xs text-[#16A34A]">{notice}</p>}

          {invites.length > 0 && (
            <div className="border-t border-[#E5E7EB] pt-4 divide-y divide-[#E5E7EB]">
              {invites.map((inv) => (
                <div key={inv.id} className="py-2.5 flex items-center justify-between gap-4 text-sm">
                  <div className="min-w-0">
                    <span className="text-[#111827]">{inv.email}</span>
                    <span className="mx-1.5 text-[#9CA3AF]">·</span>
                    <span className="text-xs text-[#6B7280] capitalize">{inv.role}</span>
                    <span className="mx-1.5 text-[#9CA3AF]">·</span>
                    <span
                      className={`text-xs capitalize ${
                        inv.status === 'accepted'
                          ? 'text-[#16A34A]'
                          : inv.status === 'revoked'
                          ? 'text-[#DC2626]'
                          : 'text-[#D97706]'
                      }`}
                    >
                      {inv.status}
                    </span>
                  </div>
                  {inv.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmRemove({ type: 'invite', id: inv.id, label: inv.email })
                      }
                      className="text-xs text-[#DC2626] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Workspace optimizer defaults */}
      {isOwner && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg p-6">
          <h2 className="text-base font-semibold text-[#111827] mb-4">
            Workspace &amp; optimizer defaults
          </h2>
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Nursery name
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  className="w-full h-9 px-3 text-sm border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Default planting season year
                </label>
                <input
                  type="number"
                  min={2020}
                  max={2100}
                  value={defaultSeason}
                  onChange={(e) => setDefaultSeason(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Default safety buffer (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={defaultBuffer}
                  onChange={(e) => setDefaultBuffer(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Min savings to split vendors ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={minSplitDollars}
                  onChange={(e) => setMinSplitDollars(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Overbuy warning ratio (e.g., 1.5× needed)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  max="20"
                  value={overbuyRatio}
                  onChange={(e) => setOverbuyRatio(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums border border-[#D1D5DB] rounded-md"
                />
              </div>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer disabled:opacity-60"
              >
                Save defaults
              </button>
              {settingsSaved && (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#16A34A]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Saved
                </span>
              )}
            </div>
          </form>
        </section>
      )}

      <ConfirmDialog
        open={Boolean(confirmRemove)}
        title={confirmRemove?.type === 'member' ? 'Remove team member?' : 'Revoke invitation?'}
        description={
          confirmRemove?.type === 'member'
            ? `Remove ${confirmRemove?.label} from ${workspace.name}? They will immediately lose access to shared records.`
            : `Revoke the pending invite for ${confirmRemove?.label}?`
        }
        confirmLabel={confirmRemove?.type === 'member' ? 'Remove' : 'Revoke'}
        destructive
        busy={busy}
        onConfirm={handleConfirmRemove}
        onCancel={() => setConfirmRemove(null)}
      />
    </div>
  );
}
