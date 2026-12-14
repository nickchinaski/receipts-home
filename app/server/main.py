"""Receipts: the household app. Serves the screens and a small API in front of Receipt Wrangler."""
import csv
import hashlib
import html
import io
import json
import os
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor
import secrets
import threading
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
import psycopg
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from psycopg_pool import PoolTimeout
from pydantic import BaseModel, Field

from . import data, stitch
from .rw import RwError, Store, Wrangler, token_ended, token_expiry

VERSION = "1.9.0"
BASE = Path(__file__).resolve().parent.parent
WEB = BASE / "web"
DATA_DIR = Path(os.environ.get("DATA_DIR", "/data"))
PHOTO_CACHE = DATA_DIR / "photos"
TZ = ZoneInfo(os.environ.get("TZ_NAME", "Asia/Seoul"))
COOKIE = "receipts_app_session"
# auto: the sign-in cookie is https-only whenever the app is reached over https. 1 or 0 force it either way.
COOKIE_MODE = os.environ.get("COOKIE_SECURE", "auto").strip().lower()
COOKIE_DAYS = 400
LINKS = {"analysis": os.environ.get("LINK_ANALYSIS", "").strip(), "wrangler": os.environ.get("LINK_WRANGLER", "").strip()}
# What the household calls the app, and the sign in front of amounts. Both come from the .env file.
APP_NAME = " ".join(os.environ.get("APP_NAME", "").split())[:30] or "Receipts"
CURRENCY = os.environ.get("CURRENCY_SYMBOL", "").strip()[:4] or "₩"
# A folder the household can put its own icon in (custom/icon.png). Optional.
CUSTOM_DIR = Path(os.environ.get("CUSTOM_DIR", "/custom"))

# Demo switches (docker-compose.demo.yml): a fixed user without sign-in, on made-up data.
DEV_USER_ID = int(os.environ.get("DEV_USER_ID") or 0)
DEV_SAMPLE = os.environ.get("DEV_SAMPLE") == "1"
# Test preview: changes go to a separate test copy of Receipt Wrangler, signed in as this made-up user.
DEV_RW_USER = os.environ.get("DEV_RW_USER", "")
CAN_WRITE = not DEV_USER_ID or DEV_SAMPLE or bool(DEV_RW_USER)
# How the app introduces itself to OpenStreetMap when it fetches map pictures or looks a place up.
MAP_AGENT = {"User-Agent": f"ReceiptsHouseholdApp/{VERSION} (self-hosted, personal use)"}
TILES = DATA_DIR / "tiles"
# Optional: a Kakao REST key lets the place search ask Kakao, which knows Korean shops far better.
KAKAO_KEY = os.environ.get("KAKAO_REST_KEY", "").strip()
PLACE_SEARCH = "kakao" if KAKAO_KEY else "osm"
# Optional: a Kakao JavaScript key lets the phones draw Kakao's own map instead of the OpenStreetMap one.
# Unlike the REST key this one is public by design: every signed-in phone receives it, and Kakao only
# honours it on the site addresses registered for it.
KAKAO_JS_KEY = os.environ.get("KAKAO_JS_KEY", "").strip()
if not (KAKAO_JS_KEY.isascii() and KAKAO_JS_KEY.isalnum() and 10 <= len(KAKAO_JS_KEY) <= 64):
    KAKAO_JS_KEY = ""
# What a page may load. With Kakao's map: its program and its map pictures, nothing else from outside.
CSP = "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
if KAKAO_JS_KEY:
    CSP = ("default-src 'self'; script-src 'self' dapi.kakao.com t1.kakaocdn.net t1.daumcdn.net; "
           "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: *.kakaocdn.net *.daumcdn.net; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")


def today():
    return datetime.now(TZ).date()


if DEV_SAMPLE:
    from .sample import SampleLedger, SampleRepo, seed

    repo = SampleRepo(today())
else:
    from .repo import DbRepo

    repo = DbRepo(os.environ.get("DB_HOST", "db"), os.environ.get("DB_NAME", "wrangler"),
                  os.environ.get("DB_USER", "receipts_app_ro"), os.environ.get("APP_DB_PASS", ""))

# What the app keeps (who is signed in, small copies of photos) is readable by the app alone.
os.umask(0o077)
DATA_DIR.mkdir(parents=True, exist_ok=True)
PHOTO_CACHE.mkdir(parents=True, exist_ok=True)
TILES.mkdir(parents=True, exist_ok=True)
store = Store(str(DATA_DIR / "app.sqlite"))
for _kept in [DATA_DIR, PHOTO_CACHE, *DATA_DIR.glob("app.sqlite*"), *PHOTO_CACHE.iterdir()]:
    try:  # files made before this rule existed
        _kept.chmod(0o700 if _kept.is_dir() else 0o600)
    except OSError:
        pass
wrangler = Wrangler(os.environ.get("RW_URL", "http://wrangler:80"))
# Where receipts are written: Receipt Wrangler, or in the made-up preview a stand-in that only remembers.
ledger = SampleLedger(repo) if DEV_SAMPLE else wrangler
if DEV_SAMPLE:
    seed(store, repo, ledger, today())

app = FastAPI(title=APP_NAME, docs_url=None, redoc_url=None, openapi_url=None)


# ---------- who is asking ----------

@dataclass
class Ctx:
    user_id: int
    name: str
    username: str
    key: str | None
    group_ids: list
    scan_group: int | None
    people: list


_household_cache = {}


def household(user_id):
    hit = _household_cache.get(user_id)
    if hit and hit[0] > time.time():
        return hit[1]
    users = repo.users()
    group_ids = [row[0] for row in repo.memberships(user_id)]
    scan_group = group_ids[0] if group_ids else None
    member_ids = repo.members(scan_group) if scan_group else [user_id]
    people = [{"id": users[i]["id"], "name": users[i]["name"]} for i in member_ids if i in users]
    value = {"users": users, "group_ids": group_ids, "scan_group": scan_group, "people": people,
             "categories": repo.categories()}
    _household_cache[user_id] = (time.time() + 60, value)
    return value


def ctx(request: Request) -> Ctx:
    if DEV_USER_ID:
        user_id, key = DEV_USER_ID, None
        house = household(user_id)
        me = house["users"].get(user_id, {"name": "Preview", "username": "preview"})
        return Ctx(user_id, me["name"], me["username"], key, house["group_ids"], house["scan_group"], house["people"])
    cookie = request.cookies.get(COOKIE)
    if not cookie:
        raise HTTPException(401, "Sign in to continue.")
    key = Store.key_for(cookie)
    session = store.session(key)
    if not session:
        raise HTTPException(401, "Sign in to continue.")
    if time.time() - session["seen_at"] > 300:
        store.touch(key)
    house = household(session["user_id"])
    me = house["users"].get(session["user_id"], {"name": session["name"], "username": session["username"]})
    return Ctx(session["user_id"], me["name"], me["username"], key, house["group_ids"], house["scan_group"], house["people"])


def writer(request: Request, c: Ctx = Depends(ctx)) -> Ctx:
    # A header a page on another site can't add: stops other sites acting through this one.
    if request.headers.get("x-requested-with") != "receipts-app":
        raise HTTPException(403, "This request didn't come from the app.")
    # The preview of the real receipts changes nothing. The made-up one and the test copy may: nothing real is behind them.
    if not CAN_WRITE:
        raise HTTPException(403, "The preview is read-only.")
    return c


def category_ids(c: Ctx):
    return {name: number for number, name in household(c.user_id)["categories"]}


