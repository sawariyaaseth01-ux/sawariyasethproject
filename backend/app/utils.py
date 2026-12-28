from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta
import re
import threading
import time as pytime
import uuid
from zoneinfo import ZoneInfo
from fastapi import HTTPException

from app import push as push_service
from app.supabase_client import get_supabase

_CACHE_LOCK = threading.Lock()
_TTL_CACHE: dict[str, tuple[float, object]] = {}


def ttl_get(key: str):
    with _CACHE_LOCK:
        entry = _TTL_CACHE.get(key)
        if not entry:
            return None
        expires_at, value = entry
        if pytime.monotonic() > expires_at:
            _TTL_CACHE.pop(key, None)
            return None
        return value


def ttl_set(key: str, value: object, ttl_seconds: float) -> None:
    with _CACHE_LOCK:
        _TTL_CACHE[key] = (pytime.monotonic() + ttl_seconds, value)


def reset_in_process_fallbacks() -> None:
    """Clear the in-process fallbacks these helpers keep when a write fails.

    They live for the life of the process, which is right in production and
    wrong in a test run: one test's domestic-transfer chat was still in
    _DT_CHAT_FALLBACK when the next test reused the same transfer id, so that
    test saw five messages where it had sent three. Tests call this in setUp.
    """
    global _TRADING_PAUSED_FALLBACK, _ACTIVITY_NOTIFS_TABLE_DISABLED
    with _CACHE_LOCK:
        _TTL_CACHE.clear()
    with _TRADING_PAUSED_LOCK:
        _TRADING_PAUSED_FALLBACK = False
    with _PRODUCT_STOCK_SIDE_LOCK:
        _PRODUCT_STOCK_SIDE_FALLBACK.clear()
    # Subscribed devices are kept in process too when the table is missing,
    # so one test's phone would still be listening in the next.
    push_service.reset_for_tests()
    with _ORDER_UNREAD_LOCK:
        _ORDER_UNREAD_FALLBACK.clear()
    with _FLYER_PLACEMENT_LOCK:
        _FLYER_PLACEMENT_FALLBACK.clear()
    with _DT_CHAT_LOCK:
        _DT_CHAT_FALLBACK.clear()
    with _DT_UNREAD_LOCK:
        _DT_UNREAD_FALLBACK.clear()
    with _ATTENDANCE_LOCK:
        _ATTENDANCE_FALLBACK.clear()
    with _ACTIVE_CLIENTS_LOCK:
        _ACTIVE_CLIENTS.clear()
    with _PROFILE_LOGS_LOCK:
        _PROFILE_LOGS_FALLBACK.clear()
    with _RATE_HISTORY_LOCK:
        _RATE_HISTORY_FALLBACK.clear()
    with _ACTIVITY_NOTIFS_LOCK:
        _ACTIVITY_NOTIFS_FALLBACK.clear()
        _ACTIVITY_NOTIFS_TABLE_DISABLED = False


def ttl_invalidate(*prefixes: str) -> None:
    with _CACHE_LOCK:
        if not prefixes:
            _TTL_CACHE.clear()
            return
        for k in list(_TTL_CACHE.keys()):
            if any(k.startswith(p) for p in prefixes):
                _TTL_CACHE.pop(k, None)


def run_parallel(tasks: dict) -> dict:
    """Runs zero-arg callables concurrently and returns {name: result}."""
    results = {}
    with ThreadPoolExecutor(max_workers=min(12, max(1, len(tasks)))) as pool:
        futures = {name: pool.submit(fn) for name, fn in tasks.items()}
        for name, fut in futures.items():
            results[name] = fut.result()
    return results

IST_TZ = ZoneInfo("Asia/Kolkata")

DEFAULT_TERMS_CONDITIONS = [
    {"title": "Operating Hours:", "text": "Our service operates Monday through Saturday from 11:30 AM to 7:00 PM IST. We are closed on Sundays and National Holidays."},
    {"title": "After-Hours Purchases:", "text": "Purchases cannot be made outside of operating hours, including on Sundays and holidays."},
    {"title": "Token Payments:", "text": "An admin-issued Token: submit your purchase request (Pending Purchase), receive the Raja Token from Admin, upload your paid token image to move the order to Unsettled Purchase, and await Admin payment confirmation for final completion (Completed Purchase)."},
    {"title": "Pending Purchases & Refunds:", "text": "If your order moves to a \"pending\" status after payment due to server issues or unforeseen circumstances, refunds will be processed within a maximum of 24 hours, regardless of Sundays or National Holidays."},
    {"title": "Referral-Only Access:", "text": "This platform is 100% secure and operates strictly on a referral basis; outside clients are not accepted."},
    {"title": "Selling Products to Us:", "text": "To sell your products to us at our displayed rates, you must first contact your upline referral. We are fully committed to honoring our listed prices, provided your upline confirms the transaction and guarantees the product's authenticity. Without upline confirmation, we will not purchase any products."},
    {"title": "Privacy:", "text": "We maintain strict confidentiality and never disclose your personal details or transaction history to third parties."},
    {"title": "Customer Support:", "text": "For purchase issues or inquiries, chat bot is there to help you out. If chat bot is not able to help you, you can go for WhatsApp helpline chat during working hours only. Phone calls are not accepted on the helpline chat; however, for major issues, a senior representative will call you directly to resolve the matter."},
    {"title": "Disputes:", "text": "In the event of any dispute, we reserve all rights, and our decision shall be final."},
]

DEFAULT_WALLET_SAFETY = [
    {"title": "Keep your wallet private:", "text": "Never share or make your wallet details public on any platform."},
    {"title": "Use a dedicated device:", "text": "Store your wallet on a device that is not used for general internet browsing or other online activities."},
    {"title": "Beware of unrealistic offers:", "text": "Stay away from fraudsters who try to lure you in with unusually high returns or rates that seem too good to be true."},
    {"title": "Keep software updated:", "text": "Use trusted, secure wallets and always keep your software up to date to protect against hackers."},
    {"title": "Avoid in-person deals with strangers:", "text": "Do not conduct face-to-face (\"table-to-table\") transactions with unknown individuals."},
    {"title": "Verify wallet address requests:", "text": "Do not share your wallet address—even with a friend—if they suddenly ask for it for the first time to receive a deposit from an unknown source."},
    {"title": "Ignore suspicious prompts:", "text": "Never click \"Yes,\" \"No,\" or approve any prompt if someone asks you to check or verify a small test transfer."},
    {"title": "Stay vigilant:", "text": "Your own awareness and presence of mind are the best defenses for keeping your wallet safe."},
]


def now_ist() -> datetime:
    return datetime.now(IST_TZ)


def format_ist_label(dt: datetime | None = None) -> str:
    d = dt or now_ist()
    return d.strftime("%d %b, %I:%M %p IST").lstrip("0")


def format_ist_short_time(dt: datetime | None = None) -> str:
    d = dt or now_ist()
    return d.strftime("%I:%M %p IST").lstrip("0")


# ---------------------------------------------------------------------------
# Transaction timestamps (points 23 and 24)
# ---------------------------------------------------------------------------
#
# created_at_label stores a frozen phrase like "Today, 2:30 PM IST", so an
# order placed last week still reads "Today". These read the real timestamptz
# columns instead and format them fresh, which is why a date appears at all.

