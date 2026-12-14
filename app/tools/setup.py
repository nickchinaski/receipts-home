"""Sets Receipt Wrangler up for the Receipts app, by asking a few questions.

Run it with ./scripts/setup.sh (./install.sh does that for you). It is safe to run again:
it only adds what is missing.

What it does, through Receipt Wrangler's own API:
  1. makes the starter account yours (a new Receipt Wrangler comes with admin / admin)
  2. adds a second person to the household, if you want one
  3. adds the spending categories from wrangler/categories.json
  4. stores the reading instructions from wrangler/prompt.txt
  5. stores your Gemini API key and checks that Google accepts it
  6. sets the currency sign and the time zone

Passwords and the key are typed here, sent to Receipt Wrangler on this machine and nowhere else,
and never printed. To run without questions (for scripts and tests) pass --unattended and set
RECEIPTS_NAME, RECEIPTS_USERNAME, RECEIPTS_PASSWORD, and optionally RECEIPTS_PARTNER_NAME,
RECEIPTS_PARTNER_USERNAME, RECEIPTS_PARTNER_PASSWORD and GEMINI_API_KEY.
"""
import getpass
import json
import os
import re
import sys
import time
from pathlib import Path

import httpx

RW = os.environ.get("RW_URL", "http://wrangler:80").rstrip("/") + "/api"
FILES = Path(os.environ.get("SETUP_FILES", "/wrangler"))
UNATTENDED = "--unattended" in sys.argv
PROMPT_NAME = "Receipts app"
SETTINGS_NAME = "Gemini (Receipts app)"
MODEL = os.environ.get("GEMINI_MODEL", "").strip() or "gemini-3.8-flash"
CURRENCY = os.environ.get("CURRENCY_SYMBOL", "").strip() or "₩"
TIME_ZONE = os.environ.get("TZ_NAME", "").strip() or "Asia/Seoul"
KEY_PAGE = "https://aistudio.google.com/apikey"


def say(text=""):
    print(text, flush=True)


def ok(text):
    say(f"  [ok] {text}")


def note(text):
    say(f"  [!!] {text}")


def stop(text):
    say(f"\nStopped: {text}")
    sys.exit(1)


def title(number, text):
    say(f"\n{number}. {text}\n" + "-" * (len(text) + 3))


def ask(question, default="", env=None):
    if env and os.environ.get(env):
        return os.environ[env].strip()
    if UNATTENDED:
        return default
    hint = f" [{default}]" if default else ""
    try:
        return input(f"  {question}{hint}: ").strip() or default
    except EOFError:
        stop("no answer was given (is this running without a terminal? add --unattended)")


def yes(question, default=True):
    if UNATTENDED:
        return default
    answer = ask(f"{question} ({'Y/n' if default else 'y/N'})").lower()
    return default if not answer else answer.startswith("y")


def secret(question, env=None):
    if env and os.environ.get(env):
        return os.environ[env]
    if UNATTENDED:
        return ""
    try:
        return getpass.getpass(f"  {question} (typing stays hidden): ")
    except EOFError:
        stop("no answer was given (is this running without a terminal? add --unattended)")


def new_password(who, env):
    while True:
        first = secret(f"Password for {who}, at least 8 characters", env)
        problem = None
        if len(first) < 8:
            problem = "That is shorter than 8 characters."
        elif first.lower() in ("admin", "password", "12345678"):
            problem = "That one is too easy to guess."
        elif not (env and os.environ.get(env)) and secret("The same password again") != first:
            problem = "The two did not match."
        if not problem:
            return first
        if UNATTENDED or (env and os.environ.get(env)):
            stop(f"{env}: {problem}")
        note(problem + " Try again.")


def slug(name):
    return re.sub(r"[^a-z0-9._-]", "", name.lower().replace(" ", ""))[:30]


def username_for(question, name, env):
    while True:
        value = ask(question, slug(name), env).lower()
        if re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,29}", value):
            return value
        if UNATTENDED or (env and os.environ.get(env)):
            stop(f"'{value}' can't be a username: use 3 to 30 small letters, digits, dots or dashes.")
        note("Use 3 to 30 small letters, digits, dots or dashes.")


