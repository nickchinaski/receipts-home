"""Talks to Receipt Wrangler on the user's behalf and remembers who is signed in.

The app never stores a password. Signing in hands the password straight to Receipt
Wrangler, which answers with tokens; those are kept here so the phone stays signed in.
"""
import base64
import hashlib
import json
import secrets
import sqlite3
import threading
import time
from http.cookies import CookieError, SimpleCookie

import httpx


class RwError(Exception):
    def __init__(self, status, message=""):
        super().__init__(message or f"Receipt Wrangler answered {status}")
        self.status = status


def _claims(token):
    try:
        payload = token.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        return json.loads(base64.urlsafe_b64decode(payload))
    except Exception:
        return {}


def token_expiry(token):
    return int(_claims(token).get("exp") or time.time() + 600)


def token_ended(token):
    """True only when the token carries its own end date and that date has passed."""
    try:
        end = float(_claims(token).get("exp") or 0)
    except (TypeError, ValueError):
        return False
    return 0 < end < time.time()


def _set_cookies(response):
    found = {}
    for raw in response.headers.get_list("set-cookie"):
        jar = SimpleCookie()
        try:
            jar.load(raw)
        except CookieError:
            continue
        for name, morsel in jar.items():
            found[name] = morsel.value
    return found


class Wrangler:
    def __init__(self, base_url):
        self.base_url = base_url.rstrip("/")

    def _client(self, read_timeout=60):
        # A fresh client per call: no cookie jar is shared between two people's requests.
        return httpx.Client(base_url=self.base_url, timeout=httpx.Timeout(15, read=read_timeout))

    @staticmethod
    def _auth(jwt):
        return {"Authorization": f"Bearer {jwt}"}

    def login(self, username, password):
        with self._client() as c:
            r = c.post("/api/login/", params={"tokensInBody": "true"}, json={"username": username, "password": password})
        if r.status_code != 200:
            raise RwError(r.status_code)
        body = r.json()
        cookies = _set_cookies(r)
        jwt = body.get("jwt") or cookies.get("jwt")
        refresh = body.get("refreshToken") or cookies.get("refresh_token")
        if not jwt or not refresh:
            raise RwError(502, "Receipt Wrangler did not return a session")
        claims = body.get("claims") or _claims(jwt)
        user_id = claims.get("userId") or _claims(jwt).get("userId")
        if not user_id:
            raise RwError(502, "Receipt Wrangler did not say who signed in")
        return {
            "jwt": jwt,
            "refresh": refresh,
            "user_id": int(user_id),
            "username": claims.get("username") or username,
            "name": claims.get("displayName") or claims.get("username") or username,
        }

    def refresh(self, refresh_token):
        with self._client() as c:
            r = c.post("/api/token/", cookies={"refresh_token": refresh_token})
        if r.status_code != 200:
            raise RwError(r.status_code)
        cookies = _set_cookies(r)
        if not cookies.get("jwt") or not cookies.get("refresh_token"):
            raise RwError(502, "Receipt Wrangler did not return new tokens")
        return cookies["jwt"], cookies["refresh_token"]

    def logout(self, refresh_token):
        try:
            with self._client() as c:
                c.post("/api/logout/", cookies={"refresh_token": refresh_token})
        except httpx.HTTPError:
            pass

    def quick_scan(self, jwt, filename, image, paid_by, group_id):
        with self._client(read_timeout=120) as c:
            r = c.post(
                "/api/receipt/quickScan",
                headers=self._auth(jwt),
                files=[("files", (filename, image, "image/jpeg"))],
                data={"paidByUserIds": str(paid_by), "groupIds": str(group_id), "statuses": "OPEN"},
            )
        if r.status_code != 200:
            raise RwError(r.status_code, r.text[:300])

    def image(self, jwt, file_id):
        with self._client() as c:
            r = c.get(f"/api/receiptImage/{int(file_id)}", headers=self._auth(jwt))
        if r.status_code != 200:
            raise RwError(r.status_code)
        encoded = (r.json() or {}).get("encodedImage") or ""
        return base64.b64decode(encoded.split(",", 1)[-1])

    def delete_receipt(self, jwt, receipt_id):
        with self._client() as c:
            r = c.delete(f"/api/receipt/{int(receipt_id)}", headers=self._auth(jwt))
        if r.status_code != 200:
            raise RwError(r.status_code)

    def receipt(self, jwt, receipt_id):
        """The whole receipt as Receipt Wrangler holds it, item lines included."""
        with self._client() as c:
            r = c.get(f"/api/receipt/{int(receipt_id)}", headers=self._auth(jwt))
        if r.status_code != 200:
            raise RwError(r.status_code)
        return r.json()

    def save_receipt(self, jwt, command, receipt_id=None):
        """Creates a receipt, or with an id replaces that receipt and its item lines. Returns its id."""
        with self._client() as c:
            if receipt_id is None:
                r = c.post("/api/receipt/", headers=self._auth(jwt), json=command)
            else:
                r = c.put(f"/api/receipt/{int(receipt_id)}", headers=self._auth(jwt), json=command)
        if r.status_code != 200:
            raise RwError(r.status_code, r.text[:300])
        try:
            body = r.json()
        except ValueError:
            body = None
        return int(body["id"]) if isinstance(body, dict) and body.get("id") else receipt_id


