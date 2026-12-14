"""Made-up receipts for the demo (DEV_SAMPLE=1, see docker-compose.demo.yml). Never used by the real app.

It returns rows in the same shape as repo.DbRepo, so the preview exercises the real
parsing and chart code.
"""
import random
from datetime import datetime, timedelta, timezone

from .rw import RwError

CATEGORIES = ["Groceries", "Household supplies", "Eating out", "Cafe & snacks", "Personal care", "Health & pharmacy",
              "Home & furniture", "Clothing", "Transport", "Entertainment", "Other"]
USERS = {1: {"id": 1, "name": "Alex", "username": "alex"}, 2: {"id": 2, "name": "Mina", "username": "mina"}}

# english, korean, barcode, category, base unit price
CATALOG = [
    ("Hetbahn Cooked Rice 200g x 6", "햇반 200g*6입", "8801392136931", "Groceries", 7700),
    ("Seoul Milk 1L", "서울우유 1L", "8801115114031", "Groceries", 2980),
    ("Free-range Eggs 15", "동물복지 유정란 15구", "8809412360014", "Groceries", 7480),
    ("Shin Ramyun 5 pack", "신라면 5입", "8801043014809", "Groceries", 4100),
    ("Tofu 300g", "두부 300g", "8801114101025", "Groceries", 1900),
    ("Bananas 1 bunch", "바나나 1송이", "2500000012345", "Groceries", 3980),
    ("Kimchi 500g", "포기김치 500g", "8801007123456", "Groceries", 6900),
    ("Samgyeopsal Pork Belly 500g", "삼겹살 500g", "2400000067890", "Groceries", 13900),
    ("Sparkling Water 500ml", "탄산수 500ml", "8801056154011", "Groceries", 900),
    ("Codi 3-Ply Toilet Paper 30 rolls", "코디순수3겹데코 30롤", "8809172924402", "Household supplies", 13800),
    ("Dish Soap 500ml", "주방세제 500ml", "8801051234567", "Household supplies", 3500),
    ("Laundry Detergent 2L", "세탁세제 2L", "8801046345678", "Household supplies", 11900),
    ("Kitchen Towel 1 roll", "리빙 뽑아쓰는 키친타월 1", "1026654", "Household supplies", 1000),
    ("Non-Scratch Sponge", "스카치브라이트베이직노스크래", "1075413", "Household supplies", 1000),
    ("Cotton Bath Mat", "심플면발매트", "99532311", "Home & furniture", 2000),
    ("Storage Box (medium)", "리빙박스(중)", "1033221", "Home & furniture", 5000),
    ("Shampoo 500ml", "샴푸 500ml", "8801042789012", "Personal care", 9900),
    ("Sheet Mask 5 pack", "마스크팩 5매", "8809576123459", "Personal care", 6000),
    ("Toothpaste 120g", "치약 120g", "8801051098765", "Personal care", 2900),
    ("Vitamin C 60 tablets", "비타민C 60정", "8806124000017", "Health & pharmacy", 12000),
    ("Iced Americano", "아이스 아메리카노", None, "Cafe & snacks", 4700),
    ("Cafe Latte", "카페 라떼", None, "Cafe & snacks", 5200),
    ("Triangle Kimbap Tuna Mayo", "참치마요 삼각김밥", "8801068912345", "Cafe & snacks", 1400),
    ("Bibimbap", "비빔밥", None, "Eating out", 9500),
    ("Kimchi Stew for 2", "김치찌개 2인", None, "Eating out", 18000),
]

# The simple name the receipt reader would suggest. A few products are left without one on purpose,
# and two kinds of rice and two coffees share a name, to show grouping.
CATALOG.insert(1, ("Ottogi Cooked Rice 210g x 3", "오뚜기밥 210g*3입", "8801045570013", "Groceries", 4200))
SIMPLE = {
    "Hetbahn Cooked Rice 200g x 6": "Rice", "Ottogi Cooked Rice 210g x 3": "Rice", "Seoul Milk 1L": "Milk",
    "Free-range Eggs 15": "Eggs", "Shin Ramyun 5 pack": "Ramen", "Tofu 300g": "Tofu", "Bananas 1 bunch": "Bananas",
    "Kimchi 500g": "Kimchi", "Samgyeopsal Pork Belly 500g": "Pork belly", "Sparkling Water 500ml": "Sparkling water",
    "Codi 3-Ply Toilet Paper 30 rolls": "Toilet paper", "Dish Soap 500ml": "Dish soap",
    "Laundry Detergent 2L": "Laundry detergent", "Kitchen Towel 1 roll": "Kitchen towel", "Non-Scratch Sponge": "Sponge",
    "Shampoo 500ml": "Shampoo", "Sheet Mask 5 pack": "Face mask", "Toothpaste 120g": "Toothpaste",
    "Vitamin C 60 tablets": "Vitamins", "Iced Americano": "Coffee", "Cafe Latte": "Coffee",
    "Triangle Kimbap Tuna Mayo": "Kimbap",
}
SIMPLE_KO = {"Rice": "밥", "Milk": "우유", "Eggs": "계란", "Ramen": "라면", "Tofu": "두부", "Coffee": "커피",
             "Toilet paper": "휴지", "Kimchi": "김치", "Shampoo": "샴푸", "Toothpaste": "치약"}

