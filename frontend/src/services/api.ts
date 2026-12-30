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
  PaginatedPurchaseItems,
  PaginatedReceipts,
  ReceiptConfirmResponse,
  ReceiptExtractResponse,
  ReceiptFileMeta,
  ReceiptFileRecord,
  ReceiptRecord,
  ReceiptStatus,
  ReceiptType,
  UnitName,
} from '../types/finance';

const RAW_API_URL = ((import.meta.env.VITE_API_URL as string) || 'http://localhost:8000/api/v1').replace(
  /\/$/,
  '',
);
// In dev, route localhost backend URLs through Vite's /api proxy so LAN devices (phones) work cleanly
export const API_BASE =
  import.meta.env.DEV && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/api\/v1$/i.test(RAW_API_URL)
    ? '/api/v1'
    : RAW_API_URL;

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

  // Phase 4A: Smart Receipts & Purchase Tracking
  getReceiptStatus: () => request<ReceiptStatus>('/receipts/status'),
  extractReceipt: async (files: File[], referenceDate?: string) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const form = new FormData();
    files.forEach((f) => form.append('files', f, f.name));
    if (referenceDate) form.append('reference_date', referenceDate);

    const res = await fetch(`${API_BASE}/receipts/extract`, {
      method: 'POST',
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      body: form,
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const detail =
        payload && typeof payload === 'object' && 'detail' in payload
          ? String((payload as { detail: unknown }).detail)
          : `Receipt extraction failed (${res.status})`;
      throw new ApiError(detail, res.status);
    }
    return payload as ReceiptExtractResponse;
  },
  confirmReceipt: (
    idempotencyKey: string,
    payload: {
      receipt_type: ReceiptType;
      expense_action: 'create_new' | 'link_existing' | 'none';
      linked_expense_id?: string | null;
      expense_category_id?: string | null;
      expense_classification?: Classification | null;
      expense_description?: string | null;
      expense_date?: string | null;
      merchant_name?: string | null;
      invoice_number?: string | null;
      payment_reference_id?: string | null;
      receipt_date?: string | null;
      receipt_time?: string | null;
      subtotal?: string | null;
      tax_amount?: string | null;
      bill_discount_amount?: string | null;
      delivery_fee?: string | null;
      round_off?: string | null;
      grand_total?: string | null;
      line_totals_include_tax?: boolean | null;
      payment_method?: PaymentMethod | null;
      ocr_provider?: string;
      confidence?: string | null;
      notes?: string | null;
      files_meta: ReceiptFileMeta[];
      items: Array<{
        raw_name: string;
        normalized_name?: string | null;
        brand?: string | null;
        variant?: string | null;
        package_size?: string | null;
        package_unit?: UnitName | null;
        quantity?: string | null;
        quantity_unit?: UnitName | null;
        unit_price?: string | null;
        discount_amount?: string | null;
        tax_amount?: string | null;
        line_total?: string | null;
        category_id?: string | null;
        classification?: Classification | null;
        is_grocery: boolean;
        confidence?: string | null;
        low_confidence_fields: string[];
      }>;
    },
  ) =>
    request<ReceiptConfirmResponse>('/receipts/confirm', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ ...payload, idempotency_key: idempotencyKey }),
    }),
  uploadReceiptFile: async (receiptId: string, file: File, pageOrder: number) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('page_order', String(pageOrder));
    const res = await fetch(`${API_BASE}/receipts/${receiptId}/files`, {
      method: 'POST',
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      body: form,
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const detail =
        payload && typeof payload === 'object' && 'detail' in payload
          ? String((payload as { detail: unknown }).detail)
          : `File upload failed (${res.status})`;
      throw new ApiError(detail, res.status);
    }
    return payload as ReceiptFileRecord;
  },
  getReceiptFileSignedUrl: (receiptId: string, fileId: string) =>
    request<{ signed_url: string; expires_in: number }>(
      `/receipts/${receiptId}/files/${fileId}/url`,
    ),
  listReceipts: (params: {
    receipt_type?: ReceiptType | '';
    merchant?: string;
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    return request<PaginatedReceipts>(`/receipts?${qs.toString()}`);
  },
  getReceipt: (id: string) => request<ReceiptRecord>(`/receipts/${id}`),
  deleteReceipt: (id: string) =>
    request<{ deleted: boolean; files_deleted?: number; pending_storage_deletes: number; detail?: string }>(
      `/receipts/${id}`,
      { method: 'DELETE' },
    ),
  listPurchaseItems: (params: {
    search?: string;
    is_grocery?: boolean;
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    return request<PaginatedPurchaseItems>(`/purchases/items?${qs.toString()}`);
  },
};