class Api:
    def __init__(self):
        self.http = httpx.Client(timeout=httpx.Timeout(15, read=120))
        self.jwt = None
        self.claims = {}

    def call(self, method, path, body=None):
        headers = {"Authorization": f"Bearer {self.jwt}"} if self.jwt else {}
        response = self.http.request(method, RW + path, json=body, headers=headers)
        try:
            parsed = response.json() if response.content else None
        except ValueError:
            parsed = response.text[:300]
        return response.status_code, parsed

    def must(self, what, method, path, body=None):
        status, parsed = self.call(method, path, body)
        if status != 200:
            detail = json.dumps(parsed, ensure_ascii=False)[:300] if parsed is not None else ""
            stop(f"could not {what} (Receipt Wrangler answered {status} {detail})")
        return parsed

    def login(self, username, password):
        status, body = self.call("POST", "/login/?tokensInBody=true", {"username": username, "password": password})
        if status != 200 or not isinstance(body, dict) or not body.get("jwt"):
            return False
        self.jwt, self.claims = body["jwt"], body.get("claims") or {}
        return True

    def wait(self):
        for _ in range(60):
            try:
                if self.http.get(RW + "/featureConfig").status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            time.sleep(3)
        stop("Receipt Wrangler isn't answering. Is it running? Try: docker compose ps")


def owner(api):
    title(1, "You")
    if api.login("admin", "admin"):
        say("  This is a new installation. Its starter account still has the well-known")
        say("  password 'admin', so the first thing is to make it yours.")
        name = ask("Your name, as the app will show it", env="RECEIPTS_NAME")
        if not name:
            stop("a name is needed (RECEIPTS_NAME)")
        username = username_for("Username to sign in with", name, "RECEIPTS_USERNAME")
        password = new_password(name, "RECEIPTS_PASSWORD")
        user_id = api.claims.get("userId")
        api.must("set your password", "POST", f"/user/{user_id}/resetPassword", {"password": password})
        if not api.login("admin", password):
            stop("the new password was saved but signing in with it failed. Run this again.")
        mine = next(u for u in api.must("read the accounts", "GET", "/user") if u["id"] == user_id)
        status, _ = api.call("PUT", f"/user/{user_id}", {**mine, "username": username, "displayName": name})
        if status != 200:
            note(f"The username could not be changed, so yours stays 'admin' (answer {status}).")
            username = "admin"
            api.call("PUT", "/user/updateUserProfile", {"displayName": name, "defaultAvatarColor": mine.get("defaultAvatarColor") or "#2b3a8f"})
        if not api.login(username, password):
            stop("your account was changed but signing in failed. Run this again.")
        ok(f"{name} signs in as '{username}'. The starter password no longer works.")
        return
    say("  Receipt Wrangler already has its owner. Sign in as that person to go on.")
    for _ in range(3):
        username = ask("Username", env="RECEIPTS_USERNAME")
        password = secret("Password", "RECEIPTS_PASSWORD")
        if username and api.login(username, password):
            break
        if UNATTENDED or os.environ.get("RECEIPTS_PASSWORD"):
            stop("RECEIPTS_USERNAME / RECEIPTS_PASSWORD were not accepted.")
        note("That username or password isn't right.")
    else:
        stop("could not sign in. To reset a forgotten password see docs/TROUBLESHOOTING.md.")
    if api.call("GET", "/systemSettings")[0] != 200:
        stop("that account may not change settings. Sign in as the owner (the first account).")
    ok(f"Signed in as '{api.claims.get('username')}'.")


def household(api):
    """The shared group everyone's receipts go into, and who is in it."""
    groups = [g for g in api.must("read the groups", "GET", "/group") if not g.get("isAllGroup")]
    if not groups:
        stop("no group found for your account. Create one in Receipt Wrangler (Groups), then run this again.")
    home = max(groups, key=lambda g: (len(g.get("groupMembers") or []), -g["id"]))
    users = {u["id"]: u for u in api.must("read the accounts", "GET", "/user")}
    return home, users