# korean receipt name, categories it sells, price factor, how often (weight), items per visit
STORES = [
    ("하나로홈마트", {"Groceries", "Household supplies"}, 1.00, 9, (3, 8)),
    ("이마트 마포점", {"Groceries", "Household supplies", "Personal care"}, 0.93, 6, (4, 10)),
    ("(주)아성다이소_합정역점", {"Household supplies", "Home & furniture"}, 1.00, 4, (2, 6)),
    ("CU 합정점", {"Groceries", "Cafe & snacks"}, 1.18, 7, (1, 3)),
    ("GS25 망원점", {"Groceries", "Cafe & snacks"}, 1.22, 5, (1, 3)),
    ("올리브영 합정역점", {"Personal care", "Health & pharmacy"}, 1.00, 3, (1, 3)),
    ("스타벅스 합정점", {"Cafe & snacks"}, 1.00, 6, (1, 2)),
    ("할매집", {"Eating out"}, 1.00, 4, (1, 2)),
    ("쿠팡", {"Groceries", "Household supplies", "Personal care"}, 0.90, 3, (2, 5)),
]


class SampleRepo:
    def __init__(self, today):
        rng = random.Random(7)
        self._receipts, self._lines = [], []
        item_id = 0
        day = today - timedelta(days=118)
        rid = 100
        while day <= today:
            for _ in range(rng.choice([0, 0, 1, 1, 1, 2])):
                name, sells, factor, _, (low, high) = rng.choices(STORES, weights=[s[3] for s in STORES])[0]
                pool = [c for c in CATALOG if c[3] in sells]
                picked = rng.sample(pool, min(len(pool), rng.randint(low, high)))
                payer = 1 if rng.random() < 0.58 else 2
                rid += 1
                total = 0
                for english, korean, code, category, base in picked:
                    qty = rng.choice([1, 1, 1, 1, 2, 3]) if base < 6000 else 1
                    unit = int(round(base * factor * rng.choice([1, 1, 1, 0.95, 1.05]) / 10) * 10)
                    item_id += 1
                    line_total = unit * qty
                    total += line_total
                    packed = f"{english} | {korean} | {code or ''} | {qty} x {unit}"
                    if english in SIMPLE:
                        packed += f" | {SIMPLE[english]} | {SIMPLE_KO.get(SIMPLE[english], '')}"
                    self._lines.append((item_id, rid, day, name, payer, packed, str(line_total), category))
                created = datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc)
                self._receipts.append((rid, name, total, day, payer, created, len(picked), 1))
            day += timedelta(days=1)
        # Three receipts that need a second look: one scanned twice, one with a line the reader missed,
        # one whose date was misread into next year.
        twin = next(r for r in reversed(self._receipts) if r[3] >= today - timedelta(days=6))
        rid += 1
        self._receipts.append((rid, twin[1], twin[2], twin[3], 2 if twin[4] == 1 else 1, twin[5], twin[6], 1))
        for line in [l for l in self._lines if l[1] == twin[0]]:
            item_id += 1
            self._lines.append((item_id, rid, line[2], line[3], line[4], line[5], line[6], line[7]))
        short = self._receipts[-4]
        self._receipts[-4] = (short[0], short[1], short[2] + 4200, *short[3:])
        late = self._receipts[-9]
        misread = late[3].replace(year=late[3].year + 1, day=min(late[3].day, 28))
        self._receipts[-9] = (*late[:3], misread, *late[4:])
        self._lines = [(l[0], l[1], misread, *l[3:]) if l[1] == late[0] else l for l in self._lines]
        self._handmade = set()
        self._next_receipt, self._next_item = rid + 1, item_id + 1
        self._sort()

    def _sort(self):
        self._receipts.sort(key=lambda r: (r[3], r[0]), reverse=True)
        self._lines.sort(key=lambda l: (l[2], l[1], l[0]))

    def users(self):
        return USERS

    def categories(self):
        return list(enumerate(CATEGORIES, 1))

    def existing_files(self, file_ids):
        return set(file_ids)

    def memberships(self, user_id):
        return [(1, 2)]

    def members(self, group_id):
        return [1, 2]

    def receipts(self, group_ids):
        return self._receipts

    def lines(self, group_ids):
        return self._lines

    def files(self, receipt_id):
        return [] if receipt_id in self._handmade else [receipt_id]

    def file_group(self, file_id):
        return 1

    def receipt_for_filename(self, filename):
        return None

    def failed_scan_task(self, user_id, since_epoch, exclude_ids):
        return None


