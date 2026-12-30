import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  PiggyBank,
  Receipt,
  Plus,
  Mic,
  ScanLine,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import type { DashboardSummary } from '../types/finance';
import { CLASSIFICATION_META } from '../types/finance';
import { currentMonthIST, formatDateIST, formatINR, formatShortDay, toNumber } from '../utils/format';
import { MonthPicker } from '../components/MonthPicker';
import { EmptyState, LoadingSpinner } from '../components/UiStates';
import { CategoryIconBadge } from '../components/CategoryIcon';

const GLASS_TOOLTIP = {
  backgroundColor: 'rgba(8, 17, 14, 0.94)',
  border: '1px solid rgba(92, 242, 160, 0.28)',
  borderRadius: '14px',
  fontSize: '12px',
  color: '#ecfdf5',
  boxShadow: '0 12px 30px rgba(0, 0, 0, 0.55)',
  backdropFilter: 'blur(12px)',
};

const TOOLTIP_ITEM_STYLE = { color: '#a7f3d0', fontWeight: 600 };
const TOOLTIP_LABEL_STYLE = { color: '#ecfdf5', fontWeight: 700, marginBottom: '2px' };

export function DashboardPage() {
  const { dataVersion } = useAuth();
  const [month, setMonth] = useState(currentMonthIST());
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getDashboard(month)
      .then((res) => active && setData(res))
      .catch((err) => active && setError(err instanceof Error ? err.message : 'Failed to load dashboard'))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [month, dataVersion]);

  if (loading) return <LoadingSpinner label="Calculating your dashboard..." />;

  if (error || !data) {
    return (
      <div className="pw-card p-6 text-center">
        <AlertTriangle className="mx-auto mb-2 h-7 w-7 text-rose-400" />
        <h2 className="text-base font-bold">Could not load dashboard</h2>
        <p className="mt-1 text-xs text-sage-500 dark:text-sage-400">{error}</p>
      </div>
    );
  }

  const hasBudget = data.monthly_budget !== null;
  const rawUtil = toNumber(data.budget_utilization_pct);
  const utilization = Math.min(100, Math.max(0, rawUtil));
  const dailyChartData = data.daily_expenses.map((d) => ({
    label: formatShortDay(d.date),
    amount: toNumber(d.amount),
  }));
  const pieData = data.category_breakdown.map((c) => ({
    name: c.category_name,
    value: toNumber(c.amount),
    color: c.color,
  }));

  // SVG glowing ring gauge math
  const r = 46;
  const circ = 2 * Math.PI * r;
  const dashOffset = hasBudget ? circ - (utilization / 100) * circ : circ * 0.72;
  const ringStroke = data.is_budget_exceeded
    ? '#fb7185'
    : utilization >= 80
      ? '#fbbf24'
      : '#5cf2a0';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Home</h2>
          <p className="text-xs text-sage-500 dark:text-sage-400">
            Live ledger in INR (₹) • Asia/Kolkata
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker month={month} onChange={setMonth} />
          <Link to="/voice" className="pw-btn-secondary hidden py-2 text-xs sm:inline-flex">
            <Mic className="h-3.5 w-3.5 text-mint-400" />
            Voice
          </Link>
          <Link to="/receipts" className="pw-btn-secondary hidden py-2 text-xs md:inline-flex">
            <ScanLine className="h-3.5 w-3.5 text-mint-300" />
            Scan
          </Link>
          <Link to="/add" className="pw-btn-primary hidden py-2 text-xs sm:inline-flex">
            <Plus className="h-3.5 w-3.5" />
            Add Entry
          </Link>
        </div>
      </div>

      {/* Hero Available Balance Glass Card with Glowing Mint Ring Gauge */}
      <div className="pw-glass-strong overflow-hidden p-6 text-white">
        <div className="pointer-events-none absolute -right-16 -top-16 h-52 w-52 rounded-full bg-mint-400/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 -left-10 h-44 w-44 rounded-full bg-emerald-500/12 blur-3xl" />

        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-3">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-mint-400/25 bg-mint-400/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-mint-300">
              <Wallet className="h-3 w-3" />
              Available Balance
            </p>
            <p className="text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl">
              {formatINR(data.available_balance)}
            </p>
            <p className="text-[11px] text-sage-400">
              Opening {formatINR(data.opening_balance, true)} + Income − Expenses − Debt repayments
            </p>

            <div className="flex flex-wrap gap-2 pt-1">
              <div className="rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-xs">
                <span className="text-sage-400">Surplus </span>
                <strong
                  className={`tabular-nums ${
                    toNumber(data.monthly_surplus) >= 0 ? 'text-mint-300' : 'text-rose-300'
                  }`}
                >
                  {formatINR(data.monthly_surplus, true)}
                </strong>
              </div>
              <div className="rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-xs">
                <span className="text-sage-400">Entries </span>
                <strong className="tabular-nums text-white">{data.total_transactions}</strong>
              </div>
            </div>
          </div>

          {/* Nullglow-inspired Glowing Mint Ring Gauge */}
          <Link
            to="/budgets"
            className="group flex shrink-0 items-center gap-4 self-start rounded-3xl border border-white/10 bg-obsidian-950/45 p-3.5 pr-5 transition-all hover:border-mint-400/35 sm:self-auto"
          >
            <div className="relative flex h-24 w-24 items-center justify-center">
              <svg className="h-24 w-24 -rotate-90" viewBox="0 0 112 112">
                <circle
                  cx="56"
                  cy="56"
                  r={r}
                  fill="none"
                  stroke="rgba(92,242,160,0.14)"
                  strokeWidth="7"
                />
                <circle
                  cx="56"
                  cy="56"
                  r={r}
                  fill="none"
                  stroke={ringStroke}
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={circ}
                  strokeDashoffset={dashOffset}
                  style={{
                    filter: `drop-shadow(0 0 6px ${ringStroke}99)`,
                    transition: 'stroke-dashoffset 0.7s ease',
                  }}
                />
              </svg>
              <div className="absolute text-center">
                <p className="text-base font-extrabold tabular-nums leading-none">
                  {hasBudget ? `${rawUtil.toFixed(0)}%` : '—'}
                </p>
                <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-wider text-sage-400">
                  {hasBudget ? 'Used' : 'Budget'}
                </p>
              </div>
            </div>
            <div className="text-left">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-sage-400">
                {hasBudget ? (data.is_budget_exceeded ? 'Exceeded' : 'Remaining') : 'No Budget'}
              </p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-white">
                {hasBudget ? formatINR(data.remaining_budget, true) : 'Set cap'}
              </p>
              <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-mint-300 group-hover:underline">
                Budgets <ArrowRight className="h-3 w-3" />
              </p>
            </div>
          </Link>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label="Monthly Income"
          value={formatINR(data.month_income)}
          icon={<TrendingUp className="h-4 w-4 text-mint-400" />}
          accent="text-emerald-700 dark:text-mint-300"
        />
        <StatCard
          label="Monthly Expenses"
          value={formatINR(data.month_expenses)}
          icon={<TrendingDown className="h-4 w-4 text-rose-400" />}
          accent="text-rose-600 dark:text-rose-400"
        />
        <StatCard
          label="Remaining Budget"
          value={hasBudget ? formatINR(data.remaining_budget) : 'Not set'}
          sub={
            hasBudget
              ? `${rawUtil.toFixed(1)}% of ${formatINR(data.monthly_budget, true)}`
              : 'Tap to configure'
          }
          icon={<PiggyBank className="h-4 w-4 text-teal-400" />}
          accent={data.is_budget_exceeded ? 'text-rose-500' : 'text-slate-900 dark:text-white'}
        />
        <StatCard
          label="Debt Repaid"
          value={formatINR(data.month_debt_payments)}
          sub="Separate from expenses"
          icon={<Receipt className="h-4 w-4 text-amber-400" />}
          accent="text-slate-900 dark:text-white"
        />
      </div>

      {/* Charts Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Category Breakdown */}
        <div className="pw-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-bold">Spending by Category</h3>
            <Link to="/transactions" className="text-[11px] font-semibold text-emerald-600 hover:underline dark:text-mint-400">
              Breakdown
            </Link>
          </div>
          {pieData.length === 0 ? (
            <EmptyState
              icon={<Receipt className="h-5 w-5" />}
              title="No expenses recorded this month"
              description="Add your first expense to see where your money goes."
              action={
                <Link to="/add" className="pw-btn-primary py-2 text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  Add Expense
                </Link>
              }
            />
          ) : (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="h-52 w-full shrink-0 sm:w-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={54}
                      outerRadius={82}
                      paddingAngle={3}
                    >
                      {pieData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} stroke="none" />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: number) => formatINR(val)}
                      contentStyle={GLASS_TOOLTIP}
                      itemStyle={TOOLTIP_ITEM_STYLE}
                      labelStyle={TOOLTIP_LABEL_STYLE}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex-1 space-y-2.5">
                {data.category_breakdown.slice(0, 6).map((cat) => (
                  <div key={cat.category_id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color, boxShadow: `0 0 8px ${cat.color}80` }}
                      />
                      <span className="truncate font-medium">{cat.category_name}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 tabular-nums">
                      <span className="text-sage-500 dark:text-sage-400">
                        {toNumber(cat.percentage).toFixed(1)}%
                      </span>
                      <span className="font-bold">{formatINR(cat.amount, true)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Daily Expense Summary */}
        <div className="pw-card p-5">
          <h3 className="mb-4 text-sm font-bold">Daily Expense Rhythm</h3>
          {dailyChartData.length === 0 ? (
            <EmptyState
              icon={<TrendingDown className="h-5 w-5" />}
              title="No daily spending data yet"
              description="As you log daily expenses, your spending rhythm appears here."
            />
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="mintBar" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#5cf2a0" stopOpacity={0.95} />
                      <stop offset="100%" stopColor="#10b981" stopOpacity={0.45} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#5cf2a0" opacity={0.08} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#8fa399' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#8fa399' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={false}
                    formatter={(val: number) => [formatINR(val), 'Spent']}
                    contentStyle={GLASS_TOOLTIP}
                    itemStyle={TOOLTIP_ITEM_STYLE}
                    labelStyle={TOOLTIP_LABEL_STYLE}
                  />
                  <Bar dataKey="amount" fill="url(#mintBar)" radius={[8, 8, 2, 2]} maxBarSize={32} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Needs vs Wants & Recent Activity */}
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="pw-card p-5 lg:col-span-2">
          <h3 className="mb-4 text-sm font-bold">Needs vs Wants</h3>
          <div className="space-y-4">
            {data.classification_breakdown.map((item) => {
              const barColor =
                item.classification === 'essential_need'
                  ? 'bg-mint-400 shadow-mint-sm'
                  : item.classification === 'non_essential_need'
                    ? 'bg-amber-400'
                    : 'bg-rose-400';
              return (
                <div key={item.classification}>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="font-semibold">{item.label}</span>
                    <span className="tabular-nums text-sage-500 dark:text-sage-400">
                      <strong className="text-slate-900 dark:text-white">
                        {formatINR(item.amount, true)}
                      </strong>{' '}
                      ({toNumber(item.percentage).toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-950/15 dark:bg-white/[0.08]">
                    <div
                      className={`h-full rounded-full ${barColor} transition-all duration-500`}
                      style={{ width: `${Math.min(100, toNumber(item.percentage))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="pw-card p-5 lg:col-span-3">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold">Recent Activity</h3>
            <Link
              to="/transactions"
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:underline dark:text-mint-400"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {data.recent_transactions.length === 0 ? (
            <EmptyState
              icon={<Wallet className="h-5 w-5" />}
              title="Your ledger is clean"
              description="Start by adding your monthly salary or logging an expense."
              action={
                <Link to="/add" className="pw-btn-primary py-2 text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  Record First Entry
                </Link>
              }
            />
          ) : (
            <div className="divide-y divide-emerald-900/10 dark:divide-mint-300/10">
              {data.recent_transactions.map((tx) => (
                <div key={`${tx.type}-${tx.id}`} className="flex items-center gap-3 py-3">
                  <CategoryIconBadge name={tx.category_name} color={tx.category_color} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{tx.title}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-sage-500 dark:text-sage-400">
                      <span>{tx.category_name}</span>
                      <span>•</span>
                      <span>{formatDateIST(tx.transaction_date)}</span>
                      {tx.classification && (
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[9px] font-semibold ${
                            CLASSIFICATION_META[tx.classification].badgeClass
                          }`}
                        >
                          {CLASSIFICATION_META[tx.classification].short}
                        </span>
                      )}
                    </div>
                  </div>
                  <p
                    className={`shrink-0 text-sm font-extrabold tabular-nums ${
                      tx.type === 'income'
                        ? 'text-emerald-600 dark:text-mint-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {tx.type === 'income' ? '+' : '−'}
                    {formatINR(tx.amount)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  icon,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
  accent: string;
}) {
  return (
    <div className="pw-card p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="truncate text-[10px] font-bold uppercase tracking-wider text-sage-500 dark:text-sage-400">
          {label}
        </span>
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-white/40 dark:bg-white/[0.06]">
          {icon}
        </div>
      </div>
      <p className={`text-lg font-extrabold tabular-nums sm:text-xl ${accent}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[10px] text-sage-500 dark:text-sage-400">{sub}</p>}
    </div>
  );
}
