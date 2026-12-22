"""Assign Room (20x10 tiles), built from the team room's art, with its door in the BACK wall
so it can sit across the corridor from the Design Studio.

usage: python3 tools/build_assign_room.py assets/rooms/assign.png   (then run build_world.py)
"""
import sys
from PIL import Image, ImageDraw

team = Image.open("assets/rooms/team.png").convert("RGB")
W, H = 640, 320
INK, CAP, JAMB = (43, 34, 48), (150, 122, 128), (246, 222, 206)
room = Image.new("RGB", (W, H), (27, 23, 34))
room.paste(team.crop((0, 0, W, 206)), (0, 0))        # back wall, windows, floor
for y in (206, 249):                                 # more floor, from the rows without lamps or pantry
    room.paste(team.crop((0, 150, W, 193)), (0, y))
room.paste(team.crop((0, 356, W, 384)), (0, H - 28))  # front wall...
room.paste(team.crop((184, 356, 260, 384)).resize((100, 28), Image.NEAREST), (258, H - 28))  # ...without its door

# lavender walls, so the room reads as its own place
px = room.load()
for y in range(H - 28):
    for x in range(W):
        if y > 102 and 27 < x < 613: continue
        r, g, b = px[x, y]
        if r > 215 and g > 170 and b > 150 and r > b + 12:
            px[x, y] = (int(r * .86), int(g * .88), min(255, int(b * 1.12)))

# the middle window becomes plain wall with an open doorway, lined up with the studio's door
room.paste(room.crop((584, 0, 590, 104)).resize((130, 104), Image.NEAREST), (264, 0))
room.paste(team.crop((140, 200, 212, 304)), (284, 0))
d = ImageDraw.Draw(room)
for x in (276, 356):
    d.rectangle((x, 0, x + 8, 104), fill=JAMB, outline=INK)
    d.rectangle((x, 0, x + 8, 12), fill=CAP, outline=INK)
room.save(sys.argv[1])
print(f"ok -> {sys.argv[1]} ({W}x{H})")
