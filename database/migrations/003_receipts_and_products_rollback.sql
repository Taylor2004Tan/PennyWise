-- ============================================================================
-- Rollback for Migration 003 (ONLY run if reverting Phase 4A Step 3)
-- WARNING: Dropping receipts/receipt_files/products/receipt_items deletes any
--          data inserted into those tables after Migration 003.
--          Existing Phase 1-2 expenses, income, budgets, debts, goals, and
--          voice_batches are preserved (except rows with entry_source='receipt'
--          which would need to be reassigned to 'ai_parsed' first).
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS receipts_storage_delete_own ON storage.objects;
DROP POLICY IF EXISTS receipts_storage_update_own ON storage.objects;
DROP POLICY IF EXISTS receipts_storage_insert_own ON storage.objects;
DROP POLICY IF EXISTS receipts_storage_select_own ON storage.objects;
-- Only delete bucket if empty:
-- DELETE FROM storage.buckets WHERE id = 'receipts';

DROP TABLE IF EXISTS public.receipt_items;
DROP TABLE IF EXISTS public.receipt_files;
DROP TABLE IF EXISTS public.products;
DROP TABLE IF EXISTS public.receipts;
DROP TABLE IF EXISTS public.idempotency_keys;

DROP FUNCTION IF EXISTS public.prevent_payment_only_with_items();
DROP FUNCTION IF EXISTS public.enforce_itemized_receipt_for_items();
DROP FUNCTION IF EXISTS public.enforce_accessible_category();

DROP INDEX IF EXISTS public.idx_expenses_user_date_amount;
DROP INDEX IF EXISTS public.idx_expenses_user_payment_ref;
DROP INDEX IF EXISTS public.idx_expenses_user_fingerprint;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS uq_expenses_id_user;
ALTER TABLE public.expenses DROP COLUMN IF EXISTS payment_reference_id;
ALTER TABLE public.expenses DROP COLUMN IF EXISTS content_fingerprint;

-- Before restoring the stricter CHECK, ensure no rows have entry_source = 'receipt'
UPDATE public.expenses SET entry_source = 'ai_parsed' WHERE entry_source = 'receipt';
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_entry_source_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_entry_source_check
  CHECK (entry_source IN ('manual', 'voice', 'ai_parsed', 'import'));

COMMIT;
