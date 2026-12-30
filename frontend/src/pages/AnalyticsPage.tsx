import React, { useCallback, useEffect, useState } from 'react';
import {
  TrendingUp,
  Tag,
  ShoppingBasket,
  Download,
  Plus,
  Trash2,
  Sparkles,
  FileSpreadsheet,
  FileText,
  FileCode2,
  Loader2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { supabase } from '../services/supabase';
import { api, API_BASE } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Category } from '../types/finance';
import { currentMonthIST, formatDateIST, formatINR, toNumber } from '../utils/format';
import { MonthPicker } from '../components/MonthPicker';
import { EmptyState, LoadingSpinner } from '../components/UiStates';

async function authedGet<T>(path: string): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()) as T;
}

async function authedPost<T>(path: string, body: unknown): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error((payload && payload.detail) || `Request failed (${res.status})`);
  return payload as T;
}

async function authedDelete(path: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'DELETE',
    headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
  });
  if (!res.ok && res.status !== 204) throw new Error(`Delete failed (${res.status})`);
}

interface DiscountRow {
  id: string;
  benefit_type: 'discount' | 'cashback';
  discount_type: string;
  original_amount: string | null;
  discount_amount: string;
  discount_percentage: string | null;
  net_paid_amount: string | null;
  merchant_name: string | null;
  description: string | null;
  discount_date: string;
  category_name: string | null;
  association_status: 'linked' | 'unlinked';
}

interface ExtendedOverview {
  month: string;
  month_income: string;
  month_expenses: string;
  prev_month: string;
  prev_month_expenses: string;
  mom_change_amount: string;
  mom_change_pct: string | null;
  monthly_surplus: string;
  savings_rate_pct: string;
  avg_daily_expense: string;
  highest_spending_day: { date: string; amount: string } | null;
  lowest_spending_day: { date: string; amount: string } | null;
  weekday_spend: string;
  weekend_spend: string;
  small_purchases_count: number;
  financial_health: {
    savings_rate_pct: string;
    essential_ratio_pct: string;
    wants_ratio_pct: string;
    budget_utilization_pct: string;
    income_to_expense_ratio: string | null;
  };
  entry_source_breakdown: Array<{ entry_source: string; amount: string; count: number; percentage: string }>;
  category_stats: Array<{ category_id: string; category_name: string; amount: string; count: number; percentage: string; avg_transaction: string }>;
  insights: string[];
}

interface DiscountAnalytics {
  month_discounts: string;
  year_discounts: string;
  month_cashback: string;
  year_cashback: string;
  month_gross_purchase_value: string;
  month_net_expenditure: string;
  month_savings_pct: string;
  unlinked_count: number;
  unlinked_amount: string;
  by_category: Array<{ name: string; amount: string }>;
  by_merchant: Array<{ name: string; amount: string }>;
  monthly_trend: Array<{ month: string; discounts: string; cashback: string }>;
}

interface GroceryAnalytics {
  month_grocery_spend: string;
  year_grocery_spend: string;
  year_item_discounts: string;
  total_grocery_items: number;
  top_products: Array<{
    product_id: string | null;
    name: string;
    brand: string | null;
    purchase_count: number;
    total_spend: string;
    avg_price: string;
    normalized_unit: string | null;
    avg_unit_price: string | null;
  }>;
  most_expensive_items: Array<{ name: string; brand: string | null; merchant: string | null; date: string | null; line_total: string }>;
}

interface PriceHistory {
  normalized_name: string;
  brand: string | null;
  comparable_unit: string | null;
  avg_normalized_unit_price: string | null;
  points: Array<{ date: string | null; merchant: string | null; unit_price_per_normalized_unit: string | null; line_total: string }>;
}

