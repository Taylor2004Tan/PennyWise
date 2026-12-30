import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  SlidersHorizontal,
  Pencil,
  Trash2,
  Plus,
  X,
  ArrowLeftRight,
  Repeat,
} from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  Category,
  Classification,
  DashboardSummary,
  PaginatedTransactions,
  PaymentMethod,
  TransactionItem,
} from '../types/finance';
import { CLASSIFICATION_META, PAYMENT_METHOD_LABELS } from '../types/finance';
import { currentMonthIST, formatDateIST, formatINR, formatMonthLabel, toNumber } from '../utils/format';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, LoadingSpinner } from '../components/UiStates';
import { CategoryIconBadge } from '../components/CategoryIcon';
import { MonthPicker } from '../components/MonthPicker';

export function TransactionsPage() {
  const { dataVersion, bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const [month, setMonth] = useState(currentMonthIST());
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [data, setData] = useState<PaginatedTransactions | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [type, setType] = useState<'all' | 'income' | 'expense'>('all');
  const [categoryId, setCategoryId] = useState('');
  const [classification, setClassification] = useState<Classification | ''>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc'>('newest');
  const [page, setPage] = useState(1);

  // Edit / Delete
  const [editing, setEditing] = useState<TransactionItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TransactionItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    api.listCategories().then(setCategories).catch(() => undefined);
  }, []);

  useEffect(() => {
    api.getDashboard(month).then(setSummary).catch(() => setSummary(null));
  }, [month, dataVersion]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTransactions({
        search: search || undefined,
        type,
        category_id: categoryId || undefined,
        classification,
        payment_method: paymentMethod,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        sort,
        page,
        page_size: 20,
      });
      setData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load transactions', 'error');
    } finally {
      setLoading(false);
    }
  }, [search, type, categoryId, classification, paymentMethod, dateFrom, dateTo, sort, page, showToast]);

  useEffect(() => {
    const t = window.setTimeout(load, 200);
    return () => window.clearTimeout(t);
  }, [load, dataVersion]);

  const clearFilters = () => {
    setSearch('');
    setType('all');
    setCategoryId('');
    setClassification('');
    setPaymentMethod('');
    setDateFrom('');
    setDateTo('');
    setSort('newest');
    setPage(1);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.type === 'income') await api.deleteIncome(deleteTarget.id);
      else await api.deleteExpense(deleteTarget.id);
      bumpDataVersion();
      showToast(`${deleteTarget.type === 'income' ? 'Income' : 'Expense'} deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const ringData = (summary?.category_breakdown || []).map((c) => ({
    name: c.category_name,
    value: toNumber(c.amount),
    color: c.color,
  }));
  const topCat = summary?.category_breakdown?.[0] || null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Transactions</h2>
          <p className="text-xs text-sage-500 dark:text-sage-400">
            {data ? `${data.total} matching record${data.total === 1 ? '' : 's'}` : 'Loading ledger...'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker month={month} onChange={setMonth} />
          <Link to="/add" className="pw-btn-primary py-2 text-xs">
            <Plus className="h-3.5 w-3.5" />
            Add Entry
          </Link>
        </div>
      </div>

      {/* Reference-inspired Donut Ring Expense Total + Top Spending Card */}
      {summary && (
        <div className="pw-glass-strong flex flex-col items-center gap-5 p-6 text-white sm:flex-row sm:justify-between">
          <div className="relative h-44 w-44 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={ringData.length ? ringData : [{ name: 'No expenses', value: 1, color: '#1b352a' }]}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={58}
                  outerRadius={78}
                  paddingAngle={ringData.length > 1 ? 3 : 0}
                  stroke="none"
                >
                  {(ringData.length ? ringData : [{ color: '#1b352a' }]).map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Pie>
                {ringData.length > 0 && (
                  <Tooltip
                    formatter={(val: number) => formatINR(val)}
                    contentStyle={{
                      backgroundColor: 'rgba(8, 17, 14, 0.94)',
                      border: '1px solid rgba(92,242,160,0.28)',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#ecfdf5',
                      boxShadow: '0 12px 30px rgba(0, 0, 0, 0.55)',
                    }}
                    itemStyle={{ color: '#a7f3d0', fontWeight: 600 }}
                    labelStyle={{ color: '#ecfdf5', fontWeight: 700, marginBottom: '2px' }}
                  />
                )}
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-sage-400">
                {formatMonthLabel(month).split(' ')[0]} Spend
              </p>
              <p className="mt-0.5 text-lg font-extrabold tabular-nums">
                {formatINR(summary.month_expenses, true)}
              </p>
            </div>
          </div>

          <div className="w-full flex-1 space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl border border-mint-400/20 bg-mint-400/10 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-mint-300/80">Income</p>
                <p className="mt-0.5 text-base font-extrabold tabular-nums text-mint-300">
                  {formatINR(summary.month_income, true)}
                </p>
              </div>
              <div className="rounded-2xl border border-rose-400/20 bg-rose-500/10 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300/80">Expenses</p>
                <p className="mt-0.5 text-base font-extrabold tabular-nums text-rose-300">
                  {formatINR(summary.month_expenses, true)}
                </p>
              </div>
            </div>

            {topCat ? (
              <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.05] px-3.5 py-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  <CategoryIconBadge name={topCat.category_name} color={topCat.color} size="sm" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-sage-400">
                      Top Spending
                    </p>
                    <p className="truncate text-sm font-bold">{topCat.category_name}</p>
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <p className="text-sm font-extrabold">{formatINR(topCat.amount, true)}</p>
                  <p className="text-[10px] text-mint-300">{toNumber(topCat.percentage).toFixed(1)}%</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-sage-400">No expenses recorded in {formatMonthLabel(month)} yet.</p>
            )}
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="pw-card space-y-3 p-4">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sage-400" />
            <input
              type="text"
              placeholder="Search description, source, or notes..."
              className="pw-input rounded-full pl-10"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((s) => !s)}
            className={`pw-btn-secondary px-4 ${
              showFilters ? 'border-mint-400 text-mint-500' : ''
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span className="hidden sm:inline">Filters</span>
          </button>
        </div>

        {/* Quick Type Pills */}
        <div className="flex flex-wrap gap-1.5">
          {([
            ['all', 'All'],
            ['expense', 'Expenses'],
            ['income', 'Income'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setType(key);
                setPage(1);
              }}
              className={`rounded-full px-3.5 py-1 text-xs font-bold transition-all ${
                type === key
                  ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                  : 'bg-white/40 text-sage-500 hover:bg-white/70 dark:bg-white/[0.06] dark:text-sage-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {showFilters && (
          <div className="grid gap-3 border-t border-emerald-900/10 pt-3 dark:border-mint-300/10 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="pw-label">Category</label>
              <select className="pw-input" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }}>
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.type})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="pw-label">Classification</label>
              <select className="pw-input" value={classification} onChange={(e) => { setClassification(e.target.value as Classification | ''); setPage(1); }}>
                <option value="">All</option>
                <option value="essential_need">Essential Need</option>
                <option value="non_essential_need">Non-essential Need</option>
                <option value="want">Want</option>
              </select>
            </div>
            <div>
              <label className="pw-label">Payment Method</label>
              <select className="pw-input" value={paymentMethod} onChange={(e) => { setPaymentMethod(e.target.value as PaymentMethod | ''); setPage(1); }}>
                <option value="">All methods</option>
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((pm) => (
                  <option key={pm} value={pm}>{PAYMENT_METHOD_LABELS[pm]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="pw-label">From Date</label>
              <input type="date" className="pw-input" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} />
            </div>
            <div>
              <label className="pw-label">To Date</label>
              <input type="date" className="pw-input" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} />
            </div>
            <div>
              <label className="pw-label">Sort By</label>
              <select className="pw-input" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'oldest' | 'amount_desc' | 'amount_asc')}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="amount_desc">Amount: High to Low</option>
                <option value="amount_asc">Amount: Low to High</option>
              </select>
            </div>
            <div className="flex items-end">
              <button type="button" onClick={clearFilters} className="pw-btn-secondary w-full">
                Reset Filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Results */}
      {loading ? (
        <LoadingSpinner label="Fetching transactions..." />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={<ArrowLeftRight className="h-5 w-5" />}
          title="No transactions found"
          description="Try clearing your filters or record your first income or expense."
          action={
            <Link to="/add" className="pw-btn-primary py-2 text-xs">
              <Plus className="h-3.5 w-3.5" />
              Add Entry
            </Link>
          }
        />
      ) : (
        <div className="pw-card divide-y divide-emerald-900/10 overflow-hidden dark:divide-mint-300/10">
          {data.items.map((tx) => (
            <div
              key={`${tx.type}-${tx.id}`}
              className="flex flex-col gap-3 p-4 transition-colors hover:bg-white/30 dark:hover:bg-white/[0.03] sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <CategoryIconBadge name={tx.category_name} color={tx.category_color} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-bold">{tx.title}</p>
                    {tx.is_recurring && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-mint-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-mint-300">
                        <Repeat className="h-2.5 w-2.5" />
                        Recurring
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-sage-500 dark:text-sage-400">
                    <span>{tx.category_name}</span>
                    {tx.subcategory && <span>/ {tx.subcategory}</span>}
                    <span>•</span>
                    <span>{formatDateIST(tx.transaction_date)}</span>
                    {tx.payment_method && (
                      <>
                        <span>•</span>
                        <span>{PAYMENT_METHOD_LABELS[tx.payment_method]}</span>
                      </>
                    )}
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
                  {tx.notes && (
                    <p className="mt-1 line-clamp-1 text-xs text-sage-500 dark:text-sage-400/80">
                      {tx.notes}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pl-13 sm:justify-end sm:pl-0">
                <p
                  className={`text-base font-extrabold tabular-nums ${
                    tx.type === 'income'
                      ? 'text-emerald-600 dark:text-mint-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {tx.type === 'income' ? '+' : '−'}
                  {formatINR(tx.amount)}
                </p>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setEditing(tx)}
                    className="rounded-full p-2 text-sage-500 hover:bg-white/50 hover:text-slate-900 dark:text-sage-400 dark:hover:bg-white/10 dark:hover:text-mint-300"
                    aria-label="Edit transaction"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(tx)}
                    className="rounded-full p-2 text-sage-500 hover:bg-rose-500/15 hover:text-rose-400 dark:text-sage-400"
                    aria-label="Delete transaction"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}

          {data.total_pages > 1 && (
            <div className="flex items-center justify-between p-4 text-xs">
              <button
                type="button"
                className="pw-btn-secondary px-4 py-1.5"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </button>
              <span className="font-semibold text-sage-500 dark:text-sage-400">
                Page {data.page} of {data.total_pages}
              </span>
              <button
                type="button"
                className="pw-btn-secondary px-4 py-1.5"
                disabled={page >= data.total_pages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {editing && (
        <EditTransactionModal
          item={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            bumpDataVersion();
            showToast('Transaction updated!');
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.type === 'income' ? 'income' : 'expense'}?`}
        message={`This will permanently remove "${deleteTarget?.title}" (${formatINR(deleteTarget?.amount)}) and recalculate your dashboard & budgets.`}
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function EditTransactionModal({
  item,
  categories,
  onClose,
  onSaved,
}: {
  item: TransactionItem;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { showToast } = useToast();
  const [title, setTitle] = useState(item.title);
  const [amount, setAmount] = useState(item.amount);
  const [categoryId, setCategoryId] = useState(item.category_id || '');
  const [txDate, setTxDate] = useState(item.transaction_date);
  const [classification, setClassification] = useState<Classification>(
    item.classification || 'essential_need',
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(item.payment_method || 'upi');
  const [notes, setNotes] = useState(item.notes || '');
  const [busy, setBusy] = useState(false);

  const relevantCats = categories.filter((c) => c.type === item.type);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      showToast('Amount must be greater than zero.', 'error');
      return;
    }
    setBusy(true);
    try {
      if (item.type === 'income') {
        await api.updateIncome(item.id, {
          source: title.trim(),
          amount: num.toFixed(2),
          category_id: categoryId || null,
          received_date: txDate,
          notes: notes.trim() || null,
        });
      } else {
        await api.updateExpense(item.id, {
          description: title.trim(),
          amount: num.toFixed(2),
          category_id: categoryId,
          classification,
          payment_method: paymentMethod,
          transaction_date: txDate,
          notes: notes.trim() || null,
        });
      }
      onSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-md">
      <form onSubmit={handleSave} className="pw-card w-full max-w-md space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold">
            Edit {item.type === 'income' ? 'Income' : 'Expense'}
          </h3>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 hover:bg-white/10">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div>
          <label className="pw-label">{item.type === 'income' ? 'Source' : 'Description'}</label>
          <input className="pw-input" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="pw-label">Amount (₹)</label>
            <input type="number" step="0.01" min="0.01" className="pw-input tabular-nums" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </div>
          <div>
            <label className="pw-label">Date</label>
            <input type="date" className="pw-input" value={txDate} onChange={(e) => setTxDate(e.target.value)} required />
          </div>
        </div>

        <div>
          <label className="pw-label">Category</label>
          <select className="pw-input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {relevantCats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>

        {item.type === 'expense' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="pw-label">Classification</label>
              <select className="pw-input" value={classification} onChange={(e) => setClassification(e.target.value as Classification)}>
                <option value="essential_need">Essential Need</option>
                <option value="non_essential_need">Non-essential Need</option>
                <option value="want">Want</option>
              </select>
            </div>
            <div>
              <label className="pw-label">Payment Method</label>
              <select className="pw-input" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((pm) => (
                  <option key={pm} value={pm}>{PAYMENT_METHOD_LABELS[pm]}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div>
          <label className="pw-label">Notes</label>
          <textarea rows={2} className="pw-input resize-none" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="pw-btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="pw-btn-primary" disabled={busy}>
            {busy ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
