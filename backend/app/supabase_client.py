import uuid
from typing import Optional
from fastapi import HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool
from supabase import Client, create_client

from app.config import get_settings

_supabase_client: Optional[Client] = None


def get_supabase() -> Client:
    global _supabase_client
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_service_role_key:
        raise HTTPException(
            status_code=503,
            detail="Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in backend/.env",
        )
    if _supabase_client is None:
        _supabase_client = create_client(
            settings.supabase_url,
            settings.supabase_service_role_key,
        )
    return _supabase_client


async def upload_file_to_storage(
    file: UploadFile,
    folder: str,
) -> tuple[str, str]:
    """Uploads an UploadFile to Supabase Storage and returns (filename, public_url)."""
    settings = get_settings()
    sb = get_supabase()
    raw_bytes = await file.read()
    original_name = file.filename or "upload.png"
    ext = original_name.rsplit(".", 1)[-1] if "." in original_name else "png"
    storage_path = f"{folder}/{uuid.uuid4().hex}.{ext}"
    content_type = file.content_type or "image/png"

    def _put() -> str:
        sb.storage.from_(settings.supabase_storage_bucket).upload(
            path=storage_path,
            file=raw_bytes,
            file_options={"content-type": content_type, "upsert": "true"},
        )
        return sb.storage.from_(settings.supabase_storage_bucket).get_public_url(storage_path)

    try:
        # The Supabase client is synchronous. Called directly from this async
        # endpoint it held the event loop for the whole upload, so a single
        # phone photo froze every other request to the backend until it
        # finished -- the 30-40 second wait the admin was seeing, and much of
        # why the portal felt slow while anyone was uploading. In a worker
        # thread the loop keeps serving everyone else.
        public_url = await run_in_threadpool(_put)
        return original_name, public_url
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Storage upload failed: {exc}") from exc
