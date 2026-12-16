"""AI icon sheet (4x3 grid on magenta) -> one trimmed square PNG per icon.

usage: python3 tools/build_icons.py assets/source/icons-ai.webp assets/ui/icons [SIZE]
"""
import sys, os
from PIL import Image, ImageFilter

NAMES = ["team", "tasks", "notes", "schedule", "fullscreen", "rename", "logout", "hide",
         "show", "mic", "mic-off", "share"]
src, out = sys.argv[1], sys.argv[2]
size = int(sys.argv[3]) if len(sys.argv) > 3 else 96
im = Image.open(src).convert("RGBA")
w, h = im.size

# magenta = background; widen the cut by one pixel to eat the pink fringe around the outline
r, g, b, _ = im.split()
bg = Image.eval(Image.merge("RGB", (r, g, b)).convert("RGB"), lambda v: v)  # placeholder for per-pixel test
px = im.load()
mask = Image.new("L", (w, h), 0); mp = mask.load()
for y in range(h):
    for x in range(w):
        R, G, B, _ = px[x, y]
        if min(R, B) - G > 90 and abs(R - B) < 90: mp[x, y] = 255
im.putalpha(Image.eval(mask.filter(ImageFilter.MaxFilter(3)), lambda v: 255 - v))

os.makedirs(out, exist_ok=True)
cw, ch = w / 4, h / 3
for i, name in enumerate(NAMES):
    cx, cy = i % 4, i // 4
    cell = im.crop((round(cx * cw), round(cy * ch), round((cx + 1) * cw), round((cy + 1) * ch)))
    cell = cell.crop(cell.getchannel("A").getbbox())
    side = max(cell.size)
    sq = Image.new("RGBA", (side, side)); sq.paste(cell, ((side - cell.width) // 2, (side - cell.height) // 2))
    sq.convert("RGBa").resize((size, size), Image.LANCZOS).convert("RGBA").save(f"{out}/{name}.png")
    print(name, cell.size)
