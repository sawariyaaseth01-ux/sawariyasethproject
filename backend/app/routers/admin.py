import re
import uuid
from functools import partial
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile

from app import events as change_events
from app.auth import get_current_admin, hash_secret
from app.schemas import (
    AdminClientPasswordRequest,
    AdminClientPinRequest,
    AdminReplyOrderRequest,
    BusinessHoursUpdateRequest,
    ClientCreateRequest,
    ClientUpdateRequest,
    FaqSaveRequest,
    FlyerCreateRequest,
    GroupCreateRequest,
    PoliciesUpdateRequest,
    ProductCreateRequest,
    ProductEditRequest,
    ProductRatesUpdateRequest,
    ProductSuspendRequest,
    SevenFieldToken,
    TextMessageRequest,
    TokenPoolCreateRequest,
)
from app.routers.public import list_products
from app.supabase_client import get_supabase, upload_file_to_storage
from app.utils import (
    append_dt_chat,
    compute_charge_breakdown,
    format_inr_amount,
    format_ist_label,
    format_ist_short_time,
    get_activity_notifications,
    get_attendance_logs,
    get_client_profile_logs,
    get_flyer_placement,
    get_live_clients,
    get_platform_status_dict,
    get_product_stock_sides,
    get_rate_history,
    get_system_offline_fallback,
    get_trading_paused_fallback,
    mark_activity_notifications_read,
    mark_attendance_read,
    parse_hhmm,
    record_activity_notification,
    record_client_profile_change,
    record_rate_history,
    reset_order_unread,
    run_parallel,
    run_weekly_sunday_purge_if_due,
    resolve_issued_token_amount,
    return_token_to_saved_pool,
    serialize_faq,
    serialize_buy_order,
    serialize_client,
    serialize_domestic_transfer,
    serialize_product,
    serialize_sell_order,
    set_flyer_placement_fallback,
    set_product_stock_sides_fallback,
    set_system_offline_fallback,
    set_trading_paused_fallback,
    ttl_invalidate,
    tx_stamp,
    update_dt_with_unread,
)

router = APIRouter(prefix="/api/admin", tags=["Admin Panel"], dependencies=[Depends(get_current_admin)])


def _next_code(sb, table: str, col: str, prefix: str, start_num: int) -> str:
    rows = sb.table(table).select(col).execute().data or []
    max_num = start_num - 1
    for r in rows:
        m = re.match(rf"^{re.escape(prefix)}(\d+)$", r[col])
        if m:
            max_num = max(max_num, int(m.group(1)))
    return f"{prefix}{max_num + 1}"


@router.get("/bootstrap")
def admin_bootstrap():
    sb = get_supabase()
    data = run_parallel({
        "platformStatus": get_platform_status_dict,
        "products": list_products,
        "orders": admin_list_all_orders,
        "clients": list_clients,
        "groups": list_groups,
        "tokens": list_tokens,
        "flyers": admin_list_flyers,
        "faqs": admin_list_faqs,
        "chats": admin_list_chats,
        "attendance": admin_list_attendance,
        "rateHistory": lambda: get_rate_history(sb),
        "notifications": lambda: get_activity_notifications(sb, target_role="admin"),
    })
    return {
        "platformStatus": data["platformStatus"],
        "products": data["products"],
        "buyOrders": data["orders"]["buyOrders"],
        "sellOrders": data["orders"]["sellOrders"],
        "domesticTransfers": data["orders"]["domesticTransfers"],
        "clients": data["clients"]["clients"],
        "groups": data["groups"]["groups"],
        "tokens": data["tokens"]["tokens"],
        "flyers": data["flyers"]["flyers"],
        "faqs": data["faqs"]["faqs"],
        "chatMessages": data["chats"]["messages"],
        "attendanceLogs": data["attendance"]["logs"],
        "liveClients": data["attendance"]["liveClients"],
        "rateHistory": data["rateHistory"],
        "notifications": data["notifications"],
    }


@router.get("/notifications")
def list_admin_notifications():
    """The bell on its own; see the client-side twin for why this exists."""
    sb = get_supabase()
    return {"notifications": get_activity_notifications(sb, target_role="admin")}


@router.post("/notifications/mark-read")
def admin_mark_notifications_read(body: dict | None = None):
    sb = get_supabase()
    payload = body or {}
    notif_id = (payload.get("notification_id") or "").strip() or None
    raw_ids = payload.get("notification_ids")
    notif_ids = [str(i) for i in raw_ids] if isinstance(raw_ids, list) else None
    mark_activity_notifications_read(
        sb,
        target_role="admin",
        notif_id=notif_id,
        notif_ids=notif_ids,
    )
    return {"notifications": get_activity_notifications(sb, target_role="admin")}


def _write_platform_switch(sb, column: str, value: bool) -> dict:
    """Move one switch and leave the other two exactly where the admin left them.

    Each of these used to write its neighbours' columns too. That is what let
    "Go Live" clear "System Off": the admin shut the system down, opened the
    desk for one evening, and the master switch went off with it without ever
    being touched.
    """
    try:
        sb.table("platform_settings").update({column: value}).eq("id", 1).execute()
    except Exception:
        # The column is not in the table yet. The in-process fallback keeps
        # the switch working until the migration is run, and the caller has
        # already set it.
        pass
    ttl_invalidate("platform_settings")
    return get_platform_status_dict()


@router.post("/platform/after-hours-override")
def toggle_after_hours_override():
    """Switch 2: open the desk outside the schedule, or stop doing so.

    Turning this off returns the portal to its ordinary working hours. It does
    not stop trading, and it does not touch the master switch.
    """
    sb = get_supabase()
    res = sb.table("platform_settings").select("*").eq("id", 1).limit(1).execute()
    current = bool(res.data[0].get("admin_after_hours_override", False)) if res.data else False
    return _write_platform_switch(sb, "admin_after_hours_override", not current)


@router.post("/platform/pause-trading")
def toggle_trading_paused():
    """Switch 1: stop or restart trading inside working hours.

    The schedule is left alone, so tomorrow opens as usual. This is the one to
    reach for when the desk has to stop for an hour, not the master switch.
    """
    sb = get_supabase()
    res = sb.table("platform_settings").select("*").eq("id", 1).limit(1).execute()
    row = res.data[0] if res.data else {}
    current = bool(row["trading_paused"] if "trading_paused" in row else get_trading_paused_fallback())
    next_paused = not current
    set_trading_paused_fallback(next_paused)
    return _write_platform_switch(sb, "trading_paused", next_paused)


@router.post("/platform/go-offline")
def toggle_system_offline():
    """Switch 3: the master. Nothing else may turn this one off.

    While it is on the site stays down, and the arrival of working hours does
    not bring it back.
    """
    sb = get_supabase()
    res = sb.table("platform_settings").select("*").eq("id", 1).limit(1).execute()
    row = res.data[0] if res.data else {}
    current = bool(row["system_offline"] if "system_offline" in row else get_system_offline_fallback())
    next_offline = not current
    set_system_offline_fallback(next_offline)
    return _write_platform_switch(sb, "system_offline", next_offline)


@router.put("/platform/business-hours")
def update_business_hours(body: BusinessHoursUpdateRequest):
    sb = get_supabase()
    days = sorted({int(d) for d in body.working_days if 0 <= int(d) <= 6})
    try:
        start_t = parse_hhmm(body.working_hours_start)
        end_t = parse_hhmm(body.working_hours_end)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid time format. Use HH:MM (24-hour IST).") from exc
    if start_t >= end_t:
        raise HTTPException(status_code=400, detail="Opening time must be earlier than closing time.")
    sb.table("platform_settings").update({
        "working_days": days,
        "working_hours_start": body.working_hours_start,
        "working_hours_end": body.working_hours_end,
    }).eq("id", 1).execute()
    ttl_invalidate("platform_settings")
    return get_platform_status_dict()


@router.post("/platform/weekly-purge")
def trigger_weekly_purge():
    sb = get_supabase()
    return run_weekly_sunday_purge_if_due(sb, force=True)


@router.put("/platform/policies")
def update_platform_policies(body: PoliciesUpdateRequest):
    sb = get_supabase()
    try:
        sb.table("platform_settings").update({
            "terms_conditions": [item.model_dump() for item in body.terms_conditions],
            "wallet_safety": [item.model_dump() for item in body.wallet_safety],
        }).eq("id", 1).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to save policies. Ensure terms_conditions and wallet_safety columns exist on platform_settings: {exc}",
        ) from exc
    ttl_invalidate("platform_settings")
    return get_platform_status_dict()