_refresh_locks = defaultdict(threading.Lock)
_refusals = {}  # session key -> (when the refusals in a row began, how many so far)
REFUSED_FOR = 3600


class SessionGone(Exception):
    pass


class RenewLater(Exception):
    pass


def _ended(key, status, refresh):
    """Whether a refusal to renew means the sign-in is really over.

    Receipt Wrangler answers a worn-out token and a hiccup of its own the same way (500), so one
    refusal proves nothing. The sign-in is over when it says "not allowed", when the token's own
    date has passed, or after an hour of nothing but refusals. Anything less keeps the phone signed in.
    """
    if status in (401, 403) or token_ended(refresh):
        return True
    first, count = _refusals.get(key, (time.time(), 0))
    _refusals[key] = (first, count + 1)
    return count + 1 >= 3 and time.time() - first >= REFUSED_FOR


def fresh_jwt(key, force=False):
    """The user's Receipt Wrangler token, renewed when it is about to run out."""
    with _refresh_locks[key]:
        session = store.session(key)
        if not session:
            raise SessionGone()
        if not force and session["jwt_exp"] - time.time() > 120:
            return session["jwt"]
        try:
            jwt, refresh = wrangler.refresh(session["refresh"])
        except RwError as exc:
            if _ended(key, exc.status, session["refresh"]):
                _refusals.pop(key, None)
                store.drop_session(key)
                raise SessionGone() from exc
            if session["jwt_exp"] - time.time() > 10:
                return session["jwt"]
            raise RenewLater() from exc
        _refusals.pop(key, None)
        store.set_tokens(key, jwt, refresh)
        return jwt


_dev_token = {"jwt": "", "exp": 0}


def jwt_for(c: Ctx):
    if DEV_USER_ID:
        if DEV_SAMPLE:
            return ""
        if not DEV_RW_USER:
            raise HTTPException(403, "The preview is read-only.")
        if _dev_token["exp"] - time.time() < 120:
            signed_in = wrangler.login(DEV_RW_USER, os.environ.get("DEV_RW_PASS", ""))
            _dev_token.update(jwt=signed_in["jwt"], exp=token_expiry(signed_in["jwt"]))
        return _dev_token["jwt"]
    try:
        return fresh_jwt(c.key)
    except SessionGone:
        raise HTTPException(401, "Sign in again to continue.")
    except RenewLater:
        raise HTTPException(503, "Your sign-in couldn't be renewed just now. Try again in a minute.")


def forget_photos(file_ids):
    for file_id in file_ids:
        for path in PHOTO_CACHE.glob(f"{int(file_id)}_*"):
            path.unlink(missing_ok=True)


def tidy_photo_cache():
    """Removes the small copies of photos whose receipt was deleted, and half-written leftovers."""
    by_file = defaultdict(list)
    for path in PHOTO_CACHE.iterdir():
        head = path.name.split("_")[0]
        if path.suffix == ".tmp":
            if time.time() - path.stat().st_mtime > 3600:
                path.unlink(missing_ok=True)
        elif head.isdigit():
            by_file[int(head)].append(path)
    if by_file:
        kept = repo.existing_files(list(by_file))
        forget_photos(file_id for file_id in by_file if file_id not in kept)


TILES_KEEP_DAYS = 90
TILES_MAX_BYTES = 300 * 1024 * 1024


def tidy_tiles():
    """Map pictures are kept so they aren't fetched twice; old ones go, and the pile never passes its limit."""
    kept = []
    for path in TILES.rglob("*"):
        if path.is_file():
            info = path.stat()
            if path.suffix != ".png" or time.time() - info.st_mtime > TILES_KEEP_DAYS * 86400:
                path.unlink(missing_ok=True)
            else:
                kept.append((info.st_mtime, info.st_size, path))
    total = sum(size for _, size, _ in kept)
    for _, size, path in sorted(kept):
        if total <= TILES_MAX_BYTES:
            break
        path.unlink(missing_ok=True)
        total -= size


def keep_sessions_alive():
    """Receipt Wrangler forgets a sign-in after a day without use; renewing keeps phones signed in."""
    rounds = 0
    while True:
        time.sleep(900)
        if rounds % 96 == 0:  # once a day, and soon after a start
            for tidy in (tidy_photo_cache, tidy_tiles):
                try:
                    tidy()
                except Exception:
                    pass
        rounds += 1
        for session in store.sessions():
            try:
                if time.time() - session["seen_at"] > 120 * 86400:
                    wrangler.logout(session["refresh"])
                    store.drop_session(session["key"])
                elif time.time() - session["refreshed_at"] > 6 * 3600:
                    fresh_jwt(session["key"], force=True)
            except (SessionGone, httpx.HTTPError):
                continue
            except Exception:
                continue


if not DEV_USER_ID:
    threading.Thread(target=keep_sessions_alive, daemon=True).start()


# ---------- errors and headers ----------

@app.exception_handler(psycopg.Error)
@app.exception_handler(PoolTimeout)
async def database_down(request, exc):
    return JSONResponse({"detail": "The receipts database isn't answering. Try again in a moment."}, status_code=503)


@app.exception_handler(httpx.HTTPError)
async def wrangler_down(request, exc):
    return JSONResponse({"detail": "Receipt Wrangler isn't answering. Try again in a moment."}, status_code=502)


MAX_SCAN_BODY = 64 * 1024 * 1024
MAX_OTHER_BODY = 64 * 1024
TOO_BIG = "That is too much to send at once. Use fewer or smaller photos."


class BodyGuard:
    """Looks at what is being sent before reading it: a photo upload must come from someone signed in,
    and nothing may be larger than its limit, whatever size it claims to be."""

    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS"):
            await self.inner(scope, receive, send)
            return
        request = Request(scope)
        scanning = scope["path"] == "/api/scan"
        limit = MAX_SCAN_BODY if scanning else MAX_OTHER_BODY
        refusal = None
        if scanning and not DEV_USER_ID:
            cookie = request.cookies.get(COOKIE)
            if request.headers.get("x-requested-with") != "receipts-app":
                refusal = (403, "This request didn't come from the app.")
            elif not cookie or not store.session(Store.key_for(cookie)):
                refusal = (401, "Sign in to continue.")
        declared = request.headers.get("content-length", "")
        if not refusal and declared and (not declared.isdigit() or int(declared) > limit):
            refusal = (413, TOO_BIG)
        if refusal:
            response = JSONResponse({"detail": refusal[1]}, status_code=refusal[0], headers={"Connection": "close"})
            await response(scope, receive, send)
            return
        seen = 0

        async def counted():
            nonlocal seen
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body") or b"")
                if seen > limit:
                    raise HTTPException(413, TOO_BIG)
            return message

        await self.inner(scope, counted, send)


app.add_middleware(BodyGuard)


@app.middleware("http")
async def headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = CSP

    if path.startswith("/api/") and "cache-control" not in response.headers:
        response.headers["Cache-Control"] = "no-store"
    elif not path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# ---------- sign in ----------

class Login(BaseModel):
    username: str
    password: str


_failed_logins = defaultdict(list)  # wrong tries, per device
LOGIN_TRIES = 10
LOGIN_TRIES_EVERYONE = 100
LOGIN_WINDOW = 600


def device(request: Request):
    """The phone or computer asking. Tailscale adds its address last, so that is the one that can't be made up."""
    last = request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
    return last or (request.client.host if request.client else "unknown")


