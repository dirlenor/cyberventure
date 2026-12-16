"""AI furniture sheet -> one PNG per object in assets/furniture/, scaled to the room.

usage: python3 tools/build_furniture.py assets/source/furniture-ai.webp assets/furniture
       python3 tools/build_furniture.py assets/source/lead-furniture-ai.webp assets/furniture
"""
import os
import sys
import numpy as np
from PIL import Image

# ponytail: boxes measured once per sheet (connected pieces); a new sheet needs new boxes
OFFICE = {
    "desk_teal":    (36, 52, 304, 320),
    "desk_purple":  (324, 56, 584, 320),
    "desk_coral":   (604, 56, 864, 320),
    "desk_yellow":  (888, 56, 1148, 320),
    "quest_board":  (1180, 52, 1512, 312),
    "boba_bar":     (776, 360, 1172, 684),
    "sofa":         (1204, 376, 1500, 560),
    "coffee_table": (1204, 520, 1500, 716),
    "meeting_table": (52, 400, 468, 696),
    "whiteboard":   (488, 404, 752, 672),
    "plant_1":      (36, 840, 148, 964),
    "plant_2":      (180, 820, 288, 964),
    "plant_3":      (316, 788, 444, 964),
    "plant_4":      (460, 776, 604, 964),
    "bookshelf":    (644, 712, 968, 996),
    "lamp":         (1000, 724, 1148, 996),
    "rug":          (1152, 776, 1488, 996),
}
LEAD = {
    "lead_desk":      (32, 16, 736, 584),
    "talk_set":       (820, 44, 1476, 356),
    "beanbag":        (764, 388, 1040, 644),
    "record_cabinet": (1064, 384, 1496, 664),
    "fig_plant":      (536, 584, 752, 988),
    "display_shelf":  (44, 600, 512, 992),
    "lead_lamp":      (764, 660, 940, 996),
    "lead_rug":       (968, 708, 1496, 988),
}
# sheet file name -> (source px per room px, boxes). Scale keeps objects in proportion to
# a 54px-tall character: office desk ~67px wide, the lead's bigger desk ~115px.
SHEETS = {"furniture-ai": (4.0, OFFICE), "lead-furniture-ai": (6.0, LEAD)}
SPLIT_Y = 533          # sofa legs and the coffee-table plant overlap from here down
PLANT_X = (1290, 1410)  # ...and the plant sits in this column band


def piece(a, name, box):
    x0, y0, x1, y1 = box
    p = a[y0:y1, x0:x1].copy()
    ys, xs = np.mgrid[y0:y1, x0:x1]
    in_band = (xs >= PLANT_X[0]) & (xs < PLANT_X[1])
    if name == "sofa":
        p[(ys >= SPLIT_Y) & in_band, 3] = 0
    if name == "coffee_table":
        p[(ys < SPLIT_Y) | ((ys < 560) & ~in_band), 3] = 0
    return p


def build(src, out_dir):
    scale, boxes = SHEETS[os.path.basename(src).split(".")[0]]
    a = np.array(Image.open(src).convert("RGBA"))
    os.makedirs(out_dir, exist_ok=True)
    for name, box in boxes.items():
        p = Image.fromarray(piece(a, name, box))
        p = p.crop(p.getbbox())
        w, h = round(p.width / scale), round(p.height / scale)
        small = np.array(p.resize((w, h), Image.BOX))
        small[..., 3] = np.where(small[..., 3] > 128, 255, 0)  # hard pixel edges, no halo
        assert small[..., 3].any(), f"{name} came out empty"
        Image.fromarray(small).save(os.path.join(out_dir, f"{name}.png"))
        print(f"{name:14s} {w}x{h}")


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