_TX_STAMP_COLUMNS_OK: bool | None = None
_TX_STAMP_LOCK = threading.Lock()

TX_STAMP_FIELDS = ("moved_at", "token_uploaded_at", "completed_at")


def tx_stamps_enabled(sb) -> bool:
    """Whether the live database has the timestamp columns yet.

    Probed once per process rather than assumed, so this code can be
    deployed before the migration is run: until the columns land every
    stamp is simply skipped and orders carry on working, exactly as the
    single-session column does.
    """
    global _TX_STAMP_COLUMNS_OK
    if _TX_STAMP_COLUMNS_OK is None:
        with _TX_STAMP_LOCK:
            if _TX_STAMP_COLUMNS_OK is None:
                try:
                    sb.table("buy_orders").select("completed_at").limit(1).execute()
                    _TX_STAMP_COLUMNS_OK = True
                except Exception:
                    _TX_STAMP_COLUMNS_OK = False
    return _TX_STAMP_COLUMNS_OK


def tx_stamp(sb, **fields) -> dict:
    """Timestamp columns to merge into an order update.

    Call it inline: `sb.table(...).update({..., **tx_stamp(sb, completed_at=True)})`.
    Pass True for "now"; an empty dict comes back when the columns are not
    there, so the surrounding update is unchanged.
    """
    if not tx_stamps_enabled(sb):
        return {}
    stamp = now_ist().isoformat()
    return {k: (stamp if v is True else v) for k, v in fields.items() if v}


def format_ist_stamp(value) -> str:
    """A stored timestamp as the admin reads it: 22 Dec 2026, 02:30 PM.

    Empty string for a row that has no stamp for this step, so the UI can
    simply leave that line out rather than print a wrong or invented time.
    """
    if not value:
        return ""
    if isinstance(value, datetime):
        dt = value
    else:
        raw = str(value).strip()
        if not raw:
            return ""
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            return ""
    if dt.tzinfo is None:
        # Postgres hands back UTC for a timestamptz; a naive value is UTC too.
        dt = dt.replace(tzinfo=ZoneInfo("UTC"))
    return dt.astimezone(IST_TZ).strftime("%d %b %Y, %I:%M %p")


def tx_stamp_fields(row: dict) -> dict:
    """The four moments of a transaction, formatted, for a serializer."""
    return {
        "createdAtFull": format_ist_stamp(row.get("created_at")),
        "movedAt": format_ist_stamp(row.get("moved_at")),
        "tokenUploadedAt": format_ist_stamp(row.get("token_uploaded_at")),
        "completedAt": format_ist_stamp(row.get("completed_at")),
    }


def parse_hhmm(hhmm: str) -> time:
    parts = (hhmm or "11:30").split(":")
    return time(int(parts[0]), int(parts[1]))


def format_inr_amount(val: float) -> str:
    """Format a number in Indian numbering format matching frontend formatINR (e.g., ₹ 1,24,400.00)."""
    num = float(val or 0.0)
    sign = "-" if num < 0 else ""
    num = abs(num)
    whole_str, dec_str = f"{num:.2f}".split(".")
    if len(whole_str) > 3:
        last3 = whole_str[-3:]
        rest = whole_str[:-3]
        groups = []
        while len(rest) > 2:
            groups.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.insert(0, rest)
        whole_fmt = ",".join(groups) + "," + last3
    else:
        whole_fmt = whole_str
    return f"{sign}₹ {whole_fmt}.{dec_str}"


def parse_charge_amount(charges: str, weight_kg: str = "") -> float | None:
    raw = str(charges or "").strip()
    if not raw or re.search(r"delhi\s*=|/|\bor\b", raw, re.I):
        return None
    cleaned = raw.replace(",", "")
    matches = re.findall(r"\d+(?:\.\d+)?", cleaned)
    if len(matches) != 1:
        return None
    val = float(matches[0])
    if val <= 0:
        return None
    if re.search(r"per\s*(?:kg|kilogram)", raw, re.I):
        w_matches = re.findall(r"\d+(?:\.\d+)?", str(weight_kg or "").replace(",", ""))
        if not w_matches:
            return None
        return round(val * float(w_matches[0]), 2)
    if re.search(r"per\s*(?:unit|gram)", raw, re.I):
        return None
    return round(val, 2)


def compute_charge_breakdown(charges: str, base_amount: float | int | None, weight_kg: str = ""):
    real_amt = float(base_amount or 0)
    charge_val = parse_charge_amount(charges, weight_kg)
    if charge_val is None or real_amt <= 0:
        return None
    return (charge_val, real_amt, round(real_amt + charge_val, 2))


def return_token_to_saved_pool(sb, order_row: dict) -> str:
    """Put a cancelled order's token back in Saved Tokens. Returns its id.

    Orders that drew a token from the pool carry token_id. An AED token the
    admin typed in by hand does not, so the token is matched on its serial
    instead -- otherwise a token issued that way would stay Used forever and
    quietly drain the pool.
    """
    token_id = str(order_row.get("token_id") or "").strip()
    if not token_id:
        origin = order_row.get("origin_token") or {}
        serial = str(origin.get("serial") or "").strip()
        if not serial:
            return ""
        try:
            found = sb.table("tokens").select("id").eq("serial_number", serial).limit(1).execute().data or []
        except Exception:
            return ""
        if not found:
            return ""
        token_id = found[0]["id"]
    try:
        sb.table("tokens").update({"status": "Open", "returned_star": True}).eq("id", token_id).execute()
    except Exception:
        return ""
    return token_id


def resolve_issued_token_amount(
    raw_amount: str,
    charges: str,
    base_amount: float | int | None,
    weight_kg: str = "",
    suffix: str = "",
) -> str:
    """The amount a token handed to a client should carry.

    A token sitting in the pool holds "Open / Match Order", because its amount
    is only known once it is matched to an order. That placeholder reached
    clients: the guard that replaced it only ran when the order had extra
    charges, so an order with no charges, which is the ordinary case, showed
    "Amount: Open / Match Order" against a real payable.

    What the admin typed is kept. It is replaced when it is blank, when it is
    a pool placeholder, or when it is the pre-charges base, which would bill
    the client less than they owe.
    """
    typed = str(raw_amount or "").strip()
    breakdown = compute_charge_breakdown(charges or "", base_amount, weight_kg)
    if breakdown:
        _, base_val, payable = breakdown
    else:
        base_val = float(base_amount or 0)
        payable = base_val
    if payable <= 0:
        # Nothing trustworthy to fall back to, so leave the admin's text be.
        return typed

    computed = f"{base_val:,.0f}{suffix}" if suffix else format_inr_amount(payable)

    if not typed:
        return computed
    lowered = typed.lower()
    if lowered.startswith("open") or "match order" in lowered:
        return computed
    digits = re.sub(r"[^0-9.]", "", typed)
    try:
        entered = float(digits) if digits else 0.0
    except ValueError:
        entered = 0.0
    if entered <= 0:
        return computed
    # The base without its charges: the client would be told to pay too little.
    if not suffix and abs(entered - base_val) < 0.01 and abs(payable - base_val) >= 0.01:
        return computed
    return typed


_TRADING_PAUSED_LOCK = threading.Lock()
_TRADING_PAUSED_FALLBACK = False


