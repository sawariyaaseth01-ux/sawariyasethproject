import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402
from app.auth import hash_secret, verify_secret  # noqa: E402
from app.main import app  # noqa: E402


class FakeQuery:
    def __init__(self, table_name: str, store: dict):
        self.table_name = table_name
        self.store = store
        self._filters = []
        self._op = "select"
        self._payload = None

    def select(self, *_args, **_kwargs):
        self._op = "select"
        return self

    def insert(self, payload):
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload):
        self._op = "update"
        self._payload = payload
        return self

    def delete(self):
        self._op = "delete"
        return self

    def eq(self, col, val):
        self._filters.append(("eq", col, val))
        return self

    def neq(self, col, val):
        self._filters.append(("neq", col, val))
        return self

    def ilike(self, col, val):
        self._filters.append(("ilike", col, val))
        return self

    def lt(self, col, val):
        self._filters.append(("lt", col, val))
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def _matches(self, row):
        for op, col, val in self._filters:
            rv = str(row.get(col, ""))
            if op == "eq" and row.get(col) != val:
                return False
            if op == "neq" and row.get(col) == val:
                return False
            if op == "ilike" and rv.lower() != str(val).lower():
                return False
            if op == "lt" and rv >= str(val):
                return False
        return True

    def execute(self):
        rows = self.store.setdefault(self.table_name, [])
        if self._op == "select":
            data = [r for r in rows if self._matches(r)]
            return type("Res", (), {"data": data})()
        if self._op == "insert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            inserted = []
            for item in items:
                copy_item = dict(item)
                copy_item.setdefault("id", f"id-{len(rows) + 1}")
                copy_item.setdefault("created_at", "2026-12-21T09:00:00+05:30")
                rows.append(copy_item)
                inserted.append(copy_item)
            return type("Res", (), {"data": inserted})()
        if self._op == "update":
            updated = []
            for r in rows:
                if self._matches(r):
                    r.update(self._payload)
                    updated.append(r)
            return type("Res", (), {"data": updated})()
        if self._op == "delete":
            self.store[self.table_name] = [r for r in rows if not self._matches(r)]
            return type("Res", (), {"data": []})()
        return type("Res", (), {"data": []})()


class FakeSupabase:
    def __init__(self, store: dict):
        self.store = store

    def table(self, name: str):
        return FakeQuery(name, self.store)


