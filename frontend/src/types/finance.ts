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

// ---------------------------------------------------------------------------
// Phase 4A: Smart Receipt Capture, OCR & Purchase Tracking Types
// ---------------------------------------------------------------------------
export type ReceiptType = 'itemized' | 'payment_only';
export type ReconciliationStatus = 'matched' | 'mismatch' | 'incomplete' | 'not_applicable';
export type ItemConsistencyStatus = 'consistent' | 'inconsistent' | 'needs_review';
export type UnitName = 'kg' | 'g' | 'l' | 'ml' | 'pcs' | 'pack' | 'dozen' | 'box' | 'other';

export interface ReceiptStatus {
  ocr_provider: string;
  ocr_configured: boolean;
  model: string;
  max_files_per_receipt: number;
  max_file_mb: number;
  default_retain_file: boolean;
  external_ai_disclosure: string;
}

export interface ReceiptFileMeta {
  page_order: number;
  file_sha256: string;
  mime_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  file_size_bytes: number;
}

export interface DuplicateExpenseCandidate {
  expense_id: string;
  description: string;
  amount: string;
  transaction_date: string;
  payment_method: PaymentMethod;
  entry_source: EntrySource;
  match_strength: 'strong' | 'possible';
  match_reason: string;
}

export interface DuplicateReceiptFileMatch {
  receipt_id: string;
  file_id: string;
  file_sha256: string;
  merchant_name: string | null;
  receipt_date: string | null;
  grand_total: string | null;
}

export interface ExtractedReceiptItemDraft {
  temp_id: string;
  raw_name: string;
  normalized_name: string | null;
  brand: string | null;
  variant: string | null;
  package_size: string | null;
  package_unit: UnitName | null;
  quantity: string | null;
  quantity_unit: UnitName | null;
  normalized_total_qty: string | null;
  normalized_unit: 'kg' | 'l' | 'pcs' | null;
  unit_price: string | null;
  discount_amount: string | null;
  tax_amount: string | null;
  line_total: string | null;
  category_id: string | null;
  category: string | null;
  classification: Classification | null;
  is_grocery: boolean;
  confidence: string | null;
  consistency_status: ItemConsistencyStatus;
  consistency_reason: string | null;
  needs_clarification: boolean;
  low_confidence_fields: string[];
}

export interface ExtractedReceiptDraft {
  receipt_type: ReceiptType;
  merchant_name: string | null;
  invoice_number: string | null;
  payment_reference_id: string | null;
  receipt_date: string | null;
  receipt_time: string | null;
  receipt_timestamp: string | null;
  currency: string;
  subtotal: string | null;
  tax_amount: string | null;
  bill_discount_amount: string | null;
  delivery_fee: string | null;
  round_off: string | null;
  grand_total: string | null;
  line_totals_include_tax: boolean | null;
  payment_method: PaymentMethod | null;
  reconciliation_status: ReconciliationStatus;
  expected_grand_total: string | null;
  reconciliation_diff: string | null;
  reconciliation_reason: string | null;
  ocr_provider: string;
  confidence: string | null;
  needs_clarification: boolean;
  low_confidence_fields: string[];
  items: ExtractedReceiptItemDraft[];
  notes: string | null;
  external_ai_disclosure: string;
  duplicate_file_matches: DuplicateReceiptFileMatch[];
  duplicate_expense_candidates: DuplicateExpenseCandidate[];
}

export interface ReceiptExtractResponse {
  draft: ExtractedReceiptDraft;
  files_meta: ReceiptFileMeta[];
}

export interface ReceiptFileRecord {
  id: string;
  receipt_id: string;
  page_order: number;
  file_sha256: string;
  mime_type: string;
  file_size_bytes: number;
  file_retained: boolean;
  storage_delete_pending: boolean;
  created_at: string;
}

export interface ReceiptItemRecord {
  id: string;
  receipt_id: string;
  product_id: string | null;
  raw_name: string;
  normalized_name: string | null;
  brand: string | null;
  variant: string | null;
  package_size: string | null;
  package_unit: string | null;
  quantity: string | null;
  quantity_unit: string | null;
  normalized_total_qty: string | null;
  normalized_unit: string | null;
  unit_price: string | null;
  discount_amount: string | null;
  tax_amount: string | null;
  line_total: string | null;
  category_id: string | null;
  classification: string | null;
  is_grocery: boolean;
  confidence: string | null;
  needs_clarification: boolean;
  low_confidence_fields: string[];
  created_at: string;
}

export interface ReceiptRecord {
  id: string;
  expense_id: string | null;
  receipt_type: ReceiptType;
  merchant_name: string | null;
  invoice_number: string | null;
  payment_reference_id: string | null;
  receipt_date: string | null;
  receipt_time: string | null;
  receipt_timestamp: string | null;
  currency: string;
  subtotal: string | null;
  tax_amount: string | null;
  bill_discount_amount: string | null;
  delivery_fee: string | null;
  round_off: string | null;
  grand_total: string | null;
  line_totals_include_tax: boolean | null;
  payment_method: string | null;
  reconciliation_diff: string | null;
  reconciliation_status: ReconciliationStatus;
  ocr_provider: string;
  confidence: string | null;
  needs_clarification: boolean;
  low_confidence_fields: string[];
  status: string;
  notes: string | null;
  files: ReceiptFileRecord[];
  items: ReceiptItemRecord[];
  created_at: string;
  updated_at: string;
}

export interface PaginatedReceipts {
  items: ReceiptRecord[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ReceiptConfirmResponse {
  receipt: ReceiptRecord;
  expense_id: string | null;
  expense_created: boolean;
  duplicate_prevented: boolean;
  summary_message: string;
}

export interface PurchaseItemHistory {
  id: string;
  receipt_id: string;
  merchant_name: string | null;
  receipt_date: string | null;
  product_id: string | null;
  raw_name: string;
  normalized_name: string | null;
  brand: string | null;
  variant: string | null;
  package_size: string | null;
  package_unit: string | null;
  quantity: string | null;
  quantity_unit: string | null;
  normalized_total_qty: string | null;
  normalized_unit: string | null;
  unit_price: string | null;
  discount_amount: string | null;
  tax_amount: string | null;
  line_total: string | null;
  category_id: string | null;
  classification: string | null;
  is_grocery: boolean;
}

export interface PaginatedPurchaseItems {
  items: PurchaseItemHistory[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}
