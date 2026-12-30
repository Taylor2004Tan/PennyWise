import React, { useCallback, useEffect, useState } from 'react';
import { Target, CreditCard, Plus, Trash2, CheckCircle2, X } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Debt, PaymentMethod, SavingsGoal } from '../types/finance';
import { PAYMENT_METHOD_LABELS } from '../types/finance';
import { formatDateIST, formatINR, todayIST, toNumber } from '../utils/format';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, LoadingSpinner } from '../components/UiStates';

export function GoalsPage() {
  const { dataVersion, bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'goals' | 'debts'>('debts');
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [loading, setLoading] = useState(true);

  const [showDebtForm, setShowDebtForm] = useState(false);
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [repayDebt, setRepayDebt] = useState<Debt | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'debt' | 'goal'; id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [g, d] = await Promise.all([api.listGoals(), api.listDebts()]);
      setGoals(g);
      setDebts(d);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load goals & debts', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load, dataVersion]);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.kind === 'debt') await api.deleteDebt(deleteTarget.id);
      else await api.deleteGoal(deleteTarget.id);
      bumpDataVersion();
      showToast(`${deleteTarget.kind === 'debt' ? 'Debt' : 'Savings goal'} deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleDeletePayment = async (debtId: string, paymentId: string) => {
    try {
      await api.deleteDebtPayment(debtId, paymentId);
      bumpDataVersion();
      showToast('Repayment removed and debt balance restored.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove repayment', 'error');
    }
  };

  const totalDebt = debts.reduce((sum, d) => sum + toNumber(d.current_balance), 0);
  const totalSaved = goals.reduce((sum, g) => sum + toNumber(g.current_amount), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Goals &amp; Debt</h2>
          <p className="text-xs text-sage-500 dark:text-sage-400">
            Debt repayments are tracked separately from expenses to prevent double counting.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (tab === 'debts' ? setShowDebtForm(true) : setShowGoalForm(true))}
          className="pw-btn-primary py-2 text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          {tab === 'debts' ? 'Add Debt' : 'Add Goal'}
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="pw-card p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sage-500 dark:text-sage-400">
            Outstanding Debt
          </p>
          <p className="mt-1 text-xl font-extrabold tabular-nums text-rose-500 dark:text-rose-400">
            {formatINR(totalDebt)}
          </p>
        </div>
        <div className="pw-card p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sage-500 dark:text-sage-400">
            Total Saved in Goals
          </p>
          <p className="mt-1 text-xl font-extrabold tabular-nums text-emerald-600 dark:text-mint-400">
            {formatINR(totalSaved)}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="pw-glass-pill grid grid-cols-2 rounded-full p-1">
        <button
          type="button"
          onClick={() => setTab('debts')}
          className={`flex items-center justify-center gap-2 rounded-full py-2 text-xs font-bold transition-all sm:text-sm ${
            tab === 'debts' ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm' : 'text-sage-500 dark:text-sage-400'
          }`}
        >
          <CreditCard className="h-4 w-4" />
          Debts ({debts.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('goals')}
          className={`flex items-center justify-center gap-2 rounded-full py-2 text-xs font-bold transition-all sm:text-sm ${
            tab === 'goals' ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm' : 'text-sage-500 dark:text-sage-400'
          }`}
        >
          <Target className="h-4 w-4" />
          Savings Goals ({goals.length})
        </button>
      </div>

      {loading ? (
        <LoadingSpinner label="Loading..." />
      ) : tab === 'debts' ? (
        debts.length === 0 ? (
          <EmptyState
            icon={<CreditCard className="h-5 w-5" />}
            title="No debts recorded"
            description="Add any outstanding debt with its exact lender, optional interest rate, and due date."
            action={
              <button type="button" onClick={() => setShowDebtForm(true)} className="pw-btn-primary py-2 text-xs">
                <Plus className="h-3.5 w-3.5" /> Add Debt
              </button>
            }
          />
        ) : (
          <div className="space-y-4">
            {debts.map((debt) => (
              <div key={debt.id} className="pw-card p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold">{debt.name}</h3>
                      {debt.is_paid_off && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-mint-400/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-mint-300">
                          <CheckCircle2 className="h-3 w-3" /> Paid Off
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-sage-500 dark:text-sage-400">
                      {debt.lender ? `${debt.lender} • ` : ''}
                      {debt.interest_rate ? `${debt.interest_rate}% interest • ` : ''}
                      {debt.due_date ? `Due ${formatDateIST(debt.due_date)}` : 'No due date set'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!debt.is_paid_off && (
                      <button type="button" onClick={() => setRepayDebt(debt)} className="pw-btn-primary py-2 text-xs">
                        Record Repayment
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'debt', id: debt.id, name: debt.name })}
                      className="rounded-full p-2 text-sage-400 hover:bg-rose-500/15 hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4">
                  <div className="mb-1.5 flex justify-between text-xs tabular-nums">
                    <span>
                      Remaining: <strong className="text-rose-400">{formatINR(debt.current_balance)}</strong>
                    </span>
                    <span className="text-sage-500 dark:text-sage-400">
                      Initial: {formatINR(debt.initial_balance)} ({toNumber(debt.progress_pct).toFixed(1)}% paid)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-950/15 dark:bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-mint-400 shadow-mint-sm transition-all"
                      style={{ width: `${Math.min(100, toNumber(debt.progress_pct))}%` }}
                    />
                  </div>
                </div>

                {debt.payments.length > 0 && (
                  <div className="mt-4 border-t border-emerald-900/10 pt-3 dark:border-mint-300/10">
                    <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-sage-500 dark:text-sage-400">
                      Repayment History ({debt.payments.length})
                    </p>
                    <div className="space-y-1.5">
                      {debt.payments.map((p) => (
                        <div key={p.id} className="flex items-center justify-between text-xs">
                          <span className="text-sage-500 dark:text-sage-400">
                            {formatDateIST(p.payment_date)} • {PAYMENT_METHOD_LABELS[p.payment_method]}
                            {p.notes ? ` — ${p.notes}` : ''}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-emerald-600 dark:text-mint-400 tabular-nums">
                              {formatINR(p.amount)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeletePayment(debt.id, p.id)}
                              className="text-sage-400 hover:text-rose-400"
                              title="Undo repayment"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      ) : goals.length === 0 ? (
        <EmptyState
          icon={<Target className="h-5 w-5" />}
          title="No savings goals yet"
          description="Create goals like Emergency Fund, Travel, or New Phone to track your progress."
          action={
            <button type="button" onClick={() => setShowGoalForm(true)} className="pw-btn-primary py-2 text-xs">
              <Plus className="h-3.5 w-3.5" /> Add Savings Goal
            </button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {goals.map((g) => (
            <div key={g.id} className="pw-card p-5">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-base font-bold">{g.name}</h3>
                  <p className="text-xs text-sage-500 dark:text-sage-400">
                    {g.target_date ? `Target: ${formatDateIST(g.target_date)}` : 'Flexible timeline'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget({ kind: 'goal', id: g.id, name: g.name })}
                  className="rounded-full p-1.5 text-sage-400 hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-4">
                <div className="mb-1.5 flex justify-between text-xs tabular-nums">
                  <span className="font-bold text-emerald-600 dark:text-mint-400">{formatINR(g.current_amount)}</span>
                  <span className="text-sage-500 dark:text-sage-400">
                    of {formatINR(g.target_amount)} ({toNumber(g.progress_pct).toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-950/15 dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-mint-400 shadow-mint-sm transition-all"
                    style={{ width: `${Math.min(100, toNumber(g.progress_pct))}%` }}
                  />
                </div>
                <p className="mt-2 text-[11px] text-sage-500 dark:text-sage-400 tabular-nums">
                  {g.is_completed ? 'Goal completed!' : `${formatINR(g.remaining_amount)} left to reach target`}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {showDebtForm && (
        <AddDebtModal
          onClose={() => setShowDebtForm(false)}
          onSaved={() => { setShowDebtForm(false); bumpDataVersion(); showToast('Debt recorded.'); }}
        />
      )}

      {showGoalForm && (
        <AddGoalModal
          onClose={() => setShowGoalForm(false)}
          onSaved={() => { setShowGoalForm(false); bumpDataVersion(); showToast('Savings goal created.'); }}
        />
      )}

      {repayDebt && (
        <RepayDebtModal
          debt={repayDebt}
          onClose={() => setRepayDebt(null)}
          onSaved={() => { setRepayDebt(null); bumpDataVersion(); showToast('Repayment recorded!'); }}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.kind}?`}
        message={`Remove "${deleteTarget?.name}" permanently?`}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function AddDebtModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [lender, setLender] = useState('');
  const [initialBalance, setInitialBalance] = useState('');
  const [currentBalance, setCurrentBalance] = useState('');
  const [interestRate, setInterestRate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const init = Number(initialBalance);
    if (!Number.isFinite(init) || init <= 0) {
      showToast('Initial balance must be greater than 0.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.createDebt({
        name: name.trim(),
        lender: lender.trim() || null,
        initial_balance: init.toFixed(2),
        current_balance: currentBalance ? Number(currentBalance).toFixed(2) : init.toFixed(2),
        interest_rate: interestRate ? Number(interestRate).toFixed(2) : null,
        due_date: dueDate || null,
        notes: notes.trim() || null,
      });
      onSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create debt', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-md">
      <form onSubmit={submit} className="pw-card w-full max-w-md space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold">Add Debt</h3>
          <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        <div>
          <label className="pw-label">Debt Name</label>
          <input className="pw-input" placeholder="e.g., Personal Loan" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="pw-label">Lender (optional)</label>
          <input className="pw-input" placeholder="Friend / Bank / Card" value={lender} onChange={(e) => setLender(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="pw-label">Initial Balance (₹)</label>
            <input type="number" step="0.01" min="0.01" className="pw-input tabular-nums" placeholder="7000" value={initialBalance} onChange={(e) => setInitialBalance(e.target.value)} required />
          </div>
          <div>
            <label className="pw-label">Current Balance (₹)</label>
            <input type="number" step="0.01" min="0" className="pw-input tabular-nums" placeholder="Same as initial" value={currentBalance} onChange={(e) => setCurrentBalance(e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="pw-label">Interest % (optional)</label>
            <input type="number" step="0.01" min="0" max="100" className="pw-input tabular-nums" value={interestRate} onChange={(e) => setInterestRate(e.target.value)} />
          </div>
          <div>
            <label className="pw-label">Due Date (optional)</label>
            <input type="date" className="pw-input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="pw-label">Notes</label>
          <textarea rows={2} className="pw-input resize-none" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="pw-btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="pw-btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save Debt'}</button>
        </div>
      </form>
    </div>
  );
}

function AddGoalModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [current, setCurrent] = useState('0');
  const [targetDate, setTargetDate] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createGoal({
        name: name.trim(),
        target_amount: Number(target).toFixed(2),
        current_amount: Number(current || '0').toFixed(2),
        target_date: targetDate || null,
        notes: notes.trim() || null,
      });
      onSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create goal', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-md">
      <form onSubmit={submit} className="pw-card w-full max-w-md space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold">Add Savings Goal</h3>
          <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        <div>
          <label className="pw-label">Goal Name</label>
          <input className="pw-input" placeholder="e.g., Emergency Fund" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="pw-label">Target Amount (₹)</label>
            <input type="number" step="0.01" min="0.01" className="pw-input tabular-nums" value={target} onChange={(e) => setTarget(e.target.value)} required />
          </div>
          <div>
            <label className="pw-label">Saved So Far (₹)</label>
            <input type="number" step="0.01" min="0" className="pw-input tabular-nums" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="pw-label">Target Date (optional)</label>
          <input type="date" className="pw-input" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </div>
        <div>
          <label className="pw-label">Notes</label>
          <textarea rows={2} className="pw-input resize-none" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="pw-btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="pw-btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save Goal'}</button>
        </div>
      </form>
    </div>
  );
}

function RepayDebtModal({ debt, onClose, onSaved }: { debt: Debt; onClose: () => void; onSaved: () => void }) {
  const { showToast } = useToast();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIST());
  const [method, setMethod] = useState<PaymentMethod>('upi');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      showToast('Enter a valid repayment amount.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.addDebtPayment(debt.id, {
        amount: num.toFixed(2),
        payment_date: date,
        payment_method: method,
        notes: notes.trim() || null,
      });
      onSaved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to record repayment', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-md">
      <form onSubmit={submit} className="pw-card w-full max-w-sm space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold">Record Repayment</h3>
          <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        <p className="text-xs text-sage-500 dark:text-sage-400">
          {debt.name} • Outstanding: <strong className="text-rose-400">{formatINR(debt.current_balance)}</strong>
        </p>
        <div>
          <label className="pw-label">Repayment Amount (₹)</label>
          <input type="number" step="0.01" min="0.01" max={debt.current_balance} className="pw-input tabular-nums" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="pw-label">Date</label>
            <input type="date" className="pw-input" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div>
            <label className="pw-label">Method</label>
            <select className="pw-input" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((pm) => (
                <option key={pm} value={pm}>{PAYMENT_METHOD_LABELS[pm]}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="pw-label">Notes (optional)</label>
          <input className="pw-input" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="pw-btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="pw-btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save Payment'}</button>
        </div>
      </form>
    </div>
  );
}
