"""Subscribing a device to notifications, and letting it go again.

A client may only ever register a device against their own account, and the
admin only against the admin role: the identity comes from the bearer token,
never from the request body. Otherwise one client could point their own
phone at another client's account and listen in on their orders.
"""

from fastapi import APIRouter, Depends

from app import push as push_service
from app.auth import get_current_admin, get_current_client
from app.schemas import PushSubscribeRequest, PushUnsubscribeRequest
from app.supabase_client import get_supabase

router = APIRouter(prefix="/api/push", tags=["Push Notifications"])


@router.get("/public-key")
def push_public_key():
    """What the browser needs before it can subscribe.

    Public on purpose - it is half of a keypair and identifies the sender,
    nothing more. The frontend asks for it rather than carrying a copy, so
    rotating the key never means rebuilding the site.
    """
    return {
        "enabled": push_service.push_configured(),
        "publicKey": push_service.public_key() if push_service.push_configured() else "",
    }


@router.post("/client/subscribe")
def client_subscribe(body: PushSubscribeRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    push_service.save_subscription(
        sb,
        role="client",
        client_id=client["id"],
        endpoint=body.endpoint,
        p256dh=body.p256dh,
        auth=body.auth,
        user_agent=body.user_agent,
    )
    return {"ok": True, "enabled": push_service.push_configured()}


@router.post("/client/unsubscribe")
def client_unsubscribe(body: PushUnsubscribeRequest, client: dict = Depends(get_current_client)):
    # Checked against this client's own devices first, so that passing
    # somebody else's endpoint cannot silence their phone.
    push_service.forget_client_device(get_supabase(), client_id=client["id"], endpoint=body.endpoint)
    return {"ok": True}


@router.post("/admin/subscribe")
def admin_subscribe(body: PushSubscribeRequest, admin: dict = Depends(get_current_admin)):
    sb = get_supabase()
    push_service.save_subscription(
        sb,
        role="admin",
        client_id=None,
        endpoint=body.endpoint,
        p256dh=body.p256dh,
        auth=body.auth,
        user_agent=body.user_agent,
    )
    return {"ok": True, "enabled": push_service.push_configured()}


@router.post("/admin/unsubscribe")
def admin_unsubscribe(body: PushUnsubscribeRequest, admin: dict = Depends(get_current_admin)):
    push_service.delete_subscription(get_supabase(), body.endpoint)
    return {"ok": True}