def set_trading_paused_fallback(val: bool) -> None:
    global _TRADING_PAUSED_FALLBACK
    with _TRADING_PAUSED_LOCK:
        _TRADING_PAUSED_FALLBACK = bool(val)


def get_trading_paused_fallback() -> bool:
    with _TRADING_PAUSED_LOCK:
        return _TRADING_PAUSED_FALLBACK


_DAY_ABBRS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _format_12h(t: time) -> str:
    return datetime(2000, 1, 1, t.hour, t.minute).strftime("%I:%M %p").lstrip("0")


def _format_working_window(working_days: list[int], start_t: time, end_t: time) -> str:
    days = sorted({d for d in working_days if 0 <= int(d) <= 6})
    if not days:
        day_str = "Closed All Days"
    elif days == [0, 1, 2, 3, 4, 5]:
        day_str = "Mon–Sat"
    elif days == [0, 1, 2, 3, 4]:
        day_str = "Mon–Fri"
    elif days == [0, 1, 2, 3, 4, 5, 6]:
        day_str = "Mon–Sun"
    else:
        day_str = ", ".join(_DAY_ABBRS[d] for d in days)
    return f"{day_str} {_format_12h(start_t)} – {_format_12h(end_t)} IST"


def get_platform_status_dict() -> dict:
    settings_row = ttl_get("platform_settings")
    if settings_row is None:
        sb = get_supabase()
        res = sb.table("platform_settings").select("*").eq("id", 1).limit(1).execute()
        settings_row = res.data[0] if res.data else {
            "working_hours_start": "11:30",
            "working_hours_end": "19:00",
            "working_days": [0, 1, 2, 3, 4, 5],
            "admin_after_hours_override": False,
            "trading_paused": False,
            "supported_indian_cities": [
                "Mumbai", "Delhi", "Jaipur", "Ahmedabad", "Surat",
                "Indore", "Bhopal", "Udaipur", "Chittorgarh", "Jodhpur",
            ],
        }
        ttl_set("platform_settings", settings_row, 10.0)

    dt = now_ist()
    start_str = settings_row.get("working_hours_start", "11:30") or "11:30"
    end_str = settings_row.get("working_hours_end", "19:00") or "19:00"
    start_t = parse_hhmm(start_str)
    end_t = parse_hhmm(end_str)
    working_days = [int(d) for d in (settings_row.get("working_days", [0, 1, 2, 3, 4, 5]) or [])]
    current_t = dt.time()

    is_working_hours = (dt.weekday() in working_days) and (start_t <= current_t <= end_t)

    # Two switches, each answering its own question. The schedule underneath
    # them opens and closes the portal on its own; neither switch alters the
    # saved hours, so tomorrow always begins exactly as the admin set it.
    #
    #   1. trading_paused  - stop the desk during working hours. The schedule
    #                        is untouched and tomorrow opens as usual.
    #   2. override        - open outside working hours, for a Sunday or an
    #                        evening.
    #
    # The two never both matter: inside the hours only the pause has any
    # effect, outside them only the override does.
    #
    # There was a third, a master "system offline" that outranked both and
    # survived the arrival of working hours. The client dropped it: they stop
    # the whole desk by suspending the rates instead. It is deliberately not
    # read here any more, so a value left behind in the column cannot keep the
    # portal shut.
    trading_paused = bool(
        settings_row["trading_paused"] if "trading_paused" in settings_row else get_trading_paused_fallback()
    )
    # Each switch keeps its own position whatever the other is set to, so the
    # panel shows the admin where they actually left both of them.
    override = bool(settings_row.get("admin_after_hours_override", False))

    is_effectively_live = (not trading_paused) and (is_working_hours or override)

    day_label = dt.strftime("%a %I:%M %p IST")
    if trading_paused:
        status_word = "Trading Paused"
    elif override and not is_working_hours:
        status_word = "Live Override"
    elif is_working_hours:
        status_word = "Open"
    else:
        status_word = "Closed"

    return {
        "isWorkingHours": is_working_hours,
        "adminAfterHoursOverride": override,
        "tradingPaused": trading_paused,
        "isEffectivelyLive": is_effectively_live,
        "currentTimeLabel": f"{day_label} ({status_word})",
        "workingDays": working_days,
        "workingHoursStart": start_str,
        "workingHoursEnd": end_str,
        "workingHoursWindow": _format_working_window(working_days, start_t, end_t),
        "supportedIndianCities": settings_row.get("supported_indian_cities", []),
        "termsConditions": settings_row.get("terms_conditions") or DEFAULT_TERMS_CONDITIONS,
        "walletSafety": settings_row.get("wallet_safety") or DEFAULT_WALLET_SAFETY,
    }


def require_platform_live() -> dict:
    status_info = get_platform_status_dict()
    # Its own wording. Told that they were outside operating hours in the
    # middle of the afternoon, a client would reasonably think the clock was
    # broken rather than that the desk had stopped.
    if status_info.get("tradingPaused"):
        raise HTTPException(
            status_code=403,
            detail="Trading is paused by Admin right now. Please try again shortly.",
        )
    if not status_info["isEffectivelyLive"]:
        raise HTTPException(
            status_code=403,
            detail=f"Purchases and orders cannot be made outside operating hours ({status_info['workingHoursWindow']}).",
        )
    return status_info


_PRODUCT_STOCK_SIDE_LOCK = threading.Lock()
_PRODUCT_STOCK_SIDE_FALLBACK: dict[str, dict[str, bool]] = {}


def set_product_stock_sides_fallback(product_id: str, selling_oos: bool, purchasing_oos: bool) -> None:
    with _PRODUCT_STOCK_SIDE_LOCK:
        _PRODUCT_STOCK_SIDE_FALLBACK[product_id] = {
            "selling_out_of_stock": bool(selling_oos),
            "purchasing_out_of_stock": bool(purchasing_oos),
        }


def get_product_stock_sides(prod: dict) -> tuple[bool, bool]:
    pid = prod.get("id") or ""
    with _PRODUCT_STOCK_SIDE_LOCK:
        fb = _PRODUCT_STOCK_SIDE_FALLBACK.get(pid)
    if "selling_out_of_stock" in prod or "purchasing_out_of_stock" in prod:
        selling_oos = bool(prod.get("selling_out_of_stock", False))
        purchasing_oos = bool(prod.get("purchasing_out_of_stock", False))
    elif fb is not None:
        selling_oos = bool(fb.get("selling_out_of_stock", False))
        purchasing_oos = bool(fb.get("purchasing_out_of_stock", False))
    else:
        legacy_oos = not bool(prod.get("is_live", True))
        selling_oos = legacy_oos
        purchasing_oos = legacy_oos
    return selling_oos, purchasing_oos


