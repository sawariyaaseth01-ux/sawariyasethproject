import re
import uuid
from datetime import timedelta
from functools import partial
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from app import events as change_events
from app.auth import get_current_client, hash_secret
from app.schemas import (
    BuyOrderCreateRequest,
    ChatPostRequest,
    ClientCitySubmitRequest,
    ClientProfileUpdateRequest,
    DomesticTransferCreateRequest,
    SellOrderCreateRequest,
    SevenFieldToken,
    TextMessageRequest,
)
from app.routers.public import list_active_flyers, list_products
from app.supabase_client import get_supabase, upload_file_to_storage
from app.utils import (
    append_dt_chat,
    bump_order_unread,
    compute_charge_breakdown,
    format_inr_amount,
    format_ist_label,
    format_ist_short_time,
    get_activity_notifications,
    get_client_profile_logs,
    get_platform_status_dict,
    get_product_stock_sides,
    get_rate_history,
    mark_activity_notifications_read,
    mark_client_online,
    now_ist,
    record_activity_notification,
    record_client_profile_change,
    require_platform_live,
    reset_order_unread,
    run_parallel,
    run_weekly_sunday_purge_if_due,
    serialize_buy_order,
    serialize_client,
    serialize_domestic_transfer,
    resolve_issued_token_amount,
    return_token_to_saved_pool,
    serialize_faq,
    serialize_sell_order,
    set_dt_unread_fallback,
    ttl_invalidate,
    tx_stamp,
    update_dt_with_unread,
)

router = APIRouter(prefix="/api/client", tags=["Client Portal"])


def _next_order_code(sb, table: str, prefix: str, start_num: int) -> str:
    rows = sb.table(table).select("id").execute().data or []
    max_num = start_num - 1
    for r in rows:
        m = re.match(rf"^{re.escape(prefix)}(\d+)$", r["id"])
        if m:
            max_num = max(max_num, int(m.group(1)))
    return f"{prefix}{max_num + 1}"


