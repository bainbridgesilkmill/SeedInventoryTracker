import { GoogleSignInButton } from './GoogleSignInButton';
import { Sprout, FileSpreadsheet, Calculator, Users } from 'lucide-react';

interface SignedOutLandingProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export function SignedOutLanding({ onSignIn, isSigningIn, notice }: SignedOutLandingProps) {
  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8 border-b border-[#E5E7EB]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <Sprout className="w-5 h-5 text-[#1B4332]" />
          <span className="font-display text-lg font-bold tracking-tight text-[#111827]">
            SeedLedger
          </span>
        </div>
        <span className="text-xs text-[#6B7280] whitespace-nowrap shrink-0">
          Nursery &amp; Cut Flower Procurement
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <p className="text-sm font-medium text-[#1B4332]">
              Shared cloud workspace · Read-only Google Sheets import
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#111827] leading-[1.1]">
              Order the right seeds at the lowest landed cost.
            </h1>
            <p className="text-base text-[#4B5563] leading-relaxed max-w-xl">
              Connect your Google account to import past seed-order spreadsheets, compare supplier
              prices after shipping and free-shipping minimums, track leftover seed counts and
              viability years, and log germination and bloom windows with your team.
            </p>

            <div className="pt-2 space-y-3">
              <GoogleSignInButton
                onClick={onSignIn}
                disabled={isSigningIn}
                label={isSigningIn ? 'Signing in…' : 'Sign in with Google'}
              />
              {notice && (
                <p className="text-sm text-[#DC2626] max-w-md" role="alert">
                  {notice}
                </p>
              )}
              <p className="text-xs text-[#6B7280] max-w-md leading-relaxed">
                Uses read-only access to Google Sheets only when you import a spreadsheet by URL or
                ID. Access tokens remain strictly in browser memory.
              </p>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg divide-y divide-[#E5E7EB]">
            <div className="p-6 flex items-start gap-4">
              <FileSpreadsheet className="w-5 h-5 text-[#1B4332] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">Direct Google Sheets Import</h2>
                <p className="text-sm text-[#4B5563] mt-1 leading-relaxed">
                  Paste links to prior seasons’ spreadsheets, pick any tab, map columns, and bring
                  vendors and orders straight into your ledger.
                </p>
              </div>
            </div>
            <div className="p-6 flex items-start gap-4">
              <Calculator className="w-5 h-5 text-[#1B4332] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">Shipping-Aware Optimizer</h2>
                <p className="text-sm text-[#4B5563] mt-1 leading-relaxed">
                  Normalizes cost per seed across packet sizes, checks leftover viable stock, and
                  weighs split-vendor savings against extra shipping charges.
                </p>
              </div>
            </div>
            <div className="p-6 flex items-start gap-4">
              <Users className="w-5 h-5 text-[#1B4332] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">Owner &amp; Staff Workspace</h2>
                <p className="text-sm text-[#4B5563] mt-1 leading-relaxed">
                  Invite staff by Google email so everyone can log sowings, germination rates, days
                  to sprout, and days to bloom from the greenhouse or office.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
