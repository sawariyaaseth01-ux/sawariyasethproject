from datetime import timedelta
import re
from fastapi import APIRouter, Depends, HTTPException, status

from app.auth import (
    AmbiguousPin,
    create_access_token,
    start_client_session,
    find_client_by_pin,
    get_current_client,
    get_current_user,
    hash_secret,
    verify_secret,
)
from app.schemas import (
    AdminLoginRequest,
    ClientChangePasswordRequest,
    ClientChangePinRequest,
    ClientCompleteFirstSetupRequest,
    ClientLoginRequest,
    ClientPinLoginRequest,
    ClientPinUnlockRequest,
)
from app.supabase_client import get_supabase
from app.utils import (
    mark_client_offline,
    run_parallel,
    mark_client_online,
    record_attendance,
    record_client_profile_change,
    serialize_client,
    ttl_invalidate,
)

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


@router.post("/client/login")
def client_login(body: ClientLoginRequest):
    sb = get_supabase()
    ident = body.username.strip()
    res = sb.table("clients").select("*").ilike("username", ident).limit(1).execute()
    if not res.data:
        res = sb.table("clients").select("*").ilike("code", ident).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid User ID, password, or PIN.")

    client = res.data[0]
    if client.get("status") == "Locked":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account locked by Admin. Contact helpline.")

    if not verify_secret(body.password, client["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid User ID, password, or PIN.")

    first_login = not bool(client.get("first_login_completed", False))
    pin_val = (body.pin or "").strip()

    if first_login:
        if pin_val:
            if not re.match(r"^\d{4}$", pin_val) or not verify_secret(pin_val, client["pin_hash"]):
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid 4-digit PIN.")
        client["must_change_password"] = True
    elif pin_val:
        if not verify_secret(pin_val, client["pin_hash"]):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid 4-digit PIN.")

    src = (body.source or "Web Portal").strip() or "Web Portal"
    if not first_login:
        mark_client_online(client, src)
    # The attendance row and the session write touch different tables and
    # neither reads the other, so they went one after the other for no
    # reason. Overlapping them takes a whole round trip off every login,
    # which is most of what the person is waiting for.
    event = (
        f"Entered through User ID and Password (First-Time Login • {src})"
        if first_login
        else f"Entered through User ID and Password ({src})"
    )
    logged = run_parallel({
        "attendance": lambda: record_attendance(sb, client, event),
        "sid": lambda: start_client_session(sb, client),
    })
    token = create_access_token(
        {
            "sub": client["id"],
            "code": client["code"],
            "username": client["username"],
            "role": "client",
            "sid": logged["sid"],
        },
        expires_delta=timedelta(days=30),
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "role": "client",
        "client": serialize_client(client),
    }


@router.post("/client/pin-login")
def client_pin_login(body: ClientPinLoginRequest):
    sb = get_supabase()
    try:
        client = find_client_by_pin(sb, body.pin.strip())
    except AmbiguousPin:
        # PINs may be shared now, so this one no longer says who is logging
        # in. Ask for the username and password rather than guess.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "More than one account uses this PIN, so it cannot identify you on its own. "
                "Please sign in with your Username and Password."
            ),
        )
    if not client:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid 4-digit PIN.")

    if client.get("status") == "Locked":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account locked by Admin. Contact helpline.")

    if not bool(client.get("first_login_completed", False)):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="First-time login requires Username, Password, and 4-Digit PIN. Please use First-Time Login.",
        )

    src = (body.source or "Web Portal").strip() or "Web Portal"
    mark_client_online(client, src)
    # Three writes, one after another, became two running together: the
    # failed-attempt counter rides along on the session update, since both
    # set columns on this same client row.
    logged = run_parallel({
        "attendance": lambda: record_attendance(sb, client, f"Entered through PIN ({src})"),
        "sid": lambda: start_client_session(sb, client, {"failed_pin_attempts": 0}),
    })
    token = create_access_token(
        {
            "sub": client["id"],
            "code": client["code"],
            "username": client["username"],
            "role": "client",
            "sid": logged["sid"],
        },
        expires_delta=timedelta(days=30),
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "role": "client",
        "client": serialize_client(client),
    }


