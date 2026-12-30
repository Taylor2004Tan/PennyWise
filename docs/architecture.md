# PennyWise — Architecture Overview

## High-Level Design

PennyWise uses a clean three-tier architecture designed for personal finance accuracy, mobile-first PWA usability, and easy extension in Phase 2 (AI voice expense parsing & habit coaching).

```text
React + TypeScript + Vite PWA (Vercel)
        │  REST JSON + Supabase Bearer JWT
        ▼
FastAPI + Pydantic v2 + SQLAlchemy 2.x (Render)
        │  psycopg v3 (Session Pooler, SSL)
        ▼
Supabase PostgreSQL + Auth + Row Level Security (RLS)
```

## Database Design (8 Normalized Tables)

1. **`users`** — 1:1 profile linked to `auth.users(id)` (`opening_balance`, `default_monthly_salary`, `salary_day`, `theme`, `currency='INR'`, `timezone='Asia/Kolkata'`).
2. **`categories`** — 14 system expense categories + 6 system income categories (`is_system = TRUE`, `user_id IS NULL`), plus optional per-user custom categories.
3. **`income`** — All income records with duplicate-safe recurring monthly salary tracking via unique partial index `(user_id, recurring_group_id, recurrence_month)`.
4. **`expenses`** — Expense records with `category_id`, `subcategory`, user-overridable `classification` (`essential_need`, `non_essential_need`, `want`), `payment_method`, separate `transaction_date` vs UTC `created_at`, and `entry_source` (`manual` now; `voice`, `ai_parsed`, `import` ready for Phase 2).
5. **`budgets`** — Overall monthly spending budget (`category_id IS NULL`) and category-specific budgets normalized to the 1st of each calendar month.
6. **`debts`** — Outstanding debts with initial/current balance, optional interest rate, and optional due date.
7. **`debt_payments`** — Separate repayment records atomically decreasing `debts.current_balance` without double-counting as regular expenses.
8. **`savings_goals`** — Target amount, current saved amount, target date, and progress tracking.

## Financial Accounting Rules

- **Precision:** PostgreSQL `NUMERIC(12, 2)` and Python `Decimal` everywhere (`ROUND_HALF_UP`). Floating-point types are never used for monetary arithmetic.
- **Available Balance (all-time cash):** `opening_balance + sum(all income) - sum(all expenses) - sum(all debt_payments)`.
- **Monthly Surplus (selected month):** `month_income - month_expenses`.
- **Remaining Monthly Budget:** `monthly_budget - month_expenses` (income and debt repayments are excluded).
- **Budget Utilization:** `(month_expenses / monthly_budget) × 100` (returns `0.00` safely when budget is `0`).
- **Dates & Timezones:** Transaction dates are stored as `DATE` (no timezone shift). Audit timestamps (`created_at`, `updated_at`) are stored in UTC (`TIMESTAMPTZ`) and rendered in `Asia/Kolkata`.

## Security

- Supabase **Row Level Security (RLS)** is enabled on every table (`auth.uid() = user_id`, or `auth.uid() = id` on `users`).
- FastAPI verifies Supabase JWTs via public **JWKS** (`ES256`/`RS256`) with optional legacy `HS256` fallback and enforces `user_id` ownership filtering on every query.
- Secret / `service_role` keys and DB passwords never enter frontend code or git history.
