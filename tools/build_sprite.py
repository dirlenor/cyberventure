"""AI sprite sheet (4 rows x 6 frames) -> clean pixel-art sheet, 48x64 per frame.

usage: python3 tools/build_sprite.py assets/source/designer-ai.webp assets/sprites/designer.png
"""
import sys
import numpy as np
from PIL import Image

FW, FH, COLS, ROWS = 48, 64, 6, 4   # 48 wide: room for long hair and props
TARGET_H = 54      # character height in art pixels: every team member ends up the same size
COLORS = 32        # ponytail: global palette size, raise if details get lost
SHADOW_RGB = (145, 128, 148)  # colour of the shadow the AI drew under the feet


def runs(mask_sum):
    out, start = [], None
    for i, v in enumerate(mask_sum > 0):
        if v and start is None:
            start = i
        if not v and start is not None:
            out.append((start, i)); start = None
    if start is not None:
        out.append((start, len(mask_sum)))
    return out


def build(src, dst):
    im = Image.open(src).convert("RGBA")
    fg = np.array(im)[..., 3] > 128
    cols, rows = runs(fg.sum(0)), runs(fg.sum(1))
    assert len(cols) == COLS and len(rows) == ROWS, f"grid not 6x4: {len(cols)} cols, {len(rows)} rows"

    sheet = Image.new("RGBA", (FW * COLS, FH * ROWS))
    scale = max(y1 - y0 for y0, y1 in rows) / TARGET_H   # source px per art px
    cw, ch, pad = round(FW * scale), round(FH * scale), round(scale)
    for r, (y0, y1) in enumerate(rows):
        # isolate this row: a 64px-tall crop is taller than the row gap and would catch the row above
        band = Image.new("RGBA", im.size)
        band.paste(im.crop((0, y0, im.width, y1)), (0, y0))
        for c, (x0, x1) in enumerate(cols):
            cx = (x0 + x1) // 2
            # bottom-align on the row's ground line so feet never jump between frames
            box = (cx - cw // 2, y1 + pad - ch, cx - cw // 2 + cw, y1 + pad)
            frame = band.crop(box).resize((FW, FH), Image.NEAREST)  # sample, never blend: keeps the AI colours exact
            sheet.paste(frame, (c * FW, r * FH))

    a = np.array(sheet)
    alpha = a[..., 3] > 128
    # drop the AI's baked ground shadow (mauve blob under the feet): the game draws its own
    row_in_frame = np.arange(a.shape[0])[:, None] % FH
    rgb_f = a[..., :3].astype(int)
    alpha &= ~((np.abs(rgb_f - SHADOW_RGB).sum(2) < 70) & (row_in_frame >= FH - 8))
    # fill transparent pixels with an opaque colour so they don't steal palette slots
    rgb = a[..., :3].copy()
    rgb[~alpha] = rgb[alpha][0]
    rgb = Image.fromarray(rgb).quantize(COLORS, method=Image.Quantize.MEDIANCUT).convert("RGB")
    out = np.dstack([np.array(rgb), np.where(alpha, 255, 0).astype(np.uint8)])
    Image.fromarray(out).save(dst)

    # sanity: every frame has a character and nothing semi-transparent survived
    assert set(np.unique(out[..., 3])) <= {0, 255}
    for r in range(ROWS):
        for c in range(COLS):
            assert out[r * FH:(r + 1) * FH, c * FW:(c + 1) * FW, 3].any(), f"empty frame r{r} c{c}"
    print(f"ok -> {dst} ({FW * COLS}x{FH * ROWS}, frame {FW}x{FH}, scale {scale:.2f})")


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
