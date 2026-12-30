# PennyWise — Local Setup Guide

## 1. Supabase Database Setup

1. Open your Supabase project (`pennywise`) dashboard.
2. Go to **SQL Editor → New query**.
3. Paste and run the full contents of [`database/schema.sql`](../database/schema.sql).
4. In a new query, paste and run the full contents of [`database/seed.sql`](../database/seed.sql) (this seeds the 14 expense + 6 income categories with zero fake personal data).
5. Verify in **Table Editor** that all 8 tables exist and `categories` has 20 rows (14 expense, 6 income).

## 2. Environment Variables

### Backend (`backend/.env`)
Copy `backend/.env.example` to `backend/.env` and fill in:
- `DATABASE_URL`: Supabase **Connect → Session pooler (port 5432)** URI, changing the prefix to `postgresql+psycopg://` (the backend also auto-normalizes `postgresql://` and enforces `sslmode=require`). Replace `[YOUR-PASSWORD]` with your URL-encoded DB password.
- `SUPABASE_URL`: `https://<PROJECT-REF>.supabase.co`
- `CORS_ORIGINS`: `http://localhost:5173,http://127.0.0.1:5173`

### Frontend (`frontend/.env`)
Copy `frontend/.env.example` to `frontend/.env` and fill in:
- `VITE_API_URL`: `http://localhost:8000/api/v1`
- `VITE_SUPABASE_URL`: `https://<PROJECT-REF>.supabase.co`
- `VITE_SUPABASE_ANON_KEY`: Your Supabase **Publishable / anon** key (never a secret/service_role key).

## 3. Running Locally (Windows PowerShell)

### Terminal 1 — FastAPI Backend
```powershell
cd PennyWise\backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 8000
```
- API Docs (Swagger UI): http://localhost:8000/docs
- Health Check: http://localhost:8000/health

### Terminal 2 — React PWA Frontend
```powershell
cd PennyWise\frontend
npm run dev
```
- App URL: http://localhost:5173

## 4. Running Backend Tests

```powershell
cd PennyWise\backend
.\.venv\Scripts\python.exe -m pytest -v
```
Tests run against an isolated in-memory SQLite database so they never touch your real Supabase data.
