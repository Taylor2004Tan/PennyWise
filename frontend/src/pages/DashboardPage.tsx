import { useEffect, useState } from 'react';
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
        <AlertTriangle className="mx-auto mb-2 h-7 w-7 text-rose-500" />
        <h2 className="text-base font-bold">Could not load dashboard</h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{error}</p>
      </div>
    );
  }

  const hasBudget = data.monthly_budget !== null;
  const utilization = Math.min(100, toNumber(data.budget_utilization_pct));
  const dailyChartData = data.daily_expenses.map((d) => ({
    label: formatShortDay(d.date),
    amount: toNumber(d.amount),
  }));
  const pieData = data.category_breakdown.map((c) => ({
    name: c.category_name,
    value: toNumber(c.amount),
    color: c.color,
  }));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Dashboard</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All figures calculated in INR (₹) • Asia/Kolkata
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <MonthPicker month={month} onChange={setMonth} />
          <Link to="/voice" className="pw-btn-secondary hidden sm:inline-flex" title="Add expenses by voice">
            <Mic className="h-4 w-4 text-emerald-500" />
            Voice
          </Link>
          <Link to="/receipts" className="pw-btn-secondary hidden md:inline-flex" title="Scan receipt or UPI slip">
            <ScanLine className="h-4 w-4 text-sky-500" />
            Scan
          </Link>
          <Link to="/add" className="pw-btn-primary hidden sm:inline-flex">
            <Plus className="h-4 w-4" />
            Add Entry
          </Link>
        </div>
      </div>

      {/* Primary Hero Balance Card */}
      <div className="relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-br from-navy-900 via-navy-900 to-emerald-950/70 p-6 text-white shadow-card">
        <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-emerald-500/15 blur-3xl" />
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <Wallet className="h-3.5 w-3.5 text-emerald-400" />
              Available Balance (All-time cash)
            </p>
            <p className="mt-2 text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl">
              {formatINR(data.available_balance)}
            </p>
            <p className="mt-1.5 text-xs text-slate-400">
              Opening {formatINR(data.opening_balance, true)} + Income − Expenses − Debt repayments
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <div className="rounded-2xl bg-white/5 px-4 py-3 backdrop-blur-sm">
              <p className="text-[11px] font-medium text-slate-400">Monthly Surplus</p>
              <p
                className={`mt-1 text-base font-bold tabular-nums ${
                  toNumber(data.monthly_surplus) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatINR(data.monthly_surplus, true)}
              </p>
            </div>
            <div className="rounded-2xl bg-white/5 px-4 py-3 backdrop-blur-sm">
              <p className="text-[11px] font-medium text-slate-400">Transactions</p>
              <p className="mt-1 text-base font-bold tabular-nums text-white">
                {data.total_transactions}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label="Monthly Income"
          value={formatINR(data.month_income)}
          icon={<TrendingUp className="h-4.5 w-4.5 text-emerald-500" />}
          accent="text-emerald-600 dark:text-emerald-400"
        />
        <StatCard
          label="Monthly Expenses"
          value={formatINR(data.month_expenses)}
          icon={<TrendingDown className="h-4.5 w-4.5 text-rose-500" />}
          accent="text-rose-600 dark:text-rose-400"
        />
        <StatCard
          label="Remaining Budget"
          value={hasBudget ? formatINR(data.remaining_budget) : 'Not set'}
          sub={
            hasBudget
              ? `${toNumber(data.budget_utilization_pct).toFixed(2)}% of ${formatINR(data.monthly_budget, true)}`
              : 'Set one in Budgets'
          }
          icon={<PiggyBank className="h-4.5 w-4.5 text-sky-500" />}
          accent={
            data.is_budget_exceeded
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-slate-900 dark:text-white'
          }
        />
        <StatCard
          label="Debt Repayments"
          value={formatINR(data.month_debt_payments)}
          sub="Separate from expenses"
          icon={<Receipt className="h-4.5 w-4.5 text-amber-500" />}
          accent="text-slate-900 dark:text-white"
        />
      </div>

      {/* Budget Progress Strip */}
      {hasBudget ? (
        <div className="pw-card p-5">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-bold">Monthly Budget Utilization</span>
            <span
              className={`font-bold tabular-nums ${
                data.is_budget_exceeded ? 'text-rose-500' : 'text-emerald-500'
              }`}
            >
              {toNumber(data.budget_utilization_pct).toFixed(2)}%
              {data.is_budget_exceeded ? ' • Exceeded' : ''}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-navy-800">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                data.is_budget_exceeded
                  ? 'bg-rose-500'
                  : utilization >= 80
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
              }`}
              style={{ width: `${utilization}%` }}
            />
          </div>
          <div className="mt-2 flex justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span>Spent: {formatINR(data.month_expenses)}</span>
            <span>Budget: {formatINR(data.monthly_budget)}</span>
          </div>
        </div>
      ) : (
        <div className="pw-card flex flex-col items-start justify-between gap-3 p-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm font-bold">No monthly budget configured for {month}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Set an overall spending cap to track utilization and get overspending alerts.
            </p>
          </div>
          <Link to="/budgets" className="pw-btn-secondary shrink-0 text-xs">
            Set Monthly Budget
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Charts Grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Category Breakdown */}
        <div className="pw-card p-5">
          <h3 className="mb-4 text-sm font-bold">Spending by Category</h3>
          {pieData.length === 0 ? (
            <EmptyState
              icon={<Receipt className="h-5 w-5" />}
              title="No expenses recorded this month"
              description="Add your first expense to see where your money goes."
              action={
                <Link to="/add" className="pw-btn-primary text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  Add Expense
                </Link>
              }
            />
          ) : (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="h-52 w-full sm:w-52 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={3}
                    >
                      {pieData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} stroke="none" />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: number) => formatINR(val)}
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid #334155',
                        borderRadius: '12px',
                        fontSize: '12px',
                        color: '#f8fafc',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex-1 space-y-2.5">
                {data.category_breakdown.slice(0, 6).map((cat) => (
                  <div key={cat.category_id} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 truncate">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="truncate font-medium">{cat.category_name}</span>
                    </div>
                    <div className="flex items-center gap-2 tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">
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
          <h3 className="mb-4 text-sm font-bold">Daily Expense Summary</h3>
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val: number) => [formatINR(val), 'Spent']}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Bar dataKey="amount" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Needs vs Wants & Recent Transactions */}
      <div className="grid gap-5 lg:grid-cols-5">
        <div className="pw-card p-5 lg:col-span-2">
          <h3 className="mb-4 text-sm font-bold">Needs vs Wants</h3>
          <div className="space-y-4">
            {data.classification_breakdown.map((item) => {
              const barColor =
                item.classification === 'essential_need'
                  ? 'bg-emerald-500'
                  : item.classification === 'non_essential_need'
                    ? 'bg-amber-500'
                    : 'bg-rose-500';
              return (
                <div key={item.classification}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold">{item.label}</span>
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">
                      <strong className="text-slate-900 dark:text-white">
                        {formatINR(item.amount, true)}
                      </strong>{' '}
                      ({toNumber(item.percentage).toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-navy-800">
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
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-bold">Recent Transactions</h3>
            <Link
              to="/transactions"
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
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
                <Link to="/add" className="pw-btn-primary text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  Record First Entry
                </Link>
              }
            />
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {data.recent_transactions.map((tx) => (
                <div key={`${tx.type}-${tx.id}`} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: tx.category_color }}
                      />
                      <p className="truncate text-sm font-semibold">{tx.title}</p>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{tx.category_name}</span>
                      <span>•</span>
                      <span>{formatDateIST(tx.transaction_date)}</span>
                      {tx.classification && (
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            CLASSIFICATION_META[tx.classification].badgeClass
                          }`}
                        >
                          {CLASSIFICATION_META[tx.classification].short}
                        </span>
                      )}
                    </div>
                  </div>
                  <p
                    className={`shrink-0 text-sm font-bold tabular-nums ${
                      tx.type === 'income'
                        ? 'text-emerald-600 dark:text-emerald-400'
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
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {label}
        </span>
        {icon}
      </div>
      <p className={`text-lg font-extrabold tabular-nums sm:text-xl ${accent}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{sub}</p>}
    </div>
  );
}
