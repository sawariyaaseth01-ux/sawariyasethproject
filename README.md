# S$TT — Sanwariya Seth Trust Wallets

Full-stack deployable web application with **React + Vite + Tailwind CSS** frontend, **Python FastAPI** backend, and **Supabase (PostgreSQL + Storage)**.

---

## Project Structure

- `supabase/schema.sql` — Complete PostgreSQL schema, RLS, Storage bucket (`sstw-uploads`), and initial seed data. Copy-paste directly into Supabase SQL Editor.
- `backend/` — Python FastAPI REST API (`app/main.py`, `app/auth.py`, `app/routers/*`, `Dockerfile`, `requirements.txt`, `.env.example`).
- `frontend/` — React + Vite + Tailwind CSS v3 frontend matching the S$TT UI (`src/components/ClientPortal.jsx`, `AdminPanel.jsx`, `AuthGate.jsx`, `Modals.jsx`).

---

## 1. Supabase Setup

1. Create a new project in [Supabase](https://supabase.com).
2. Open **SQL Editor** in your Supabase Dashboard.
3. Copy and paste the entire contents of `supabase/schema.sql` and click **Run**.
4. Go to **Project Settings → API** and copy:
   - **Project URL** (`SUPABASE_URL`)
   - **service_role** secret key (`SUPABASE_SERVICE_ROLE_KEY`)
   - **anon** public key (`SUPABASE_ANON_KEY`)

---

## 2. Backend Setup (Python FastAPI)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Edit backend\.env with your SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and JWT_SECRET_KEY
uvicorn app.main:app --reload --port 8000
```

API docs available at: `http://localhost:8000/docs`

---

## 3. Frontend Setup (React + Vite + Tailwind)

```powershell
cd frontend
npm install
copy .env.example .env
npm run dev
```

Open `http://localhost:5173`.

---

## 4. Initial Admin Login (Created by `supabase/schema.sql`)

- **Admin Login:**
  - Username: `admin`
  - Password: `Admin@123` (change after deploy)

> No demo clients or sample orders are seeded. Admin creates each new client in **8. ADD NEW CLIENT** with an initial `Username`, `Password`, and unique `4-Digit Number PIN`. On that client's first login, the backend verifies all three (`Username`, `Password`, and `4-Digit PIN`) and requires setting a personal Password + 4-Digit PIN; subsequent logins require only the 4-Digit PIN.

---

## 5. Production Deployment

### Option A: Separate Frontend (Vercel) + Backend (Render / Railway / Fly.io)
1. **Backend (Render / Railway)**:
   - Root Directory: `backend`
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Environment Variables: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_STORAGE_BUCKET=sstw-uploads`, `JWT_SECRET_KEY`, `CORS_ORIGINS=https://your-frontend-domain.vercel.app`
2. **Frontend (Vercel)**:
   - Root Directory: `frontend`
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Environment Variable: `VITE_API_BASE_URL=https://your-backend-domain.onrender.com`

### Option B: Single Container / Server
1. Build frontend: `cd frontend && npm run build`
2. Run backend: `cd backend && uvicorn app.main:app --host 0.0.0.0 --port 8000`
   FastAPI automatically serves `frontend/dist` for all non-API routes!