def second_person(api):
    title(2, "Second person")
    home, users = household(api)
    members = [m["userId"] for m in home.get("groupMembers") or []]
    names = [users[i]["displayName"] for i in members if i in users]
    if len(members) >= 2:
        ok("In the household: " + ", ".join(names) + ".")
        return
    name = os.environ.get("RECEIPTS_PARTNER_NAME", "").strip()
    if not name:
        if UNATTENDED or not yes("Add a second person (partner, flatmate)?"):
            ok(f"Just {names[0] if names else 'you'} for now. Run ./scripts/setup.sh again to add someone later.")
            return
        name = ask("Their name, as the app will show it")
        if not name:
            return
    username = username_for("Their username", name, "RECEIPTS_PARTNER_USERNAME")
    if any(u["username"] == username for u in users.values()):
        stop(f"the username '{username}' is taken.")
    signs_in = bool(os.environ.get("RECEIPTS_PARTNER_PASSWORD")) or (not UNATTENDED and yes(
        "Will they use the app on their own phone? (No = they only show up as someone who paid)"))
    roles = api.must("read the roles", "GET", "/role")
    by_name = {r.get("name"): r.get("id") for r in roles}
    person = {"username": username, "displayName": name, "isDummyUser": not signs_in,
              "appRoleId": by_name.get("Legacy User") or next((r["id"] for r in roles if r.get("isDefault")), None)}
    if signs_in:
        say("  They can type their password themselves now. (It can be changed later in Receipt Wrangler.)")
        person["password"] = new_password(name, "RECEIPTS_PARTNER_PASSWORD")
    made = api.must("add the second person", "POST", "/user", person)
    role = by_name.get("Legacy Editor") or (home["groupMembers"][0].get("groupRoleId") if home.get("groupMembers") else None)
    roster = [{"userId": m["userId"], "groupId": home["id"], "groupRoleId": m.get("groupRoleId")} for m in home["groupMembers"]]
    roster.append({"userId": made["id"], "groupId": home["id"], "groupRoleId": role})
    api.must("put them in the household", "PUT", f"/group/{home['id']}", {**home, "groupMembers": roster})
    ok(f"{name} added" + (f", signs in as '{username}'." if signs_in else " as someone who pays (no sign-in)."))


def categories(api):
    title(3, "Spending categories")
    wanted = json.loads((FILES / "categories.json").read_text(encoding="utf-8"))
    have = {c["name"].casefold() for c in api.must("read the categories", "GET", "/category/")}
    added = 0
    for category in wanted:
        if category["name"].casefold() not in have:
            api.must(f"add the category {category['name']}", "POST", "/category/",
                     {"name": category["name"], "description": category.get("description", "")})
            added += 1
    ok(f"{len(wanted)} categories ready ({added} added now). Change them any time in Receipt Wrangler.")


def reading_instructions(api):
    title(4, "Reading instructions")
    text = (FILES / "prompt.txt").read_text(encoding="utf-8").strip()
    page = api.must("read the reading instructions", "POST", "/prompt/getPagedPrompts",
                    {"page": 1, "pageSize": 100, "orderBy": "name", "sortDirection": "asc"})
    mine = next((p for p in page.get("data") or [] if p.get("name") == PROMPT_NAME), None)
    body = {"name": PROMPT_NAME, "description": "What the Receipts app needs from every receipt (wrangler/prompt.txt).", "prompt": text}
    if not mine:
        mine = api.must("store the reading instructions", "POST", "/prompt/", body)
        ok("Stored.")
    elif (mine.get("prompt") or "").strip() != text:
        api.must("update the reading instructions", "PUT", f"/prompt/{mine['id']}", body)
        ok("Updated from wrangler/prompt.txt.")
    else:
        ok("Already there.")
    return mine["id"]


def key_works(api, settings_id):
    status, task = api.call("POST", "/receiptProcessingSettings/checkConnectivity", {"id": settings_id})
    if status != 200 or not isinstance(task, dict):
        return None, f"the check itself failed ({status})"
    if task.get("status") == "FAILED":
        return False, (task.get("resultDescription") or "no reason given").splitlines()[0][:200]
    return True, ""


