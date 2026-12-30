-- ============================================================================
-- Migration 003: PennyWise Phase 4A, Step 3
-- Receipt Infrastructure, Multi-File Storage, Product Catalog & Shared Idempotency
-- Verified target: PostgreSQL 17.12 (Supabase)
-- Backwards-compatible & transactional. DO NOT apply without verified backup.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. NON-BREAKING ALTERATIONS TO public.expenses
--    (Preserves all existing Phase 1-2 rows, indexes, and RLS policies)
-- ----------------------------------------------------------------------------
ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_entry_source_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_entry_source_check
  CHECK (entry_source IN ('manual', 'voice', 'ai_parsed', 'import', 'receipt'));

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS content_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS payment_reference_id TEXT;

-- Required target for composite ownership FK from public.receipts
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.expenses'::regclass
      AND conname = 'uq_expenses_id_user'
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT uq_expenses_id_user UNIQUE (id, user_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_expenses_user_fingerprint
  ON public.expenses (user_id, content_fingerprint)
  WHERE content_fingerprint IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_user_payment_ref
  ON public.expenses (user_id, lower(payment_reference_id))
  WHERE payment_reference_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_user_date_amount
  ON public.expenses (user_id, transaction_date, amount);

-- ----------------------------------------------------------------------------
-- 2. SHARED IDEMPOTENCY TABLE (manual, voice, receipt, import)
--    voice_batches remains untouched for Phase 2 backwards compatibility.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  entry_source TEXT NOT NULL CHECK (entry_source IN ('manual', 'voice', 'receipt', 'import')),
  idempotency_key TEXT NOT NULL CHECK (char_length(trim(idempotency_key)) BETWEEN 8 AND 128),
  resource_type TEXT NOT NULL CHECK (resource_type IN ('expense', 'expense_batch', 'receipt')),
  resource_ids UUID[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_idempotency_user_source_key UNIQUE (user_id, entry_source, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_user_created
  ON public.idempotency_keys (user_id, created_at DESC);

ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS idempotency_keys_manage_own ON public.idempotency_keys;
CREATE POLICY idempotency_keys_manage_own ON public.idempotency_keys
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 3. PUBLIC.RECEIPTS (Purchase-level record; supports itemized & payment_only)
--    Zero-vs-Unknown: NULL = unknown, 0.00 = explicitly known zero.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expense_id UUID,
  idempotency_key TEXT NOT NULL CHECK (char_length(trim(idempotency_key)) BETWEEN 8 AND 128),
  receipt_type TEXT NOT NULL CHECK (receipt_type IN ('itemized', 'payment_only')),
  merchant_name TEXT,
  invoice_number TEXT,
  payment_reference_id TEXT,
  receipt_date DATE,
  receipt_time TIME,
  receipt_timestamp TIMESTAMPTZ,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  subtotal NUMERIC(12, 2) CHECK (subtotal IS NULL OR subtotal >= 0),
  tax_amount NUMERIC(12, 2) CHECK (tax_amount IS NULL OR tax_amount >= 0),
  bill_discount_amount NUMERIC(12, 2) CHECK (bill_discount_amount IS NULL OR bill_discount_amount >= 0),
  delivery_fee NUMERIC(12, 2) CHECK (delivery_fee IS NULL OR delivery_fee >= 0),
  round_off NUMERIC(5, 2),
  grand_total NUMERIC(12, 2) CHECK (grand_total IS NULL OR grand_total > 0),
  line_totals_include_tax BOOLEAN,
  payment_method TEXT CHECK (
    payment_method IS NULL
    OR payment_method IN ('cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'other')
  ),
  reconciliation_diff NUMERIC(12, 2),
  reconciliation_status TEXT NOT NULL DEFAULT 'incomplete' CHECK (
    reconciliation_status IN ('matched', 'mismatch', 'incomplete', 'not_applicable')
  ),
  ocr_provider TEXT NOT NULL DEFAULT 'gemini',
  confidence NUMERIC(3, 2) CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  needs_clarification BOOLEAN NOT NULL DEFAULT FALSE,
  low_confidence_fields TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'needs_review', 'confirmed', 'cancelled')
  ),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_receipts_id_user UNIQUE (id, user_id),
  CONSTRAINT uq_receipts_user_idempotency UNIQUE (user_id, idempotency_key),
  CONSTRAINT chk_receipt_reconciliation_by_type CHECK (
    (receipt_type = 'payment_only' AND reconciliation_status = 'not_applicable' AND reconciliation_diff IS NULL)
    OR (receipt_type = 'itemized' AND reconciliation_status IN ('matched', 'mismatch', 'incomplete'))
  ),
  -- PG 15+ column-specific SET NULL preserves user_id NOT NULL and keeps receipt intact
  CONSTRAINT fk_receipts_expense_owner FOREIGN KEY (expense_id, user_id)
    REFERENCES public.expenses (id, user_id)
    ON DELETE SET NULL (expense_id)
);

-- Non-unique: allows multiple receipts (e.g., bill + UPI slip) per expense
CREATE INDEX IF NOT EXISTS idx_receipts_user_expense
  ON public.receipts (user_id, expense_id)
  WHERE expense_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_receipts_user_date
  ON public.receipts (user_id, receipt_date DESC);

CREATE INDEX IF NOT EXISTS idx_receipts_user_merchant_invoice
  ON public.receipts (user_id, lower(merchant_name), lower(invoice_number))
  WHERE merchant_name IS NOT NULL AND invoice_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_receipts_user_payment_ref
  ON public.receipts (user_id, lower(payment_reference_id))
  WHERE payment_reference_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_receipts_updated_at ON public.receipts;
CREATE TRIGGER trg_receipts_updated_at
  BEFORE UPDATE ON public.receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS receipts_manage_own ON public.receipts;
CREATE POLICY receipts_manage_own ON public.receipts
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (
      expense_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.expenses e
        WHERE e.id = expense_id AND e.user_id = auth.uid()
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 4. PUBLIC.RECEIPT_FILES (Multiple images/PDFs per receipt; opt-in retention)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.receipt_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  receipt_id UUID NOT NULL,
  page_order SMALLINT NOT NULL DEFAULT 1 CHECK (page_order >= 1),
  storage_path TEXT,
  file_sha256 CHAR(64) NOT NULL CHECK (char_length(file_sha256) = 64),
  mime_type TEXT NOT NULL CHECK (
    mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  ),
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),
  file_retained BOOLEAN NOT NULL DEFAULT FALSE,
  storage_delete_pending BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT chk_receipt_file_retention CHECK (
    file_retained = FALSE OR storage_path IS NOT NULL
  ),
  CONSTRAINT fk_receipt_files_receipt_owner FOREIGN KEY (receipt_id, user_id)
    REFERENCES public.receipts (id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_receipt_files_receipt
  ON public.receipt_files (receipt_id, page_order);

CREATE INDEX IF NOT EXISTS idx_receipt_files_user_sha256
  ON public.receipt_files (user_id, file_sha256);

CREATE INDEX IF NOT EXISTS idx_receipt_files_delete_pending
  ON public.receipt_files (storage_delete_pending)
  WHERE storage_delete_pending = TRUE;

ALTER TABLE public.receipt_files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS receipt_files_manage_own ON public.receipt_files;
CREATE POLICY receipt_files_manage_own ON public.receipt_files
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.receipts r
      WHERE r.id = receipt_id AND r.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 5. PUBLIC.PRODUCTS (SKU-level catalog: name + brand + variant + pack size)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  normalized_name TEXT NOT NULL CHECK (char_length(trim(normalized_name)) > 0),
  brand TEXT,
  variant TEXT,
  package_size NUMERIC(10, 3) CHECK (package_size IS NULL OR package_size > 0),
  package_unit TEXT CHECK (
    package_unit IS NULL
    OR package_unit IN ('kg', 'g', 'l', 'ml', 'pcs', 'pack', 'dozen', 'box', 'other')
  ),
  default_category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  is_grocery BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_products_id_user UNIQUE (id, user_id)
);

-- PostgreSQL expression unique index (NOT inline UNIQUE constraint)
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_user_sku
  ON public.products (
    user_id,
    lower(normalized_name),
    lower(COALESCE(brand, '')),
    lower(COALESCE(variant, '')),
    COALESCE(package_size, -1),
    COALESCE(package_unit, '')
  );

CREATE INDEX IF NOT EXISTS idx_products_user_grocery
  ON public.products (user_id, is_grocery);

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS products_manage_own ON public.products;
CREATE POLICY products_manage_own ON public.products
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 6. PUBLIC.RECEIPT_ITEMS (Analytics ONLY — NEVER summed into expenses/budgets)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.receipt_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  receipt_id UUID NOT NULL,
  product_id UUID,
  raw_name TEXT NOT NULL CHECK (char_length(trim(raw_name)) > 0),
  normalized_name TEXT,
  brand TEXT,
  variant TEXT,
  package_size NUMERIC(10, 3) CHECK (package_size IS NULL OR package_size > 0),
  package_unit TEXT CHECK (
    package_unit IS NULL
    OR package_unit IN ('kg', 'g', 'l', 'ml', 'pcs', 'pack', 'dozen', 'box', 'other')
  ),
  quantity NUMERIC(10, 3) CHECK (quantity IS NULL OR quantity > 0),
  quantity_unit TEXT CHECK (
    quantity_unit IS NULL
    OR quantity_unit IN ('kg', 'g', 'l', 'ml', 'pcs', 'pack', 'dozen', 'box', 'other')
  ),
  normalized_total_qty NUMERIC(12, 4) CHECK (
    normalized_total_qty IS NULL OR normalized_total_qty > 0
  ),
  normalized_unit TEXT CHECK (
    normalized_unit IS NULL OR normalized_unit IN ('kg', 'l', 'pcs')
  ),
  unit_price NUMERIC(12, 2) CHECK (unit_price IS NULL OR unit_price >= 0),
  discount_amount NUMERIC(12, 2) CHECK (discount_amount IS NULL OR discount_amount >= 0),
  tax_amount NUMERIC(12, 2) CHECK (tax_amount IS NULL OR tax_amount >= 0),
  line_total NUMERIC(12, 2) CHECK (line_total IS NULL OR line_total >= 0),
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  classification TEXT CHECK (
    classification IS NULL
    OR classification IN ('essential_need', 'non_essential_need', 'want')
  ),
  is_grocery BOOLEAN NOT NULL DEFAULT FALSE,
  confidence NUMERIC(3, 2) CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  needs_clarification BOOLEAN NOT NULL DEFAULT FALSE,
  low_confidence_fields TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT fk_receipt_items_receipt_owner FOREIGN KEY (receipt_id, user_id)
    REFERENCES public.receipts (id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_receipt_items_product_owner FOREIGN KEY (product_id, user_id)
    REFERENCES public.products (id, user_id)
    ON DELETE SET NULL (product_id)
);

CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt
  ON public.receipt_items (receipt_id);

CREATE INDEX IF NOT EXISTS idx_receipt_items_user_product
  ON public.receipt_items (user_id, product_id)
  WHERE product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_receipt_items_user_grocery
  ON public.receipt_items (user_id, is_grocery);

ALTER TABLE public.receipt_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS receipt_items_manage_own ON public.receipt_items;
CREATE POLICY receipt_items_manage_own ON public.receipt_items
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.receipts r
      WHERE r.id = receipt_id AND r.user_id = auth.uid()
    )
    AND (
      product_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.id = product_id AND p.user_id = auth.uid()
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 7. DB-LEVEL TRIGGERS: Category ownership + Payment-only item guard
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_accessible_category()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_cat_id UUID;
  is_valid BOOLEAN;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    target_cat_id := NEW.default_category_id;
  ELSE
    target_cat_id := NEW.category_id;
  END IF;

  IF target_cat_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.id = target_cat_id
      AND c.type = 'expense'
      AND (
        (c.is_system = TRUE AND c.user_id IS NULL)
        OR c.user_id = NEW.user_id
      )
  ) INTO is_valid;

  IF NOT is_valid THEN
    RAISE EXCEPTION 'Category % is not an accessible expense category for user %',
      target_cat_id, NEW.user_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_check_category ON public.products;
