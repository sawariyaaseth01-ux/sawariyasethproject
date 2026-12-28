"""Web Push: the bell notification, delivered to a device that is not looking.

The bell and its chime only reach somebody with the app open on screen. This
sends the same notification to the device itself, so a client or the admin
sees it on a locked phone and hears their own notification tone.

Three rules hold this module together.

1. It is never required. If the VAPID keys are unset, if the table is
   missing, if a browser's push service is down, the app carries on exactly
   as it does today. The bell is the source of truth; this is a courtesy
   copy.

2. It never delays an order. Sending to several devices means several HTTPS
   round trips to Google's and Mozilla's push services, which can take
   seconds. That happens on a background thread after the notification row
   is already written, so the client's tap returns at the same speed as
   before.

3. A dead subscription deletes itself. When a browser is uninstalled or its
   permission revoked, the push service answers 404 or 410 once and then
   forever. Those two codes mean the row is rubbish, so it goes.
"""

from __future__ import annotations

import json
import threading
from concurrent.futures import ThreadPoolExecutor

from app.config import get_settings

# Not every deployment has the dependency yet: the app must still import.
try:
    from pywebpush import WebPushException, webpush

    _PYWEBPUSH_AVAILABLE = True
except Exception:  # pragma: no cover - only when the wheel is absent
    webpush = None
    WebPushException = Exception
    _PYWEBPUSH_AVAILABLE = False


_SUBS_LOCK = threading.Lock()
_SUBS_FALLBACK: list[dict] = []
_SUBS_TABLE_DISABLED = False

# Two workers is plenty: one admin and a dozen clients, and a push is mostly
# waiting on the network rather than using any CPU.
_SENDER = ThreadPoolExecutor(max_workers=2, thread_name_prefix="push")

# How long a notification stays worth delivering. A rate alert that arrives
# six hours late is noise, so the push service is told to drop it instead.
_TTL_SECONDS = 1800


def _subs_table_missing(exc: Exception) -> bool:
    """True only when push_subscriptions genuinely is not there.

    Mirrors the notifications table check in utils.py, including its hard
    lesson: a permission error also names the table, and latching on that
    left the bell silent until a restart. A permission error stays
    unlatched so that granting the table takes effect immediately.
    """
    msg = str(exc).lower()
    if "42501" in msg or "permission denied" in msg:
        return False
    return (
        "pgrst205" in msg
        or "does not exist" in msg
        or "could not find the table" in msg
    )


def push_configured() -> bool:
    """Whether this deployment can send a push at all."""
    s = get_settings()
    return bool(_PYWEBPUSH_AVAILABLE and s.vapid_public_key and s.vapid_private_key)


def public_key() -> str:
    """The applicationServerKey the browser needs in order to subscribe."""
    return get_settings().vapid_public_key


def save_subscription(
    sb,
    *,
    role: str,
    client_id: str | None,
    endpoint: str,
    p256dh: str,
    auth: str,
    user_agent: str = "",
) -> None:
    """Remember one browser on one device.

    The endpoint is the identity of a subscription, so it is the primary
    key. Re-subscribing the same browser overwrites the old row rather than
    adding a second: otherwise a client who taps the button twice gets every
    notification twice.
    """
    global _SUBS_TABLE_DISABLED
    row = {
        "endpoint": endpoint,
        "role": role,
        "client_id": client_id,
        "p256dh": p256dh,
        "auth": auth,
        "user_agent": (user_agent or "")[:300],
    }
    if not _SUBS_TABLE_DISABLED:
        try:
            sb.table("push_subscriptions").upsert(row, on_conflict="endpoint").execute()
            return
        except Exception as exc:
            if _subs_table_missing(exc):
                _SUBS_TABLE_DISABLED = True
            else:
                raise
    with _SUBS_LOCK:
        _SUBS_FALLBACK[:] = [r for r in _SUBS_FALLBACK if r["endpoint"] != endpoint]
        _SUBS_FALLBACK.append(row)


def delete_subscription(sb, endpoint: str) -> None:
    """Forget one browser. Called on logout and when a push bounces."""
    if not _SUBS_TABLE_DISABLED:
        try:
            sb.table("push_subscriptions").delete().eq("endpoint", endpoint).execute()
        except Exception:
            pass
    with _SUBS_LOCK:
        _SUBS_FALLBACK[:] = [r for r in _SUBS_FALLBACK if r["endpoint"] != endpoint]


def forget_client_device(sb, *, client_id: str, endpoint: str) -> None:
    """Drop a subscription only if it really belongs to that client.

    A client logging out must not be able to silence somebody else's phone
    by sending along their endpoint.
    """
    for row in _subscriptions_for(sb, role="client", client_id=client_id):
        if row.get("endpoint") == endpoint:
            delete_subscription(sb, endpoint)
            return


def _subscriptions_for(sb, *, role: str, client_id: str | None) -> list[dict]:
    """Every device that should hear this notification.

    An admin notification goes to every admin device. A client notification
    goes only to the devices of that one client - never to another client's,
    and never to the admin's.
    """
    if role == "client" and not client_id:
        return []
    if not _SUBS_TABLE_DISABLED:
        try:
            q = sb.table("push_subscriptions").select("*").eq("role", role)
            if role == "client":
                q = q.eq("client_id", client_id)
            return q.execute().data or []
        except Exception:
            pass
    with _SUBS_LOCK:
        return [
            dict(r)
            for r in _SUBS_FALLBACK
            if r.get("role") == role
            and (role != "client" or r.get("client_id") == client_id)
        ]


def _payload_for(notification: dict) -> str:
    """What the service worker receives.

    targetView travels with it so that tapping the notification opens the
    section the event happened in, rather than dropping the person on the
    dashboard to go hunting for it.
    """
    return json.dumps(
        {
            "id": notification.get("id") or "",
            "title": notification.get("title") or "S$TT",
            "body": notification.get("message") or "",
            "targetView": notification.get("targetView") or "",
            "category": notification.get("category") or "",
            "role": notification.get("targetRole") or "",
        }
    )


def _send_one(sb, row: dict, payload: str) -> None:
    s = get_settings()
    try:
        webpush(
            subscription_info={
                "endpoint": row["endpoint"],
                "keys": {"p256dh": row["p256dh"], "auth": row["auth"]},
            },
            data=payload,
            vapid_private_key=s.vapid_private_key,
            vapid_claims={"sub": s.vapid_subject},
            ttl=_TTL_SECONDS,
        )
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        # 404/410: the browser is gone for good. Anything else - a timeout,
        # a 500 at the push service - may well work next time, so the row
        # stays and the next notification retries it.
        if status in (404, 410):
            delete_subscription(sb, row["endpoint"])
    except Exception:
        pass


def fan_out(sb, notification: dict) -> None:
    """Send one bell notification on to the devices it belongs to.

    Called from record_activity_notification once the row is safely
    written. Returns immediately: the work happens on a background thread
    so that no client ever waits on Google's push service to answer.
    """
    if not push_configured():
        return
    role = notification.get("targetRole") or "client"
    client_id = notification.get("clientId") or None
    try:
        rows = _subscriptions_for(sb, role=role, client_id=client_id)
    except Exception:
        return
    if not rows:
        return
    payload = _payload_for(notification)

    def _run() -> None:
        for row in rows:
            _send_one(sb, row, payload)

    try:
        _SENDER.submit(_run)
    except Exception:
        pass


def reset_for_tests() -> None:
    """Clear the in-memory fallback between tests."""
    global _SUBS_TABLE_DISABLED
    with _SUBS_LOCK:
        _SUBS_FALLBACK.clear()
    _SUBS_TABLE_DISABLED = False
