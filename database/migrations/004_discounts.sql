-- ============================================================================
-- Migration 004: PennyWise Phase 4B — Standalone Discounts & Cashback Table
-- Purely additive & transactional. Zero modification to existing Phase 1-4A rows.
-- Rules:
--   * Discounts are NOT income and NEVER auto-create an expense.
--   * Cashback is tracked strictly separately via benefit_type = 'cashback'.
--   * Unknown original_amount / net_paid_amount remain NULL (never fabricated).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.discounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expense_id UUID,
  receipt_id UUID,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  benefit_type TEXT NOT NULL DEFAULT 'discount' CHECK (
    benefit_type IN ('discount', 'cashback')
  ),
  discount_type TEXT NOT NULL DEFAULT 'fixed' CHECK (
    discount_type IN ('fixed', 'percentage', 'coupon', 'item_level', 'bill_level', 'promotional', 'cashback')
  ),
  original_amount NUMERIC(12, 2) CHECK (original_amount IS NULL OR original_amount > 0),
  discount_amount NUMERIC(12, 2) NOT NULL CHECK (discount_amount > 0),
  discount_percentage NUMERIC(5, 2) CHECK (
    discount_percentage IS NULL OR (discount_percentage >= 0 AND discount_percentage <= 100)
  ),
  net_paid_amount NUMERIC(12, 2) CHECK (net_paid_amount IS NULL OR net_paid_amount >= 0),
  merchant_name TEXT,
  description TEXT,
  discount_date DATE NOT NULL,
  association_status TEXT NOT NULL DEFAULT 'unlinked' CHECK (
    association_status IN ('linked', 'unlinked')
  ),
  entry_source TEXT NOT NULL DEFAULT 'manual' CHECK (
    entry_source IN ('manual', 'voice', 'receipt', 'import')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT fk_discounts_expense_owner FOREIGN KEY (expense_id, user_id)
    REFERENCES public.expenses (id, user_id)
    ON DELETE SET NULL (expense_id),
  CONSTRAINT fk_discounts_receipt_owner FOREIGN KEY (receipt_id, user_id)
    REFERENCES public.receipts (id, user_id)
    ON DELETE SET NULL (receipt_id),
  CONSTRAINT chk_discount_association_sync CHECK (
    (association_status = 'linked' AND (expense_id IS NOT NULL OR receipt_id IS NOT NULL))
    OR (association_status = 'unlinked' AND expense_id IS NULL AND receipt_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_discounts_user_date
  ON public.discounts (user_id, discount_date DESC);

CREATE INDEX IF NOT EXISTS idx_discounts_user_benefit
  ON public.discounts (user_id, benefit_type, discount_date DESC);

CREATE INDEX IF NOT EXISTS idx_discounts_user_unlinked
  ON public.discounts (user_id, association_status)
  WHERE association_status = 'unlinked';

DROP TRIGGER IF EXISTS trg_discounts_updated_at ON public.discounts;
CREATE TRIGGER trg_discounts_updated_at
  BEFORE UPDATE ON public.discounts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_discounts_check_category ON public.discounts;
CREATE TRIGGER trg_discounts_check_category
  BEFORE INSERT OR UPDATE OF category_id, user_id ON public.discounts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_accessible_category();

ALTER TABLE public.discounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS discounts_manage_own ON public.discounts;
CREATE POLICY discounts_manage_own ON public.discounts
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
    AND (
      receipt_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.receipts r
        WHERE r.id = receipt_id AND r.user_id = auth.uid()
      )
    )
  );

COMMIT;
