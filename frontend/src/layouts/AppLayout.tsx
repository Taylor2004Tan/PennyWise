import { NavLink, Outlet } from 'react-router-dom';
import {
  LayoutDashboard,
  Plus,
  Mic,
  ScanLine,
  TrendingUp,
  ArrowLeftRight,
  PieChart,
  Target,
  Settings,
  Sun,
  Moon,
  LogOut,
  Wallet,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';

const SIDEBAR_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/add', label: 'Add Entry', icon: Plus },
  { to: '/voice', label: 'Voice Assistant', icon: Mic },
  { to: '/receipts', label: 'Receipts', icon: ScanLine },
  { to: '/analytics', label: 'Analytics', icon: TrendingUp },
  { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { to: '/budgets', label: 'Budgets', icon: PieChart },
  { to: '/goals', label: 'Goals & Debt', icon: Target },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppLayout() {
  const { theme, toggleTheme } = useTheme();
  const { profile, authUser, signOut } = useAuth();

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-navy-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-navy-900">
        <div className="flex items-center gap-3 px-6 py-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500 ring-1 ring-emerald-500/30">
            <Wallet className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight">PennyWise</h1>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Your money. Your control.
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-2">
          {SIDEBAR_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all ${
                  isActive
                    ? 'bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-navy-800 dark:hover:text-slate-100'
                }`
              }
            >
              <Icon className="h-4.5 w-4.5" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-slate-200/80 p-4 dark:border-slate-800/80">
          <div className="mb-3 rounded-xl bg-slate-100 px-3 py-2.5 dark:bg-navy-950/70">
            <p className="truncate text-xs font-bold">
              {profile?.full_name || authUser?.email?.split('@')[0] || 'My Account'}
            </p>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {authUser?.email}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="pw-btn-secondary flex-1 py-2 text-xs"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button
              type="button"
              onClick={signOut}
              className="pw-btn-secondary px-3 py-2 text-xs text-rose-500 hover:text-rose-400"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col lg:pl-64">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200/80 bg-white/85 px-4 py-3 backdrop-blur-md dark:border-slate-800/80 dark:bg-navy-950/85 lg:hidden">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-500">
              <Wallet className="h-4.5 w-4.5" />
            </div>
            <span className="text-base font-extrabold tracking-tight">PennyWise</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-navy-800"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />}
            </button>
            <NavLink
              to="/voice"
              className="rounded-lg p-2 text-emerald-500 hover:bg-emerald-500/10"
              aria-label="Voice Assistant"
            >
              <Mic className="h-4.5 w-4.5" />
            </NavLink>
            <NavLink
              to="/receipts"
              className="rounded-lg p-2 text-sky-500 hover:bg-sky-500/10"
              aria-label="Scan Receipt"
            >
              <ScanLine className="h-4.5 w-4.5" />
            </NavLink>
            <NavLink
              to="/settings"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-navy-800"
              aria-label="Settings"
            >
              <Settings className="h-4.5 w-4.5" />
            </NavLink>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-5 sm:px-6 lg:pb-12 lg:pt-8">
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/80 bg-white/95 px-2 pt-2 pb-safe backdrop-blur-lg dark:border-slate-800/80 dark:bg-navy-900/95 lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5 items-end">
          <MobileNavItem to="/" icon={LayoutDashboard} label="Home" end />
          <MobileNavItem to="/transactions" icon={ArrowLeftRight} label="History" />
          <div className="flex justify-center">
            <NavLink
              to="/add"
              aria-label="Add Expense"
              className="-mt-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 active:scale-95 transition-transform"
            >
              <Plus className="h-6 w-6 stroke-[2.5]" />
            </NavLink>
          </div>
          <MobileNavItem to="/budgets" icon={PieChart} label="Budgets" />
          <MobileNavItem to="/goals" icon={Target} label="Goals" />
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
        `flex flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold transition-colors ${
          isActive
            ? 'text-emerald-600 dark:text-emerald-400'
            : 'text-slate-500 dark:text-slate-400'
        }`
      }
    >
      <Icon className="h-5 w-5" />
      <span>{label}</span>
    </NavLink>
  );
}