def serialize_product(prod: dict, slabs: list[dict]) -> dict:
    prod_slabs = [s for s in slabs if s["product_id"] == prod["id"]]
    buy_slabs = sorted([s for s in prod_slabs if s["side"] == "buy"], key=lambda x: x["sort_order"])
    sell_slabs = sorted([s for s in prod_slabs if s["side"] == "sell"], key=lambda x: x["sort_order"])
    selling_oos, purchasing_oos = get_product_stock_sides(prod)

    def map_slab(s: dict) -> dict:
        return {
            "id": s["id"],
            "label": s["label"],
            "min": int(s["min_qty"]),
            "max": int(s["max_qty"]),
            "rangeText": s["range_text"],
            "offset": float(s["offset_value"]),
        }

    return {
        "id": prod["id"],
        "name": prod["name"],
        "shortName": prod["short_name"],
        "isLive": not (selling_oos and purchasing_oos),
        "buyEnabled": bool(prod["buy_enabled"]),
        "sellEnabled": bool(prod["sell_enabled"]),
        "buySuspended": bool(prod["buy_suspended"]),
        "sellSuspended": bool(prod["sell_suspended"]),
        "sellingOutOfStock": selling_oos,
        "purchasingOutOfStock": purchasing_oos,
        "baseBuyRate": float(prod["base_buy_rate"]),
        "baseSellRate": float(prod["base_sell_rate"]),
        "buyRobotMode": bool(prod["buy_robot_mode"]),
        "sellRobotMode": bool(prod["sell_robot_mode"]),
        "directSellOpen": bool(prod["direct_sell_open"]),
        "sellNote": prod.get("sell_note") or "",
        "disclaimer": prod.get("disclaimer") or "",
        "buySlabs": [map_slab(s) for s in buy_slabs],
        "sellSlabs": [map_slab(s) for s in sell_slabs],
    }


def serialize_client(c: dict) -> dict:
    return {
        "id": c["code"],
        "uuid": c["id"],
        "username": c["username"],
        "email": c.get("email") or "",
        "phone": c.get("phone") or "",
        "referredBy": c.get("referred_by") or "",
        "groupName": c.get("group_name") or "",
        "status": c.get("status") or "Active",
        "twoFactorEnabled": bool(c.get("two_factor_enabled", False)),
        "firstLoginCompleted": bool(c.get("first_login_completed", False)),
        "mustChangePassword": bool(c.get("must_change_password", False)),
    }


_ORDER_UNREAD_LOCK = threading.Lock()
_ORDER_UNREAD_FALLBACK: dict[str, int] = {}

_FLYER_PLACEMENT_LOCK = threading.Lock()
_FLYER_PLACEMENT_FALLBACK: dict[str, str] = {}


def bump_order_unread(order_id: str, reset_to: int | None = None) -> int:
    with _ORDER_UNREAD_LOCK:
        if reset_to is not None:
            val = max(0, int(reset_to))
        else:
            val = _ORDER_UNREAD_FALLBACK.get(order_id, 0) + 1
        _ORDER_UNREAD_FALLBACK[order_id] = val
        return val


def reset_order_unread(order_id: str) -> None:
    with _ORDER_UNREAD_LOCK:
        _ORDER_UNREAD_FALLBACK[order_id] = 0


def get_order_unread_count(row: dict) -> int:
    oid = row.get("id") or ""
    if not bool(row.get("unread_by_admin", False)):
        return 0
    with _ORDER_UNREAD_LOCK:
        return max(1, _ORDER_UNREAD_FALLBACK.get(oid, 1))


def set_flyer_placement_fallback(flyer_id: str, placement: str) -> None:
    with _FLYER_PLACEMENT_LOCK:
        _FLYER_PLACEMENT_FALLBACK[flyer_id] = placement


def get_flyer_placement(row: dict) -> str:
    if row.get("placement"):
        return row["placement"]
    with _FLYER_PLACEMENT_LOCK:
        return _FLYER_PLACEMENT_FALLBACK.get(row.get("id") or "", "Top Banner")


def _was_cancelled_by_client(o: dict) -> bool:
    """True when the client cancelled this order themselves.

    Read from the conversation's own marker rather than its wording, so a
    change of wording cannot quietly turn this off.
    """
    if o.get("status") != "Cancelled":
        return False
    # Buy and sell keep their thread in aed_conversation, a transfer in
    # conversation.
    for entry in (o.get("aed_conversation") or o.get("conversation") or []):
        if isinstance(entry, dict) and entry.get("event") == "client_cancelled":
            return True
    return False


def _was_deleted_by_client(o: dict) -> bool:
    """True when the client removed this record from their own screen.

    Marked the same way as a cancellation, in the thread rather than in a
    column, so it needs no migration. Unlike a cancellation it may happen at
    any status, including Completed, and it hides the record from the client
    only: the admin keeps the full row.
    """
    for entry in (o.get("aed_conversation") or o.get("conversation") or []):
        if isinstance(entry, dict) and entry.get("event") == "client_deleted":
            return True
    return False


def serialize_buy_order(o: dict) -> dict:
    return {
        "id": o["id"],
        "cancelledByClient": _was_cancelled_by_client(o),
        "deletedByClient": _was_deleted_by_client(o),
        "clientId": o["client_id"],
        "clientName": o["client_name"],
        "productId": o["product_id"],
        "productName": o["product_name"],
        "slabLabel": o["slab_label"],
        "quantity": float(o["quantity"]),
        "rate": float(o["rate"]),
        "totalAmount": float(o["total_amount"]),
        "pickupCity": o.get("pickup_city") or "",
        "indiaPaymentCity": o.get("india_payment_city") or "",
        "clientCityNote": o.get("client_city_note") or "",
        "tokenId": o.get("token_id") or "",
        "tokenSummary": o.get("token_summary") or "",
        "status": o["status"],
        "unreadByAdmin": bool(o.get("unread_by_admin", False)),
        "unreadCount": get_order_unread_count(o),
        "charges": o.get("charges") or "",
        "adminNote": o.get("admin_note") or "",
        "aedConversation": o.get("aed_conversation") or [],
        "clientAgreed": bool(o.get("client_agreed", False)),
        "originToken": o.get("origin_token"),
        "paymentReceiptUploaded": bool(o.get("payment_receipt_uploaded", False)),
        "paymentReceiptFileName": o.get("payment_receipt_file_name") or "",
        "paymentReceiptPreviewUrl": o.get("payment_receipt_url") or "",
        "paymentConfirmedByAdmin": bool(o.get("payment_confirmed_by_admin", False)),
        "scannerUploaded": bool(o.get("scanner_uploaded", False)),
        "scannerFileName": o.get("scanner_file_name") or "",
        "scannerPreviewUrl": o.get("scanner_url") or "",
        "scannerEmbeddedAddress": o.get("scanner_embedded_address") or "",
        "enteredWalletAddress": o.get("entered_wallet_address") or "",
        "destinationToken": o.get("destination_token"),
        "adminReceivedTokenPhotoName": o.get("admin_received_token_photo_name") or "",
        "adminReceivedTokenPhotoUrl": o.get("admin_received_token_photo_url") or "",
        "deliveryScreenshotUploaded": bool(o.get("delivery_screenshot_uploaded", False)),
        "deliveryScreenshotFileName": o.get("delivery_screenshot_file_name") or "",
        "deliveryScreenshotPreviewUrl": o.get("delivery_screenshot_url") or "",
        "createdAt": o.get("created_at_label") or "",
        # The four moments, formatted in IST. createdAt above is a
        # frozen phrase ("Today, 2:30 PM"); these carry the date.
        **tx_stamp_fields(o),
    }