def me_view(c: Ctx):
    avatars = store.avatars()
    return {
        "user": {"id": c.user_id, "name": c.name, "username": c.username},
        "people": [{**p, "avatar": avatars.get(p["id"], "")} for p in c.people],
        "appName": APP_NAME,
        "currency": CURRENCY,
        "canScan": bool(c.scan_group) and not DEV_USER_ID,
        "canWrite": CAN_WRITE and bool(c.scan_group),
        "categories": data.category_list([name for _, name in household(c.user_id)["categories"]]),
        "links": LINKS,
        "placeSearch": PLACE_SEARCH,
        "mapKey": KAKAO_JS_KEY,
        "preview": bool(DEV_USER_ID),
        "version": VERSION,
    }


@app.post("/api/login")
def login(body: Login, request: Request):
    if request.headers.get("x-requested-with") != "receipts-app":
        raise HTTPException(403, "This request didn't come from the app.")
    now = time.time()
    for who in list(_failed_logins):
        _failed_logins[who][:] = [t for t in _failed_logins[who] if now - t < LOGIN_WINDOW]
        if not _failed_logins[who]:
            del _failed_logins[who]
    # Ten wrong tries lock out the device that made them, not the rest of the household.
    asker = device(request)
    if (len(_failed_logins.get(asker, ())) >= LOGIN_TRIES
            or sum(len(tries) for tries in _failed_logins.values()) >= LOGIN_TRIES_EVERYONE):
        raise HTTPException(429, "Too many tries. Wait ten minutes, then try again.")
    username = body.username.strip()
    if not username or not body.password:
        raise HTTPException(400, "Enter your username and password.")
    try:
        result = wrangler.login(username, body.password)
    except RwError as exc:
        if exc.status in (502, 503, 504):  # Receipt Wrangler itself is starting or down: nobody's mistake
            raise HTTPException(502, "Receipt Wrangler isn't answering. Try again in a moment.")
        _failed_logins[asker].append(now)
        raise HTTPException(401, "That username or password isn't right.")
    cookie = store.create_session(result)
    house = household(result["user_id"])
    c = Ctx(result["user_id"], result["name"], result["username"], Store.key_for(cookie),
            house["group_ids"], house["scan_group"], house["people"])
    response = JSONResponse(me_view(c))
    secure = COOKIE_MODE in ("1", "true", "yes") or (COOKIE_MODE not in ("0", "false", "no") and request.url.scheme == "https")
    response.set_cookie(COOKIE, cookie, max_age=COOKIE_DAYS * 86400, httponly=True, secure=secure,
                        samesite="lax", path="/")
    return response


@app.post("/api/logout")
def logout(c: Ctx = Depends(writer)):
    session = store.session(c.key)
    if session:
        wrangler.logout(session["refresh"])
        store.drop_session(c.key)
    # Signing out also empties what the browser kept of this app, receipt photos included.
    response = JSONResponse({"ok": True}, headers={"Clear-Site-Data": '"cache"'})
    response.delete_cookie(COOKIE, path="/")
    return response


@app.get("/api/me")
def me(c: Ctx = Depends(ctx)):
    return me_view(c)


class Profile(BaseModel):
    avatar: str = Field("", max_length=16)


@app.put("/api/profile")
def set_profile(body: Profile, c: Ctx = Depends(writer)):
    """How someone shows up in the app: an emoji of their choice, or nothing for their initial."""
    avatar = unicodedata.normalize("NFC", body.avatar.strip())
    # Symbols only (plus what joins them into one emoji): no letters, digits or markup can ride along.
    if len(avatar) > 12 or not all(unicodedata.category(ch) in ("So", "Sk") or ch in "‍️" for ch in avatar):
        raise HTTPException(400, "Pick one emoji, or leave it empty.")
    store.set_avatar(c.user_id, avatar)
    return me_view(c)


# ---------- reading ----------

def load(c: Ctx, with_lines=True):
    users = household(c.user_id)["users"]
    receipts = data.build_receipts(repo.receipts(c.group_ids), users, store.marks())
    lines = data.build_lines(repo.lines(c.group_ids), users, store.names())
    data.set_categories(receipts, lines)
    data.link_places(receipts, lines, store.places())
    return receipts, lines


def scanned(receipts, lines):
    """Item lines without what was typed in by hand: 'Rent' is a cost, not a product with a price to compare."""
    by_hand = {r["id"] for r in receipts if r["manual"]}
    return [l for l in lines if l["receiptId"] not in by_hand]


_fixed_lock = threading.Lock()


def add_fixed_costs(c: Ctx):
    """Adds this month's fixed costs (rent, bills) once their day has come. Runs when someone opens the app."""
    if not CAN_WRITE or not c.scan_group:
        return
    costs = store.fixed(c.group_ids, only_active=True)
    now = today()
    this_month = now.strftime("%Y-%m")
    if all(cost["last_month"] >= this_month for cost in costs):
        return
    with _fixed_lock:
        for cost in costs:
            # Up to three months back, in case nobody opened the app for a while. A new cost starts this month.
            months, first = [], now.replace(day=1)
            for _ in range(3):
                if cost["last_month"] >= first.strftime("%Y-%m"):
                    break
                months.append(first)
                if not cost["last_month"]:
                    break
                first = data.month_bounds(first - timedelta(days=1))[0]
            for first in reversed(months):
                last_day = data.month_bounds(first)[1].day
                day = first.replace(day=last_day if cost["day"] == 0 else min(cost["day"], last_day))
                month = first.strftime("%Y-%m")
                if day > now or not store.claim_fixed_month(cost["id"], month):
                    continue
                try:
                    command = data.expense_command(cost["name"], cost["amount"], day, cost["paid_by"], cost["group_id"],
                                                   cost["category"], category_ids(c))
                    receipt_id = ledger.save_receipt(jwt_for(c), command)
                    store.set_mark(receipt_id, manual=1, fixed_id=cost["id"], personal=cost["personal"])
                except Exception:
                    store.update_fixed(cost["id"], c.group_ids, last_month=cost["last_month"])  # tried again next time
                    break


@app.get("/api/home")
def home(c: Ctx = Depends(ctx)):
    add_fixed_costs(c)
    receipts, lines = load(c)
    view = data.home(receipts, c.people, today())
    view["budget"] = data.budget(receipts, lines, store.budgets(c.scan_group or 0), today())
    owed = data.balance(receipts, c.people, store.settlements(c.group_ids))
    if owed:
        owed.pop("settlements")
    view["balance"] = owed
    view["toCheck"] = len(data.checks(receipts, lines, store.marks(), today()))
    return view


@app.get("/api/receipts")
def receipts_list(c: Ctx = Depends(ctx)):
    receipts, lines = load(c)
    flagged = [x["receipt"]["id"] for x in data.checks(receipts, lines, store.marks(), today())]
    return {"receipts": data.with_search_text(receipts[:2000], lines), "flagged": flagged}


def place_of(raw_name, expense_id=None):
    """Where a shop is or, with expense_id, where one expense added by hand was."""
    place = store.places().get(data.spot_key(expense_id) if expense_id is not None else data.place_key(raw_name))
    if not place:
        return None
    return {"lat": place["lat"], "lon": place["lon"], "online": bool(place["online"]), "label": place["label"]}


