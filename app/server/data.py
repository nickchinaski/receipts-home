"""Turns raw receipt rows into what the screens show: totals, charts and price comparisons.

Amounts are whole won. A receipt's total is what the receipt says; category and product
figures come from its item lines, which can differ slightly from the total (discounts).
"""
import math
import re
from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from .stores import display_store

_QTY = re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s*x\s*([0-9]+(?:\.[0-9]+)?)\s*$", re.I)
_BARCODE = re.compile(r"^(\d{8}|\d{12,14})$")
_SHOP_CODE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z-]{3,19}$")
UNCATEGORIZED = "Uncategorized"
REST = "Everything else"

# Each category keeps one colour and one icon everywhere. Eight have their own; the others share a grey.
CATEGORY_SLOTS = {"Groceries": 1, "Eating out": 2, "Household supplies": 3, "Cafe & snacks": 4, "Personal care": 5,
                  "Health & pharmacy": 6, "Home & furniture": 7, "Transport": 8}
CATEGORY_ICONS = {"Groceries": "basket", "Household supplies": "spray", "Cafe & snacks": "cup", "Eating out": "meal",
                  "Personal care": "drop", "Health & pharmacy": "health", "Home & furniture": "lamp", "Transport": "bus",
                  "Clothing": "shirt", "Entertainment": "ticket"}


def category_list(names):
    return [{"name": n, "slot": CATEGORY_SLOTS.get(n, 0), "icon": CATEGORY_ICONS.get(n, "dots")} for n in names]


def won(value):
    try:
        return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        return 0


def tidy_name(text):
    """A simple name as it is shown: single spaces, at most 40 characters, a capital first letter."""
    name = " ".join((text or "").split())[:40].strip()
    return name[:1].upper() + name[1:]


def parse_item(raw_name, amount):
    """Item names are stored as 'English | Korean | code | qty x unit price | simple name | simple name in Korean'.

    The simple names (Rice, 밥) were added later, so older lines stop after the fourth part.
    """
    total = won(amount)
    parts = [p.strip() for p in re.split(r"\s*\|\s*", raw_name or "")]
    product = parts[0] if parts and parts[0] else "Unnamed item"
    korean = parts[1] if len(parts) > 1 and parts[1] else None
    code = parts[2] if len(parts) > 2 and parts[2] else None
    qty, unit = 1.0, float(total)
    if len(parts) > 3:
        match = _QTY.match(parts[3])
        if match:
            q, u = float(match.group(1)), float(match.group(2))
            if q > 0:
                qty, unit = q, u
    # A product is known by its barcode. Without one, by its Korean name, plus the shop's own product
    # number when the receipt prints one: shops cut long names short, so two products can share a name.
    key = re.sub(r"\s+", "", korean or product).casefold()
    if code and _BARCODE.match(code):
        key = code
    elif code and _SHOP_CODE.match(code):
        key = f"{key}#{code.casefold()}"
    simple = tidy_name(parts[4]) if len(parts) > 4 else ""
    simple_ko = tidy_name(parts[5]) if len(parts) > 5 else ""
    return {"product": product, "korean": korean, "code": code, "qty": qty, "unit": round(unit), "total": total,
            "key": key, "simple": simple, "simpleKo": simple_ko}


# ---------- writing: what is sent to Receipt Wrangler ----------

def clean_text(text, limit=120):
    """One line of plain text. The bar is taken out because item names use it to separate their parts."""
    return " ".join((text or "").replace("|", "/").split())[:limit].strip()


def _category_field(name, category_ids):
    return [{"id": category_ids[name], "name": name}] if name in category_ids else []


def _stamp(day):
    return f"{day.isoformat()}T00:00:00Z"


def expense_command(what, amount, day, paid_by, group_id, category, category_ids):
    """A spend typed in by hand: a receipt with one line and no photo."""
    return {
        "name": what, "amount": str(amount), "date": _stamp(day), "groupId": group_id, "paidByUserId": paid_by,
        "status": "OPEN", "categories": [], "tags": [],
        "receiptItems": [{"name": f"{what} |  |  | 1 x {amount}", "amount": str(amount), "receiptId": 0, "status": "OPEN",
                          "categories": _category_field(category, category_ids), "tags": []}],
    }