# ---------------- 1 & 2. PRODUCTS & RATES ----------------

@router.put("/products/{product_id}/rates")
def update_product_rates(product_id: str, body: ProductRatesUpdateRequest):
    sb = get_supabase()
    res = sb.table("products").update({
        "base_buy_rate": body.base_buy_rate,
        "base_sell_rate": body.base_sell_rate,
    }).eq("id", product_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Product not found.")
    ttl_invalidate("products_all")
    record_rate_history(sb, product_id)
    slabs = sb.table("product_slabs").select("*").eq("product_id", product_id).order("sort_order").execute().data or []
    return {"product": serialize_product(res.data[0], slabs), "rateHistory": get_rate_history(sb)}


@router.put("/products/{product_id}/suspend")
def toggle_product_suspend(product_id: str, body: ProductSuspendRequest):
    sb = get_supabase()
    res = sb.table("products").select("*").eq("id", product_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Product not found.")
    prod = res.data[0]
    if body.field == "buy_suspended":
        next_val = not bool(prod.get("buy_suspended", False))
        updates = {"buy_suspended": next_val, "sell_suspended": next_val}
        updated = sb.table("products").update(updates).eq("id", product_id).execute().data[0]
    elif body.field == "sell_suspended":
        updates = {"sell_suspended": not bool(prod.get("sell_suspended", False))}
        updated = sb.table("products").update(updates).eq("id", product_id).execute().data[0]
    else:
        if body.field == "stock_status":
            selling_oos = bool(body.selling_out_of_stock)
            purchasing_oos = bool(body.purchasing_out_of_stock)
        else:
            next_oos = bool(prod.get("is_live", True))
            selling_oos = next_oos
            purchasing_oos = next_oos
        next_is_live = not (selling_oos and purchasing_oos)
        set_product_stock_sides_fallback(product_id, selling_oos, purchasing_oos)
        try:
            updated = (
                sb.table("products")
                .update({
                    "is_live": next_is_live,
                    "selling_out_of_stock": selling_oos,
                    "purchasing_out_of_stock": purchasing_oos,
                })
                .eq("id", product_id)
                .execute()
                .data[0]
            )
        except Exception:
            updated = sb.table("products").update({"is_live": next_is_live}).eq("id", product_id).execute().data[0]
    ttl_invalidate("products_all")
    slabs = sb.table("product_slabs").select("*").eq("product_id", product_id).order("sort_order").execute().data or []
    return {"product": serialize_product(updated, slabs)}


@router.put("/products/{product_id}")
def edit_product(product_id: str, body: ProductEditRequest):
    sb = get_supabase()
    prev_res = sb.table("products").select("base_buy_rate,base_sell_rate,is_live").eq("id", product_id).limit(1).execute()
    prev_buy = float(prev_res.data[0]["base_buy_rate"]) if prev_res.data else None
    prev_sell = float(prev_res.data[0]["base_sell_rate"]) if prev_res.data else None
    prev_live = bool(prev_res.data[0].get("is_live", True)) if prev_res.data else True
    updates: dict = {
        "name": body.name.strip(),
        "short_name": body.name.strip(),
        "base_buy_rate": body.base_buy_rate,
        "base_sell_rate": body.base_sell_rate,
    }
    if body.is_live is not None:
        updates["is_live"] = body.is_live
        if bool(body.is_live) != prev_live:
            oos = not bool(body.is_live)
            updates["selling_out_of_stock"] = oos
            updates["purchasing_out_of_stock"] = oos
            set_product_stock_sides_fallback(product_id, oos, oos)
    if body.disclaimer is not None:
        updates["disclaimer"] = body.disclaimer.strip()
    if body.sell_note is not None:
        updates["sell_note"] = body.sell_note.strip()
    try:
        updated = sb.table("products").update(updates).eq("id", product_id).execute()
    except Exception:
        updates.pop("selling_out_of_stock", None)
        updates.pop("purchasing_out_of_stock", None)
        updated = sb.table("products").update(updates).eq("id", product_id).execute()
    if not updated.data:
        raise HTTPException(status_code=404, detail="Product not found.")

    sb.table("product_slabs").delete().eq("product_id", product_id).execute()
    rows = []
    for idx, s in enumerate(body.buy_slabs):
        rows.append({
            "id": s.id or f"bs-{uuid.uuid4().hex[:8]}",
            "product_id": product_id,
            "side": "buy",
            "label": s.label or f"SLAB {idx + 1}",
            "min_qty": s.min_qty,
            "max_qty": s.max_qty,
            "range_text": s.range_text,
            "offset_value": s.offset_value,
            "sort_order": idx + 1,
        })
    for idx, s in enumerate(body.sell_slabs):
        rows.append({
            "id": s.id or f"ss-{uuid.uuid4().hex[:8]}",
            "product_id": product_id,
            "side": "sell",
            "label": s.label or f"SLAB {idx + 1}",
            "min_qty": s.min_qty,
            "max_qty": s.max_qty,
            "range_text": s.range_text,
            "offset_value": s.offset_value,
            "sort_order": idx + 1,
        })
    if rows:
        sb.table("product_slabs").insert(rows).execute()
    ttl_invalidate("products_all")
    if prev_buy != float(body.base_buy_rate) or prev_sell != float(body.base_sell_rate):
        record_rate_history(sb, product_id)
    slabs = sb.table("product_slabs").select("*").eq("product_id", product_id).order("sort_order").execute().data or []
    return {"product": serialize_product(updated.data[0], slabs), "rateHistory": get_rate_history(sb)}


@router.post("/products")
def create_product(body: ProductCreateRequest):
    sb = get_supabase()
    prod_id = f"prod-{uuid.uuid4().hex[:8]}"
    existing = sb.table("products").select("sort_order").execute().data or []
    next_sort = max([int(p.get("sort_order") or 0) for p in existing], default=0) + 1
    prod_row = {
        "id": prod_id,
        "name": body.name.strip(),
        "short_name": body.name.strip()[:12].upper(),
        "is_live": body.is_live,
        "buy_enabled": len(body.buy_slabs) > 0,
        "sell_enabled": len(body.sell_slabs) > 0,
        "base_buy_rate": body.base_buy_rate,
        "base_sell_rate": body.base_sell_rate,
        "buy_robot_mode": True,
        "sell_robot_mode": True,
        "sell_note": "TO SELL YOUR PRODUCT TO US ON THE ABOVE RATES, PLEASE CONTACT YOUR UPLINE.",
        "disclaimer": body.disclaimer.strip(),
        "sort_order": next_sort,
    }
    set_product_stock_sides_fallback(prod_id, not body.is_live, not body.is_live)
    try:
        prod = (
            sb.table("products")
            .insert({
                **prod_row,
                "selling_out_of_stock": not body.is_live,
                "purchasing_out_of_stock": not body.is_live,
            })
            .execute()
            .data[0]
        )
    except Exception:
        prod = sb.table("products").insert(prod_row).execute().data[0]

    slab_rows = []
    for idx, s in enumerate(body.buy_slabs):
        slab_rows.append({
            "id": f"nbs-{uuid.uuid4().hex[:8]}",
            "product_id": prod_id,
            "side": "buy",
            "label": f"SLAB {idx + 1}",
            "min_qty": s.min_qty,
            "max_qty": s.max_qty,
            "range_text": s.range_text,
            "offset_value": s.offset_value,
            "sort_order": idx + 1,
        })
    for idx, s in enumerate(body.sell_slabs):
        slab_rows.append({
            "id": f"nss-{uuid.uuid4().hex[:8]}",
            "product_id": prod_id,
            "side": "sell",
            "label": f"SLAB {idx + 1}",
            "min_qty": s.min_qty,
            "max_qty": s.max_qty,
            "range_text": s.range_text,
            "offset_value": s.offset_value,
            "sort_order": idx + 1,
        })
    if slab_rows:
        sb.table("product_slabs").insert(slab_rows).execute()
    ttl_invalidate("products_all")
    slabs = sb.table("product_slabs").select("*").eq("product_id", prod_id).order("sort_order").execute().data or []
    return {"product": serialize_product(prod, slabs)}


# ---------------- 3..7. ORDERS OVERVIEW & ACTIONS ----------------

@router.get("/orders")
def admin_list_all_orders():
    sb = get_supabase()
    run_weekly_sunday_purge_if_due(sb)
    res = run_parallel({
        "buys": lambda: sb.table("buy_orders").select("*").order("created_at", desc=True).execute().data or [],
        "sells": lambda: sb.table("sell_orders").select("*").order("created_at", desc=True).execute().data or [],
        "dts": lambda: sb.table("domestic_transfers").select("*").order("created_at", desc=True).execute().data or [],
    })
    return {
        "buyOrders": [serialize_buy_order(o) for o in res["buys"]],
        "sellOrders": [serialize_sell_order(s) for s in res["sells"]],
        "domesticTransfers": [serialize_domestic_transfer(d) for d in res["dts"]],
    }


@router.post("/buy-orders/dismiss-alerts")
def dismiss_buy_alerts():
    sb = get_supabase()
    rows = sb.table("buy_orders").select("id").eq("unread_by_admin", True).execute().data or []
    for r in rows:
        reset_order_unread(r["id"])
    sb.table("buy_orders").update({"unread_by_admin": False}).eq("unread_by_admin", True).execute()
    return {"ok": True}


@router.post("/buy-orders/{order_id}/mark-read")
def mark_buy_order_read(order_id: str):
    sb = get_supabase()
    res = sb.table("buy_orders").update({"unread_by_admin": False}).eq("id", order_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    reset_order_unread(order_id)
    return {"order": serialize_buy_order(res.data[0])}


@router.post("/buy-orders/{order_id}/confirm-payment")
def confirm_buy_payment(order_id: str):
    sb = get_supabase()
    res = sb.table("buy_orders").update({
        "payment_confirmed_by_admin": True,
        "unread_by_admin": False,
    }).eq("id", order_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    reset_order_unread(order_id)
    ord_row = res.data[0]
    city_name = (ord_row.get("origin_token") or {}).get("city") or ord_row.get("india_payment_city") or ord_row.get("pickup_city") or "Delhi"
    breakdown = compute_charge_breakdown(ord_row.get("charges") or "", ord_row.get("total_amount"))
    amt_str = (ord_row.get("origin_token") or {}).get("amount") or (
        format_inr_amount(breakdown[2]) if breakdown else format_inr_amount(ord_row.get("total_amount"))
    )
    if ord_row.get("product_id") == "aed":
        confirm_msg = (
            f"Your payment at city {city_name} amount {amt_str} has been confirmed by the admin. "
            f"Please send your AED token to admin if not sent yet."
        )
    else:
        confirm_msg = f"Admin accepted and confirmed your payment for {ord_row['product_name']}. Please upload your Wallet QR Scanner."
    record_activity_notification(
        sb,
        target_role="client",
        client_id=ord_row["client_id"],
        client_name=ord_row["client_name"],
        event_type="accepted",
        category="buy",
        ref_id=order_id,
        target_view="unsettled",
        title=f"✅ Payment Confirmed ({order_id})",
        message=confirm_msg,
    )
    return {"order": serialize_buy_order(ord_row)}


def _guard_completion(row: dict, label: str) -> None:
    """Refuse to complete an order that is not ready to be completed.

    The admin panel keeps its own copy of every order, so a stale copy, a
    double click or a misfire could ask the server to complete an order the
    admin never pressed. The UI alone cannot be the safeguard for that: this
    is the last word on whether an order may be settled.

    The two pre-conditions are the same ones the panel shows the button for,
    stated once here so they cannot drift apart.
    """
    if row.get("status") == "Cancelled":
        raise HTTPException(
            status_code=409,
            detail=f"{label} was cancelled and cannot be completed.",
        )
    # Only the admin's own confirmation is required. A receipt is not: a bank
    # payout is settled against the DXB handover the admin confirms directly,
    # with no receipt uploaded by the client at any point.
    if not row.get("payment_confirmed_by_admin"):
        raise HTTPException(
            status_code=409,
            detail=(
                f"{label} cannot be completed yet: confirm the client's payment first "
                "(\u2705 Payment Confirmed by Admin), then send the token image."
            ),
        )


@router.post("/buy-orders/{order_id}/complete")
async def complete_buy_order(
    order_id: str,
    file: UploadFile = File(None),
):
    sb = get_supabase()
    existing = sb.table("buy_orders").select("*").eq("id", order_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    before = existing.data[0]
    # Already settled: hand back the same row and send nothing. The admin
    # waits on a slow click and presses again; without this the second press
    # re-ran the whole completion and the client was notified twice.
    if before.get("status") == "Completed Sale":
        return {"order": serialize_buy_order(before)}
    _guard_completion(before, f"Order {order_id}")
    filename = f"delivery_proof_{order_id}.png"
    url = ""
    if file is not None:
        filename, url = await upload_file_to_storage(file, f"buy_delivery/{order_id}")
    res = sb.table("buy_orders").update({
        "delivery_screenshot_uploaded": True,
        "delivery_screenshot_file_name": filename,
        "delivery_screenshot_url": url,
        "unread_by_admin": False,
        "status": "Completed Sale",
        **tx_stamp(sb, completed_at=True),
    }).eq("id", order_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    reset_order_unread(order_id)
    ord_row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=ord_row["client_id"],
        client_name=ord_row["client_name"],
        event_type="completed",
        category="buy",
        ref_id=order_id,
        target_view="settled",
        title=f"🎉 Order Completed ({order_id})",
        message=f"Admin uploaded delivery/token proof for {ord_row['product_name']} ({order_id}).",
    )
    return {"order": serialize_buy_order(ord_row)}


@router.post("/buy-orders/{order_id}/cancel")
def cancel_buy_order(request: Request, order_id: str):
    # Reaches past the order itself: a token moves between the admin's Open
    # pool and Saved Tokens, and the narrow "orders" refresh does not fetch
    # that list. Widened so the pool is never shown stale.
    request.state.change_topic = change_events.TOPIC_EVERYTHING
    sb = get_supabase()
    res = sb.table("buy_orders").select("*").eq("id", order_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    ord_row = res.data[0]
    convo = list(ord_row.get("aed_conversation") or [])
    convo.append({"sender": "Admin", "text": "Order declined / cancelled by Admin."})
    updated = sb.table("buy_orders").update({
        "status": "Cancelled",
        "aed_conversation": convo,
        "unread_by_admin": False,
    }).eq("id", order_id).execute().data[0]
    reset_order_unread(order_id)
    return_token_to_saved_pool(sb, ord_row)
    record_activity_notification(
        sb,
        target_role="client",
        client_id=ord_row["client_id"],
        client_name=ord_row["client_name"],
        event_type="declined",
        category="buy",
        ref_id=order_id,
        target_view="pending",
        title=f"❌ Order Declined / Cancelled ({order_id})",
        message=f"Admin declined/cancelled your {ord_row['product_name']} order ({order_id}).",
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/reply")
def reply_aed_buy_admin(order_id: str, body: AdminReplyOrderRequest):
    sb = get_supabase()
    res = sb.table("buy_orders").select("*").eq("id", order_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    ord_row = res.data[0]
    note = (
        "Displayed AED buying rates are Ex-Delhi. Please confirm which city in India you will give payment in? "
        "(Delhi = ₹0 extra charge; another city outside Delhi will carry extra charge)."
        if body.quick_ask_city
        else (body.admin_note.strip() or "Confirmed. Please agree to proceed and receive your 7-field payment token.")
    )
    convo = list(ord_row.get("aed_conversation") or [])
    # Only a charge the admin typed on THIS request belongs in the message.
    # The stored value is still carried into the column so an ordinary reply
    # does not wipe it, but reusing it for the text stamped
    # "[Extra Charge: ...]" onto every later post-token chat message.
    typed_charges = body.charges.strip()
    charges = typed_charges or ord_row.get("charges") or ""
    msg_item = {"sender": "Admin", "text": f"{note}{f' [Extra Charge: {typed_charges}]' if typed_charges else ''}"}
    if body.stage:
        msg_item["stage"] = body.stage
    convo.append(msg_item)
    updated = sb.table("buy_orders").update({
        "charges": charges,
        "admin_note": note,
        "aed_conversation": convo,
        "unread_by_admin": False,
    }).eq("id", order_id).execute().data[0]
    reset_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="client",
        client_id=ord_row["client_id"],
        client_name=ord_row["client_name"],
        event_type="info",
        category="buy",
        ref_id=order_id,
        target_view="unsettled" if ord_row.get("payment_receipt_uploaded") else "pending",
        title=f"💬 Admin Reply / Quote ({order_id})",
        message=f"{note[:110]}{f' [Charge: {typed_charges}]' if typed_charges else ''}",
    )
    return {"order": serialize_buy_order(updated)}


@router.post("/buy-orders/{order_id}/issue-token")
def issue_aed_buy_token(order_id: str, body: SevenFieldToken):
    sb = get_supabase()
    existing = sb.table("buy_orders").select("*").eq("id", order_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    existing_row = existing.data[0]
    tok = body.model_dump()
    tok["amount"] = resolve_issued_token_amount(
        tok.get("amount"),
        existing_row.get("charges") or "",
        existing_row.get("total_amount"),
    )
    summary = (
        f"1. Denomination: {tok.get('denomination') or '-'}\n"
        f"2. Serial: {tok.get('serial') or '-'}\n"
        f"3. Name: {tok.get('name') or '-'}\n"
        f"4. Mobile number: {tok.get('mobile') or '-'}\n"
        f"5. City: {tok.get('city') or '-'}\n"
        f"6. Amount: {tok.get('amount') or '-'}\n"
        f"7. Remark: {tok.get('remark') or '-'}"
    )
    res = sb.table("buy_orders").update({
        "origin_token": tok,
        "client_agreed": True,
        "unread_by_admin": False,
        "token_summary": summary,
    }).eq("id", order_id).execute()
    reset_order_unread(order_id)
    ord_row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=ord_row["client_id"],
        client_name=ord_row["client_name"],
        event_type="accepted",
        category="buy",
        ref_id=order_id,
        target_view="pending",
        title=f"🎫 Request Accepted & Token Issued ({order_id})",
        message=f"Admin issued your 7-field token (Serial: {tok['serial']}) for {order_id}.",
    )
    return {"order": serialize_buy_order(ord_row)}


@router.post("/buy-orders/{order_id}/received-token-photo")
async def upload_buy_received_token_photo(order_id: str, file: UploadFile = File(...)):
    sb = get_supabase()
    existing = sb.table("buy_orders").select("*").eq("id", order_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    existing_row = existing.data[0]
    filename, url = await upload_file_to_storage(file, f"buy_admin_tokens/{order_id}")
    updates = {
        "admin_received_token_photo_name": filename,
        "admin_received_token_photo_url": url,
        "unread_by_admin": False,
        **tx_stamp(sb, token_uploaded_at=True),
    }
    # Uploading a photo no longer settles the order. It used to: if the
    # payment had been confirmed, this endpoint quietly flipped the status to
    # Completed, so an order could reach Completed without the admin ever
    # pressing the send button. Completing is now only ever done by
    # /complete, which the admin triggers deliberately.
    auto_completed = False
    res = sb.table("buy_orders").update(updates).eq("id", order_id).execute()
    ord_row = res.data[0]
    reset_order_unread(order_id)
    record_activity_notification(
        sb,
        target_role="client",
        client_id=ord_row["client_id"],
        client_name=ord_row["client_name"],
        event_type="completed" if auto_completed else "info",
        category="buy",
        ref_id=order_id,
        target_view="settled" if auto_completed else ("unsettled" if ord_row.get("payment_receipt_uploaded") else "pending"),
        title=f"🎉 Order Completed ({order_id})" if auto_completed else f"🖼️ Admin Uploaded Token Photo ({order_id})",
        message=(
            f"Admin uploaded final DXB token / delivery proof ({filename}). {order_id} moved to Completed!"
            if auto_completed
            else f"Admin uploaded received token photo ({filename}) for {order_id}."
        ),
    )
    return {"order": serialize_buy_order(ord_row)}


@router.post("/buy-orders/{order_id}/update-destination-token")
def admin_update_buy_destination_token(order_id: str, body: SevenFieldToken):
    sb = get_supabase()
    res = sb.table("buy_orders").update({
        "destination_token": body.model_dump(),
        "unread_by_admin": False,
    }).eq("id", order_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Order not found.")
    reset_order_unread(order_id)
    ord_row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=ord_row["client_id"],
        client_name=ord_row["client_name"],
        event_type="accepted",
        category="buy",
        ref_id=order_id,
        target_view="unsettled" if ord_row.get("payment_receipt_uploaded") else "pending",
        title=f"🎫 Token Updated & Verified by Admin ({order_id})",
        message=f"Admin updated/verified your receiving token (Serial: {body.serial}) for {order_id}.",
    )
    return {"order": serialize_buy_order(ord_row)}


# ---------------- SELL ORDERS ----------------

@router.post("/sell-orders/{sell_id}/mark-read")
def mark_sell_order_read(sell_id: str):
    sb = get_supabase()
    res = sb.table("sell_orders").update({"unread_by_admin": False}).eq("id", sell_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    reset_order_unread(sell_id)
    return {"order": serialize_sell_order(res.data[0])}


@router.post("/sell-orders/{sell_id}/reply")
def reply_sell_admin(sell_id: str, body: AdminReplyOrderRequest):
    sb = get_supabase()
    res = sb.table("sell_orders").select("*").eq("id", sell_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    row = res.data[0]
    note = body.admin_note.strip() or "Confirmed. Please agree to proceed and receive your 7-field payment token."
    # Only a charge the admin typed on THIS request belongs in the message.
    # The stored value is still carried into the column so an ordinary reply
    # does not wipe it, but reusing it for the text stamped
    # "[Extra Charge: ...]" onto every later post-token chat message.
    typed_charges = body.charges.strip()
    charges = typed_charges or row.get("charges") or ""
    convo = list(row.get("aed_conversation") or [])
    msg_item = {"sender": "Admin", "text": f"{note}{f' [Extra Charge: {typed_charges}]' if typed_charges else ''}"}
    if body.stage:
        msg_item["stage"] = body.stage
    convo.append(msg_item)
    patch = {
        "charges": charges,
        "admin_note": note,
        "aed_conversation": convo,
        "unread_by_admin": False,
    }
    # Only overwrite the payout city when the admin actually sent one, so an
    # ordinary reply does not wipe the city the client gave.
    if body.city is not None and body.city.strip():
        patch["city"] = body.city.strip()
    updated = sb.table("sell_orders").update(patch).eq("id", sell_id).execute().data[0]
    reset_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="info",
        category="sell",
        ref_id=sell_id,
        target_view="unsettled" if row.get("payment_receipt_uploaded") else "pending",
        title=f"💬 Admin Reply / Quote ({sell_id})",
        message=f"{note[:110]}{f' [Charge: {typed_charges}]' if typed_charges else ''}",
    )
    return {"order": serialize_sell_order(updated)}


@router.post("/sell-orders/{sell_id}/issue-token")
def issue_sell_token(sell_id: str, body: SevenFieldToken):
    sb = get_supabase()
    existing = sb.table("sell_orders").select("*").eq("id", sell_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    tok = body.model_dump()
    # This is the Dubai desk token, so it carries the AED figure, not the INR
    # payout. Indian city charges are not deducted from it: that would be the
    # wrong currency's arithmetic.
    tok["amount"] = resolve_issued_token_amount(
        tok.get("amount"),
        "",
        existing.data[0].get("amount_foreign"),
        suffix=" AED",
    )
    res = sb.table("sell_orders").update({
        "origin_token": tok,
        "client_agreed": True,
        "unread_by_admin": False,
        "dxb_token_issued": f"Serial: {tok['serial']} ({tok['city']})",
    }).eq("id", sell_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    reset_order_unread(sell_id)
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="accepted",
        category="sell",
        ref_id=sell_id,
        target_view="pending",
        title=f"🎫 Sell Request Accepted & Token Issued ({sell_id})",
        message=f"Admin issued your 7-field token (Serial: {tok['serial']}) for {sell_id}.",
    )
    return {"order": serialize_sell_order(row)}


@router.post("/sell-orders/{sell_id}/confirm-receipt")
def confirm_sell_receipt(sell_id: str):
    sb = get_supabase()
    res = sb.table("sell_orders").update({"payment_confirmed_by_admin": True}).eq("id", sell_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="accepted",
        category="sell",
        ref_id=sell_id,
        target_view="unsettled",
        title=f"✅ Token Payment Accepted ({sell_id})",
        message=f"Admin accepted and confirmed your token payment image on {sell_id}.",
    )
    return {"order": serialize_sell_order(row)}


@router.post("/sell-orders/{sell_id}/send-bank-details")
def send_sell_bank_details(sell_id: str):
    """Bank payout: send the client's own bank details back for confirmation.

    Used instead of issuing a second cash token once the DXB token payment is
    confirmed. The client must tick them off before Admin pays out.
    """
    sb = get_supabase()
    res = sb.table("sell_orders").select("*").eq("id", sell_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    row = res.data[0]
    if "bank" not in (row.get("settlement_mode") or "").lower():
        raise HTTPException(
            status_code=400,
            detail="This order is a cash-in-city settlement. Continue with the normal token flow.",
        )
    if not row.get("payment_confirmed_by_admin"):
        raise HTTPException(
            status_code=400,
            detail="Confirm the client's DXB token payment before sending bank details for confirmation.",
        )

    convo = list(row.get("aed_conversation") or [])
    convo.append({
        "sender": "Admin",
        "text": "Please confirm and check your details.",
        "stage": "post_token",
        "at": format_ist_short_time(),
    })
    updated = sb.table("sell_orders").update({
        "bank_details_sent_to_client": True,
        "bank_details_confirmed_by_client": False,
        "aed_conversation": convo,
        "unread_by_admin": False,
    }).eq("id", sell_id).execute().data[0]
    reset_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="info",
        category="sell",
        ref_id=sell_id,
        target_view="unsettled",
        title=f"\U0001F3E6 Confirm Your Bank Details ({sell_id})",
        message="Please confirm and check your details before Admin transfers the payment.",
    )
    return {"order": serialize_sell_order(updated)}


@router.post("/sell-orders/{sell_id}/received-token-photo")
async def upload_sell_received_token_photo(sell_id: str, file: UploadFile = File(...)):
    sb = get_supabase()
    existing = sb.table("sell_orders").select("*").eq("id", sell_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    existing_row = existing.data[0]
    filename, url = await upload_file_to_storage(file, f"sell_admin_tokens/{sell_id}")
    updates = {
        "admin_received_token_photo_name": filename,
        "admin_received_token_photo_url": url,
        "unread_by_admin": False,
        **tx_stamp(sb, token_uploaded_at=True),
    }
    # Same as the buy side: a photo upload records the photo and nothing
    # more. Settling is /complete's job alone.
    auto_completed = False
    res = sb.table("sell_orders").update(updates).eq("id", sell_id).execute()
    row = res.data[0]
    reset_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="completed" if auto_completed else "info",
        category="sell",
        ref_id=sell_id,
        target_view="settled" if auto_completed else ("unsettled" if row.get("payment_receipt_uploaded") else "pending"),
        title=f"🎉 Sell Order Completed ({sell_id})" if auto_completed else f"🖼️ Admin Uploaded Token Photo ({sell_id})",
        message=(
            f"Admin uploaded final token proof ({filename}). {sell_id} moved to Completed!"
            if auto_completed
            else f"Admin uploaded received token image ({filename}) for {sell_id}."
        ),
    )
    return {"order": serialize_sell_order(row)}


@router.post("/sell-orders/{sell_id}/update-destination-token")
def admin_update_sell_destination_token(sell_id: str, body: SevenFieldToken):
    sb = get_supabase()
    res = sb.table("sell_orders").update({
        "destination_token": body.model_dump(),
        "unread_by_admin": False,
    }).eq("id", sell_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    reset_order_unread(sell_id)
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="accepted",
        category="sell",
        ref_id=sell_id,
        target_view="unsettled" if row.get("payment_receipt_uploaded") else "pending",
        title=f"🎫 Token Updated & Verified by Admin ({sell_id})",
        message=f"Admin updated/verified your receiving token (Serial: {body.serial}) for {sell_id}.",
    )
    return {"order": serialize_sell_order(row)}


@router.post("/sell-orders/{sell_id}/complete")
async def complete_sell_order(sell_id: str, file: UploadFile = File(None)):
    sb = get_supabase()
    existing = sb.table("sell_orders").select("*").eq("id", sell_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    before = existing.data[0]
    if before.get("status") == "Completed Purchase":
        return {"order": serialize_sell_order(before)}
    _guard_completion(before, f"Sell order {sell_id}")
    filename = f"AED_Token_Proof_{sell_id}.png"
    url = ""
    if file is not None:
        filename, url = await upload_file_to_storage(file, f"sell_delivery/{sell_id}")
    res = sb.table("sell_orders").update({
        "delivery_screenshot_uploaded": True,
        "delivery_screenshot_file_name": filename,
        "delivery_screenshot_url": url,
        "status": "Completed Purchase",
        **tx_stamp(sb, completed_at=True),
    }).eq("id", sell_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="completed",
        category="sell",
        ref_id=sell_id,
        target_view="settled",
        title=f"🎉 Sell Request Completed ({sell_id})",
        message=f"Admin completed your sell order {sell_id} and uploaded proof.",
    )
    return {"order": serialize_sell_order(row)}


@router.post("/sell-orders/{sell_id}/cancel")
def cancel_sell_order(sell_id: str):
    sb = get_supabase()
    res = sb.table("sell_orders").select("*").eq("id", sell_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Sell order not found.")
    row = res.data[0]
    convo = list(row.get("aed_conversation") or [])
    convo.append({"sender": "Admin", "text": "Sell request declined / cancelled by Admin."})
    updated = sb.table("sell_orders").update({
        "status": "Cancelled",
        "aed_conversation": convo,
        "unread_by_admin": False,
    }).eq("id", sell_id).execute().data[0]
    reset_order_unread(sell_id)
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="declined",
        category="sell",
        ref_id=sell_id,
        target_view="pending",
        title=f"❌ Sell Request Declined / Cancelled ({sell_id})",
        message=f"Admin declined/cancelled your sell request ({sell_id}).",
    )
    return {"order": serialize_sell_order(updated)}


# ---------------- DOMESTIC TRANSFERS ----------------

@router.post("/domestic-transfers/{dt_id}/reply")
def reply_domestic_transfer(dt_id: str, body: AdminReplyOrderRequest):
    sb = get_supabase()
    if not body.charges.strip():
        raise HTTPException(status_code=400, detail="Please enter applicable Charges (INR).")
    existing = sb.table("domestic_transfers").select("*").eq("id", dt_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    row = existing.data[0]
    note = body.admin_note.strip() or "Confirmed. Proceed to agree and receive your Origin City token."
    updated = append_dt_chat(
        sb,
        row,
        "Admin",
        f"{note} [Charges: {body.charges.strip()}]",
        extra_updates={
            "charges": body.charges.strip(),
            "admin_note": note,
            "status": "Quoted",
            "unread_by_admin": False,
        },
    )
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="info",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"💬 Domestic Transfer Quote Sent ({dt_id})",
        message=f"Charges: {body.charges.strip()} • {note[:100]}",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/chat")
def admin_chat_domestic_transfer(dt_id: str, body: TextMessageRequest):
    sb = get_supabase()
    existing = sb.table("domestic_transfers").select("*").eq("id", dt_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    row = existing.data[0]
    updated = append_dt_chat(
        sb,
        row,
        "Admin",
        body.text.strip(),
        extra_updates={"unread_by_admin": False},
        stage=body.stage,
    )
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="info",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"💬 Admin Message ({dt_id})",
        message=body.text.strip()[:120],
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/mark-read")
def mark_domestic_transfer_read(dt_id: str):
    sb = get_supabase()
    res = sb.table("domestic_transfers").select("*").eq("id", dt_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    updated = update_dt_with_unread(sb, res.data[0], {"unread_by_admin": False}, reset=True)
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/issue-token")
def issue_domestic_token(dt_id: str, body: SevenFieldToken):
    sb = get_supabase()
    existing = sb.table("domestic_transfers").select("*").eq("id", dt_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    row = existing.data[0]
    tok = body.model_dump()
    tok["amount"] = resolve_issued_token_amount(
        tok.get("amount"),
        row.get("charges") or "",
        row.get("amount_inr"),
        row.get("weight_kg") or "",
    )
    updated = update_dt_with_unread(
        sb,
        row,
        {
            "origin_token": tok,
            "status": "Token Issued",
            "unread_by_admin": False,
        },
        reset=True,
    )
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="accepted",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"🎫 Origin Token Issued ({dt_id})",
        message=f"Admin accepted and issued {row['from_city']} token (Serial: {body.serial}).",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


@router.post("/domestic-transfers/{dt_id}/confirm-receipt")
def confirm_domestic_receipt(dt_id: str):
    sb = get_supabase()
    res = sb.table("domestic_transfers").update({"payment_confirmed_by_admin": True}).eq("id", dt_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="accepted",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"✅ Origin Payment Accepted ({dt_id})",
        message=f"Admin accepted and confirmed your paid token receipt for {dt_id}.",
    )
    return {"transfer": serialize_domestic_transfer(row)}


@router.post("/domestic-transfers/{dt_id}/received-token-photo")
async def upload_domestic_received_token_photo(dt_id: str, file: UploadFile = File(...)):
    sb = get_supabase()
    existing = sb.table("domestic_transfers").select("*").eq("id", dt_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    existing_row = existing.data[0]
    filename, url = await upload_file_to_storage(file, f"dt_admin_tokens/{dt_id}")
    updates = {
        "admin_received_token_photo_name": filename,
        "admin_received_token_photo_url": url,
        "unread_by_admin": False,
        **tx_stamp(sb, token_uploaded_at=True),
    }
    # As on the buy and sell sides: uploading the photo records the photo.
    # Settling a transfer is /complete's job, pressed by the admin.
    auto_completed = False
    res = sb.table("domestic_transfers").update(updates).eq("id", dt_id).execute()
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="completed" if auto_completed else "info",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"🎉 Domestic Transfer Completed ({dt_id})" if auto_completed else f"🖼️ Admin Uploaded Token Photo ({dt_id})",
        message=(
            f"Admin uploaded final token proof ({filename}). Domestic transfer {dt_id} is Completed!"
            if auto_completed
            else f"Admin uploaded received token image ({filename}) for {dt_id}."
        ),
    )
    return {"transfer": serialize_domestic_transfer(row)}


@router.post("/domestic-transfers/{dt_id}/update-destination-token")
def admin_update_domestic_destination_token(dt_id: str, body: SevenFieldToken):
    sb = get_supabase()
    res = sb.table("domestic_transfers").update({
        "destination_token": body.model_dump(),
        "unread_by_admin": False,
    }).eq("id", dt_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="accepted",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"🎫 Receiver Token Updated & Verified ({dt_id})",
        message=f"Admin updated/verified {row['to_city']} receiver token (Serial: {body.serial}) for {dt_id}.",
    )
    return {"transfer": serialize_domestic_transfer(row)}


@router.post("/domestic-transfers/{dt_id}/complete")
async def complete_domestic_transfer(dt_id: str, file: UploadFile = File(None)):
    sb = get_supabase()
    existing = sb.table("domestic_transfers").select("*").eq("id", dt_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    before = existing.data[0]
    if before.get("status") == "Completed":
        return {"transfer": serialize_domestic_transfer(before)}
    _guard_completion(before, f"Transfer {dt_id}")
    filename = f"delivery_proof_{dt_id}.png"
    url = ""
    if file is not None:
        filename, url = await upload_file_to_storage(file, f"dt_delivery/{dt_id}")
    res = sb.table("domestic_transfers").update({
        "delivery_screenshot_uploaded": True,
        "delivery_screenshot_file_name": filename,
        "delivery_screenshot_url": url,
        "status": "Completed",
        **tx_stamp(sb, completed_at=True),
    }).eq("id", dt_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    row = res.data[0]
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="completed",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"🎉 Domestic Transfer Completed ({dt_id})",
        message=f"Admin completed domestic transfer {dt_id} ({row['from_city']} -> {row['to_city']}).",
    )
    return {"transfer": serialize_domestic_transfer(row)}


@router.post("/domestic-transfers/{dt_id}/cancel")
def cancel_domestic_transfer(dt_id: str):
    sb = get_supabase()
    existing = sb.table("domestic_transfers").select("*").eq("id", dt_id).limit(1).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Domestic transfer not found.")
    row = existing.data[0]
    updated = append_dt_chat(
        sb,
        row,
        "Admin",
        "Domestic transfer declined / cancelled by Admin.",
        extra_updates={"status": "Cancelled", "unread_by_admin": False},
    )
    record_activity_notification(
        sb,
        target_role="client",
        client_id=row["client_id"],
        client_name=row["client_name"],
        event_type="declined",
        category="domestic",
        ref_id=dt_id,
        target_view="domestic-transfers",
        title=f"❌ Domestic Transfer Declined ({dt_id})",
        message=f"Admin declined/cancelled domestic transfer {dt_id} ({row['from_city']} -> {row['to_city']}).",
    )
    return {"transfer": serialize_domestic_transfer(updated)}


# ---------------- 8 & 9. CLIENTS & GROUPS ----------------

@router.get("/clients")
def list_clients():
    sb = get_supabase()
    rows = sb.table("clients").select("*").order("created_at", desc=False).execute().data or []
    return {"clients": [serialize_client(c) for c in rows]}


@router.post("/clients")
def create_client(body: ClientCreateRequest):
    sb = get_supabase()
    existing = sb.table("clients").select("id").ilike("username", body.username.strip()).limit(1).execute().data
    if existing:
        raise HTTPException(status_code=409, detail="Username already exists.")
    # No PIN uniqueness check here on purpose: this is a starter PIN for a client
    # who has not completed first-time setup, and such a PIN can never resolve a
    # PIN-only login. Admins can therefore reuse one default PIN for every new
    # client. Uniqueness is enforced later, when the client picks their own PIN.

    code = _next_code(sb, "clients", "code", "CL-", 101)
    grp_id = None
    if body.group_name.strip():
        grp = sb.table("groups").select("id").eq("name", body.group_name.strip()).limit(1).execute().data
        if grp:
            grp_id = grp[0]["id"]

    row = {
        "code": code,
        "username": body.username.strip(),
        "password_hash": hash_secret(body.password),
        "pin_hash": hash_secret(body.pin.strip()),
        "first_login_completed": False,
        "must_change_password": body.must_change_password,
        "email": body.email.strip() or "client@sstw.in",
        "phone": body.phone.strip() or "+91 90000 00000",
        "referred_by": body.referred_by.strip() or "Admin Direct",
        "group_id": grp_id,
        "group_name": body.group_name.strip(),
        "status": "Active",
        "two_factor_enabled": False,
    }
    inserted = sb.table("clients").insert(row).execute().data[0]
    return {"client": serialize_client(inserted)}


@router.get("/clients/{client_code}/profile-logs")
def admin_list_client_profile_logs(client_code: str):
    sb = get_supabase()
    res = sb.table("clients").select("id").eq("code", client_code).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Client not found.")
    return {"logs": get_client_profile_logs(sb, res.data[0]["id"])}


@router.put("/clients/{client_code}")
def update_client(client_code: str, body: ClientUpdateRequest):
    sb = get_supabase()
    prev_rows = sb.table("clients").select("*").eq("code", client_code).limit(1).execute().data
    if not prev_rows:
        raise HTTPException(status_code=404, detail="Client not found.")
    prev = prev_rows[0]

    updates: dict = {}
    changes: list[tuple[str, str, str]] = []
    if body.username is not None and body.username.strip():
        new_u = body.username.strip()
        if new_u != (prev.get("username") or "").strip():
            updates["username"] = new_u
            changes.append(("Username", prev.get("username") or "", new_u))
    if body.email is not None:
        new_e = body.email.strip()
        if new_e != (prev.get("email") or "").strip():
            updates["email"] = new_e
            changes.append(("Email ID", prev.get("email") or "", new_e))
    if body.phone is not None:
        new_p = body.phone.strip()
        if new_p != (prev.get("phone") or "").strip():
            updates["phone"] = new_p
            changes.append(("Mobile Number", prev.get("phone") or "", new_p))
    if body.referred_by is not None:
        new_r = body.referred_by.strip()
        if new_r != (prev.get("referred_by") or "").strip():
            updates["referred_by"] = new_r
            changes.append(("Referred By", prev.get("referred_by") or "", new_r))
    if body.group_name is not None:
        new_g = body.group_name.strip()
        if new_g != (prev.get("group_name") or "").strip():
            updates["group_name"] = new_g
            grp = sb.table("groups").select("id").eq("name", new_g).limit(1).execute().data
            updates["group_id"] = grp[0]["id"] if grp else None
            changes.append(("Group Name", prev.get("group_name") or "", new_g))

    if not updates:
        return {"client": serialize_client(prev)}

    res = sb.table("clients").update(updates).eq("code", client_code).execute()
    updated = res.data[0]
    ttl_invalidate(f"auth_client:{updated['id']}")
    for field_name, old_val, new_val in changes:
        record_client_profile_change(sb, updated, field_name, old_val, new_val, "Admin")
    return {"client": serialize_client(updated)}


@router.post("/clients/{client_code}/toggle-lock")
def toggle_client_lock(client_code: str):
    sb = get_supabase()
    res = sb.table("clients").select("*").eq("code", client_code).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Client not found.")
    c = res.data[0]
    new_status = "Locked" if c.get("status") == "Active" else "Active"
    updated = sb.table("clients").update({"status": new_status}).eq("code", client_code).execute().data[0]
    ttl_invalidate(f"auth_client:{updated['id']}")
    return {"client": serialize_client(updated)}


@router.post("/clients/{client_code}/change-password")
def admin_change_client_password(client_code: str, body: AdminClientPasswordRequest):
    sb = get_supabase()
    res = sb.table("clients").update({"password_hash": hash_secret(body.password)}).eq("code", client_code).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Client not found.")
    updated = res.data[0]
    ttl_invalidate(f"auth_client:{updated['id']}")
    record_client_profile_change(sb, updated, "Password", "••••••", "Reset by Admin", "Admin")
    return {"client": serialize_client(updated)}


@router.post("/clients/{client_code}/reset-pin")
def admin_reset_client_pin(client_code: str, body: AdminClientPinRequest):
    sb = get_supabase()
    target = sb.table("clients").select("id,first_login_completed").eq("code", client_code).limit(1).execute().data
    if not target:
        raise HTTPException(status_code=404, detail="Client not found.")
    # No uniqueness check: the admin may hand the same PIN, 1234 included, to
    # as many clients as they like. The PIN is a screen lock on that client's
    # own device, not an identifier.
    res = sb.table("clients").update({
        "pin_hash": hash_secret(body.pin.strip()),
        "failed_pin_attempts": 0,
    }).eq("code", client_code).execute()
    updated = res.data[0]
    ttl_invalidate(f"auth_client:{target[0]['id']}")
    record_client_profile_change(sb, updated, "4-Digit PIN", "••••", "Reset by Admin", "Admin")
    return {"client": serialize_client(updated)}


@router.get("/groups")
def list_groups():
    sb = get_supabase()
    rows = sb.table("groups").select("*").order("created_at", desc=False).execute().data or []
    return {
        "groups": [
            {
                "id": g["code"],
                "name": g["name"],
                "holderName": g["holder_name"],
                "mobile": g["mobile"],
                "email": g["email"],
            }
            for g in rows
        ]
    }


@router.post("/groups")
def create_group(body: GroupCreateRequest):
    sb = get_supabase()
    code = _next_code(sb, "groups", "code", "GRP-", 1)
    row = {
        "code": code,
        "name": body.name.strip(),
        "holder_name": body.holder_name.strip(),
        "mobile": body.mobile.strip() or "+91 90000 00000",
        "email": body.email.strip(),
    }
    inserted = sb.table("groups").insert(row).execute().data[0]
    return {
        "group": {
            "id": inserted["code"],
            "name": inserted["name"],
            "holderName": inserted["holder_name"],
            "mobile": inserted["mobile"],
            "email": inserted["email"],
        }
    }


# ---------------- 10. TOKEN POOL ----------------

def _serialize_token(t: dict, used_where: str = "") -> dict:
    status_val = t["status"]
    if not used_where:
        if status_val == "Used":
            used_where = "Used by Admin"
        elif status_val == "Assigned":
            used_where = "USDT Sale"
    return {
        "id": t["id"],
        "productId": t.get("product_id") or "open",
        "denomination": t["denomination"],
        "serialNumber": t["serial_number"],
        "name": t["holder_name"],
        "mobile": t["mobile"],
        "city": t["city"],
        "amount": t["amount"],
        "remarks": t["remarks"],
        "status": status_val,
        "usedWhere": used_where,
        "returnedStar": bool(t.get("returned_star", False)),
    }


@router.get("/tokens")
def list_tokens():
    sb = get_supabase()
    res = run_parallel({
        "tokens": lambda: sb.table("tokens").select("*").order("created_at", desc=False).execute().data or [],
        "orders": lambda: sb.table("buy_orders").select("id,token_id,product_name").neq("token_id", "").execute().data or [],
    })
    order_by_tok = {}
    for o in res["orders"]:
        tid = o.get("token_id")
        if tid:
            pname = o.get("product_name") or "USDT"
            order_by_tok[tid] = f"{pname} Sale ({o['id']})"
    return {
        "tokens": [
            _serialize_token(t, order_by_tok.get(t["id"], "") if t["status"] == "Assigned" else "")
            for t in res["tokens"]
        ]
    }


@router.post("/tokens")
def create_token(body: TokenPoolCreateRequest):
    sb = get_supabase()
    tok_id = _next_code(sb, "tokens", "id", "TOK-", 901)
    row = {
        "id": tok_id,
        "product_id": "open",
        "denomination": body.denomination.strip() or "₹10 Note",
        "serial_number": body.serial_number.strip(),
        "holder_name": body.holder_name.strip() or "Desk Holder",
        "mobile": body.mobile.strip() or "+91 90000 00000",
        "city": body.city.strip() or "Jaipur",
        "amount": body.amount.strip() or "Open / Match Order",
        "remarks": body.remarks.strip() or "Open Token Pool",
        "status": "Open",
        "returned_star": False,
    }
    inserted = sb.table("tokens").insert(row).execute().data[0]
    return {"token": _serialize_token(inserted)}


@router.put("/tokens/{token_id}")
def update_token(token_id: str, body: TokenPoolCreateRequest):
    sb = get_supabase()
    res = sb.table("tokens").update({
        "denomination": body.denomination.strip(),
        "serial_number": body.serial_number.strip(),
        "holder_name": body.holder_name.strip(),
        "mobile": body.mobile.strip(),
        "city": body.city.strip(),
        "amount": body.amount.strip(),
        "remarks": body.remarks.strip(),
    }).eq("id", token_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Token not found.")
    return {"token": _serialize_token(res.data[0])}


@router.post("/tokens/{token_id}/use")
def mark_token_used(token_id: str):
    sb = get_supabase()
    res = sb.table("tokens").update({"status": "Used"}).eq("id", token_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Token not found.")
    return {"token": _serialize_token(res.data[0], "Used by Admin")}


@router.post("/tokens/{token_id}/restore")
def restore_token_to_saved(token_id: str):
    sb = get_supabase()
    res = sb.table("tokens").update({"status": "Open", "returned_star": False}).eq("id", token_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Token not found.")
    return {"token": _serialize_token(res.data[0])}


# ---------------- 11. NOTICE FLYERS ----------------

@router.get("/flyers")
def admin_list_flyers():
    sb = get_supabase()
    rows = sb.table("notice_flyers").select("*").order("created_at", desc=True).execute().data or []
    return {
        "flyers": [
            {
                "id": f["id"],
                "title": f["title"],
                "targetChannel": f["target_channel"],
                "targetSection": f["target_section"],
                "placement": get_flyer_placement(f),
                "isActive": bool(f.get("is_active", True)),
                "message": f["message"],
                "createdAt": f.get("created_at_label") or "",
            }
            for f in rows
        ]
    }


@router.post("/flyers")
def admin_create_flyer(body: FlyerCreateRequest):
    sb = get_supabase()
    fly_id = f"FLY-{uuid.uuid4().hex[:8].upper()}"
    set_flyer_placement_fallback(fly_id, body.placement)
    row = {
        "id": fly_id,
        "title": body.title.strip(),
        "target_channel": body.target_channel,
        "target_section": body.target_section,
        "message": body.message.strip(),
        "is_active": bool(body.is_active),
        "created_at_label": format_ist_label(),
    }
    try:
        inserted = sb.table("notice_flyers").insert({**row, "placement": body.placement}).execute().data[0]
    except Exception:
        inserted = sb.table("notice_flyers").insert(row).execute().data[0]
    ttl_invalidate("flyers_active")
    return {
        "flyer": {
            "id": inserted["id"],
            "title": inserted["title"],
            "targetChannel": inserted["target_channel"],
            "targetSection": inserted["target_section"],
            "placement": get_flyer_placement(inserted),
            "isActive": bool(inserted.get("is_active", True)),
            "message": inserted["message"],
            "createdAt": inserted.get("created_at_label") or "",
        }
    }


@router.post("/flyers/{flyer_id}/toggle")
def admin_toggle_flyer(flyer_id: str):
    sb = get_supabase()
    cur = sb.table("notice_flyers").select("*").eq("id", flyer_id).limit(1).execute().data
    if not cur:
        raise HTTPException(status_code=404, detail="Notice flyer not found.")
    next_active = not bool(cur[0].get("is_active", True))
    updated = sb.table("notice_flyers").update({"is_active": next_active}).eq("id", flyer_id).execute().data[0]
    ttl_invalidate("flyers_active")
    return {
        "flyer": {
            "id": updated["id"],
            "title": updated["title"],
            "targetChannel": updated["target_channel"],
            "targetSection": updated["target_section"],
            "placement": get_flyer_placement(updated),
            "isActive": bool(updated.get("is_active", True)),
            "message": updated["message"],
            "createdAt": updated.get("created_at_label") or "",
        }
    }


@router.delete("/flyers/clear")
def admin_clear_all_flyers():
    sb = get_supabase()
    sb.table("notice_flyers").delete().neq("id", "").execute()
    ttl_invalidate("flyers_active")
    return {"ok": True}


@router.delete("/flyers/{flyer_id}")
def admin_delete_flyer(flyer_id: str):
    sb = get_supabase()
    sb.table("notice_flyers").delete().eq("id", flyer_id).execute()
    ttl_invalidate("flyers_active")
    return {"ok": True}


# ---------------- FAQ BUILDER ----------------

def _faq_rows(sb) -> list:
    """Every FAQ, drafts included.

    Empty if the table has not been created yet: this is part of /bootstrap,
    where run_parallel re-raises, so a missing table would stop the whole
    admin panel from loading instead of just showing no FAQs.
    """
    try:
        return (
            sb.table("faqs")
            .select("*")
            .order("sort_order", desc=False)
            .order("created_at", desc=False)
            .execute()
            .data
            or []
        )
    except Exception:
        return []


@router.get("/faqs")
def admin_list_faqs():
    sb = get_supabase()
    return {"faqs": [serialize_faq(f) for f in _faq_rows(sb)]}


def _faq_patch(body: FaqSaveRequest) -> dict:
    q_en = body.question_en.strip()
    q_hi = body.question_hi.strip()
    if not q_en and not q_hi:
        raise HTTPException(
            status_code=400,
            detail="Please enter the question in English or in Hindi (at least one).",
        )
    return {
        "question_en": q_en,
        "answer_en": body.answer_en.strip(),
        "question_hi": q_hi,
        "answer_hi": body.answer_hi.strip(),
        "category": (body.category or "General").strip() or "General",
        "sort_order": int(body.sort_order or 1),
        "is_published": bool(body.is_published),
    }


@router.post("/faqs")
def admin_create_faq(body: FaqSaveRequest):
    sb = get_supabase()
    row = {
        "id": f"FAQ-{uuid.uuid4().hex[:8].upper()}",
        **_faq_patch(body),
        "created_at_label": format_ist_label(),
    }
    inserted = sb.table("faqs").insert(row).execute().data[0]
    ttl_invalidate("faqs_published")
    return {"faq": serialize_faq(inserted)}


@router.put("/faqs/{faq_id}")
def admin_update_faq(faq_id: str, body: FaqSaveRequest):
    sb = get_supabase()
    res = sb.table("faqs").update(_faq_patch(body)).eq("id", faq_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="FAQ not found.")
    ttl_invalidate("faqs_published")
    return {"faq": serialize_faq(res.data[0])}


@router.post("/faqs/{faq_id}/toggle")
def admin_toggle_faq(faq_id: str):
    """Publish or unpublish without deleting, so a draft can be held back."""
    sb = get_supabase()
    cur = sb.table("faqs").select("*").eq("id", faq_id).limit(1).execute().data
    if not cur:
        raise HTTPException(status_code=404, detail="FAQ not found.")
    next_state = not bool(cur[0].get("is_published", True))
    updated = sb.table("faqs").update({"is_published": next_state}).eq("id", faq_id).execute().data[0]
    ttl_invalidate("faqs_published")
    return {"faq": serialize_faq(updated)}


@router.delete("/faqs/{faq_id}")
def admin_delete_faq(faq_id: str):
    sb = get_supabase()
    sb.table("faqs").delete().eq("id", faq_id).execute()
    ttl_invalidate("faqs_published")
    return {"ok": True}


# ---------------- 12. CHATBOT LOGS ----------------

@router.get("/chats")
def admin_list_chats():
    sb = get_supabase()
    res = run_parallel({
        "clients": lambda: sb.table("clients").select("id,code,username").execute().data or [],
        "rows": lambda: sb.table("chat_messages").select("*").order("created_at", desc=False).execute().data or [],
    })
    code_by_uuid = {c["id"]: c["code"] for c in res["clients"]}
    return {
        "messages": [
            {
                "id": m["id"],
                "clientId": code_by_uuid.get(m["client_id"], m["client_id"]),
                "clientName": m["client_name"],
                "source": m["source"],
                "sender": m["sender"],
                "text": m["text"],
                "timestamp": m.get("timestamp_label") or "",
                "unreadByAdmin": bool(m.get("unread_by_admin", False)),
            }
            for m in res["rows"]
        ]
    }


@router.post("/chats/{client_code}/reply")
def admin_reply_chat(request: Request, client_code: str, body: TextMessageRequest):
    sb = get_supabase()
    c_res = sb.table("clients").select("*").eq("code", client_code).limit(1).execute()
    if not c_res.data:
        raise HTTPException(status_code=404, detail="Client not found.")
    client = c_res.data[0]
    # Addressed to one client, so only their phone and the admin's own screen
    # need to hear about it.
    request.state.change_client_id = client["id"]
    msg = {
        "id": f"MSG-{uuid.uuid4().hex[:8].upper()}",
        "client_id": client["id"],
        "client_name": client["username"],
        "source": "Admin Desk",
        "sender": "admin",
        "text": body.text.strip(),
        "timestamp_label": f"{format_ist_short_time()} (Admin)",
        "unread_by_admin": False,
    }
    # Clearing the unread marks, storing the reply and notifying the client are
    # independent of one another, so they go together instead of one after the
    # other. The reply is written with unread_by_admin already False, so it does
    # not matter whether the clearing update sees it.
    notify = partial(
        record_activity_notification,
        sb,
        target_role="client",
        client_id=client["id"],
        client_name=client["username"],
        event_type="info",
        category="chat",
        ref_id=client_code,
        target_view="chat",
        title="💬 Help Chat Reply from Admin",
        message=body.text.strip()[:120],
    )
    run_parallel({
        "clear": lambda: sb.table("chat_messages")
            .update({"unread_by_admin": False}).eq("client_id", client["id"]).execute(),
        "insert": lambda: sb.table("chat_messages").insert(msg).execute(),
        "notify": notify,
    })
    return admin_list_chats()


@router.post("/chats/{client_code}/mark-read")
def admin_mark_chat_read(request: Request, client_code: str):
    sb = get_supabase()
    c_res = sb.table("clients").select("id").eq("code", client_code).limit(1).execute()
    if not c_res.data:
        raise HTTPException(status_code=404, detail="Client not found.")
    # Clearing the admin's own unread marks changes nothing the client can
    # see, but it is scoped all the same so no other client is woken by it.
    request.state.change_client_id = c_res.data[0]["id"]
    sb.table("chat_messages").update({"unread_by_admin": False}).eq("client_id", c_res.data[0]["id"]).execute()
    return {"ok": True}


# ---------------- 13. ATTENDANCE ----------------

@router.get("/attendance")
def admin_list_attendance():
    sb = get_supabase()
    return {"logs": get_attendance_logs(sb), "liveClients": get_live_clients()}


@router.post("/attendance/mark-read")
def admin_mark_attendance_read():
    sb = get_supabase()
    mark_attendance_read(sb)
    return {"ok": True}