class SampleLedger:
    """Stands in for Receipt Wrangler's writing in the made-up preview: every change lives in memory only."""

    def __init__(self, repo):
        self.repo = repo

    def receipt(self, jwt, receipt_id):
        row = next((r for r in self.repo._receipts if r[0] == receipt_id), None)
        if not row:
            raise RwError(404)
        ids = {name: number for number, name in self.repo.categories()}
        items = [{"id": l[0], "name": l[5], "amount": str(l[6]), "receiptId": receipt_id, "status": "OPEN", "tags": [],
                  "categories": [{"id": ids[l[7]], "name": l[7]}] if l[7] in ids else []}
                 for l in self.repo._lines if l[1] == receipt_id]
        return {"id": receipt_id, "name": row[1], "amount": str(row[2]), "date": f"{row[3].isoformat()}T00:00:00Z",
                "groupId": 1, "paidByUserId": row[4], "status": "OPEN", "categories": [], "tags": [], "receiptItems": items}

    def save_receipt(self, jwt, command, receipt_id=None):
        repo = self.repo
        day = datetime.strptime(command["date"][:10], "%Y-%m-%d").date()
        if receipt_id is None:
            receipt_id, repo._next_receipt = repo._next_receipt, repo._next_receipt + 1
            repo._handmade.add(receipt_id)
        else:
            self.delete_receipt(jwt, receipt_id, keep_photo=True)
        items = command.get("receiptItems") or []
        for item in items:
            item_id = item.get("id")
            if not item_id:
                item_id, repo._next_item = repo._next_item, repo._next_item + 1
            category = (item.get("categories") or [{}])[0].get("name")
            repo._lines.append((item_id, receipt_id, day, command["name"], command["paidByUserId"], item["name"],
                                str(item["amount"]), category))
        created = datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc)
        repo._receipts.append((receipt_id, command["name"], int(float(command["amount"])), day, command["paidByUserId"],
                               created, len(items), 1))
        repo._sort()
        return receipt_id

    def delete_receipt(self, jwt, receipt_id, keep_photo=False):
        repo = self.repo
        repo._receipts = [r for r in repo._receipts if r[0] != receipt_id]
        repo._lines = [l for l in repo._lines if l[1] != receipt_id]
        if not keep_photo:
            repo._handmade.discard(receipt_id)


# Where the made-up shops are (around Hapjeong station, Seoul; the spots are invented). Two are left unplaced on purpose.
PLACES = {
    "하나로홈마트": (37.5551, 126.9105), "이마트 마포점": (37.5425, 126.9530),
    "(주)아성다이소_합정역점": (37.5500, 126.9145), "CU 합정점": (37.5489, 126.9128),
    "GS25 망원점": (37.5563, 126.9093), "올리브영 합정역점": (37.5503, 126.9150),
}


def seed(store, repo, ledger, today):
    """Fills the demo's own notebook: places, a budget, a fixed cost, hand-typed expenses, a payment, two pictures."""
    if store.places():
        return
    for shop, (lat, lon) in PLACES.items():
        store.set_place(shop, lat, lon, "", False, 1)
    store.set_place("쿠팡", None, None, "", True, 1)
    store.set_avatar(1, "🦊")
    store.set_avatar(2, "🐻")
    store.set_budgets(1, {"": 650000, "Groceries": 300000, "Cafe & snacks": 60000})
    ids = {name: number for number, name in repo.categories()}

    def spend(what, amount, day, payer, category):
        return ledger.save_receipt(None, {
            "name": what, "amount": str(amount), "date": f"{day.isoformat()}T00:00:00Z", "groupId": 1,
            "paidByUserId": payer, "status": "OPEN",
            "receiptItems": [{"name": f"{what} |  |  | 1 x {amount}", "amount": str(amount),
                              "categories": [{"id": ids[category], "name": category}]}]})

    first = today.replace(day=1)
    fixed_id = store.add_fixed(1, "Internet", 33000, "Other", 5, 1, False, 1, last_month=today.strftime("%Y-%m"))
    for back in range(4):
        month = (first - timedelta(days=back * 28)).replace(day=1)
        if month.replace(day=5) <= today:
            store.set_mark(spend("Internet", 33000, month.replace(day=5), 1, "Other"), manual=1, fixed_id=fixed_id)
    store.set_mark(spend("Taxi home", 12800, today - timedelta(days=2), 2, "Transport"), manual=1, note="After dinner")
    store.set_mark(spend("Haircut", 25000, today - timedelta(days=5), 1, "Personal care"), manual=1, personal=1)
    store.add_settlement(1, 2, 1, 180000, (first - timedelta(days=1)).isoformat(), "Bank transfer", 2)
