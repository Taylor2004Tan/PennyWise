import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  FileText,
  RotateCw,
  Trash2,
  Plus,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Lock,
  ExternalLink,
  Search,
  ShoppingBasket,
  Receipt as ReceiptIcon,
  Link2,
  X,
  ScanLine,
} from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  Category,
  Classification,
  ExtractedReceiptDraft,
  ExtractedReceiptItemDraft,
  PaymentMethod,
  PurchaseItemHistory,
  ReceiptFileMeta,
  ReceiptRecord,
  ReceiptStatus,
  ReceiptType,
  UnitName,
} from '../types/finance';
import { PAYMENT_METHOD_LABELS } from '../types/finance';
import { formatDateIST, formatINR, todayIST } from '../utils/format';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, LoadingSpinner } from '../components/UiStates';

interface QueuedFile {
  id: string;
  file: File;
  previewUrl: string | null;
  isPdf: boolean;
}

const UNITS: UnitName[] = ['kg', 'g', 'l', 'ml', 'pcs', 'pack', 'dozen', 'box', 'other'];

function makeIdemKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `rcpt-${crypto.randomUUID()}`;
  return `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Convert blank string -> null, preserve explicit "0" / "0.00" as string */
function optDec(val: string | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  const trimmed = val.trim();
  return trimmed === '' ? null : trimmed;
}

async function rotateImageFile90(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.height;
    canvas.height = img.width;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    const mime = file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.92));
    if (!blob) return file;
    return new File([blob], file.name, { type: mime });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ReceiptsPage() {
  const { dataVersion, bumpDataVersion } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'scan' | 'history' | 'items'>('scan');
  const [status, setStatus] = useState<ReceiptStatus | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);

  // Scan queue & privacy
  const [queued, setQueued] = useState<QueuedFile[]>([]);
  const [retainFile, setRetainFile] = useState(false); // Strictly OFF by default (opt-in)
  const [extracting, setExtracting] = useState(false);

  // Review state
  const [draft, setDraft] = useState<ExtractedReceiptDraft | null>(null);
  const [filesMeta, setFilesMeta] = useState<ReceiptFileMeta[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => makeIdemKey());
  const [expenseAction, setExpenseAction] = useState<'create_new' | 'link_existing' | 'none'>('create_new');
  const [linkedExpenseId, setLinkedExpenseId] = useState<string>('');
  const [expenseCategoryId, setExpenseCategoryId] = useState<string>('');
  const [expenseClassification, setExpenseClassification] = useState<Classification>('essential_need');
  const [expenseDescription, setExpenseDescription] = useState<string>('');
  const [saving, setSaving] = useState(false);

  // History state
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [receiptsLoading, setReceiptsLoading] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<ReceiptType | ''>('');
  const [historySearch, setHistorySearch] = useState('');
  const [selectedReceipt, setSelectedReceipt] = useState<ReceiptRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ReceiptRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Items / Grocery tab
  const [purchaseItems, setPurchaseItems] = useState<PurchaseItemHistory[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemSearch, setItemSearch] = useState('');
  const [groceryOnly, setGroceryOnly] = useState(true);

  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.getReceiptStatus().then(setStatus).catch(() => undefined);
    api
      .listCategories('expense')
      .then((cats) => {
        setCategories(cats);
        const groc = cats.find((c) => c.name === 'Groceries') || cats[0];
        if (groc) setExpenseCategoryId(groc.id);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    return () => {
      queued.forEach((q) => {
        if (q.previewUrl) URL.revokeObjectURL(q.previewUrl);
      });
    };
  }, [queued]);

  const loadHistory = useCallback(async () => {
    setReceiptsLoading(true);
    try {
      const res = await api.listReceipts({
        receipt_type: historyFilter,
        merchant: historySearch || undefined,
        page_size: 30,
      });
      setReceipts(res.items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load receipts', 'error');
    } finally {
      setReceiptsLoading(false);
    }
  }, [historyFilter, historySearch, showToast]);

  const loadItems = useCallback(async () => {
    setItemsLoading(true);
    try {
      const res = await api.listPurchaseItems({
        search: itemSearch || undefined,
        is_grocery: groceryOnly ? true : undefined,
        page_size: 40,
      });
      setPurchaseItems(res.items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load purchase items', 'error');
    } finally {
      setItemsLoading(false);
    }
  }, [itemSearch, groceryOnly, showToast]);

  useEffect(() => {
    if (tab === 'history') loadHistory();
  }, [tab, loadHistory, dataVersion]);

  useEffect(() => {
    if (tab === 'items') {
      const t = window.setTimeout(loadItems, 200);
      return () => window.clearTimeout(t);
    }
  }, [tab, loadItems, dataVersion]);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const maxFiles = status?.max_files_per_receipt ?? 5;
    const maxBytes = (status?.max_file_mb ?? 10) * 1024 * 1024;
    const additions: QueuedFile[] = [];

    for (const file of Array.from(list)) {
      if (queued.length + additions.length >= maxFiles) {
        showToast(`Maximum ${maxFiles} files per receipt.`, 'error');
        break;
      }
      if (file.size > maxBytes) {
        showToast(`${file.name} exceeds the ${status?.max_file_mb ?? 10} MB limit.`, 'error');
        continue;
      }
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      additions.push({
        id: makeIdemKey(),
        file,
        previewUrl: isPdf ? null : URL.createObjectURL(file),
        isPdf,
      });
    }
    if (additions.length) setQueued((prev) => [...prev, ...additions]);
  };

  const removeQueued = (id: string) => {
    setQueued((prev) => {
      const found = prev.find((q) => q.id === id);
      if (found?.previewUrl) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((q) => q.id !== id);
    });
  };

  const rotateQueued = async (id: string) => {
    const target = queued.find((q) => q.id === id);
    if (!target || target.isPdf) return;
    const rotated = await rotateImageFile90(target.file);
    const nextUrl = URL.createObjectURL(rotated);
    if (target.previewUrl) URL.revokeObjectURL(target.previewUrl);
    setQueued((prev) =>
      prev.map((q) => (q.id === id ? { ...q, file: rotated, previewUrl: nextUrl } : q)),
    );
  };

  const handleExtract = async () => {
    if (queued.length === 0) return;
    setExtracting(true);
    try {
      const res = await api.extractReceipt(
        queued.map((q) => q.file),
        todayIST(),
      );
      setDraft(res.draft);
      setFilesMeta(res.files_meta);
      setIdempotencyKey(makeIdemKey());
      setExpenseDescription(res.draft.merchant_name || (res.draft.receipt_type === 'payment_only' ? 'UPI Payment' : 'Receipt Purchase'));

      // Smart non-destructive defaults
      if (res.draft.duplicate_expense_candidates.length > 0) {
        const strong = res.draft.duplicate_expense_candidates.find((c) => c.match_strength === 'strong');
        if (strong) {
          setExpenseAction('link_existing');
          setLinkedExpenseId(strong.expense_id);
        } else {
          setExpenseAction('create_new');
          setLinkedExpenseId(res.draft.duplicate_expense_candidates[0].expense_id);
        }
      } else if (!res.draft.grand_total) {
        setExpenseAction('none');
        setLinkedExpenseId('');
      } else {
        setExpenseAction('create_new');
        setLinkedExpenseId('');
      }

      const defaultCat =
        res.draft.items.find((i) => i.category_id)?.category_id
          ? categories.find((c) => c.id === res.draft.items.find((i) => i.category_id)?.category_id)
          : categories.find((c) => c.name === 'Groceries') || categories[0];
      if (defaultCat) {
        setExpenseCategoryId(defaultCat.id);
        setExpenseClassification(defaultCat.default_classification || 'essential_need');
      }
      showToast('Receipt extracted! Please review carefully before confirming.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Receipt extraction failed', 'error');
    } finally {
      setExtracting(false);
    }
  };

  const updateDraft = (patch: Partial<ExtractedReceiptDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const updateItem = (tempId: string, patch: Partial<ExtractedReceiptItemDraft>) => {
    setDraft((prev) =>
      prev
        ? { ...prev, items: prev.items.map((it) => (it.temp_id === tempId ? { ...it, ...patch } : it)) }
        : prev,
    );
  };

  const addItemRow = () => {
    if (!draft) return;
    const groc = categories.find((c) => c.name === 'Groceries') || categories[0];
    updateDraft({
      items: [
        ...draft.items,
        {
          temp_id: makeIdemKey(),
          raw_name: '',
          normalized_name: null,
          brand: null,
          variant: null,
          package_size: null,
          package_unit: null,
          quantity: null,
          quantity_unit: null,
          normalized_total_qty: null,
          normalized_unit: null,
          unit_price: null,
          discount_amount: null,
          tax_amount: null,
          line_total: null,
          category_id: groc?.id ?? null,
          category: groc?.name ?? null,
          classification: groc?.default_classification ?? 'essential_need',
          is_grocery: true,
          confidence: '1.00',
          consistency_status: 'needs_review',
          consistency_reason: 'Added manually — enter details',
          needs_clarification: true,
          low_confidence_fields: ['raw_name', 'line_total'],
        },
      ],
    });
  };

  const resetScanner = () => {
    queued.forEach((q) => q.previewUrl && URL.revokeObjectURL(q.previewUrl));
    setQueued([]);
    setDraft(null);
    setFilesMeta([]);
    setRetainFile(false);
    setIdempotencyKey(makeIdemKey());
    setExpenseAction('create_new');
    setLinkedExpenseId('');
  };

  const handleConfirm = async () => {
    if (!draft) return;
    if (expenseAction === 'create_new' && (!draft.grand_total || Number(draft.grand_total) <= 0)) {
      showToast('Enter the final paid amount before creating an expense.', 'error');
      return;
    }
    if (expenseAction === 'link_existing' && !linkedExpenseId) {
      showToast('Choose which existing expense to link.', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await api.confirmReceipt(idempotencyKey, {
        receipt_type: draft.receipt_type,
        expense_action: expenseAction,
        linked_expense_id: expenseAction === 'link_existing' ? linkedExpenseId : null,
        expense_category_id: expenseAction === 'create_new' ? expenseCategoryId : null,
        expense_classification: expenseAction === 'create_new' ? expenseClassification : null,
        expense_description: expenseAction === 'create_new' ? expenseDescription.trim() : null,
        expense_date: draft.receipt_date || todayIST(),
        merchant_name: optDec(draft.merchant_name),
        invoice_number: optDec(draft.invoice_number),
        payment_reference_id: optDec(draft.payment_reference_id),
        receipt_date: draft.receipt_date || null,
        receipt_time: draft.receipt_time || null,
        subtotal: optDec(draft.subtotal),
        tax_amount: optDec(draft.tax_amount),
        bill_discount_amount: optDec(draft.bill_discount_amount),
        delivery_fee: optDec(draft.delivery_fee),
        round_off: optDec(draft.round_off),
        grand_total: optDec(draft.grand_total),
        line_totals_include_tax: draft.receipt_type === 'itemized' ? draft.line_totals_include_tax : null,
        payment_method: draft.payment_method,
        ocr_provider: draft.ocr_provider,
        confidence: draft.confidence,
        notes: optDec(draft.notes),
        files_meta: filesMeta,
        items:
          draft.receipt_type === 'itemized'
            ? draft.items
                .filter((it) => it.raw_name.trim().length > 0)
                .map((it) => ({
                  raw_name: it.raw_name.trim(),
                  normalized_name: optDec(it.normalized_name),
                  brand: optDec(it.brand),
                  variant: optDec(it.variant),
                  package_size: optDec(it.package_size),
                  package_unit: it.package_unit,
                  quantity: optDec(it.quantity),
                  quantity_unit: it.quantity_unit,
                  unit_price: optDec(it.unit_price),
                  discount_amount: optDec(it.discount_amount),
                  tax_amount: optDec(it.tax_amount),
                  line_total: optDec(it.line_total),
                  category_id: it.category_id,
                  classification: it.classification,
                  is_grocery: it.is_grocery,
                  confidence: it.confidence,
                  low_confidence_fields: it.low_confidence_fields,
                }))
            : [],
      });

      // Opt-in private upload to Supabase Storage ONLY if user explicitly enabled it
      if (retainFile && queued.length > 0 && !res.duplicate_prevented) {
        let uploaded = 0;
        for (let i = 0; i < queued.length; i++) {
          try {
            await api.uploadReceiptFile(res.receipt.id, queued[i].file, i + 1);
            uploaded++;
          } catch {
            showToast(`Could not store file #${i + 1} privately; receipt data was saved.`, 'error');
          }
        }
        if (uploaded > 0) showToast(`Stored ${uploaded} file(s) privately in Supabase Storage.`);
      }

      bumpDataVersion();
      showToast(res.summary_message);
      resetScanner();
      setTab('history');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save receipt', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openSignedFile = async (receiptId: string, fileId: string) => {
    try {
      const { signed_url } = await api.getReceiptFileSignedUrl(receiptId, fileId);
      window.open(signed_url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to open file', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await api.deleteReceipt(deleteTarget.id);
      if (res.deleted) {
        showToast('Receipt deleted.');
        setSelectedReceipt(null);
      } else {
        showToast('Storage deletion failed transiently; marked for retry.', 'info');
      }
      setDeleteTarget(null);
      bumpDataVersion();
      loadHistory();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
          <ScanLine className="h-6 w-6 text-mint-400" />
          Smart Receipts
        </h2>
        <p className="text-xs text-sage-500 dark:text-sage-400">
          Scan grocery bills, printed receipts, PDF invoices, or UPI screenshots.
        </p>
      </div>

      {/* Tabs */}
      <div className="pw-glass-pill grid grid-cols-3 rounded-full p-1">
        {([
          ['scan', 'Scan Receipt', Camera],
          ['history', 'History', ReceiptIcon],
          ['items', 'Groceries', ShoppingBasket],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-bold transition-all sm:text-sm ${
              tab === key
                ? 'bg-mint-400 text-obsidian-950 shadow-mint-sm'
                : 'text-sage-500 hover:text-slate-900 dark:text-sage-400 dark:hover:text-white'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: SCAN & REVIEW */}
      {tab === 'scan' && (
        <div className="space-y-4">
          {/* Mandatory External AI Disclosure (always visible independently of retainFile) */}
          <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
            <ShieldAlert className="mt-0.5 h-4.5 w-4.5 shrink-0 text-amber-500" />
            <p>
              <strong>External OCR Disclosure:</strong>{' '}
              {status?.external_ai_disclosure ||
                'Files sent for OCR are processed externally by Google Gemini regardless of whether you save the original file privately in Supabase Storage.'}
            </p>
          </div>

          {!draft ? (
            <div className="pw-card space-y-5 p-5 sm:p-6">
              {/* Hidden inputs */}
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                multiple
                className="hidden"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />

              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-mint-400/45 bg-mint-400/[0.06] px-4 py-8 text-emerald-700 hover:bg-mint-400/[0.12] dark:text-mint-300 transition-colors"
                >
                  <Camera className="h-8 w-8" />
                  <span className="text-sm font-bold">Take Photo</span>
                  <span className="text-[11px] opacity-80">Phone camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-teal-400/45 bg-teal-400/[0.06] px-4 py-8 text-teal-700 hover:bg-teal-400/[0.12] dark:text-teal-300 transition-colors"
                >
                  <Upload className="h-8 w-8" />
                  <span className="text-sm font-bold">Upload Images / PDF</span>
                  <span className="text-[11px] opacity-80">Up to {status?.max_files_per_receipt ?? 5} files, ≤{status?.max_file_mb ?? 10} MB each</span>
                </button>
              </div>

              {/* Queued Files Preview */}
              {queued.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Selected Files ({queued.length})
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {queued.map((q, idx) => (
                      <div key={q.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
                        {q.previewUrl ? (
                          <img src={q.previewUrl} alt={q.file.name} className="h-14 w-14 rounded-lg object-cover" />
                        ) : (
                          <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-navy-800">
                            <FileText className="h-6 w-6" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold">Page {idx + 1}: {q.file.name}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {(q.file.size / 1024).toFixed(0)} KB
                          </p>
                        </div>
                        {!q.isPdf && (
                          <button
                            type="button"
                            onClick={() => rotateQueued(q.id)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-navy-800"
                            title="Rotate 90°"
                          >
                            <RotateCw className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeQueued(q.id)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                          title="Remove file"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Opt-in Private Retention Toggle (DEFAULT OFF) */}
              <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                  <div>
                    <span className="block text-xs font-bold">Save original file(s) privately in Supabase Storage</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Off by default for privacy. Even when off, SHA-256 duplicate file detection still works.
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={retainFile}
                  onChange={(e) => setRetainFile(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-400 text-emerald-500 focus:ring-emerald-500"
                />
              </label>

              <button
                type="button"
                disabled={queued.length === 0 || extracting}
                onClick={handleExtract}
                className="pw-btn-primary w-full py-3"
              >
                {extracting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
                {extracting ? 'Extracting Receipt Details...' : `Extract Receipt (${queued.length} ${queued.length === 1 ? 'file' : 'files'})`}
              </button>
            </div>
          ) : (
            /* MANDATORY REVIEW & RECONCILIATION SCREEN */
            <div className="space-y-4">
              {/* Reconciliation / Type Banner */}
              <div
                className={`pw-card flex flex-wrap items-center justify-between gap-3 p-4 ${
                  draft.reconciliation_status === 'matched'
                    ? 'border-emerald-500/40 bg-emerald-500/5'
                    : draft.reconciliation_status === 'mismatch'
                      ? 'border-rose-500/40 bg-rose-500/5'
                      : draft.reconciliation_status === 'incomplete'
                        ? 'border-amber-500/40 bg-amber-500/5'
                        : 'border-sky-500/40 bg-sky-500/5'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-slate-900/10 px-2.5 py-0.5 text-[10px] font-bold uppercase dark:bg-white/10">
                      {draft.receipt_type === 'payment_only' ? 'Payment-Only Slip' : 'Itemized Bill'}
                    </span>
                    <span className="text-xs font-bold capitalize">
                      Reconciliation: {draft.reconciliation_status.replace('_', ' ')}
                    </span>
                  </div>
                  {draft.reconciliation_reason && (
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      {draft.reconciliation_reason}
                    </p>
                  )}
                </div>
                {draft.reconciliation_diff !== null && (
                  <span className="text-sm font-extrabold tabular-nums">
                    Diff: ₹{draft.reconciliation_diff}
                  </span>
                )}
              </div>

              {/* Duplicate Warnings */}
              {(draft.duplicate_file_matches.length > 0 || draft.duplicate_expense_candidates.length > 0) && (
                <div className="pw-card space-y-2.5 border-amber-500/40 bg-amber-500/5 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-600 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    Possible Duplicates Found — Review Before Saving
                  </div>
                  {draft.duplicate_file_matches.length > 0 && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      This exact file (SHA-256) was previously uploaded ({draft.duplicate_file_matches.length} match).
                    </p>
                  )}
                  {draft.duplicate_expense_candidates.map((c) => (
                    <div
                      key={c.expense_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-white/60 p-2.5 text-xs dark:bg-navy-950/60"
                    >
                      <div>
                        <p className="font-bold">
                          {c.description} • {formatINR(c.amount)} ({formatDateIST(c.transaction_date)})
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {c.match_strength.toUpperCase()} match • {c.match_reason} • via {c.entry_source}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setExpenseAction('link_existing');
                          setLinkedExpenseId(c.expense_id);
                        }}
                        className={`pw-btn-secondary py-1.5 text-xs ${
                          expenseAction === 'link_existing' && linkedExpenseId === c.expense_id
                            ? 'border-emerald-500 text-emerald-500'
                            : ''
                        }`}
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        {expenseAction === 'link_existing' && linkedExpenseId === c.expense_id
                          ? 'Selected to Link'
                          : 'Link Instead'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Header Form */}
              <div className="pw-card space-y-4 p-5">
                <h3 className="text-sm font-bold">Receipt Details (leave blank if unknown)</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label className="pw-label">Merchant</label>
                    <input className="pw-input" value={draft.merchant_name ?? ''} onChange={(e) => updateDraft({ merchant_name: e.target.value || null })} />
                  </div>
                  <div>
                    <label className="pw-label">Date</label>
                    <input type="date" className="pw-input" value={draft.receipt_date ?? ''} onChange={(e) => updateDraft({ receipt_date: e.target.value || null })} />
                  </div>
                  <div>
                    <label className="pw-label">Time (optional)</label>
                    <input type="time" className="pw-input" value={draft.receipt_time?.slice(0, 5) ?? ''} onChange={(e) => updateDraft({ receipt_time: e.target.value || null })} />
                  </div>
                  <div>
                    <label className="pw-label">Payment Method</label>
                    <select
                      className="pw-input"
                      value={draft.payment_method ?? ''}
                      onChange={(e) => updateDraft({ payment_method: (e.target.value || null) as PaymentMethod | null })}
                    >
                      <option value="">Unspecified</option>
                      {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((pm) => (
                        <option key={pm} value={pm}>{PAYMENT_METHOD_LABELS[pm]}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="pw-label">Payment Ref (UTR/RRN)</label>
                    <input className="pw-input" value={draft.payment_reference_id ?? ''} onChange={(e) => updateDraft({ payment_reference_id: e.target.value || null })} />
                  </div>
                  <div>
                    <label className="pw-label">Grand Total Paid (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      className={`pw-input tabular-nums ${!draft.grand_total ? 'border-rose-500' : ''}`}
                      value={draft.grand_total ?? ''}
                      onChange={(e) => updateDraft({ grand_total: e.target.value || null })}
                    />
                  </div>
                </div>

                {draft.receipt_type === 'itemized' && (
                  <div className="grid gap-3 border-t border-slate-200 pt-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <label className="pw-label">Tax Basis</label>
                      <select
                        className="pw-input"
                        value={draft.line_totals_include_tax === null ? '' : draft.line_totals_include_tax ? 'incl' : 'excl'}
                        onChange={(e) =>
                          updateDraft({
                            line_totals_include_tax: e.target.value === '' ? null : e.target.value === 'incl',
                          })
                        }
                      >
                        <option value="">Unknown</option>
                        <option value="incl">Tax-Inclusive (MRP)</option>
                        <option value="excl">Tax-Exclusive</option>
                      </select>
                    </div>
                    <div>
                      <label className="pw-label">Bill Discount (₹)</label>
                      <input type="number" step="0.01" placeholder="NULL" className="pw-input tabular-nums" value={draft.bill_discount_amount ?? ''} onChange={(e) => updateDraft({ bill_discount_amount: e.target.value === '' ? null : e.target.value })} />
                    </div>
                    <div>
                      <label className="pw-label">Tax Amount (₹)</label>
                      <input type="number" step="0.01" placeholder="NULL" className="pw-input tabular-nums" value={draft.tax_amount ?? ''} onChange={(e) => updateDraft({ tax_amount: e.target.value === '' ? null : e.target.value })} />
                    </div>
                    <div>
                      <label className="pw-label">Delivery Fee (₹)</label>
                      <input type="number" step="0.01" placeholder="NULL" className="pw-input tabular-nums" value={draft.delivery_fee ?? ''} onChange={(e) => updateDraft({ delivery_fee: e.target.value === '' ? null : e.target.value })} />
                    </div>
                    <div>
                      <label className="pw-label">Round Off (₹)</label>
                      <input type="number" step="0.01" placeholder="NULL" className="pw-input tabular-nums" value={draft.round_off ?? ''} onChange={(e) => updateDraft({ round_off: e.target.value === '' ? null : e.target.value })} />
                    </div>
                  </div>
                )}
              </div>

              {/* Line Items (Itemized Only) */}
              {draft.receipt_type === 'itemized' && (
                <div className="pw-card space-y-3 p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold">
                      Extracted Items ({draft.items.length})
                      <span className="ml-2 text-[11px] font-normal text-slate-500">
                        Analytics only — never double-counted in expenses
                      </span>
                    </h3>
                    <button type="button" onClick={addItemRow} className="pw-btn-secondary py-1.5 text-xs">
                      <Plus className="h-3.5 w-3.5" /> Add Item
                    </button>
                  </div>

                  <div className="space-y-3">
                    {draft.items.map((it) => (
                      <div key={it.temp_id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              it.consistency_status === 'consistent'
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : it.consistency_status === 'inconsistent'
                                  ? 'bg-rose-500/15 text-rose-500'
                                  : 'bg-amber-500/15 text-amber-500'
                            }`}
                          >
                            {it.consistency_status}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateDraft({ items: draft.items.filter((x) => x.temp_id !== it.temp_id) })}
                            className="text-slate-400 hover:text-rose-500"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-4">
                          <input className="pw-input sm:col-span-2" placeholder="Item name" value={it.raw_name} onChange={(e) => updateItem(it.temp_id, { raw_name: e.target.value })} />
                          <input className="pw-input" placeholder="Normalized name" value={it.normalized_name ?? ''} onChange={(e) => updateItem(it.temp_id, { normalized_name: e.target.value || null })} />
                          <input className="pw-input" placeholder="Brand" value={it.brand ?? ''} onChange={(e) => updateItem(it.temp_id, { brand: e.target.value || null })} />
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                          <input type="number" step="0.001" className="pw-input tabular-nums" placeholder="Pack size" value={it.package_size ?? ''} onChange={(e) => updateItem(it.temp_id, { package_size: e.target.value || null })} />
                          <select className="pw-input" value={it.package_unit ?? ''} onChange={(e) => updateItem(it.temp_id, { package_unit: (e.target.value || null) as UnitName | null })}>
                            <option value="">Pack unit</option>
                            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                          </select>
                          <input type="number" step="0.001" className="pw-input tabular-nums" placeholder="Qty" value={it.quantity ?? ''} onChange={(e) => updateItem(it.temp_id, { quantity: e.target.value || null })} />
                          <select className="pw-input" value={it.quantity_unit ?? ''} onChange={(e) => updateItem(it.temp_id, { quantity_unit: (e.target.value || null) as UnitName | null })}>
                            <option value="">Qty unit</option>
                            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                          </select>
                          <input type="number" step="0.01" className="pw-input tabular-nums" placeholder="Disc ₹" value={it.discount_amount ?? ''} onChange={(e) => updateItem(it.temp_id, { discount_amount: e.target.value === '' ? null : e.target.value })} />
                          <input type="number" step="0.01" className="pw-input tabular-nums" placeholder="Total ₹" value={it.line_total ?? ''} onChange={(e) => updateItem(it.temp_id, { line_total: e.target.value === '' ? null : e.target.value })} />
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <select className="pw-input max-w-[180px]" value={it.category_id ?? ''} onChange={(e) => updateItem(it.temp_id, { category_id: e.target.value || null })}>
                            <option value="">Category</option>
                            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                          <label className="inline-flex items-center gap-1.5 font-semibold">
                            <input type="checkbox" checked={it.is_grocery} onChange={(e) => updateItem(it.temp_id, { is_grocery: e.target.checked })} />
                            Grocery item
                          </label>
                          {it.normalized_total_qty && it.normalized_unit && (
                            <span className="text-[11px] text-emerald-500 font-semibold">
                              Normalized: {it.normalized_total_qty} {it.normalized_unit}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Expense Linking / Action */}
              <div className="pw-card space-y-3 p-5">
                <h3 className="text-sm font-bold">Expense Action</h3>
                <div className="grid gap-2 sm:grid-cols-3">
                  {([
                    ['create_new', 'Create New Expense'],
                    ['link_existing', 'Link Existing Expense'],
                    ['none', 'Save Receipt Only'],
                  ] as const).map(([act, lbl]) => (
                    <button
                      key={act}
                      type="button"
                      disabled={act === 'link_existing' && draft.duplicate_expense_candidates.length === 0}
                      onClick={() => setExpenseAction(act)}
                      className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition-all disabled:opacity-40 ${
                        expenseAction === act
                          ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {expenseAction === 'create_new' && (
                  <div className="grid gap-3 pt-2 sm:grid-cols-3">
                    <input className="pw-input" placeholder="Expense description" value={expenseDescription} onChange={(e) => setExpenseDescription(e.target.value)} />
                    <select className="pw-input" value={expenseCategoryId} onChange={(e) => setExpenseCategoryId(e.target.value)}>
                      {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <select className="pw-input" value={expenseClassification} onChange={(e) => setExpenseClassification(e.target.value as Classification)}>
                      <option value="essential_need">Essential Need</option>
                      <option value="non_essential_need">Non-essential Need</option>
                      <option value="want">Want</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                <button type="button" onClick={resetScanner} className="pw-btn-secondary" disabled={saving}>
                  Cancel
                </button>
                <button type="button" onClick={handleConfirm} disabled={saving} className="pw-btn-primary">
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  Confirm &amp; Save Receipt
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: RECEIPT HISTORY */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="pw-card flex flex-wrap gap-2 p-3">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className="pw-input pl-9" placeholder="Filter by merchant..." value={historySearch} onChange={(e) => setHistorySearch(e.target.value)} />
            </div>
            <select className="pw-input max-w-[170px]" value={historyFilter} onChange={(e) => setHistoryFilter(e.target.value as ReceiptType | '')}>
              <option value="">All types</option>
              <option value="itemized">Itemized Bills</option>
              <option value="payment_only">Payment-Only Slips</option>
            </select>
          </div>

          {receiptsLoading ? (
            <LoadingSpinner label="Loading receipts..." />
          ) : receipts.length === 0 ? (
            <EmptyState
              icon={<ReceiptIcon className="h-5 w-5" />}
              title="No receipts saved yet"
              description="Scan a grocery bill, PDF invoice, or UPI screenshot to see it here."
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {receipts.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedReceipt(r)}
                  className="pw-card flex flex-col gap-2 p-4 text-left hover:border-emerald-500/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{r.merchant_name || 'Unknown Merchant'}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {r.receipt_date ? formatDateIST(r.receipt_date) : 'No date'} • {r.receipt_type === 'payment_only' ? 'Payment-only' : `${r.items.length} items`}
                      </p>
                    </div>
                    <p className="text-sm font-extrabold tabular-nums">
                      {r.grand_total ? formatINR(r.grand_total) : '—'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 capitalize dark:bg-navy-800">
                      {r.reconciliation_status.replace('_', ' ')}
                    </span>
                    {r.bill_discount_amount && Number(r.bill_discount_amount) > 0 && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-500">
                        Saved {formatINR(r.bill_discount_amount, true)}
                      </span>
                    )}
                    {r.files.some((f) => f.file_retained) && (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-sky-400">File retained</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: GROCERY & ITEM HISTORY */}
      {tab === 'items' && (
        <div className="space-y-4">
          <div className="pw-card flex flex-wrap items-center gap-3 p-3">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className="pw-input pl-9" placeholder="Search milk, onions, brand..." value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} />
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input type="checkbox" checked={groceryOnly} onChange={(e) => setGroceryOnly(e.target.checked)} />
              Groceries only
            </label>
          </div>

          {itemsLoading ? (
            <LoadingSpinner label="Loading purchased items..." />
          ) : purchaseItems.length === 0 ? (
            <EmptyState
              icon={<ShoppingBasket className="h-5 w-5" />}
              title="No purchased items yet"
              description="Scan an itemized grocery bill to track products, quantities, and prices."
            />
          ) : (
            <div className="pw-card divide-y divide-slate-200/70 dark:divide-slate-800">
              {purchaseItems.map((it) => (
                <div key={it.id} className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">
                      {it.normalized_name || it.raw_name}
                      {it.brand ? ` • ${it.brand}` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {it.merchant_name || 'Unknown'} • {it.receipt_date ? formatDateIST(it.receipt_date) : 'No date'}
                      {it.normalized_total_qty && it.normalized_unit ? ` • ${it.normalized_total_qty} ${it.normalized_unit}` : ''}
                    </p>
                  </div>
                  <p className="shrink-0 text-sm font-extrabold tabular-nums">
                    {it.line_total ? formatINR(it.line_total) : '—'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Receipt Detail Modal */}
      {selectedReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="pw-card max-h-[85vh] w-full max-w-lg overflow-y-auto space-y-4 p-5">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold">{selectedReceipt.merchant_name || 'Receipt Detail'}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedReceipt.receipt_date ? formatDateIST(selectedReceipt.receipt_date) : 'No date'} •{' '}
                  {selectedReceipt.receipt_type === 'payment_only' ? 'Payment-Only' : 'Itemized'}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedReceipt(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs tabular-nums dark:bg-navy-950">
              <span>Grand Total</span><strong className="text-right">{selectedReceipt.grand_total ? formatINR(selectedReceipt.grand_total) : '—'}</strong>
              <span>Bill Discount</span><strong className="text-right text-emerald-500">{selectedReceipt.bill_discount_amount ?? 'Unknown'}</strong>
              <span>Tax</span><strong className="text-right">{selectedReceipt.tax_amount ?? 'Unknown'}</strong>
              <span>Reconciliation</span><strong className="text-right capitalize">{selectedReceipt.reconciliation_status.replace('_', ' ')}</strong>
            </div>

            {selectedReceipt.files.filter((f) => f.file_retained).length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase text-slate-500">Retained Private Files (120s signed link)</p>
                {selectedReceipt.files
                  .filter((f) => f.file_retained)
                  .map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => openSignedFile(selectedReceipt.id, f.id)}
                      className="pw-btn-secondary w-full justify-between text-xs"
                    >
                      <span>Page {f.page_order} ({f.mime_type})</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  ))}
              </div>
            )}

            {selectedReceipt.items.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase text-slate-500">Items ({selectedReceipt.items.length})</p>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {selectedReceipt.items.map((it) => (
                    <div key={it.id} className="flex justify-between py-1.5">
                      <span>{it.normalized_name || it.raw_name}</span>
                      <span className="font-bold tabular-nums">{it.line_total ? formatINR(it.line_total) : '—'}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(selectedReceipt)}
                className="pw-btn-danger py-2 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete Receipt
              </button>
              <button type="button" onClick={() => setSelectedReceipt(null)} className="pw-btn-secondary py-2 text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete receipt?"
        message="This removes the receipt, its items, and any privately stored files. Any linked expense stays safe in Transactions."
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