def serialize_sell_order(s: dict) -> dict:
    return {
        "id": s["id"],
        "cancelledByClient": _was_cancelled_by_client(s),
        "deletedByClient": _was_deleted_by_client(s),
        "clientId": s["client_id"],
        "clientName": s["client_name"],
        "productId": s["product_id"],
        "type": s["type"],
        "slabLabel": s["slab_label"],
        "amountForeign": float(s["amount_foreign"]),
        "rate": float(s["rate"]),
        "totalInr": float(s["total_inr"]),
        "settlementMode": s.get("settlement_mode") or "",
        "city": s.get("city") or "",
        "inrTokenDetails": s.get("inr_token_details") or "",
        "upiDetails": s.get("upi_details") or "",
        "accountHolderName": s.get("account_holder_name") or "",
        "bankAccountNumber": s.get("bank_account_number") or "",
        "bankIfsc": s.get("bank_ifsc") or "",
        "bankName": s.get("bank_name") or "",
        "bankBranch": s.get("bank_branch") or "",
        "cityPayoutNote": s.get("city_payout_note") or "",
        "bankDetailsSentToClient": bool(s.get("bank_details_sent_to_client", False)),
        "bankDetailsConfirmedByClient": bool(s.get("bank_details_confirmed_by_client", False)),
        "dxbTokenIssued": s.get("dxb_token_issued") or "",
        "charges": s.get("charges") or "",
        "adminNote": s.get("admin_note") or "",
        "aedConversation": s.get("aed_conversation") or [],
        "unreadByAdmin": bool(s.get("unread_by_admin", False)),
        "unreadCount": get_order_unread_count(s),
        "clientAgreed": bool(s.get("client_agreed", False)),
        "originToken": s.get("origin_token"),
        "paymentReceiptUploaded": bool(s.get("payment_receipt_uploaded", False)),
        "paymentReceiptFileName": s.get("payment_receipt_file_name") or "",
        "paymentReceiptPreviewUrl": s.get("payment_receipt_url") or "",
        "paymentConfirmedByAdmin": bool(s.get("payment_confirmed_by_admin", False)),
        "destinationToken": s.get("destination_token"),
        "adminReceivedTokenPhotoName": s.get("admin_received_token_photo_name") or "",
        "adminReceivedTokenPhotoUrl": s.get("admin_received_token_photo_url") or "",
        "deliveryScreenshotUploaded": bool(s.get("delivery_screenshot_uploaded", False)),
        "deliveryScreenshotFileName": s.get("delivery_screenshot_file_name") or "",
        "deliveryScreenshotPreviewUrl": s.get("delivery_screenshot_url") or "",
        "status": s["status"],
        "createdAt": s.get("created_at_label") or "",
        # The four moments, formatted in IST. createdAt above is a
        # frozen phrase ("Today, 2:30 PM"); these carry the date.
        **tx_stamp_fields(s),
    }


_DT_CHAT_LOCK = threading.Lock()
_DT_CHAT_FALLBACK: dict[str, list[dict]] = {}
_DT_UNREAD_LOCK = threading.Lock()
_DT_UNREAD_FALLBACK: dict[str, int] = {}


def set_dt_unread_fallback(dt_id: str, count: int) -> None:
    with _DT_UNREAD_LOCK:
        _DT_UNREAD_FALLBACK[dt_id] = max(0, int(count))


def get_dt_unread_count(d: dict) -> int:
    dt_id = d["id"]
    unread_flag = bool(d.get("unread_by_admin", False))
    if "unread_admin_count" in d and d.get("unread_admin_count") is not None:
        cnt = int(d.get("unread_admin_count") or 0)
    else:
        with _DT_UNREAD_LOCK:
            cnt = _DT_UNREAD_FALLBACK.get(dt_id, 1 if unread_flag else 0)
    if unread_flag and cnt == 0:
        return 1
    if not unread_flag and cnt > 0 and "unread_admin_count" not in d:
        return 0
    return max(0, cnt)


def update_dt_with_unread(sb, dt_row: dict, updates: dict, *, increment: int = 0, reset: bool = False) -> dict:
    dt_id = dt_row["id"]
    cur = get_dt_unread_count(dt_row)
    next_count = 0 if reset else max(1, cur + max(1, increment)) if increment > 0 else cur
    set_dt_unread_fallback(dt_id, next_count)
    full_updates = {**updates, "unread_admin_count": next_count}
    try:
        res = sb.table("domestic_transfers").update(full_updates).eq("id", dt_id).execute()
        return res.data[0]
    except Exception:
        res = sb.table("domestic_transfers").update(updates).eq("id", dt_id).execute()
        row = dict(res.data[0]) if res.data else dict(dt_row)
        row["unread_admin_count"] = next_count
        return row


def append_dt_chat(
    sb,
    dt_row: dict,
    sender: str,
    text: str,
    extra_updates: dict | None = None,
    stage: str = "",
    event: str = "",
) -> dict:
    dt_id = dt_row["id"]
    entry = {"sender": sender, "text": text}
    if stage:
        entry["stage"] = stage
    if event:
        entry["event"] = event
    with _DT_CHAT_LOCK:
        existing = list(dt_row.get("conversation") or _DT_CHAT_FALLBACK.get(dt_id) or [])
        existing.append(entry)
        _DT_CHAT_FALLBACK[dt_id] = existing

    updates = dict(extra_updates or {})
    if updates.get("unread_by_admin") is False or sender == "Admin":
        next_count = 0
        updates.setdefault("unread_by_admin", False)
    elif updates.get("unread_by_admin") is True or sender == "Client":
        next_count = max(1, get_dt_unread_count(dt_row) + 1)
        updates.setdefault("unread_by_admin", True)
    else:
        next_count = get_dt_unread_count(dt_row)
    set_dt_unread_fallback(dt_id, next_count)

    try:
        res = (
            sb.table("domestic_transfers")
            .update({**updates, "conversation": existing, "unread_admin_count": next_count})
            .eq("id", dt_id)
            .execute()
        )
        return res.data[0]
    except Exception:
        try:
            res = sb.table("domestic_transfers").update({**updates, "conversation": existing}).eq("id", dt_id).execute()
            row = dict(res.data[0])
        except Exception:
            if updates:
                res = sb.table("domestic_transfers").update(updates).eq("id", dt_id).execute()
                row = dict(res.data[0])
            else:
                row = dict(dt_row)
            row["conversation"] = existing
        row["unread_admin_count"] = next_count
        return row


def serialize_faq(f: dict) -> dict:
    return {
        "id": f["id"],
        "questionEn": f.get("question_en") or "",
        "answerEn": f.get("answer_en") or "",
        "questionHi": f.get("question_hi") or "",
        "answerHi": f.get("answer_hi") or "",
        "category": f.get("category") or "General",
        "sortOrder": int(f.get("sort_order") or 1),
        "isPublished": bool(f.get("is_published", True)),
        "createdAt": f.get("created_at_label") or "",
    }