export function AnalyticsPage() {
  const { dataVersion, bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'overview' | 'discounts' | 'groceries' | 'exports'>('overview');
  const [month, setMonth] = useState(currentMonthIST());
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);

  const [overview, setOverview] = useState<ExtendedOverview | null>(null);
  const [discAnalytics, setDiscAnalytics] = useState<DiscountAnalytics | null>(null);
  const [discounts, setDiscounts] = useState<DiscountRow[]>([]);
  const [grocAnalytics, setGrocAnalytics] = useState<GroceryAnalytics | null>(null);
  const [priceHistory, setPriceHistory] = useState<PriceHistory | null>(null);

  // Add discount form
  const [benefitType, setBenefitType] = useState<'discount' | 'cashback'>('discount');
  const [origAmt, setOrigAmt] = useState('');
  const [discAmt, setDiscAmt] = useState('');
  const [discPct, setDiscPct] = useState('');
  const [merchant, setMerchant] = useState('');
  const [catId, setCatId] = useState('');
  const [desc, setDesc] = useState('');
  const [savingDisc, setSavingDisc] = useState(false);

  // Export state
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  useEffect(() => {
    api.listCategories('expense').then((cats) => {
      setCategories(cats);
      if (cats.length > 0 && !catId) setCatId(cats[0].id);
    }).catch(() => undefined);
  }, [catId]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, da, dl, ga] = await Promise.all([
        authedGet<ExtendedOverview>(`/analytics/overview?month=${month}`),
        authedGet<DiscountAnalytics>(`/analytics/discounts?month=${month}`),
        authedGet<DiscountRow[]>(`/discounts?month=${month}`),
        authedGet<GroceryAnalytics>(`/analytics/groceries?month=${month}`),
      ]);
      setOverview(ov);
      setDiscAnalytics(da);
      setDiscounts(dl);
      setGrocAnalytics(ga);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load analytics', 'error');
    } finally {
      setLoading(false);
    }
  }, [month, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll, dataVersion]);

  const handleAddDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDisc(true);
    try {
      await authedPost('/discounts', {
        benefit_type: benefitType,
        discount_type: benefitType === 'cashback' ? 'cashback' : discPct ? 'percentage' : 'fixed',
        original_amount: origAmt || null,
        discount_amount: discAmt || null,
        discount_percentage: discPct || null,
        merchant_name: merchant.trim() || null,
        description: desc.trim() || null,
        category_id: catId || null,
        discount_date: `${month}-01`,
      });
      setOrigAmt('');
      setDiscAmt('');
      setDiscPct('');
      setMerchant('');
      setDesc('');
      bumpDataVersion();
      showToast(benefitType === 'cashback' ? 'Cashback saved separately!' : 'Discount saving recorded!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save discount', 'error');
    } finally {
      setSavingDisc(false);
    }
  };

  const handleDeleteDiscount = async (id: string) => {
    try {
      await authedDelete(`/discounts/${id}`);
      bumpDataVersion();
      showToast('Record deleted.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const openPriceHistory = async (productId: string) => {
    try {
      const ph = await authedGet<PriceHistory>(`/analytics/products/${productId}/price-history`);
      setPriceHistory(ph);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load price history', 'error');
    }
  };

  const handleExport = async (report: 'summary' | 'transactions' | 'discounts' | 'groceries', format: 'csv' | 'xlsx' | 'pdf') => {
    const key = `${report}-${format}`;
    setExportingKey(key);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${API_BASE}/reports/export?report=${report}&format=${format}&month=${month}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pennywise_${report}_${month}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Downloaded ${report} (${format.toUpperCase()}).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExportingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
            <TrendingUp className="h-6 w-6 text-emerald-500" />
            Analytics &amp; Reports
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Spending intelligence, discount savings, grocery price trends &amp; exports.
          </p>
        </div>
        <MonthPicker month={month} onChange={setMonth} />
      </div>

      {/* Tabs */}
      <div className="pw-glass-pill grid grid-cols-2 gap-1 rounded-2xl p-1 sm:grid-cols-4 sm:rounded-full">
        {([
          ['overview', 'Insights', TrendingUp],
          ['discounts', 'Discounts', Tag],
          ['groceries', 'Groceries', ShoppingBasket],
          ['exports', 'Exports', Download],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-all sm:rounded-full ${
              tab === key
                ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                : 'text-sage-500 hover:text-slate-900 dark:text-sage-400 dark:hover:text-white'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingSpinner label="Calculating analytics..." />
      ) : tab === 'overview' && overview ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricBox label="Savings Rate" value={`${overview.savings_rate_pct}%`} accent="text-emerald-500" />
            <MetricBox label="Avg Daily Spend" value={formatINR(overview.avg_daily_expense)} />
            <MetricBox label="Weekend Spend" value={formatINR(overview.weekend_spend)} />
            <MetricBox label="Small Buys (≤₹200)" value={String(overview.small_purchases_count)} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="pw-card p-5 space-y-3">
              <h3 className="text-sm font-bold">Financial Health Ratios</h3>
              <div className="space-y-2 text-xs tabular-nums">
                <RowStat label="Essential Needs Ratio" value={`${overview.financial_health.essential_ratio_pct}%`} />
                <RowStat label="Wants Ratio" value={`${overview.financial_health.wants_ratio_pct}%`} />
                <RowStat label="Budget Utilization" value={`${overview.financial_health.budget_utilization_pct}%`} />
                <RowStat label="Income / Expense Ratio" value={overview.financial_health.income_to_expense_ratio ? `${overview.financial_health.income_to_expense_ratio}×` : '—'} />
                <RowStat label={`MoM vs ${overview.prev_month}`} value={`${toNumber(overview.mom_change_amount) >= 0 ? '+' : ''}${formatINR(overview.mom_change_amount)}`} />
                <RowStat label="Highest Day" value={overview.highest_spending_day ? `${formatDateIST(overview.highest_spending_day.date)} (${formatINR(overview.highest_spending_day.amount, true)})` : '—'} />
                <RowStat label="Weekday Spend" value={formatINR(overview.weekday_spend)} />
              </div>
            </div>

            <div className="pw-card p-5 space-y-3">
              <h3 className="text-sm font-bold">Entry Source Breakdown</h3>
              {overview.entry_source_breakdown.length === 0 ? (
                <p className="text-xs text-slate-500">No expenses recorded this month.</p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {overview.entry_source_breakdown.map((s) => (
                    <div key={s.entry_source} className="flex items-center justify-between">
                      <span className="capitalize font-semibold">{s.entry_source} ({s.count})</span>
                      <span className="tabular-nums font-bold">{formatINR(s.amount)} ({s.percentage}%)</span>
                    </div>
                  ))}
                </div>
              )}
              {overview.insights.length > 0 && (
                <div className="mt-4 space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <p className="flex items-center gap-1 text-[11px] font-bold text-emerald-500">
                    <Sparkles className="h-3.5 w-3.5" /> Verified Insights
                  </p>
                  {overview.insights.map((msg, i) => (
                    <p key={i} className="text-xs text-slate-600 dark:text-slate-300">• {msg}</p>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'discounts' && discAnalytics ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricBox label="Month Discounts" value={formatINR(discAnalytics.month_discounts)} accent="text-emerald-500" />
            <MetricBox label="Year Discounts" value={formatINR(discAnalytics.year_discounts)} accent="text-emerald-500" />
            <MetricBox label="Cashback (Separate)" value={formatINR(discAnalytics.month_cashback)} accent="text-sky-400" />
            <MetricBox label="Unlinked Records" value={`${discAnalytics.unlinked_count} (${formatINR(discAnalytics.unlinked_amount, true)})`} accent="text-amber-500" />
          </div>

          <form onSubmit={handleAddDiscount} className="pw-card space-y-3 p-5">
            <h3 className="text-sm font-bold">Record Discount or Cashback (never creates an expense or income)</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <select className="pw-input" value={benefitType} onChange={(e) => setBenefitType(e.target.value as 'discount' | 'cashback')}>
                <option value="discount">Purchase Discount</option>
                <option value="cashback">Cashback (Separate)</option>
              </select>
              <input type="number" step="0.01" min="0.01" className="pw-input tabular-nums" placeholder="Discount / Cashback ₹" value={discAmt} onChange={(e) => setDiscAmt(e.target.value)} />
              <input type="number" step="0.01" min="0.01" className="pw-input tabular-nums" placeholder="Original ₹ (optional)" value={origAmt} onChange={(e) => setOrigAmt(e.target.value)} />
              <input type="number" step="0.01" min="0" max="100" className="pw-input tabular-nums" placeholder="% off (optional)" value={discPct} onChange={(e) => setDiscPct(e.target.value)} />
              <input className="pw-input" placeholder="Merchant (optional)" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
              <select className="pw-input" value={catId} onChange={(e) => setCatId(e.target.value)}>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="flex gap-2">
              <input className="pw-input flex-1" placeholder="Description (optional)" value={desc} onChange={(e) => setDesc(e.target.value)} />
              <button type="submit" disabled={savingDisc} className="pw-btn-primary shrink-0">
                {savingDisc ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Save
              </button>
            </div>
          </form>

          <div className="pw-card p-5">
            <h3 className="mb-3 text-sm font-bold">Yearly Discount &amp; Cashback Trend</h3>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={discAnalytics.monthly_trend.map((t) => ({ m: t.month.slice(5), discounts: toNumber(t.discounts), cashback: toNumber(t.cashback) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#5cf2a0" opacity={0.08} />
                  <XAxis dataKey="m" tick={{ fontSize: 11, fill: '#8fa399' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#8fa399' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={false}
                    contentStyle={{
                      backgroundColor: 'rgba(8, 17, 14, 0.94)',
                      border: '1px solid rgba(92,242,160,0.28)',
                      borderRadius: '14px',
                      fontSize: '12px',
                      color: '#ecfdf5',
                      boxShadow: '0 12px 30px rgba(0, 0, 0, 0.55)',
                    }}
                    itemStyle={{ color: '#a7f3d0', fontWeight: 600 }}
                    labelStyle={{ color: '#ecfdf5', fontWeight: 700, marginBottom: '2px' }}
                  />
                  <Bar dataKey="discounts" fill="#5cf2a0" radius={[6, 6, 0, 0]} name="Discounts (₹)" />
                  <Bar dataKey="cashback" fill="#2dd4bf" radius={[6, 6, 0, 0]} name="Cashback (₹)" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="pw-card divide-y divide-slate-200 dark:divide-slate-800">
            {discounts.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">No standalone discount or cashback entries this month.</p>
            ) : (
              discounts.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3 p-4 text-xs">
                  <div>
                    <p className="font-bold">
                      {d.merchant_name || d.description || 'Discount'} •{' '}
                      <span className={d.benefit_type === 'cashback' ? 'text-sky-400' : 'text-emerald-500'}>
                        {d.benefit_type}
                      </span>
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {formatDateIST(d.discount_date)} • {d.association_status}
                      {d.original_amount ? ` • Orig ${formatINR(d.original_amount, true)}` : ' • Orig unknown'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-extrabold tabular-nums text-emerald-500">{formatINR(d.discount_amount)}</span>
                    <button type="button" onClick={() => handleDeleteDiscount(d.id)} className="text-slate-400 hover:text-rose-500">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : tab === 'groceries' && grocAnalytics ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricBox label="Grocery (Month)" value={formatINR(grocAnalytics.month_grocery_spend)} />
            <MetricBox label="Grocery (Year)" value={formatINR(grocAnalytics.year_grocery_spend)} />
            <MetricBox label="Item Discounts" value={formatINR(grocAnalytics.year_item_discounts)} accent="text-emerald-500" />
            <MetricBox label="Items Tracked" value={String(grocAnalytics.total_grocery_items)} />
          </div>

          {grocAnalytics.top_products.length === 0 ? (
            <EmptyState
              icon={<ShoppingBasket className="h-5 w-5" />}
              title="No grocery analytics yet"
              description="Scan an itemized grocery bill in Receipts to unlock SKU price history."
            />
          ) : (
            <div className="pw-card divide-y divide-slate-200 dark:divide-slate-800">
              {grocAnalytics.top_products.map((p, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 p-4 text-xs">
                  <div>
                    <p className="font-bold">{p.name}{p.brand ? ` • ${p.brand}` : ''}</p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {p.purchase_count} purchase(s) • Avg {formatINR(p.avg_price)}
                      {p.avg_unit_price && p.normalized_unit ? ` • ${formatINR(p.avg_unit_price)}/${p.normalized_unit}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-extrabold tabular-nums">{formatINR(p.total_spend)}</span>
                    {p.product_id && (
                      <button type="button" onClick={() => openPriceHistory(p.product_id!)} className="pw-btn-secondary py-1.5 text-[11px]">
                        Price Trend
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {priceHistory && (
            <div className="pw-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">
                  Price History: {priceHistory.normalized_name}
                  {priceHistory.comparable_unit ? ` (₹/${priceHistory.comparable_unit})` : ''}
                </h3>
                <button type="button" onClick={() => setPriceHistory(null)} className="text-xs text-slate-400 hover:text-white">Close</button>
              </div>
              {priceHistory.comparable_unit ? (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={priceHistory.points.filter((p) => p.unit_price_per_normalized_unit).map((p) => ({ d: p.date || '', price: toNumber(p.unit_price_per_normalized_unit) }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#5cf2a0" opacity={0.08} />
                      <XAxis dataKey="d" tick={{ fontSize: 11, fill: '#8fa399' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: '#8fa399' }} axisLine={false} tickLine={false} />
                      <Tooltip
                        cursor={{ stroke: 'rgba(92,242,160,0.35)', strokeWidth: 1 }}
                        contentStyle={{
                          backgroundColor: 'rgba(8, 17, 14, 0.94)',
                          border: '1px solid rgba(92,242,160,0.28)',
                          borderRadius: '14px',
                          fontSize: '12px',
                          color: '#ecfdf5',
                          boxShadow: '0 12px 30px rgba(0, 0, 0, 0.55)',
                        }}
                        itemStyle={{ color: '#a7f3d0', fontWeight: 600 }}
                        labelStyle={{ color: '#ecfdf5', fontWeight: 700, marginBottom: '2px' }}
                      />
                      <Line type="monotone" dataKey="price" stroke="#5cf2a0" strokeWidth={2.5} dot={{ r: 4, fill: '#5cf2a0' }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-xs text-amber-500">Not enough compatible unit sizes to chart price per unit.</p>
              )}
            </div>
          )}
        </div>
      ) : tab === 'exports' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {([
            ['summary', 'Monthly Summary', 'Income, expenses, surplus, savings rate & discounts'],
            ['transactions', 'Expenses Statement', 'All confirmed expenses for the selected month'],
            ['discounts', 'Discounts & Cashback', 'Gross, discount, net paid & unlinked records'],
            ['groceries', 'Grocery Item History', 'Itemized quantities, brands & normalized units'],
          ] as const).map(([key, title, descText]) => (
            <div key={key} className="pw-card space-y-3 p-5">
              <div>
                <h3 className="text-sm font-bold">{title}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{descText}</p>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => handleExport(key, 'csv')} disabled={exportingKey === `${key}-csv`} className="pw-btn-secondary flex-1 py-2 text-xs">
                  <FileCode2 className="h-3.5 w-3.5" /> CSV
                </button>
                <button type="button" onClick={() => handleExport(key, 'xlsx')} disabled={exportingKey === `${key}-xlsx`} className="pw-btn-secondary flex-1 py-2 text-xs">
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
                </button>
                <button type="button" onClick={() => handleExport(key, 'pdf')} disabled={exportingKey === `${key}-pdf`} className="pw-btn-primary flex-1 py-2 text-xs">
                  <FileText className="h-3.5 w-3.5" /> PDF
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MetricBox({ label, value, accent = '' }: { label: string; value: string; accent?: string }) {
  return (
    <div className="pw-card p-4">
      <p className="text-[10px] font-bold uppercase tracking-wider text-sage-500 dark:text-sage-400">{label}</p>
      <p className={`mt-1 text-lg font-extrabold tabular-nums ${accent}`}>{value}</p>
    </div>
  );
}

function RowStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
      <span className="font-bold">{value}</span>
    </div>
  );
}
