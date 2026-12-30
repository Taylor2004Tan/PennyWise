import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Plus,
  Mic,
  ScanLine,
  TrendingUp,
  ArrowLeftRight,
  PieChart,
  Target,
  UserCircle2,
  Sun,
  Moon,
  LogOut,
  TrendingDown,
  X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';

const SIDEBAR_ITEMS = [
  { to: '/', label: 'Home', icon: LayoutDashboard, end: true },
  { to: '/transactions', label: 'History', icon: ArrowLeftRight },
  { to: '/add', label: 'Add Entry', icon: Plus },
  { to: '/voice', label: 'Voice AI', icon: Mic },
  { to: '/receipts', label: 'Receipts', icon: ScanLine },
  { to: '/analytics', label: 'Analytics', icon: TrendingUp },
  { to: '/budgets', label: 'Budgets', icon: PieChart },
  { to: '/goals', label: 'Goals & Debt', icon: Target },
  { to: '/account', label: 'Account', icon: UserCircle2 },
];

export function AppLayout() {
  const { theme, toggleTheme } = useTheme();
  const { profile, authUser, signOut } = useAuth();
  const navigate = useNavigate();
  const [quickOpen, setQuickOpen] = useState(false);

  const goQuick = (path: string) => {
    setQuickOpen(false);
    navigate(path);
  };

  return (
    <div className="flex min-h-screen text-slate-900 dark:text-slate-100">
      {/* Desktop Floating Smoked-Glass Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-4 lg:left-4 lg:flex lg:w-64 lg:flex-col pw-glass overflow-hidden z-30">
        <div className="flex items-center gap-3 px-5 pb-5 pt-6">
          <BrandLogo size="md" />
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold tracking-tight leading-tight">PennyWise</h1>
            <p className="text-[11px] font-medium text-sage-500 dark:text-sage-400">
              Your money. Your control.
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-1">
          {SIDEBAR_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-semibold transition-all ${
                  isActive
                    ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                    : 'text-slate-600 hover:bg-white/50 dark:text-sage-400 dark:hover:bg-white/[0.06] dark:hover:text-white'
                }`
              }
            >
              <Icon className="h-4.5 w-4.5 shrink-0" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-emerald-900/10 p-4 dark:border-mint-300/10">
          <NavLink
            to="/account"
            className="mb-3 flex items-center gap-2.5 rounded-2xl bg-white/50 px-3 py-2.5 transition-colors hover:bg-white/70 dark:bg-obsidian-950/55 dark:hover:bg-obsidian-950/80"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-mint-400/20 text-xs font-extrabold text-emerald-700 ring-1 ring-mint-400/35 dark:text-mint-300">
              {(profile?.full_name || authUser?.email || 'P').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold">
                {profile?.full_name || authUser?.email?.split('@')[0] || 'My Account'}
              </p>
              <p className="truncate text-[10px] text-sage-500 dark:text-sage-400">
                {authUser?.email}
              </p>
            </div>
          </NavLink>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="pw-btn-secondary flex-1 py-2 text-xs"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5 text-mint-400" /> : <Moon className="h-3.5 w-3.5" />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button
              type="button"
              onClick={signOut}
              className="pw-btn-secondary px-3 py-2 text-xs text-rose-500 hover:text-rose-400"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[18rem]">
        {/* Mobile Floating Glass Header */}
        <header className="sticky top-0 z-30 px-3 pt-3 lg:hidden">
          <div className="pw-glass-pill flex items-center justify-between rounded-full px-3.5 py-2">
            <NavLink to="/" className="flex items-center gap-2.5">
              <BrandLogo size="sm" />
              <span className="text-sm font-extrabold tracking-tight">PennyWise</span>
            </NavLink>
            <div className="flex items-center gap-1">
              <NavLink
                to="/voice"
                className="flex h-8 w-8 items-center justify-center rounded-full text-emerald-600 hover:bg-mint-400/15 dark:text-mint-400 transition-colors"
                aria-label="Voice Assistant"
              >
                <Mic className="h-4 w-4" />
              </NavLink>
              <NavLink
                to="/receipts"
                className="flex h-8 w-8 items-center justify-center rounded-full text-emerald-600 hover:bg-mint-400/15 dark:text-mint-300 transition-colors"
                aria-label="Scan Receipt"
              >
                <ScanLine className="h-4 w-4" />
              </NavLink>
              <button
                type="button"
                onClick={toggleTheme}
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-600 hover:bg-white/40 dark:text-sage-400 dark:hover:bg-white/10 transition-colors"
                aria-label="Toggle theme"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-32 pt-5 sm:px-6 lg:pb-12 lg:pt-8">
          <Outlet />
        </main>
      </div>

      {/* Quick-Add Glass Action Sheet (Mobile + trigger) */}
      {quickOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-4 backdrop-blur-sm lg:hidden"
          onClick={() => setQuickOpen(false)}
        >
          <div
            className="pw-glass-strong mb-20 w-full max-w-sm space-y-3 p-4 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <p className="text-xs font-bold uppercase tracking-wider text-mint-300/90">
                Quick Add
              </p>
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-slate-300 hover:bg-white/20"
                aria-label="Close quick add"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => goQuick('/add?tab=expense')}
                className="flex flex-col items-start gap-2 rounded-2xl border border-rose-400/25 bg-rose-500/12 p-3.5 text-left active:scale-95 transition-transform"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/20 text-rose-300">
                  <TrendingDown className="h-4.5 w-4.5" />
                </div>
                <div>
                  <p className="text-sm font-bold">Expense</p>
                  <p className="text-[10px] text-slate-300/80">Keypad entry</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => goQuick('/add?tab=income')}
                className="flex flex-col items-start gap-2 rounded-2xl border border-mint-400/25 bg-mint-400/12 p-3.5 text-left active:scale-95 transition-transform"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-mint-400/20 text-mint-300">
                  <TrendingUp className="h-4.5 w-4.5" />
                </div>
                <div>
                  <p className="text-sm font-bold">Income</p>
                  <p className="text-[10px] text-slate-300/80">Salary or credit</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => goQuick('/voice')}
                className="flex flex-col items-start gap-2 rounded-2xl border border-emerald-400/25 bg-emerald-500/12 p-3.5 text-left active:scale-95 transition-transform"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
                  <Mic className="h-4.5 w-4.5" />
                </div>
                <div>
                  <p className="text-sm font-bold">Voice AI</p>
                  <p className="text-[10px] text-slate-300/80">Speak naturally</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => goQuick('/receipts')}
                className="flex flex-col items-start gap-2 rounded-2xl border border-teal-400/25 bg-teal-500/12 p-3.5 text-left active:scale-95 transition-transform"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-500/20 text-teal-200">
                  <ScanLine className="h-4.5 w-4.5" />
                </div>
                <div>
                  <p className="text-sm font-bold">Scan Bill</p>
                  <p className="text-[10px] text-slate-300/80">Receipt or UPI</p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Floating Smoked-Glass Bottom Navigation (4 tabs + elevated glowing +) */}
      <nav className="fixed inset-x-3 bottom-0 z-40 pb-safe lg:hidden">
        <div className="pw-glass-pill mx-auto grid max-w-md grid-cols-5 items-center rounded-[28px] px-2 py-1.5">
          <MobileNavItem to="/" icon={LayoutDashboard} label="Home" end />
          <MobileNavItem to="/transactions" icon={ArrowLeftRight} label="History" />
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setQuickOpen((o) => !o)}
              aria-label="Quick add entry"
              className={`-mt-6 flex h-13 w-13 h-[52px] w-[52px] items-center justify-center rounded-full text-obsidian-950 transition-all active:scale-95 ${
                quickOpen ? 'rotate-45' : ''
              }`}
              style={{
                background: 'linear-gradient(135deg, #a7f3d0 0%, #5cf2a0 52%, #10b981 100%)',
                boxShadow:
                  '0 0 26px rgba(92, 242, 160, 0.45), 0 8px 20px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255,255,255,0.65)',
              }}
            >
              <Plus className="h-6 w-6 stroke-[2.6]" />
            </button>
          </div>
          <MobileNavItem to="/analytics" icon={TrendingUp} label="Analytics" />
          <MobileNavItem to="/account" icon={UserCircle2} label="Account" />
        </div>
      </nav>
    </div>
  );
}

function MobileNavItem({
  to,
  icon: Icon,
  label,
  end,
}: {
  to: string;
  icon: typeof LayoutDashboard;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[10px] font-semibold transition-all ${
          isActive
            ? 'text-emerald-700 dark:text-mint-400'
            : 'text-sage-500 dark:text-sage-400/80'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <div className="relative flex flex-col items-center">
            <Icon className="h-5 w-5" />
            {isActive && (
              <span className="mt-0.5 h-1 w-1 rounded-full bg-emerald-600 dark:bg-mint-400 shadow-mint-sm" />
            )}
          </div>
          <span>{label}</span>
        </>
      )}
    </NavLink>
  );
}