def serialize_domestic_transfer(d: dict) -> dict:
    with _DT_CHAT_LOCK:
        convo = list(d.get("conversation") or _DT_CHAT_FALLBACK.get(d["id"]) or [])
    unread_count = get_dt_unread_count(d)
    return {
        "id": d["id"],
        "clientId": d["client_id"],
        "clientName": d["client_name"],
        "fromCity": d["from_city"],
        "toCity": d["to_city"],
        "amountInr": float(d.get("amount_inr") or 0),
        "weightKg": d.get("weight_kg") or "",
        "charges": d.get("charges") or "",
        "adminNote": d.get("admin_note") or "",
        "conversation": convo,
        "status": d["status"],
        "unreadByAdmin": bool(d.get("unread_by_admin", False) or unread_count > 0),
        "unreadCount": unread_count,
        "clientAgreed": bool(d.get("client_agreed", False)),
        "cancelledByClient": _was_cancelled_by_client({**d, "conversation": convo}),
        "deletedByClient": _was_deleted_by_client({**d, "conversation": convo}),
        "originToken": d.get("origin_token"),
        "paymentReceiptUploaded": bool(d.get("payment_receipt_uploaded", False)),
        "paymentReceiptFileName": d.get("payment_receipt_file_name") or "",
        "paymentReceiptPreviewUrl": d.get("payment_receipt_url") or "",
        "paymentConfirmedByAdmin": bool(d.get("payment_confirmed_by_admin", False)),
        "destinationToken": d.get("destination_token"),
        "deliveryScreenshotUploaded": bool(d.get("delivery_screenshot_uploaded", False)),
        "deliveryScreenshotFileName": d.get("delivery_screenshot_file_name") or "",
        "deliveryScreenshotPreviewUrl": d.get("delivery_screenshot_url") or "",
        "adminReceivedTokenPhotoName": d.get("admin_received_token_photo_name") or "",
        "adminReceivedTokenPhotoUrl": d.get("admin_received_token_photo_url") or "",
        "createdAt": d.get("created_at_label") or "",
        # The four moments, formatted in IST. createdAt above is a
        # frozen phrase ("Today, 2:30 PM"); these carry the date.
        **tx_stamp_fields(d),
    }


_ATTENDANCE_LOCK = threading.Lock()
_ATTENDANCE_FALLBACK: list[dict] = []

_ACTIVE_CLIENTS_LOCK = threading.Lock()
_ACTIVE_CLIENTS: dict[str, dict] = {}
LIVE_WINDOW_SECONDS = 45.0


def _format_today_ist_label() -> str:
    return f"Today, {format_ist_short_time()}"


def attendance_day_fields(value, stored_label: str = "") -> dict:
    """When an attendance row happened, worked out when it is read.

    The label used to be written into the row at the moment it was created,
    as the words "Today, 9:39 PM". Those words were then stored, so yesterday's
    entries went on claiming to be today's for ever, and the admin could not
    tell one day's attendance from another.

    The time is derived from created_at instead, every time it is read, and the
    row also carries the day it belongs to so the panel can file it under that
    date. stored_label is the fallback for a row written before created_at
    existed, or held in the in-memory fallback list.
    """
    dt = None
    if isinstance(value, datetime):
        dt = value
    elif value:
        try:
            dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
        except ValueError:
            dt = None
    if dt is None:
        return {"time": stored_label, "dateKey": "", "dateLabel": ""}

    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=ZoneInfo("UTC"))
    dt = dt.astimezone(IST_TZ)

    today = now_ist().date()
    day = dt.date()
    delta = (today - day).days
    if delta == 0:
        day_label = "Today"
    elif delta == 1:
        day_label = "Yesterday"
    else:
        day_label = dt.strftime("%d %b %Y")

    return {
        "time": f"{day_label}, {dt.strftime('%I:%M %p')} IST",
        "dateKey": day.isoformat(),
        "dateLabel": f"{day_label} \u2022 {dt.strftime('%a, %d %b %Y')}" if delta < 2
                     else dt.strftime("%a, %d %b %Y"),
    }


def mark_client_online(client: dict, portal_mode: str = "Web Portal") -> None:
    cid = client.get("id")
    if not cid:
        return
    with _ACTIVE_CLIENTS_LOCK:
        _ACTIVE_CLIENTS[cid] = {
            "clientId": client.get("code") or cid,
            "clientUuid": cid,
            "clientName": client.get("username") or client.get("code") or "Client",
            "phone": client.get("phone") or "",
            "portalMode": portal_mode,
            "lastSeenMono": pytime.monotonic(),
            "lastSeen": _format_today_ist_label(),
        }


def mark_client_offline(client_id: str) -> None:
    if not client_id:
        return
    with _ACTIVE_CLIENTS_LOCK:
        _ACTIVE_CLIENTS.pop(client_id, None)


def get_live_clients() -> list[dict]:
    now_m = pytime.monotonic()
    with _ACTIVE_CLIENTS_LOCK:
        stale = [k for k, v in _ACTIVE_CLIENTS.items() if now_m - v["lastSeenMono"] > LIVE_WINDOW_SECONDS]
        for k in stale:
            _ACTIVE_CLIENTS.pop(k, None)
        return [
            {
                "clientId": v["clientId"],
                "clientUuid": v["clientUuid"],
                "clientName": v["clientName"],
                "phone": v["phone"],
                "portalMode": v["portalMode"],
                "lastSeen": v["lastSeen"],
            }
            for v in sorted(_ACTIVE_CLIENTS.values(), key=lambda x: x["lastSeenMono"], reverse=True)
        ]


def record_attendance(sb, client: dict, event: str) -> None:
    row = {
        "id": f"ATT-{uuid.uuid4().hex[:8].upper()}",
        "client_id": client.get("id"),
        "client_name": client.get("username") or client.get("code") or "Client",
        "event": event,
        "time_label": _format_today_ist_label(),
        "unread_by_admin": True,
    }
    try:
        sb.table("attendance_logs").insert(row).execute()
    except Exception:
        with _ATTENDANCE_LOCK:
            _ATTENDANCE_FALLBACK.insert(0, row)
            del _ATTENDANCE_FALLBACK[200:]


