"""AI room picture -> game background on a 32px tile grid.

usage: python3 tools/build_room.py SRC DST [TILES_WIDE TILES_TALL]
  office:    python3 tools/build_room.py assets/source/room-ai-door.png assets/rooms/office.png 20 12
  lead room: python3 tools/build_room.py assets/source/lead-room-ai.webp assets/rooms/lead.png 12 10
"""
import sys
from PIL import Image

TILE, COLORS = 32, 128
tw, th = (int(sys.argv[3]), int(sys.argv[4])) if len(sys.argv) > 4 else (20, 12)
W, H = tw * TILE, th * TILE

im = Image.open(sys.argv[1]).convert("RGB").resize((W, H), Image.BOX)
im.quantize(COLORS, method=Image.Quantize.MEDIANCUT).convert("RGB").save(sys.argv[2])
print(f"ok -> {sys.argv[2]} ({W}x{H})")
