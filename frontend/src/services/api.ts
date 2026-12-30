import { supabase } from './supabase';
import type {
  BudgetOverview,
  BudgetStatus,
  Category,
  CategoryType,
  Classification,
  DashboardSummary,
  Debt,
  EntrySource,
  ExpenseRecord,
  IncomeRecord,
  PaginatedTransactions,
  PaymentMethod,
  SavingsGoal,
  ThemeMode,
  UserProfile,
  VoiceConfirmResponse,
  VoiceCorrectResponse,
  VoiceExtractResponse,
  VoiceStatus,
  ExtractedTransactionDraft,
} from '../types/finance';

const API_BASE = ((import.meta.env.VITE_API_URL as string) || 'http://localhost:8000/api/v1').replace(
  /\/$/,
  '',
);

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      'Unable to reach PennyWise API server. Make sure the FastAPI backend is running.',
      0,
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const detail =
      payload && typeof payload === 'object' && 'detail' in payload
        ? String((payload as { detail: unknown }).detail)
        : `Request failed (${res.status})`;
    throw new ApiError(detail, res.status);
  }

  return payload as T;
}

export const api = {
  // Profile
  getProfile: () => request<UserProfile>('/profile'),
  updateProfile: (data: {
    full_name?: string | null;
    opening_balance?: string;
    default_monthly_salary?: string;
    salary_day?: number | null;
    theme?: ThemeMode;
  }) => request<UserProfile>('/profile', { method: 'PUT', body: JSON.stringify(data) }),

  // Dashboard
  getDashboard: (month?: string) =>
    request<DashboardSummary>(`/dashboard${month ? `?month=${encodeURIComponent(month)}` : ''}`),

  // Categories
  listCategories: (type?: CategoryType) =>
    request<Category[]>(`/categories${type ? `?type=${type}` : ''}`),
  createCategory: (data: {
    name: string;
    type: CategoryType;
    default_classification?: Classification | null;
    icon?: string;
    color?: string;
    subcategories?: string[];
  }) => request<Category>('/categories', { method: 'POST', body: JSON.stringify(data) }),

  // Income
  listIncome: (month?: string) =>
    request<IncomeRecord[]>(`/income${month ? `?month=${encodeURIComponent(month)}` : ''}`),
  createIncome: (data: {
    category_id?: string | null;
    source: string;
    amount: string;
    received_date?: string;
    notes?: string | null;
    is_recurring?: boolean;
    recurrence_day?: number | null;
  }) => request<IncomeRecord>('/income', { method: 'POST', body: JSON.stringify(data) }),
  updateIncome: (
    id: string,
    data: {
      category_id?: string | null;
      source?: string;
      amount?: string;
      received_date?: string;
      notes?: string | null;
      is_recurring?: boolean;
      recurrence_day?: number | null;
    },
  ) => request<IncomeRecord>(`/income/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteIncome: (id: string) => request<void>(`/income/${id}`, { method: 'DELETE' }),
  generateRecurringIncome: (month?: string) =>
    request<{ month: string; created_count: number; skipped_count: number }>(
      '/income/generate-recurring',
      { method: 'POST', body: JSON.stringify({ month: month || null }) },
    ),

  // Expenses
  listExpenses: (month?: string) =>
    request<ExpenseRecord[]>(`/expenses${month ? `?month=${encodeURIComponent(month)}` : ''}`),
  createExpense: (data: {
    category_id: string;
    amount: string;
    description: string;
    subcategory?: string | null;
    classification: Classification;
    transaction_date?: string;
    payment_method: PaymentMethod;
    notes?: string | null;
    entry_source?: EntrySource;
  }) => request<ExpenseRecord>('/expenses', { method: 'POST', body: JSON.stringify(data) }),
  updateExpense: (
    id: string,
    data: {
      category_id?: string;
      amount?: string;
      description?: string;
      subcategory?: string | null;
      classification?: Classification;
      transaction_date?: string;
      payment_method?: PaymentMethod;
      notes?: string | null;
    },
  ) => request<ExpenseRecord>(`/expenses/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteExpense: (id: string) => request<void>(`/expenses/${id}`, { method: 'DELETE' }),

  // Unified Transactions
  listTransactions: (params: {
    search?: string;
    type?: 'all' | 'income' | 'expense';
    category_id?: string;
    classification?: Classification | '';
    payment_method?: PaymentMethod | '';
    date_from?: string;
    date_to?: string;
    sort?: 'newest' | 'oldest' | 'amount_desc' | 'amount_asc';
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    return request<PaginatedTransactions>(`/transactions?${qs.toString()}`);
  },

  // Budgets
  getBudgets: (month: string) =>
    request<BudgetOverview>(`/budgets?month=${encodeURIComponent(month)}`),
  upsertBudget: (data: { month: string; category_id: string | null; amount: string }) =>
    request<BudgetOverview>('/budgets', { method: 'POST', body: JSON.stringify(data) }),
  updateBudget: (id: string, amount: string) =>
    request<BudgetStatus>(`/budgets/${id}`, { method: 'PUT', body: JSON.stringify({ amount }) }),
  deleteBudget: (id: string) => request<void>(`/budgets/${id}`, { method: 'DELETE' }),

  // Debts
  listDebts: () => request<Debt[]>('/debts'),
  createDebt: (data: {
    name: string;
    lender?: string | null;
    initial_balance: string;
    current_balance?: string;
    interest_rate?: string | null;
    due_date?: string | null;
    notes?: string | null;
  }) => request<Debt>('/debts', { method: 'POST', body: JSON.stringify(data) }),
  updateDebt: (
    id: string,
    data: {
      name?: string;
      lender?: string | null;
      initial_balance?: string;
      current_balance?: string;
      interest_rate?: string | null;
      due_date?: string | null;
      notes?: string | null;
    },
  ) => request<Debt>(`/debts/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDebt: (id: string) => request<void>(`/debts/${id}`, { method: 'DELETE' }),
  addDebtPayment: (
    debtId: string,
    data: { amount: string; payment_date?: string; payment_method: PaymentMethod; notes?: string | null },
  ) =>
    request<Debt>(`/debts/${debtId}/payments`, { method: 'POST', body: JSON.stringify(data) }),
  deleteDebtPayment: (debtId: string, paymentId: string) =>
    request<Debt>(`/debts/${debtId}/payments/${paymentId}`, { method: 'DELETE' }),

  // Savings Goals
  listGoals: () => request<SavingsGoal[]>('/goals'),
  createGoal: (data: {
    name: string;
    target_amount: string;
    current_amount?: string;
    target_date?: string | null;
    notes?: string | null;
  }) => request<SavingsGoal>('/goals', { method: 'POST', body: JSON.stringify(data) }),
  updateGoal: (
    id: string,
    data: {
      name?: string;
      target_amount?: string;
      current_amount?: string;
      target_date?: string | null;
      notes?: string | null;
    },
  ) => request<SavingsGoal>(`/goals/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteGoal: (id: string) => request<void>(`/goals/${id}`, { method: 'DELETE' }),

  // Phase 2: Voice Assistant
  getVoiceStatus: () => request<VoiceStatus>('/voice/status'),
  transcribeAudio: async (blob: Blob, languageHint = 'en-IN') => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const form = new FormData();
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    form.append('audio', blob, `voice-expense.${ext}`);
    form.append('language_hint', languageHint);

    const res = await fetch(`${API_BASE}/voice/transcribe`, {
      method: 'POST',
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      body: form,
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const detail =
        payload && typeof payload === 'object' && 'detail' in payload
          ? String((payload as { detail: unknown }).detail)
          : `Transcription failed (${res.status})`;
      throw new ApiError(detail, res.status);
    }
    return payload as { transcript: string; language_hint: string; provider: string };
  },
  extractVoiceExpenses: (transcript: string, referenceDate?: string) =>
    request<VoiceExtractResponse>('/voice/extract', {
      method: 'POST',
      body: JSON.stringify({ transcript, reference_date: referenceDate || null }),
    }),
  correctVoiceExpenses: (
    instruction: string,
    transactions: ExtractedTransactionDraft[],
    referenceDate?: string,
  ) =>
    request<VoiceCorrectResponse>('/voice/correct', {
      method: 'POST',
      body: JSON.stringify({
        instruction,
        transactions,
        reference_date: referenceDate || null,
      }),
    }),
  confirmVoiceBatch: (
    idempotencyKey: string,
    transactions: Array<{
      description: string;
      amount: string;
      category_id: string;
      subcategory?: string | null;
      classification: Classification;
      transaction_date: string;
      payment_method: PaymentMethod;
      notes?: string | null;
    }>,
  ) =>
    request<VoiceConfirmResponse>('/voice/confirm', {
      method: 'POST',
      body: JSON.stringify({ idempotency_key: idempotencyKey, transactions }),
    }),
  cancelVoiceBatch: (idempotencyKey: string) =>
    request<{ idempotency_key: string; status: string }>('/voice/cancel', {
      method: 'POST',
      body: JSON.stringify({ idempotency_key: idempotencyKey }),
    }),
};