CREATE TRIGGER trg_products_check_category
  BEFORE INSERT OR UPDATE OF default_category_id, user_id ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_accessible_category();

DROP TRIGGER IF EXISTS trg_receipt_items_check_category ON public.receipt_items;
CREATE TRIGGER trg_receipt_items_check_category
  BEFORE INSERT OR UPDATE OF category_id, user_id ON public.receipt_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_accessible_category();

-- Block inserting receipt_items onto a payment_only receipt even via direct SQL
CREATE OR REPLACE FUNCTION public.enforce_itemized_receipt_for_items()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  r_type TEXT;
BEGIN
  SELECT receipt_type INTO r_type
  FROM public.receipts
  WHERE id = NEW.receipt_id AND user_id = NEW.user_id;

  IF r_type IS DISTINCT FROM 'itemized' THEN
    RAISE EXCEPTION 'Cannot attach receipt_items to receipt % with receipt_type=%',
      NEW.receipt_id, COALESCE(r_type, 'missing')
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_receipt_items_require_itemized ON public.receipt_items;
CREATE TRIGGER trg_receipt_items_require_itemized
  BEFORE INSERT OR UPDATE OF receipt_id, user_id ON public.receipt_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_itemized_receipt_for_items();

-- Also guard against downgrading an itemized receipt to payment_only while items exist
CREATE OR REPLACE FUNCTION public.prevent_payment_only_with_items()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.receipt_type = 'payment_only'
     AND EXISTS (SELECT 1 FROM public.receipt_items WHERE receipt_id = NEW.id) THEN
    RAISE EXCEPTION 'Cannot change receipt % to payment_only while receipt_items exist',
      NEW.id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_receipts_no_items_if_payment_only ON public.receipts;
CREATE TRIGGER trg_receipts_no_items_if_payment_only
  BEFORE UPDATE OF receipt_type ON public.receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_payment_only_with_items();

-- ----------------------------------------------------------------------------
-- 8. PRIVATE SUPABASE STORAGE BUCKET & OWNER-ONLY POLICIES
--    Object path format: {user_id}/{receipt_id}/{random_uuid}.{ext}
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'receipts',
  'receipts',
  FALSE,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DROP POLICY IF EXISTS receipts_storage_select_own ON storage.objects;
CREATE POLICY receipts_storage_select_own ON storage.objects
  FOR SELECT
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS receipts_storage_insert_own ON storage.objects;
CREATE POLICY receipts_storage_insert_own ON storage.objects
  FOR INSERT
  WITH CHECK (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS receipts_storage_update_own ON storage.objects;
CREATE POLICY receipts_storage_update_own ON storage.objects
  FOR UPDATE
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS receipts_storage_delete_own ON storage.objects;
CREATE POLICY receipts_storage_delete_own ON storage.objects
  FOR DELETE
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

COMMIT;