def edited_command(current, store, amount, day, paid_by, lines, category_ids):
    """The receipt as Receipt Wrangler has it, with someone's corrections laid over it.

    A corrected line keeps what the reader recorded about it (Korean name, barcode, simple name);
    only the name, the amount and the category change. Lines left out are removed.
    """
    receipt_id = current["id"]
    existing = {item["id"]: item for item in current.get("receiptItems") or []}
    items = []
    for line in lines:
        old = existing.get(line.get("itemId"))
        parts = [p.strip() for p in re.split(r"\s*\|\s*", (old or {}).get("name") or "")]
        parts += [""] * (4 - len(parts))
        parts[0] = line["name"]
        match = _QTY.match(parts[3])
        qty = float(match.group(1)) if match and float(match.group(1)) > 0 else 1.0
        if not old or not match or won(old.get("amount")) != line["amount"]:
            parts[3] = f"{qty:g} x {line['amount'] / qty:g}"
        item = {
            "name": " | ".join(parts), "amount": str(line["amount"]), "receiptId": receipt_id,
            "status": (old or {}).get("status") or "OPEN",
            "categories": _category_field(line["category"], category_ids),
            "tags": (old or {}).get("tags") or [],
        }
        if old:
            item["id"] = old["id"]
            if old.get("chargedToUserId"):
                item["chargedToUserId"] = old["chargedToUserId"]
        items.append(item)
    return {
        "name": store, "amount": str(amount), "date": _stamp(day), "groupId": current["groupId"],
        "paidByUserId": paid_by, "status": current.get("status") or "OPEN",
        "categories": current.get("categories") or [], "tags": current.get("tags") or [],
        "customFields": current.get("customFields") or [], "receiptItems": items,
    }


def build_receipts(rows, users, marks=None):
    marks = marks or {}
    out = []
    for rid, name, amount, day, paid_by, created_at, item_count, _group in rows:
        person = users.get(paid_by)
        mark = marks.get(rid) or {}
        out.append({
            "id": rid,
            "store": display_store(name),
            "storeRaw": name or "",
            "date": day,
            "amount": won(amount),
            "paidById": paid_by,
            "paidBy": person["name"] if person else "Unknown",
            "items": item_count,
            # Known to the app only: "just mine", typed in by hand, one of the monthly fixed costs.
            "personal": bool(mark.get("personal")),
            "manual": bool(mark.get("manual")),
            "fixed": bool(mark.get("fixed_id")),
            "note": mark.get("note") or "",
            "category": "",
        })
    return out


def set_categories(receipts, lines):
    """Gives each receipt the category most of its money went on, for its icon in lists."""
    spent = defaultdict(Counter)
    for l in lines:
        spent[l["receiptId"]][l["category"]] += max(l["total"], 1)
    for r in receipts:
        if spent.get(r["id"]):
            r["category"] = spent[r["id"]].most_common(1)[0][0]
    return receipts


def name_groups(lines, names):
    """Gives every line its simple name ('group'): Rice instead of the full product description.

    For each product the name comes from, in order: what someone chose in the app, what the
    receipt reader suggested most often, and failing both the product's own full name.
    """
    suggested = defaultdict(Counter)
    for l in lines:
        if l["simple"]:
            suggested[l["key"]][l["simple"]] += 1
    chosen = {}
    for l in lines:
        if l["key"] not in chosen:
            picked = tidy_name(names.get(l["key"], ""))
            if not picked and suggested.get(l["key"]):
                picked = suggested[l["key"]].most_common(1)[0][0]
            chosen[l["key"]] = picked or l["product"]
    # One spelling per name, so "toilet paper" and "Toilet Paper" land in the same group.
    spelling = {}
    for name in [tidy_name(n) for n in names.values()] + list(chosen.values()):
        if name:
            spelling.setdefault(name.casefold(), name)
    korean = defaultdict(Counter)
    for l in lines:
        l["group"] = spelling[chosen[l["key"]].casefold()]
        # Only the reader's own pairing counts: 밥 belongs to Rice, not to whatever a product was renamed to.
        if l["simpleKo"] and l["simple"].casefold() == l["group"].casefold():
            korean[l["group"]][l["simpleKo"]] += 1
    for l in lines:
        l["groupKo"] = korean[l["group"]].most_common(1)[0][0] if korean.get(l["group"]) else ""
        l["named"] = l["key"] in names
    return lines


