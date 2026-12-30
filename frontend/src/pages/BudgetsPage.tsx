import React, { useCallback, useEffect, useState } from 'react';
import { PieChart, AlertTriangle, Plus, Trash2, Check } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { BudgetOverview, Category } from '../types/finance';
import { currentMonthIST, formatINR, toNumber } from '../utils/format';
import { MonthPicker } from '../components/MonthPicker';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, LoadingSpinner } from '../components/UiStates';

export function BudgetsPage() {
  const { dataVersion, bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const [month, setMonth] = useState(currentMonthIST());
  const [overview, setOverview] = useState<BudgetOverview | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  const [overallInput, setOverallInput] = useState('');
  const [catId, setCatId] = useState('');
  const [catAmount, setCatAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, cats] = await Promise.all([
        api.getBudgets(month),
        api.listCategories('expense'),
      ]);
      setOverview(ov);
      setCategories(cats);
      setOverallInput(ov.overall ? ov.overall.budget_amount : '');
      if (!catId && cats.length > 0) setCatId(cats[0].id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load budgets', 'error');
    } finally {
      setLoading(false);
    }
  }, [month, catId, showToast]);

  useEffect(() => {
    load();
  }, [load, dataVersion]);

  const saveOverall = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(overallInput);
    if (!Number.isFinite(num) || num < 0) {
      showToast('Enter a valid non-negative budget amount.', 'error');
      return;
    }
    setSaving(true);
    try {
      const next = await api.upsertBudget({
        month,
        category_id: null,
        amount: num.toFixed(2),
      });
      setOverview(next);
      bumpDataVersion();
      showToast('Monthly budget saved!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save budget', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveCategoryBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(catAmount);
    if (!catId || !Number.isFinite(num) || num < 0) {
      showToast('Select a category and enter a valid amount.', 'error');
      return;
    }
    setSaving(true);
    try {
      const next = await api.upsertBudget({
        month,
        category_id: catId,
        amount: num.toFixed(2),
      });
      setOverview(next);
      setCatAmount('');
      bumpDataVersion();
      showToast('Category budget saved!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save category budget', 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    try {
      await api.deleteBudget(deleteId);
      setDeleteId(null);
      bumpDataVersion();
      showToast('Budget removed.');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete budget', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Budgets</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track monthly spending caps — income and debt repayments are excluded.
          </p>
        </div>
        <MonthPicker month={month} onChange={setMonth} />
      </div>

      {loading || !overview ? (
        <LoadingSpinner label="Loading budgets..." />
      ) : (
        <>
          {/* Overall Monthly Budget Card */}
          <div className="pw-card p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex-1">
                <h3 className="text-sm font-bold">Overall Monthly Spending Budget</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Total expenses this month: <strong>{formatINR(overview.total_month_expenses)}</strong>
                </p>
              </div>
              <form onSubmit={saveOverall} className="flex items-end gap-2">
                <div>
                  <label className="pw-label">Cap (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="15000"
                    className="pw-input w-36 tabular-nums"
                    value={overallInput}
                    onChange={(e) => setOverallInput(e.target.value)}
                    required
                  />
                </div>
                <button type="submit" disabled={saving} className="pw-btn-primary">
                  <Check className="h-4 w-4" />
                  Save
                </button>
              </form>
            </div>

            {overview.overall && (
              <div className="mt-5 rounded-2xl bg-slate-50 p-4 dark:bg-navy-950/70">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold">
                    {overview.overall.is_exceeded ? (
                      <span className="inline-flex items-center gap-1 text-rose-500">
                        <AlertTriangle className="h-3.5 w-3.5" /> Budget Exceeded
                      </span>
                    ) : (
                      'Utilization'
                    )}
                  </span>
                  <span
                    className={`font-extrabold tabular-nums ${
                      overview.overall.is_exceeded ? 'text-rose-500' : 'text-emerald-500'
                    }`}
                  >
                    {toNumber(overview.overall.utilization_pct).toFixed(2)}%
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-navy-800">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      overview.overall.is_exceeded
                        ? 'bg-rose-500'
                        : toNumber(overview.overall.utilization_pct) >= 80
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, toNumber(overview.overall.utilization_pct))}%` }}
                  />
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs tabular-nums">
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Budget</p>
                    <p className="font-bold">{formatINR(overview.overall.budget_amount)}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Spent</p>
                    <p className="font-bold text-rose-500">{formatINR(overview.overall.spent_amount)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-slate-500 dark:text-slate-400">Remaining</p>
                    <p
                      className={`font-bold ${
                        overview.overall.is_exceeded ? 'text-rose-500' : 'text-emerald-500'
                      }`}
                    >
                      {formatINR(overview.overall.remaining_amount)}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Add Category Budget */}
          <form onSubmit={saveCategoryBudget} className="pw-card p-5">
            <h3 className="mb-3 text-sm font-bold">Add or Update Category Budget</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <select
                className="pw-input"
                value={catId}
                onChange={(e) => setCatId(e.target.value)}
                required
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="Amount (₹)"
                className="pw-input tabular-nums"
                value={catAmount}
                onChange={(e) => setCatAmount(e.target.value)}
                required
              />
              <button type="submit" disabled={saving} className="pw-btn-primary">
                <Plus className="h-4 w-4" />
                Set Category Cap
              </button>
            </div>
          </form>

          {/* Category Budget Cards */}
          {overview.categories.length === 0 ? (
            <EmptyState
              icon={<PieChart className="h-5 w-5" />}
              title="No category budgets yet"
              description="Set caps for categories like Food & Dining, Groceries, or Shopping above."
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {overview.categories.map((b) => {
                const pct = toNumber(b.utilization_pct);
                return (
                  <div key={b.id} className="pw-card p-4">
                    <div className="mb-2 flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: b.category_color }}
                        />
                        <h4 className="text-sm font-bold">{b.category_name}</h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDeleteId(b.id)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                        aria-label="Delete budget"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mb-1.5 flex justify-between text-xs tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatINR(b.spent_amount)} of {formatINR(b.budget_amount)}
                      </span>
                      <span className={`font-bold ${b.is_exceeded ? 'text-rose-500' : 'text-emerald-500'}`}>
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-navy-800">
                      <div
                        className={`h-full rounded-full transition-all ${
                          b.is_exceeded ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                    <p
                      className={`mt-2 text-[11px] font-semibold tabular-nums ${
                        b.is_exceeded ? 'text-rose-500' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {b.is_exceeded
                        ? `Exceeded by ${formatINR(Math.abs(toNumber(b.remaining_amount)))}`
                        : `${formatINR(b.remaining_amount)} remaining`}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete budget?"
        message="This only removes the budget target — your recorded expenses stay untouched."
        onConfirm={confirmDelete}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
