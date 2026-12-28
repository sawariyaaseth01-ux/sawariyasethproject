import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402
from app.auth import hash_secret, verify_secret  # noqa: E402
from app.main import app  # noqa: E402
from app import utils  # noqa: E402


class FakeQuery:
    def __init__(self, table_name: str, store: dict):
        self.table_name = table_name
        self.store = store
        self._filters = []
        self._op = "select"
        self._payload = None
        self._limit = None
        self._on_conflict = None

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

    def upsert(self, payload, on_conflict=None):
        self._op = "upsert"
        self._payload = payload
        self._on_conflict = on_conflict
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

    def gte(self, col, val):
        self._filters.append(("gte", col, val))
        return self

    def in_(self, col, vals):
        self._filters.append(("in", col, list(vals)))
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, count=None, *_args, **_kwargs):
        # The real PostgREST honours this. Leaving it a no-op here let a
        # change to a query's limit pass the suite while behaving differently
        # against the database.
        self._limit = count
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
            if op == "gte" and rv < str(val):
                return False
            if op == "in" and row.get(col) not in val:
                return False
        return True

    def execute(self):
        rows = self.store.setdefault(self.table_name, [])
        if self._op == "select":
            data = [r for r in rows if self._matches(r)]
            if self._limit is not None:
                data = data[: int(self._limit)]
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
        if self._op == "upsert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            key = self._on_conflict or "id"
            written = []
            for item in items:
                copy_item = dict(item)
                existing = next((r for r in rows if r.get(key) == copy_item.get(key)), None)
                if existing is not None:
                    existing.update(copy_item)
                    written.append(existing)
                else:
                    copy_item.setdefault("id", f"id-{len(rows) + 1}")
                    rows.append(copy_item)
                    written.append(copy_item)
            return type("Res", (), {"data": written})()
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
        # These helpers keep in-process fallbacks for the life of the process.
        # Left alone, one test's domestic-transfer chat shows up in the next
        # test that reuses the same transfer id.
        from app.utils import reset_in_process_fallbacks
        reset_in_process_fallbacks()
        # start_client_session latches this once the column is missing, and
        # the latch would otherwise carry into every test that follows.
        import app.auth as _auth
        _auth._CLIENT_SESSION_COLUMN_MISSING = False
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
        # _ACTIVE_CLIENTS is module-level state that survives between tests;
        # clear it so one test's logins cannot inflate another's live count.
        from app.utils import _ACTIVE_CLIENTS, _ACTIVE_CLIENTS_LOCK
        with _ACTIVE_CLIENTS_LOCK:
            _ACTIVE_CLIENTS.clear()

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

    def test_marking_notifications_read_by_id_set(self):
        """Opening a section clears only the notifications that pointed at it.

        The empty-list case matters most: a section with nothing waiting for it
        must not be read as "clear every notification I have".
        """
        from app.utils import mark_activity_notifications_read

        self.fake_sb.store["activity_notifications"] = [
            {"id": "n1", "target_role": "client", "client_id": "c1", "unread": True},
            {"id": "n2", "target_role": "client", "client_id": "c1", "unread": True},
            {"id": "n3", "target_role": "client", "client_id": "c1", "unread": True},
        ]
        unread = lambda: {r["id"] for r in self.fake_sb.store["activity_notifications"] if r["unread"]}

        # An empty set means "nothing matched", never "clear everything".
        mark_activity_notifications_read(
            self.fake_sb, target_role="client", client_id="c1", notif_ids=[]
        )
        self.assertEqual(unread(), {"n1", "n2", "n3"})

        # A named set clears exactly those.
        mark_activity_notifications_read(
            self.fake_sb, target_role="client", client_id="c1", notif_ids=["n1", "n3"]
        )
        self.assertEqual(unread(), {"n2"})

        # No target at all still means "clear every unread one".
        mark_activity_notifications_read(self.fake_sb, target_role="client", client_id="c1")
        self.assertEqual(unread(), set())

    def test_wallet_accepts_scanner_or_address_or_both(self):
        """A client needs only one of the two to identify their wallet.

        Requiring both blocked anyone who had a QR screenshot but had not typed
        the address, or had the address but no screenshot.
        """
        async def fake_upload(_file, _prefix):
            return ("scanner.png", "https://example.test/scanner.png")

        self.fake_sb.store["buy_orders"] = [
            {"id": "BUY-1", "client_id": "c1", "client_name": "Tester", "status": "Unsettled Sale"},
        ]

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.upload_file_to_storage", side_effect=fake_upload),
            patch("app.routers.client._get_client_buy_order", return_value={"id": "BUY-1"}),
            patch("app.routers.client.serialize_buy_order", side_effect=lambda r: {"id": r["id"]}),
            patch("app.routers.client.record_activity_notification"),
            patch("app.routers.client.bump_order_unread"),
        ):
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "CL-101", "password": "Password@123"},
            )
            self.assertEqual(login.status_code, 200)
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
            url = "/api/client/buy-orders/BUY-1/scanner"

            # Neither one: still refused, with a message naming both options.
            none_given = self.client.post(url, headers=headers, data={"wallet_address": ""})
            self.assertEqual(none_given.status_code, 400)
            self.assertIn("Either one is enough", none_given.json()["detail"])

            # Address only, no image.
            addr_only = self.client.post(
                url, headers=headers, data={"wallet_address": "0xABCDEF"}
            )
            self.assertEqual(addr_only.status_code, 200)

            # Image only, no typed address.
            file_only = self.client.post(
                url,
                headers=headers,
                data={"wallet_address": ""},
                files={"file": ("qr.png", b"fake-png-bytes", "image/png")},
            )
            self.assertEqual(file_only.status_code, 200)

            # Both, and they disagree: still rejected, as before.
            mismatch = self.client.post(
                url,
                headers=headers,
                data={"wallet_address": "0xABCDEF", "embedded_address": "0x999999"},
                files={"file": ("qr.png", b"fake-png-bytes", "image/png")},
            )
            self.assertEqual(mismatch.status_code, 400)
            self.assertIn("mismatch", mismatch.json()["detail"].lower())

    def test_change_counter_bumps_only_on_successful_writes(self):
        """The live-update stream is driven by this counter.

        If a write failed to bump it, every open browser would sit on stale
        data until the 30-second safety net; if a read bumped it, every browser
        would re-fetch the whole bootstrap for nothing.
        """
        from app import events

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
        ):
            start = events.current()

            # A read changes nothing, so it must not wake anybody up.
            self.assertEqual(self.client.get("/api/health").status_code, 200)
            self.assertEqual(events.current(), start)

            # A rejected write changed nothing either.
            bad = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "wrong-password"},
            )
            self.assertEqual(bad.status_code, 401)
            self.assertEqual(events.current(), start)

            # A successful write bumps exactly once.
            ok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            )
            self.assertEqual(ok.status_code, 200)
            self.assertEqual(events.current(), start + 1)

    def test_event_stream_requires_a_valid_token(self):
        """The stream reveals when data changes, so it is not public."""
        self.assertEqual(self.client.get("/api/events/stream").status_code, 401)
        self.assertEqual(
            self.client.get(
                "/api/events/stream",
                headers={"Authorization": "Bearer not-a-real-token"},
            ).status_code,
            401,
        )

    def test_admin_create_client_validates_pin_format_and_allows_shared_starter_pin(self):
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

            # A PIN already held by CL-101 is accepted: CL-101 has not completed
            # first-time setup, so '2580' is only a starter PIN. Admins must be
            # able to reuse one default PIN for every new client.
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
            self.assertEqual(dup_res.status_code, 200, dup_res.text)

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

    def test_attendance_says_which_day_it_was_not_always_today(self):
        """Yesterday's sign-in must not keep calling itself today's.

        The words "Today, 9:39 PM" used to be written into the row when it was
        created and then stored, so every old entry went on claiming to be
        today's and the admin could not tell one day's attendance from another.
        The time is worked out from created_at when the row is read instead.
        """
        from app.utils import attendance_day_fields, now_ist, WEEKLY_PURGE_TABLES
        today = now_ist()

        fresh = attendance_day_fields(today.isoformat(), "Today, 9:39 PM")
        self.assertTrue(fresh["time"].startswith("Today,"), fresh["time"])
        self.assertEqual(fresh["dateKey"], today.date().isoformat())

        # The row that caused the complaint: written yesterday, stored label
        # still says "Today", and it must no longer be believed.
        y = today - timedelta(days=1)
        old = attendance_day_fields(y.isoformat(), "Today, 9:39 PM")
        self.assertTrue(old["time"].startswith("Yesterday,"), old["time"])
        self.assertNotIn("Today", old["time"])
        self.assertEqual(old["dateKey"], y.date().isoformat())

        # Older than that is filed under its real date.
        older = today - timedelta(days=4)
        far = attendance_day_fields(older.isoformat(), "Today, 9:39 PM")
        self.assertIn(older.strftime("%d %b %Y"), far["time"])
        self.assertNotIn("Today", far["time"])

        # Each day is its own folder, so the panel can group them.
        self.assertNotEqual(fresh["dateKey"], old["dateKey"])
        self.assertTrue(all(f["dateLabel"] for f in (fresh, old, far)))

        # A row written before created_at existed still shows what it stored.
        self.assertEqual(
            attendance_day_fields("", "Today, 9:39 PM")["time"], "Today, 9:39 PM"
        )

        # And the week's attendance goes out with the Sunday flush.
        self.assertIn("attendance_logs", WEEKLY_PURGE_TABLES)

    def test_weekly_purge_runs_at_sunday_2355_not_sunday_midnight(self):
        """Client data survives all of Sunday and is flushed at Sunday 11:55 PM IST."""
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import get_weekly_purge_cutoff, run_weekly_sunday_purge_if_due

        ist = ZoneInfo("Asia/Kolkata")
        # 2026-12-20 is a Sunday; 2026-12-21 is the following Monday.
        def seed():
            self.store["buy_orders"] = [
                {"id": "ORD-LAST-WEEK", "created_at": "2026-12-09T12:00:00+05:30"},
                {"id": "ORD-MON", "created_at": "2026-12-14T12:00:00+05:30"},
                {"id": "ORD-SAT", "created_at": "2026-12-19T18:30:00+05:30"},
                {"id": "ORD-SUN-EVE", "created_at": "2026-12-20T21:00:00+05:30"},
                {"id": "ORD-NEW-MON", "created_at": "2026-12-21T09:00:00+05:30"},
            ]
            self.store["sell_orders"] = [
                {"id": "SELL-FRI", "created_at": "2026-12-18T14:00:00+05:30"},
                {"id": "SELL-NEW-MON", "created_at": "2026-12-21T09:10:00+05:30"},
            ]
            self.store["domestic_transfers"] = [
                {"id": "DT-TUE", "created_at": "2026-12-15T15:00:00+05:30"},
            ]

        # The cutoff is always the most recent Sunday 23:55 that has passed.
        self.assertEqual(
            get_weekly_purge_cutoff(datetime(2026, 12, 20, 10, 0, tzinfo=ist)),
            datetime(2026, 12, 13, 23, 55, tzinfo=ist),
        )
        self.assertEqual(
            get_weekly_purge_cutoff(datetime(2026, 12, 20, 23, 56, tzinfo=ist)),
            datetime(2026, 12, 20, 23, 55, tzinfo=ist),
        )
        self.assertEqual(
            get_weekly_purge_cutoff(datetime(2026, 12, 21, 9, 30, tzinfo=ist)),
            datetime(2026, 12, 20, 23, 55, tzinfo=ist),
        )

        # Sunday daytime: this week is still fully visible to the client.
        seed()
        res_sun_day = run_weekly_sunday_purge_if_due(
            self.fake_sb, current_dt=datetime(2026, 12, 20, 10, 0, tzinfo=ist), force=True
        )
        self.assertTrue(res_sun_day["ran"])
        self.assertEqual(
            [r["id"] for r in self.store["buy_orders"]],
            ["ORD-MON", "ORD-SAT", "ORD-SUN-EVE", "ORD-NEW-MON"],
        )
        self.assertEqual([r["id"] for r in self.store["sell_orders"]], ["SELL-FRI", "SELL-NEW-MON"])
        self.assertEqual([r["id"] for r in self.store["domestic_transfers"]], ["DT-TUE"])

        # Sunday 23:56: the whole week, Sunday evening included, is flushed.
        seed()
        res_flush = run_weekly_sunday_purge_if_due(
            self.fake_sb, current_dt=datetime(2026, 12, 20, 23, 56, tzinfo=ist), force=True
        )
        self.assertTrue(res_flush["ran"])
        self.assertEqual([r["id"] for r in self.store["buy_orders"]], ["ORD-NEW-MON"])
        self.assertEqual([r["id"] for r in self.store["sell_orders"]], ["SELL-NEW-MON"])
        self.assertEqual(self.store["domestic_transfers"], [])

        # Monday: the new week's orders are kept.
        res_mon = run_weekly_sunday_purge_if_due(
            self.fake_sb, current_dt=datetime(2026, 12, 21, 9, 30, tzinfo=ist), force=True
        )
        self.assertTrue(res_mon["ran"])
        self.assertEqual([r["id"] for r in self.store["buy_orders"]], ["ORD-NEW-MON"])
        self.assertEqual([r["id"] for r in self.store["sell_orders"]], ["SELL-NEW-MON"])

    def test_two_switches_each_answer_their_own_question(self):
        """One switch per question, and the master outranks the other two.

        The client's own list has exactly two: stop/start trading during
        working hours, and open/close the desk after them. Neither may move
        the other, and neither may change the saved hours.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        import app.utils as utils
        ttl_invalidate()
        utils.set_trading_paused_fallback(False)

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "11:30",
                "working_hours_end": "19:00",
                "working_days": [0, 1, 2, 3, 4, 5],
                "admin_after_hours_override": False,
                "trading_paused": False,
                "supported_indian_cities": ["Delhi"],
            }
        ]

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            # Sunday 09:00 IST: outside business hours, so it starts closed.
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 20, 9, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            adm = self.client.post("/api/auth/admin/login", json={"username": "admin", "password": "Admin@123"}).json()
            ah = {"Authorization": f"Bearer {adm['access_token']}"}

            closed = self.client.get("/api/platform/status").json()
            self.assertFalse(closed["isEffectivelyLive"])

            # Switch 2 opens the desk on a Sunday, and says so by itself.
            ttl_invalidate()
            live = self.client.post("/api/admin/platform/after-hours-override", headers=ah).json()
            self.assertTrue(live["isEffectivelyLive"])
            self.assertTrue(live["adminAfterHoursOverride"])
            self.assertFalse(live["tradingPaused"])

            # Switch 1 stops the desk without disturbing switch 2's position.
            ttl_invalidate()
            paused = self.client.post("/api/admin/platform/pause-trading", headers=ah).json()
            self.assertFalse(paused["isEffectivelyLive"])
            self.assertTrue(paused["tradingPaused"])
            self.assertTrue(paused["adminAfterHoursOverride"], "switch 1 must not move switch 2")

            ttl_invalidate()
            resumed = self.client.post("/api/admin/platform/pause-trading", headers=ah).json()
            self.assertTrue(resumed["isEffectivelyLive"])
            self.assertTrue(resumed["adminAfterHoursOverride"], "switch 1 must not move switch 2")

            # Switch 2 back off, and the Sunday desk closes again. Switch 1
            # stays exactly where the admin last left it.
            ttl_invalidate()
            closed_again = self.client.post("/api/admin/platform/after-hours-override", headers=ah).json()
            self.assertFalse(closed_again["adminAfterHoursOverride"])
            self.assertFalse(closed_again["isEffectivelyLive"])
            self.assertFalse(closed_again["tradingPaused"], "switch 2 must not move switch 1")

            # The master switch the client dropped is gone for good. The SPA
            # catch-all at main.py answers the path for GET, so a POST to it
            # comes back 405 rather than 404; either way there is no endpoint
            # behind it any more.
            ttl_invalidate()
            self.assertEqual(
                self.client.post("/api/admin/platform/go-offline", headers=ah).status_code,
                405,
                "the third switch must no longer exist",
            )
            self.assertNotIn("systemOffline", self.client.get("/api/platform/status").json())

    def test_the_portal_opens_itself_on_schedule_whatever_was_tapped_yesterday(self):
        """The client's first sentence: the portal auto-opens and auto-closes on its own.

        This replaces a test of the master switch, which deliberately survived
        the arrival of working hours. The client dropped that switch, so the
        rule is now the opposite one and worth pinning down: a desk stopped on
        Sunday must still open by itself at Monday's scheduled time, with
        nobody tapping anything.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        import app.utils as utils
        ttl_invalidate()
        utils.set_trading_paused_fallback(False)

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "11:30",
                "working_hours_end": "19:00",
                "working_days": [0, 1, 2, 3, 4, 5],
                "admin_after_hours_override": False,
                "trading_paused": False,
                "supported_indian_cities": ["Delhi"],
            }
        ]

        common = (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        )
        for p in common:
            p.start()
        try:
            adm = self.client.post("/api/auth/admin/login", json={"username": "admin", "password": "Admin@123"}).json()
            ah = {"Authorization": f"Bearer {adm['access_token']}"}

            # Sunday morning: the admin opens the desk for the day.
            with patch("app.utils.now_ist", return_value=datetime(2026, 12, 20, 9, 0, tzinfo=ZoneInfo("Asia/Kolkata"))):
                ttl_invalidate()
                sunday = self.client.post("/api/admin/platform/after-hours-override", headers=ah).json()
                self.assertTrue(sunday["adminAfterHoursOverride"])
                self.assertTrue(sunday["isEffectivelyLive"], "Sunday is open by switch 2")

            # Monday, before the scheduled start. The override is still on, so
            # the desk is open - this switch does not expire by itself, which
            # is the one gap left in the client's spec.
            with patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 9, 0, tzinfo=ZoneInfo("Asia/Kolkata"))):
                ttl_invalidate()
                early = self.client.get("/api/platform/status").json()
                self.assertFalse(early["isWorkingHours"])
                self.assertTrue(early["adminAfterHoursOverride"])

            # Switch 2 back off, and now the schedule alone is in charge.
            with patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 9, 30, tzinfo=ZoneInfo("Asia/Kolkata"))):
                ttl_invalidate()
                res = self.client.post("/api/admin/platform/after-hours-override", headers=ah).json()
                self.assertFalse(res["adminAfterHoursOverride"])
                self.assertFalse(res["isEffectivelyLive"], "9:30 AM is before the 11:30 start")

            # 11:30 AM Monday: nobody taps anything, and it opens itself.
            with patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 11, 30, tzinfo=ZoneInfo("Asia/Kolkata"))):
                ttl_invalidate()
                opened = self.client.get("/api/platform/status").json()
                self.assertTrue(opened["isWorkingHours"])
                self.assertTrue(opened["isEffectivelyLive"], "the schedule opens the portal on its own")

            # 7:00 PM Monday: and it closes itself again.
            with patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 19, 1, tzinfo=ZoneInfo("Asia/Kolkata"))):
                ttl_invalidate()
                shut = self.client.get("/api/platform/status").json()
                self.assertFalse(shut["isWorkingHours"])
                self.assertFalse(shut["isEffectivelyLive"], "the schedule closes the portal on its own")
        finally:
            for p in common:
                p.stop()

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

            # Business Hours save + the stop-trading switch
            bh = self.client.put(
                "/api/admin/platform/business-hours",
                headers=ah,
                json={"working_days": [0, 1, 2, 3, 4, 5], "working_hours_start": "10:00", "working_hours_end": "20:00"},
            )
            self.assertEqual(bh.status_code, 200)
            self.assertEqual(bh.json()["workingHoursStart"], "10:00")
            self.assertEqual(bh.json()["workingHoursEnd"], "20:00")
            self.assertIn("10:00 AM – 8:00 PM IST", bh.json()["workingHoursWindow"])

            # Stopping trading blocks new orders even during business hours
            off = self.client.post("/api/admin/platform/pause-trading", headers=ah)
            self.assertEqual(off.status_code, 200)
            self.assertTrue(off.json()["tradingPaused"])
            self.assertFalse(off.json()["isEffectivelyLive"])
            blocked_buy = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "as1", "quantity": 5000},
            )
            self.assertEqual(blocked_buy.status_code, 403)
            # Starting it again restores live status
            on_again = self.client.post("/api/admin/platform/pause-trading", headers=ah)
            self.assertFalse(on_again.json()["tradingPaused"])

    def test_the_chatbot_opens_on_today_and_not_on_older_days(self):
        """A client must not be shown chat from two and three days ago.

        The thread used to carry every message ever sent, so opening the
        chatbot meant scrolling past old conversations to reach today. The
        client's view is now today only; the admin's own log keeps everything,
        because that is the record.
        """
        from app.utils import now_ist
        client_uuid = self.store["clients"][0]["id"]
        today = now_ist()
        older = [
            {
                "id": "MSG-OLD1", "client_id": client_uuid, "client_name": "Rameshwar Sharma",
                "source": "Website", "sender": "user", "text": "message from three days ago",
                "timestamp_label": "11:02 AM", "unread_by_admin": False,
                "created_at": (today - timedelta(days=3)).isoformat(),
            },
            {
                "id": "MSG-OLD2", "client_id": client_uuid, "client_name": "Rameshwar Sharma",
                "source": "Admin Desk", "sender": "admin", "text": "reply from yesterday",
                "timestamp_label": "04:10 PM", "unread_by_admin": False,
                "created_at": (today - timedelta(days=1)).isoformat(),
            },
        ]
        self.store["chat_messages"] = list(older)

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            ch = {"Authorization": f"Bearer {login.json()['access_token']}"}

            seen = self.client.get("/api/client/chat", headers=ch)
            self.assertEqual(seen.status_code, 200, seen.text)
            texts = [m["text"] for m in seen.json()["messages"]]
            self.assertNotIn("message from three days ago", texts)
            self.assertNotIn("reply from yesterday", texts)

            # Today's thread opens genuinely empty. It used to be greeted
            # afresh each morning; the client asked for that paragraph gone.
            self.assertEqual(texts, [])

            # Sending today puts the message in today's thread, and only it.
            sent = self.client.post("/api/client/chat", headers=ch, json={"text": "today's question"})
            self.assertEqual(sent.status_code, 200, sent.text)
            today_texts = [m["text"] for m in sent.json()["messages"]]
            self.assertIn("today's question", today_texts)
            self.assertNotIn("reply from yesterday", today_texts)

            # Nothing was deleted: the older rows are still in the database, and
            # the admin's log still shows them.
            kept = {r["id"] for r in self.store["chat_messages"]}
            self.assertTrue({"MSG-OLD1", "MSG-OLD2"}.issubset(kept))

            alogin = self.client.post(
                "/api/auth/admin/login", json={"username": "admin", "password": "Admin@123"}
            )
            self.assertEqual(alogin.status_code, 200, alogin.text)
            ah = {"Authorization": f"Bearer {alogin.json()['access_token']}"}
            alog = self.client.get("/api/admin/chats", headers=ah)
            self.assertEqual(alog.status_code, 200, alog.text)
            admin_texts = [m["text"] for m in alog.json()["messages"]]
            self.assertIn("message from three days ago", admin_texts)
            self.assertIn("reply from yesterday", admin_texts)

    def test_chatbot_answers_hello_with_the_faq_and_quotes_the_live_hours(self):
        """Saying hello is met with the FAQ, and the hours are never hardcoded.

        The off-hours message used to have "11:30 AM to 7:00 PM" written into
        it, so moving the working hours in the admin panel left the chatbot
        telling clients the old ones.
        """
        from app.routers.client import (
            FAQ_PROMPT, GREETING_PREFIX, _is_greeting_message, off_hours_notice,
        )

        # A bare hello is a greeting; a real question is not, whatever it
        # starts with, or it would be answered with the FAQ line instead of
        # reaching the admin.
        for opener in ("Hello", "hi", "HII", "Namaste", "good morning", "hey there"):
            self.assertTrue(_is_greeting_message(opener), opener)
        for real in ("Hi, what is today's AED rate?", "I want to sell 5000 AED",
                     "hello can you send me the token for my order please", "", "ok"):
            self.assertFalse(_is_greeting_message(real), real)

        # The hours in the notice follow whatever the admin has set.
        moved = off_hours_notice("Mon\u2013Fri 12:01 PM \u2013 8:30 PM IST")
        self.assertIn("available in working hours only", moved)
        self.assertIn("12:01 PM", moved)
        self.assertNotIn("11:30", moved)
        self.assertIn("WhatsApp", moved)

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            ch = {"Authorization": f"Bearer {login.json()['access_token']}"}

            sent = self.client.post("/api/client/chat", headers=ch, json={"text": "Hello"})
            self.assertEqual(sent.status_code, 200, sent.text)
            msgs = sent.json()["messages"]
            bot = [m["text"] for m in msgs if m["sender"] == "bot"]

            # The FAQ line comes back, whatever the hour.
            self.assertTrue(any(FAQ_PROMPT in t for t in bot), bot)
            # It is the client's own words that were sent, and they are kept.
            self.assertTrue(any(m["sender"] == "user" and m["text"] == "Hello" for m in msgs))
            # The reply lands after the message it answers.
            texts = [m["text"] for m in msgs]
            self.assertLess(texts.index("Hello"), max(i for i, t in enumerate(texts) if FAQ_PROMPT in t))
            # Nothing anywhere still quotes a hardcoded 11:30 in an hours
            # sentence it worked out for itself.
            for t in bot:
                if "available in working hours only" in t:
                    self.assertNotIn("11:30 AM to 7:00 PM", t)
            # Nothing welcomes the client any more: every bot line present is
            # a reply to what they wrote, never an opening greeting.
            self.assertTrue(all(isinstance(t, str) for t in bot))
            self.assertFalse(
                any(t.startswith(GREETING_PREFIX) for t in bot),
                f"the chatbot must not greet on its own: {bot}",
            )

    def test_the_chatbot_opens_empty_and_clears_any_greeting_already_there(self):
        """Nothing is said until the client writes.

        This replaces a test that the opening greeting appeared exactly once.
        The client asked for that paragraph gone altogether, so the rule is now
        that it never appears at all - and that a greeting already sitting in
        today's thread is cleared out rather than lingering until midnight.
        """
        from app import utils
        from app.routers.client import GREETING_PREFIX

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            ch = {"Authorization": f"Bearer {login.json()['access_token']}"}

            # Opening the chat writes nothing at all.
            first = self.client.get("/api/client/chat", headers=ch)
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(first.json()["messages"], [], "the chatbot must open empty")
            self.assertEqual(self.store["chat_messages"], [], "and must not write a row")

            # Bootstrap, the other reader, does not write one either.
            boot = self.client.get("/api/client/bootstrap", headers=ch)
            self.assertEqual(boot.status_code, 200, boot.text)
            self.assertEqual(boot.json()["chatMessages"], [])
            self.assertEqual(self.store["chat_messages"], [])

            # A greeting left over from before the change - a client who had
            # already opened the chat earlier today - is cleared on next read.
            stale = {
                "id": "MSG-STALE",
                "client_id": self.store["clients"][0]["id"],
                "client_name": "Rameshwar Sharma",
                "source": "Website",
                "sender": "bot",
                "text": GREETING_PREFIX + " Our representatives will be available in working hours only.",
                "timestamp_label": "10:00 AM",
                "unread_by_admin": False,
                "created_at": utils.now_ist().isoformat(),
            }
            self.store["chat_messages"].append(stale)

            after = self.client.get("/api/client/chat", headers=ch)
            self.assertEqual(after.status_code, 200, after.text)
            self.assertEqual(after.json()["messages"], [], "the old greeting must be cleared")
            self.assertEqual(self.store["chat_messages"], [], "and the row actually deleted")

            # A real client message is never mistaken for a greeting.
            sent = self.client.post(
                "/api/client/chat", headers=ch, json={"text": "Hi, I want to BUY GBP."}
            )
            self.assertEqual(sent.status_code, 200, sent.text)
            msgs = sent.json()["messages"]
            self.assertTrue(any(m["text"] == "Hi, I want to BUY GBP." for m in msgs))
            self.assertFalse(
                any(m["sender"] == "bot" and m["text"].startswith(GREETING_PREFIX) for m in msgs)
            )

    def test_lock_moves_client_out_of_active_and_unlock_restores_login(self):
        """Lock -> client cannot log in and shows as Locked. Unlock -> Active and can log in again."""
        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            def login():
                return self.client.post(
                    "/api/auth/client/login",
                    json={"username": "Rameshwar Sharma", "password": "Password@123"},
                )

            def status_of(code):
                rows = self.client.get("/api/admin/clients", headers=ah).json()["clients"]
                return next(c["status"] for c in rows if c["id"] == code)

            self.assertEqual(login().status_code, 200)
            self.assertEqual(status_of("CL-101"), "Active")

            # Lock -> moves to the Locked list and login is refused.
            locked = self.client.post("/api/admin/clients/CL-101/toggle-lock", headers=ah)
            self.assertEqual(locked.status_code, 200, locked.text)
            self.assertEqual(locked.json()["client"]["status"], "Locked")
            self.assertEqual(status_of("CL-101"), "Locked")
            blocked = login()
            self.assertEqual(blocked.status_code, 403)
            self.assertIn("locked", blocked.json()["detail"].lower())

            # Unlock -> back to Active and the same credentials work again.
            unlocked = self.client.post("/api/admin/clients/CL-101/toggle-lock", headers=ah)
            self.assertEqual(unlocked.status_code, 200, unlocked.text)
            self.assertEqual(unlocked.json()["client"]["status"], "Active")
            self.assertEqual(status_of("CL-101"), "Active")
            self.assertEqual(login().status_code, 200)

    def test_admin_can_edit_client_and_reset_password_and_pin(self):
        """The Edit button's three actions: update details, reset password, reset PIN."""
        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            edited = self.client.put(
                "/api/admin/clients/CL-101",
                headers=ah,
                json={
                    "username": "Rameshwar Sharma Ji",
                    "phone": "+91 99999 11111",
                    "email": "ram@trustmail.in",
                    "referred_by": "Direct Walk-in",
                    "group_name": "Mewar Royal Bullion",
                },
            )
            self.assertEqual(edited.status_code, 200, edited.text)
            body = edited.json()["client"]
            self.assertEqual(body["username"], "Rameshwar Sharma Ji")
            self.assertEqual(body["phone"], "+91 99999 11111")
            self.assertEqual(body["referredBy"], "Direct Walk-in")

            # Reset password -> the old one stops working, the new one works.
            pw = self.client.post(
                "/api/admin/clients/CL-101/change-password",
                headers=ah,
                json={"password": "FreshPass@2026"},
            )
            self.assertEqual(pw.status_code, 200, pw.text)
            old_pw = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma Ji", "password": "Password@123"},
            )
            self.assertEqual(old_pw.status_code, 401)
            new_pw = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma Ji", "password": "FreshPass@2026", "pin": "2580"},
            )
            self.assertEqual(new_pw.status_code, 200, new_pw.text)

            # Reset PIN -> the old PIN stops working, the new one works.
            rp = self.client.post(
                "/api/admin/clients/CL-101/reset-pin", headers=ah, json={"pin": "7788"}
            )
            self.assertEqual(rp.status_code, 200, rp.text)
            old_pin = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma Ji", "password": "FreshPass@2026", "pin": "2580"},
            )
            self.assertEqual(old_pin.status_code, 401)
            new_pin = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma Ji", "password": "FreshPass@2026", "pin": "7788"},
            )
            self.assertEqual(new_pin.status_code, 200, new_pin.text)

    def test_default_starter_pin_can_be_reused_across_new_clients(self):
        """Admin may hand the same starter PIN (e.g. 1234) to every new client.

        A starter PIN belongs to a client who has not completed first-time setup
        and can never resolve a PIN-only login, so it does not have to be unique.
        A PIN an activated client chose for themselves still must be.
        """
        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            def make(username, pin="1234"):
                return self.client.post(
                    "/api/admin/clients",
                    headers=ah,
                    json={"username": username, "password": "Welcome@123", "pin": pin},
                )

            # The same default PIN works for several new clients in a row.
            first = make("Govind Narayan")
            self.assertEqual(first.status_code, 200, first.text)
            second = make("Kailash Vyas")
            self.assertEqual(second.status_code, 200, second.text)
            third = make("Suresh Jain")
            self.assertEqual(third.status_code, 200, third.text)

            # It also matches the PIN the seeded pending client already holds.
            self.assertEqual(make("Deepak Soni", pin="2580").status_code, 200)

            # None of them can log in by PIN alone yet.
            early = self.client.post("/api/auth/client/pin-login", json={"pin": "1234"})
            self.assertEqual(early.status_code, 403)

            # One client completes first-time setup and picks 4321 as their own PIN.
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "Govind Narayan", "password": "Welcome@123", "pin": "1234"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            ch = {"Authorization": f"Bearer {login.json()['access_token']}"}
            setup = self.client.post(
                "/api/auth/client/complete-first-setup",
                headers=ch,
                json={
                    "old_password": "Welcome@123",
                    "new_password": "Govind@2026",
                    "old_pin": "1234",
                    "new_pin": "4321",
                },
            )
            self.assertEqual(setup.status_code, 200, setup.text)

            # Even an activated client's PIN is accepted as a STARTER PIN, because a
            # starter PIN is never what a PIN-only login resolves to.
            taken = make("Ratan Lal", pin="4321")
            self.assertEqual(taken.status_code, 200, taken.text)

            # 1234 is still free for the next new client.
            self.assertEqual(make("Mohan Das").status_code, 200)

            # Sec 5.7: a PIN is a screen lock on one client's device, not an
            # identifier, so a second client may activate on 4321 as well. This
            # used to be refused with "PIN already in use".
            l2 = self.client.post(
                "/api/auth/client/login",
                json={"username": "Kailash Vyas", "password": "Welcome@123", "pin": "1234"},
            )
            self.assertEqual(l2.status_code, 200, l2.text)
            ch2 = {"Authorization": f"Bearer {l2.json()['access_token']}"}
            shared_setup = self.client.post(
                "/api/auth/client/complete-first-setup",
                headers=ch2,
                json={
                    "old_password": "Welcome@123",
                    "new_password": "Kailash@2026",
                    "old_pin": "1234",
                    "new_pin": "4321",
                },
            )
            self.assertEqual(shared_setup.status_code, 200, shared_setup.text)

            # Two activated clients now answer to 4321, so it cannot say who is
            # logging in. That must be refused, not guessed: opening whichever
            # row came first would sign someone into another client's account.
            shared_login = self.client.post("/api/auth/client/pin-login", json={"pin": "4321"})
            self.assertEqual(shared_login.status_code, 409, shared_login.text)
            self.assertIn("Username and Password", shared_login.json()["detail"])

            # Each of them still gets in with their own username and password.
            own = self.client.post(
                "/api/auth/client/login",
                json={"username": "Kailash Vyas", "password": "Kailash@2026", "pin": "4321"},
            )
            self.assertEqual(own.status_code, 200, own.text)
            self.assertEqual(own.json()["client"]["username"], "Kailash Vyas")

            # And the PIN still unlocks that client's own session, which is all
            # 5.7 asks a PIN to do.
            unlock = self.client.post(
                "/api/auth/client/pin-unlock",
                headers={"Authorization": f"Bearer {own.json()['access_token']}"},
                json={"pin": "4321"},
            )
            self.assertEqual(unlock.status_code, 200, unlock.text)
            self.assertTrue(unlock.json()["unlocked"])

            # Admin may still reset a pending client's starter PIN to the shared default.
            code = second.json()["client"]["id"]
            reset = self.client.post(
                f"/api/admin/clients/{code}/reset-pin", headers=ah, json={"pin": "1234"}
            )
            self.assertEqual(reset.status_code, 200, reset.text)

            # Resetting a pending client onto a PIN two activated clients
            # already share is allowed as well: no clash is ever reported.
            clash = self.client.post(
                f"/api/admin/clients/{code}/reset-pin", headers=ah, json={"pin": "4321"}
            )
            self.assertEqual(clash.status_code, 200, clash.text)

            # A pending client's starter PIN never resolves a PIN-only login,
            # so it cannot shadow anyone. With 4321 now shared by two activated
            # clients, that login is refused for them too.
            self.assertEqual(
                self.client.post("/api/auth/client/pin-login", json={"pin": "4321"}).status_code,
                409,
            )
            # 1234 belongs to pending clients only, so it still asks them to
            # use First-Time Login rather than reporting a clash.
            pending_only = self.client.post("/api/auth/client/pin-login", json={"pin": "1234"})
            self.assertEqual(pending_only.status_code, 403, pending_only.text)
            self.assertIn("First-Time Login", pending_only.json()["detail"])

    def test_sell_payout_city_cash_and_bank_upi_options(self):
        """Two separate payout boxes on the SELL screen: city cash, or bank account / UPI."""
        from datetime import datetime
        from zoneinfo import ZoneInfo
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
                "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "ass1", "product_id": "aed", "side": "sell", "label": "SLAB 1", "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000", "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            base = {"product_id": "aed", "slab_id": "ass1", "quantity": 5000}

            # --- Option Box 1: cash payment in an Indian city ---------------
            cash = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**base, "settlement_mode": "Cash in India", "city": "Delhi",
                      "city_payout_note": "Karol Bagh, after 4 PM"},
            )
            self.assertEqual(cash.status_code, 200)
            cash_order = cash.json()["order"]
            self.assertEqual(cash_order["city"], "Delhi")
            self.assertEqual(cash_order["cityPayoutNote"], "Karol Bagh, after 4 PM")
            # Cash settlement must not carry any bank destination
            self.assertEqual(cash_order["bankAccountNumber"], "")
            self.assertEqual(cash_order["upiDetails"], "")

            # A city the desk has not served before is accepted: the client
            # fills it in to ask the admin about it, so refusing it here left
            # them nothing to do but ring the helpline.
            new_city = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**base, "settlement_mode": "Cash in India", "city": "Jabalpur"},
            )
            self.assertEqual(new_city.status_code, 200, new_city.text)
            self.assertEqual(new_city.json()["order"]["city"], "Jabalpur")

            # A blank city still is not, since the admin would have nothing
            # to quote charges against.
            blank_city = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**base, "settlement_mode": "Cash in India", "city": "   "},
            )
            self.assertEqual(blank_city.status_code, 400)
            self.assertIn("city", blank_city.json()["detail"].lower())

            # --- Option Box 2: bank account / UPI ---------------------------
            bank_payload = {
                **base,
                "settlement_mode": "Bank / UPI Transfer",
                "upi_details": "rameshwar@okhdfcbank",
                "account_holder_name": "Rameshwar Sharma",
                "bank_account_number": "50100123456789",
                "confirm_bank_account_number": "50100123456789",
                "bank_ifsc": "hdfc0001234",
                "bank_name": "HDFC Bank",
                "bank_branch": "Karol Bagh",
            }
            bank = self.client.post("/api/client/sell-orders", headers=ch, json=bank_payload)
            self.assertEqual(bank.status_code, 200)
            bank_order = bank.json()["order"]
            self.assertEqual(bank_order["city"], "Bank/UPI")
            self.assertEqual(bank_order["accountHolderName"], "Rameshwar Sharma")
            self.assertEqual(bank_order["bankAccountNumber"], "50100123456789")
            self.assertEqual(bank_order["bankIfsc"], "HDFC0001234")  # normalised to upper case
            self.assertEqual(bank_order["bankName"], "HDFC Bank")
            self.assertEqual(bank_order["bankBranch"], "Karol Bagh")
            self.assertEqual(bank_order["upiDetails"], "rameshwar@okhdfcbank")

            # UPI alone is enough
            upi_only = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**base, "settlement_mode": "Bank / UPI Transfer", "upi_details": "9828144556@upi"},
            )
            self.assertEqual(upi_only.status_code, 200)
            self.assertEqual(upi_only.json()["order"]["upiDetails"], "9828144556@upi")

            # Neither UPI nor bank details -> rejected
            empty = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**base, "settlement_mode": "Bank / UPI Transfer"},
            )
            self.assertEqual(empty.status_code, 400)

            # Mismatched confirm account number -> rejected
            mismatch = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**bank_payload, "confirm_bank_account_number": "50100999999999"},
            )
            self.assertEqual(mismatch.status_code, 400)
            self.assertIn("Confirm Bank Account Number", mismatch.json()["detail"])

            # Malformed IFSC -> rejected
            bad_ifsc = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**bank_payload, "bank_ifsc": "HDFC123"},
            )
            self.assertEqual(bad_ifsc.status_code, 400)
            self.assertIn("IFSC", bad_ifsc.json()["detail"])

            # Missing account holder name -> rejected
            no_holder = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={**bank_payload, "account_holder_name": "   "},
            )
            self.assertEqual(no_holder.status_code, 400)

    def test_a_upi_payout_notifies_the_aed_sale_section_not_the_chatbot(self):
        """The client's complaint: "admin ko chat bot ka hi notification aa rha, naa ki aed sale section mein".

        The Bank / UPI box on the AED sell screen used to post into the
        support chat: it showed the whole chatbot thread back to the client,
        and the admin was told about it in Chatbot Logs. Sending UPI details
        is a sell request, so it must raise a sell notification pointing at
        the AED sale section, and must not write to the chat thread at all.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [{
            "id": 1,
            "working_hours_start": "00:00",
            "working_hours_end": "23:59",
            "working_days": [0, 1, 2, 3, 4, 5, 6],
            "admin_after_hours_override": True,
            "supported_indian_cities": ["Delhi"],
        }]
        self.store["products"] = [{
            "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
            "is_live": True, "buy_enabled": True, "sell_enabled": True,
            "buy_suspended": False, "sell_suspended": False,
            "selling_out_of_stock": False, "purchasing_out_of_stock": False,
            "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
        }]
        self.store["product_slabs"] = [{
            "id": "ass1", "product_id": "aed", "side": "sell", "label": "SLAB 1",
            "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
            "offset_value": 0.0, "sort_order": 1,
        }]
        self.store["clients"][0]["first_login_completed"] = True
        self.store["chat_messages"] = []
        self.store["activity_notifications"] = []

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}

            res = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={
                    "product_id": "aed", "slab_id": "ass1", "quantity": 5000,
                    "settlement_mode": "Bank / UPI Transfer",
                    "upi_details": "rameshwar@okhdfcbank",
                },
            )
            self.assertEqual(res.status_code, 200, res.text)
            order = res.json()["order"]
            self.assertEqual(order["upiDetails"], "rameshwar@okhdfcbank")

            notes = self.store["activity_notifications"]
            self.assertTrue(notes, "the admin must be told about it")
            note = notes[-1]

            # Where the admin is sent. This is the whole complaint.
            self.assertEqual(note["target_view"], "aed-purchase")
            self.assertEqual(note["category"], "sell")
            self.assertNotEqual(note["target_view"], "chatbot-logs")
            self.assertNotIn("Help Chat", note["title"])
            # And it points at the order, so opening it shows the UPI details.
            self.assertEqual(note["ref_id"], order["id"])

            # Nothing was written into the support chat thread.
            self.assertEqual(
                self.store["chat_messages"], [],
                "a UPI payout must not open the chatbot",
            )

    def test_bank_payout_send_details_confirm_and_auto_complete(self):
        """Bank payout: Send to Customer -> client confirms -> receipt upload completes."""
        from datetime import datetime
        from zoneinfo import ZoneInfo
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
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "ass1", "product_id": "aed", "side": "sell", "label": "SLAB 1", "min_qty": 1000,
             "max_qty": 50000, "range_text": "1,000 - 50,000", "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        async def fake_upload(file, prefix):
            return (file.filename or "receipt.png", f"https://example.test/{prefix}/receipt.png")

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.upload_file_to_storage", side_effect=fake_upload),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            adm = self.client.post("/api/auth/admin/login", json={"username": "admin", "password": "Admin@123"}).json()
            ah = {"Authorization": f"Bearer {adm['access_token']}"}
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}

            bank_order = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={
                    "product_id": "aed", "slab_id": "ass1", "quantity": 5000,
                    "settlement_mode": "Bank / UPI Transfer",
                    "account_holder_name": "Rameshwar Sharma",
                    "bank_account_number": "50100123456789",
                    "confirm_bank_account_number": "50100123456789",
                    "bank_ifsc": "HDFC0001234",
                    "bank_name": "HDFC Bank",
                },
            ).json()["order"]
            sid = bank_order["id"]
            self.assertFalse(bank_order["bankDetailsSentToClient"])
            self.assertFalse(bank_order["bankDetailsConfirmedByClient"])

            # Cannot send details before the DXB token payment is confirmed
            too_early = self.client.post(f"/api/admin/sell-orders/{sid}/send-bank-details", headers=ah)
            self.assertEqual(too_early.status_code, 400)

            # Client cannot confirm before Admin sends
            early_confirm = self.client.post(f"/api/client/sell-orders/{sid}/confirm-bank-details", headers=ch)
            self.assertEqual(early_confirm.status_code, 400)

            # DXB token payment confirmed -> Admin sends the bank details back
            self.client.post(f"/api/admin/sell-orders/{sid}/confirm-receipt", headers=ah)
            sent = self.client.post(f"/api/admin/sell-orders/{sid}/send-bank-details", headers=ah)
            self.assertEqual(sent.status_code, 200)
            sent_order = sent.json()["order"]
            self.assertTrue(sent_order["bankDetailsSentToClient"])
            self.assertFalse(sent_order["bankDetailsConfirmedByClient"])
            self.assertTrue(
                any("Please confirm and check your details." in m.get("text", "")
                    for m in sent_order["aedConversation"])
            )

            # Client confirms the payout account
            confirmed = self.client.post(f"/api/client/sell-orders/{sid}/confirm-bank-details", headers=ch)
            self.assertEqual(confirmed.status_code, 200)
            confirmed_order = confirmed.json()["order"]
            self.assertTrue(confirmed_order["bankDetailsConfirmedByClient"])
            confirm_msg = [m for m in confirmed_order["aedConversation"] if m.get("sender") == "Client"][-1]
            self.assertIn("OK, Make Payment in This Account", confirm_msg["text"])
            # The confirmation message masks the account number
            self.assertIn("****6789", confirm_msg["text"])
            self.assertNotIn("50100123456789", confirm_msg["text"])

            # Receipt upload moves the order straight to Completed
            receipt = self.client.post(
                f"/api/admin/sell-orders/{sid}/complete",
                headers=ah,
                files={"file": ("bank_receipt.png", b"img-bytes", "image/png")},
            )
            self.assertEqual(receipt.status_code, 200)
            done = receipt.json()["order"]
            self.assertEqual(done["status"], "Completed Purchase")
            self.assertTrue(done["deliveryScreenshotUploaded"])

            # A cash-in-city order must not use the bank handshake at all
            cash = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "ass1", "quantity": 5000,
                      "settlement_mode": "Cash in India", "city": "Delhi"},
            ).json()["order"]
            self.client.post(f"/api/admin/sell-orders/{cash['id']}/confirm-receipt", headers=ah)
            cash_send = self.client.post(f"/api/admin/sell-orders/{cash['id']}/send-bank-details", headers=ah)
            self.assertEqual(cash_send.status_code, 400)
            self.assertIn("cash-in-city", cash_send.json()["detail"])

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

            # Uploading the photo records the photo and nothing else. It used
            # to settle the order outright, which is how an order could reach
            # Completed without the admin pressing the send button.
            dxb_up = self.client.post(
                f"/api/admin/buy-orders/{order_id}/received-token-photo",
                headers=ah,
                files={"file": ("dxb_final_token.png", b"DXBDATA", "image/png")},
            )
            self.assertEqual(dxb_up.status_code, 200)
            after_photo = dxb_up.json()["order"]
            self.assertEqual(after_photo["status"], "Unsettled Sale")
            self.assertFalse(after_photo["deliveryScreenshotUploaded"])
            self.assertEqual(after_photo["adminReceivedTokenPhotoName"], "dxb_final_token.png")

            # Settling is the admin's own deliberate action.
            done = self.client.post(
                f"/api/admin/buy-orders/{order_id}/complete",
                headers=ah,
                files={"file": ("dxb_final_token.png", b"DXBDATA", "image/png")},
            )
            self.assertEqual(done.status_code, 200)
            completed_ord = done.json()["order"]
            self.assertEqual(completed_ord["status"], "Completed Sale")
            self.assertTrue(completed_ord["deliveryScreenshotUploaded"])

    def test_admin_reply_can_set_the_sell_payout_city(self):
        """Sec 3.2.3: the admin box carries City, Charges and Note, sent together.

        The city must only change when the admin actually types one -- an
        ordinary reply (charges / note only) must leave the client's city alone.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Jaipur", "Delhi", "Nagpur"],
            }
        ]
        self.store["products"] = [
            {
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "ass1", "product_id": "aed", "side": "sell", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            sid = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "ass1", "quantity": 5000,
                      "settlement_mode": "Cash in India", "city": "Nagpur"},
            ).json()["order"]["id"]

            # Charges + note only: the client's city survives untouched.
            plain = self.client.post(
                f"/api/admin/sell-orders/{sid}/reply",
                headers=ah,
                json={"charges": "1500", "admin_note": "Nagpur cash charge"},
            )
            self.assertEqual(plain.status_code, 200)
            self.assertEqual(plain.json()["order"]["city"], "Nagpur")
            self.assertEqual(plain.json()["order"]["charges"], "1500")

            # An empty string is not a correction either.
            blank = self.client.post(
                f"/api/admin/sell-orders/{sid}/reply",
                headers=ah,
                json={"charges": "1500", "admin_note": "still Nagpur", "city": "   "},
            )
            self.assertEqual(blank.json()["order"]["city"], "Nagpur")

            # A city the admin actually typed replaces it.
            moved = self.client.post(
                f"/api/admin/sell-orders/{sid}/reply",
                headers=ah,
                json={"charges": "0", "admin_note": "Moved to Delhi, no charge", "city": " Delhi "},
            )
            self.assertEqual(moved.status_code, 200)
            self.assertEqual(moved.json()["order"]["city"], "Delhi")
            self.assertEqual(moved.json()["order"]["charges"], "0")

    def test_admin_can_reword_and_clear_the_sell_side_note(self):
        """The line under the sell slabs is editable, not seeded-and-stuck.

        It had no editor, so clearing the AED cross-border line or the USDT
        upline line needed a developer. An empty string must clear it, which
        means an absent field has to mean "leave alone" rather than "clear".
        """
        self.store["products"] = [
            {
                "id": "usdt", "name": "USDT", "short_name": "USDT",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "buy_robot_mode": False, "sell_robot_mode": False, "direct_sell_open": False,
                "base_buy_rate": 100.0, "base_sell_rate": 98.80, "sort_order": 1,
                "sell_note": "TO SELL YOUR PRODUCT TO US, PLEASE CONTACT YOUR UPLINE.",
                "disclaimer": "",
            }
        ]
        self.store["product_slabs"] = []

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}
            base = {"name": "USDT", "base_buy_rate": 100.0, "base_sell_rate": 98.80,
                    "buy_slabs": [], "sell_slabs": []}

            reworded = self.client.put(
                "/api/admin/products/usdt", headers=ah,
                json={**base, "sell_note": "  Ask your upline before selling.  "},
            )
            self.assertEqual(reworded.status_code, 200)
            self.assertEqual(self.store["products"][0]["sell_note"], "Ask your upline before selling.")

            # Not sending the field leaves the note where it was.
            self.client.put("/api/admin/products/usdt", headers=ah, json=base)
            self.assertEqual(self.store["products"][0]["sell_note"], "Ask your upline before selling.")

            # An empty box clears it, which is how the AED line goes away.
            cleared = self.client.put(
                "/api/admin/products/usdt", headers=ah, json={**base, "sell_note": ""},
            )
            self.assertEqual(cleared.status_code, 200)
            self.assertEqual(self.store["products"][0]["sell_note"], "")

    def test_a_stored_charge_is_not_restamped_on_every_later_message(self):
        """The charge belongs to the quote that carried it, not to the thread.

        Post-token chat sends an empty charges field. The reply endpoint
        still has to keep the stored charge in the column, or an ordinary
        reply would wipe it -- but reusing it for the message text appended
        "[Extra Charge: 1000]" to every message the admin sent afterwards.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Delhi"],
            }
        ]
        self.store["products"] = [
            {
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "abs1", "product_id": "aed", "side": "buy", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            oid = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 5000},
            ).json()["order"]["id"]

            quoted = self.client.post(
                f"/api/admin/buy-orders/{oid}/reply",
                headers=ah,
                json={"charges": "1000", "admin_note": "Delhi cash charge applies"},
            )
            self.assertEqual(quoted.status_code, 200)
            self.assertEqual(quoted.json()["order"]["charges"], "1000")
            # The quote that carried the charge does say so.
            self.assertIn("[Extra Charge: 1000]", quoted.json()["order"]["aedConversation"][-1]["text"])

            # Post-token chat: no charge typed, so none in the message...
            chatted = self.client.post(
                f"/api/admin/buy-orders/{oid}/reply",
                headers=ah,
                json={"charges": "", "admin_note": "Token sent, please check", "stage": "post_token"},
            )
            self.assertEqual(chatted.status_code, 200)
            last = chatted.json()["order"]["aedConversation"][-1]["text"]
            self.assertEqual(last, "Token sent, please check")
            self.assertNotIn("Extra Charge", last)
            # ...but the agreed charge is still on the order.
            self.assertEqual(chatted.json()["order"]["charges"], "1000")

            # A second plain message stays clean too.
            again = self.client.post(
                f"/api/admin/buy-orders/{oid}/reply",
                headers=ah,
                json={"charges": "", "admin_note": "Anything else?", "stage": "post_token"},
            )
            self.assertNotIn("Extra Charge", again.json()["order"]["aedConversation"][-1]["text"])

    def test_a_client_delete_hides_the_record_from_them_only(self):
        """Delete takes a row off the client's screen; the admin keeps it.

        Allowed at any status, Completed included, because it is the client
        tidying their list rather than undoing the deal.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Delhi"],
            }
        ]
        self.store["products"] = [
            {
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
                "buy_robot_mode": False, "sell_robot_mode": False, "direct_sell_open": False,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "abs1", "product_id": "aed", "side": "buy", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            oid = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 5000},
            ).json()["order"]["id"]

            before = self.client.get("/api/client/bootstrap", headers=ch).json()
            self.assertIn(oid, [o["id"] for o in before["buyOrders"]])

            gone = self.client.post(f"/api/client/buy-orders/{oid}/delete", headers=ch)
            self.assertEqual(gone.status_code, 200)
            self.assertTrue(gone.json()["order"]["deletedByClient"])

            # The row itself survives, so the admin still has the record;
            # the portal is what hides it, the same way a client cancellation
            # is handled. The flag sticks across a fresh request.
            after = self.client.get("/api/client/bootstrap", headers=ch).json()
            mine = [o for o in after["buyOrders"] if o["id"] == oid]
            self.assertEqual(len(mine), 1)
            self.assertTrue(mine[0]["deletedByClient"])
            self.assertEqual(mine[0]["status"], before["buyOrders"][0]["status"])

            # Deleting is allowed even once a deal is done.
            self.store["buy_orders"][0]["status"] = "Completed Sale"
            done = self.client.post(f"/api/client/buy-orders/{oid}/delete", headers=ch)
            self.assertEqual(done.status_code, 200)
            self.assertTrue(done.json()["order"]["deletedByClient"])

    def test_domestic_transfer_runs_through_to_completed(self):
        """Sec 4.3 / 4.4 / 4.6: the fields the transfer screen reads.

        The client's inline "Payment Confirmed by Admin" line, the View under
        their own token, and the plain "Transaction Completed by the Admin"
        all read from the transfer record, so the walk has to end with the
        confirmation flag set, the admin's image stored and status Completed.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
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
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            dt = self.client.post(
                "/api/client/domestic-transfers",
                headers=ch,
                json={"from_city": "Jaipur", "to_city": "Delhi", "amount_inr": 50000},
            ).json()["transfer"]
            did = dt["id"]
            self.assertFalse(dt["paymentConfirmedByAdmin"])

            self.client.post(f"/api/admin/domestic-transfers/{did}/reply", headers=ah, json={"charges": "500"})
            self.client.post(f"/api/client/domestic-transfers/{did}/agree", headers=ch)
            self.client.post(
                f"/api/admin/domestic-transfers/{did}/issue-token",
                headers=ah,
                json={"denomination": "500", "serial": "JP-1", "name": "Payer",
                      "mobile": "9999999999", "city": "Jaipur", "amount": "50000", "remark": "pay here"},
            )

            # The client pays and uploads the Jaipur token image.
            paid = self.client.post(
                f"/api/client/domestic-transfers/{did}/receipt",
                headers=ch,
                files={"file": ("paid_jaipur.png", b"PAIDDATA", "image/png")},
            )
            self.assertEqual(paid.status_code, 200)
            self.assertTrue(paid.json()["transfer"]["paymentReceiptUploaded"])

            # 4.3: confirming payment is what lights up the inline banner.
            confirmed = self.client.post(f"/api/admin/domestic-transfers/{did}/confirm-receipt", headers=ah)
            self.assertEqual(confirmed.status_code, 200)
            self.assertTrue(confirmed.json()["transfer"]["paymentConfirmedByAdmin"])

            # The client submits the Delhi receiver token.
            dest = self.client.post(
                f"/api/client/domestic-transfers/{did}/destination-token",
                headers=ch,
                json={"denomination": "500", "serial": "DL-9", "name": "Receiver",
                      "mobile": "8888888888", "city": "Delhi", "amount": "50000", "remark": "collect"},
            )
            self.assertEqual(dest.status_code, 200)
            self.assertEqual(dest.json()["transfer"]["destinationToken"]["serial"], "DL-9")

            # 4.4 / 4.5: one send finishes the transfer.
            done = self.client.post(
                f"/api/admin/domestic-transfers/{did}/complete",
                headers=ah,
                files={"file": ("delhi_token.png", b"TOKENIMG", "image/png")},
            )
            self.assertEqual(done.status_code, 200)
            final = done.json()["transfer"]
            self.assertEqual(final["status"], "Completed")
            self.assertTrue(final["deliveryScreenshotUploaded"])
            self.assertTrue(final["deliveryScreenshotFileName"])
            # 4.6 reads these to open the image under the client's own token.
            self.assertTrue(final["paymentConfirmedByAdmin"])
            self.assertIsNotNone(final["destinationToken"])

    def test_faq_builder_publishes_to_clients_in_both_languages(self):
        """Sec 5.5: the admin writes FAQs, the client reads the published ones.

        An unpublished entry is a draft, so it must not reach the client at
        all, and an entry with no question in either language is refused
        rather than stored blank.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
            }
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            # A client cannot write FAQs.
            self.assertEqual(
                self.client.post("/api/admin/faqs", headers=ch, json={"question_en": "Sneaky"}).status_code,
                403,
            )
            # And reading them needs a token: this endpoint was briefly open to
            # anyone, since the client router authenticates per endpoint rather
            # than router-wide as the admin router does.
            self.assertEqual(self.client.get("/api/client/faqs").status_code, 401)
            self.assertEqual(self.client.get("/api/admin/faqs").status_code, 401)

            # Both languages on one entry.
            made = self.client.post(
                "/api/admin/faqs",
                headers=ah,
                json={
                    "question_en": "What are your working hours?",
                    "answer_en": "Monday to Saturday, 11:30 AM to 7:00 PM IST.",
                    "question_hi": "आपके काम के घंटे क्या हैं?",
                    "answer_hi": "सोमवार से शनिवार, सुबह 11:30 से शाम 7:00 बजे तक।",
                    "sort_order": 1,
                },
            )
            self.assertEqual(made.status_code, 200)
            faq = made.json()["faq"]
            self.assertEqual(faq["questionHi"], "आपके काम के घंटे क्या हैं?")
            self.assertTrue(faq["isPublished"])

            # English only is allowed; Hindi can be filled in later.
            draft = self.client.post(
                "/api/admin/faqs",
                headers=ah,
                json={"question_en": "Still being written", "is_published": False, "sort_order": 2},
            )
            self.assertEqual(draft.status_code, 200)
            draft_id = draft.json()["faq"]["id"]
            self.assertFalse(draft.json()["faq"]["isPublished"])

            # No question in either language is refused.
            blank = self.client.post(
                "/api/admin/faqs",
                headers=ah,
                json={"question_en": "   ", "question_hi": "", "answer_en": "Orphan answer"},
            )
            self.assertEqual(blank.status_code, 400)
            self.assertIn("at least one", blank.json()["detail"])

            # The client sees the published one only.
            seen = self.client.get("/api/client/faqs", headers=ch)
            self.assertEqual(seen.status_code, 200)
            rows = seen.json()["faqs"]
            self.assertEqual([r["questionEn"] for r in rows], ["What are your working hours?"])

            # Publishing the draft lets it through, and the admin sees both all along.
            self.assertEqual(len(self.client.get("/api/admin/faqs", headers=ah).json()["faqs"]), 2)
            self.client.post(f"/api/admin/faqs/{draft_id}/toggle", headers=ah)
            self.assertEqual(len(self.client.get("/api/client/faqs", headers=ch).json()["faqs"]), 2)

            # Editing writes through, and deleting removes it.
            edited = self.client.put(
                f"/api/admin/faqs/{draft_id}",
                headers=ah,
                json={"question_en": "Now finished", "answer_en": "Yes.", "sort_order": 2},
            )
            self.assertEqual(edited.json()["faq"]["questionEn"], "Now finished")
            self.assertEqual(self.client.delete(f"/api/admin/faqs/{draft_id}", headers=ah).status_code, 200)
            self.assertEqual(len(self.client.get("/api/client/faqs", headers=ch).json()["faqs"]), 1)

    def test_pool_placeholder_never_reaches_the_client_token(self):
        """A token issued from the pool must show the real payable.

        Pool tokens hold "Open / Match Order" until they are matched to an
        order. The guard that replaced it only ran when the order carried
        extra charges, so an ordinary order with no charges reached the client
        reading "6. Amount: Open / Match Order" against a real payable.
        """
        from app.utils import resolve_issued_token_amount as resolve

        # The case from the client's screenshot: no charges on the order.
        self.assertEqual(resolve("Open / Match Order", "", 303150), "₹ 3,03,150.00")
        # Still replaced when there are charges, and the charges are added.
        self.assertEqual(resolve("Open / Match Order", "500", 303150), "₹ 3,03,650.00")
        self.assertEqual(resolve("open", "", 303150), "₹ 3,03,150.00")
        self.assertEqual(resolve("", "", 303150), "₹ 3,03,150.00")
        # The base without its charges would under-bill, so it is corrected.
        self.assertEqual(resolve("303150", "500", 303150), "₹ 3,03,650.00")
        # A figure the admin deliberately typed is left alone.
        self.assertEqual(resolve("305000", "500", 303150), "305000")
        # A Dubai desk token is in AED and takes no Indian charges.
        self.assertEqual(resolve("Open / Match Order", "", 25000, suffix=" AED"), "25,000 AED")
        # With no amount to fall back to, the admin's own text stands.
        self.assertEqual(resolve("Open / Match Order", "", 0), "Open / Match Order")

    def test_issued_tokens_carry_a_real_amount_end_to_end(self):
        """The same rule, through the three issue-token endpoints."""
        from datetime import datetime
        from zoneinfo import ZoneInfo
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
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "abs1", "product_id": "aed", "side": "buy", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
            {"id": "ass1", "product_id": "aed", "side": "sell", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        placeholder = {
            "denomination": "5", "serial": "Bhg 552245", "name": "Raja",
            "mobile": "9990099900", "city": "Delhi",
            "amount": "Open / Match Order", "remark": "Watsapp call only",
        }

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            # BUY, with no extra charges: the screenshot's case.
            buy = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 10000},
            ).json()["order"]
            issued = self.client.post(
                f"/api/admin/buy-orders/{buy['id']}/issue-token", headers=ah, json=placeholder
            )
            self.assertEqual(issued.status_code, 200, issued.text)
            amt = issued.json()["order"]["originToken"]["amount"]
            self.assertNotIn("Match Order", amt)
            self.assertIn("₹", amt)

            # SELL: the Dubai desk token, which had no guard at all.
            sell = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "ass1", "quantity": 5000,
                      "settlement_mode": "Cash in India", "city": "Delhi"},
            ).json()["order"]
            s_issued = self.client.post(
                f"/api/admin/sell-orders/{sell['id']}/issue-token", headers=ah, json=placeholder
            )
            self.assertEqual(s_issued.status_code, 200, s_issued.text)
            s_amt = s_issued.json()["order"]["originToken"]["amount"]
            self.assertNotIn("Match Order", s_amt)
            self.assertIn("AED", s_amt)

            # DOMESTIC TRANSFER, again with no charges set.
            dt = self.client.post(
                "/api/client/domestic-transfers",
                headers=ch,
                json={"from_city": "Jaipur", "to_city": "Delhi", "amount_inr": 50000},
            ).json()["transfer"]
            self.client.post(f"/api/client/domestic-transfers/{dt['id']}/agree", headers=ch)
            d_issued = self.client.post(
                f"/api/admin/domestic-transfers/{dt['id']}/issue-token", headers=ah, json=placeholder
            )
            self.assertEqual(d_issued.status_code, 200, d_issued.text)
            d_amt = d_issued.json()["transfer"]["originToken"]["amount"]
            self.assertNotIn("Match Order", d_amt)
            self.assertIn("₹", d_amt)

    def test_pool_token_assigned_on_purchase_shows_the_real_amount(self):
        """The pool assigns a token with no admin in between.

        The earlier fix covered the three admin issue-token endpoints, so the
        pure resolver and those routes were green while this path, which runs
        when a client places a USDT purchase, still copied the pool row's
        "Open / Match Order" straight into the token the client reads. Driving
        the portal in a browser showed "6. Amount: Open / Match Order" on a
        pending order whose payable was known all along.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
            }
        ]
        self.store["products"] = [
            {
                "id": "usdt", "name": "USDT", "short_name": "USDT",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 100.90, "base_sell_rate": 100.20, "sort_order": 1,
                "buy_robot_mode": False, "sell_robot_mode": False,
                "direct_sell_open": False, "sell_note": "", "disclaimer": "",
            }
        ]
        self.store["product_slabs"] = [
            {"id": "ubs5", "product_id": "usdt", "side": "buy", "label": "SLAB 5",
             "min_qty": 10000, "max_qty": 19999, "range_text": "10,000 - 19999",
             "offset_value": 0.0, "sort_order": 5},
        ]
        self.store["tokens"] = [
            {"id": "TOK-950", "product_id": "open", "denomination": "ZZ Note",
             "serial_number": "ZZT 100001", "holder_name": "ZZ Test Receiver",
             "mobile": "9000000001", "city": "Jaipur",
             "amount": "Open / Match Order", "remarks": "pool token",
             "status": "Open", "returned_star": False},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 22, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}

            res = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "usdt", "slab_id": "ubs5", "quantity": 10000},
            )
            self.assertEqual(res.status_code, 200, res.text)
            order = res.json()["order"]

            # 100.90 x 10,000, the figure the portal showed on the order itself.
            payable = "\u20b9 10,09,000.00"
            self.assertEqual(order["originToken"]["amount"], payable)
            self.assertIn(f"6. Amount: {payable}", order["tokenSummary"])
            self.assertNotIn("Open / Match Order", order["tokenSummary"])

            # And the client reads it off their own pending list, not just the
            # create response.
            boot = self.client.get("/api/client/bootstrap", headers=ch).json()
            mine = [o for o in boot["buyOrders"] if o["id"] == order["id"]]
            self.assertEqual(len(mine), 1)
            self.assertNotIn("Open / Match Order", mine[0]["tokenSummary"])

    def test_client_cancel_releases_the_token_and_leaves_their_screen(self):
        """A client cancelling their own purchase.

        The Cancel Purchase button was calling the ADMIN cancel endpoint, so
        it answered "Admin access required." and the order stayed where it
        was. The client endpoint must accept it, put the token back in Saved
        Tokens, and mark it so the portal can drop it from their screen.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
            }
        ]
        self.store["products"] = [
            {
                "id": "usdt", "name": "USDT", "short_name": "USDT",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 100.0, "base_sell_rate": 98.8, "sort_order": 1,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "ubs1", "product_id": "usdt", "side": "buy", "label": "SLAB 1",
             "min_qty": 1, "max_qty": 50000, "range_text": "1 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["tokens"] = [
            {"id": "TOK-901", "product_id": "open", "denomination": "5",
             "serial_number": "Bhg 552245", "holder_name": "Raja",
             "mobile": "9990099900", "city": "Delhi",
             "amount": "Open / Match Order", "remarks": "Watsapp call only",
             "status": "Open", "returned_star": False},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}

            order = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "usdt", "slab_id": "ubs1", "quantity": 3000},
            ).json()["order"]
            oid = order["id"]
            # The order consumed the pooled token.
            self.assertEqual(order["tokenId"], "TOK-901")
            self.assertNotEqual(self.store["tokens"][0]["status"], "Open")
            self.assertFalse(order["cancelledByClient"])

            # The admin endpoint is what the button used to call, and it is
            # still closed to a client token.
            self.assertEqual(
                self.client.post(f"/api/admin/buy-orders/{oid}/cancel", headers=ch).status_code,
                403,
            )

            # The client's own endpoint accepts it.
            cancelled = self.client.post(f"/api/client/buy-orders/{oid}/cancel", headers=ch)
            self.assertEqual(cancelled.status_code, 200, cancelled.text)
            body = cancelled.json()["order"]
            self.assertEqual(body["status"], "Cancelled")
            # Marked, so the portal drops it from the client's screen.
            self.assertTrue(body["cancelledByClient"])

            # The token is back in Saved Tokens, starred as returned.
            tok = self.store["tokens"][0]
            self.assertEqual(tok["status"], "Open")
            self.assertTrue(tok["returned_star"])

            # An order the ADMIN declines is NOT marked, so the client still
            # sees it and knows it was refused.
            second = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "usdt", "slab_id": "ubs1", "quantity": 1000},
            ).json()["order"]
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            declined = self.client.post(
                f"/api/admin/buy-orders/{second['id']}/cancel",
                headers={"Authorization": f"Bearer {adm_tok}"},
            )
            self.assertEqual(declined.status_code, 200, declined.text)
            self.assertEqual(declined.json()["order"]["status"], "Cancelled")
            self.assertFalse(declined.json()["order"]["cancelledByClient"])

    def test_every_client_cancel_actually_cancels(self):
        """"Jaha bhi cancel ka option hein, cancel hi ho" -- every cancel.

        Each one must reach its own client endpoint, end as Cancelled, and be
        marked so the portal drops it from the client's screen instead of
        leaving it sitting in pending.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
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
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
                "buy_robot_mode": True, "sell_robot_mode": False,
                "direct_sell_open": False, "sell_note": "", "disclaimer": "",
            }
        ]
        self.store["product_slabs"] = [
            {"id": "abs1", "product_id": "aed", "side": "buy", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
            {"id": "ass1", "product_id": "aed", "side": "sell", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}

            # AED purchase
            buy_id = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 5000},
            ).json()["order"]["id"]
            c1 = self.client.post(f"/api/client/buy-orders/{buy_id}/cancel", headers=ch)
            self.assertEqual(c1.status_code, 200, c1.text)
            self.assertEqual(c1.json()["order"]["status"], "Cancelled")
            self.assertTrue(c1.json()["order"]["cancelledByClient"])

            # AED sell
            sell_id = self.client.post(
                "/api/client/sell-orders",
                headers=ch,
                json={"product_id": "aed", "slab_id": "ass1", "quantity": 5000,
                      "settlement_mode": "Cash in India", "city": "Delhi"},
            ).json()["order"]["id"]
            c2 = self.client.post(f"/api/client/sell-orders/{sell_id}/cancel", headers=ch)
            self.assertEqual(c2.status_code, 200, c2.text)
            self.assertEqual(c2.json()["order"]["status"], "Cancelled")
            self.assertTrue(c2.json()["order"]["cancelledByClient"])

            # Domestic transfer
            dt_id = self.client.post(
                "/api/client/domestic-transfers",
                headers=ch,
                json={"from_city": "Jaipur", "to_city": "Delhi", "amount_inr": 50000},
            ).json()["transfer"]["id"]
            c3 = self.client.post(f"/api/client/domestic-transfers/{dt_id}/cancel", headers=ch)
            self.assertEqual(c3.status_code, 200, c3.text)
            self.assertEqual(c3.json()["transfer"]["status"], "Cancelled")
            self.assertTrue(c3.json()["transfer"]["cancelledByClient"])

            # None of the three is left anywhere a pending list would pick up.
            boot = self.client.get("/api/client/bootstrap", headers=ch).json()
            for row in boot["buyOrders"] + boot["sellOrders"] + boot["domesticTransfers"]:
                if row["id"] in (buy_id, sell_id, dt_id):
                    self.assertEqual(row["status"], "Cancelled")
                    self.assertTrue(row["cancelledByClient"], row["id"])

    def test_hand_typed_token_also_returns_to_the_pool(self):
        """An AED token the admin typed carries no token_id.

        It is matched back to the pool on its serial instead, otherwise a
        token issued that way would stay Used forever and drain the pool.
        """
        from app.utils import return_token_to_saved_pool

        self.store["tokens"] = [
            {"id": "TOK-777", "serial_number": "Bhg 552245", "status": "Used", "returned_star": False},
        ]
        returned = return_token_to_saved_pool(
            self.fake_sb,
            {"token_id": "", "origin_token": {"serial": "Bhg 552245"}},
        )
        self.assertEqual(returned, "TOK-777")
        self.assertEqual(self.store["tokens"][0]["status"], "Open")
        self.assertTrue(self.store["tokens"][0]["returned_star"])

        # Nothing to match: no crash, nothing touched.
        self.assertEqual(return_token_to_saved_pool(self.fake_sb, {"token_id": ""}), "")
        self.assertEqual(
            return_token_to_saved_pool(self.fake_sb, {"token_id": "", "origin_token": {"serial": "NOPE"}}),
            "",
        )

    def test_a_denied_notifications_table_does_not_silence_the_bell(self):
        """A grant on activity_notifications must take effect without a restart.

        The live database had the table but no privileges on it, so every
        insert came back "permission denied for table
        activity_notifications". That message names the table, and the old
        check looked for the name anywhere in it, so the first failure
        switched the table off for the whole worker and every later
        notification went into a per-process list instead -- emptied by each
        restart, invisible to a second instance. Granting the table then
        appeared to do nothing.
        """
        from app import utils

        class Denied(Exception):
            pass

        class FakeTable:
            def __init__(self, outer):
                self.outer = outer

            def insert(self, row):
                self.outer.attempts += 1
                if self.outer.deny:
                    raise Denied(
                        "{'message': 'permission denied for table "
                        "activity_notifications', 'code': '42501'}"
                    )
                self.outer.rows.append(row)
                return self

            def execute(self):
                return SimpleNamespace(data=[self.outer.rows[-1]])

        class FakeSb:
            def __init__(self):
                self.deny = True
                self.attempts = 0
                self.rows = []

            def table(self, name):
                assert name == "activity_notifications", name
                return FakeTable(self)

        utils.reset_in_process_fallbacks()
        sb = FakeSb()

        # Denied: the caller still gets a notification back, from the
        # in-process list, so nothing upstream breaks.
        first = utils.record_activity_notification(
            sb, target_role="client", client_id="c1", title="Quote sent"
        )
        self.assertEqual(first["title"], "Quote sent")
        self.assertEqual(sb.attempts, 1)
        self.assertEqual(sb.rows, [])
        self.assertFalse(utils._ACTIVITY_NOTIFS_TABLE_DISABLED)

        # Still denied: it keeps trying rather than giving up for good.
        utils.record_activity_notification(
            sb, target_role="client", client_id="c1", title="Second"
        )
        self.assertEqual(sb.attempts, 2)

        # The grant lands. The very next notification reaches the table,
        # with no restart in between.
        sb.deny = False
        third = utils.record_activity_notification(
            sb, target_role="client", client_id="c1", title="After the grant"
        )
        self.assertEqual(sb.attempts, 3)
        self.assertEqual(len(sb.rows), 1)
        self.assertEqual(sb.rows[0]["title"], "After the grant")
        self.assertEqual(third["title"], "After the grant")

        # A table that truly is absent is still latched off, so a database
        # without it does not pay for a failed round trip every time.
        class Missing(FakeSb):
            def table(self, name):
                raise Denied(
                    "{'message': \"Could not find the table "
                    "'public.activity_notifications' in the schema cache\", "
                    "'code': 'PGRST205'}"
                )

        utils.reset_in_process_fallbacks()
        gone = Missing()
        utils.record_activity_notification(
            sb=gone, target_role="client", client_id="c1", title="No table"
        )
        self.assertTrue(utils._ACTIVITY_NOTIFS_TABLE_DISABLED)
        utils.reset_in_process_fallbacks()

    def test_a_second_login_signs_the_first_device_out(self):
        """One client account, one live device.

        Signing in was stateless, so every login minted another working
        token and nothing could turn an earlier one off: one username and
        password could be open on any number of phones at once.
        """
        import app.auth as auth

        self.store["clients"][0]["first_login_completed"] = True
        creds = {"username": "Rameshwar Sharma", "password": "Password@123"}

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            first = self.client.post("/api/auth/client/login", json=creds)
            self.assertEqual(first.status_code, 200, first.text)
            phone_one = {"Authorization": f"Bearer {first.json()['access_token']}"}
            self.assertEqual(self.client.post("/api/client/heartbeat", headers=phone_one).status_code, 200)

            # The second phone signs in with the same credentials.
            second = self.client.post("/api/auth/client/login", json=creds)
            self.assertEqual(second.status_code, 200, second.text)
            phone_two = {"Authorization": f"Bearer {second.json()['access_token']}"}

            # The first is out, and told why rather than left guessing.
            displaced = self.client.post("/api/client/heartbeat", headers=phone_one)
            self.assertEqual(displaced.status_code, 401, displaced.text)
            self.assertIn("another device", displaced.json()["detail"].lower())

            # The second keeps working.
            self.assertEqual(self.client.post("/api/client/heartbeat", headers=phone_two).status_code, 200)

            # A PIN-only sign-in is a sign-in too, so it displaces in turn.
            third = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"})
            self.assertEqual(third.status_code, 200, third.text)
            phone_three = {"Authorization": f"Bearer {third.json()['access_token']}"}
            self.assertEqual(self.client.post("/api/client/heartbeat", headers=phone_two).status_code, 401)
            self.assertEqual(self.client.post("/api/client/heartbeat", headers=phone_three).status_code, 200)

            # Deploying ahead of the migration must not lock anyone out. With
            # no column to write, nothing is enforced and logins still work.
            auth._CLIENT_SESSION_COLUMN_MISSING = True
            self.store["clients"][0].pop("active_session_id", None)
            legacy = self.client.post("/api/auth/client/login", json=creds)
            self.assertEqual(legacy.status_code, 200, legacy.text)
            legacy_h = {"Authorization": f"Bearer {legacy.json()['access_token']}"}
            self.assertEqual(self.client.post("/api/client/heartbeat", headers=legacy_h).status_code, 200)
            self.assertNotIn("active_session_id", self.store["clients"][0])
            auth._CLIENT_SESSION_COLUMN_MISSING = False

            # And a token issued before the column existed, carrying no
            # session id, is honoured until its owner signs in again.
            self.store["clients"][0]["active_session_id"] = ""
            old_token = auth.create_access_token(
                {"sub": "cli-uuid-1", "code": "CL-101", "username": "Rameshwar Sharma", "role": "client"}
            )
            old_h = {"Authorization": f"Bearer {old_token}"}
            self.assertEqual(self.client.post("/api/client/heartbeat", headers=old_h).status_code, 200)

            # That grace ends the moment they sign in anywhere.
            self.client.post("/api/auth/client/login", json=creds)
            self.assertEqual(self.client.post("/api/client/heartbeat", headers=old_h).status_code, 401)

    def test_admin_may_still_sign_in_from_more_than_one_place(self):
        """The rule is for clients. There is one admin account and the desk
        shares it, so displacing it would have them logging each other out."""
        with patch("app.routers.auth.get_supabase", return_value=self.fake_sb), \
             patch("app.auth.get_supabase", return_value=self.fake_sb):
            creds = {"username": "admin", "password": "Admin@123"}
            one = self.client.post("/api/auth/admin/login", json=creds)
            two = self.client.post("/api/auth/admin/login", json=creds)
            self.assertEqual(one.status_code, 200)
            self.assertEqual(two.status_code, 200)
            for res in (one, two):
                h = {"Authorization": f"Bearer {res.json()['access_token']}"}
                self.assertEqual(self.client.get("/api/admin/faqs", headers=h).status_code, 200)

    def test_only_the_order_the_admin_settles_can_reach_completed(self):
        """An order the admin has not confirmed cannot be completed at all.

        The admin panel holds its own copy of every order, so a stale copy, a
        double click or a misfire could ask the server to settle an order
        nobody pressed. The server, not the screen, decides: without the
        admin's own payment confirmation the request is refused and the
        order's status is left exactly as it was.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Delhi"],
            }
        ]
        self.store["products"] = [
            {
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
                "buy_robot_mode": False, "sell_robot_mode": False, "direct_sell_open": False,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "abs1", "product_id": "aed", "side": "buy", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        def fake_upload(file, prefix):
            return (file.filename or "proof.png", f"https://example.test/{prefix}/proof.png")

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.upload_file_to_storage", side_effect=fake_upload),
            patch("app.routers.client.upload_file_to_storage", side_effect=fake_upload),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            # Two orders side by side, exactly the situation described: one
            # the admin means to settle, one that must not move.
            first = self.client.post(
                "/api/client/buy-orders", headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 5000},
            ).json()["order"]["id"]
            second = self.client.post(
                "/api/client/buy-orders", headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 7000},
            ).json()["order"]["id"]

            for oid in (first, second):
                self.client.post(
                    f"/api/client/buy-orders/{oid}/receipt", headers=ch,
                    files={"file": ("receipt.png", b"img", "image/png")},
                )

            # Only the first is confirmed by the admin.
            self.client.post(f"/api/admin/buy-orders/{first}/confirm-payment", headers=ah)

            # The second refuses to settle, and says why.
            refused = self.client.post(
                f"/api/admin/buy-orders/{second}/complete", headers=ah,
                files={"file": ("proof.png", b"img", "image/png")},
            )
            self.assertEqual(refused.status_code, 409)
            self.assertIn("confirm the client's payment first", refused.json()["detail"].lower())

            # And its status is untouched.
            still = [
                o for o in self.client.get("/api/client/bootstrap", headers=ch).json()["buyOrders"]
                if o["id"] == second
            ][0]
            self.assertNotEqual(still["status"], "Completed Sale")
            self.assertFalse(still["deliveryScreenshotUploaded"])

            # The one the admin did press settles normally.
            done = self.client.post(
                f"/api/admin/buy-orders/{first}/complete", headers=ah,
                files={"file": ("proof.png", b"img", "image/png")},
            )
            self.assertEqual(done.status_code, 200)
            self.assertEqual(done.json()["order"]["status"], "Completed Sale")

            # ...and the second is still not completed afterwards.
            after = [
                o for o in self.client.get("/api/client/bootstrap", headers=ch).json()["buyOrders"]
                if o["id"] == second
            ][0]
            self.assertNotEqual(after["status"], "Completed Sale")

    def test_pressing_complete_twice_settles_once_and_notifies_once(self):
        """A second press on a slow button must not double anything.

        The admin waits on a slow send and clicks again. The second request
        has to be a no-op that returns the same order, or the client is told
        twice that one order completed.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        ttl_invalidate()

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Delhi"],
            }
        ]
        self.store["products"] = [
            {
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
                "buy_robot_mode": False, "sell_robot_mode": False, "direct_sell_open": False,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "abs1", "product_id": "aed", "side": "buy", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        def fake_upload(file, prefix):
            return (file.filename or "proof.png", f"https://example.test/{prefix}/proof.png")

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.upload_file_to_storage", side_effect=fake_upload),
            patch("app.routers.client.upload_file_to_storage", side_effect=fake_upload),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 21, 14, 0, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            oid = self.client.post(
                "/api/client/buy-orders", headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 5000},
            ).json()["order"]["id"]
            self.client.post(
                f"/api/client/buy-orders/{oid}/receipt", headers=ch,
                files={"file": ("receipt.png", b"img", "image/png")},
            )
            self.client.post(f"/api/admin/buy-orders/{oid}/confirm-payment", headers=ah)

            def completed_notice_count():
                notes = self.client.get("/api/client/bootstrap", headers=ch).json().get("notifications") or []
                return len([
                    n for n in notes
                    if n.get("refId") == oid and n.get("eventType") == "completed"
                ])

            first = self.client.post(
                f"/api/admin/buy-orders/{oid}/complete", headers=ah,
                files={"file": ("proof.png", b"img", "image/png")},
            )
            self.assertEqual(first.status_code, 200)
            self.assertEqual(first.json()["order"]["status"], "Completed Sale")
            after_one = completed_notice_count()
            self.assertEqual(after_one, 1)

            # The impatient second press.
            second = self.client.post(
                f"/api/admin/buy-orders/{oid}/complete", headers=ah,
                files={"file": ("proof.png", b"img", "image/png")},
            )
            self.assertEqual(second.status_code, 200)
            self.assertEqual(second.json()["order"]["status"], "Completed Sale")
            self.assertEqual(completed_notice_count(), 1)


    def test_each_stage_of_a_transaction_records_when_it_happened(self):
        """Points 23 and 24: the four moments, in IST, on both panels.

        createdAt is a frozen phrase -- an order placed last week still
        reads "Today" -- so the dates come from the real timestamp columns
        instead, formatted fresh on every read.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app.utils import ttl_invalidate
        import app.utils as utils_mod
        ttl_invalidate()
        # The fake store accepts any column, so the probe finds them present.
        utils_mod._TX_STAMP_COLUMNS_OK = True

        self.store["platform_settings"] = [
            {
                "id": 1,
                "working_hours_start": "00:00",
                "working_hours_end": "23:59",
                "working_days": [0, 1, 2, 3, 4, 5, 6],
                "admin_after_hours_override": True,
                "supported_indian_cities": ["Delhi"],
            }
        ]
        self.store["products"] = [
            {
                "id": "aed", "name": "AED (DHIRAM)", "short_name": "AED (DHIRAM)",
                "is_live": True, "buy_enabled": True, "sell_enabled": True,
                "buy_suspended": False, "sell_suspended": False,
                "selling_out_of_stock": False, "purchasing_out_of_stock": False,
                "base_buy_rate": 27.10, "base_sell_rate": 26.70, "sort_order": 1,
                "buy_robot_mode": False, "sell_robot_mode": False, "direct_sell_open": False,
            }
        ]
        self.store["product_slabs"] = [
            {"id": "abs1", "product_id": "aed", "side": "buy", "label": "SLAB 1",
             "min_qty": 1000, "max_qty": 50000, "range_text": "1,000 - 50,000",
             "offset_value": 0.0, "sort_order": 1},
        ]
        self.store["clients"][0]["first_login_completed"] = True

        def fake_upload(file, prefix):
            return (file.filename or "proof.png", f"https://example.test/{prefix}/proof.png")

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.upload_file_to_storage", side_effect=fake_upload),
            patch("app.routers.client.upload_file_to_storage", side_effect=fake_upload),
            patch("app.utils.now_ist", return_value=datetime(2026, 12, 22, 14, 30, tzinfo=ZoneInfo("Asia/Kolkata"))),
        ):
            cli = self.client.post("/api/auth/client/pin-login", json={"pin": "2580"}).json()
            ch = {"Authorization": f"Bearer {cli['access_token']}"}
            adm_tok = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {adm_tok}"}

            oid = self.client.post(
                "/api/client/buy-orders", headers=ch,
                json={"product_id": "aed", "slab_id": "abs1", "quantity": 5000},
            ).json()["order"]["id"]

            def order_now():
                return [
                    o for o in self.client.get("/api/client/bootstrap", headers=ch).json()["buyOrders"]
                    if o["id"] == oid
                ][0]

            # Nothing has happened past the request itself.
            fresh = order_now()
            self.assertEqual(fresh["movedAt"], "")
            self.assertEqual(fresh["tokenUploadedAt"], "")
            self.assertEqual(fresh["completedAt"], "")

            # The receipt is both the token going up and the move to Unsettled.
            self.client.post(
                f"/api/client/buy-orders/{oid}/receipt", headers=ch,
                files={"file": ("receipt.png", b"img", "image/png")},
            )
            moved = order_now()
            self.assertEqual(moved["tokenUploadedAt"], "22 Dec 2026, 02:30 PM")
            self.assertEqual(moved["movedAt"], "22 Dec 2026, 02:30 PM")
            self.assertEqual(moved["completedAt"], "")

            self.client.post(f"/api/admin/buy-orders/{oid}/confirm-payment", headers=ah)
            self.client.post(
                f"/api/admin/buy-orders/{oid}/complete", headers=ah,
                files={"file": ("proof.png", b"img", "image/png")},
            )
            done = order_now()
            self.assertEqual(done["completedAt"], "22 Dec 2026, 02:30 PM")

            # The admin's own list carries the same stamps -- point 24 was
            # that the admin panel showed no date or time at all. Read from
            # /orders rather than /bootstrap, which would need the whole
            # fixture (groups, tokens, flyers) to answer the same question.
            admin_copy = [
                o for o in self.client.get("/api/admin/orders", headers=ah).json()["buyOrders"]
                if o["id"] == oid
            ][0]
            self.assertEqual(admin_copy["completedAt"], "22 Dec 2026, 02:30 PM")
            self.assertEqual(admin_copy["tokenUploadedAt"], "22 Dec 2026, 02:30 PM")

    def test_orders_still_work_before_the_timestamp_migration_is_run(self):
        """The code may be deployed before the columns exist.

        tx_stamp returns nothing while they are missing, so every update
        goes through unchanged and the UI simply shows no times yet.
        """
        import app.utils as utils_mod
        from app.utils import tx_stamp, tx_stamp_fields

        utils_mod._TX_STAMP_COLUMNS_OK = False
        try:
            self.assertEqual(tx_stamp(self.fake_sb, completed_at=True), {})
            self.assertEqual(
                tx_stamp(self.fake_sb, moved_at=True, token_uploaded_at=True), {}
            )
        finally:
            utils_mod._TX_STAMP_COLUMNS_OK = None

        # A row with no stamps serializes to empty strings, never to junk.
        self.assertEqual(
            tx_stamp_fields({}),
            {"createdAtFull": "", "movedAt": "", "tokenUploadedAt": "", "completedAt": ""},
        )

    # ------------------------------------------------------------------
    # Scoped change pushes
    # ------------------------------------------------------------------

    def test_a_change_says_what_moved_and_whose_it_is(self):
        """The change log must carry a topic and an owner, not just a number.

        One global counter meant any write woke every open tab, and each
        answered by re-fetching its whole bootstrap. With twelve clients and
        the admin online that was about a hundred and fifty database queries
        for a single chat message, nearly all of them for rows nobody had
        touched -- which is why the portal was quick when quiet and slow when
        busy.
        """
        from app import events as change_events

        change_events.reset_for_tests()

        # Nothing recorded yet: nothing to report, and the answer is complete.
        self.assertEqual(change_events.changes_since(0), (0, [], True))

        change_events.bump(topic="chat", client_id="cli-uuid-1")
        change_events.bump(topic="orders", client_id="cli-uuid-2")
        change_events.bump()  # an ordinary write that named nothing

        now, missed, complete = change_events.changes_since(0)
        self.assertEqual(now, 3)
        self.assertTrue(complete)
        self.assertEqual(
            missed,
            [
                ("chat", "cli-uuid-1"),
                ("orders", "cli-uuid-2"),
                (change_events.TOPIC_EVERYTHING, None),
            ],
        )

        # A browser already up to date is told nothing.
        self.assertEqual(change_events.changes_since(3), (3, [], True))
        # One that saw the first two is told only about the third.
        self.assertEqual(
            change_events.changes_since(2),
            (3, [(change_events.TOPIC_EVERYTHING, None)], True),
        )

        # A topic no browser can fetch is widened rather than sent as-is, so a
        # mistake costs a full refresh instead of a screen that never updates.
        change_events.bump(topic="something-new-and-unknown", client_id="cli-uuid-1")
        _, missed, _ = change_events.changes_since(3)
        self.assertEqual(missed, [(change_events.TOPIC_EVERYTHING, "cli-uuid-1")])

    def test_a_browser_left_far_behind_is_told_to_refetch_everything(self):
        """Past the end of the log the honest answer is "I do not know"."""
        from app import events as change_events

        change_events.reset_for_tests()
        for _ in range(change_events.HISTORY_LIMIT + 50):
            change_events.bump(topic="chat", client_id="cli-uuid-1")

        # Version 1 has fallen off the back of the log.
        now, _missed, complete = change_events.changes_since(1)
        self.assertEqual(now, change_events.HISTORY_LIMIT + 50)
        self.assertFalse(complete)

        # Recent history is still answered exactly.
        _, missed, complete = change_events.changes_since(now - 2)
        self.assertTrue(complete)
        self.assertEqual(len(missed), 2)

    def test_one_clients_chat_does_not_wake_the_others(self):
        """The saving itself: who each change is sent to."""
        from app import events as change_events
        from app.routers.events import topics_for_viewer

        theirs = [("chat", "cli-uuid-1")]

        # The client it belongs to fetches chat, and chat only.
        self.assertEqual(
            topics_for_viewer(theirs, True, "client", "cli-uuid-1"), ["chat"]
        )
        # Another client is not told at all -- no event, no fetch, no query.
        self.assertEqual(topics_for_viewer(theirs, True, "client", "cli-uuid-2"), [])
        # The admin panel shows every client, so the admin is always told.
        self.assertEqual(topics_for_viewer(theirs, True, "admin", None), ["chat"])

        # A change that is genuinely everyone's -- a rate, a flyer, the
        # working hours -- reaches every client.
        everyones = [(change_events.TOPIC_EVERYTHING, None)]
        self.assertEqual(
            topics_for_viewer(everyones, True, "client", "cli-uuid-2"),
            [change_events.TOPIC_EVERYTHING],
        )

        # Several narrow topics at once come back together, de-duplicated.
        self.assertEqual(
            topics_for_viewer(
                [("chat", "cli-uuid-1"), ("orders", "cli-uuid-1"), ("chat", None)],
                True,
                "client",
                "cli-uuid-1",
            ),
            ["chat", "orders"],
        )

        # A full refresh already covers the narrow ones, so it replaces them
        # rather than being sent alongside and fetching the same rows twice.
        self.assertEqual(
            topics_for_viewer(
                [("chat", "cli-uuid-1"), (change_events.TOPIC_EVERYTHING, None)],
                True,
                "client",
                "cli-uuid-1",
            ),
            [change_events.TOPIC_EVERYTHING],
        )

        # When the log could not say what was missed, everybody re-fetches.
        self.assertEqual(
            topics_for_viewer([], False, "client", "cli-uuid-2"),
            [change_events.TOPIC_EVERYTHING],
        )

    def test_an_order_conversation_is_an_order_change_not_a_chat_one(self):
        """The topic is read off the path, and two of them look alike.

        The helpline chat is its own table. The per-order conversations live
        on the order row, so a path ending in /chat under a transfer is an
        orders change; sending it as "chat" would refresh the helpline thread
        and leave the transfer itself stale on the screen.
        """
        from app.events import TOPIC_EVERYTHING
        from app.main import topic_for_path

        self.assertEqual(topic_for_path("/api/client/chat"), "chat")
        self.assertEqual(topic_for_path("/api/admin/chats/CL-101/reply"), "chat")
        self.assertEqual(topic_for_path("/api/admin/chats/CL-101/mark-read"), "chat")

        for order_path in (
            "/api/client/buy-orders",
            "/api/client/buy-orders/ORD-1/receipt",
            "/api/client/sell-orders/SELL-1/cancel",
            "/api/admin/domestic-transfers/DT-1/chat",
            "/api/admin/buy-orders/ORD-1/confirm-payment",
        ):
            self.assertEqual(topic_for_path(order_path), "orders", order_path)

        # Everything else keeps the old cost: a full refresh for everyone.
        for other in (
            "/api/admin/clients/CL-101/toggle-lock",
            "/api/admin/products/aed/rates",
            "/api/admin/flyers",
            "/api/auth/client/login",
        ):
            self.assertEqual(topic_for_path(other), TOPIC_EVERYTHING, other)

    def test_posting_a_chat_records_a_chat_change_for_that_client_only(self):
        """End to end: the request goes through, the log says chat and whose."""
        from app import events as change_events

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            ch = {"Authorization": f"Bearer {login.json()['access_token']}"}

            change_events.reset_for_tests()
            sent = self.client.post(
                "/api/client/chat", headers=ch, json={"text": "Need the AED rate"}
            )
            self.assertEqual(sent.status_code, 200, sent.text)

            _now, missed, complete = change_events.changes_since(0)
            self.assertTrue(complete)
            self.assertEqual(missed, [("chat", "cli-uuid-1")])

            # The bell can be fetched on its own, which is what lets a chat
            # refresh stay at two queries instead of a dozen.
            bell = self.client.get("/api/client/notifications", headers=ch)
            self.assertEqual(bell.status_code, 200, bell.text)
            self.assertIsInstance(bell.json()["notifications"], list)

    def test_an_ordinary_write_still_refreshes_everyone(self):
        """Narrowing is opt-in, so an endpoint that says nothing is unchanged.

        This is the safety property: a new endpoint added later cannot leave a
        screen stale by forgetting to declare itself. The worst it can do is
        be as wasteful as every endpoint used to be.
        """
        from app import events as change_events

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.admin.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            login = self.client.post(
                "/api/auth/admin/login",
                json={"username": "admin", "password": "Admin@123"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            ah = {"Authorization": f"Bearer {login.json()['access_token']}"}

            change_events.reset_for_tests()
            res = self.client.post("/api/admin/attendance/mark-read", headers=ah)
            self.assertEqual(res.status_code, 200, res.text)

            _now, missed, _complete = change_events.changes_since(0)
            self.assertEqual(missed, [(change_events.TOPIC_EVERYTHING, None)])
            # And every client is woken by it, as before.
            from app.routers.events import topics_for_viewer
            self.assertEqual(
                topics_for_viewer(missed, True, "client", "cli-uuid-2"),
                [change_events.TOPIC_EVERYTHING],
            )

    def _platform_patches(self):
        from unittest.mock import patch as _p
        return (
            _p("app.routers.auth.get_supabase", return_value=self.fake_sb),
            _p("app.auth.get_supabase", return_value=self.fake_sb),
            _p("app.routers.admin.get_supabase", return_value=self.fake_sb),
            _p("app.utils.get_supabase", return_value=self.fake_sb),
        )

    def _admin_auth(self):
        tok = self.client.post(
            "/api/auth/admin/login",
            json={"username": "admin", "password": "Admin@123"},
        ).json()["access_token"]
        return {"Authorization": f"Bearer {tok}"}

    def test_the_after_hours_switch_does_not_disturb_the_saved_hours(self):
        """The client's own clause: "This switch should not effect the auto on & auto off".

        It replaces a test of the master switch, which this button used to
        clear behind the admin's back. The master is gone; the clause that
        outlived it is that opening the desk for one evening must leave the
        schedule itself exactly as it was saved, so the next day still opens
        and closes on its own at the set times.
        """
        from datetime import datetime
        from zoneinfo import ZoneInfo
        from app import utils

        self.store["platform_settings"] = [{
            "id": 1,
            "working_hours_start": "11:30",
            "working_hours_end": "19:00",
            "working_days": [0, 1, 2, 3, 4, 5],
            "admin_after_hours_override": False,
            "trading_paused": False,
        }]
        utils.ttl_invalidate("platform_settings")
        utils.set_trading_paused_fallback(False)

        patches = self._platform_patches()
        for p in patches:
            p.start()
        try:
            ah = self._admin_auth()

            # Saturday evening, after the 7:00 PM close.
            with patch("app.utils.now_ist", return_value=datetime(2026, 12, 19, 21, 0, tzinfo=ZoneInfo("Asia/Kolkata"))):
                utils.ttl_invalidate("platform_settings")
                res = self.client.post("/api/admin/platform/after-hours-override", headers=ah).json()
                self.assertTrue(res["adminAfterHoursOverride"])
                self.assertTrue(res["isEffectivelyLive"], "the desk opens outside hours")
                # The saved schedule is untouched by the tap.
                self.assertEqual(res["workingHoursStart"], "11:30")
                self.assertEqual(res["workingHoursEnd"], "19:00")
                self.assertEqual(res["workingDays"], [0, 1, 2, 3, 4, 5])

            # And the stored row itself still holds the admin's own times.
            row = self.store["platform_settings"][0]
            self.assertEqual(row["working_hours_start"], "11:30")
            self.assertEqual(row["working_hours_end"], "19:00")
            self.assertEqual(row["working_days"], [0, 1, 2, 3, 4, 5])
            self.assertFalse(row["trading_paused"], "switch 2 must not move switch 1")
        finally:
            for p in patches:
                p.stop()

    def test_pausing_trading_leaves_the_business_hours_alone(self):
        """Switch 1 stops the desk without touching the schedule.

        The client asked for a pause they can use mid-afternoon, after which
        tomorrow opens as usual on its own.
        """
        from app import utils

        self.store["platform_settings"] = [{
            "id": 1,
            "working_hours_start": "00:00",
            "working_hours_end": "23:59",
            "working_days": [0, 1, 2, 3, 4, 5, 6],
            "admin_after_hours_override": False,
            "trading_paused": False,
        }]
        utils.ttl_invalidate("platform_settings")
        utils.set_trading_paused_fallback(False)

        patches = self._platform_patches()
        for p in patches:
            p.start()
        try:
            ah = self._admin_auth()

            res = self.client.post("/api/admin/platform/pause-trading", headers=ah).json()
            self.assertTrue(res["tradingPaused"])
            self.assertFalse(res["isEffectivelyLive"], "trading must stop")
            # The schedule is untouched.
            self.assertTrue(res["isWorkingHours"], "business hours are unchanged")
            self.assertIn("Trading Paused", res["currentTimeLabel"])

            # A client who tries to trade is told why, not that the clock is
            # outside business hours.
            with self.assertRaises(Exception) as caught:
                utils.require_platform_live()
            self.assertIn("paused by Admin", str(caught.exception))

            res = self.client.post("/api/admin/platform/pause-trading", headers=ah).json()
            self.assertFalse(res["tradingPaused"])
            self.assertTrue(res["isEffectivelyLive"])
        finally:
            for p in patches:
                p.stop()

    def test_a_rate_update_is_filed_under_the_month_it_happened(self):
        """Rate history is never purged, so it is read month by month.

        The month is worked out from created_at each time it is read rather
        than stored, so it stays right across a year of updates and does not
        drift the way a stored "Today" label did on the attendance list.
        """
        from app.utils import rate_history_month_fields

        self.assertEqual(
            rate_history_month_fields("2026-11-03T10:00:00+05:30"),
            {"monthKey": "2026-11", "monthLabel": "November 2026"},
        )
        # Late on 31 December UTC is already January in IST, and the folder
        # has to agree with the date the admin sees beside the row.
        self.assertEqual(
            rate_history_month_fields("2026-12-31T20:00:00Z")["monthKey"], "2027-01"
        )

    def test_the_rate_history_screen_can_ask_for_more_than_a_bootstrap_carries(self):
        """A deeper read is a different answer, not the cached shallow one.

        Every bootstrap carries a recent window. Opening an older month asks
        for the archive, and that must not be served the 200-row answer left
        in the cache by the last bootstrap.
        """
        from app import utils

        # Rate history is the one table that is never purged, so a realistic
        # store spans months. Two of them here, written newest first the way
        # the query returns them.
        self.store["rate_history"] = [
            {
                "id": f"RH-{i:04d}",
                "created_at": f"2026-1{1 if i >= 3 else 2}-0{(i % 9) + 1}T10:00:00+05:30",
                "recorded_at_label": "1 Dec, 10:00 AM IST",
                "updated_product_id": "usdt",
                "usdt_buy": 95.5,
                "usdt_sell": 94.5,
                "aed_buy": None,
                "aed_sell": None,
                "gbp_buy": None,
                "gbp_sell": None,
                "thb_buy": None,
                "thb_sell": None,
                "extra_rates": {},
            }
            for i in range(6)
        ]
        utils.ttl_invalidate("rate_history")

        with patch("app.routers.public.get_supabase", return_value=self.fake_sb):
            shallow = self.client.get("/api/platform/rate-history")
            self.assertEqual(shallow.status_code, 200)
            rows = shallow.json()["rateHistory"]
            self.assertEqual(len(rows), 6)

            # Every row tells the screen which folder it belongs in, and the
            # rows really do fall into more than one month.
            for row in rows:
                self.assertTrue(row["monthKey"])
                self.assertTrue(row["monthLabel"])
            self.assertEqual(
                {r["monthKey"] for r in rows}, {"2026-11", "2026-12"}
            )
            self.assertIn("November 2026", {r["monthLabel"] for r in rows})

            deep = self.client.get("/api/platform/rate-history?limit=5000")
            self.assertEqual(deep.status_code, 200)
            self.assertEqual(len(deep.json()["rateHistory"]), 6)

            # The two sizes are cached apart, so neither can be handed the
            # other's answer.
            self.assertIsNotNone(utils.ttl_get("rate_history:200"))
            self.assertIsNotNone(utils.ttl_get("rate_history:5000"))

            # An absurd limit is clamped rather than passed to the database.
            huge = self.client.get("/api/platform/rate-history?limit=999999")
            self.assertEqual(huge.status_code, 200)
            self.assertIsNotNone(
                utils.ttl_get(f"rate_history:{utils.RATE_HISTORY_MAX_LIMIT}")
            )

            # A shallow read must not be able to hide rows a deep one wants.
            utils.ttl_invalidate("rate_history")
            two = self.client.get("/api/platform/rate-history?limit=2")
            self.assertEqual(len(two.json()["rateHistory"]), 2)
            self.assertEqual(
                len(self.client.get("/api/platform/rate-history?limit=5000").json()["rateHistory"]),
                6,
            )

    def test_an_endpoint_reaching_past_its_slice_refreshes_everything(self):
        """A narrow topic is only safe while the endpoint stays in its slice.

        Placing or cancelling a USDT order moves a token between the admin's
        Open pool and Saved Tokens. The narrow "orders" refresh fetches the
        orders and the bell, not the token list, so these three say so and are
        widened -- otherwise the admin's pool sat up to thirty seconds out of
        date, until the safety-net poll came round.
        """
        import re

        order_tables = {
            "buy_orders", "sell_orders", "domestic_transfers", "activity_notifications",
        }
        chat_tables = {"chat_messages", "activity_notifications"}
        # Helpers that write somewhere the path does not hint at.
        helper_writes = {"return_token_to_saved_pool": "tokens"}

        def route_bodies(path, prefix):
            src = Path(path).read_text(encoding="utf-8").splitlines()
            marks = [
                (i, m)
                for i, ln in enumerate(src)
                if (m := re.match(r'@router\.(get|post|put|patch|delete)\("([^"]*)"\)', ln))
            ]
            for n, (i, m) in enumerate(marks):
                end = marks[n + 1][0] if n + 1 < len(marks) else len(src)
                yield m.group(1).upper(), f"{prefix}{m.group(2)}", "\n".join(src[i:end])

        from app.main import topic_for_path

        backend = Path(__file__).resolve().parents[1]
        strays = []
        widened = []
        for rel, prefix in (
            ("app/routers/client.py", "/api/client"),
            ("app/routers/admin.py", "/api/admin"),
        ):
            for method, route, body in route_bodies(backend / rel, prefix):
                if method == "GET":
                    continue
                topic = topic_for_path(route)
                if topic == "everything":
                    continue
                if "request.state.change_topic" in body:
                    widened.append(f"{method} {route}")
                    continue
                touched = set(
                    re.findall(
                        r'\.table\(\s*"([a-z_]+)"\s*\)\s*\n?\s*\.\s*(?:insert|update|delete)',
                        body,
                    )
                )
                for helper, table in helper_writes.items():
                    if re.search(rf"(?<!def ){helper}\s*\(", body):
                        touched.add(table)
                allowed = chat_tables if topic == "chat" else order_tables
                stray = sorted(touched - allowed)
                if stray:
                    strays.append(f"{method} {route} writes {', '.join(stray)}")

        # The three known ones are widened, and nothing else strays. A new
        # endpoint that reaches outside its slice fails here rather than
        # quietly leaving part of a screen stale.
        self.assertEqual(
            strays,
            [],
            "narrow-topic endpoints writing outside their slice: " + "; ".join(strays),
        )
        self.assertEqual(
            sorted(widened),
            [
                "POST /api/admin/buy-orders/{order_id}/cancel",
                "POST /api/client/buy-orders",
                "POST /api/client/buy-orders/{order_id}/cancel",
            ],
        )

    def test_cancelling_an_order_tells_every_screen_to_refresh(self):
        """End to end, because the widening only counts if it reaches the log."""
        from app import events as change_events

        # Same product, slab and open-token pool the older order tests use;
        # the shared setUp does not seed products.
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
            patch("app.routers.client.get_supabase", return_value=self.fake_sb),
            patch("app.routers.public.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            ch = {"Authorization": f"Bearer {login.json()['access_token']}"}

            placed = self.client.post(
                "/api/client/buy-orders",
                headers=ch,
                json={"product_id": "usdt", "slab_id": "s1", "quantity": 1000},
            )
            self.assertEqual(placed.status_code, 200, placed.text)
            order_id = placed.json()["order"]["id"]

            # Placing it assigned a token out of the admin's Open pool, so the
            # push must be the wide one.
            _now, missed, _complete = change_events.changes_since(0)
            self.assertIn((change_events.TOPIC_EVERYTHING, None), missed)

            change_events.reset_for_tests()
            cancelled = self.client.post(
                f"/api/client/buy-orders/{order_id}/cancel", headers=ch
            )
            self.assertEqual(cancelled.status_code, 200, cancelled.text)

            # Cancelling returns the token to Saved Tokens, which the admin's
            # narrow orders refresh would not have fetched.
            _now, missed, complete = change_events.changes_since(0)
            self.assertTrue(complete)
            self.assertEqual(missed, [(change_events.TOPIC_EVERYTHING, None)])


    # ------------------------------------------------------------------
    # Web Push: the bell notification carried on to a device that is not
    # looking at the screen. The scoping tests matter most - one client's
    # orders must never buzz another client's phone.
    # ------------------------------------------------------------------

    def _push_keys(self):
        """Stand-in settings with a keypair, so push counts as configured."""
        class _S:
            vapid_public_key = "TEST-PUBLIC-KEY-NOT-REAL"
            vapid_private_key = "TEST-PRIVATE-KEY-NOT-REAL"
            vapid_subject = "mailto:admin@sstt.live"
        return _S()

    class _Inline:
        """Runs the fan-out on this thread so a test can assert on it."""
        def submit(self, fn):
            fn()
            return None

    def _seed_devices(self):
        self.store["push_subscriptions"] = [
            {"endpoint": "https://push/clientA", "role": "client", "client_id": "cli-uuid-1",
             "p256dh": "kA", "auth": "aA", "user_agent": "A"},
            {"endpoint": "https://push/clientB", "role": "client", "client_id": "cli-uuid-2",
             "p256dh": "kB", "auth": "aB", "user_agent": "B"},
            {"endpoint": "https://push/admin", "role": "admin", "client_id": None,
             "p256dh": "kZ", "auth": "aZ", "user_agent": "Z"},
        ]

    def test_push_stays_off_until_a_keypair_is_configured(self):
        """With no VAPID keys the app behaves exactly as it did before."""
        from app import push as push_service

        class _NoKeys:
            vapid_public_key = ""
            vapid_private_key = ""
            vapid_subject = "mailto:admin@sstt.live"

        # Set explicitly rather than trusting the machine: a developer's own
        # backend/.env may well hold real keys.
        with patch.object(push_service, "get_settings", lambda: _NoKeys()):
            res = self.client.get("/api/push/public-key")
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertFalse(body["enabled"])
            self.assertEqual(body["publicKey"], "")
            self.assertFalse(push_service.push_configured())

            # And a notification recorded now must not try to send anything.
            self._seed_devices()
            sent = []
            with patch.object(push_service, "_send_one", lambda *a, **k: sent.append(a)):
                utils.record_activity_notification(
                    self.fake_sb, target_role="client", client_id="cli-uuid-1",
                    title="x", message="y",
                )
            self.assertEqual(sent, [], "no keys must mean no push attempt")

    def test_a_client_notification_only_reaches_that_clients_own_devices(self):
        """The whole point: a phone hears about its own account and no other."""
        from app import push as push_service

        self._seed_devices()
        sent = []
        with (
            patch.object(push_service, "get_settings", self._push_keys),
            patch.object(push_service, "_SENDER", self._Inline()),
            patch.object(push_service, "_send_one", lambda sb, row, payload: sent.append(row["endpoint"])),
        ):
            utils.record_activity_notification(
                self.fake_sb,
                target_role="client",
                client_id="cli-uuid-1",
                title="Token issued",
                message="Your token is ready",
                target_view="usdt-purchase",
            )

        self.assertEqual(sent, ["https://push/clientA"])
        self.assertNotIn("https://push/clientB", sent, "another client must never be notified")
        self.assertNotIn("https://push/admin", sent, "the admin must not get a client's notification")

    def test_an_admin_notification_never_reaches_a_client_device(self):
        from app import push as push_service

        self._seed_devices()
        sent = []
        with (
            patch.object(push_service, "get_settings", self._push_keys),
            patch.object(push_service, "_SENDER", self._Inline()),
            patch.object(push_service, "_send_one", lambda sb, row, payload: sent.append(row["endpoint"])),
        ):
            utils.record_activity_notification(
                self.fake_sb, target_role="admin", client_name="CL-101",
                title="New SELL request", message="SELL-3002",
            )
        self.assertEqual(sent, ["https://push/admin"])

    def test_the_push_payload_carries_the_section_to_open(self):
        """Tapping the notification must land on the right screen."""
        from app import push as push_service
        import json as _json

        self._seed_devices()
        captured = []
        with (
            patch.object(push_service, "get_settings", self._push_keys),
            patch.object(push_service, "_SENDER", self._Inline()),
            patch.object(push_service, "_send_one", lambda sb, row, payload: captured.append(payload)),
        ):
            utils.record_activity_notification(
                self.fake_sb, target_role="client", client_id="cli-uuid-1",
                title="Scanner received", message="Admin has your scanner",
                target_view="aed-purchase", category="sell",
            )
        self.assertEqual(len(captured), 1)
        payload = _json.loads(captured[0])
        self.assertEqual(payload["targetView"], "aed-purchase")
        self.assertEqual(payload["title"], "Scanner received")
        self.assertEqual(payload["body"], "Admin has your scanner")
        self.assertEqual(payload["role"], "client")

    def test_a_subscription_the_browser_has_thrown_away_deletes_itself(self):
        """410 Gone is permanent, so the row must not linger for ever."""
        from app import push as push_service
        from pywebpush import WebPushException

        self._seed_devices()

        def _gone(*_a, **_k):
            exc = WebPushException("gone")
            exc.response = type("R", (), {"status_code": 410})()
            raise exc

        with (
            patch.object(push_service, "get_settings", self._push_keys),
            patch.object(push_service, "_SENDER", self._Inline()),
            patch.object(push_service, "webpush", _gone),
        ):
            utils.record_activity_notification(
                self.fake_sb, target_role="client", client_id="cli-uuid-1",
                title="x", message="y",
            )

        left = [r["endpoint"] for r in self.store["push_subscriptions"]]
        self.assertNotIn("https://push/clientA", left, "a dead subscription must be removed")
        self.assertIn("https://push/clientB", left, "the others must be untouched")

    def test_a_timeout_keeps_the_subscription_for_next_time(self):
        """Only 404/410 are fatal: a blip must not unsubscribe a live phone."""
        from app import push as push_service

        self._seed_devices()
        with (
            patch.object(push_service, "get_settings", self._push_keys),
            patch.object(push_service, "_SENDER", self._Inline()),
            patch.object(push_service, "webpush", lambda *a, **k: (_ for _ in ()).throw(TimeoutError("slow"))),
        ):
            utils.record_activity_notification(
                self.fake_sb, target_role="client", client_id="cli-uuid-1",
                title="x", message="y",
            )
        left = [r["endpoint"] for r in self.store["push_subscriptions"]]
        self.assertIn("https://push/clientA", left)

    def test_a_device_registers_against_its_own_account_only(self):
        """The client id comes from the token, never from the request body."""
        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.push.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            self.store["clients"][0]["first_login_completed"] = True
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "CL-101", "password": "Password@123", "pin": "2580"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

            body = {
                "endpoint": "https://push.example.com/this-one-phone",
                "p256dh": "public-key-material",
                "auth": "auth-secret",
                "user_agent": "Android",
            }
            res = self.client.post("/api/push/client/subscribe", headers=headers, json=body)
            self.assertEqual(res.status_code, 200, res.text)

            rows = self.store["push_subscriptions"]
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["role"], "client")
            self.assertEqual(rows[0]["client_id"], "cli-uuid-1")

            # Tapping the button again is the same device, not a second one.
            self.client.post("/api/push/client/subscribe", headers=headers, json=body)
            self.assertEqual(
                len(self.store["push_subscriptions"]), 1,
                "re-subscribing one browser must not notify it twice",
            )

            # And signing out forgets it.
            off = self.client.post(
                "/api/push/client/unsubscribe", headers=headers,
                json={"endpoint": body["endpoint"]},
            )
            self.assertEqual(off.status_code, 200)
            self.assertEqual(self.store["push_subscriptions"], [])

    def test_one_client_cannot_silence_another_clients_phone(self):
        from app import push as push_service

        with (
            patch("app.routers.auth.get_supabase", return_value=self.fake_sb),
            patch("app.auth.get_supabase", return_value=self.fake_sb),
            patch("app.routers.push.get_supabase", return_value=self.fake_sb),
            patch("app.utils.get_supabase", return_value=self.fake_sb),
        ):
            self._seed_devices()
            self.store["clients"][0]["first_login_completed"] = True
            login = self.client.post(
                "/api/auth/client/login",
                json={"username": "CL-101", "password": "Password@123", "pin": "2580"},
            )
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

            # cli-uuid-1 aiming at cli-uuid-2's device.
            res = self.client.post(
                "/api/push/client/unsubscribe", headers=headers,
                json={"endpoint": "https://push/clientB"},
            )
            self.assertEqual(res.status_code, 200)
            left = [r["endpoint"] for r in self.store["push_subscriptions"]]
            self.assertIn("https://push/clientB", left, "another client's device must survive")

    def test_subscribing_needs_a_login(self):
        body = {
            "endpoint": "https://push.example.com/stranger",
            "p256dh": "public-key-material",
            "auth": "auth-secret",
        }
        self.assertEqual(self.client.post("/api/push/client/subscribe", json=body).status_code, 401)
        self.assertEqual(self.client.post("/api/push/admin/subscribe", json=body).status_code, 401)



if __name__ == "__main__":
    unittest.main()
