import { useCallback, useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  Calculator,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ShoppingBag,
  Sprout,
  Store,
  Users,
  X,
} from 'lucide-react';
import {
  googleSignIn,
  initAuth,
  logout,
  testConnection,
} from './lib/firebase';
import {
  acceptWorkspaceInvite,
  createWorkspaceForOwner,
  loadWorkspaceData,
  resolveUserWorkspace,
} from './lib/workspaceStore';
import {
  AppView,
  Workspace,
  WorkspaceData,
  WorkspaceInvite,
  WorkspaceMember,
} from './types/seedledger';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignedOutLanding } from './components/SignedOutLanding';
import { WorkspaceOnboarding } from './components/WorkspaceOnboarding';
import { OverviewView } from './views/OverviewView';
import { OrderPlannerView } from './views/OrderPlannerView';
import { InventoryView } from './views/InventoryView';
import { GrowthLogView } from './views/GrowthLogView';
import { OrdersView } from './views/OrdersView';
import { VendorsQuotesView } from './views/VendorsQuotesView';
import { ImportSheetsView } from './views/ImportSheetsView';
import { TeamAccessView } from './views/TeamAccessView';

const NAV_ITEMS: { id: AppView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'planner', label: 'Order Planner', icon: Calculator },
  { id: 'inventory', label: 'Inventory', icon: Package },
  { id: 'growth', label: 'Growth Log', icon: Activity },
  { id: 'orders', label: 'Purchase Orders', icon: ShoppingBag },
  { id: 'vendors', label: 'Vendors & Quotes', icon: Store },
  { id: 'import', label: 'Import Sheets', icon: FileSpreadsheet },
  { id: 'team', label: 'Team & Settings', icon: Users },
];

const EMPTY_DATA: WorkspaceData = {
  vendors: [],
  varieties: [],
  quotes: [],
  seedLots: [],
  orders: [],
  growthLogs: [],
  members: [],
  invites: [],
};