class Store:
    """Small local file with signed-in sessions and the scans still being read."""

    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.mu = threading.RLock()
        with self.mu:
            self.db.execute("pragma journal_mode=wal")
            self.db.execute(
                """create table if not exists sessions(
                     key text primary key, user_id integer not null, username text, name text,
                     jwt text, jwt_exp integer, refresh text, refreshed_at integer,
                     created_at integer, seen_at integer)"""
            )
            self.db.execute(
                """create table if not exists scans(
                     id text primary key, user_id integer not null, paid_by integer, filename text not null,
                     pages integer, created_at integer, status text not null, receipt_id integer,
                     task_id integer, dismissed integer not null default 0)"""
            )
            # Simple product names people chose in the app (Rice, Milk), one per product.
            self.db.execute(
                "create table if not exists names(key text primary key, name text not null, user_id integer, updated_at integer)"
            )
            # What the app knows about a receipt that Receipt Wrangler has no place for.
            self.db.execute(
                """create table if not exists marks(
                     receipt_id integer primary key, personal integer not null default 0,
                     manual integer not null default 0, fixed_id integer, note text not null default '',
                     ok integer not null default 0, not_dup integer not null default 0, updated_at integer)"""
            )
            # Costs that come back every month (rent, bills); the app adds each one on its day.
            self.db.execute(
                """create table if not exists fixed(
                     id integer primary key autoincrement, group_id integer not null, name text not null,
                     amount integer not null, category text not null default '', day integer not null,
                     paid_by integer not null, personal integer not null default 0, active integer not null default 1,
                     last_month text not null default '', created_by integer, created_at integer)"""
            )
            self.db.execute(
                """create table if not exists settlements(
                     id integer primary key autoincrement, group_id integer not null, from_user integer not null,
                     to_user integer not null, amount integer not null, day text not null,
                     note text not null default '', created_by integer, created_at integer)"""
            )
            self.db.execute(
                """create table if not exists budgets(
                     group_id integer not null, category text not null, amount integer not null,
                     primary key (group_id, category))"""
            )
            # How each person likes to show up in the app: an emoji in place of their initial.
            self.db.execute(
                "create table if not exists profiles(user_id integer primary key, avatar text not null default '', updated_at integer)"
            )
            # Where a shop is, as someone in the household placed it. Keyed by the name printed on the receipt.
            self.db.execute(
                """create table if not exists places(
                     shop text primary key, lat real, lon real, label text not null default '',
                     online integer not null default 0, user_id integer, updated_at integer)"""
            )

    def _run(self, sql, params=()):
        with self.mu:
            return self.db.execute(sql, params).fetchall()

    @staticmethod
    def key_for(cookie_value):
        # Only a hash of the phone's cookie is stored, so this file alone can't sign anyone in.
        return hashlib.sha256(cookie_value.encode()).hexdigest()

    # sessions
    def create_session(self, login):
        cookie_value = secrets.token_urlsafe(32)
        now = int(time.time())
        self._run(
            "insert into sessions values (?,?,?,?,?,?,?,?,?,?)",
            (self.key_for(cookie_value), login["user_id"], login["username"], login["name"], login["jwt"],
             token_expiry(login["jwt"]), login["refresh"], now, now, now),
        )
        return cookie_value

    def session(self, key):
        rows = self._run("select * from sessions where key = ?", (key,))
        return rows[0] if rows else None

    def sessions(self):
        return self._run("select * from sessions")

    def set_tokens(self, key, jwt, refresh):
        self._run("update sessions set jwt = ?, jwt_exp = ?, refresh = ?, refreshed_at = ? where key = ?",
                  (jwt, token_expiry(jwt), refresh, int(time.time()), key))

    def touch(self, key):
        self._run("update sessions set seen_at = ? where key = ?", (int(time.time()), key))

    def drop_session(self, key):
        self._run("delete from sessions where key = ?", (key,))

    # scans
    def add_scan(self, user_id, paid_by, filename, pages, started=None):
        scan_id = secrets.token_hex(6)
        self._run("insert into scans(id, user_id, paid_by, filename, pages, created_at, status) values (?,?,?,?,?,?,?)",
                  (scan_id, user_id, paid_by, filename, pages, int(started or time.time()), "reading"))
        return scan_id

    def scans(self, user_id):
        cutoff = int(time.time()) - 24 * 3600
        return self._run("select * from scans where user_id = ? and dismissed = 0 and created_at > ? order by created_at desc",
                         (user_id, cutoff))

    def claimed_tasks(self):
        return [r[0] for r in self._run("select task_id from scans where task_id is not null")]

    def finish_scan(self, scan_id, status, receipt_id=None, task_id=None):
        self._run("update scans set status = ?, receipt_id = ?, task_id = ? where id = ?", (status, receipt_id, task_id, scan_id))

    def dismiss_scan(self, scan_id, user_id):
        self._run("update scans set dismissed = 1 where id = ? and user_id = ?", (scan_id, user_id))

    # simple names
    def names(self):
        return {r["key"]: r["name"] for r in self._run("select key, name from names")}

    def set_names(self, keys, name, user_id):
        """Gives these products one simple name; an empty name goes back to the automatic one."""
        now = int(time.time())
        with self.mu:
            for key in keys:
                if name:
                    self.db.execute("insert or replace into names(key, name, user_id, updated_at) values (?,?,?,?)",
                                    (key, name, user_id, now))
                else:
                    self.db.execute("delete from names where key = ?", (key,))

    # marks: facts about one receipt
    MARK_FIELDS = ("personal", "manual", "fixed_id", "note", "ok", "not_dup")

    def marks(self):
        return {r["receipt_id"]: dict(r) for r in self._run("select * from marks")}

    def set_mark(self, receipt_id, **changes):
        fields = {k: v for k, v in changes.items() if k in self.MARK_FIELDS and v is not None}
        with self.mu:
            self.db.execute("insert or ignore into marks(receipt_id) values (?)", (int(receipt_id),))
            for name, value in fields.items():
                self.db.execute(f"update marks set {name} = ?, updated_at = ? where receipt_id = ?",
                                (value, int(time.time()), int(receipt_id)))

    def drop_mark(self, receipt_id):
        self._run("delete from marks where receipt_id = ?", (int(receipt_id),))

    # fixed monthly costs
    def fixed(self, group_ids, only_active=False):
        marks = ",".join("?" * len(group_ids)) or "null"
        rows = self._run(f"select * from fixed where group_id in ({marks}) order by day, id", tuple(group_ids))
        return [dict(r) for r in rows if r["active"] or not only_active]

    def add_fixed(self, group_id, name, amount, category, day, paid_by, personal, user_id, last_month=""):
        with self.mu:
            cursor = self.db.execute(
                """insert into fixed(group_id, name, amount, category, day, paid_by, personal, last_month, created_by, created_at)
                   values (?,?,?,?,?,?,?,?,?,?)""",
                (group_id, name, amount, category, day, paid_by, int(bool(personal)), last_month, user_id, int(time.time())))
            return cursor.lastrowid

    def update_fixed(self, fixed_id, group_ids, **changes):
        allowed = ("name", "amount", "category", "day", "paid_by", "personal", "active", "last_month")
        with self.mu:
            for name, value in changes.items():
                if name in allowed and value is not None:
                    marks = ",".join("?" * len(group_ids)) or "null"
                    self.db.execute(f"update fixed set {name} = ? where id = ? and group_id in ({marks})",
                                    (value, int(fixed_id), *group_ids))

    def claim_fixed_month(self, fixed_id, month):
        """True for exactly one caller per fixed cost and month, so a cost is never added twice."""
        with self.mu:
            cursor = self.db.execute("update fixed set last_month = ? where id = ? and last_month < ?",
                                     (month, int(fixed_id), month))
            return cursor.rowcount == 1

    # settlements between the people of a household
    def settlements(self, group_ids):
        marks = ",".join("?" * len(group_ids)) or "null"
        rows = self._run(f"select * from settlements where group_id in ({marks}) order by day desc, id desc", tuple(group_ids))
        return [dict(r) for r in rows]

    def add_settlement(self, group_id, from_user, to_user, amount, day, note, user_id):
        self._run("""insert into settlements(group_id, from_user, to_user, amount, day, note, created_by, created_at)
                     values (?,?,?,?,?,?,?,?)""",
                  (group_id, from_user, to_user, amount, day, note, user_id, int(time.time())))

    def drop_settlement(self, settlement_id, group_ids):
        marks = ",".join("?" * len(group_ids)) or "null"
        self._run(f"delete from settlements where id = ? and group_id in ({marks})", (int(settlement_id), *group_ids))

    # budgets: '' is the limit for the whole month, any other key is one category
    def budgets(self, group_id):
        return {r["category"]: r["amount"] for r in self._run("select category, amount from budgets where group_id = ?", (group_id,))}

    def set_budgets(self, group_id, limits):
        with self.mu:
            self.db.execute("delete from budgets where group_id = ?", (group_id,))
            for category, amount in limits.items():
                if amount > 0:
                    self.db.execute("insert into budgets(group_id, category, amount) values (?,?,?)", (group_id, category, amount))

    # profiles
    def avatars(self):
        return {r["user_id"]: r["avatar"] for r in self._run("select user_id, avatar from profiles")}

    def set_avatar(self, user_id, avatar):
        self._run("insert or replace into profiles(user_id, avatar, updated_at) values (?,?,?)",
                  (int(user_id), avatar, int(time.time())))

    # places
    def places(self):
        return {r["shop"]: dict(r) for r in self._run("select * from places")}

    def set_place(self, shop, lat, lon, label, online, user_id):
        self._run("insert or replace into places(shop, lat, lon, label, online, user_id, updated_at) values (?,?,?,?,?,?,?)",
                  (shop, lat, lon, label, int(bool(online)), user_id, int(time.time())))

    def drop_place(self, shop):
        self._run("delete from places where shop = ?", (shop,))
