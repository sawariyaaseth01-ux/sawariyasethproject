from fastapi import APIRouter

from app.supabase_client import get_supabase
from app.utils import (
    RATE_HISTORY_DEFAULT_LIMIT,
    get_flyer_placement,
    get_platform_status_dict,
    get_rate_history,
    run_parallel,
    serialize_product,
    ttl_get,
    ttl_set,
)

router = APIRouter(prefix="/api/platform", tags=["Platform"])


@router.get("/status")
def platform_status():
    return get_platform_status_dict()


@router.get("/products")
def list_products():
    cached = ttl_get("products_all")
    if cached is not None:
        return cached
    sb = get_supabase()
    res = run_parallel({
        "prods": lambda: sb.table("products").select("*").order("sort_order").execute().data or [],
        "slabs": lambda: sb.table("product_slabs").select("*").order("sort_order").execute().data or [],
    })
    serialized = [serialize_product(p, res["slabs"]) for p in res["prods"]]
    ttl_set("products_all", serialized, 10.0)
    return serialized


@router.get("/flyers")
def list_active_flyers():
    cached = ttl_get("flyers_active")
    if cached is not None:
        return cached
    sb = get_supabase()
    rows = (
        sb.table("notice_flyers")
        .select("*")
        .eq("is_active", True)
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    serialized = [
        {
            "id": r["id"],
            "title": r["title"],
            "targetChannel": r["target_channel"],
            "targetSection": r["target_section"],
            "placement": get_flyer_placement(r),
            "isActive": bool(r.get("is_active", True)),
            "message": r["message"],
            "createdAt": r.get("created_at_label") or "",
        }
        for r in rows
    ]
    ttl_set("flyers_active", serialized, 10.0)
    return serialized


@router.get("/rate-history")
def platform_rate_history(limit: int = RATE_HISTORY_DEFAULT_LIMIT):
    """The rate history, newest first.

    Every bootstrap already carries the recent window. This takes a limit so
    the Rate History screen can ask for the whole archive when somebody opens
    an older month's folder, without that weight riding on every page load.
    """
    sb = get_supabase()
    return {"rateHistory": get_rate_history(sb, limit=limit)}
