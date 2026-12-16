"""AI logo -> trimmed, resized PNG with a transparent background.

usage: python3 tools/build_logo.py assets/source/logo-ai.webp assets/ui/logo.png [WIDTH]
If the picture already has transparency it is kept as is; otherwise the white
background touching the edges is removed (flood fill), so white inside the logo stays.
"""
import sys
from PIL import Image, ImageFilter

src, dst = sys.argv[1], sys.argv[2]
width = int(sys.argv[3]) if len(sys.argv) > 3 else 720
im = Image.open(src).convert("RGBA")
w, h = im.size

if im.getextrema()[3][0] == 255:  # fully opaque: cut the white background out
    r, g, b = [c.point(lambda v: 255 if v > 232 else 0).load() for c in im.convert("RGB").split()]
    mask = Image.new("L", (w, h), 0)
    mp = mask.load()
    stack = [(x, y) for x in range(w) for y in (0, h - 1)] + [(x, y) for y in range(h) for x in (0, w - 1)]
    while stack:
        x, y = stack.pop()
        if 0 <= x < w and 0 <= y < h and not mp[x, y] and r[x, y] and g[x, y] and b[x, y]:
            mp[x, y] = 255
            stack += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    im.putalpha(Image.eval(mask.filter(ImageFilter.MaxFilter(3)), lambda v: 255 - v))  # eat the white fringe

im = im.crop(im.getchannel("A").getbbox())
# resize premultiplied so see-through pixels don't bleed dark edges
im = im.convert("RGBa").resize((width, round(im.height * width / im.width)), Image.LANCZOS).convert("RGBA")
im.save(dst)
print(f"ok -> {dst} {im.size}")
