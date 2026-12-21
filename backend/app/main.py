from contextlib import asynccontextmanager
from pathlib import Path
import threading
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.routers import admin, auth, client, public
from app.utils import run_weekly_sunday_purge_if_due

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    stop_event = threading.Event()

    def _weekly_purge_loop():
        # Run immediately on boot, then re-check every 10 minutes so Sunday 00:00 IST purge runs automatically.
        while not stop_event.is_set():
            try:
                run_weekly_sunday_purge_if_due()
            except Exception:
                pass
            stop_event.wait(600)

    worker = threading.Thread(target=_weekly_purge_loop, daemon=True, name="weekly-sunday-purge")
    worker.start()
    try:
        yield
    finally:
        stop_event.set()


app = FastAPI(
    title="S$TT — Sanwariya Seth Trust Wallets API",
    version="1.0.0",
    description="Python FastAPI + Supabase backend for S$TT Client Portal, Mobile App & Web Admin Panel.",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(public.router)
app.include_router(client.router)
app.include_router(admin.router)


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "sstw-backend"}


# Serve built React frontend in single-service deployments if frontend/dist exists
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if FRONTEND_DIST.exists() and (FRONTEND_DIST / "index.html").exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        target = FRONTEND_DIST / full_path
        if full_path and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
else:
    @app.get("/")
    def root():
        return {"status": "ok", "service": "sstw-backend", "health": "/api/health"}
