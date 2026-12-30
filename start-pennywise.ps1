# One-click local launcher for PennyWise (Backend + Frontend)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting PennyWise FastAPI backend on http://localhost:8000 ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\backend'; .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000"

Write-Host "Starting PennyWise React PWA frontend on http://localhost:5173 ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\frontend'; npm run dev"

Write-Host "Both servers launched! Open http://localhost:5173 in your browser." -ForegroundColor Yellow
