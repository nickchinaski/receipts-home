"""Turns the shop name printed on a Korean receipt into a short English display name."""
import re

# Order matters: the first match wins, so longer names come before the names they contain.
CHAINS = [
    ("노브랜드", "No Brand"),
    ("이마트24", "emart24"),
    ("emart24", "emart24"),
    ("트레이더스", "Traders"),
    ("하이마트", "Himart"),
    ("이마트에브리데이", "Emart Everyday"),
    ("이마트 에브리데이", "Emart Everyday"),
    ("이마트", "Emart"),
    ("emart", "Emart"),
    ("홈플러스", "Homeplus"),
    ("롯데마트", "Lotte Mart"),
    ("롯데슈퍼", "Lotte Super"),
    ("롯데리아", "Lotteria"),
    ("하나로", "Hanaro Mart"),
    ("코스트코", "Costco"),
    ("costco", "Costco"),
    ("다이소", "Daiso"),
    ("daiso", "Daiso"),
    ("올리브영", "Olive Young"),
    ("세븐일레븐", "7-Eleven"),
    ("7-eleven", "7-Eleven"),
    ("gs25", "GS25"),
    ("지에스25", "GS25"),
    ("gs더프레시", "GS The Fresh"),
    ("씨유", "CU"),
    ("미니스톱", "Ministop"),
    ("쿠팡", "Coupang"),
    ("마켓컬리", "Kurly"),
    ("컬리", "Kurly"),
    ("스타벅스", "Starbucks"),
    ("투썸", "A Twosome Place"),
    ("이디야", "Ediya Coffee"),
    ("메가엠지씨", "Mega Coffee"),
    ("메가커피", "Mega Coffee"),
    ("컴포즈", "Compose Coffee"),
    ("빽다방", "Paik's Coffee"),
    ("파리바게뜨", "Paris Baguette"),
    ("파리바게트", "Paris Baguette"),
    ("뚜레쥬르", "Tous Les Jours"),
    ("던킨", "Dunkin'"),
    ("배스킨", "Baskin Robbins"),
    ("맥도날드", "McDonald's"),
    ("버거킹", "Burger King"),
    ("맘스터치", "Mom's Touch"),
    ("서브웨이", "Subway"),
    ("교보문고", "Kyobo Book Centre"),
    ("무인양품", "MUJI"),
    ("이케아", "IKEA"),
    ("유니클로", "Uniqlo"),
]

# Short names that also turn up inside other shops' names: they only count at the start of a word.
_WORD_START = {"컬리", "씨유"}
_PHARMACY = "약국"

_COMPANY = re.compile(r"\(주\)|㈜|주식회사|\(유\)|유한회사")
_CU = re.compile(r"(^|[\s_])cu([\s_]|$)", re.I)


def _has(low, needle):
    if needle in _WORD_START:
        return re.search(r"(^|[\s_()\[\]/·,-])" + re.escape(needle), low) is not None
    return needle in low


def display_store(raw):
    """English chain name when the shop is a known chain, otherwise the printed name, tidied."""
    text = (raw or "").strip()
    if not text:
        return "Unknown store"
    low = text.lower()
    cleaned = _COMPANY.sub("", text).replace("_", " ")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if _PHARMACY in low:
        # Pharmacies are separate shops, not one chain: each keeps its own name.
        return f"Pharmacy · {cleaned}" if cleaned and cleaned != _PHARMACY else "Pharmacy"
    for needle, name in CHAINS:
        if _has(low, needle):
            return name
    if _CU.search(low):
        return "CU"
    return cleaned or text
