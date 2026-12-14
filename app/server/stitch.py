"""Photo handling: several photos of one long receipt become a single tall image."""
import io

from PIL import Image, ImageDraw, ImageOps

MAX_PHOTOS = 6
MAX_BYTES = 25 * 1024 * 1024
SINGLE_MAX_SIDE = 2400
STITCH_WIDTH = 1800
STITCH_MAX_HEIGHT = 15000


class PhotoError(Exception):
    pass


# Phones send JPEG (the app converts every photo before sending), now and then PNG or WebP.
# Every other file type the library knows is refused unread: that is where its known flaws are.
PHOTO_TYPES = ("JPEG", "PNG", "WEBP")


# Phone cameras stop around 50 megapixels in normal use; a "photo" far beyond that is not one,
# and opening it would take hundreds of megabytes of the server's memory.
MAX_PIXELS = 64_000_000


def _open(data, side=SINGLE_MAX_SIDE):
    """The photo, upright, never needlessly larger than `side` pixels (it is shrunk exactly afterwards)."""
    try:
        img = Image.open(io.BytesIO(data), formats=PHOTO_TYPES)
        too_large = img.width * img.height > MAX_PIXELS
        if not too_large:
            img.draft("RGB", (side, side))  # a JPEG can be unpacked at half or quarter size straight away
            img = ImageOps.exif_transpose(img)
            return img.convert("RGB")
    except Exception as exc:  # Pillow raises many different errors for bad files
        raise PhotoError("That file isn't a photo this app can read.") from exc
    raise PhotoError("That photo is too large. Take it again with the phone's normal camera setting.")


def _jpeg(img, quality=88):
    out = io.BytesIO()
    img.save(out, "JPEG", quality=quality, optimize=True)
    return out.getvalue()


def join(blobs):
    """One JPEG from one or more photos, in the order given (top of the receipt first)."""
    if not blobs:
        raise PhotoError("Add at least one photo.")
    if len(blobs) > MAX_PHOTOS:
        raise PhotoError(f"Use at most {MAX_PHOTOS} photos for one receipt.")
    if len(blobs) == 1:
        img = _open(blobs[0])
        img.thumbnail((SINGLE_MAX_SIDE, SINGLE_MAX_SIDE), Image.LANCZOS)
        return _jpeg(img)
    # One photo at a time is opened in full and brought down to the sheet's width before the next,
    # so six big photos never sit in memory together.
    images = []
    for blob in blobs:
        img = _open(blob)
        if img.width > STITCH_WIDTH:
            img = img.resize((STITCH_WIDTH, max(1, round(img.height * STITCH_WIDTH / img.width))), Image.LANCZOS)
        images.append(img)
    width = min(i.width for i in images)
    scaled = [i if i.width == width else i.resize((width, max(1, round(i.height * width / i.width))), Image.LANCZOS)
              for i in images]
    height = sum(i.height for i in scaled)
    sheet = Image.new("RGB", (width, height), "white")
    y = 0
    for i in scaled:
        sheet.paste(i, (0, y))
        y += i.height
    if height > STITCH_MAX_HEIGHT:
        ratio = STITCH_MAX_HEIGHT / height
        sheet = sheet.resize((max(1, round(width * ratio)), STITCH_MAX_HEIGHT), Image.LANCZOS)
    return _jpeg(sheet)


def shrink(data, width):
    """A smaller copy of a stored photo, for showing in the app."""
    img = _open(data)
    if img.width > width:
        img = img.resize((width, max(1, round(img.height * width / img.width))), Image.LANCZOS)
    return _jpeg(img, quality=82)


def placeholder(width=600):
    """A drawn stand-in receipt, used only by the preview with sample data."""
    height = int(width * 1.9)
    img = Image.new("RGB", (width, height), (238, 238, 234))
    draw = ImageDraw.Draw(img)
    pad = width // 8
    draw.rectangle((pad, pad, width - pad, height - pad), fill=(255, 255, 255))
    y = pad * 2
    for n in range(16):
        line_w = (width - pad * 4) * (0.9 if n % 3 else 0.55)
        draw.rectangle((pad * 2, y, pad * 2 + line_w, y + 10), fill=(205, 205, 200))
        y += (height - pad * 4) // 17
    return _jpeg(img, quality=80)