def build_lines(rows, users, names=None):
    out = []
    for item_id, rid, day, store, paid_by, raw_name, amount, category in rows:
        line = parse_item(raw_name, amount)
        person = users.get(paid_by)
        line.update({
            "itemId": item_id,
            "receiptId": rid,
            "date": day,
            "store": display_store(store),
            "paidById": paid_by,
            "paidBy": person["name"] if person else "Unknown",
            "category": category or UNCATEGORIZED,
        })
        out.append(line)
    return name_groups(out, names or {})


def with_search_text(receipts, lines):
    """Adds what a receipt can be found by: each thing bought, by simple name, English and Korean, one per line."""
    words = defaultdict(list)
    for l in lines:
        parts = [l["group"], l["groupKo"]] if l["group"] != l["product"] else []
        words[l["receiptId"]].append(" · ".join(p for p in parts + [l["product"], l["korean"]] if p))
    return [{**r, "search": "\n".join(words.get(r["id"], ()))} for r in receipts]


# ---------- dates ----------

def month_bounds(day):
    first = day.replace(day=1)
    following = (first + timedelta(days=32)).replace(day=1)
    return first, following - timedelta(days=1)


PERIODS = ("month", "last_month", "3m", "year", "all")


def period_range(period, today, first_date, last_date=None):
    first, last = month_bounds(today)
    if period == "all" and last_date and last_date > last:
        # A receipt dated after this month (usually a misread date) still belongs in "all".
        last = month_bounds(last_date)[1]
    if period == "last_month":
        return month_bounds(first - timedelta(days=1))
    if period == "3m":
        start = month_bounds(first - timedelta(days=1))[0]
        start = month_bounds(start - timedelta(days=1))[0]
        return start, last
    if period == "year":
        return date(today.year, 1, 1), date(today.year, 12, 31)
    if period == "all":
        return month_bounds(first_date or today)[0], last
    return first, last


def make_buckets(start, end):
    days = (end - start).days + 1
    buckets = []
    if days <= 31:
        unit = "day"
        for n in range(days):
            d = start + timedelta(days=n)
            buckets.append([d, d])
    elif days <= 100:
        unit = "week"
        cursor = start
        while cursor <= end:
            week_end = min(end, cursor + timedelta(days=6 - cursor.weekday()))
            buckets.append([cursor, week_end])
            cursor = week_end + timedelta(days=1)
    else:
        unit = "month"
        cursor = start
        while cursor <= end:
            month_end = min(end, month_bounds(cursor)[1])
            buckets.append([cursor, month_end])
            cursor = month_end + timedelta(days=1)
    return unit, buckets


# ---------- screens ----------

def _by_payer(receipts, people):
    totals = defaultdict(lambda: [0, 0])
    for r in receipts:
        totals[r["paidById"]][0] += r["amount"]
        totals[r["paidById"]][1] += 1
    out = [{"id": p["id"], "name": p["name"], "total": totals[p["id"]][0], "count": totals[p["id"]][1]} for p in people]
    known = {p["id"] for p in people}
    other = [v for k, v in totals.items() if k not in known]
    if other:
        out.append({"id": 0, "name": "Someone else", "total": sum(v[0] for v in other), "count": sum(v[1] for v in other)})
    return out


# ---------- to check, duplicates, balance, budget, places ----------

MISSING_OVER = 1000  # won of a receipt's total that no item line accounts for before it is worth a look


def duplicate_groups(receipts, marks):
    """Receipts with the same shop, day and total: {receipt id: [the others' ids]}."""
    same = defaultdict(list)
    for r in receipts:
        if r["amount"] > 0 and not (marks.get(r["id"]) or {}).get("not_dup"):
            same[(r["store"], r["date"], r["amount"])].append(r["id"])
    return {rid: [other for other in ids if other != rid] for ids in same.values() if len(ids) > 1 for rid in ids}


