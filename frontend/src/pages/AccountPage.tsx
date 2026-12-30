import { Link } from 'react-router-dom';
import {
  ChevronRight,
  Settings,
  PieChart,
  Target,
  ScanLine,
  Mic,
  TrendingUp,
  Sun,
  Moon,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { BrandLogo } from '../components/BrandLogo';

const HUB_LINKS = [
  {
    to: '/settings',
    title: 'Edit Profile & Defaults',
    subtitle: 'Name, opening balance & recurring salary',
    icon: Settings,
    accent: '#5cf2a0',
  },
  {
    to: '/budgets',
    title: 'Budgets',
    subtitle: 'Monthly cap & category spending limits',
    icon: PieChart,
    accent: '#34d399',
  },
  {
    to: '/goals',
    title: 'Goals & Debt',
    subtitle: 'Savings targets & separate debt tracking',
    icon: Target,
    accent: '#2dd4bf',
  },
  {
    to: '/receipts',
    title: 'Smart Receipts',
    subtitle: 'OCR scanner, UPI slips & grocery items',
    icon: ScanLine,
    accent: '#6ee7b7',
  },
  {
    to: '/voice',
    title: 'Voice Assistant',
    subtitle: 'Speak multiple expenses in one tap',
    icon: Mic,
    accent: '#5cf2a0',
  },
  {
    to: '/analytics',
    title: 'Analytics & Exports',
    subtitle: 'Insights, discounts, cashback & reports',
    icon: TrendingUp,
    accent: '#34d399',
  },
];

export function AccountPage() {
  const { profile, authUser, signOut } = useAuth();
  const { theme, setTheme } = useTheme();

  const displayName = profile?.full_name || authUser?.email?.split('@')[0] || 'My Account';
  const initial = displayName.slice(0, 1).toUpperCase();

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight">Account</h2>
        <p className="text-xs text-sage-500 dark:text-sage-400">
          Profile, tools, preferences &amp; security
        </p>
      </div>

      {/* Profile Hero Glass Card */}
      <div className="pw-glass-strong flex items-center gap-4 p-5 text-white">
        <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-obsidian-950/70 text-2xl font-extrabold text-mint-300 ring-2 ring-mint-400/55 pw-glow-ring">
          {initial}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-lg font-extrabold tracking-tight">{displayName}</h3>
          <p className="truncate text-xs text-sage-400">{authUser?.email}</p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-bold">
            <span className="rounded-full border border-mint-400/30 bg-mint-400/15 px-2.5 py-0.5 text-mint-300">
              INR (₹)
            </span>
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-slate-200">
              Asia/Kolkata
            </span>
          </div>
        </div>
        <Link
          to="/settings"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10 text-mint-300 hover:bg-white/20 transition-colors"
          aria-label="Edit profile"
        >
          <Settings className="h-4 w-4" />
        </Link>
      </div>

      {/* Grouped Navigation Glass List */}
      <div className="pw-card overflow-hidden divide-y divide-emerald-900/10 dark:divide-mint-300/10">
        {HUB_LINKS.map(({ to, title, subtitle, icon: Icon, accent }) => (
          <Link
            key={to}
            to={to}
            className="flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-white/40 dark:hover:bg-white/[0.04]"
          >
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: `${accent}1a`,
                borderColor: `${accent}33`,
                color: accent,
              }}
            >
              <Icon className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{title}</p>
              <p className="truncate text-[11px] text-sage-500 dark:text-sage-400">{subtitle}</p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-sage-400" />
          </Link>
        ))}
      </div>

      {/* Appearance Switch */}
      <div className="pw-card flex items-center justify-between gap-3 p-4">
        <div>
          <p className="text-sm font-bold">Glass Theme</p>
          <p className="text-[11px] text-sage-500 dark:text-sage-400">
            {theme === 'dark' ? 'Obsidian-emerald dark glass' : 'Soft sage frosted light glass'}
          </p>
        </div>
        <div className="inline-flex rounded-full border border-emerald-900/10 bg-white/50 p-1 dark:border-mint-300/15 dark:bg-obsidian-950/60">
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-all ${
              theme === 'dark'
                ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                : 'text-sage-500 dark:text-sage-400'
            }`}
          >
            <Moon className="h-3.5 w-3.5" /> Dark
          </button>
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-all ${
              theme === 'light'
                ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                : 'text-sage-500 dark:text-sage-400'
            }`}
          >
            <Sun className="h-3.5 w-3.5" /> Light
          </button>
        </div>
      </div>

      {/* Security & Sign Out */}
      <div className="pw-card flex items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2.5 text-xs text-sage-500 dark:text-sage-400">
          <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-mint-500" />
          <span>Protected by Supabase Auth &amp; owner-only RLS</span>
        </div>
        <button type="button" onClick={signOut} className="pw-btn-danger shrink-0 py-2 text-xs">
          <LogOut className="h-3.5 w-3.5" /> Sign Out
        </button>
      </div>

      <div className="flex items-center justify-center gap-2 pb-2 text-[11px] text-sage-500 dark:text-sage-400/70">
        <BrandLogo size="sm" className="h-5 w-5 rounded-md opacity-85" />
        <span>PennyWise PWA • Your money. Your habits. Your control.</span>
      </div>
    </div>
  );
}