@app.get("/api/receipts/{receipt_id}")
def receipt(receipt_id: int, c: Ctx = Depends(ctx)):
    receipts, lines = load(c)
    detail = data.receipt_detail(receipts, lines, receipt_id)
    if not detail:
        raise HTTPException(404, "That receipt isn't here any more.")
    detail["photos"] = repo.files(receipt_id)
    detail["future"] = detail["date"] > today()
    found = next((x for x in data.checks(receipts, lines, store.marks(), today()) if x["receipt"]["id"] == receipt_id), None)
    detail["reasons"] = found["reasons"] if found else []
    others = {other for reason in detail["reasons"] for other in reason.get("others", ())}
    detail["twins"] = [r for r in receipts if r["id"] in others]
    detail["shop"] = data.place_key(detail["storeRaw"])
    detail["place"] = place_of(detail["storeRaw"], receipt_id if detail["manual"] else None)
    return detail


@app.get("/api/check")
def to_check(c: Ctx = Depends(ctx)):
    receipts, lines = load(c)
    return {"items": data.checks(receipts, lines, store.marks(), today())}


def selection(period, payer, start, end, store, category):
    """Reads the Stats filters from the address. Dates only count for a custom period."""
    first = last = None
    if period == "custom":
        try:
            first, last = date.fromisoformat(start), date.fromisoformat(end)
        except ValueError:
            period = "month"
        else:
            if abs((last - first).days) > 3660:
                raise HTTPException(400, "Pick dates less than ten years apart.")
    return {"period": period, "payer": payer, "start": first, "end": last,
            "store": store.strip()[:200], "category": category.strip()[:200]}


@app.get("/api/stats")
def stats(period: str = "month", payer: int = 0, start: str = Query("", alias="from"), end: str = Query("", alias="to"),
          store: str = "", category: str = "", c: Ctx = Depends(ctx)):
    receipts, lines = load(c)
    chosen = selection(period, payer, start, end, store, category)
    view = data.stats(receipts, lines, c.people, today(), **chosen)
    view["budget"] = None
    # The budget is for a whole month of everyone's spending, so it only shows on exactly that.
    if view["period"] in ("month", "last_month") and not (payer or chosen["store"] or chosen["category"]):
        limits = globals()["store"].budgets(c.scan_group or 0)
        if limits:
            view["budget"] = data.budget(receipts, lines, limits, today(), month_of=view["from"])
    return view


def csv_cell(value):
    # A cell that starts like a formula would be run by a spreadsheet; a leading apostrophe keeps it as text.
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


@app.get("/api/export.csv")
def export(period: str = "month", payer: int = 0, start: str = Query("", alias="from"), end: str = Query("", alias="to"),
           store: str = "", category: str = "", c: Ctx = Depends(ctx)):
    receipts, lines = load(c)
    scope, rows = data.export_rows(receipts, lines, today(), **selection(period, payer, start, end, store, category))
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(data.EXPORT_HEADER)
    writer.writerows([csv_cell(v) for v in row] for row in rows)
    name = f"receipts_{scope.start.isoformat()}_{scope.end.isoformat()}.csv"
    # The byte-order mark makes Excel read the Korean names correctly.
    return Response("﻿" + out.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/api/prices")
def prices(c: Ctx = Depends(ctx)):
    return {"products": data.prices(scanned(*load(c)))}


@app.get("/api/prices/item")
def price_item(key: str, c: Ctx = Depends(ctx)):
    detail = data.product(scanned(*load(c)), key)
    if not detail:
        raise HTTPException(404, "That product isn't on any receipt any more.")
    return detail


class Naming(BaseModel):
    keys: list[str] = Field(max_length=500)
    name: str


@app.post("/api/names")
def rename(body: Naming, c: Ctx = Depends(writer)):
    """Gives one or more products a simple name (Rice). An empty name returns them to the automatic one."""
    if len(body.name) > 200:
        raise HTTPException(400, "That name is too long.")
    _, lines = load(c)
    known = {l["key"] for l in lines}
    keys = [k for k in dict.fromkeys(body.keys) if k in known][:500]
    if not keys:
        raise HTTPException(404, "That product isn't on any receipt any more.")
    name = data.tidy_name(body.name)
    store.set_names(keys, name, c.user_id)
    return {"ok": True, "name": name}


PHOTO_WIDTHS = (400, 800, 1200, 1600, 2400)


@app.get("/api/photo/{file_id}")
def photo(file_id: int, request: Request, w: int = 1200, c: Ctx = Depends(ctx)):
    # A handful of fixed sizes, so one photo can never fill the disk with copies.
    width = next((size for size in PHOTO_WIDTHS if size >= w), PHOTO_WIDTHS[-1])
    if DEV_SAMPLE:
        return Response(stitch.placeholder(), media_type="image/jpeg")
    if repo.file_group(file_id) not in c.group_ids:
        raise HTTPException(404, "That photo isn't here any more.")
    cached = PHOTO_CACHE / f"{file_id}_{width}.jpg"
    try:
        content = cached.read_bytes()
    except FileNotFoundError:
        if DEV_USER_ID:
            raise HTTPException(404, "Photos aren't shown in the preview.")
        try:
            content = stitch.shrink(wrangler.image(jwt_for(c), file_id), width)
        except (RwError, stitch.PhotoError):
            raise HTTPException(404, "That photo couldn't be loaded.")
        # Written under another name first, so nobody is ever handed half a file.
        scratch = cached.with_name(f"{cached.name}.{secrets.token_hex(4)}.tmp")
        scratch.write_bytes(content)
        os.replace(scratch, cached)
    # The phone may keep the photo but must ask before showing it again: once signed out, it gets nothing.
    tag = '"' + hashlib.sha256(content).hexdigest()[:24] + '"'
    keep = {"Cache-Control": "private, no-cache", "ETag": tag}
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers=keep)
    return Response(content, media_type="image/jpeg", headers=keep)


# ---------- scanning ----------

def scans_view(c: Ctx):
    rows = list(store.scans(c.user_id))
    now = time.time()
    claimed = None
    state = {}
    for row in reversed(rows):  # oldest first, so a failure goes to the scan that was sent first
        status, receipt_id = row["status"], row["receipt_id"]
        if status == "reading":
            found = repo.receipt_for_filename(row["filename"])
            if found:
                store.finish_scan(row["id"], "done", receipt_id=found)
                status, receipt_id = "done", found
            else:
                if claimed is None:
                    claimed = store.claimed_tasks()
                task = repo.failed_scan_task(c.user_id, row["created_at"], claimed)
                if task:
                    store.finish_scan(row["id"], "failed", task_id=task)
                    claimed.append(task)
                    status = "failed"
        state[row["id"]] = (status, receipt_id)
    receipts = None
    out = []
    for row in rows:
        status, receipt_id = state[row["id"]]
        age = int(now - row["created_at"])
        entry = {"id": row["id"], "status": status, "pages": row["pages"], "age": age,
                 "slow": status == "reading" and age > 300}
        if status == "done":
            if age > 6 * 3600:
                store.dismiss_scan(row["id"], c.user_id)
                continue
            if receipts is None:
                receipts, _ = load(c, with_lines=False)
            found = next((r for r in receipts if r["id"] == receipt_id), None)
            if not found:
                store.dismiss_scan(row["id"], c.user_id)
                continue
            entry["receipt"] = found
        out.append(entry)
    return {"scans": out}


@app.get("/api/scans")
def scans(c: Ctx = Depends(ctx)):
    if DEV_USER_ID:
        return {"scans": []}
    return scans_view(c)


@app.post("/api/scans/{scan_id}/dismiss")
def dismiss_scan(scan_id: str, c: Ctx = Depends(writer)):
    store.dismiss_scan(scan_id, c.user_id)
    return {"ok": True}


