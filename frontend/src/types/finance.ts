export type Classification = 'essential_need' | 'non_essential_need' | 'want';
export type PaymentMethod =
  | 'cash'
  | 'upi'
  | 'debit_card'
  | 'credit_card'
  | 'net_banking'
  | 'other';
export type CategoryType = 'income' | 'expense';
export type EntrySource = 'manual' | 'voice' | 'ai_parsed' | 'import';
export type ThemeMode = 'dark' | 'light';

export interface UserProfile {
  id: string;
  email: string;
  full_name: string | null;
  currency: string;
  timezone: string;
  opening_balance: string;
  default_monthly_salary: string;
  salary_day: number | null;
  theme: ThemeMode;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  user_id: string | null;
  name: string;
  type: CategoryType;
  default_classification: Classification | null;
  icon: string;
  color: string;
  subcategories: string[];
  is_system: boolean;
}

export interface IncomeRecord {
  id: string;
  user_id: string;
  category_id: string | null;
  category: Category | null;
  source: string;
  amount: string;
  received_date: string;
  notes: string | null;
  is_recurring: boolean;
  recurrence_day: number | null;
  recurring_group_id: string | null;
  recurrence_month: string | null;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExpenseRecord {
  id: string;
  user_id: string;
  category_id: string;
  category: Category;
  amount: string;
  description: string;
  subcategory: string | null;
  classification: Classification;
  transaction_date: string;
  payment_method: PaymentMethod;
  notes: string | null;
  entry_source: EntrySource;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

export interface TransactionItem {
  id: string;
  type: 'income' | 'expense';
  amount: string;
  title: string;
  category_id: string | null;
  category_name: string;
  category_color: string;
  category_icon: string;
  subcategory: string | null;
  classification: Classification | null;
  payment_method: PaymentMethod | null;
  transaction_date: string;
  notes: string | null;
  entry_source: EntrySource | null;
  is_recurring: boolean;
  is_sample: boolean;
  created_at: string;
}

export interface PaginatedTransactions {
  items: TransactionItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface BudgetStatus {
  id: string;
  month: string;
  category_id: string | null;
  category_name: string;
  category_color: string;
  budget_amount: string;
  spent_amount: string;
  remaining_amount: string;
  utilization_pct: string;
  is_exceeded: boolean;
}

export interface BudgetOverview {
  month: string;
  overall: BudgetStatus | null;
  categories: BudgetStatus[];
  total_month_expenses: string;
  unbudgeted_spent: string;
}

export interface DebtPayment {
  id: string;
  debt_id: string;
  amount: string;
  payment_date: string;
  payment_method: PaymentMethod;
  notes: string | null;
  created_at: string;
}

export interface Debt {
  id: string;
  name: string;
  lender: string | null;
  initial_balance: string;
  current_balance: string;
  total_paid: string;
  interest_rate: string | null;
  due_date: string | null;
  notes: string | null;
  progress_pct: string;
  is_paid_off: boolean;
  payments: DebtPayment[];
  created_at: string;
  updated_at: string;
}

export interface SavingsGoal {
  id: string;
  name: string;
  target_amount: string;
  current_amount: string;
  remaining_amount: string;
  progress_pct: string;
  target_date: string | null;
  notes: string | null;
  is_completed: boolean;
  created_at: string;
  updated_at: string;
}

export interface CategoryBreakdownItem {
  category_id: string;
  category_name: string;
  color: string;
  icon: string;
  amount: string;
  percentage: string;
  count: number;
}

export interface ClassificationBreakdownItem {
  classification: Classification;
  label: string;
  amount: string;
  percentage: string;
  count: number;
}

export interface DailyExpenseItem {
  date: string;
  amount: string;
  count: number;
}

export interface DashboardSummary {
  month: string;
  currency: string;
  timezone: string;
  opening_balance: string;
  available_balance: string;
  month_income: string;
  month_expenses: string;
  month_debt_payments: string;
  monthly_surplus: string;
  monthly_budget: string | null;
  remaining_budget: string | null;
  budget_utilization_pct: string;
  is_budget_exceeded: boolean;
  total_transactions: number;
  total_transactions_all_time: number;
  category_breakdown: CategoryBreakdownItem[];
  classification_breakdown: ClassificationBreakdownItem[];
  daily_expenses: DailyExpenseItem[];
  recent_transactions: TransactionItem[];
}

export const CLASSIFICATION_META: Record<
  Classification,
  { label: string; short: string; badgeClass: string; desc: string }
> = {
  essential_need: {
    label: 'Essential Need',
    short: 'Essential',
    badgeClass:
      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
    desc: 'Rent, groceries, utilities, medicines, commute',
  },
  non_essential_need: {
    label: 'Non-essential Need',
    short: 'Non-essential',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20',
    desc: 'Convenience, optional services, upgrades',
  },
  want: {
    label: 'Want',
    short: 'Want',
    badgeClass: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20',
    desc: 'Impulse buys, outings, dining out, luxury',
  },
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  upi: 'UPI',
  cash: 'Cash',
  debit_card: 'Debit Card',
  credit_card: 'Credit Card',
  net_banking: 'Net Banking',
  other: 'Other',
};

// ---------------------------------------------------------------------------
// Phase 2: AI Voice Expense Assistant Types
// ---------------------------------------------------------------------------
export interface VoiceStatus {
  ai_configured: boolean;
  stt_fallback_configured: boolean;
  model: string;
  store_transcripts: boolean;
  max_audio_mb: number;
}

export interface ExtractedTransactionDraft {
  temp_id: string;
  description: string;
  amount: string | null;
  currency: string;
  category_id: string;
  category: string;
  subcategory: string | null;
  classification: Classification;
  transaction_date: string;
  payment_method: PaymentMethod | null;
  notes: string | null;
  confidence: string;
  needs_clarification: boolean;
  clarification_reason: string | null;
  low_confidence_fields: string[];
}

export interface VoiceExtractResponse {
  transcript: string;
  transactions: ExtractedTransactionDraft[];
  total_amount: string;
  overall_confidence: string;
  clarification_required: boolean;
  summary_message: string;
  reference_date: string;
  provider: string;
}

export interface VoiceCorrectResponse {
  instruction: string;
  transactions: ExtractedTransactionDraft[];
  total_amount: string;
  overall_confidence: string;
  clarification_required: boolean;
  summary_message: string;
}

export interface VoiceConfirmResponse {
  batch_id: string;
  idempotency_key: string;
  duplicate_prevented: boolean;
  created_count: number;
  total_amount: string;
  expenses: ExpenseRecord[];
  summary_message: string;
}
