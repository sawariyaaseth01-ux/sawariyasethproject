from contextlib import asynccontextmanager
from pathlib import Path
import threading
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app import events as change_events
from app.config import get_settings
from app.routers import admin, auth, client, events, public, push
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
    title="S$TT — Sanwariya Seth Trust Trade API",
    version="1.0.0",
    description="Python FastAPI + Supabase backend for S$TT Client Portal, Mobile App & Web Admin Panel.",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=500)


# Which slice of the data a write path touches, so a browser can re-fetch that
# much instead of its whole bootstrap. Order of the checks matters: the
# order-level conversations live on the order row itself, so a path such as
# /api/admin/domestic-transfers/DT-1/chat is an orders change, not a helpline
# chat one, and the two helpline paths are therefore matched first.
HELPLINE_CHAT_PATHS = ("/api/client/chat",)
HELPLINE_CHAT_PREFIXES = ("/api/admin/chats/",)
ORDER_PATH_MARKERS = ("/buy-orders", "/sell-orders", "/domestic-transfers")


def topic_for_path(path: str) -> str:
    """The narrowest topic that covers a write to ``path``.

    Anything unrecognised is ``everything``, which is what every write used to
    cost, so an endpoint added later is never left stale -- only as wasteful
    as the old code was for all of them.
    """
    if path in HELPLINE_CHAT_PATHS or path.startswith(HELPLINE_CHAT_PREFIXES):
        return "chat"
    if any(marker in path for marker in ORDER_PATH_MARKERS):
        return "orders"
    return change_events.TOPIC_EVERYTHING


class ChangeAnnouncer:
    """Record a change after any successful write to the API.

    Doing this in one place means a newly added endpoint is covered
    automatically and cannot forget to notify.

    The topic is worked out from the path. Whose data changed cannot be, so an
    endpoint that knows says it, by setting ``request.state.change_client_id``
    on the way through; the dictionary behind that lives in the ASGI scope,
    which is why it is seeded below before the request is handled. Saying
    nothing means everyone's, which is the old behaviour.

    This is written as plain ASGI middleware rather than with
    ``@app.middleware("http")`` on purpose. That decorator wraps every request
    in ``BaseHTTPMiddleware``, whose per-request task group gets in the way of
    a long-lived streaming response and of noticing that the browser has gone
    away -- exactly what the Server-Sent Events endpoint depends on.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        watched = (
            scope.get("method") in ("POST", "PUT", "PATCH", "DELETE")
            and path.startswith("/api/")
            and not path.startswith("/api/events")
        )
        if not watched:
            await self.app(scope, receive, send)
            return

        status_code = 500
        # Starlette's request.state reads this same dictionary, so anything the
        # endpoint sets on it is readable here once the request is done.
        state = scope.setdefault("state", {})

        async def send_wrapper(message):
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
            await send(message)

        await self.app(scope, receive, send_wrapper)
        if status_code < 400:
            # An endpoint that reaches past its own slice says so, because the
            # path cannot show it. Placing or cancelling a USDT order moves a
            # token in the admin's pool, for instance, so the narrow "orders"
            # refresh would leave Saved Tokens a half-minute out of date.
            change_events.bump(
                topic=state.get("change_topic") or topic_for_path(path),
                client_id=state.get("change_client_id"),
            )


app.add_middleware(ChangeAnnouncer)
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
app.include_router(events.router)
app.include_router(push.router)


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