_joining = threading.BoundedSemaphore(2)  # at most two receipts' photos are worked on at once


@app.post("/api/scan")
def scan(photos: list[UploadFile] = File(...), paid_by: int = Form(...), c: Ctx = Depends(writer)):
    if DEV_USER_ID:
        raise HTTPException(403, "Scanning isn't part of the preview.")
    if not c.scan_group:
        raise HTTPException(400, "Your account isn't in a shared group yet, so there's nowhere to put the receipt.")
    if paid_by not in [p["id"] for p in c.people]:
        raise HTTPException(400, "Choose who paid.")
    blobs = []
    for upload in photos:
        blob = upload.file.read(stitch.MAX_BYTES + 1)
        if len(blob) > stitch.MAX_BYTES:
            raise HTTPException(413, "One of the photos is too large.")
        if blob:
            blobs.append(blob)
    pages = len(blobs)
    try:
        with _joining:
            image = stitch.join(blobs)
    except stitch.PhotoError as exc:
        raise HTTPException(400, str(exc))
    del blobs
    filename = f"scan-{datetime.now(TZ):%Y%m%d}-{secrets.token_hex(4)}.jpg"
    token = jwt_for(c)
    # Timed from before the photo leaves: Receipt Wrangler dates a failed reading from when it got the photo.
    started = int(time.time())
    try:
        wrangler.quick_scan(token, filename, image, paid_by, c.scan_group)
    except httpx.ReadTimeout:
        pass  # the photo arrived and is still being read; the scan list shows how it ends
    except RwError as exc:
        if exc.status == 403:
            raise HTTPException(403, "Your account isn't allowed to add receipts.")
        raise HTTPException(502, "The receipt couldn't be sent for reading. Try again.")
    scan_id = store.add_scan(c.user_id, paid_by, filename, pages, started)
    return {"id": scan_id}


@app.delete("/api/receipts/{receipt_id}")
def delete_receipt(receipt_id: int, c: Ctx = Depends(writer)):
    receipts, _ = load(c, with_lines=False)
    if not any(r["id"] == receipt_id for r in receipts):
        raise HTTPException(404, "That receipt isn't here any more.")
    photos = repo.files(receipt_id)
    try:
        ledger.delete_receipt(jwt_for(c), receipt_id)
    except RwError as exc:
        if exc.status == 403:
            raise HTTPException(403, "Your account isn't allowed to delete receipts.")
        raise HTTPException(502, "The receipt couldn't be deleted. Try again.")
    forget_photos(photos)
    store.drop_mark(receipt_id)
    store.drop_place(data.spot_key(receipt_id))
    return {"ok": True}


# ---------- correcting receipts, and spending typed in by hand ----------

MAX_WON = 1_000_000_000


def day_from(text):
    try:
        day = date.fromisoformat(text)
    except ValueError:
        raise HTTPException(400, "Pick a date.")
    if day > today():
        raise HTTPException(400, "This date is in the future.")
    if day.year < 2000:
        raise HTTPException(400, "Pick a date after the year 2000.")
    return day


def payer_from(c: Ctx, user_id):
    if user_id not in [p["id"] for p in c.people]:
        raise HTTPException(400, "Choose who paid.")
    return user_id


def own_receipt(c: Ctx, receipt_id):
    receipts, lines = load(c)
    found = next((r for r in receipts if r["id"] == receipt_id), None)
    if not found:
        raise HTTPException(404, "That receipt isn't here any more.")
    return found, receipts, lines


def saved(action):
    """Runs a change in Receipt Wrangler and turns its refusals into words for the person."""
    try:
        return action()
    except RwError as exc:
        if exc.status == 403:
            raise HTTPException(403, "Your account isn't allowed to change receipts.")
        raise HTTPException(502, "That couldn't be saved. Try again.")


class LineEdit(BaseModel):
    itemId: int | None = None
    name: str = Field(max_length=300)
    amount: int = Field(ge=0, le=MAX_WON)
    category: str = Field("", max_length=100)


class ReceiptEdit(BaseModel):
    store: str = Field(max_length=300)
    date: str = Field(max_length=10)
    amount: int = Field(ge=0, le=MAX_WON)
    paidBy: int
    personal: bool = False
    note: str = Field("", max_length=300)
    lines: list[LineEdit] = Field(max_length=300)


@app.put("/api/receipts/{receipt_id}")
def edit_receipt(receipt_id: int, body: ReceiptEdit, c: Ctx = Depends(writer)):
    own_receipt(c, receipt_id)
    name = data.clean_text(body.store, 200)
    if not name:
        raise HTTPException(400, "Enter a shop name.")
    if body.amount <= 0:
        raise HTTPException(400, "Enter a total above zero.")
    day = day_from(body.date)
    payer = payer_from(c, body.paidBy)
    ids = category_ids(c)
    lines = []
    for line in body.lines:
        item = data.clean_text(line.name, 160)
        if not item:
            raise HTTPException(400, "Every item needs a name.")
        lines.append({"itemId": line.itemId, "name": item, "amount": line.amount,
                      "category": line.category if line.category in ids else ""})
    token = jwt_for(c)
    saved(lambda: ledger.save_receipt(
        token, data.edited_command(ledger.receipt(token, receipt_id), name, body.amount, day, payer, lines, ids), receipt_id))
    store.set_mark(receipt_id, personal=int(body.personal), note=data.clean_text(body.note, 200))
    return {"ok": True}


class Spot(BaseModel):
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)
    label: str = Field("", max_length=300)


class Expense(BaseModel):
    place: Spot | None = None  # optional: where it was, for the map
    what: str = Field(max_length=300)
    amount: int = Field(ge=0, le=MAX_WON)
    date: str = Field(max_length=10)
    category: str = Field("", max_length=100)
    paidBy: int
    personal: bool = False
    note: str = Field("", max_length=300)
    repeat: bool = False
    repeatDay: int = Field(0, ge=0, le=28)  # 0 is the last day of the month


def expense_fields(c: Ctx, body):
    what = data.clean_text(body.what, 120)
    if not what:
        raise HTTPException(400, "Say what it was for.")
    if body.amount <= 0:
        raise HTTPException(400, "Enter an amount.")
    if not c.scan_group:
        raise HTTPException(400, "Your account isn't in a shared group yet, so there's nowhere to put it.")
    ids = category_ids(c)
    return what, payer_from(c, body.paidBy), (body.category if body.category in ids else ""), ids


@app.post("/api/expenses")
def add_expense(body: Expense, c: Ctx = Depends(writer)):
    what, payer, category, ids = expense_fields(c, body)
    day = day_from(body.date)
    token = jwt_for(c)
    receipt_id = saved(lambda: ledger.save_receipt(
        token, data.expense_command(what, body.amount, day, payer, c.scan_group, category, ids)))
    fixed_id = None
    if body.repeat:
        fixed_id = store.add_fixed(c.scan_group, what, body.amount, category, body.repeatDay, payer, body.personal,
                                   c.user_id, last_month=day.strftime("%Y-%m"))
    store.set_mark(receipt_id, manual=1, personal=int(body.personal), note=data.clean_text(body.note, 200), fixed_id=fixed_id)
    if body.place:
        store.set_place(data.spot_key(receipt_id), body.place.lat, body.place.lon, data.clean_text(body.place.label, 200),
                        False, c.user_id)
    return {"id": receipt_id}


class Marking(BaseModel):
    personal: bool | None = None
    ok: bool | None = None
    notDuplicate: bool | None = None


