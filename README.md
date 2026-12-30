# PennyWise — Personal Finance Assistant

**Your money. Your habits. Your control.**

PennyWise is a mobile-first, responsive **Progressive Web Application (PWA)** for personal finance management in **Indian Rupees (INR ₹)** (`Asia/Kolkata`). Phase 1 delivers the full, database-backed financial foundation ready for Phase 2 AI voice-expense integration.

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Lucide React, Recharts, `vite-plugin-pwa`
- **Backend:** Python 3.13, FastAPI, Pydantic v2, SQLAlchemy 2.x, `psycopg` v3, PyJWT (JWKS)
- **Database & Auth:** Supabase PostgreSQL + Supabase Auth + Row Level Security (RLS)

## Project Structure

```text
PennyWise/
├── frontend/          # React + TypeScript + Vite PWA
├── backend/           # FastAPI REST API + pytest suite
├── database/          # schema.sql, migrations/, seed.sql
├── docs/              # architecture.md, setup.md
└── README.md
```

## Quick Start

See [`docs/setup.md`](docs/setup.md) for full Supabase, environment variable, and run instructions.

1. Run `database/schema.sql` then `database/seed.sql` in Supabase **SQL Editor**.
2. Create `backend/.env` and `frontend/.env` from their `.env.example` templates.
3. Start backend: `cd backend && .\.venv\Scripts\Activate.ps1 && uvicorn app.main:app --reload --port 8000`
4. Start frontend: `cd frontend && npm run dev`
5. Open `http://localhost:5173` and create your account.

## Phase 1 Feature Status

- [x] Mobile-first PWA shell (bottom nav + desktop sidebar, dark mode default + light toggle)
- [x] Supabase Auth (sign up, sign in, sign out) + JWKS JWT verification
- [x] Dashboard with real DB aggregates (income, expenses, surplus, available balance, budget utilization, category pie, daily bar, needs/wants breakdown, recent transactions)
- [x] Income management with duplicate-safe recurring monthly salary generation
- [x] Expense entry (14 categories, subcategories, editable Essential/Non-essential/Want classification, 6 payment methods, `entry_source` ready for Phase 2)
- [x] Unified transaction history with search, multi-filters, sorting, pagination, edit, and delete confirmation
- [x] Overall & per-category monthly budgets with progress bars and exceeded alerts
- [x] Debts & repayments (separate from expenses) + savings goals foundation
- [x] PostgreSQL schema with `UUID`, `NUMERIC(12,2)`, UTC timestamps, and RLS policies
- [x] Backend pytest suite covering CRUD, math precision, recurring dedup, debt accounting, filters, auth, and user isolation
- [ ] Phase 2 (pending): AI voice expense entry, automated spending insights, debt payoff optimizer