class TestSSTWBackend(unittest.TestCase):
    def setUp(self):
        self.store = {
            "admins": [
                {
                    "id": "adm-1",
                    "username": "admin",
                    "password_hash": hash_secret("Admin@123"),
                    "full_name": "S$TW Master Admin",
                }
            ],
            "groups": [{"id": "grp-1", "code": "GRP-1", "name": "Mewar Royal Bullion"}],
            "clients": [
                {
                    "id": "cli-uuid-1",
                    "code": "CL-101",
                    "username": "Rameshwar Sharma",
                    "password_hash": hash_secret("Password@123"),
                    "pin_hash": hash_secret("2580"),
                    "first_login_completed": False,
                    "must_change_password": False,
                    "email": "rameshwar@trustmail.in",
                    "phone": "+91 98281 44556",
                    "referred_by": "Mahendra Singhvi",
                    "group_name": "Mewar Royal Bullion",
                    "status": "Active",
                    "two_factor_enabled": True,
                    "failed_pin_attempts": 0,
                }
            ],
        }
        self.fake_sb = FakeSupabase(self.store)
        self.client = TestClient(app)

    def test_health(self):
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "ok")

    def test_first_login_and_subsequent_pin_only_login_flow(self):
        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
        ):
            # PIN-only login before completing first login -> 403
            res_early_pin = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"})
            self.assertEqual(res_early_pin.status_code, 403)

            # Wrong PIN -> 401
            res_wrong_pin = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123", "pin": "9999"},
            )
            self.assertEqual(res_wrong_pin.status_code, 401)

            # PDF Section 1: First-time login using Client ID (CL-101) + Password -> 200, prompts first setup
            res_ok = self.client.post(
                "/api/auth/client/login",
                json={"username": "CL-101", "password": "Password@123"},
            )
            self.assertEqual(res_ok.status_code, 200)
            body = res_ok.json()
            self.assertFalse(body["client"]["firstLoginCompleted"])
            self.assertTrue(body["client"]["mustChangePassword"])
            headers = {"Authorization": f"Bearer {body['access_token']}"}

            # Wrong old password during first setup -> 400
            res_bad_old_pw = self.client.post(
                "/api/auth/client/complete-first-setup",
                headers=headers,
                json={"old_password": "WrongPassword", "new_password": "NewPass@2026", "old_pin": "2580", "new_pin": "7744"},
            )
            self.assertEqual(res_bad_old_pw.status_code, 400)

            # Wrong old PIN during first setup -> 400
            res_bad_old_pin = self.client.post(
                "/api/auth/client/complete-first-setup",
                headers=headers,
                json={"old_password": "Password@123", "new_password": "NewPass@2026", "old_pin": "9999", "new_pin": "7744"},
            )
            self.assertEqual(res_bad_old_pin.status_code, 400)

            # Reusing initial admin PIN during first setup -> 400
            res_same_pin = self.client.post(
                "/api/auth/client/complete-first-setup",
                headers=headers,
                json={"old_password": "Password@123", "new_password": "NewPass@2026", "old_pin": "2580", "new_pin": "2580"},
            )
            self.assertEqual(res_same_pin.status_code, 400)

            # Changing to new password & new PIN -> 200
            res_setup = self.client.post(
                "/api/auth/client/complete-first-setup",
                headers=headers,
                json={"old_password": "Password@123", "new_password": "NewPass@2026", "old_pin": "2580", "new_pin": "7744"},
            )
            self.assertEqual(res_setup.status_code, 200)
            self.assertTrue(res_setup.json()["client"]["firstLoginCompleted"])
            self.assertFalse(res_setup.json()["client"]["mustChangePassword"])

            # PDF Section 2 & 4: Re-login via User ID/Username + New Password -> verify App Lock PIN
            res_relogin = self.client.post(
                "/api/auth/client/login",
                json={"username": "CL-101", "password": "NewPass@2026"},
            )
            self.assertEqual(res_relogin.status_code, 200)
            self.assertTrue(res_relogin.json()["client"]["firstLoginCompleted"])
            re_headers = {"Authorization": f"Bearer {res_relogin.json()['access_token']}"}
            res_unlock = self.client.post("/api/auth/client/pin-unlock", headers=re_headers, json={"pin": "7744"})
            self.assertEqual(res_unlock.status_code, 200)
            self.assertTrue(res_unlock.json()["unlocked"])
            res_lock = self.client.post("/api/auth/client/pin-lock", headers=re_headers, json={"source": "Web Portal", "reason": "1 Hr Inactivity"})
            self.assertEqual(res_lock.status_code, 200)

    def test_admin_create_client_rejects_duplicate_and_invalid_pin(self):
        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
        ):
            adm_login = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            )
            self.assertEqual(adm_login.status_code, 200)
            token = adm_login.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}

            # Invalid PIN rejected (422)
            bad_res = self.client.post(
                "/api/admin/clients",
                headers=headers,
                json={"username": "New Client", "password": "User@123", "pin": "12"},
            )
            self.assertEqual(bad_res.status_code, 422)

            # Duplicate PIN already belonging to CL-101 ('2580') -> 409 with clear message
            dup_res = self.client.post(
                "/api/admin/clients",
                headers=headers,
                json={
                    "username": "Duplicate Pin User",
                    "password": "User@123",
                    "pin": "2580",
                    "group_name": "Mewar Royal Bullion",
                },
            )
            self.assertEqual(dup_res.status_code, 409)
            self.assertIn("already existing", dup_res.json()["detail"].lower())

            # Unique 4-digit PIN accepted -> 200
            ok_res = self.client.post(
                "/api/admin/clients",
                headers=headers,
                json={
                    "username": "Govind Narayan",
                    "password": "User@123",
                    "pin": "4589",
                    "group_name": "Mewar Royal Bullion",
                },
            )
            self.assertEqual(ok_res.status_code, 200)
            created = [c for c in self.store["clients"] if c["username"] == "Govind Narayan"][0]
            self.assertTrue(verify_secret("4589", created["pin_hash"]))
            self.assertFalse(created["first_login_completed"])

    def test_full_spec_sections_1_to_7(self):
        from app.utils import ttl_invalidate
        ttl_invalidate()
        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Jaipur", "Delhi"],
            }
        ]
        self.store["products"] = [
            {
                "id": "usdt",
                "name": "USDT",
                "short_name": "USDT",
                "is_live": True,
                "buy_enabled": True,
                "sell_enabled": True,
                "buy_suspended": False,
                "sell_suspended": False,
                "base_buy_rate": 100.0,
                "base_sell_rate": 98.8,
                "buy_robot_mode": True,
                "sell_robot_mode": False,
                "direct_sell_open": False,
                "sell_note": "",
                "disclaimer": "",
                "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {
                "id": "s1",
                "product_id": "usdt",
                "side": "buy",
                "label": "SLAB 1",
                "min_qty": 500,
                "max_qty": 999999,
                "range_text": "500+",
                "offset_value": 0.0,
                "sort_order": 1,
            }
        ]
        self.store["tokens"] = [
            {
                "id": "TOK-901",
                "product_id": "open",
                "denomination": "₹10 Note",
                "serial_number": "11A 123456",
                "holder_name": "Desk",
                "mobile": "+91 90000 00000",
                "city": "Jaipur",
                "amount": "Open / Match Order",
                "remarks": "",
                "status": "Open",
                "returned_star": False,
            }
        ]

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            # Sec 1.2 & 1.4 & Sec 6.1: Edit product is_live, disclaimer & auto Rate History
            ep = self.client.put(
                "/api/admin/products/usdt",
                headers=ah,
                json={
                    "name": "USDT",
                    "base_buy_rate": 101.0,
                    "base_sell_rate": 99.0,
                    "is_live": True,
                    "disclaimer": "Spec Disclaimer",
                    "buy_slabs": [{"id": "s1", "label": "SLAB 1", "min_qty": 500, "max_qty": 999999, "range_text": "500+", "offset_value": 0.0}],
                    "sell_slabs": [],
                },
            )
            self.assertEqual(ep.status_code, 200)
            self.assertEqual(ep.json()["product"]["disclaimer"], "Spec Disclaimer")
            rh = self.client.get("/api/platform/rate-history").json()["rateHistory"]
            self.assertTrue(len(rh) >= 1 and rh[0]["usdt"]["buy"] == 101.0)

            # Sec 2.1 & 2.2: Token Used by Admin & Resend to Saved Token
            used = self.client.post("/api/admin/tokens/TOK-901/use", headers=ah).json()["token"]
            self.assertEqual(used["status"], "Used")
            self.assertEqual(used["usedWhere"], "Used by Admin")
            restored = self.client.post("/api/admin/tokens/TOK-901/restore", headers=ah).json()["token"]
            self.assertEqual(restored["status"], "Open")

            # Sec 3.2 & 4.1: Complete First Setup, PIN Re-entry, Attendance & Live Clients
            cl_tok = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123", "pin": "2580"},
            ).json()["access_token"]
            ch = {"Authorization": f"Bearer {cl_tok}"}
            self.assertEqual(
                self.client.post(
                    "/api/auth/client/complete-first-setup",
                    headers=ch,
                    json={"old_password": "Password@123", "new_password": "New@1234", "old_pin": "2580", "new_pin": "3344"},
                ).status_code,
                200,
            )
            self.assertEqual(self.client.post("/api/auth/client/pin-unlock", headers=ch, json={"pin": "3344"}).status_code, 200)
            att = self.client.get("/api/admin/attendance", headers=ah).json()
            self.assertEqual(len(att["liveClients"]), 1)
            self.assertTrue(any("Entered through PIN" in row["event"] for row in att["logs"]))
            self.assertTrue(any("Entered through User ID and Password" in row["event"] for row in att["logs"]))

            # Sec 7.4: USDT Buy + Client Cancel Purchase returning token to Open pool with star
            bo = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "usdt", "slab_id": "s1", "quantity": 1000},
            ).json()["order"]
            self.assertEqual(bo["tokenId"], "TOK-901")
            cb = self.client.post(f"/api/client/buy-orders/{bo['id']}/cancel", headers=ch).json()["order"]
            self.assertEqual(cb["status"], "Cancelled")
            tok_after = self.client.get("/api/admin/tokens", headers=ah).json()["tokens"][0]
            self.assertEqual(tok_after["status"], "Open")
            self.assertTrue(tok_after["returnedStar"])

            # Sec 7.2 & 7.3 & 4.1: Domestic Transfer quote + per-client unread count + Sign Out clears live
            dt = self.client.post(
                "/api/client/domestic-transfers",
                headers=ch,
                json={"from_city": "Jaipur", "to_city": "Delhi", "amount_inr": 50000},
            ).json()["transfer"]
            self.assertEqual(dt["unreadCount"], 1)
            self.assertEqual(
                self.client.post(f"/api/admin/domestic-transfers/{dt['id']}/reply", headers=ah, json={"charges": "500"}).status_code,
                200,
            )
            dt_rep1 = self.client.post(
                f"/api/client/domestic-transfers/{dt['id']}/reply",
                headers=ch,
                json={"text": "Pickup timing?"},
            ).json()["transfer"]
            dt_rep2 = self.client.post(
                f"/api/client/domestic-transfers/{dt['id']}/reply",
                headers=ch,
                json={"text": "Please confirm"},
            ).json()["transfer"]
            self.assertEqual(len(dt_rep2["conversation"]), 3)
            self.assertEqual(dt_rep2["unreadCount"], 2)
            dt_read = self.client.post(f"/api/admin/domestic-transfers/{dt['id']}/mark-read", headers=ah).json()["transfer"]
            self.assertEqual(dt_read["unreadCount"], 0)
            self.assertFalse(dt_read["unreadByAdmin"])
            self.assertEqual(self.client.post("/api/auth/client/logout", headers=ch).status_code, 200)
            att_after_logout = self.client.get("/api/admin/attendance", headers=ah).json()
            self.assertEqual(len(att_after_logout["liveClients"]), 0)

    def test_weekly_sunday_purge_deletes_prior_week_transactions(self):
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import run_weekly_sunday_purge_if_due

        ist = ZoneInfo("Asia/Kolkata")
        self.store["buy_orders"] = [
            {"id": "ORD-MON", "created_at": "2026-12-14T12:00:00+05:30"},
            {"id": "ORD-SAT", "created_at": "2026-12-19T18:30:00+05:30"},
            {"id": "ORD-NEW-MON", "created_at": "2026-12-21T09:00:00+05:30"},
        ]
        self.store["sell_orders"] = [
            {"id": "SELL-FRI", "created_at": "2026-12-18T14:00:00+05:30"},
            {"id": "SELL-NEW-MON", "created_at": "2026-12-21T09:10:00+05:30"},
        ]
        self.store["domestic_transfers"] = [
            {"id": "DT-TUE", "created_at": "2026-12-15T15:00:00+05:30"},
        ]

        # On Sunday, all Mon-Sat transactions from the ending week are purged
        res_sun = run_weekly_sunday_purge_if_due(
            self.fake_sb,
            current_dt=datetime(2026, 12, 20, 0, 5, tzinfo=ist),
            force=True,
        )
        self.assertTrue(res_sun["ran"])
        self.assertEqual([r["id"] for r in self.store["buy_orders"]], ["ORD-NEW-MON"])
        self.assertEqual([r["id"] for r in self.store["sell_orders"]], ["SELL-NEW-MON"])
        self.assertEqual(self.store["domestic_transfers"], [])

        # On Monday, current week orders are retained
        res_mon = run_weekly_sunday_purge_if_due(
            self.fake_sb,
            current_dt=datetime(2026, 12, 21, 9, 30, tzinfo=ist),
            force=True,
        )
        self.assertTrue(res_mon["ran"])
        self.assertEqual([r["id"] for r in self.store["buy_orders"]], ["ORD-NEW-MON"])
        self.assertEqual([r["id"] for r in self.store["sell_orders"]], ["SELL-NEW-MON"])

    def test_partial_out_of_stock_selling_vs_purchasing(self):
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "11:30",
                "working_hours_end": "19:00",
                "working_days": [0, 1, 2, 3, 4, 5],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Jaipur", "Delhi"],
            }
        ]
        self.store["products"] = [
            {
                "id": "aed",
                "name": "AED (DHIRAM)",
                "short_name": "AED (DHIRAM)",
                "is_live": True,
                "buy_enabled": True,
                "sell_enabled": True,
                "buy_suspended": False,
                "sell_suspended": False,
                "selling_out_of_stock": False,
                "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10,
                "base_sell_rate": 26.70,
                "buy_robot_mode": True,
                "sell_robot_mode": True,
                "direct_sell_open": True,
                "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "as1", "product_id": "aed", "side": "buy", "label": "SLAB 1", "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000", "offset_value": 0.0, "sort_order": 1},
            {"id": "ass1", "product_id": "aed", "side": "sell", "label": "SLAB 1", "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000", "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        async def fake_upload(file, prefix):
            return (file.filename or "file.png", f"https://example.test/{prefix}/{file.filename or 'file.png'}")

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.upload_file_to_storage", side_effect=fake_upload),
            patch("app.routers.admin.upload_file_to_storage", side_effect=fake_upload),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            adm = self.client.post("/api/auth/admin/login", json={"username": "admin", "password": "Admin@123"}).json()
            ah = {"Authorization": f"Bearer {adm['access_token']}"}
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}

            # Mark AED Selling Out of Stock only
            upd = self.client.put(
                "/api/admin/products/aed/suspend",
                headers=ah,
                json={"field": "stock_status", "selling_out_of_stock": True, "purchasing_out_of_stock": False},
            )
            self.assertEqual(upd.status_code, 200)
            self.assertTrue(upd.json()["product"]["sellingOutOfStock"])
            self.assertFalse(upd.json()["product"]["purchasingOutOfStock"])
            self.assertTrue(upd.json()["product"]["isLive"])

            # Client BUY (Admin Selling) must be blocked
            buy_res = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "as1", "quantity": 5000, "pickup_city": "Dubai (DXB)"},
            )
            self.assertEqual(buy_res.status_code, 403)

            # Client SELL (Admin Buying / Purchasing) stays open!
            sell_res = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "ass1", "quantity": 5000, "settlement_mode": "Cash in India", "city": "Jaipur"},
            )
            self.assertEqual(sell_res.status_code, 200)
            sell_id = sell_res.json()["order"]["id"]
            self.assertEqual(sell_res.json()["order"]["unreadCount"], 1)

            # Client reply bumps sell order unread count -> 2, Admin mark-read resets -> 0
            sell_rep = self.client.post(
                f"/api/client/sell-orders/{sell_id}/reply",
                headers=ch,
                json={"text": "Ready in DXB"},
            ).json()["order"]
            self.assertEqual(sell_rep["unreadCount"], 2)
            sell_read = self.client.post(f"/api/admin/sell-orders/{sell_id}/mark-read", headers=ah).json()["order"]
            self.assertEqual(sell_read["unreadCount"], 0)
            self.assertFalse(sell_read["unreadByAdmin"])

            # Flyers: publish Bottom Banner targeting AED (DHIRAM), toggle Inactive -> Active, clear all
            fly_res = self.client.post(
                "/api/admin/flyers",
                headers=ah,
                json={
                    "title": "AED Desk Alert",
                    "target_channel": "Both",
                    "target_section": "AED (DHIRAM)",
                    "placement": "Bottom Banner",
                    "message": "Special DXB pickup open",
                },
            )
            self.assertEqual(fly_res.status_code, 200)
            fly = fly_res.json()["flyer"]
            self.assertEqual(fly["placement"], "Bottom Banner")
            self.assertEqual(fly["targetSection"], "AED (DHIRAM)")
            self.assertTrue(fly["isActive"])

            tog = self.client.post(f"/api/admin/flyers/{fly['id']}/toggle", headers=ah).json()["flyer"]
            self.assertFalse(tog["isActive"])
            self.assertEqual(self.client.delete("/api/admin/flyers/clear", headers=ah).status_code, 200)
            self.assertEqual(self.client.get("/api/admin/flyers", headers=ah).json()["flyers"], [])

            # Business Hours save + Go Offline kill switch
            bh = self.client.put(
                "/api/admin/platform/business-hours",
                headers=ah,
                json={"working_days": [0, 1, 2, 3, 4, 5], "working_hours_start": "10:00", "working_hours_end": "20:00"},
            )
            self.assertEqual(bh.status_code, 200)
            self.assertEqual(bh.json()["workingHoursStart"], "10:00")
            self.assertEqual(bh.json()["workingHoursEnd"], "20:00")
            self.assertIn("10:00 AM – 8:00 PM IST", bh.json()["workingHoursWindow"])

            # Going Offline blocks new orders even during business hours
            off = self.client.post("/api/admin/platform/go-offline", headers=ah)
            self.assertEqual(off.status_code, 200)
            self.assertTrue(off.json()["systemOffline"])
            self.assertFalse(off.json()["isEffectivelyLive"])
            blocked_buy = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "as1", "quantity": 5000},
            )
            self.assertEqual(blocked_buy.status_code, 403)
            # Turning Offline back off restores live status
            on_again = self.client.post("/api/admin/platform/go-offline", headers=ah)
            self.assertFalse(on_again.json()["systemOffline"])

    def test_service_charge_confirmation_and_token_amount_inclusion(self):
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import compute_charge_breakdown, format_inr_amount, ttl_invalidate

        ttl_invalidate()
        self.assertEqual(format_inr_amount(124400), "₹ 1,24,400.00")
        self.assertEqual(compute_charge_breakdown("₹1,000", 123400), (1000.0, 123400.0, 124400.0))

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "11:30",
                "working_hours_end": "19:00",
                "working_days": [0, 1, 2, 3, 4, 5],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Jaipur", "Delhi", "Nagpur"],
            }
        ]

        self.store["products"] = [
            {
                "id": "aed",
                "name": "AED (DHIRAM)",
                "short_name": "AED (DHIRAM)",
                "is_live": True,
                "buy_enabled": True,
                "sell_enabled": True,
                "buy_suspended": False,
                "sell_suspended": False,
                "selling_out_of_stock": False,
                "purchasing_out_of_stock": False,
                "base_buy_rate": 25.00,
                "base_sell_rate": 24.50,
                "buy_robot_mode": True,
                "sell_robot_mode": True,
                "direct_sell_open": True,
                "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "as1", "product_id": "aed", "side": "buy", "label": "SLAB 1", "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000", "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        async def fake_upload(file, prefix):
            return (file.filename or "file.png", f"https://example.test/{prefix}/{file.filename or 'file.png'}")

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.upload_file_to_storage", side_effect=fake_upload),
            patch("app.routers.admin.upload_file_to_storage", side_effect=fake_upload),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            adm = self.client.post("/api/auth/admin/login", json={"username": "admin", "password": "Admin@123"}).json()
            ah = {"Authorization": f"Bearer {adm['access_token']}"}
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}

            # Create AED BUY order (10,000 * 25.00 = ₹2,50,000.00)
            buy_res = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "as1", "quantity": 10000, "pickup_city": "Dubai (DXB)"},
            )
            self.assertEqual(buy_res.status_code, 200)
            order_id = buy_res.json()["order"]["id"]

            # Admin quotes ₹1,500 service charge -> Total Payable = ₹2,51,500.00
            rep = self.client.post(
                f"/api/admin/buy-orders/{order_id}/reply",
                headers=ah,
                json={"charges": "1500", "admin_note": "Nagpur handover charge", "quick_ask_city": False},
            )
            self.assertEqual(rep.status_code, 200)

            # Client clicks "Yes, I Agree for the Payment" -> confirmation + total payable recorded
            agree = self.client.post(f"/api/client/buy-orders/{order_id}/agree", headers=ch)
            self.assertEqual(agree.status_code, 200)
            last_msg = agree.json()["order"]["aedConversation"][-1]["text"]
            self.assertIn("Total Payable Amount: ₹ 2,51,500.00", last_msg)

            # Even if issued with base amount only, backend auto-includes the service charge in token amount
            iss = self.client.post(
                f"/api/admin/buy-orders/{order_id}/issue-token",
                headers=ah,
                json={
                    "denomination": "₹10",
                    "serial": "77C 9911",
                    "name": "Desk",
                    "mobile": "9999999999",
                    "city": "Nagpur",
                    "amount": "₹ 2,50,000.00",
                    "remark": "Include charge",
                },
            )
            self.assertEqual(iss.status_code, 200)
            issued_ord = iss.json()["order"]
            self.assertEqual(issued_ord["originToken"]["amount"], "₹ 2,51,500.00")
            self.assertIn("6. Amount: ₹ 2,51,500.00", issued_ord["tokenSummary"])

            # Client submits paid token receipt & parallel DXB destination token -> Admin verifies -> Admin updates dest token & uploads DXB token image -> auto-moves to Completed Sale
            rcp = self.client.post(
                f"/api/client/buy-orders/{order_id}/receipt",
                headers=ch,
                files={"file": ("paid_inr.png", b"PNGDATA", "image/png")},
            )
            self.assertEqual(rcp.status_code, 200)
            dest = self.client.post(
                f"/api/client/buy-orders/{order_id}/destination-token",
                headers=ch,
                json={"denomination": "10 AED", "serial": "DXB-101", "name": "Ali", "mobile": "971500000", "city": "Dubai", "amount": "10000 AED", "remark": "Desk"},
            )
            self.assertEqual(dest.status_code, 200)
            conf = self.client.post(f"/api/admin/buy-orders/{order_id}/confirm-payment", headers=ah)
            self.assertEqual(conf.status_code, 200)
            self.assertTrue(conf.json()["order"]["paymentConfirmedByAdmin"])

            upd_dest = self.client.post(
                f"/api/admin/buy-orders/{order_id}/update-destination-token",
                headers=ah,
                json={"denomination": "10 AED", "serial": "DXB-101-VERIFIED", "name": "Ali", "mobile": "971500000", "city": "Dubai", "amount": "10000 AED", "remark": "Verified"},
            )
            self.assertEqual(upd_dest.status_code, 200)
            self.assertEqual(upd_dest.json()["order"]["destinationToken"]["serial"], "DXB-101-VERIFIED")

            dxb_up = self.client.post(
                f"/api/admin/buy-orders/{order_id}/received-token-photo",
                headers=ah,
                files={"file": ("dxb_final_token.png", b"DXBDATA", "image/png")},
            )
            self.assertEqual(dxb_up.status_code, 200)
            completed_ord = dxb_up.json()["order"]
            self.assertEqual(completed_ord["status"], "Completed Sale")
            self.assertTrue(completed_ord["deliveryScreenshotUploaded"])


if __name__ == "__main__":
    unittest.main()