@app.post("/api/receipts/{receipt_id}/mark")
def mark_receipt(receipt_id: int, body: Marking, c: Ctx = Depends(writer)):
    _, receipts, _ = own_receipt(c, receipt_id)
    if body.personal is not None:
        store.set_mark(receipt_id, personal=int(body.personal))
    if body.ok is not None:
        store.set_mark(receipt_id, ok=int(body.ok))
    if body.notDuplicate is not None:
        twins = data.duplicate_groups(receipts, store.marks()).get(receipt_id, [])
        for each in [receipt_id, *twins]:
            store.set_mark(each, not_dup=int(body.notDuplicate))
    return {"ok": True}


# ---------- fixed monthly costs ----------

class FixedCost(BaseModel):
    what: str = Field(max_length=300)
    amount: int = Field(ge=0, le=MAX_WON)
    category: str = Field("", max_length=100)
    paidBy: int
    personal: bool = False
    repeatDay: int = Field(1, ge=0, le=28)


def fixed_view(c: Ctx):
    names = {p["id"]: p["name"] for p in c.people}
    return {"fixed": [{"id": f["id"], "what": f["name"], "amount": f["amount"], "category": f["category"], "day": f["day"],
                       "paidById": f["paid_by"], "paidBy": names.get(f["paid_by"], "Someone"), "personal": bool(f["personal"]),
                       "addedThisMonth": f["last_month"] >= today().strftime("%Y-%m")}
                      for f in store.fixed(c.group_ids, only_active=True)]}


@app.get("/api/fixed")
def fixed_costs(c: Ctx = Depends(ctx)):
    return fixed_view(c)


@app.post("/api/fixed")
def add_fixed(body: FixedCost, c: Ctx = Depends(writer)):
    what, payer, category, _ = expense_fields(c, body)
    store.add_fixed(c.scan_group, what, body.amount, category, body.repeatDay, payer, body.personal, c.user_id)
    add_fixed_costs(c)
    return fixed_view(c)


@app.put("/api/fixed/{fixed_id}")
def change_fixed(fixed_id: int, body: FixedCost, c: Ctx = Depends(writer)):
    what, payer, category, _ = expense_fields(c, body)
    store.update_fixed(fixed_id, c.group_ids, name=what, amount=body.amount, category=category, day=body.repeatDay,
                       paid_by=payer, personal=int(body.personal))
    return fixed_view(c)


@app.delete("/api/fixed/{fixed_id}")
def stop_fixed(fixed_id: int, c: Ctx = Depends(writer)):
    # Only stops it coming back; what it already added stays where it is.
    store.update_fixed(fixed_id, c.group_ids, active=0)
    return fixed_view(c)


# ---------- who owes whom ----------

@app.get("/api/balance")
def balance(c: Ctx = Depends(ctx)):
    receipts, _ = load(c)
    return {"balance": data.balance(receipts, c.people, store.settlements(c.group_ids))}


class Settlement(BaseModel):
    fromId: int
    toId: int
    amount: int = Field(gt=0, le=MAX_WON)
    date: str = Field(max_length=10)
    note: str = Field("", max_length=300)


@app.post("/api/settlements")
def settle(body: Settlement, c: Ctx = Depends(writer)):
    people = [p["id"] for p in c.people]
    if body.fromId not in people or body.toId not in people or body.fromId == body.toId or not c.scan_group:
        raise HTTPException(400, "Choose who paid whom.")
    store.add_settlement(c.scan_group, body.fromId, body.toId, body.amount, day_from(body.date).isoformat(),
                         data.clean_text(body.note, 200), c.user_id)
    return balance(c)


@app.delete("/api/settlements/{settlement_id}")
def undo_settlement(settlement_id: int, c: Ctx = Depends(writer)):
    store.drop_settlement(settlement_id, c.group_ids)
    return balance(c)


# ---------- budget ----------

def budget_view(c: Ctx):
    receipts, lines = load(c)
    view = data.budget(receipts, lines, store.budgets(c.scan_group or 0), today())
    limits = {entry["name"]: entry["limit"] for entry in view["categories"]}
    spent = defaultdict(int)
    first, last = data.month_bounds(today())
    counted = {r["id"] for r in receipts if first <= r["date"] <= last and not r["fixed"]}
    for line in lines:
        if line["receiptId"] in counted:
            spent[line["category"]] += line["total"]
    # Every category, so a limit can be set on one that has none yet.
    view["categories"] = [{"name": name, "limit": limits.get(name, 0), "spent": spent.get(name, 0)}
                          for _, name in household(c.user_id)["categories"]]
    return view


@app.get("/api/budget")
def get_budget(c: Ctx = Depends(ctx)):
    return budget_view(c)


class Budget(BaseModel):
    limit: int = Field(ge=0, le=MAX_WON)
    categories: dict[str, int] = Field(default_factory=dict, max_length=60)


@app.put("/api/budget")
def set_budget(body: Budget, c: Ctx = Depends(writer)):
    if not c.scan_group:
        raise HTTPException(400, "Your account isn't in a shared group yet.")
    known = category_ids(c)
    limits = {name: min(max(int(amount), 0), MAX_WON) for name, amount in body.categories.items() if name in known}
    limits[""] = body.limit
    store.set_budgets(c.scan_group, limits)
    return budget_view(c)


# ---------- the map ----------

@app.get("/api/map")
def shop_map(period: str = "month", payer: int = 0, start: str = Query("", alias="from"), end: str = Query("", alias="to"),
             category: str = Query("", max_length=200), c: Ctx = Depends(ctx)):
    receipts, lines = load(c)
    chosen = selection(period, payer, start, end, "", category)
    scope = data.Scope(receipts, lines, today(), chosen["period"], chosen["start"], chosen["end"], "", chosen["category"])
    # The categories that can be picked: those bought in this period, in the household's usual order.
    in_range = {r["id"] for r in receipts if scope.start <= r["date"] <= scope.end and (not payer or r["paidById"] == payer)}
    present = {l["category"] for l in lines if l["receiptId"] in in_range and l["category"]}
    usual = [name for _, name in household(c.user_id)["categories"]]
    return {"period": scope.period, "from": scope.start, "to": scope.end, "today": today(),
            "category": chosen["category"],
            "categories": [n for n in usual if n in present] + sorted(present - set(usual)),
            "shops": data.places(scope.entries(scope.start, scope.end, payer), store.places())}


class Place(BaseModel):
    shop: str = Field(max_length=300)
    lat: float | None = Field(None, ge=-85, le=85)
    lon: float | None = Field(None, ge=-180, le=180)
    label: str = Field("", max_length=300)
    online: bool = False
    receiptId: int | None = None  # set for one expense added by hand, instead of a shop


@app.put("/api/places")
def set_place(body: Place, c: Ctx = Depends(writer)):
    receipts, _ = load(c)
    if body.receiptId is not None:
        if not any(r["id"] == body.receiptId and r["manual"] for r in receipts):
            raise HTTPException(404, "That expense isn't here any more.")
        if body.lat is None or body.lon is None:
            raise HTTPException(400, "Move the map to the place first.")
        store.set_place(data.spot_key(body.receiptId), body.lat, body.lon, data.clean_text(body.label, 200), False, c.user_id)
        return {"ok": True, "place": place_of("", body.receiptId)}
    shop = data.place_key(body.shop)
    if shop not in {data.place_key(r["storeRaw"]) for r in receipts}:
        raise HTTPException(404, "That shop isn't on any receipt any more.")
    if not body.online and (body.lat is None or body.lon is None):
        raise HTTPException(400, "Move the map to the shop first.")
    store.set_place(shop, None if body.online else body.lat, None if body.online else body.lon,
                    data.clean_text(body.label, 200), body.online, c.user_id)
    return {"ok": True, "place": place_of(shop)}