@router.get("/starred")
def get_starred_products(client: dict = Depends(get_current_client)):
    sb = get_supabase()
    rows = (
        sb.table("client_starred_products")
        .select("product_id")
        .eq("client_id", client["id"])
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    return {"starredProductIds": [r["product_id"] for r in rows]}


@router.post("/starred/{product_id}")
def add_starred_product(product_id: str, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    sb.table("client_starred_products").upsert(
        {"client_id": client["id"], "product_id": product_id},
        on_conflict="client_id,product_id",
    ).execute()
    return get_starred_products(client)


@router.delete("/starred/{product_id}")
def remove_starred_product(product_id: str, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    sb.table("client_starred_products").delete().eq("client_id", client["id"]).eq("product_id", product_id).execute()
    return get_starred_products(client)


@router.get("/profile-logs")
def list_client_profile_logs(client: dict = Depends(get_current_client)):
    sb = get_supabase()
    return {"logs": get_client_profile_logs(sb, client["id"])}


@router.put("/profile")
def update_client_profile(body: ClientProfileUpdateRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    updates: dict = {}
    change_records: list[tuple[str, str, str]] = []

    if body.email is not None:
        new_email = body.email.strip()
        old_email = (client.get("email") or "").strip()
        if new_email and new_email != old_email:
            updates["email"] = new_email
            change_records.append(("Email ID", old_email or "Not set", new_email))

    if body.phone is not None:
        new_phone = body.phone.strip()
        old_phone = (client.get("phone") or "").strip()
        if new_phone and new_phone != old_phone:
            updates["phone"] = new_phone
            change_records.append(("Mobile Number", old_phone or "Not set", new_phone))

    if body.password is not None and body.password.strip():
        updates["password_hash"] = hash_secret(body.password.strip())
        updates["must_change_password"] = False
        change_records.append(("Password", "••••••", "Updated"))

    if body.pin is not None and body.pin.strip():
        pin_val = body.pin.strip()
        if not re.match(r"^\d{4}$", pin_val):
            raise HTTPException(status_code=400, detail="PIN must be exactly 4 numeric digits.")
        updates["pin_hash"] = hash_secret(pin_val)
        updates["failed_pin_attempts"] = 0
        change_records.append(("4-Digit PIN", "••••", "Updated"))

    updated_client = client
    if updates:
        res = sb.table("clients").update(updates).eq("id", client["id"]).execute()
        ttl_invalidate(f"auth_client:{client['id']}")
        if res.data:
            updated_client = res.data[0]
        for field_name, old_val, new_val in change_records:
            record_client_profile_change(sb, updated_client, field_name, old_val, new_val, "Client")
        changed_summary = ", ".join(f[0] for f in change_records)
        if changed_summary:
            record_activity_notification(
                sb,
                target_role="admin",
                client_id=updated_client["id"],
                client_name=updated_client["username"],
                event_type="info",
                category="profile",
                ref_id=updated_client.get("code") or updated_client["id"],
                target_view="clients-list",
                title=f"👤 Profile Updated by {updated_client['username']}",
                message=f"Updated fields: {changed_summary}.",
            )

    return {
        "client": serialize_client(updated_client),
        "profileLogs": get_client_profile_logs(sb, client["id"]),
    }


@router.post("/heartbeat")
def client_heartbeat(body: dict | None = None, client: dict = Depends(get_current_client)):
    src = ((body or {}).get("source") or "Web Portal").strip() or "Web Portal"
    mark_client_online(client, src)
    return {"ok": True}


@router.get("/bootstrap")
def get_client_bootstrap(client: dict = Depends(get_current_client)):
    mark_client_online(client, "Web Portal")
    sb = get_supabase()
    data = run_parallel({
        "platformStatus": get_platform_status_dict,
        "products": list_products,
        "flyers": list_active_flyers,
        "starred": lambda: get_starred_products(client),
        "orders": lambda: get_client_orders(client),
        "chat": lambda: get_client_chat(client),
        "faqs": lambda: list_published_faqs(client),
        "rateHistory": lambda: get_rate_history(sb),
        "notifications": lambda: get_activity_notifications(sb, target_role="client", client_id=client["id"]),
    })
    return {
        "platformStatus": data["platformStatus"],
        "products": data["products"],
        "flyers": data["flyers"],
        "starredProductIds": data["starred"]["starredProductIds"],
        "buyOrders": data["orders"]["buyOrders"],
        "sellOrders": data["orders"]["sellOrders"],
        "domesticTransfers": data["orders"]["domesticTransfers"],
        "chatMessages": data["chat"]["messages"],
        "faqs": data["faqs"]["faqs"],
        "rateHistory": data["rateHistory"],
        "notifications": data["notifications"],
    }


@router.post("/notifications/mark-read")
def mark_client_notifications_read(body: dict | None = None, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    payload = body or {}
    notif_id = (payload.get("notification_id") or "").strip() or None
    raw_ids = payload.get("notification_ids")
    notif_ids = [str(i) for i in raw_ids] if isinstance(raw_ids, list) else None
    mark_activity_notifications_read(
        sb,
        target_role="client",
        client_id=client["id"],
        notif_id=notif_id,
        notif_ids=notif_ids,
    )
    return {"notifications": get_activity_notifications(sb, target_role="client", client_id=client["id"])}


@router.get("/notifications")
def list_client_notifications(client: dict = Depends(get_current_client)):
    """The bell on its own.

    A narrow refresh -- chat, or orders -- still has to keep the bell honest,
    because the same write that added a message also added a notification row.
    Fetching that one list beside the slice costs a second query; re-fetching
    the whole bootstrap for it used to cost a dozen.
    """
    sb = get_supabase()
    return {
        "notifications": get_activity_notifications(
            sb, target_role="client", client_id=client["id"]
        )
    }


@router.get("/orders")
def get_client_orders(client: dict = Depends(get_current_client)):
    sb = get_supabase()
    run_weekly_sunday_purge_if_due(sb)
    res = run_parallel({
        "buys": lambda: (
            sb.table("buy_orders")
            .select("*")
            .eq("client_id", client["id"])
            .order("created_at", desc=True)
            .execute()
            .data
            or []
        ),
        "sells": lambda: (
            sb.table("sell_orders")
            .select("*")
            .eq("client_id", client["id"])
            .order("created_at", desc=True)
            .execute()
            .data
            or []
        ),
        "dts": lambda: (
            sb.table("domestic_transfers")
            .select("*")
            .eq("client_id", client["id"])
            .order("created_at", desc=True)
            .execute()
            .data
            or []
        ),
    })
    return {
        "buyOrders": [serialize_buy_order(o) for o in res["buys"]],
        "sellOrders": [serialize_sell_order(s) for s in res["sells"]],
        "domesticTransfers": [serialize_domestic_transfer(d) for d in res["dts"]],
    }


@router.post("/buy-orders")
def create_buy_order(
    request: Request,
    body: BuyOrderCreateRequest,
    client: dict = Depends(get_current_client),
):
    # Reaches past the order itself: a token moves between the admin's Open
    # pool and Saved Tokens, and the narrow "orders" refresh does not fetch
    # that list. Widened so the pool is never shown stale.
    request.state.change_topic = change_events.TOPIC_EVERYTHING
    require_platform_live()
    sb = get_supabase()

    prod_res = sb.table("products").select("*").eq("id", body.product_id).limit(1).execute()
    if not prod_res.data:
        raise HTTPException(status_code=404, detail="Product not found.")
    prod = prod_res.data[0]
    selling_oos, _purchasing_oos = get_product_stock_sides(prod)
    if selling_oos or not prod.get("is_live"):
        raise HTTPException(
            status_code=403,
            detail=f"{prod['name']} Selling is currently out of stock and will be back in stock soon.",
        )
    if prod.get("buy_suspended"):
        raise HTTPException(status_code=403, detail="Buying rates are currently suspended for this product.")

    slab_res = (
        sb.table("product_slabs")
        .select("*")
        .eq("id", body.slab_id)
        .eq("product_id", prod["id"])
        .eq("side", "buy")
        .limit(1)
        .execute()
    )
    if not slab_res.data:
        raise HTTPException(status_code=400, detail="Invalid buy slab selected.")
    slab = slab_res.data[0]

    if body.quantity < float(slab["min_qty"]) or body.quantity > float(slab["max_qty"]):
        raise HTTPException(
            status_code=400,
            detail=f"Quantity must be within {slab['range_text']}. Please select the correct slab.",
        )

    rate = round(float(prod["base_buy_rate"]) + float(slab["offset_value"]), 2)
    total_amount = round(body.quantity * rate, 2)
    order_id = _next_order_code(sb, "buy_orders", "ORD-", 5002)
    created_label = format_ist_label()
    slab_label = f"{slab['label']} ({slab['range_text']})"

    if prod["id"] == "aed":
        row = {
            "id": order_id,
            "client_id": client["id"],
            "client_name": client["username"],
            "product_id": "aed",
            "product_name": prod["name"],
            "slab_label": slab_label,
            "quantity": body.quantity,
            "rate": rate,
            "total_amount": total_amount,
            "pickup_city": (body.pickup_city or "").strip() or "Dubai (DXB)",
            "token_id": "",
            "token_summary": "Awaiting Admin Ex-Delhi Inquiry & 7-Field Token Issuance",
            "status": "Pending Sale",
            "unread_by_admin": True,
            "created_at_label": created_label,
        }
        inserted = sb.table("buy_orders").insert(row).execute().data[0]
        bump_order_unread(order_id, reset_to=1)
        record_activity_notification(
            sb,
            target_role="admin",
            client_id=client["id"],
            client_name=client["username"],
            event_type="submitted",
            category="buy",
            ref_id=order_id,
            target_view="aed-sale",
            title=f"🛒 New AED BUY Request ({order_id})",
            message=f"{client['username']} requested {body.quantity:g} {prod['name']} ({slab_label}).",
        )
        return {"order": serialize_buy_order(inserted)}

    # Auto-assign open token from sequential pool
    tok_res = sb.table("tokens").select("*").eq("status", "Open").order("created_at", desc=False).limit(1).execute()
    if not tok_res.data:
        raise HTTPException(status_code=409, detail="No Open Tokens available in Admin pool right now. Please wait.")
    open_tok = tok_res.data[0]
    sb.table("tokens").update({"status": "Assigned", "returned_star": False}).eq("id", open_tok["id"]).execute()

    origin_tok = {
        "denomination": open_tok.get("denomination") or "-",
        "serial": open_tok.get("serial_number") or "-",
        "name": open_tok.get("holder_name") or "-",
        "mobile": open_tok.get("mobile") or "-",
        "city": open_tok.get("city") or "-",
        # A token waiting in the pool carries "Open / Match Order", because its
        # amount is only known once it is matched to an order. Handing that
        # text to the client leaves them a token with no figure to pay, so the
        # order's own payable is substituted here. The admin's issue-token
        # endpoints resolve the same way; this is the path where the pool
        # assigns a token on its own, with no admin in between.
        "amount": resolve_issued_token_amount(
            open_tok.get("amount"), "", total_amount,
        ) or "-",
        "remark": open_tok.get("remarks") or "-",
    }
    token_summary = (
        f"1. Denomination: {origin_tok['denomination']}\n"
        f"2. Serial: {origin_tok['serial']}\n"
        f"3. Name: {origin_tok['name']}\n"
        f"4. Mobile number: {origin_tok['mobile']}\n"
        f"5. City: {origin_tok['city']}\n"
        f"6. Amount: {origin_tok['amount']}\n"
        f"7. Remark: {origin_tok['remark']}"
    )
    row = {
        "id": order_id,
        "client_id": client["id"],
        "client_name": client["username"],
        "product_id": prod["id"],
        "product_name": prod["name"],
        "slab_label": slab_label,
        "quantity": body.quantity,
        "rate": rate,
        "total_amount": total_amount,
        "token_id": open_tok["id"],
        "token_summary": token_summary,
        "origin_token": origin_tok,
        "status": "Unsettled Sale",
        "unread_by_admin": True,
        "created_at_label": created_label,
    }
    inserted = sb.table("buy_orders").insert(row).execute().data[0]
    bump_order_unread(order_id, reset_to=1)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="buy",
        ref_id=order_id,
        target_view="usdt-sale",
        title=f"🛒 New {prod['name']} BUY Order ({order_id})",
        message=f"{client['username']} requested {body.quantity:g} {prod['name']} — Token {open_tok['serial_number']} assigned.",
    )
    return {"order": serialize_buy_order(inserted)}


def _get_client_buy_order(sb, order_id: str, client_id: str) -> dict:
    res = sb.table("buy_orders").select("*").eq("id", order_id).eq("client_id", client_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    return res.data[0]


@router.post("/buy-orders/{order_id}/receipt")
async def upload_buy_order_receipt(
    order_id: str,
    file: UploadFile = File(...),
    client: dict = Depends(get_current_client),
):
    sb = get_supabase()
    ord_row = _get_client_buy_order(sb, order_id, client["id"])
    filename, url = await upload_file_to_storage(file, f"buy_receipts/{order_id}")
    updates: dict = {
        "payment_receipt_uploaded": True,
        "payment_receipt_file_name": filename,
        "payment_receipt_url": url,
        "unread_by_admin": True,
        **tx_stamp(sb, token_uploaded_at=True),
    }
    if ord_row["product_id"] == "aed" and ord_row["status"] == "Pending Sale":
        updates["status"] = "Unsettled Sale"
        updates.update(tx_stamp(sb, moved_at=True))
    updated = sb.table("buy_orders").update(updates).eq("id", order_id).execute().data[0]
    bump_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="buy",
        ref_id=order_id,
        target_view="aed-sale" if ord_row["product_id"] == "aed" else "usdt-sale",
        title=f"📸 Paid Token Receipt Uploaded ({order_id})",
        message=f"{client['username']} uploaded payment receipt ({filename}) for {ord_row['product_name']}.",
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/scanner")
async def upload_buy_order_scanner(
    order_id: str,
    wallet_address: str = Form(""),
    embedded_address: str = Form(""),
    file: UploadFile | None = File(None),
    client: dict = Depends(get_current_client),
):
    """Record the client's wallet, from a QR image, a typed address, or both.

    Either one on its own identifies the wallet to pay into, so requiring both
    only blocked clients who had a screenshot but no text, or the reverse.
    """
    sb = get_supabase()
    _get_client_buy_order(sb, order_id, client["id"])
    entered = wallet_address.strip()
    decoded = embedded_address.strip()
    has_file = file is not None and bool(getattr(file, "filename", ""))
    if not entered and not has_file:
        raise HTTPException(
            status_code=400,
            detail="Please provide your Wallet QR Scanner image or your Wallet Address. Either one is enough.",
        )
    # Only meaningful when the client supplied both; with one of them there is
    # nothing to cross-check against.
    if entered and decoded and decoded.lower() != entered.lower():
        raise HTTPException(
            status_code=400,
            detail=f'Wallet Address mismatch! Scanner QR contains "{decoded}" which does not match your entered address.',
        )

    patch = {
        "scanner_uploaded": True,
        "entered_wallet_address": entered,
        "scanner_embedded_address": decoded or entered,
        "unread_by_admin": True,
    }
    if has_file:
        filename, url = await upload_file_to_storage(file, f"scanners/{order_id}")
        patch["scanner_file_name"] = filename
        patch["scanner_url"] = url
    updated = sb.table("buy_orders").update(patch).eq("id", order_id).execute().data[0]
    bump_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="buy",
        ref_id=order_id,
        target_view="usdt-sale",
        title=f"🔍 Wallet QR Scanner Uploaded ({order_id})",
        message=(
            f"{client['username']} submitted "
            + ("QR Scanner & Wallet" if (has_file and entered) else "QR Scanner" if has_file else "Wallet Address")
            + (f" ({entered})" if entered else "")
            + ". Ready for delivery."
        ),
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/city")
def submit_aed_buy_city(order_id: str, body: ClientCitySubmitRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    ord_row = _get_client_buy_order(sb, order_id, client["id"])
    convo = list(ord_row.get("aed_conversation") or [])
    note = body.client_city_note.strip()
    city = body.india_payment_city.strip()
    convo.append({"sender": "Client", "text": f"India Payment City: {city}{' — ' + note if note else ''}"})
    updates: dict = {
        "india_payment_city": city,
        "client_city_note": note,
        "aed_conversation": convo,
        "unread_by_admin": True,
    }
    if city.lower() in ("delhi", "new delhi"):
        updates["charges"] = "₹0 (Ex-Delhi Rate)"
        updates["client_agreed"] = True
    updated = sb.table("buy_orders").update(updates).eq("id", order_id).execute().data[0]
    bump_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="buy",
        ref_id=order_id,
        target_view="aed-sale" if ord_row["product_id"] == "aed" else "usdt-sale",
        title=f"📍 Payment City Submitted ({order_id})",
        message=f"{client['username']} submitted India payment city: {city}.",
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/reply")
def reply_aed_buy_order(order_id: str, body: TextMessageRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    ord_row = _get_client_buy_order(sb, order_id, client["id"])
    convo = list(ord_row.get("aed_conversation") or [])
    msg_item = {"sender": "Client", "text": body.text.strip()}
    if body.stage:
        msg_item["stage"] = body.stage
    convo.append(msg_item)
    updated = sb.table("buy_orders").update({"aed_conversation": convo, "unread_by_admin": True}).eq("id", order_id).execute().data[0]
    bump_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="info",
        category="buy",
        ref_id=order_id,
        target_view="aed-sale" if ord_row["product_id"] == "aed" else "usdt-sale",
        title=f"💬 Client Message on {order_id}",
        message=f"{client['username']}: {body.text.strip()[:120]}",
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/agree")
def agree_aed_buy_order(order_id: str, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    ord_row = _get_client_buy_order(sb, order_id, client["id"])
    breakdown = compute_charge_breakdown(ord_row.get("charges") or "", ord_row.get("total_amount"))
    convo = list(ord_row.get("aed_conversation") or [])
    if breakdown:
        charge_val, base_val, total_val = breakdown
        convo_text = (
            f"Agreed for Payment. Total Payable Amount: {format_inr_amount(total_val)} "
            f"(Purchase: {format_inr_amount(base_val)} + Service Charge: {format_inr_amount(charge_val)}). "
            f"Ready for 7-field token."
        )
        notif_msg = (
            f"{client['username']} confirmed payment — Total Payable: {format_inr_amount(total_val)} "
            f"(+{format_inr_amount(charge_val)} charge) on {order_id}. Ready for token."
        )
    else:
        convo_text = "Agreed for Payment. Ready for 7-field token."
        notif_msg = f"{client['username']} accepted charges & terms on {order_id}. Ready for 7-field token."
    convo.append({"sender": "Client", "text": convo_text})
    updated = sb.table("buy_orders").update({
        "client_agreed": True,
        "aed_conversation": convo,
        "unread_by_admin": True,
    }).eq("id", order_id).execute().data[0]
    bump_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="accepted",
        category="buy",
        ref_id=order_id,
        target_view="aed-sale" if ord_row["product_id"] == "aed" else "usdt-sale",
        title=f"✅ Client Confirmed Payment ({order_id})",
        message=notif_msg,
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/destination-token")
def submit_aed_buy_destination_token(order_id: str, body: SevenFieldToken, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    ord_row = _get_client_buy_order(sb, order_id, client["id"])
    updated = sb.table("buy_orders").update({
        "destination_token": body.model_dump(),
        "unread_by_admin": True,
    }).eq("id", order_id).execute().data[0]
    bump_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="buy",
        ref_id=order_id,
        target_view="aed-sale" if ord_row["product_id"] == "aed" else "usdt-sale",
        title=f"🎫 Receiving Token Submitted ({order_id})",
        message=f"{client['username']} submitted receiving token Serial {body.serial} ({body.city or 'Destination'}).",
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/cancel")
def cancel_client_buy_order(
    request: Request,
    order_id: str,
    client: dict = Depends(get_current_client),
):
    # Reaches past the order itself: a token moves between the admin's Open
    # pool and Saved Tokens, and the narrow "orders" refresh does not fetch
    # that list. Widened so the pool is never shown stale.
    request.state.change_topic = change_events.TOPIC_EVERYTHING
    sb = get_supabase()
    ord_row = _get_client_buy_order(sb, order_id, client["id"])
    if ord_row.get("payment_receipt_uploaded") or ord_row["status"] in ("Completed Sale", "Cancelled"):
        raise HTTPException(
            status_code=400,
            detail="Order cannot be cancelled after receipt upload or completion.",
        )
    convo = list(ord_row.get("aed_conversation") or [])
    # The marker, not the text, is what the portal reads: a purchase the
    # client cancelled themselves disappears from their screen, while one the
    # admin declined stays visible so they can see why.
    convo.append({
        "sender": "Client",
        "event": "client_cancelled",
        "text": "Client declined / cancelled this purchase order.",
    })
    updated = sb.table("buy_orders").update({
        "status": "Cancelled",
        "aed_conversation": convo,
        "unread_by_admin": True,
    }).eq("id", order_id).execute().data[0]
    bump_order_unread(order_id)
    return_token_to_saved_pool(sb, ord_row)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="declined",
        category="buy",
        ref_id=order_id,
        target_view="aed-sale" if ord_row["product_id"] == "aed" else "usdt-sale",
        title=f"❌ Client Declined / Cancelled ({order_id})",
        message=f"{client['username']} declined/cancelled {ord_row['product_name']} order ({order_id}).",
    )
    return {"order": serialize_buy_order(updated)}


# ---------------- SELL ORDERS ----------------

@router.post("/sell-orders")
def create_sell_order(body: SellOrderCreateRequest, client: dict = Depends(get_current_client)):
    status_info = require_platform_live()
    sb = get_supabase()

    prod_res = sb.table("products").select("*").eq("id", body.product_id).limit(1).execute()
    if not prod_res.data:
        raise HTTPException(status_code=404, detail="Product not found.")
    prod = prod_res.data[0]
    _selling_oos, purchasing_oos = get_product_stock_sides(prod)
    if purchasing_oos or not prod.get("is_live"):
        raise HTTPException(
            status_code=403,
            detail=f"{prod['name']} Purchasing is currently out of stock and will be back in stock soon.",
        )
    if prod.get("buy_suspended") or prod.get("sell_suspended"):
        raise HTTPException(status_code=403, detail="Rates for this product are currently suspended by Admin.")

    slab_res = (
        sb.table("product_slabs")
        .select("*")
        .eq("id", body.slab_id)
        .eq("product_id", prod["id"])
        .eq("side", "sell")
        .limit(1)
        .execute()
    )
    if not slab_res.data:
        raise HTTPException(status_code=400, detail="Invalid sell slab selected.")
    slab = slab_res.data[0]
    if body.quantity < float(slab["min_qty"]) or body.quantity > float(slab["max_qty"]):
        raise HTTPException(status_code=400, detail="Please enter a quantity matching the selected SELL Slab.")

    city = body.city.strip()
    upi_details = body.upi_details.strip()
    account_holder_name = body.account_holder_name.strip()
    bank_account_number = body.bank_account_number.strip()
    bank_ifsc = body.bank_ifsc.strip().upper()
    bank_name = body.bank_name.strip()
    bank_branch = body.bank_branch.strip()

    if body.settlement_mode == "Cash in India":
        # Any city the client types is accepted. The list of cities is only a
        # suggestion list on the form now: turning it away here refused the
        # order outright and told the client to ring the helpline, when the
        # point of this box is to ask the admin about a city in the first
        # place. The admin confirms the city and quotes its charges in the
        # reply, and can correct the spelling there, so the conversation can
        # start for a city the desk has never served before.
        if not city:
            raise HTTPException(
                status_code=400,
                detail="Please enter the city in India where you need the payment.",
            )
        # Cash settlement carries no bank destination.
        upi_details = account_holder_name = bank_account_number = ""
        bank_ifsc = bank_name = bank_branch = ""
    else:
        has_bank = bool(bank_account_number)
        if not has_bank and not upi_details:
            raise HTTPException(
                status_code=400,
                detail="Please provide your UPI details or your full bank account details to receive the payment.",
            )
        if has_bank:
            confirm_account = body.confirm_bank_account_number.strip()
            if confirm_account and confirm_account != bank_account_number:
                raise HTTPException(
                    status_code=400,
                    detail="Bank Account Number and Confirm Bank Account Number do not match.",
                )
            if not re.fullmatch(r"\d{6,20}", bank_account_number):
                raise HTTPException(
                    status_code=400,
                    detail="Bank Account Number must be 6 to 20 digits.",
                )
            if not account_holder_name:
                raise HTTPException(status_code=400, detail="Please enter the Account Holder Name.")
            if not re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", bank_ifsc):
                raise HTTPException(
                    status_code=400,
                    detail="Please enter a valid 11-character IFSC Code (e.g. SBIN0001234).",
                )
            if not bank_name:
                raise HTTPException(status_code=400, detail="Please enter the Bank Name.")

    rate = round(float(prod["base_sell_rate"]) + float(slab["offset_value"]), 2)
    total_inr = round(body.quantity * rate, 2)
    sell_id = _next_order_code(sb, "sell_orders", "SELL-", 3002)

    row = {
        "id": sell_id,
        "client_id": client["id"],
        "client_name": client["username"],
        "product_id": prod["id"],
        "type": f"{prod['name']} — SELL",
        "slab_label": f"{slab['label']} ({slab['range_text']})",
        "amount_foreign": body.quantity,
        "rate": rate,
        "total_inr": total_inr,
        "settlement_mode": body.settlement_mode,
        "city": city or "Bank/UPI",
        "inr_token_details": body.inr_token_details.strip() or "Will submit 7-field receiving token after Admin reply",
        "upi_details": upi_details,
        "account_holder_name": account_holder_name,
        "bank_account_number": bank_account_number,
        "bank_ifsc": bank_ifsc,
        "bank_name": bank_name,
        "bank_branch": bank_branch,
        "city_payout_note": body.city_payout_note.strip(),
        "dxb_token_issued": "Pending Admin Reply",
        "unread_by_admin": True,
        "status": "Pending Purchase",
        "created_at_label": format_ist_label(),
    }
    inserted = sb.table("sell_orders").insert(row).execute().data[0]
    bump_order_unread(sell_id, reset_to=1)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="sell",
        ref_id=sell_id,
        target_view="aed-purchase" if prod["id"] == "aed" else "usdt-purchase",
        title=f"💱 New {prod['name']} SELL Request ({sell_id})",
        message=(
            f"{client['username']} submitted a SELL order for {body.quantity:g} "
            f"({body.settlement_mode}{f' — {city}' if city else ''}). Open the order to see the payout destination."
        ),
    )
    return {"order": serialize_sell_order(inserted)}


def _get_client_sell_order(sb, sell_id: str, client_id: str) -> dict:
    res = sb.table("sell_orders").select("*").eq("id", sell_id).eq("client_id", client_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    return res.data[0]


@router.post("/sell-orders/{sell_id}/reply")
def reply_sell_order(sell_id: str, body: TextMessageRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_sell_order(sb, sell_id, client["id"])
    convo = list(row.get("aed_conversation") or [])
    msg_item = {"sender": "Client", "text": body.text.strip()}
    if body.stage:
        msg_item["stage"] = body.stage
    convo.append(msg_item)
    updated = sb.table("sell_orders").update({"aed_conversation": convo, "unread_by_admin": True}).eq("id", sell_id).execute().data[0]
    bump_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="info",
        category="sell",
        ref_id=sell_id,
        target_view="aed-purchase" if row.get("product_id") == "aed" else "usdt-purchase",
        title=f"💬 Client Message on {sell_id}",
        message=f"{client['username']}: {body.text.strip()[:120]}",
    )
    return {"order": serialize_sell_order(updated)}


@router.post("/sell-orders/{sell_id}/confirm-bank-details")
def confirm_sell_bank_details(sell_id: str, client: dict = Depends(get_current_client)):
    """Client ticks off their own bank details so Admin can transfer the payment."""
    sb = get_supabase()
    row = _get_client_sell_order(sb, sell_id, client["id"])
    if not row.get("bank_details_sent_to_client"):
        raise HTTPException(
            status_code=400,
            detail="Admin has not sent your bank details for confirmation yet.",
        )

    account = row.get("bank_account_number") or ""
    masked = f"****{account[-4:]}" if len(account) >= 4 else (account or row.get("upi_details") or "")
    convo = list(row.get("aed_conversation") or [])
    convo.append({
        "sender": "Client",
        "text": f"OK, Make Payment in This Account ({masked}). Details checked and confirmed.",
        "stage": "post_token",
        "at": format_ist_short_time(),
    })
    updated = sb.table("sell_orders").update({
        "bank_details_confirmed_by_client": True,
        "aed_conversation": convo,
        "unread_by_admin": True,
    }).eq("id", sell_id).execute().data[0]
    bump_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="accepted",
        category="sell",
        ref_id=sell_id,
        target_view="aed-purchase" if row.get("product_id") == "aed" else "usdt-purchase",
        title=f"\U0001F3E6 Bank Details Confirmed ({sell_id})",
        message=f"{client['username']} confirmed the payout account on {sell_id}. Transfer and upload the receipt.",
    )
    return {"order": serialize_sell_order(updated)}


@router.post("/sell-orders/{sell_id}/agree")
def agree_sell_order(sell_id: str, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_sell_order(sb, sell_id, client["id"])
    breakdown = compute_charge_breakdown(row.get("charges") or "", row.get("total_inr"))
    convo = list(row.get("aed_conversation") or [])
    if breakdown:
        charge_val, base_val, total_val = breakdown
        convo_text = (
            f"Agreed for Payment. Total Amount with Service Charge: {format_inr_amount(total_val)} "
            f"(Base: {format_inr_amount(base_val)} + Service Charge: {format_inr_amount(charge_val)}). Ready for 7-field token."
        )
    else:
        convo_text = "Agreed for Payment & conditions. Ready for 7-field token."
    convo.append({"sender": "Client", "text": convo_text})
    updated = sb.table("sell_orders").update({
        "client_agreed": True,
        "aed_conversation": convo,
        "unread_by_admin": True,
    }).eq("id", sell_id).execute().data[0]
    bump_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="accepted",
        category="sell",
        ref_id=sell_id,
        target_view="aed-purchase" if row.get("product_id") == "aed" else "usdt-purchase",
        title=f"✅ Client Confirmed Payment ({sell_id})",
        message=f"{client['username']} accepted terms on {sell_id}. Ready for 7-field token.",
    )
    return {"order": serialize_sell_order(updated)}


@router.post("/sell-orders/{sell_id}/receipt")
async def upload_sell_order_receipt(
    sell_id: str,
    file: UploadFile = File(...),
    client: dict = Depends(get_current_client),
):
    sb = get_supabase()
    row = _get_client_sell_order(sb, sell_id, client["id"])
    filename, url = await upload_file_to_storage(file, f"sell_receipts/{sell_id}")
    updated = sb.table("sell_orders").update({
        "payment_receipt_uploaded": True,
        "payment_receipt_file_name": filename,
        "payment_receipt_url": url,
        "unread_by_admin": True,
        # A sell moves into Unsettled on this same upload, so the two
        # moments are the one event here.
        **tx_stamp(sb, token_uploaded_at=True, moved_at=True),
    }).eq("id", sell_id).execute().data[0]
    bump_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="sell",
        ref_id=sell_id,
        target_view="aed-purchase" if row.get("product_id") == "aed" else "usdt-purchase",
        title=f"📸 Paid Token Image Uploaded ({sell_id})",
        message=f"{client['username']} uploaded paid token image ({filename}) on {sell_id}.",
    )
    return {"order": serialize_sell_order(updated)}


@router.post("/sell-orders/{sell_id}/destination-token")
def submit_sell_destination_token(sell_id: str, body: SevenFieldToken, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_sell_order(sb, sell_id, client["id"])
    updated = sb.table("sell_orders").update({
        "destination_token": body.model_dump(),
        "unread_by_admin": True,
    }).eq("id", sell_id).execute().data[0]
    bump_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="sell",
        ref_id=sell_id,
        target_view="aed-purchase" if row.get("product_id") == "aed" else "usdt-purchase",
        title=f"🎫 Receiving Token Submitted ({sell_id})",
        message=f"{client['username']} submitted receiving token Serial {body.serial} on {sell_id}.",
    )
    return {"order": serialize_sell_order(updated)}


@router.post("/buy-orders/{order_id}/delete")
def delete_client_buy_order(order_id: str, client: dict = Depends(get_current_client)):
    """Take a purchase off the client's own screen.

    Unlike cancelling, this is allowed at any status, including Completed:
    the client is tidying their list, not changing the deal. The admin's copy
    is untouched, so a settled record is never lost.
    """
    sb = get_supabase()
    ord_row = _get_client_buy_order(sb, order_id, client["id"])
    convo = list(ord_row.get("aed_conversation") or [])
    convo.append({
        "sender": "Client",
        "event": "client_deleted",
        "text": "Client removed this order from their portal view.",
    })
    updated = sb.table("buy_orders").update({
        "aed_conversation": convo,
    }).eq("id", order_id).execute().data[0]
    return {"order": serialize_buy_order(updated)}


@router.post("/sell-orders/{sell_id}/cancel")
def cancel_client_sell_order(sell_id: str, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_sell_order(sb, sell_id, client["id"])
    if row.get("payment_receipt_uploaded") or row["status"] in ("Completed Purchase", "Cancelled"):
        raise HTTPException(
            status_code=400,
            detail="Sell order cannot be cancelled after token receipt upload or completion.",
        )
    convo = list(row.get("aed_conversation") or [])
    convo.append({
        "sender": "Client",
        "event": "client_cancelled",
        "text": "Client declined / cancelled this sell order.",
    })
    updated = sb.table("sell_orders").update({
        "status": "Cancelled",
        "aed_conversation": convo,
        "unread_by_admin": True,
    }).eq("id", sell_id).execute().data[0]
    bump_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="declined",
        category="sell",
        ref_id=sell_id,
        target_view="aed-purchase" if row.get("product_id") == "aed" else "usdt-purchase",
        title=f"❌ Client Declined / Cancelled ({sell_id})",
        message=f"{client['username']} declined/cancelled sell order {sell_id}.",
    )
    return {"order": serialize_sell_order(updated)}


# ---------------- DOMESTIC TRANSFERS ----------------

@router.post("/domestic-transfers")
def create_domestic_transfer(body: DomesticTransferCreateRequest, client: dict = Depends(get_current_client)):
    require_platform_live()
    if not body.amount_inr and not body.weight_kg.strip():
        raise HTTPException(status_code=400, detail="Enter either Amount (INR) or Weight (kg).")
    sb = get_supabase()
    dt_id = _next_order_code(sb, "domestic_transfers", "DT-", 702)
    raw_weight = body.weight_kg.strip()
    normalized_weight = (
        raw_weight
        if (not raw_weight or re.search(r"\bkg\b", raw_weight, re.IGNORECASE))
        else f"{raw_weight} kg"
    )
    row = {
        "id": dt_id,
        "client_id": client["id"],
        "client_name": client["username"],
        "from_city": body.from_city.strip(),
        "to_city": body.to_city.strip(),
        "amount_inr": body.amount_inr,
        "weight_kg": normalized_weight,
        "status": "Requested",
        "unread_by_admin": True,
        "created_at_label": format_ist_label(),
    }
    set_dt_unread_fallback(dt_id, 1)
    try:
        inserted = sb.table("domestic_transfers").insert({**row, "unread_admin_count": 1}).execute().data[0]
    except Exception:
        inserted = sb.table("domestic_transfers").insert(row).execute().data[0]
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"🚚 New Domestic Transfer ({dt_id})",
        message=f"{client['username']}: {body.from_city.strip()} -> {body.to_city.strip()}",
    )
    return {"transfer": serialize_domestic_transfer(inserted)}


def _get_client_dt(sb, dt_id: str, client_id: str) -> dict:
    res = sb.table("domestic_transfers").select("*").eq("id", dt_id).eq("client_id", client_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    return res.data[0]


@router.post("/domestic-transfers/{dt_id}/agree")
def agree_domestic_transfer(dt_id: str, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_dt(sb, dt_id, client["id"])
    breakdown = compute_charge_breakdown(row.get("charges") or "", row.get("amount_inr"), row.get("weight_kg") or "")
    if breakdown:
        charge_val, base_val, total_val = breakdown
        convo_text = (
            f"Agreed for Payment. Total Payable Amount: {format_inr_amount(total_val)} "
            f"(Transfer: {format_inr_amount(base_val)} + Service Charge: {format_inr_amount(charge_val)}). "
            f"Ready for Origin City Token."
        )
        notif_msg = (
            f"{client['username']} confirmed payment — Total Payable: {format_inr_amount(total_val)} "
            f"({row['from_city']} -> {row['to_city']})."
        )
    else:
        convo_text = "Agreed for Payment & conditions. Ready for Origin City Token."
        notif_msg = f"{client['username']} accepted charges ({row.get('charges') or 'Quoted'}) for {row['from_city']} -> {row['to_city']}."
    updated = append_dt_chat(
        sb,
        row,
        "Client",
        convo_text,
        extra_updates={"client_agreed": True, "status": "Agreed", "unread_by_admin": True},
    )
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="accepted",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"✅ Client Confirmed Payment ({dt_id})",
        message=notif_msg,
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/reply")
def reply_domestic_transfer_client(dt_id: str, body: TextMessageRequest, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_dt(sb, dt_id, client["id"])
    updated = append_dt_chat(
        sb,
        row,
        "Client",
        body.text.strip(),
        extra_updates={"unread_by_admin": True},
        stage=body.stage,
    )
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="info",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"💬 Client Message on {dt_id}",
        message=f"{client['username']}: {body.text.strip()[:120]}",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/sell-orders/{sell_id}/delete")
def delete_client_sell_order(sell_id: str, client: dict = Depends(get_current_client)):
    """Take a sale off the client's own screen. See the purchase version."""
    sb = get_supabase()
    row = _get_client_sell_order(sb, sell_id, client["id"])
    convo = list(row.get("aed_conversation") or [])
    convo.append({
        "sender": "Client",
        "event": "client_deleted",
        "text": "Client removed this sell order from their portal view.",
    })
    updated = sb.table("sell_orders").update({
        "aed_conversation": convo,
    }).eq("id", sell_id).execute().data[0]
    return {"order": serialize_sell_order(updated)}


@router.post("/domestic-transfers/{dt_id}/cancel")
def cancel_client_domestic_transfer(dt_id: str, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_dt(sb, dt_id, client["id"])
    if row.get("payment_receipt_uploaded") or row["status"] in ("Completed", "Cancelled"):
        raise HTTPException(
            status_code=400,
            detail="Domestic transfer cannot be cancelled after receipt upload or completion.",
        )
    updated = append_dt_chat(
        sb,
        row,
        "Client",
        "Client declined / cancelled this domestic transfer.",
        extra_updates={"status": "Cancelled", "unread_by_admin": True},
        event="client_cancelled",
    )
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="declined",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"❌ Client Declined Transfer ({dt_id})",
        message=f"{client['username']} declined/cancelled {row['from_city']} -> {row['to_city']} ({dt_id}).",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/delete")
def delete_client_domestic_transfer(dt_id: str, client: dict = Depends(get_current_client)):
    """Take a transfer off the client's own screen, at any status."""
    sb = get_supabase()
    row = _get_client_dt(sb, dt_id, client["id"])
    updated = append_dt_chat(
        sb,
        row,
        "Client",
        "Client removed this transfer from their portal view.",
        event="client_deleted",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/receipt")
async def upload_domestic_receipt(
    dt_id: str,
    file: UploadFile = File(...),
    client: dict = Depends(get_current_client),
):
    sb = get_supabase()
    row = _get_client_dt(sb, dt_id, client["id"])
    filename, url = await upload_file_to_storage(file, f"dt_receipts/{dt_id}")
    updated = update_dt_with_unread(
        sb,
        row,
        {
            "payment_receipt_uploaded": True,
            "payment_receipt_file_name": filename,
            "payment_receipt_url": url,
            "unread_by_admin": True,
            **tx_stamp(sb, token_uploaded_at=True, moved_at=True),
        },
        increment=1,
    )
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"📸 Origin Paid Receipt Uploaded ({dt_id})",
        message=f"{client['username']} uploaded receipt ({filename}) for {dt_id}.",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/destination-token")
def submit_domestic_destination_token(dt_id: str, body: SevenFieldToken, client: dict = Depends(get_current_client)):
    sb = get_supabase()
    row = _get_client_dt(sb, dt_id, client["id"])
    updated = update_dt_with_unread(
        sb,
        row,
        {
            "destination_token": body.model_dump(),
            "unread_by_admin": True,
        },
        increment=1,
    )
    record_activity_notification(
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="submitted",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"🎫 Destination Token Submitted ({dt_id})",
        message=f"{client['username']} submitted destination token Serial {body.serial} on {dt_id}.",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


# ---------------- FAQ (read-only for clients) ----------------

@router.get("/faqs")
def list_published_faqs(_client: dict = Depends(get_current_client)):
    """Only published FAQs, in the order the admin arranged them.

    An unpublished entry is the admin's draft, so it is filtered out here
    rather than sent and hidden in the browser.

    Returns an empty list if the table is not there yet. This is loaded as
    part of /bootstrap, where run_parallel re-raises, so a missing table
    would otherwise stop the whole portal from loading rather than just
    leaving the FAQ page empty.
    """
    sb = get_supabase()
    try:
        rows = (
            sb.table("faqs")
            .select("*")
            .eq("is_published", True)
            .order("sort_order", desc=False)
            .order("created_at", desc=False)
            .execute()
            .data
            or []
        )
    except Exception:
        return {"faqs": []}
    return {"faqs": [serialize_faq(f) for f in rows]}


# ---------------- CHATBOT ----------------

# Every greeting opens with this, whatever follows it. The thread is deduped
# by this prefix rather than by the whole sentence, because the off-hours
# greeting now quotes the working hours and so changes whenever the admin
# edits them; matching on the full text would stop recognising yesterday's.
GREETING_PREFIX = "Hello, welcome to SSTW Helpline."

# What the client is pointed at before a representative picks the thread up.
FAQ_PROMPT = (
    "Please visit our FAQ section. If your question/answer is not there, then please come back "
    "to us and we will help you out."
)

GREETING_WORKING_HOURS = f"{GREETING_PREFIX} {FAQ_PROMPT}"


def off_hours_notice(window: str) -> str:
    """What goes out when nobody is on the desk.

    The hours used to be written into this sentence as "11:30 AM to 7:00 PM",
    so changing them in the admin panel left the chatbot quoting the old ones.
    They are read from the platform settings now, the same source the rest of
    the portal already used.
    """
    return (
        f"Our representatives will be available in working hours only ({window}). "
        "In case of an emergency you can leave your WhatsApp number here, and our admin will "
        "contact you on it as soon as your message is seen."
    )


def greeting_off_hours(window: str) -> str:
    return f"{GREETING_PREFIX} {off_hours_notice(window)}"


_GREETING_WORDS = (
    "hello", "helo", "hi", "hii", "hiii", "hey", "heya", "hlo",
    "namaste", "namaskar", "salaam", "salam", "assalamualaikum",
    "good morning", "good afternoon", "good evening", "gud morning", "gm",
)


def _is_greeting_message(text: str) -> bool:
    """Whether the client has just said hello and nothing else of substance.

    Only a short opener counts. A real question that happens to begin with
    "hi" -- "Hi, what is today's AED rate?" -- is for the admin to answer, and
    must not be met with the FAQ line instead.
    """
    cleaned = re.sub(r"[^a-z\s]", " ", (text or "").lower()).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned or len(cleaned.split()) > 3:
        return False
    for word in _GREETING_WORDS:
        if cleaned == word or cleaned.startswith(word + " ") or cleaned.endswith(" " + word):
            return True
    return False

# The wording these replaced. Kept only so that a thread greeted before the
# change is still recognised as a greeting, and any duplicate in it can still
# be cleaned up.
LEGACY_GREETINGS = (
    "Welcome to S$TT. Our representatives will soon be available to help you. Please raise your query.",
    "Our representatives are not available currently. Please contact during the working hours "
    "(Monday to Saturday, 11:30 AM to 7:00 PM IST).",
)


def _start_of_today_ist() -> str:
    """Midnight this morning, IST, as the database wants it.

    created_at is TIMESTAMPTZ, so Postgres compares this against stored UTC
    correctly; the offset in the string is what tells it where the day starts.
    """
    return now_ist().replace(hour=0, minute=0, second=0, microsecond=0).isoformat()


def _fetch_chat_rows(sb, client_id: str) -> list:
    """The client's chat for today only.

    The thread used to carry every message ever sent, so a client opening the
    chatbot saw conversations from two and three days earlier and had to scroll
    past them to reach today. A support chat is a same-day thing: each morning
    it opens clean and is greeted again.

    The admin's own view is a separate query and is deliberately NOT filtered --
    that one is the record, and it keeps the full history.
    """
    return (
        sb.table("chat_messages")
        .select("*")
        .eq("client_id", client_id)
        .gte("created_at", _start_of_today_ist())
        .order("created_at", desc=False)
        .execute()
        .data
        or []
    )


def _drop_duplicate_greetings(sb, rows: list) -> list:
    """Keep a single opening greeting and delete any extras.

    The greeting is created on first read, and two readers can race: /bootstrap
    calls this same function while the chat panel calls GET /chat directly, so
    both can see an empty thread and both insert. Every reader collapses the
    duplicates, and each picks the same survivor, so concurrent cleanups agree.
    """
    greetings = [
        r for r in rows
        if r.get("sender") == "bot"
        and (
            (r.get("text") or "").startswith(GREETING_PREFIX)
            or (r.get("text") or "") in LEGACY_GREETINGS
        )
    ]
    if len(greetings) < 2:
        return rows
    greetings.sort(key=lambda r: (str(r.get("created_at") or ""), str(r.get("id") or "")))
    extra_ids = {str(r.get("id")) for r in greetings[1:]}
    for dup_id in extra_ids:
        try:
            sb.table("chat_messages").delete().eq("id", dup_id).execute()
        except Exception:
            pass
    return [r for r in rows if str(r.get("id")) not in extra_ids]


@router.get("/chat")
def get_client_chat(client: dict = Depends(get_current_client)):
    sb = get_supabase()
    rows = _fetch_chat_rows(sb, client["id"])
    if not rows:
        status_info = get_platform_status_dict()
        greeting = (
            GREETING_WORKING_HOURS
            if status_info["isWorkingHours"]
            else greeting_off_hours(status_info.get("workingHoursWindow") or "")
        )
        msg = {
            "id": f"MSG-{uuid.uuid4().hex[:8].upper()}",
            "client_id": client["id"],
            "client_name": client["username"],
            "source": "Website",
            "sender": "bot",
            "text": greeting,
            "timestamp_label": format_ist_short_time(),
            "unread_by_admin": False,
            # Stamped here rather than left to the database default, so the
            # greeting is unambiguously part of today's thread that the query
            # above is filtered to.
            "created_at": now_ist().isoformat(),
        }
        sb.table("chat_messages").insert(msg).execute()
        # Re-read rather than trusting the local insert: a concurrent reader may
        # have inserted its own greeting in the meantime.
        rows = _fetch_chat_rows(sb, client["id"])

    rows = _drop_duplicate_greetings(sb, rows)

    return {
        "messages": [
            {
                "id": m["id"],
                "clientId": client["code"],
                "clientName": m["client_name"],
                "source": m["source"],
                "sender": m["sender"],
                "text": m["text"],
                "timestamp": m.get("timestamp_label") or "",
                "unreadByAdmin": bool(m.get("unread_by_admin", False)),
            }
            for m in rows
        ]
    }


@router.post("/chat")
def post_client_chat(
    request: Request,
    body: ChatPostRequest,
    client: dict = Depends(get_current_client),
):
    # Only this client and the admin are looking at this thread. Saying so
    # keeps the other clients' phones asleep instead of having every one of
    # them re-fetch its whole bootstrap over a message it cannot see.
    request.state.change_client_id = client["id"]
    sb = get_supabase()
    status_info = get_platform_status_dict()
    now_lbl = format_ist_short_time()

    user_msg = {
        "id": f"MSG-{uuid.uuid4().hex[:8].upper()}",
        "client_id": client["id"],
        "client_name": client["username"],
        "source": body.source,
        "sender": "user",
        "text": body.text.strip(),
        "timestamp_label": now_lbl,
        "unread_by_admin": True,
    }
    # The message, the off-hours auto-reply when there is one, and the admin's
    # notification all go in together below. This used to be three or four
    # round trips to the database one after another, with the client watching
    # a spinner through all of them.
    stamp = now_ist()
    user_msg["created_at"] = stamp.isoformat()
    pending = [user_msg]

    notify = partial(
        record_activity_notification,
        sb,
        target_role="admin",
        client_id=client["id"],
        client_name=client["username"],
        event_type="info",
        category="chat",
        ref_id=client.get("code") or client["id"],
        target_view="chatbot-logs",
        title=f"💬 Help Chat Message from {client['username']}",
        message=body.text.strip()[:120],
    )

    def _bot_reply(text: str) -> dict:
        # created_at is set here rather than left to the database default so
        # each reply is stored after the message it answers, and in order,
        # even though they are all written in one insert.
        return {
            "id": f"MSG-{uuid.uuid4().hex[:8].upper()}",
            "client_id": client["id"],
            "client_name": client["username"],
            "source": body.source,
            "sender": "bot",
            "text": text,
            "timestamp_label": now_lbl,
            "unread_by_admin": False,
            "created_at": (stamp + timedelta(seconds=len(pending))).isoformat(),
        }

    # Saying hello is answered with the FAQ, in working hours and out of them
    # both. Somebody opening with "hi" wants to know where to look, and the
    # answer is the same whoever is on the desk.
    if _is_greeting_message(body.text):
        pending.append(_bot_reply(FAQ_PROMPT))

    # Out of hours, say so, and quote the hours as they are set today.
    if not status_info["isWorkingHours"]:
        pending.append(_bot_reply(off_hours_notice(status_info.get("workingHoursWindow") or "")))

    run_parallel({
        "insert": lambda: sb.table("chat_messages").insert(pending).execute(),
        "notify": notify,
    })

    return get_client_chat(client)