@router.post("/client/complete-first-setup")
def complete_first_setup(body: ClientCompleteFirstSetupRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    if not verify_secret(body.old_password, client.get("password_hash") or ""):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Old password is incorrect.",
        )
    old_pin = body.old_pin.strip()
    if not verify_secret(old_pin, client.get("pin_hash") or ""):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Old 4-digit PIN is incorrect.",
        )
    new_pin = body.new_pin.strip()
    if new_pin == old_pin or verify_secret(new_pin, client.get("pin_hash") or ""):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please choose a new 4-digit PIN different from your initial PIN.",
        )
    updated = sb.table("clients").update({
        "password_hash": hash_secret(body.new_password),
        "pin_hash": hash_secret(new_pin),
        "first_login_completed": True,
        "must_change_password": False,
        "failed_pin_attempts": 0,
    }).eq("id", client["id"]).execute().data[0]
    ttl_invalidate(f"auth_client:{client['id']}")
    record_attendance(sb, updated, "Completed First-Login Setup")
    record_client_profile_change(
        sb, updated, "First-Login Setup", "Initial Password & PIN", "Updated Password & 4-Digit PIN", "Client"
    )
    mark_client_online(updated, "Web Portal")
    return {"client": serialize_client(updated)}


@router.post("/client/logout")
def client_logout(client: dict = Depends(get_current_client)):
    sb = get_supabase()
    mark_client_offline(client["id"])
    record_attendance(sb, client, "Exited / Signed Out")
    return {"ok": True}


@router.post("/client/pin-lock")
def client_pin_lock(body: dict | None = None, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    src = ((body or {}).get("source") or "Web Portal").strip() or "Web Portal"
    reason = ((body or {}).get("reason") or "").strip()
    mark_client_offline(client["id"])
    label = f"Exited / Locked via PIN Screen ({src}{' • ' + reason if reason else ''})"
    record_attendance(sb, client, label)
    return {"ok": True}


@router.post("/client/pin-unlock")
def client_pin_unlock(body: ClientPinUnlockRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    if verify_secret(body.pin, client["pin_hash"]):
        src = (body.source or "Web Portal").strip() or "Web Portal"
        sb.table("clients").update({"failed_pin_attempts": 0}).eq("id", client["id"]).execute()
        record_attendance(sb, client, f"Entered through PIN ({src})")
        mark_client_online(client, src)
        return {"unlocked": True, "client": serialize_client(client)}

    attempts = int(client.get("failed_pin_attempts") or 0) + 1
    if attempts >= 5:
        sb.table("clients").update({"failed_pin_attempts": 0}).eq("id", client["id"]).execute()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="5 failed PIN attempts! Cached session cleared. Please login again.",
        )

    sb.table("clients").update({"failed_pin_attempts": attempts}).eq("id", client["id"]).execute()
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=f"Incorrect 4-Digit PIN ({attempts}/5 attempts).",
    )


@router.post("/client/change-password")
def client_change_password(body: ClientChangePasswordRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    sb.table("clients").update({
        "password_hash": hash_secret(body.new_password),
        "must_change_password": False,
    }).eq("id", client["id"]).execute()
    ttl_invalidate(f"auth_client:{client['id']}")
    record_client_profile_change(sb, client, "Password", "••••••", "Updated", "Client")
    return {"message": "Password updated successfully."}


@router.post("/client/change-pin")
def client_change_pin(body: ClientChangePinRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    if client.get("pin_hash") and body.current_pin is not None:
        if not verify_secret(body.current_pin.strip(), client["pin_hash"]):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current PIN is incorrect.")

    sb.table("clients").update({
        "pin_hash": hash_secret(body.new_pin.strip()),
        "failed_pin_attempts": 0,
    }).eq("id", client["id"]).execute()
    ttl_invalidate(f"auth_client:{client['id']}")
    record_client_profile_change(sb, client, "4-Digit PIN", "••••", "Updated", "Client")
    return {"message": "4-Digit PIN updated successfully."}


@router.post("/admin/login")
def admin_login(body: AdminLoginRequest):
    sb = get_supabase()
    res = sb.table("admins").select("*").ilike("username", body.username.strip()).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin credentials.")

    admin = res.data[0]
    if not verify_secret(body.password, admin["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin credentials.")

    token = create_access_token({
        "sub": admin["id"],
        "username": admin["username"],
        "role": "admin",
    })
    return {
        "access_token": token,
        "token_type": "bearer",
        "role": "admin",
        "admin": {
            "id": admin["id"],
            "username": admin["username"],
            "fullName": admin.get("full_name") or "S$TT Master Admin",
        },
    }


@router.get("/me")
def get_me(user: dict = Depends(get_current_user)):
    sb = get_supabase()
    if user.get("role") == "admin":
        res = sb.table("admins").select("id,username,full_name").eq("id", user["sub"]).limit(1).execute()
        if not res.data:
            raise HTTPException(status_code=401, detail="Admin not found.")
        a = res.data[0]
        return {"role": "admin", "admin": {"id": a["id"], "username": a["username"], "fullName": a["full_name"]}}
    res = sb.table("clients").select("*").eq("id", user["sub"]).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=401, detail="Client not found.")
    return {"role": "client", "client": serialize_client(res.data[0])}
