from datetime import datetime, timedelta, timezone
from typing import Optional
import uuid
import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import get_settings
from app.supabase_client import get_supabase
from app.utils import ttl_get, ttl_invalidate, ttl_set

# Signing in is stateless: the token carries who you are and the server
# keeps no record of it, so every login minted another working token and
# one account could be open on any number of phones at once, none of them
# able to turn the others off. A client login now stamps a fresh session
# id on the client's row and into the token, and a token whose id is not
# the one on the row is refused. Newest login wins.
SESSION_DISPLACED_DETAIL = (
    "Signed out because this account was signed in on another device. "
    "Please sign in again to continue here."
)

_CLIENT_SESSION_COLUMN_MISSING = False


def start_client_session(sb, client: dict, extra: dict | None = None) -> str:
    """Make this login the client's only live session.

    Returns the id to put in the token. Until the column exists on the
    live database this writes nothing and returns an id that nothing
    checks, so the rule is simply not in force yet: deploying the code
    ahead of the migration leaves logins working rather than failing
    every one of them, and the rule starts the moment the column lands.

    `extra` carries any other column this same login wants to set, so a
    caller does not pay for a second round trip to the database to write
    one more field on the row this one is already updating. It is still
    written when the session column is missing, since it has nothing to
    do with the session rule.
    """
    global _CLIENT_SESSION_COLUMN_MISSING
    sid = uuid.uuid4().hex
    if _CLIENT_SESSION_COLUMN_MISSING:
        if extra:
            sb.table("clients").update(dict(extra)).eq("id", client["id"]).execute()
        return sid
    try:
        sb.table("clients").update({**(extra or {}), "active_session_id": sid}).eq("id", client["id"]).execute()
    except Exception as exc:
        msg = str(exc).lower()
        if "active_session_id" in msg or "pgrst204" in msg or "pgrst205" in msg:
            _CLIENT_SESSION_COLUMN_MISSING = True
            if extra:
                sb.table("clients").update(dict(extra)).eq("id", client["id"]).execute()
            return sid
        raise
    client["active_session_id"] = sid
    # get_current_client holds the row for five seconds. Without this the
    # phone being displaced would keep working for those five seconds.
    ttl_invalidate(f"auth_client:{client['id']}")
    return sid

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
    # An empty value means this client has not signed in since the column
    # was added, so their existing token is left alone rather than thrown
    # out by the deployment. The first sign-in after that sets the id and
    # every other device drops away.
    active_session = client.get("active_session_id") or ""
    if active_session and user.get("sid") != active_session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=SESSION_DISPLACED_DETAIL,
        )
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
