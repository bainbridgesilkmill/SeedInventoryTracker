import { useState } from 'react';
import { User } from 'firebase/auth';
import { Sprout, Users, ArrowRight, LogOut } from 'lucide-react';
import { WorkspaceInvite } from '../types/seedledger';

interface WorkspaceOnboardingProps {
  user: User;
  pendingInvites: WorkspaceInvite[];
  onCreateWorkspace: (name: string, defaultSeason: number) => Promise<void>;
  onAcceptInvite: (invite: WorkspaceInvite) => Promise<void>;
  onSignOut: () => void;
}

export function WorkspaceOnboarding({
  user,
  pendingInvites,
  onCreateWorkspace,
  onAcceptInvite,
  onSignOut,
}: WorkspaceOnboardingProps) {
  const nextYear = new Date().getFullYear() + 1;
  const [name, setName] = useState('');
  const [season, setSeason] = useState(String(nextYear));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter your nursery or flower farm name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreateWorkspace(name.trim(), Number.parseInt(season, 10) || nextYear);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async (invite: WorkspaceInvite) => {
    setBusy(true);
    setError(null);
    try {
      await onAcceptInvite(invite);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join workspace.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col">
      <header className="w-full max-w-5xl mx-auto px-6 py-5 flex items-center justify-between border-b border-[#E5E7EB]">
        <div className="flex items-center gap-2.5">
          <Sprout className="w-5 h-5 text-[#1B4332]" />
          <span className="font-display text-lg font-bold tracking-tight text-[#111827]">
            SeedLedger
          </span>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="text-[#4B5563] hidden sm:inline truncate max-w-[240px]">
            {user.email}
          </span>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 text-[#4B5563] hover:text-[#111827] cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-xl space-y-6">
          {pendingInvites.length > 0 && (
            <section className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <Users className="w-5 h-5 text-[#1B4332]" />
                <h1 className="text-lg font-semibold text-[#111827]">Pending Team Invitations</h1>
              </div>
              <p className="text-sm text-[#4B5563]">
                You’ve been invited to collaborate in a shared nursery workspace.
              </p>
              <div className="divide-y divide-[#E5E7EB] border-t border-[#E5E7EB]">
                {pendingInvites.map((inv) => (
                  <div key={inv.id} className="pt-4 pb-2 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] truncate">
                        {inv.workspaceName}
                      </p>
                      <p className="text-xs text-[#6B7280] mt-0.5">
                        Role: {inv.role === 'owner' ? 'Owner' : 'Staff'}
                        <span className="mx-1.5">·</span>
                        {inv.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAccept(inv)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      Join workspace
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="bg-white border border-[#E5E7EB] rounded-lg p-6 sm:p-8">
            <h2 className="text-xl font-semibold text-[#111827]">
              {pendingInvites.length > 0
                ? 'Or create a new nursery workspace'
                : 'Set up your nursery workspace'}
            </h2>
            <p className="text-sm text-[#4B5563] mt-1.5 leading-relaxed">
              You’ll be the workspace Owner and can invite staff by their Google email anytime.
            </p>

            <form onSubmit={handleCreate} className="mt-6 space-y-4">
              <div>
                <label htmlFor="ws-name" className="block text-sm font-medium text-[#111827] mb-1.5">
                  Nursery or farm name
                </label>
                <input
                  id="ws-name"
                  type="text"
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Meadow Creek Cut Flowers"
                  className="w-full h-10 px-3 text-sm bg-white border border-[#D1D5DB] rounded-md text-[#111827] placeholder:text-[#9CA3AF]"
                  required
                />
              </div>

              <div>
                <label htmlFor="ws-season" className="block text-sm font-medium text-[#111827] mb-1.5">
                  Upcoming planting season year
                </label>
                <input
                  id="ws-season"
                  type="number"
                  min={2020}
                  max={2100}
                  value={season}
                  onChange={(e) => setSeason(e.target.value)}
                  className="w-36 h-10 px-3 text-sm font-mono tabular-nums bg-white border border-[#D1D5DB] rounded-md text-[#111827]"
                />
              </div>

              {error && (
                <p className="text-sm text-[#DC2626]" role="alert">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto px-5 py-2.5 text-sm font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {busy ? 'Creating workspace…' : 'Create workspace'}
              </button>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}