@app.delete("/api/places")
def forget_place(shop: str = "", receiptId: int | None = None, c: Ctx = Depends(writer)):
    store.drop_place(data.spot_key(receiptId) if receiptId is not None else data.place_key(shop))
    return {"ok": True}


_geo_lock = threading.Lock()
_geo_state = {"last": 0.0}
_geo_found = {}


def _kakao_take(doc, found, seen, **extra):
    """Adds one of Kakao's answers to the list, once, as the app shows it."""
    try:
        name = str(doc.get("place_name") or doc.get("address_name") or "")[:120]
        address = str(doc.get("road_address_name") or doc.get("address_name") or "")[:240]
        mark = doc.get("id") or (name, address)
        if not name or mark in seen:
            return
        seen.add(mark)
        hit = {"name": name, "address": address, "lat": float(doc["y"]), "lon": float(doc["x"]), **extra}
        kind = str(doc.get("category_group_name") or str(doc.get("category_name") or "").split(">")[-1]).strip()
        if kind:
            hit["kind"] = kind[:40]
        if str(doc.get("distance") or "").isdigit():
            hit["distance"] = int(doc["distance"])
        page = str(doc.get("place_url") or "").replace("http://", "https://", 1)
        if page.startswith("https://place.map.kakao.com/"):
            hit["url"] = page[:120]
        found.append(hit)
    except (KeyError, TypeError, ValueError):
        return


def kakao_places(words, lat, lon):
    """Asks Kakao's place search (it knows Korean shops by name). Returns None when Kakao can't be used right now.
    Sent: the words typed and, if the map is open somewhere, that spot rounded to about 100 m. Never who is asking."""
    headers = {"Authorization": "KakaoAK " + KAKAO_KEY}
    spot = {"x": f"{lon:.3f}", "y": f"{lat:.3f}"} if lat is not None and lon is not None else {}
    asks = [("keyword", {"query": words, "size": 8, **spot})]
    if spot:  # the nearest ones first: "CU" should mean the CU round the corner
        asks.insert(0, ("keyword", {"query": words, "size": 5, "sort": "distance", "radius": 3000, **spot}))
    found, seen = [], set()

    def take(doc):
        _kakao_take(doc, found, seen)

    try:
        for kind, params in asks:
            answer = httpx.get(f"https://dapi.kakao.com/v2/local/search/{kind}.json", headers=headers, params=params, timeout=8)
            if answer.status_code != 200:
                print(f"kakao place search answered {answer.status_code}", flush=True)
                return None
            for doc in answer.json().get("documents") or []:
                take(doc)
        if not found:  # perhaps a street address was typed
            answer = httpx.get("https://dapi.kakao.com/v2/local/search/address.json", headers=headers, params={"query": words, "size": 5}, timeout=8)
            if answer.status_code == 200:
                for doc in answer.json().get("documents") or []:
                    take(doc)
    except (httpx.HTTPError, ValueError):
        return None
    return found[:10]


def osm_places(words):
    with _geo_lock:  # OpenStreetMap asks for no more than one search a second
        pause = 1.1 - (time.time() - _geo_state["last"])
        if pause > 0:
            time.sleep(pause)
        try:
            answer = httpx.get("https://nominatim.openstreetmap.org/search", headers=MAP_AGENT, timeout=10,
                               params={"q": words, "format": "jsonv2", "limit": 6, "accept-language": "en,ko"})
        except httpx.HTTPError:
            answer = None
        finally:
            _geo_state["last"] = time.time()
    if answer is None or answer.status_code != 200:
        return None
    results = []
    for hit in answer.json()[:6]:
        try:
            address = str(hit.get("display_name") or "")
            results.append({"name": str(hit.get("name") or address.split(",")[0])[:120], "address": address[:240],
                            "lat": float(hit["lat"]), "lon": float(hit["lon"])})
        except (KeyError, TypeError, ValueError):
            continue
    return results


@app.get("/api/geo")
def find_place(q: str = Query("", max_length=200), lat: float | None = Query(None, ge=-85, le=85),
               lon: float | None = Query(None, ge=-180, le=180), c: Ctx = Depends(ctx)):
    """Looks a shop or address up: on Kakao when the server has a Kakao key, otherwise (or if Kakao finds nothing)
    on OpenStreetMap. The server asks, so neither sees the phone."""
    words = " ".join(q.split())[:120]
    if len(words) < 2:
        return {"results": [], "source": PLACE_SEARCH}
    if lat is None or lon is None:
        lat = lon = None
    key = (words, None if lat is None else round(lat, 3), None if lon is None else round(lon, 3))
    if key in _geo_found:
        return _geo_found[key]
    results, source = (kakao_places(words, lat, lon), "kakao") if KAKAO_KEY else (None, "osm")
    if not results:
        other = osm_places(words)
        if other is None and results is None:
            raise HTTPException(502, "The place search isn't answering. Move the map to the shop instead.")
        if other:
            results, source = other, "osm"
    answer = {"results": results or [], "source": source}
    if len(_geo_found) > 500:
        _geo_found.clear()
    _geo_found[key] = answer
    return answer


COMPANY_MARKS = re.compile(r"\(주\)|㈜|주식회사|\(유\)|유한회사")
_guess_found = {}
_near_found = {}
# The kinds of place Kakao can list around a point: supermarkets, convenience shops, restaurants, cafes, chemists.
NEAR_KINDS = ("MT1", "CS2", "FD6", "CE7", "PM9")


def _search_words(text):
    """A shop's name as it is worth typing into Kakao: no company marks or stray punctuation."""
    return " ".join(re.sub(r"[_/|·,()\[\]]+", " ", COMPANY_MARKS.sub(" ", text or "")).split())[:100]


@app.get("/api/geo/near")
def places_near(lat: float = Query(ge=-85, le=85), lon: float = Query(ge=-180, le=180),
                q: str = Query("", max_length=200), c: Ctx = Depends(ctx)):
    """What Kakao knows at a spot someone tapped on the map, nearest first, so the shop can be picked by name.
    The server sends Kakao that spot and, if the search box holds any, the words in it. Never who is asking."""
    if not KAKAO_KEY:
        return {"results": [], "source": PLACE_SEARCH}
    words = _search_words(q)
    key = (round(lat, 5), round(lon, 5), words)
    if key in _near_found:
        return _near_found[key]
    headers = {"Authorization": "KakaoAK " + KAKAO_KEY}
    spot = {"x": f"{lon:.5f}", "y": f"{lat:.5f}", "sort": "distance"}
    asks = [("category", {"category_group_code": code, "radius": 50, "size": 5, **spot}) for code in NEAR_KINDS]
    if len(words) >= 2:  # the shop being looked for may be of a kind Kakao has no list for
        asks.insert(0, ("keyword", {"query": words, "radius": 150, "size": 3, **spot}))

    def ask(one):
        kind, params = one
        try:
            answer = httpx.get(f"https://dapi.kakao.com/v2/local/search/{kind}.json", headers=headers, params=params, timeout=6)
            return (answer.json().get("documents") or []) if answer.status_code == 200 else None
        except (httpx.HTTPError, ValueError):
            return None

    with ThreadPoolExecutor(max_workers=3) as pool:
        answers = list(pool.map(ask, asks))
    if all(a is None for a in answers):
        raise HTTPException(502, "Kakao isn't answering. The pin is where you tapped.")
    found, seen = [], set()
    want = _plain(words)
    for docs in answers:
        for doc in docs or []:
            _kakao_take(doc, found, seen)
    for hit in found:  # the one whose name is the name in the search box goes first
        got = _plain(hit["name"])
        if len(want) >= 2 and (got == want or (len(got) >= 3 and got in want) or (len(want) >= 3 and want in got)):
            hit["match"] = True
    found.sort(key=lambda hit: (not hit.get("match"), hit.get("distance", 9999)))
    result = {"results": found[:8], "source": "kakao"}
    if len(_near_found) > 500:
        _near_found.clear()
    _near_found[key] = result
    return result


