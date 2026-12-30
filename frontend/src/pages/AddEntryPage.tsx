import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Loader2, Mic, RefreshCw, ScanLine } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Category, Classification, PaymentMethod } from '../types/finance';
import { CLASSIFICATION_META, PAYMENT_METHOD_LABELS } from '../types/finance';
import { currentMonthIST, todayIST } from '../utils/format';

export function AddEntryPage() {
  const navigate = useNavigate();
  const { bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'expense' | 'income'>('expense');
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadingCats, setLoadingCats] = useState(true);
  const [busy, setBusy] = useState(false);
  const [generatingRecurring, setGeneratingRecurring] = useState(false);

  // Expense fields
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [classification, setClassification] = useState<Classification>('essential_need');
  const [transactionDate, setTransactionDate] = useState(todayIST());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [notes, setNotes] = useState('');

  // Income fields
  const [incAmount, setIncAmount] = useState('');
  const [incSource, setIncSource] = useState('');
  const [incCategoryId, setIncCategoryId] = useState('');
  const [incDate, setIncDate] = useState(todayIST());
  const [incNotes, setIncNotes] = useState('');
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrenceDay, setRecurrenceDay] = useState('1');

  useEffect(() => {
    api
      .listCategories()
      .then((list) => {
        setCategories(list);
        const firstExp = list.find((c) => c.type === 'expense');
        if (firstExp) {
          setCategoryId(firstExp.id);
          if (firstExp.default_classification) setClassification(firstExp.default_classification);
        }
        const salaryCat = list.find((c) => c.type === 'income' && c.name === 'Salary') || list.find((c) => c.type === 'income');
        if (salaryCat) setIncCategoryId(salaryCat.id);
      })
      .catch(() => showToast('Failed to load categories. Check your database seed.', 'error'))
      .finally(() => setLoadingCats(false));
  }, [showToast]);

  const expenseCategories = categories.filter((c) => c.type === 'expense');
  const incomeCategories = categories.filter((c) => c.type === 'income');
  const selectedExpCategory = expenseCategories.find((c) => c.id === categoryId);

  const handleCategoryChange = (nextId: string) => {
    setCategoryId(nextId);
    setSubcategory('');
    const cat = expenseCategories.find((c) => c.id === nextId);
    // Suggest default classification — user can always override it below
    if (cat?.default_classification) {
      setClassification(cat.default_classification);
    }
  };

  const handleExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(amount);
    if (!amount || !Number.isFinite(numericAmt) || numericAmt <= 0) {
      showToast('Please enter a valid positive amount.', 'error');
      return;
    }
    if (!description.trim()) {
      showToast('Please enter an expense description.', 'error');
      return;
    }
    if (!categoryId) {
      showToast('Please select a category.', 'error');
      return;
    }

    setBusy(true);
    try {
      await api.createExpense({
        category_id: categoryId,
        amount: numericAmt.toFixed(2),
        description: description.trim(),
        subcategory: subcategory || null,
        classification,
        transaction_date: transactionDate || todayIST(),
        payment_method: paymentMethod,
        notes: notes.trim() || null,
        entry_source: 'manual',
      });
      bumpDataVersion();
      showToast('Expense recorded!');
      setAmount('');
      setDescription('');
      setSubcategory('');
      setNotes('');
      setTransactionDate(todayIST());
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save expense', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleIncomeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(incAmount);
    if (!incAmount || !Number.isFinite(numericAmt) || numericAmt <= 0) {
      showToast('Please enter a valid positive income amount.', 'error');
      return;
    }
    if (!incSource.trim()) {
      showToast('Please enter the income source.', 'error');
      return;
    }

    setBusy(true);
    try {
      await api.createIncome({
        category_id: incCategoryId || null,
        source: incSource.trim(),
        amount: numericAmt.toFixed(2),
        received_date: incDate || todayIST(),
        notes: incNotes.trim() || null,
        is_recurring: isRecurring,
        recurrence_day: isRecurring ? Number(recurrenceDay) || 1 : null,
      });
      bumpDataVersion();
      showToast('Income recorded!');
      setIncAmount('');
      setIncSource('');
      setIncNotes('');
      setIncDate(todayIST());
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save income', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateRecurring = async () => {
    setGeneratingRecurring(true);
    try {
      const month = currentMonthIST();
      const res = await api.generateRecurringIncome(month);
      bumpDataVersion();
      if (res.created_count > 0) {
        showToast(`Added ${res.created_count} recurring income entry for ${month}.`);
      } else {
        showToast(`No new recurring entries needed for ${month} (${res.skipped_count} already exist).`, 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate recurring income', 'error');
    } finally {
      setGeneratingRecurring(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Add Entry</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Log an expense or income in INR (₹)
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/voice')}
            className="pw-btn-secondary py-2 text-xs"
          >
            <Mic className="h-3.5 w-3.5 text-emerald-500" />
            Use Voice
          </button>
          <button
            type="button"
            onClick={() => navigate('/receipts')}
            className="pw-btn-secondary py-2 text-xs"
          >
            <ScanLine className="h-3.5 w-3.5 text-sky-500" />
            Scan Bill
          </button>
          <button
            type="button"
            onClick={() => navigate('/transactions')}
            className="text-xs font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
          >
            View history
          </button>
        </div>
      </div>

      {/* Mode Switch */}
      <div className="grid grid-cols-2 rounded-2xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-navy-900">
        <button
          type="button"
          onClick={() => setTab('expense')}
          className={`rounded-xl py-2.5 text-sm font-bold transition-all ${
            tab === 'expense'
              ? 'bg-rose-500 text-white shadow-sm'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          Expense
        </button>
        <button
          type="button"
          onClick={() => setTab('income')}
          className={`rounded-xl py-2.5 text-sm font-bold transition-all ${
            tab === 'income'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          Income
        </button>
      </div>

      {loadingCats ? (
        <div className="pw-card flex items-center justify-center p-12 text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin text-emerald-500" />
        </div>
      ) : tab === 'expense' ? (
        <form onSubmit={handleExpenseSubmit} className="pw-card space-y-5 p-5 sm:p-6">
          {/* Amount */}
          <div>
            <label className="pw-label">Amount (INR ₹)</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-slate-400">
                ₹
              </span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                inputMode="decimal"
                placeholder="0.00"
                className="pw-input pl-9 text-2xl font-extrabold tabular-nums"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <label className="pw-label">Description</label>
            <input
              type="text"
              placeholder="e.g., Fresh vegetables, Metro ticket, Swiggy dinner"
              className="pw-input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={160}
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="pw-label">Category</label>
              <select
                className="pw-input"
                value={categoryId}
                onChange={(e) => handleCategoryChange(e.target.value)}
                required
              >
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="pw-label">Subcategory (optional)</label>
              <select
                className="pw-input"
                value={subcategory}
                onChange={(e) => setSubcategory(e.target.value)}
              >
                <option value="">Select subcategory</option>
                {(selectedExpCategory?.subcategories || []).map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Need vs Want override */}
          <div>
            <label className="pw-label">
              Spending Classification{' '}
              <span className="normal-case font-normal text-slate-400">(override anytime)</span>
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(Object.keys(CLASSIFICATION_META) as Classification[]).map((key) => {
                const meta = CLASSIFICATION_META[key];
                const active = classification === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setClassification(key)}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40'
                        : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">{meta.label}</span>
                      {active && <Check className="h-3.5 w-3.5 text-emerald-500" />}
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                      {meta.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="pw-label">Transaction Date</label>
              <input
                type="date"
                className="pw-input"
                value={transactionDate}
                onChange={(e) => setTransactionDate(e.target.value)}
                required
              />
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

          <div>
            <label className="pw-label">Notes (optional)</label>
            <textarea
              rows={2}
              className="pw-input resize-none"
              placeholder="Any extra context..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={1000}
            />
          </div>

          <button type="submit" disabled={busy} className="pw-btn-primary w-full py-3">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Save Expense
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="pw-card flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
            <div>
              <p className="text-xs font-bold">Recurring Salary Check</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Safely generates this month&apos;s recurring income without creating duplicates.
              </p>
            </div>
            <button
              type="button"
              onClick={handleGenerateRecurring}
              disabled={generatingRecurring}
              className="pw-btn-secondary shrink-0 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${generatingRecurring ? 'animate-spin' : ''}`} />
              Generate {currentMonthIST()}
            </button>
          </div>

          <form onSubmit={handleIncomeSubmit} className="pw-card space-y-5 p-5 sm:p-6">
            <div>
              <label className="pw-label">Amount (INR ₹)</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-slate-400">
                  ₹
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  inputMode="decimal"
                  placeholder="0.00"
                  className="pw-input pl-9 text-2xl font-extrabold tabular-nums"
                  value={incAmount}
                  onChange={(e) => setIncAmount(e.target.value)}
                  required
                />
              </div>
            </div>

            <div>
              <label className="pw-label">Income Source</label>
              <input
                type="text"
                placeholder="e.g., Monthly Salary, Freelance Client, Dividend"
                className="pw-input"
                value={incSource}
                onChange={(e) => setIncSource(e.target.value)}
                maxLength={120}
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="pw-label">Income Category</label>
                <select
                  className="pw-input"
                  value={incCategoryId}
                  onChange={(e) => setIncCategoryId(e.target.value)}
                >
                  {incomeCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="pw-label">Date Received</label>
                <input
                  type="date"
                  className="pw-input"
                  value={incDate}
                  onChange={(e) => setIncDate(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <div>
                  <span className="block text-sm font-semibold">Recurring monthly income</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Useful for monthly salary — duplicate entries are prevented automatically.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={isRecurring}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                  className="h-4.5 w-4.5 rounded border-slate-400 text-emerald-500 focus:ring-emerald-500"
                />
              </label>
              {isRecurring && (
                <div className="mt-3 max-w-[160px]">
                  <label className="pw-label">Pay Day (1–31)</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    className="pw-input"
                    value={recurrenceDay}
                    onChange={(e) => setRecurrenceDay(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div>
              <label className="pw-label">Notes (optional)</label>
              <textarea
                rows={2}
                className="pw-input resize-none"
                placeholder="Optional note..."
                value={incNotes}
                onChange={(e) => setIncNotes(e.target.value)}
                maxLength={1000}
              />
            </div>

            <button type="submit" disabled={busy} className="pw-btn-primary w-full py-3">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Save Income
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