def reader(api, prompt_id):
    title(5, "The reader (Google Gemini)")
    settings = api.must("read the settings", "GET", "/systemSettings")
    settings_id = settings.get("receiptProcessingSettingsId")
    body = {"name": SETTINGS_NAME, "description": "Reads receipt photos for the Receipts app.", "aiType": "GEMINI",
            "model": MODEL, "isVisionModel": True, "enforceJsonResponseFormat": True, "promptId": prompt_id}
    if settings_id:
        works, why = key_works(api, settings_id)
        if works is False:
            note(f"A reader is set, but Google refuses its key: {why}")
        else:
            ok("A reader is already set.")
        given = bool(os.environ.get("GEMINI_API_KEY"))
        if not given and (UNATTENDED or not yes("Replace its Gemini key?", works is False)):
            return settings, settings_id, "on" if works is not False else "NOT WORKING: Google refuses the key (./scripts/setup.sh to replace it)"
    else:
        say("  Photos are read by Google's Gemini. You need a key of your own: it is free to")
        say(f"  create at {KEY_PAGE} (sign in with a Google account, 'Create API key').")
        say("  Paste it here. Press Enter to skip: scanning stays off until you run this again.")
    for _ in range(3):
        key = secret("Gemini API key", "GEMINI_API_KEY").strip()
        if not key:
            note("No key given. Everything else works; scanning starts once you add one: ./scripts/setup.sh")
            return settings, settings_id, "on" if settings_id else "OFF until you add a Gemini key (./scripts/setup.sh)"
        if settings_id:
            api.must("store the key", "PUT", f"/receiptProcessingSettings/{settings_id}", {**body, "key": key})
        else:
            settings_id = api.must("store the key", "POST", "/receiptProcessingSettings", {**body, "key": key})["id"]
        works, why = key_works(api, settings_id)
        if works:
            ok(f"Google accepted the key. Model: {MODEL}.")
            return settings, settings_id, "on"
        if works is None:
            note(f"The key is stored but could not be checked: {why}.")
            return settings, settings_id, "on (the key could not be checked)"
        note(f"Google refused it: {why}")
        if UNATTENDED or os.environ.get("GEMINI_API_KEY"):
            break
        say("  Check that you copied the whole key, then paste it again (or press Enter to stop here).")
    note("The key is stored anyway. Replace it with ./scripts/setup.sh")
    return settings, settings_id, "NOT WORKING: Google refused the key (./scripts/setup.sh to replace it)"


def finish(api, settings, settings_id):
    title(6, "Currency and time zone")
    wanted = {**settings, "receiptProcessingSettingsId": settings_id, "currencyDisplay": CURRENCY,
              "currencyHideDecimalPlaces": True, "timeZone": TIME_ZONE, "refreshTokenValidForHours": 720}
    api.must("store the settings", "PUT", "/systemSettings", wanted)
    ok(f"Amounts show as {CURRENCY}1,000. Time zone {TIME_ZONE}. Phones stay signed in for 30 days without use.")


def main():
    say("Receipts - setting up Receipt Wrangler")
    api = Api()
    api.wait()
    owner(api)
    second_person(api)
    categories(api)
    prompt_id = reading_instructions(api)
    settings, settings_id, scanning = reader(api, prompt_id)
    finish(api, settings, settings_id)
    _, users = household(api)
    say("\nDone.")
    say("  People: " + ", ".join(f"{u['displayName']} ({'pays only' if u.get('isDummyUser') else u['username']})"
                                  for u in sorted(users.values(), key=lambda u: u["id"])))
    say("  Scanning receipts: " + scanning)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        say("\nStopped. Nothing is half-done: run ./scripts/setup.sh to carry on.")
        sys.exit(130)
    except httpx.HTTPError as exc:
        stop(f"Receipt Wrangler did not answer ({type(exc).__name__}). Try again in a minute.")
