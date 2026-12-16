"""One-off art fix: cut a doorway in the pantry partition of the AI room picture.

usage: python3 tools/cut_pantry_door.py assets/source/room-ai.webp assets/source/room-ai-door.png
"""
import sys
from PIL import Image, ImageDraw

X0, X1 = 1084, 1109   # partition wall columns (source px)
Y0, Y1 = 735, 899     # doorway: lower ~2 tiles, down to the floor edge

im = Image.open(sys.argv[1]).convert("RGB")
w = X1 - X0
# patch the wall with the terrazzo floor right next to it
im.paste(im.crop((X1, Y0, X1 + w, Y1)), (X0, Y0))
# cap the cut wall end so it reads as a door frame, not a glitch
d = ImageDraw.Draw(im)
d.rectangle((X0, Y0 - 4, X1 - 1, Y0 - 1), fill=(46, 36, 44))
im.save(sys.argv[2])
print("ok ->", sys.argv[2])
