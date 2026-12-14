"""The home-screen icon.

draw()          the built-in icon, drawn when the image is built: a paper receipt with a green tick, on a sand tile.
from_picture()  your own picture instead (custom/icon.png), cut square and saved in the sizes phones ask for.

Everything of the built-in icon sits inside the middle 80% of the square, so Android can cut it into a circle
without losing anything. Keep that in mind for your own picture too.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

K = 2  # drawn large, then scaled down, which smooths every edge
SIZES = (("icon-512.png", 512), ("icon-192.png", 192), ("apple-touch-icon.png", 180), ("favicon.png", 64))

SAND = (222, 213, 197)        # the middle of the tile: a warm neutral
SAND_EDGE = (203, 192, 172)   # a little deeper toward the edges
SHADOW = (184, 172, 150)
PAPER = (253, 251, 246)
INK = (29, 27, 24)
FAINT = (190, 184, 172)
JADE = (11, 127, 107)


def box(d, x0, y0, x1, y1, fill, radius=0):
    d.rounded_rectangle((x0 * K, y0 * K, x1 * K, y1 * K), radius=radius * K, fill=fill)


def paper(d, left, top, right, bottom, fill, teeth=9, depth=26):
    """A slip of paper: rounded at the top, torn in a zigzag at the bottom."""
    box(d, left, top, right, top + 80, fill, radius=22)
    step = (right - left) / teeth
    points = [(left, top + 40), (right, top + 40), (right, bottom)]
    for n in range(teeth):
        points.append((right - step * (n + 0.5), bottom + depth))
        points.append((right - step * (n + 1), bottom))
    d.polygon([(x * K, y * K) for x, y in points], fill=fill)


def draw():
    size = 1024 * K
    glow = Image.radial_gradient("L").resize((size, size), Image.BICUBIC)
    img = Image.composite(Image.new("RGB", (size, size), SAND_EDGE), Image.new("RGB", (size, size), SAND), glow)
    d = ImageDraw.Draw(img)

    paper(d, 334, 232, 706, 772, SHADOW)          # its shadow, a little lower and to the right
    paper(d, 318, 212, 690, 752, PAPER)
    box(d, 372, 278, 548, 312, INK, radius=17)    # the shop's name
    for row, (name, price) in enumerate(((150, 56), (112, 44), (176, 56), (128, 44))):
        y = 372 + row * 62
        box(d, 372, y, 372 + name, y + 22, FAINT, radius=11)
        box(d, 636 - price, y, 636, y + 22, FAINT, radius=11)
    for x in range(372, 636, 30):                 # the line above the total
        box(d, x, 626, x + 16, 632, FAINT, radius=3)
    box(d, 372, 664, 462, 692, INK, radius=14)    # "total"
    box(d, 540, 664, 636, 692, INK, radius=14)

    # the tick: read and counted
    cx, cy, r = 690, 742, 104
    d.ellipse(((cx - r - 14) * K, (cy - r - 14) * K, (cx + r + 14) * K, (cy + r + 14) * K), fill=SAND)
    d.ellipse(((cx - r) * K, (cy - r) * K, (cx + r) * K, (cy + r) * K), fill=JADE)
    tick = [(cx - 46, cy + 2), (cx - 12, cy + 36), (cx + 48, cy - 32)]
    d.line([(x * K, y * K) for x, y in tick], fill=PAPER, width=24 * K, joint="curve")
    for x, y in (tick[0], tick[-1]):
        d.ellipse(((x - 12) * K, (y - 12) * K, (x + 12) * K, (y + 12) * K), fill=PAPER)
    return img


def save_all(base, target):
    out = Path(target)
    out.mkdir(parents=True, exist_ok=True)
    for name, size in SIZES:
        base.resize((size, size), Image.LANCZOS).save(out / name, "PNG", optimize=True)


def from_picture(source, target):
    """Your own picture as the icon: the middle square of it, on the sand tile wherever it is see-through."""
    with Image.open(source, formats=["PNG", "JPEG", "WEBP"]) as opened:
        if opened.width * opened.height > 40_000_000:
            raise ValueError("the picture is too large")
        picture = opened.convert("RGBA")
    side = min(picture.size)
    left, top = (picture.width - side) // 2, (picture.height - side) // 2
    picture = picture.crop((left, top, left + side, top + side)).resize((1024, 1024), Image.LANCZOS)
    tile = Image.new("RGBA", (1024, 1024), SAND + (255,))
    tile.alpha_composite(picture)
    save_all(tile.convert("RGB"), target)


if __name__ == "__main__":
    save_all(draw(), sys.argv[1] if len(sys.argv) > 1 else "web/icons")