def checks(receipts, lines, marks, today):
    """Receipts worth a second look, newest first, each with the reasons why."""
    read = defaultdict(lambda: [0, 0])
    for l in lines:
        read[l["receiptId"]][0] += l["total"]
        read[l["receiptId"]][1] += 1
    twins = duplicate_groups(receipts, marks)
    out = []
    for r in receipts:
        reasons = []
        if not (marks.get(r["id"]) or {}).get("ok"):
            if r["date"] > today:
                reasons.append({"kind": "future"})
            if not r["manual"]:
                total, count = read[r["id"]]
                if count == 0:
                    reasons.append({"kind": "noitems"})
                elif r["amount"] - total > MISSING_OVER:
                    reasons.append({"kind": "missing", "amount": r["amount"] - total})
        if r["id"] in twins:
            reasons.append({"kind": "duplicate", "others": twins[r["id"]]})
        if reasons:
            out.append({"receipt": r, "reasons": reasons})
    return out


def balance(receipts, people, settlements):
    """Who owes whom when everything not marked 'just mine' is shared equally."""
    ids = [p["id"] for p in people]
    if len(ids) < 2:
        return None
    names = {p["id"]: p["name"] for p in people}
    paid = {i: 0 for i in ids}
    for r in receipts:
        if not r["personal"] and r["paidById"] in paid:
            paid[r["paidById"]] += r["amount"]
    shared = sum(paid.values())
    net = {i: paid[i] - shared / len(ids) for i in ids}
    for s in settlements:
        if s["from_user"] in net and s["to_user"] in net:
            net[s["from_user"]] += s["amount"]
            net[s["to_user"]] -= s["amount"]
    creditor = max(ids, key=lambda i: net[i])
    debtor = min(ids, key=lambda i: net[i])
    amount = int(Decimal(str(min(net[creditor], -net[debtor]))).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    return {
        "from": {"id": debtor, "name": names[debtor]},
        "to": {"id": creditor, "name": names[creditor]},
        "amount": max(amount, 0),
        "shared": shared,
        "people": [{"id": i, "name": names[i], "paid": paid[i], "share": round(shared / len(ids))} for i in ids],
        "since": max((s["day"] for s in settlements), default=None),
        "settlements": [
            {"id": s["id"], "from": names.get(s["from_user"], "Someone"), "to": names.get(s["to_user"], "Someone"),
             "fromId": s["from_user"], "amount": s["amount"], "date": s["day"], "note": s["note"]}
            for s in settlements
        ],
    }


def budget(receipts, lines, limits, today, month_of=None):
    """This month's spending against the limits people set. Fixed costs (rent, bills) are left out."""
    first, last = month_bounds(month_of or today)
    counted = {r["id"]: r for r in receipts if first <= r["date"] <= last and not r["fixed"]}
    spent = sum(r["amount"] for r in counted.values())
    by_category = defaultdict(int)
    for l in lines:
        if l["receiptId"] in counted:
            by_category[l["category"]] += l["total"]
    # A hint for choosing a limit: the average of the last three whole months that have receipts.
    months = defaultdict(int)
    for r in receipts:
        if not r["fixed"] and r["date"] < month_bounds(today)[0]:
            months[(r["date"].year, r["date"].month)] += r["amount"]
    recent = [months[k] for k in sorted(months)[-3:]]
    limit = limits.get("", 0)
    current = first <= today <= last
    return {
        "limit": limit,
        "spent": spent,
        "left": limit - spent,
        "from": first,
        "to": last,
        "daysLeft": (last - today).days if current else 0,
        "pace": (today.day / last.day) if current else 1,
        "average": round(sum(recent) / len(recent)) if recent else 0,
        "categories": [{"name": name, "limit": amount, "spent": by_category.get(name, 0)}
                       for name, amount in sorted(limits.items()) if name],
    }


def place_key(raw_name):
    return " ".join((raw_name or "").split())


def spot_key(receipt_id):
    """An expense added by hand can have a place of its own. It is kept beside the shops' places,
    under a name no shop can have (shop names never hold a tab)."""
    return f"expense\t{int(receipt_id)}"


def _metres(a, b):
    """Roughly how far apart two spots are, good enough across one city."""
    north = (a["lat"] - b["lat"]) * 111_320
    east = (a["lon"] - b["lon"]) * 111_320 * math.cos(math.radians(a["lat"]))
    return math.hypot(north, east)


def _same_name(a, b):
    def plain(text):
        return re.sub(r"[\W_]+", "", text or "").casefold()
    return bool(plain(a)) and plain(a) == plain(b)


def link_places(receipts, lines, known):
    """An expense added by hand that was given a named place is a visit to that place, like a receipt from there:
    it is shown under the place's name, with what was bought kept beside it. When a shop from the scanned receipts
    sits at the same spot under the same name, the expense belongs to that very shop."""
    shops = [(key, p) for key, p in known.items()
             if not key.startswith("expense\t") and p.get("lat") is not None and p.get("lon") is not None
             and not p.get("online") and p.get("label")]
    renamed = {}
    for r in receipts:
        r["what"], r["shopKey"], r["placeName"] = "", "", ""
        if not r["manual"]:
            continue
        spot = known.get(spot_key(r["id"])) or {}
        label = " ".join((spot.get("label") or "").split())
        if not label or spot.get("lat") is None or spot.get("lon") is None:
            continue
        twin = next((key for key, p in shops if _same_name(label, p["label"]) and _metres(spot, p) <= 150), "")
        r["what"], r["shopKey"], r["placeName"] = r["store"], twin, label
        r["store"] = display_store(twin or label)
        renamed[r["id"]] = r["store"]
    for l in lines:
        if l["receiptId"] in renamed:
            l["store"] = renamed[l["receiptId"]]
    return receipts


def places(entries, known):
    """Spending per shop branch for the map: the placed ones, the online ones, and those nobody has placed yet.
    Expenses added by hand appear only once someone has given them a place; those at the same spot share a circle."""
    shops = {}
    for e in entries:
        r = e["receipt"]
        if r["manual"] and not r.get("shopKey"):
            spot = known.get(spot_key(r["id"]))
            if not spot or spot.get("lat") is None or spot.get("lon") is None:
                continue
            name = r.get("placeName") and r["store"] or spot.get("label") or r["store"]
            key = "expense\t%s\t%.4f\t%.4f" % (name, spot["lat"], spot["lon"])
            s = shops.setdefault(key, {"shop": key, "store": name, "total": 0, "receipts": set(), "last": r["date"],
                                       "first": r["date"], "manual": True, "online": False, "lat": spot["lat"],
                                       "lon": spot["lon"], "label": spot.get("label") or "", "byId": {}})
            s["total"] += e["amount"]
            s["receipts"].add(r["id"])
            s["last"], s["first"] = max(s["last"], r["date"]), min(s["first"], r["date"])
            one = s["byId"].setdefault(r["id"], {"id": r["id"], "what": r.get("what") or r["store"], "date": r["date"], "amount": 0})
            one["amount"] += e["amount"]
            continue
        key = r.get("shopKey") or place_key(r["storeRaw"])  # typed in by hand at a shop that is on the receipts too
        if not key:
            continue
        s = shops.setdefault(key, {"shop": key, "store": r["store"], "total": 0, "receipts": set(), "last": r["date"],
                                   "first": r["date"]})
        s["total"] += e["amount"]
        s["receipts"].add(r["id"])
        s["last"], s["first"] = max(s["last"], r["date"]), min(s["first"], r["date"])
    out = []
    for key, s in shops.items():
        if s.get("manual"):
            s["count"] = len(s.pop("receipts"))
            s["expenses"] = sorted(s.pop("byId").values(), key=lambda x: (x["date"], x["id"]), reverse=True)[:20]
            out.append(s)
            continue
        place = known.get(key) or {}
        s["manual"] = False
        s["count"] = len(s.pop("receipts"))
        s["online"] = bool(place.get("online"))
        s["lat"], s["lon"] = (place.get("lat"), place.get("lon")) if place and not place.get("online") else (None, None)
        s["label"] = place.get("label") or ""
        out.append(s)
    out.sort(key=lambda s: (-s["total"], s["store"].casefold()))
    return out


def home(receipts, people, today):
    first, last = month_bounds(today)
    current = [r for r in receipts if first <= r["date"] <= last]
    prev_first, prev_last = month_bounds(first - timedelta(days=1))
    previous = [r for r in receipts if prev_first <= r["date"] <= prev_last]
    cutoff = min(today.day, prev_last.day)
    return {
        "today": today,
        "month": {"from": first, "to": last, "total": sum(r["amount"] for r in current), "count": len(current)},
        "previous": {
            "from": prev_first,
            "total": sum(r["amount"] for r in previous),
            "toDate": sum(r["amount"] for r in previous if r["date"].day <= cutoff),
        },
        "payers": _by_payer(current, people),
        "recent": receipts[:5],
        "receiptCount": len(receipts),
    }


def _shift_months(day, months):
    index = day.year * 12 + (day.month - 1) - months
    return date(index // 12, index % 12 + 1, 1)


def _previous_range(period, start, end, today):
    """The stretch to compare with: the same number of days, one period earlier."""
    upto = min(end, today)
    if period == "all" or upto < start:
        return None
    elapsed = (upto - start).days + 1
    back = {"month": 1, "last_month": 1, "3m": 3, "year": 12}.get(period)
    prev_start = _shift_months(start, back) if back else start - timedelta(days=elapsed)
    prev_end = min(prev_start + timedelta(days=elapsed - 1), start - timedelta(days=1))
    return prev_start, prev_end


class Scope:
    """One selection of the data: a date range, and optionally one payer, one shop, one category.

    Without a category the unit is the receipt and amounts are receipt totals. With a category
    the unit is the item line, because one receipt mixes categories.
    """

    def __init__(self, receipts, lines, today, period="month", start=None, end=None, store="", category=""):
        if period == "custom" and start and end:
            if end < start:
                start, end = end, start
        else:
            if period not in PERIODS:
                period = "month"
            first_date = min((r["date"] for r in receipts), default=None)
            last_date = max((r["date"] for r in receipts), default=None)
            start, end = period_range(period, today, first_date, last_date)
        self.receipts, self.today = receipts, today
        self.period, self.start, self.end = period, start, end
        self.store, self.category = store, category
        self.by_receipt = defaultdict(list)
        for l in lines:
            self.by_receipt[l["receiptId"]].append(l)

    def entries(self, start, end, payer=0):
        out = []
        for r in self.receipts:
            if not (start <= r["date"] <= end):
                continue
            if self.store and r["store"] != self.store:
                continue
            if payer and r["paidById"] != payer:
                continue
            if self.category:
                out.extend(
                    {"date": r["date"], "store": r["store"], "paidById": r["paidById"], "amount": l["total"],
                     "receipt": r, "line": l}
                    for l in self.by_receipt.get(r["id"], ()) if l["category"] == self.category)
            else:
                out.append({"date": r["date"], "store": r["store"], "paidById": r["paidById"], "amount": r["amount"],
                            "receipt": r, "line": None})
        return out

    def lines_of(self, entries):
        if self.category:
            return [e["line"] for e in entries]
        return [l for e in entries for l in self.by_receipt.get(e["receipt"]["id"], ())]


def stats(receipts, lines, people, today, period="month", payer=0, start=None, end=None, store="", category=""):
    scope = Scope(receipts, lines, today, period, start, end, store, category)
    start, end = scope.start, scope.end
    chosen = scope.entries(start, end, payer)
    everyone = scope.entries(start, end) if payer else chosen
    chosen_lines = scope.lines_of(chosen)
    receipt_ids = {e["receipt"]["id"] for e in chosen}

    unit, raw_buckets = make_buckets(start, end)
    series = [{"start": a, "end": b, "total": 0, "count": 0} for a, b in raw_buckets]
    for e in chosen:
        for bucket in series:
            if bucket["start"] <= e["date"] <= bucket["end"]:
                bucket["total"] += e["amount"]
                bucket["count"] += 1
                break

    categories = defaultdict(int)
    for l in chosen_lines:
        categories[l["category"]] += l["total"]
    stores = defaultdict(lambda: [0, set()])
    for e in chosen:
        stores[e["store"]][0] += e["amount"]
        stores[e["store"]][1].add(e["receipt"]["id"])
    # The same stretches of time, split by category: the five biggest and one for the rest.
    stack = None
    if not category and categories:
        # Only categories with a colour of their own get a layer; the grey ones would look alike, so they share one.
        ranked = sorted((name for name in categories if name in CATEGORY_SLOTS), key=lambda name: (-categories[name], name))
        # Always in the same order, whatever is biggest this time: a category keeps its place in the pile.
        top = sorted(ranked[:5], key=lambda name: CATEGORY_SLOTS[name])
        names = top + ([REST] if len(categories) > len(top) else [])
        cells = [[0] * len(names) for _ in series]
        for l in chosen_lines:
            column = names.index(l["category"]) if l["category"] in top else len(names) - 1
            for row, bucket in enumerate(series):
                if bucket["start"] <= l["date"] <= bucket["end"]:
                    cells[row][column] += l["total"]
                    break
        stack = {"names": names, "values": cells}
    # What the money went on, by simple name: every kind of rice counts as Rice.
    products = {}
    by_hand = {r["id"] for r in receipts if r["manual"]}  # "Rent" is a cost, not a product
    for l in chosen_lines:
        if l["receiptId"] in by_hand:
            continue
        p = products.setdefault(l["group"], {"name": l["group"], "nameKo": l["groupKo"], "total": 0, "times": 0, "keys": {}})
        p["total"] += l["total"]
        p["times"] += 1
        p["keys"][l["key"]] = l
    for p in products.values():
        inside = p.pop("keys")
        only = next(iter(inside.values())) if len(inside) == 1 else None
        p["products"] = len(inside)
        p["key"] = only["key"] if only else None
        p["product"] = only["product"] if only else None
        p["korean"] = only["korean"] if only else None

    newest = sorted(chosen, key=lambda e: (e["date"], e["receipt"]["id"]), reverse=True)[:200]
    if category:
        rows = [{"name": e["line"]["product"], "group": e["line"]["group"], "korean": e["line"]["korean"], "key": e["line"]["key"], "qty": e["line"]["qty"],
                 "unit": e["line"]["unit"], "total": e["amount"], "store": e["store"], "date": e["date"],
                 "receiptId": e["receipt"]["id"]} for e in newest]
    else:
        rows = [e["receipt"] for e in newest]

    previous = None
    earlier = _previous_range(scope.period, start, end, today)
    first_date = min((r["date"] for r in receipts), default=None)
    # Only compare with a stretch the receipts fully cover; a half-recorded one would look like a jump.
    if earlier and first_date and first_date <= earlier[0]:
        before = sum(e["amount"] for e in scope.entries(earlier[0], earlier[1], payer))
        if before > 0:
            previous = {"from": earlier[0], "to": earlier[1], "total": before,
                        "current": sum(e["amount"] for e in chosen if e["date"] <= today)}

    total = sum(e["amount"] for e in chosen)
    category_names = sorted({l["category"] for l in lines}, key=lambda n: (n == UNCATEGORIZED, n.casefold()))
    return {
        "period": scope.period,
        "from": start,
        "to": end,
        "today": today,
        "unit": unit,
        "basis": "items" if category else "receipts",
        "store": store,
        "category": category,
        "total": total,
        "count": len(receipt_ids),
        "lineCount": len(chosen),
        "average": round(total / len(receipt_ids)) if receipt_ids else 0,
        "previous": previous,
        "series": series,
        "categories": sorted(({"name": k, "total": v} for k, v in categories.items()), key=lambda c: -c["total"]),
        "itemsTotal": sum(l["total"] for l in chosen_lines),
        "payers": _by_payer(everyone, people),
        "stack": stack,
        "stores": sorted(({"name": k, "total": v[0], "count": len(v[1])} for k, v in stores.items()),
                         key=lambda s: (-s["total"], s["name"].casefold())),
        "items": sorted(products.values(), key=lambda p: (-p["total"], p["name"]))[:8],
        "rows": rows,
        "options": {
            "stores": sorted({r["store"] for r in receipts}, key=str.casefold),
            "categories": category_names,
        },
    }


EXPORT_HEADER = ["Date", "Shop", "Simple name", "Product", "Korean name", "Barcode", "Category", "Quantity", "Unit price",
                 "Line total", "Paid by", "Receipt total", "Receipt ID"]


def export_rows(receipts, lines, today, period="month", payer=0, start=None, end=None, store="", category=""):
    """The same selection as the Stats screen, one row per item line, oldest first."""
    scope = Scope(receipts, lines, today, period, start, end, store, category)
    chosen = sorted(scope.entries(scope.start, scope.end, payer), key=lambda e: (e["date"], e["receipt"]["id"]))
    out = []
    for e in chosen:
        r = e["receipt"]
        own = [e["line"]] if category else scope.by_receipt.get(r["id"], [])
        if not own:
            out.append([r["date"].isoformat(), r["store"], "", "(no items read)", "", "", "", "", "", r["amount"], r["paidBy"], r["amount"], r["id"]])
        for l in own:
            code = l["code"] if l["code"] and _BARCODE.match(l["code"]) else ""
            qty = int(l["qty"]) if float(l["qty"]).is_integer() else l["qty"]
            out.append([r["date"].isoformat(), r["store"], l["group"], l["product"], l["korean"] or "", code, l["category"], qty,
                        l["unit"], l["total"], r["paidBy"], r["amount"], r["id"]])
    return scope, out


def _product_groups(lines):
    groups = defaultdict(list)
    for l in lines:
        groups[l["key"]].append(l)
    return groups


def prices(lines):
    out = []
    for key, group in _product_groups(lines).items():
        group.sort(key=lambda l: (l["date"], l["itemId"]))
        latest = group[-1]
        cheapest = min(group, key=lambda l: (l["unit"], l["date"]))
        store_names = sorted({l["store"] for l in group})
        out.append({
            "key": key,
            "name": latest["product"],
            "group": latest["group"],
            "groupKo": latest["groupKo"],
            "korean": latest["korean"],
            # The category it was mostly bought under, so the price list can be laid out by category.
            "category": Counter(l["category"] for l in group).most_common(1)[0][0],
            "times": len(group),
            "total": sum(l["total"] for l in group),
            "stores": len(store_names),
            "latest": {"unit": latest["unit"], "store": latest["store"], "date": latest["date"]},
            "lowest": {"unit": cheapest["unit"], "store": cheapest["store"], "date": cheapest["date"]},
            "highest": max(l["unit"] for l in group),
        })
    out.sort(key=lambda p: (-p["stores"], -p["times"], p["name"].casefold()))
    return out


def product(lines, key):
    group = _product_groups(lines).get(key)
    if not group:
        return None
    group.sort(key=lambda l: (l["date"], l["itemId"]))
    latest = group[-1]
    by_store = {}
    for l in group:
        s = by_store.setdefault(l["store"], {"store": l["store"], "times": 0, "lowest": l["unit"]})
        s["times"] += 1
        s["lowest"] = min(s["lowest"], l["unit"])
        s["latest"], s["latestDate"] = l["unit"], l["date"]
    stores = sorted(by_store.values(), key=lambda s: (s["latest"], s["store"]))
    return {
        "key": key,
        "name": latest["product"],
        "group": latest["group"],
        "groupKo": latest["groupKo"],
        # True when someone chose the simple name in the app, false when it is the reader's suggestion.
        "named": latest["named"],
        "siblings": len({l["key"] for l in lines if l["group"] == latest["group"]}) - 1,
        # Simple names already in use, offered when someone renames this product.
        "groups": sorted({l["group"] for l in lines if l["group"] != l["product"]}, key=str.casefold),
        "korean": latest["korean"],
        "code": latest["code"],
        "category": latest["category"],
        "times": len(group),
        "lowest": min(l["unit"] for l in group),
        "highest": max(l["unit"] for l in group),
        "latest": latest["unit"],
        "stores": stores,
        "history": [
            {"date": l["date"], "store": l["store"], "unit": l["unit"], "qty": l["qty"], "total": l["total"],
             "receiptId": l["receiptId"], "paidBy": l["paidBy"]}
            for l in group
        ],
    }


def receipt_detail(receipts, lines, receipt_id):
    found = next((r for r in receipts if r["id"] == receipt_id), None)
    if not found:
        return None
    items = [
        {"itemId": l["itemId"], "name": l["product"], "group": l["group"], "groupKo": l["groupKo"], "korean": l["korean"], "qty": l["qty"], "unit": l["unit"],
         "total": l["total"], "category": l["category"], "key": l["key"]}
        for l in lines if l["receiptId"] == receipt_id
    ]
    return {**found, "lines": items, "itemsTotal": sum(i["total"] for i in items)}
