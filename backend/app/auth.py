from datetime import datetime, timedelta, timezone
from typing import Optional
import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import get_settings
from app.supabase_client import get_supabase
from app.utils import ttl_get, ttl_set

bearer_scheme = HTTPBearer(auto_error=False)


def hash_secret(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_secret(plain: str, hashed: str) -> bool:
    if not plain or not hashed:
        return False
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def ensure_pin_unique(sb, pin: str, exclude_client_id: Optional[str] = None) -> None:
    """Reject a PIN that an ACTIVATED client is already using.

    Only clients who have completed first-time setup are considered. The initial
    PIN an admin hands out is never able to resolve a PIN-only login (see
    ``find_client_by_pin`` and the guard in ``/client/pin-login``), so the same
    starter PIN may be given to any number of pending clients without ambiguity.
    """
    rows = sb.table("clients").select("id,pin_hash,first_login_completed").execute().data or []
    for row in rows:
        if exclude_client_id and row.get("id") == exclude_client_id:
            continue
        if not bool(row.get("first_login_completed", False)):
            continue
        if verify_secret(pin, row.get("pin_hash") or ""):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This 4-digit PIN is already in use by an activated client. Please choose a different PIN.",
            )


def find_client_by_pin(sb, pin: str) -> Optional[dict]:
    """Resolve a PIN-only login.

    An activated client always wins. A client still on their starter PIN is only
    returned when nothing else matches, so that ``/client/pin-login`` can still
    answer with the "use First-Time Login" message instead of "Invalid PIN".
    Without this ordering, a shared starter PIN would shadow the activated
    client who legitimately owns that PIN.
    """
    rows = sb.table("clients").select("*").execute().data or []
    pending_match = None
    for row in rows:
        if not verify_secret(pin, row.get("pin_hash") or ""):
            continue
        if bool(row.get("first_login_completed", False)):
            return row
        if pending_match is None:
            pending_match = row
    return pending_match


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    settings = get_settings()
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.jwt_expire_minutes)
    )
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict:
    settings = get_settings()
    try:
        return jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired. Please login again.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication token.")


def get_current_user(credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme)) -> dict:
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    return decode_access_token(credentials.credentials)


def get_current_client(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") != "client":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Client access required.")
    cache_key = f"auth_client:{user['sub']}"
    client = ttl_get(cache_key)
    if client is None:
        sb = get_supabase()
        res = sb.table("clients").select("*").eq("id", user["sub"]).limit(1).execute()
        if not res.data:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Client account not found.")
        client = res.data[0]
        ttl_set(cache_key, client, 5.0)
    if client.get("status") == "Locked":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account locked by Admin. Contact helpline.")
    return client


def get_current_admin(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required.")
    cache_key = f"auth_admin:{user['sub']}"
    admin = ttl_get(cache_key)
    if admin is None:
        sb = get_supabase()
        res = sb.table("admins").select("*").eq("id", user["sub"]).limit(1).execute()
        if not res.data:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Admin account not found.")
        admin = res.data[0]
        ttl_set(cache_key, admin, 30.0)
    return admin
