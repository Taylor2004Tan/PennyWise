-- ============================================================================
-- PennyWise — Phase 1 PostgreSQL Schema (Supabase)
-- Currency: INR (NUMERIC(12,2) — never floating point)
-- Timezone: UTC timestamps (TIMESTAMPTZ), separate DATE columns for transactions
-- Security: Row Level Security (RLS) enabled on all tables
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Helper trigger function for automatic updated_at timestamps (UTC)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = timezone('utc', now());
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. USERS (1:1 profile linked to Supabase auth.users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  default_monthly_salary NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (default_monthly_salary >= 0),
  salary_day SMALLINT CHECK (salary_day BETWEEN 1 AND 31),
  theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Automatically provision public.users profile when a user signs up via Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.users (id, email, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 2. CATEGORIES (system defaults + optional user custom categories)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  default_classification TEXT CHECK (
    default_classification IS NULL
    OR default_classification IN ('essential_need', 'non_essential_need', 'want')
  ),
  icon TEXT NOT NULL DEFAULT 'circle',
  color TEXT NOT NULL DEFAULT '#64748b',
  subcategories TEXT[] NOT NULL DEFAULT '{}',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT chk_system_category_owner CHECK (
    (is_system = TRUE AND user_id IS NULL)
    OR (is_system = FALSE AND user_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_system_name
  ON public.categories (type, lower(name))
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_user_name
  ON public.categories (user_id, type, lower(name))
  WHERE user_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. INCOME (supports duplicate-safe recurring monthly salary)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.income (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (char_length(trim(source)) > 0),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  received_date DATE NOT NULL,
  notes TEXT,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  recurrence_day SMALLINT CHECK (recurrence_day IS NULL OR recurrence_day BETWEEN 1 AND 31),
  recurring_group_id UUID,
  recurrence_month CHAR(7) CHECK (
    recurrence_month IS NULL OR recurrence_month ~ '^\d{4}-(0[1-9]|1[0-2])$'
  ),
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- Prevents duplicate recurring monthly salary generation for the same user & month
CREATE UNIQUE INDEX IF NOT EXISTS uq_income_recurring_month
  ON public.income (user_id, recurring_group_id, recurrence_month)
  WHERE recurring_group_id IS NOT NULL AND recurrence_month IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_income_user_date
  ON public.income (user_id, received_date DESC);

DROP TRIGGER IF EXISTS trg_income_updated_at ON public.income;
CREATE TRIGGER trg_income_updated_at
  BEFORE UPDATE ON public.income
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. EXPENSES (supports Phase 2 entry_source: voice, ai_parsed, import)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL CHECK (char_length(trim(description)) > 0),
  subcategory TEXT,
  classification TEXT NOT NULL CHECK (
    classification IN ('essential_need', 'non_essential_need', 'want')
  ),
  transaction_date DATE NOT NULL,
  payment_method TEXT NOT NULL CHECK (
    payment_method IN ('cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'other')
  ),
  notes TEXT,
  entry_source TEXT NOT NULL DEFAULT 'manual' CHECK (
    entry_source IN ('manual', 'voice', 'ai_parsed', 'import')
  ),
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_expenses_user_date
  ON public.expenses (user_id, transaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_user_category
  ON public.expenses (user_id, category_id);
CREATE INDEX IF NOT EXISTS idx_expenses_user_classification
  ON public.expenses (user_id, classification);

DROP TRIGGER IF EXISTS trg_expenses_updated_at ON public.expenses;
CREATE TRIGGER trg_expenses_updated_at
  BEFORE UPDATE ON public.expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. BUDGETS (category_id IS NULL => overall monthly spending budget)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE CASCADE,
  month DATE NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_budgets_overall_month
  ON public.budgets (user_id, month)
  WHERE category_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_budgets_category_month
  ON public.budgets (user_id, month, category_id)
  WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_budgets_user_month
  ON public.budgets (user_id, month);

DROP TRIGGER IF EXISTS trg_budgets_updated_at ON public.budgets;
CREATE TRIGGER trg_budgets_updated_at
  BEFORE UPDATE ON public.budgets
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. DEBTS (tracked separately from regular expenses)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.debts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  lender TEXT,
  initial_balance NUMERIC(12, 2) NOT NULL CHECK (initial_balance > 0),
  current_balance NUMERIC(12, 2) NOT NULL CHECK (current_balance >= 0),
  interest_rate NUMERIC(5, 2) CHECK (
    interest_rate IS NULL OR (interest_rate >= 0 AND interest_rate <= 100)
  ),
  due_date DATE,
  notes TEXT,
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_debts_user
  ON public.debts (user_id);

DROP TRIGGER IF EXISTS trg_debts_updated_at ON public.debts;
CREATE TRIGGER trg_debts_updated_at
  BEFORE UPDATE ON public.debts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. DEBT PAYMENTS (never double-counted as regular expense)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.debt_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  debt_id UUID NOT NULL REFERENCES public.debts(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'upi' CHECK (
    payment_method IN ('cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'other')
  ),
  notes TEXT,
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_debt_payments_debt_date
  ON public.debt_payments (debt_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_debt_payments_user_date
  ON public.debt_payments (user_id, payment_date DESC);

-- ----------------------------------------------------------------------------
-- 8. SAVINGS GOALS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.savings_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  target_amount NUMERIC(12, 2) NOT NULL CHECK (target_amount > 0),
  current_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (current_amount >= 0),
  target_date DATE,
  notes TEXT,
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_savings_goals_user
  ON public.savings_goals (user_id);

DROP TRIGGER IF EXISTS trg_savings_goals_updated_at ON public.savings_goals;
CREATE TRIGGER trg_savings_goals_updated_at
  BEFORE UPDATE ON public.savings_goals
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) — Strict owner-only access on every table
-- ============================================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.income ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_goals ENABLE ROW LEVEL SECURITY;

-- users policies
DROP POLICY IF EXISTS users_select_own ON public.users;
CREATE POLICY users_select_own ON public.users
  FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS users_insert_own ON public.users;
CREATE POLICY users_insert_own ON public.users
  FOR INSERT WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS users_update_own ON public.users;
CREATE POLICY users_update_own ON public.users
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS users_delete_own ON public.users;
CREATE POLICY users_delete_own ON public.users
  FOR DELETE USING (auth.uid() = id);

-- categories policies (system categories readable by all authenticated users)
DROP POLICY IF EXISTS categories_select ON public.categories;
CREATE POLICY categories_select ON public.categories
  FOR SELECT USING (
    (is_system = TRUE AND user_id IS NULL) OR auth.uid() = user_id
  );

DROP POLICY IF EXISTS categories_insert_own ON public.categories;
CREATE POLICY categories_insert_own ON public.categories
  FOR INSERT WITH CHECK (is_system = FALSE AND auth.uid() = user_id);

DROP POLICY IF EXISTS categories_update_own ON public.categories;
CREATE POLICY categories_update_own ON public.categories
  FOR UPDATE USING (is_system = FALSE AND auth.uid() = user_id)
  WITH CHECK (is_system = FALSE AND auth.uid() = user_id);

DROP POLICY IF EXISTS categories_delete_own ON public.categories;
CREATE POLICY categories_delete_own ON public.categories
  FOR DELETE USING (is_system = FALSE AND auth.uid() = user_id);

-- income policies
DROP POLICY IF EXISTS income_manage_own ON public.income;
CREATE POLICY income_manage_own ON public.income
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- expenses policies
DROP POLICY IF EXISTS expenses_manage_own ON public.expenses;
CREATE POLICY expenses_manage_own ON public.expenses
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- budgets policies
DROP POLICY IF EXISTS budgets_manage_own ON public.budgets;
CREATE POLICY budgets_manage_own ON public.budgets
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- debts policies
DROP POLICY IF EXISTS debts_manage_own ON public.debts;
CREATE POLICY debts_manage_own ON public.debts
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- debt_payments policies (verify both user_id and parent debt ownership)
DROP POLICY IF EXISTS debt_payments_select_own ON public.debt_payments;
CREATE POLICY debt_payments_select_own ON public.debt_payments
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS debt_payments_insert_own ON public.debt_payments;
CREATE POLICY debt_payments_insert_own ON public.debt_payments
  FOR INSERT WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.debts d
      WHERE d.id = debt_id AND d.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS debt_payments_update_own ON public.debt_payments;
CREATE POLICY debt_payments_update_own ON public.debt_payments
  FOR UPDATE USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.debts d
      WHERE d.id = debt_id AND d.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS debt_payments_delete_own ON public.debt_payments;
CREATE POLICY debt_payments_delete_own ON public.debt_payments
  FOR DELETE USING (auth.uid() = user_id);

-- savings_goals policies
DROP POLICY IF EXISTS savings_goals_manage_own ON public.savings_goals;
CREATE POLICY savings_goals_manage_own ON public.savings_goals
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
