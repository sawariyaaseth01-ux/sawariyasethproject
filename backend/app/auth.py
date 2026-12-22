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


class AmbiguousPin(Exception):
    """More than one activated client answers to this PIN.

    The PIN is allowed to be shared (the admin hands out 1234 to everyone),
    so it can no longer identify a client on its own. Raised instead of
    guessing, which would sign someone into another client's account.
    """


def find_client_by_pin(sb, pin: str) -> Optional[dict]:
    """Resolve a PIN-only login.

    An activated client wins over one still on their starter PIN, so that
    ``/client/pin-login`` can answer with the "use First-Time Login" message
    instead of "Invalid PIN". Without that ordering a shared starter PIN would
    shadow the activated client who owns it.

    PINs are no longer unique: the admin may give 1234 to everybody. When two
    activated clients share one, this raises AmbiguousPin rather than handing
    back whichever row came first, which would open the wrong account.
    """
    rows = sb.table("clients").select("*").execute().data or []
    pending_match = None
    activated_matches = []
    for row in rows:
        if not verify_secret(pin, row.get("pin_hash") or ""):
            continue
        if bool(row.get("first_login_completed", False)):
            activated_matches.append(row)
        elif pending_match is None:
            pending_match = row
    if len(activated_matches) > 1:
        raise AmbiguousPin()
    if activated_matches:
        return activated_matches[0]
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
