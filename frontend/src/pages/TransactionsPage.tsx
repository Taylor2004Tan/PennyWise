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
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  Category,
  Classification,
  PaginatedTransactions,
  PaymentMethod,
  TransactionItem,
} from '../types/finance';
import { CLASSIFICATION_META, PAYMENT_METHOD_LABELS } from '../types/finance';
import { formatDateIST, formatINR } from '../utils/format';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, LoadingSpinner } from '../components/UiStates';

export function TransactionsPage() {
  const { dataVersion, bumpDataVersion } = useAuth();
  const { showToast } = useToast();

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
      if (deleteTarget.type === 'income') {
        await api.deleteIncome(deleteTarget.id);
      } else {
        await api.deleteExpense(deleteTarget.id);
      }
      bumpDataVersion();
      showToast(`${deleteTarget.type === 'income' ? 'Income' : 'Expense'} deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Transactions</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {data ? `${data.total} matching record${data.total === 1 ? '' : 's'}` : 'Loading ledger...'}
          </p>
        </div>
        <Link to="/add" className="pw-btn-primary text-xs sm:text-sm">
          <Plus className="h-4 w-4" />
          Add Entry
        </Link>
      </div>

      {/* Search & Filter Bar */}
      <div className="pw-card space-y-3 p-4">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search description, source, or notes..."
              className="pw-input pl-10"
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
            className={`pw-btn-secondary px-3.5 ${
              showFilters ? 'border-emerald-500 text-emerald-500' : ''
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span className="hidden sm:inline">Filters</span>
          </button>
        </div>

        {showFilters && (
          <div className="grid gap-3 border-t border-slate-200 pt-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="pw-label">Type</label>
              <select
                className="pw-input"
                value={type}
                onChange={(e) => {
                  setType(e.target.value as 'all' | 'income' | 'expense');
                  setPage(1);
                }}
              >
                <option value="all">All (Income & Expense)</option>
                <option value="expense">Expenses only</option>
                <option value="income">Income only</option>
              </select>
            </div>
            <div>
              <label className="pw-label">Category</label>
              <select
                className="pw-input"
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="pw-label">Classification</label>
              <select
                className="pw-input"
                value={classification}
                onChange={(e) => {
                  setClassification(e.target.value as Classification | '');
                  setPage(1);
                }}
              >
                <option value="">All</option>
                <option value="essential_need">Essential Need</option>
                <option value="non_essential_need">Non-essential Need</option>
                <option value="want">Want</option>
              </select>
            </div>
            <div>
              <label className="pw-label">Payment Method</label>
              <select
                className="pw-input"
                value={paymentMethod}
                onChange={(e) => {
                  setPaymentMethod(e.target.value as PaymentMethod | '');
                  setPage(1);
                }}
              >
                <option value="">All methods</option>
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((pm) => (
                  <option key={pm} value={pm}>
                    {PAYMENT_METHOD_LABELS[pm]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="pw-label">From Date</label>
              <input
                type="date"
                className="pw-input"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div>
              <label className="pw-label">To Date</label>
              <input
                type="date"
                className="pw-input"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div>
              <label className="pw-label">Sort By</label>
              <select
                className="pw-input"
                value={sort}
                onChange={(e) =>
                  setSort(e.target.value as 'newest' | 'oldest' | 'amount_desc' | 'amount_asc')
                }
              >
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
            <Link to="/add" className="pw-btn-primary text-xs">
              <Plus className="h-3.5 w-3.5" />
              Add Entry
            </Link>
          }
        />
      ) : (
        <div className="pw-card divide-y divide-slate-200/70 dark:divide-slate-800">
          {data.items.map((tx) => (
            <div
              key={`${tx.type}-${tx.id}`}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tx.category_color }}
                  />
                  <p className="truncate text-sm font-bold">{tx.title}</p>
                  {tx.is_recurring && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                      <Repeat className="h-2.5 w-2.5" />
                      Recurring
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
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
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        CLASSIFICATION_META[tx.classification].badgeClass
                      }`}
                    >
                      {CLASSIFICATION_META[tx.classification].label}
                    </span>
                  )}
                </div>
                {tx.notes && (
                  <p className="mt-1 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                    {tx.notes}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-4 sm:justify-end">
                <p
                  className={`text-base font-extrabold tabular-nums ${
                    tx.type === 'income'
                      ? 'text-emerald-600 dark:text-emerald-400'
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
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-navy-800 dark:hover:text-white"
                    aria-label="Edit transaction"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(tx)}
                    className="rounded-lg p-2 text-slate-500 hover:bg-rose-500/10 hover:text-rose-500 dark:text-slate-400"
                    aria-label="Delete transaction"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}

          {/* Pagination */}
          {data.total_pages > 1 && (
            <div className="flex items-center justify-between p-4 text-xs">
              <button
                type="button"
                className="pw-btn-secondary px-3 py-1.5"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </button>
              <span className="font-semibold text-slate-500 dark:text-slate-400">
                Page {data.page} of {data.total_pages}
              </span>
              <button
                type="button"
                className="pw-btn-secondary px-3 py-1.5"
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <form onSubmit={handleSave} className="pw-card w-full max-w-md space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold">
            Edit {item.type === 'income' ? 'Income' : 'Expense'}
          </h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 hover:bg-slate-100 dark:hover:bg-navy-800">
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
            <input
              type="number"
              step="0.01"
              min="0.01"
              className="pw-input tabular-nums"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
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
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {item.type === 'expense' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="pw-label">Classification</label>
              <select
                className="pw-input"
                value={classification}
                onChange={(e) => setClassification(e.target.value as Classification)}
              >
                <option value="essential_need">Essential Need</option>
                <option value="non_essential_need">Non-essential Need</option>
                <option value="want">Want</option>
              </select>
            </div>
            <div>
              <label className="pw-label">Payment Method</label>
              <select
                className="pw-input"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              >
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((pm) => (
                  <option key={pm} value={pm}>
                    {PAYMENT_METHOD_LABELS[pm]}
                  </option>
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
          <button type="button" className="pw-btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="pw-btn-primary" disabled={busy}>
            {busy ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