def _plain(name):
    """A shop's name boiled down for comparing: no company marks, spaces or punctuation."""
    return re.sub(r"[\W_]+", "", COMPANY_MARKS.sub("", name or "")).casefold()


def _usual_area():
    """Roughly where this household shops: the middle of the places already on the map."""
    spots = [(p["lat"], p["lon"]) for p in store.places().values() if p.get("lat") is not None and p.get("lon") is not None]
    if not spots:
        return None, None
    lats, lons = sorted(s[0] for s in spots), sorted(s[1] for s in spots)
    return lats[len(lats) // 2], lons[len(lons) // 2]


@app.get("/api/places/suggest")
def suggest_place(shop: str = Query("", max_length=300), c: Ctx = Depends(ctx)):
    """Kakao's best match for a shop name read from a receipt, so the app can ask "is it this one?".
    The server sends Kakao the shop's name and the rough middle of the places already on the map. Never who is asking."""
    key = data.place_key(shop)
    if not KAKAO_KEY or len(key) < 2:
        return {"suggestion": None}
    receipts, _ = load(c, with_lines=False)
    if key not in {data.place_key(r["storeRaw"]) for r in receipts if not r["manual"]}:
        raise HTTPException(404, "That shop isn't on any receipt any more.")
    lat, lon = _usual_area()
    mark = (key, None if lat is None else round(lat, 3), None if lon is None else round(lon, 3))
    if mark in _guess_found:
        return {"suggestion": _guess_found[mark]}
    words = _search_words(key)
    found = kakao_places(words, lat, lon) if len(words) >= 2 else []
    if found is None:  # Kakao isn't answering: say nothing, and ask again next time
        return {"suggestion": None}
    want, best, same = _plain(key), None, 0
    for hit in found:
        got = _plain(hit["name"])
        if got == want:
            rank = 0
            same += 1
        elif (len(got) >= 4 and got in want) or (len(want) >= 4 and want in got):
            rank = 1
        else:
            continue
        if best is None or rank < best[0]:
            best = (rank, hit)
    # "Found it" only when one place carries exactly this name; a name several places share is just a suggestion.
    suggestion = dict(best[1], exact=best[0] == 0 and same == 1) if best else None
    if len(_guess_found) > 500:
        _guess_found.clear()
    _guess_found[mark] = suggestion
    return {"suggestion": suggestion}


_tile_gate = threading.BoundedSemaphore(2)
PNG_START = b"\x89PNG\r\n\x1a\n"


@app.get("/api/tiles/{z}/{x}/{y}.png")
def map_tile(z: int, x: int, y: int, c: Ctx = Depends(ctx)):
    """One square of the map. Fetched from OpenStreetMap by the server, then kept, so phones never ask OpenStreetMap themselves."""
    if not (0 <= z <= 19 and 0 <= x < 2 ** z and 0 <= y < 2 ** z):
        raise HTTPException(404, "There is no map there.")
    kept = TILES / str(z) / str(x) / f"{y}.png"
    content = None
    try:
        if time.time() - kept.stat().st_mtime < 30 * 86400:
            content = kept.read_bytes()
    except FileNotFoundError:
        pass
    if content is None:
        try:
            with _tile_gate:
                answer = httpx.get(f"https://tile.openstreetmap.org/{z}/{x}/{y}.png", headers=MAP_AGENT, timeout=10)
            if answer.status_code == 200 and answer.content.startswith(PNG_START) and len(answer.content) < 2_000_000:
                content = answer.content
                kept.parent.mkdir(parents=True, exist_ok=True)
                scratch = kept.with_name(f"{kept.name}.{secrets.token_hex(4)}.tmp")
                scratch.write_bytes(content)
                os.replace(scratch, kept)
        except (httpx.HTTPError, OSError):
            pass
    if content is None:
        try:
            content = kept.read_bytes()  # an old copy is better than a hole in the map
        except FileNotFoundError:
            raise HTTPException(404, "That part of the map couldn't be loaded.")
    return Response(content, media_type="image/png", headers={"Cache-Control": "private, max-age=604800"})


# ---------- the screens ----------

@app.get("/api/{rest:path}")
def unknown_api(rest: str):
    raise HTTPException(404, "Not found.")


def own_icon():
    """The household's own picture as the app's icon, when there is a custom/icon.png (or .jpg, .webp).
    Returns the folder with the ready-made sizes and a stamp that changes when the picture does."""
    source = next((CUSTOM_DIR / name for name in ("icon.png", "icon.jpg", "icon.jpeg", "icon.webp")
                   if (CUSTOM_DIR / name).is_file()), None)
    if not source:
        return None
    try:
        from .make_icons import from_picture

        made = DATA_DIR / "icons"
        stamp = f"{int(source.stat().st_mtime)}{source.stat().st_size}"
        mark = made / "made-from"
        if not (mark.is_file() and mark.read_text() == stamp):
            from_picture(source, made)
            mark.write_text(stamp)
        return made, stamp
    except Exception as exc:  # a picture that can't be read never stops the app: the built-in icon stays
        print(f"custom icon not used: {exc}", flush=True)
        return None


_own = own_icon()
ICON_DIR = _own[0] if _own else WEB / "icons"
ICON_V = _own[1] if _own else VERSION
ICON_FILES = ("icon-512.png", "icon-192.png", "apple-touch-icon.png", "favicon.png")


def _filled(name):
    return ((WEB / name).read_text(encoding="utf-8").replace("__V__", VERSION).replace("__ICONV__", ICON_V)
            .replace("__NAME__", html.escape(APP_NAME, quote=True)))


_SW = _filled("sw.js")
_MANIFEST = json.dumps({
    "name": APP_NAME, "short_name": APP_NAME[:12], "description": "Household receipts, spending and price comparison.",
    "start_url": "/", "scope": "/", "display": "standalone", "orientation": "portrait",
    "background_color": "#f3f1ea", "theme_color": "#f3f1ea",
    "icons": [
        {"src": f"/icons/icon-192.png?v={ICON_V}", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": f"/icons/icon-512.png?v={ICON_V}", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": f"/icons/icon-512.png?v={ICON_V}", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}, ensure_ascii=False)


@app.get("/sw.js")
def service_worker():
    return Response(_SW, media_type="text/javascript")


@app.get("/manifest.webmanifest")
def manifest():
    return Response(_MANIFEST, media_type="application/manifest+json")


@app.get("/icons/{name}")
def icon_file(name: str):
    if name not in ICON_FILES:
        raise HTTPException(404, "Not found.")
    return FileResponse(ICON_DIR / name, media_type="image/png")


app.mount("/static", StaticFiles(directory=WEB / "static"), name="static")

_INDEX = _filled("index.html")


@app.get("/{rest:path}", response_class=HTMLResponse)
def index(rest: str):
    return _INDEX