function SeedLedgerApp() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [resolvingWorkspace, setResolvingWorkspace] = useState(false);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [member, setMember] = useState<WorkspaceMember | null>(null);
  const [pendingInvites, setPendingInvites] = useState<WorkspaceInvite[]>([]);

  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [data, setData] = useState<WorkspaceData>(EMPTY_DATA);

  const [view, setView] = useState<AppView>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [preselectedLotId, setPreselectedLotId] = useState<string | null>(null);

  useEffect(() => {
    testConnection();
    const unsubscribe = initAuth(
      (signedInUser) => {
        setUser(signedInUser);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setWorkspace(null);
        setMember(null);
        setPendingInvites([]);
        setData(EMPTY_DATA);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  const refreshData = useCallback(async () => {
    if (!workspace || !member || !user) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const next = await loadWorkspaceData(workspace.id, member.role, user.uid);
      setData(next);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Unable to load workspace data.');
    } finally {
      setLoadingData(false);
    }
  }, [workspace, member, user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setResolvingWorkspace(true);
    resolveUserWorkspace(user)
      .then((res) => {
        if (!active) return;
        setWorkspace(res.workspace);
        setMember(res.member);
        setPendingInvites(res.pendingInvites);
      })
      .catch((err) => {
        if (!active) return;
        setDataError(err instanceof Error ? err.message : 'Failed to resolve workspace.');
      })
      .finally(() => {
        if (active) setResolvingWorkspace(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (workspace && member && user) {
      refreshData();
    }
  }, [workspace, member, user, refreshData]);

  const handleLogin = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setNeedsAuth(false);
    } catch (err) {
      console.error('Sign-in failed:', err);
      setAuthNotice('Sign-in was cancelled or blocked. Allow pop-ups and try again.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleReconnectSheets = async (): Promise<string | null> => {
    try {
      const result = await googleSignIn();
      setUser(result.user);
      return result.accessToken;
    } catch (err) {
      console.error('Sheets reconnect failed:', err);
      return null;
    }
  };

  const handleSignOut = async () => {
    await logout();
    setView('overview');
  };

  const handleCreateWorkspace = async (name: string, defaultSeason: number) => {
    if (!user) return;
    const created = await createWorkspaceForOwner(user, name, defaultSeason);
    setWorkspace(created.workspace);
    setMember(created.member);
    setPendingInvites([]);
  };

  const handleAcceptInvite = async (invite: WorkspaceInvite) => {
    if (!user) return;
    const joined = await acceptWorkspaceInvite(user, invite);
    setWorkspace(joined.workspace);
    setMember(joined.member);
    setPendingInvites([]);
  };

  const handleNavigate = (nextView: AppView) => {
    setView(nextView);
    setMobileMenuOpen(false);
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center">
        <div className="text-sm text-[#4B5563]">Loading SeedLedger…</div>
      </div>
    );
  }

  if (needsAuth || !user) {
    return (
      <SignedOutLanding
        onSignIn={handleLogin}
        isSigningIn={isSigningIn}
        notice={authNotice}
      />
    );
  }

  if (resolvingWorkspace) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center">
        <div className="text-sm text-[#4B5563]">Checking workspace access…</div>
      </div>
    );
  }

  if (!workspace || !member) {
    return (
      <WorkspaceOnboarding
        user={user}
        pendingInvites={pendingInvites}
        onCreateWorkspace={handleCreateWorkspace}
        onAcceptInvite={handleAcceptInvite}
        onSignOut={handleSignOut}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === view) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#E5E7EB]">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#E5E7EB]">
          <Sprout className="w-5 h-5 text-[#1B4332] shrink-0" />
          <span className="font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap">
            SeedLedger
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Workspace navigation">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = view === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleNavigate(id)}
                className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#E9F2EE] text-[#1B4332]'
                    : 'text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E5E7EB] space-y-2.5">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#111827] truncate">{member.displayName}</p>
            <p className="text-xs text-[#6B7280] capitalize truncate">
              {member.role} · {workspace.name}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 text-xs text-[#4B5563] hover:text-[#111827] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-[#E5E7EB] z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#E5E7EB]">
              <div className="flex items-center gap-2">
                <Sprout className="w-5 h-5 text-[#1B4332]" />
                <span className="font-display text-base font-bold text-[#111827]">SeedLedger</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-[#6B7280] cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = view === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleNavigate(id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md cursor-pointer ${
                      active
                        ? 'bg-[#E9F2EE] text-[#1B4332]'
                        : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-[#E5E7EB]">
              <p className="text-xs font-medium text-[#111827] truncate">{member.displayName}</p>
              <button
                type="button"
                onClick={handleSignOut}
                className="mt-2 inline-flex items-center gap-1.5 text-xs text-[#4B5563] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-[#E5E7EB] px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-[#4B5563] hover:text-[#111827] cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#6B7280] truncate">
              <span className="hidden sm:inline">{workspace.name}</span>
              <span className="hidden sm:inline mx-2 text-[#D1D5DB]">/</span>
              <span className="font-medium text-[#111827]">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('import')}
              className="hidden sm:inline-flex px-3.5 py-2 text-xs font-medium text-[#111827] bg-white border border-[#D1D5DB] rounded-md hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap"
            >
              Import Sheet
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('planner')}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#1B4332] rounded-md hover:bg-[#2D6A4F] cursor-pointer whitespace-nowrap"
            >
              Plan Order
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-[1360px] w-full mx-auto">
          {dataError && (
            <div
              className="mb-6 bg-white border border-[#DC2626]/40 rounded-lg px-5 py-3 text-sm text-[#DC2626] flex items-center justify-between gap-4"
              role="alert"
            >
              <span className="break-words">{dataError}</span>
              <button
                type="button"
                onClick={refreshData}
                className="text-xs font-medium underline cursor-pointer whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}

          {loadingData &&
          data.vendors.length === 0 &&
          data.varieties.length === 0 &&
          data.seedLots.length === 0 ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-8 w-64 bg-[#E5E7EB] rounded" />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="h-24 bg-[#E5E7EB] rounded-lg" />
                <div className="h-24 bg-[#E5E7EB] rounded-lg" />
                <div className="h-24 bg-[#E5E7EB] rounded-lg" />
                <div className="h-24 bg-[#E5E7EB] rounded-lg" />
              </div>
              <div className="h-64 bg-[#E5E7EB] rounded-lg" />
            </div>
          ) : (
            <>
              {view === 'overview' && (
                <OverviewView
                  workspace={workspace}
                  vendors={data.vendors}
                  varieties={data.varieties}
                  quotes={data.quotes}
                  seedLots={data.seedLots}
                  orders={data.orders}
                  growthLogs={data.growthLogs}
                  onNavigate={handleNavigate}
                />
              )}
              {view === 'planner' && (
                <OrderPlannerView
                  workspace={workspace}
                  userId={user.uid}
                  varieties={data.varieties}
                  vendors={data.vendors}
                  quotes={data.quotes}
                  seedLots={data.seedLots}
                  growthLogs={data.growthLogs}
                  onRefresh={refreshData}
                  onNavigate={(target) => handleNavigate(target)}
                />
              )}
              {view === 'inventory' && (
                <InventoryView
                  workspace={workspace}
                  userId={user.uid}
                  role={member.role}
                  varieties={data.varieties}
                  vendors={data.vendors}
                  seedLots={data.seedLots}
                  growthLogs={data.growthLogs}
                  onRefresh={refreshData}
                  onLogSowing={(lotId) => {
                    setPreselectedLotId(lotId);
                    handleNavigate('growth');
                  }}
                />
              )}
              {view === 'growth' && (
                <GrowthLogView
                  workspace={workspace}
                  user={user}
                  memberName={member.displayName}
                  role={member.role}
                  varieties={data.varieties}
                  vendors={data.vendors}
                  seedLots={data.seedLots}
                  growthLogs={data.growthLogs}
                  preselectedLotId={preselectedLotId}
                  onClearPreselectedLot={() => setPreselectedLotId(null)}
                  onRefresh={refreshData}
                />
              )}
              {view === 'orders' && (
                <OrdersView
                  workspace={workspace}
                  userId={user.uid}
                  role={member.role}
                  orders={data.orders}
                  varieties={data.varieties}
                  onRefresh={refreshData}
                  onNavigatePlanner={() => handleNavigate('planner')}
                />
              )}
              {view === 'vendors' && (
                <VendorsQuotesView
                  workspace={workspace}
                  userId={user.uid}
                  role={member.role}
                  vendors={data.vendors}
                  varieties={data.varieties}
                  quotes={data.quotes}
                  onRefresh={refreshData}
                />
              )}
              {view === 'import' && (
                <ImportSheetsView
                  workspace={workspace}
                  userId={user.uid}
                  role={member.role}
                  vendors={data.vendors}
                  varieties={data.varieties}
                  quotes={data.quotes}
                  onReconnectSheets={handleReconnectSheets}
                  onImported={refreshData}
                />
              )}
              {view === 'team' && (
                <TeamAccessView
                  workspace={workspace}
                  userId={user.uid}
                  role={member.role}
                  members={data.members}
                  invites={data.invites}
                  onRefresh={refreshData}
                  onWorkspaceUpdated={setWorkspace}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SeedLedgerApp />
    </ErrorBoundary>
  );
}
