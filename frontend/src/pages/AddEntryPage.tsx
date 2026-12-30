import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Check,
  ChevronLeft,
  Delete,
  Grid2x2,
  Loader2,
  Mic,
  RefreshCw,
  ScanLine,
  Search,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Category, Classification, PaymentMethod } from '../types/finance';
import { CLASSIFICATION_META, PAYMENT_METHOD_LABELS } from '../types/finance';
import { currentMonthIST, todayIST } from '../utils/format';
import { CategoryIconBadge, getCategoryLucideIcon } from '../components/CategoryIcon';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'] as const;

function appendDigit(current: string, key: string): string {
  if (key === 'back') return current.slice(0, -1);
  if (key === '.') {
    if (current.includes('.')) return current;
    return current ? `${current}.` : '0.';
  }
  const parts = current.split('.');
  if (parts.length === 2 && parts[1].length >= 2) return current;
  if (current === '0') return key;
  if (current.replace('.', '').length >= 9) return current;
  return `${current}${key}`;
}

export function AddEntryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const initialTab = searchParams.get('tab') === 'income' ? 'income' : 'expense';
  const [tab, setTab] = useState<'expense' | 'income'>(initialTab);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadingCats, setLoadingCats] = useState(true);
  const [busy, setBusy] = useState(false);
  const [generatingRecurring, setGeneratingRecurring] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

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
    const param = searchParams.get('tab');
    if (param === 'income' || param === 'expense') setTab(param);
  }, [searchParams]);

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
        const salaryCat =
          list.find((c) => c.type === 'income' && c.name === 'Salary') ||
          list.find((c) => c.type === 'income');
        if (salaryCat) setIncCategoryId(salaryCat.id);
      })
      .catch(() => showToast('Failed to load categories. Check your database seed.', 'error'))
      .finally(() => setLoadingCats(false));
  }, [showToast]);

  const expenseCategories = useMemo(() => categories.filter((c) => c.type === 'expense'), [categories]);
  const incomeCategories = useMemo(() => categories.filter((c) => c.type === 'income'), [categories]);
  const activeCategories = tab === 'expense' ? expenseCategories : incomeCategories;
  const activeCategoryId = tab === 'expense' ? categoryId : incCategoryId;
  const selectedExpCategory = expenseCategories.find((c) => c.id === categoryId);

  const filteredPickerCats = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return activeCategories;
    return activeCategories.filter((c) => c.name.toLowerCase().includes(q));
  }, [activeCategories, pickerSearch]);

  const handleCategoryChange = (nextId: string) => {
    if (tab === 'income') {
      setIncCategoryId(nextId);
      return;
    }
    setCategoryId(nextId);
    setSubcategory('');
    const cat = expenseCategories.find((c) => c.id === nextId);
    // Suggest default classification — user can always override it below
    if (cat?.default_classification) {
      setClassification(cat.default_classification);
    }
  };

  const handleKeypadPress = (key: string) => {
    if (tab === 'expense') setAmount((prev) => appendDigit(prev, key));
    else setIncAmount((prev) => appendDigit(prev, key));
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
        showToast(
          `No new recurring entries needed for ${month} (${res.skipped_count} already exist).`,
          'info',
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate recurring income', 'error');
    } finally {
      setGeneratingRecurring(false);
    }
  };

  const displayedAmount = tab === 'expense' ? amount : incAmount;
  const setActiveAmount = tab === 'expense' ? setAmount : setIncAmount;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {/* Header matching streamlined layout */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="pw-glass-pill flex h-10 w-10 items-center justify-center rounded-full text-slate-700 dark:text-slate-200 active:scale-95 transition-transform"
          aria-label="Go back"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <h2 className="text-lg font-extrabold tracking-tight">
          {tab === 'expense' ? 'Add Expense' : 'Add Income'}
        </h2>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('/voice')}
            className="pw-glass-pill flex h-10 w-10 items-center justify-center rounded-full text-emerald-600 dark:text-mint-400 active:scale-95 transition-transform"
            title="Add by Voice AI"
            aria-label="Use Voice AI"
          >
            <Mic className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => navigate('/receipts')}
            className="pw-glass-pill flex h-10 w-10 items-center justify-center rounded-full text-emerald-600 dark:text-mint-300 active:scale-95 transition-transform"
            title="Scan Receipt or UPI Slip"
            aria-label="Scan Receipt"
          >
            <ScanLine className="h-4.5 w-4.5" />
          </button>
        </div>
      </div>

      {/* Mode Switch Pill */}
      <div className="pw-glass-pill grid grid-cols-2 rounded-full p-1">
        <button
          type="button"
          onClick={() => setTab('expense')}
          className={`rounded-full py-2.5 text-sm font-bold transition-all ${
            tab === 'expense'
              ? 'bg-gradient-to-r from-rose-500 to-rose-600 text-white shadow-sm'
              : 'text-sage-500 hover:text-slate-900 dark:text-sage-400 dark:hover:text-white'
          }`}
        >
          Expense
        </button>
        <button
          type="button"
          onClick={() => setTab('income')}
          className={`rounded-full py-2.5 text-sm font-bold transition-all ${
            tab === 'income'
              ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
              : 'text-sage-500 hover:text-slate-900 dark:text-sage-400 dark:hover:text-white'
          }`}
        >
          Income
        </button>
      </div>

      {loadingCats ? (
        <div className="pw-card flex items-center justify-center p-14 text-mint-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <form
          onSubmit={tab === 'expense' ? handleExpenseSubmit : handleIncomeSubmit}
          className="space-y-4"
        >
          {/* Giant Amount Readout Glass Hero */}
          <div className="pw-glass-strong flex flex-col items-center px-5 py-7 text-center text-white">
            <div className="relative flex items-center justify-center">
              <span className="mr-1.5 text-3xl font-bold text-mint-300/80 sm:text-4xl">₹</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                aria-label="Amount in INR"
                value={displayedAmount}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                  const parts = cleaned.split('.');
                  if (parts.length > 2) return;
                  if (parts[1] && parts[1].length > 2) return;
                  setActiveAmount(cleaned);
                }}
                className="w-48 max-w-[68vw] bg-transparent text-center text-4xl font-extrabold tracking-tight text-white placeholder:text-white/25 focus:outline-none tabular-nums sm:text-5xl"
              />
              {displayedAmount === '' && (
                <span className="pointer-events-none -ml-6 h-9 w-[2px] rounded-full bg-mint-400 animate-pw-blink" />
              )}
            </div>
            <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-widest text-mint-300/70">
              Enter Amount (INR)
            </p>

            {/* Horizontal Scrollable Category Icon Pills */}
            <div className="no-scrollbar mt-5 flex w-full items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => {
                  setPickerSearch('');
                  setPickerOpen(true);
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-mint-400/35 bg-mint-400/15 px-3 py-1.5 text-xs font-bold text-mint-200 hover:bg-mint-400/25 transition-colors"
              >
                <Grid2x2 className="h-3.5 w-3.5" />
                All
              </button>
              {activeCategories.map((cat) => {
                const Icon = getCategoryLucideIcon(cat.name);
                const selected = activeCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleCategoryChange(cat.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all ${
                      selected
                        ? 'border-mint-300 bg-mint-400 text-obsidian-950 shadow-mint-sm'
                        : 'border-white/15 bg-white/[0.07] text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {cat.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary Save CTA right below amount/pills like layout reference */}
          <button type="submit" disabled={busy} className="pw-btn-primary w-full py-3.5 text-base">
            {busy && <Loader2 className="h-4.5 w-4.5 animate-spin" />}
            {tab === 'expense' ? 'Save Expense' : 'Save Income'}
          </button>

          {/* Compact Dark-Glass On-Screen Numeric Keypad (Mobile-first) */}
          <div className="grid grid-cols-3 gap-2 md:hidden" aria-label="Numeric keypad">
            {KEYPAD_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => handleKeypadPress(k)}
                className="pw-key"
                aria-label={k === 'back' ? 'Backspace' : k === '.' ? 'Decimal point' : k}
              >
                {k === 'back' ? <Delete className="h-5 w-5 text-mint-400" /> : k}
              </button>
            ))}
          </div>

          {/* Recurring Salary Shortcut (Income tab only) */}
          {tab === 'income' && (
            <div className="pw-card flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
              <div>
                <p className="text-xs font-bold">Recurring Salary Check</p>
                <p className="text-[11px] text-sage-500 dark:text-sage-400">
                  Safely adds this month&apos;s recurring income with duplicate protection.
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateRecurring}
                disabled={generatingRecurring}
                className="pw-btn-secondary shrink-0 py-2 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-mint-400 ${generatingRecurring ? 'animate-spin' : ''}`} />
                Generate {currentMonthIST()}
              </button>
            </div>
          )}

          {/* Compact Details Glass Sheet */}
          <div className="pw-card space-y-4 p-5">
            {tab === 'expense' ? (
              <>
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

                <div className="grid gap-3 sm:grid-cols-2">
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

                {/* Need vs Want Override Pills */}
                <div>
                  <label className="pw-label">
                    Classification{' '}
                    <span className="font-normal normal-case opacity-75">(override anytime)</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(CLASSIFICATION_META) as Classification[]).map((key) => {
                      const meta = CLASSIFICATION_META[key];
                      const active = classification === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setClassification(key)}
                          className={`rounded-2xl border p-2.5 text-left transition-all ${
                            active
                              ? 'border-mint-400/60 bg-mint-400/15 shadow-mint-sm'
                              : 'border-emerald-900/10 bg-white/30 dark:border-mint-300/10 dark:bg-obsidian-950/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-bold">{meta.short}</span>
                            {active && <Check className="h-3.5 w-3.5 shrink-0 text-mint-400" />}
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[9px] leading-tight text-sage-500 dark:text-sage-400">
                            {meta.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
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
                    <label className="pw-label">Notes (optional)</label>
                    <input
                      type="text"
                      className="pw-input"
                      placeholder="Any extra context..."
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      maxLength={1000}
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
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

                <div className="grid gap-3 sm:grid-cols-2">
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
                  <div>
                    <label className="pw-label">Notes (optional)</label>
                    <input
                      type="text"
                      className="pw-input"
                      placeholder="Optional note..."
                      value={incNotes}
                      onChange={(e) => setIncNotes(e.target.value)}
                      maxLength={1000}
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-emerald-900/10 bg-white/30 p-3.5 dark:border-mint-300/12 dark:bg-obsidian-950/45">
                  <label className="flex cursor-pointer items-center justify-between gap-3">
                    <div>
                      <span className="block text-sm font-semibold">Recurring monthly income</span>
                      <span className="text-[11px] text-sage-500 dark:text-sage-400">
                        Duplicates are prevented automatically each month.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={isRecurring}
                      onChange={(e) => setIsRecurring(e.target.checked)}
                      className="h-4.5 w-4.5 rounded border-mint-400/50 text-mint-500 focus:ring-mint-400"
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
              </>
            )}
          </div>
        </form>
      )}

      {/* Select Category Glass Modal (inspired by layout reference) */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-3 backdrop-blur-md sm:items-center"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="pw-glass-strong flex max-h-[82vh] w-full max-w-md flex-col gap-4 p-5 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Select Category</h3>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-300 hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sage-400" />
              <input
                type="text"
                placeholder="Search categories..."
                className="pw-input pl-10 text-white"
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5 overflow-y-auto pb-2 sm:grid-cols-4">
              {filteredPickerCats.map((cat) => {
                const selected = activeCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      handleCategoryChange(cat.id);
                      setPickerOpen(false);
                    }}
                    className={`flex flex-col items-center gap-2 rounded-2xl border p-3 text-center transition-all ${
                      selected
                        ? 'border-mint-400 bg-mint-400/20 shadow-mint-sm'
                        : 'border-white/10 bg-white/[0.04] hover:bg-white/10'
                    }`}
                  >
                    <CategoryIconBadge name={cat.name} color={cat.color} size="md" />
                    <span className="line-clamp-2 text-[10px] font-bold leading-tight text-slate-100">
                      {cat.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