def get_attendance_logs(sb, limit: int = 100) -> list[dict]:
    try:
        rows = (
            sb.table("attendance_logs")
            .select("*")
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:
        with _ATTENDANCE_LOCK:
            rows = list(_ATTENDANCE_FALLBACK[:limit])

    return [
        {
            "id": r["id"],
            "clientId": r.get("client_id") or "",
            "clientName": r.get("client_name") or "",
            "event": r.get("event") or "",
            **attendance_day_fields(r.get("created_at"), r.get("time_label") or ""),
            "unreadByAdmin": bool(r.get("unread_by_admin", False)),
        }
        for r in rows
    ]


def mark_attendance_read(sb) -> None:
    try:
        sb.table("attendance_logs").update({"unread_by_admin": False}).eq("unread_by_admin", True).execute()
    except Exception:
        with _ATTENDANCE_LOCK:
            for item in _ATTENDANCE_FALLBACK:
                item["unread_by_admin"] = False


_PROFILE_LOGS_LOCK = threading.Lock()
_PROFILE_LOGS_FALLBACK: list[dict] = []


def record_client_profile_change(
    sb,
    client: dict,
    field_name: str,
    old_value: str,
    new_value: str,
    changed_by: str = "Client",
) -> None:
    row = {
        "id": f"CPL-{uuid.uuid4().hex[:8].upper()}",
        "client_id": client.get("id"),
        "client_name": client.get("username") or client.get("code") or "Client",
        "changed_by": changed_by,
        "field_name": field_name,
        "old_value": old_value or "",
        "new_value": new_value or "",
        "changed_at_label": _format_today_ist_label(),
    }
    try:
        sb.table("client_profile_logs").insert(row).execute()
    except Exception:
        with _PROFILE_LOGS_LOCK:
            _PROFILE_LOGS_FALLBACK.insert(0, row)
            del _PROFILE_LOGS_FALLBACK[200:]


def get_client_profile_logs(sb, client_id: str, limit: int = 50) -> list[dict]:
    try:
        rows = (
            sb.table("client_profile_logs")
            .select("*")
            .eq("client_id", client_id)
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:
        with _PROFILE_LOGS_LOCK:
            rows = [r for r in _PROFILE_LOGS_FALLBACK if r.get("client_id") == client_id][:limit]

    return [
        {
            "id": r["id"],
            "clientId": r.get("client_id") or "",
            "clientName": r.get("client_name") or "",
            "changedBy": r.get("changed_by") or "Client",
            "fieldName": r.get("field_name") or "",
            "oldValue": r.get("old_value") or "",
            "newValue": r.get("new_value") or "",
            "changedAt": r.get("changed_at_label") or "",
        }
        for r in rows
    ]


_RATE_HISTORY_LOCK = threading.Lock()
_RATE_HISTORY_FALLBACK: list[dict] = []


def rate_history_month_fields(value) -> dict:
    """Which month a rate update belongs to, worked out when it is read.

    Rate history is never purged, so after a year of four updates a day the
    table is a list of well over a thousand rows. The admin asked for it to be
    filed by month instead: one folder per month, opened when somebody wants
    that month. The month is derived from created_at every time rather than
    stored, so it stays right however the row was written.
    """
    dt = None
    if isinstance(value, datetime):
        dt = value
    elif value:
        try:
            dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
        except ValueError:
            dt = None
    if dt is None:
        # A row written before created_at existed, or one held in the
        # in-memory fallback list. Those are from this run, so this month is
        # the honest answer rather than dropping them out of every folder.
        dt = now_ist()

    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=ZoneInfo("UTC"))
    dt = dt.astimezone(IST_TZ)

    return {
        "monthKey": f"{dt.year:04d}-{dt.month:02d}",
        "monthLabel": dt.strftime("%B %Y"),
    }


def _serialize_rate_history_row(r: dict) -> dict:
    def _pair(b, s):
        if b is None and s is None:
            return None
        return {
            "buy": float(b) if b is not None else None,
            "sell": float(s) if s is not None else None,
        }

    return {
        "id": r["id"],
        "dateTime": r.get("recorded_at_label") or "",
        "updatedProductId": r.get("updated_product_id") or "",
        "usdt": _pair(r.get("usdt_buy"), r.get("usdt_sell")),
        "aed": _pair(r.get("aed_buy"), r.get("aed_sell")),
        "gbp": _pair(r.get("gbp_buy"), r.get("gbp_sell")),
        "thb": _pair(r.get("thb_buy"), r.get("thb_sell")),
        "extraRates": r.get("extra_rates") or {},
        **rate_history_month_fields(r.get("created_at")),
    }


def record_rate_history(sb, updated_product_id: str = "") -> None:
    prods = sb.table("products").select("id,name,base_buy_rate,base_sell_rate").execute().data or []
    by_id = {p["id"]: p for p in prods}

    def _rates(pid: str):
        p = by_id.get(pid)
        if not p:
            return (None, None)
        return (float(p["base_buy_rate"]), float(p["base_sell_rate"]))

    usdt_b, usdt_s = _rates("usdt")
    aed_b, aed_s = _rates("aed")
    gbp_b, gbp_s = _rates("london-thumka")
    thb_b, thb_s = _rates("thai-mango")

    known = {"usdt", "aed", "london-thumka", "thai-mango"}
    extra = {
        p["id"]: {
            "name": p["name"],
            "buy": float(p["base_buy_rate"]),
            "sell": float(p["base_sell_rate"]),
        }
        for p in prods
        if p["id"] not in known
    }

    row = {
        "id": f"RH-{uuid.uuid4().hex[:8].upper()}",
        # Written here rather than left to the database default so the month
        # folder is right for a row that only ever reaches the in-memory
        # fallback list, and so ordering is the same on both paths.
        "created_at": now_ist().isoformat(),
        "recorded_at_label": format_ist_label(),
        "updated_product_id": updated_product_id,
        "usdt_buy": usdt_b,
        "usdt_sell": usdt_s,
        "aed_buy": aed_b,
        "aed_sell": aed_s,
        "gbp_buy": gbp_b,
        "gbp_sell": gbp_s,
        "thb_buy": thb_b,
        "thb_sell": thb_s,
        "extra_rates": extra,
    }
    try:
        sb.table("rate_history").insert(row).execute()
    except Exception:
        with _RATE_HISTORY_LOCK:
            _RATE_HISTORY_FALLBACK.insert(0, row)
            del _RATE_HISTORY_FALLBACK[300:]
    ttl_invalidate("rate_history")


# What every bootstrap carries. Rate history is never deleted, so this is the
# recent window each panel is handed for free; the whole archive is a click
# away on the Rate History screen itself and is not sent to anyone who has not
# asked for it.
RATE_HISTORY_DEFAULT_LIMIT = 200
RATE_HISTORY_MAX_LIMIT = 5000


def get_rate_history(sb, limit: int = RATE_HISTORY_DEFAULT_LIMIT) -> list[dict]:
    limit = max(1, min(int(limit or RATE_HISTORY_DEFAULT_LIMIT), RATE_HISTORY_MAX_LIMIT))
    # Keyed by size: a cached 200-row answer must not be served to somebody
    # who asked for the full archive.
    cache_key = f"rate_history:{limit}"
    cached = ttl_get(cache_key)
    if cached is not None:
        return cached
    try:
        rows = (
            sb.table("rate_history")
            .select("*")
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:
        with _RATE_HISTORY_LOCK:
            rows = list(_RATE_HISTORY_FALLBACK[:limit])
    serialized = [_serialize_rate_history_row(r) for r in rows]
    ttl_set(cache_key, serialized, 20.0)
    return serialized


# attendance_logs is purged with the rest: a week of sign-ins is what the admin
# reconciles against, and keeping more only makes the list unreadable.
WEEKLY_PURGE_TABLES = ("buy_orders", "sell_orders", "domestic_transfers", "attendance_logs")
_WEEKLY_PURGE_LOCK = threading.Lock()
_LAST_WEEKLY_PURGE_KEY = ""


WEEKLY_PURGE_HOUR = 23
WEEKLY_PURGE_MINUTE = 55


def get_weekly_purge_cutoff(current_dt: datetime | None = None) -> datetime:
    """Return the most recent Sunday 23:55 IST that has already passed.

    Every client transaction created before that moment is cleared, so each
    client starts Monday with a completely clean portal. A client keeps seeing
    the current week (Monday through Sunday evening) right up to the flush.
    """
    dt = current_dt or now_ist()
    # Sunday is weekday 6; this is how many days back the latest Sunday was.
    days_since_sunday = (dt.weekday() - 6) % 7
    cutoff = (dt - timedelta(days=days_since_sunday)).replace(
        hour=WEEKLY_PURGE_HOUR, minute=WEEKLY_PURGE_MINUTE, second=0, microsecond=0
    )
    if cutoff > dt:
        # Sunday, but 23:55 has not struck yet: this week's data still stands.
        cutoff -= timedelta(days=7)
    return cutoff


def run_weekly_sunday_purge_if_due(
    sb=None,
    current_dt: datetime | None = None,
    force: bool = False,
) -> dict:
    """Purge prior-week client transactions once per week boundary (Sunday / Monday rollover)."""
    global _LAST_WEEKLY_PURGE_KEY
    cutoff = get_weekly_purge_cutoff(current_dt)
    purge_key = cutoff.date().isoformat()
    cutoff_iso = cutoff.isoformat()

    with _WEEKLY_PURGE_LOCK:
        if not force and _LAST_WEEKLY_PURGE_KEY == purge_key:
            return {"ran": False, "cutoff": cutoff_iso}

    client_sb = sb or get_supabase()
    try:
        for table_name in WEEKLY_PURGE_TABLES:
            client_sb.table(table_name).delete().lt("created_at", cutoff_iso).execute()
        with _WEEKLY_PURGE_LOCK:
            _LAST_WEEKLY_PURGE_KEY = purge_key
        return {"ran": True, "cutoff": cutoff_iso}
    except Exception:
        return {"ran": False, "cutoff": cutoff_iso}


_ACTIVITY_NOTIFS_LOCK = threading.Lock()
_ACTIVITY_NOTIFS_FALLBACK: list[dict] = []
_ACTIVITY_NOTIFS_TABLE_DISABLED = False


def _activity_notifs_table_missing(exc: Exception) -> bool:
    """True only when the notifications table genuinely is not there.

    This decides whether to give up on the table for the rest of the
    worker's life and keep notifications in the list above instead. That
    list is per process: every restart empties it, it holds 400 rows for
    all clients together, and a second instance cannot see it. So it is a
    stop-gap for a table that has not been created yet, not somewhere to
    end up by accident.

    Postgres names the table in a permission error too, and the old test
    looked for that name anywhere in the message, so "permission denied
    for table activity_notifications" switched the table off. The bell
    then went quiet, and granting the table changed nothing until someone
    restarted the backend, which made the grant look like it had failed.
    A permission error is left unlatched, so the next notification picks
    the table up by itself.
    """
    msg = str(exc).lower()
    if "42501" in msg or "permission denied" in msg:
        return False
    return (
        "pgrst205" in msg
        or "does not exist" in msg
        or "could not find the table" in msg
    )


def _serialize_activity_notification(r: dict) -> dict:
    return {
        "id": r["id"],
        "targetRole": r.get("target_role") or "client",
        "clientId": r.get("client_id") or "",
        "clientName": r.get("client_name") or "",
        "eventType": r.get("event_type") or "info",
        "category": r.get("category") or "order",
        "refId": r.get("ref_id") or "",
        "targetView": r.get("target_view") or "",
        "title": r.get("title") or "",
        "message": r.get("message") or "",
        "unread": bool(r.get("unread", True)),
        "createdAt": r.get("created_at_label") or "",
    }


def record_activity_notification(
    sb,
    *,
    target_role: str,
    client_id: str | None = None,
    client_name: str = "",
    event_type: str = "info",
    category: str = "order",
    ref_id: str = "",
    target_view: str = "",
    title: str = "",
    message: str = "",
) -> dict:
    global _ACTIVITY_NOTIFS_TABLE_DISABLED
    row = {
        "id": f"NTF-{uuid.uuid4().hex[:10].upper()}",
        "target_role": target_role,
        "client_id": client_id,
        "client_name": client_name or "",
        "event_type": event_type,
        "category": category,
        "ref_id": ref_id,
        "target_view": target_view,
        "title": title,
        "message": message,
        "unread": True,
        "created_at_label": _format_today_ist_label(),
    }
    stored = None
    if not _ACTIVITY_NOTIFS_TABLE_DISABLED:
        try:
            inserted = sb.table("activity_notifications").insert(row).execute().data
            if inserted:
                stored = _serialize_activity_notification(inserted[0])
        except Exception as exc:
            if _activity_notifs_table_missing(exc):
                _ACTIVITY_NOTIFS_TABLE_DISABLED = True
    if stored is None:
        with _ACTIVITY_NOTIFS_LOCK:
            _ACTIVITY_NOTIFS_FALLBACK.insert(0, row)
            del _ACTIVITY_NOTIFS_FALLBACK[400:]
        stored = _serialize_activity_notification(row)

    # The same notification, on to the device itself, so it is seen with the
    # app closed. This is deliberately the last thing that happens and it
    # cannot fail loudly: the bell above is already saved, and a push that
    # does not go out must never turn into a failed order.
    try:
        push_service.fan_out(sb, stored)
    except Exception:
        pass
    return stored


def get_activity_notifications(
    sb,
    *,
    target_role: str,
    client_id: str | None = None,
    limit: int = 80,
) -> list[dict]:
    global _ACTIVITY_NOTIFS_TABLE_DISABLED
    if not _ACTIVITY_NOTIFS_TABLE_DISABLED:
        try:
            q = sb.table("activity_notifications").select("*").eq("target_role", target_role)
            if target_role == "client" and client_id:
                q = q.eq("client_id", client_id)
            rows = q.order("created_at", desc=True).limit(limit).execute().data or []
            return [_serialize_activity_notification(r) for r in rows]
        except Exception as exc:
            if _activity_notifs_table_missing(exc):
                _ACTIVITY_NOTIFS_TABLE_DISABLED = True
    with _ACTIVITY_NOTIFS_LOCK:
        matched = [
            r
            for r in _ACTIVITY_NOTIFS_FALLBACK
            if r.get("target_role") == target_role
            and (target_role != "client" or not client_id or r.get("client_id") == client_id)
        ][:limit]
    return [_serialize_activity_notification(r) for r in matched]


def mark_activity_notifications_read(
    sb,
    *,
    target_role: str,
    client_id: str | None = None,
    notif_id: str | None = None,
    notif_ids: list | None = None,
) -> None:
    """Mark one notification, a named set of them, or every unread one, as read.

    The set form exists so that opening a section can clear every notification
    that pointed at it in a single request, instead of one request per
    notification.
    """
    global _ACTIVITY_NOTIFS_TABLE_DISABLED
    ids = [str(i) for i in (notif_ids or []) if str(i).strip()]
    if notif_id:
        ids.append(str(notif_id))
    # A caller that asked to clear a specific set, but whose set came out
    # empty, meant "nothing to do" -- not "clear everything".
    if notif_ids is not None and not ids:
        return
    if not _ACTIVITY_NOTIFS_TABLE_DISABLED:
        try:
            q = sb.table("activity_notifications").update({"unread": False}).eq("target_role", target_role)
            if target_role == "client" and client_id:
                q = q.eq("client_id", client_id)
            if len(ids) == 1:
                q = q.eq("id", ids[0])
            elif ids:
                q = q.in_("id", ids)
            else:
                q = q.eq("unread", True)
            q.execute()
            return
        except Exception as exc:
            if _activity_notifs_table_missing(exc):
                _ACTIVITY_NOTIFS_TABLE_DISABLED = True
    with _ACTIVITY_NOTIFS_LOCK:
        for r in _ACTIVITY_NOTIFS_FALLBACK:
            if r.get("target_role") != target_role:
                continue
            if target_role == "client" and client_id and r.get("client_id") != client_id:
                continue
            if notif_id and r.get("id") != notif_id:
                continue
            r["unread"] = False

