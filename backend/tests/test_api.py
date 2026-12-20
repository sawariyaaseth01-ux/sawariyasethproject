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

    def ilike(self, col, val):
        self._filters.append(("ilike", col, val))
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
            if op == "ilike" and rv.lower() != str(val).lower():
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

            # Missing PIN on first login -> 400
            res_missing = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123"},
            )
            self.assertEqual(res_missing.status_code, 400)

            # Wrong PIN -> 401
            res_wrong_pin = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123", "pin": "9999"},
            )
            self.assertEqual(res_wrong_pin.status_code, 401)

            # Correct username + password + 4-digit PIN -> 200, prompts first setup
            res_ok = self.client.post(
                "/api/auth/client/login",
                json={"username": "Rameshwar Sharma", "password": "Password@123", "pin": "2580"},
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

            # Subsequent login needs ONLY the new 4-digit PIN
            res_pin_only = self.client.post("/api/auth/client/pin-login", json={"pin": "7744"})
            self.assertEqual(res_pin_only.status_code, 200)
            self.assertEqual(res_pin_only.json()["client"]["username"], "Rameshwar Sharma")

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


if __name__ == "__main__":
    unittest.main()
