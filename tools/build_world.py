"""Stitch rooms into one big map, joined by a corridor built from team-room art pieces.

usage: python3 tools/build_world.py assets/rooms/world.png

Every room has its door in the middle of its bottom wall, so rooms sit side by side
with their bottoms on row 12 and the corridor runs underneath all of them.
ponytail: room offsets are repeated in demo/walk.html (ROOMS); keep the two in step.
"""
import sys
from PIL import Image

T = 32
ROOMS = [  # (picture, tile x, tile y)
    ("assets/rooms/team.png", 0, 0),      # 20x12 design team studio
    ("assets/rooms/lead.png", 20, 2),     # 12x10 lead's room
    ("assets/rooms/meeting.png", 32, 2),  # 14x10 meeting room
    ("assets/rooms/assign.png", 0, 14),   # 20x10 assign room, across the corridor (door in its back wall)
]
CORRIDOR_ROW = 12  # rows 12-13 floor, row 14 front wall

rooms = [(Image.open(p).convert("RGB"), x, y) for p, x, y in ROOMS]
W = max(x * T + im.width for im, x, _ in rooms)
H = max(y * T + im.height for im, _, y in rooms)
world = Image.new("RGB", (W, H), (27, 23, 34))  # page background colour for the void
for im, x, y in rooms[:3]:
    world.paste(im, (x * T, y * T))

team = rooms[0][0]
# corridor floor: a furniture-free strip of the team room's wood floor, repeated sideways.
# starts 4px early to cover the dark outline every room picture has along its bottom edge,
# which would otherwise draw a black line across the doorways
EDGE = 4
floor = team.crop((140, 200, 396, 264 + EDGE))              # 256x68, plank rows run sideways
for x in range(0, W, floor.width):
    world.paste(floor, (x, CORRIDOR_ROW * T - EDGE))
# front wall along the bottom: the team room's own bottom wall (cap + face), repeated
wall = team.crop((20, 358, 250, 384))                       # 230x26, below the garden grass
for x in range(0, W, wall.width):
    world.paste(wall, (x, (CORRIDOR_ROW + 2) * T))  # sits right on the floor; the dark band below reads as the outline
# side walls at both corridor ends: the room's dark outer wall edge
side = team.crop((0, 260, 18, 330)).resize((18, 3 * T))
world.paste(side, (0, CORRIDOR_ROW * T))
world.paste(side.transpose(Image.FLIP_LEFT_RIGHT), (W - 18, CORRIDOR_ROW * T))
# rooms south of the corridor replace its front wall
for im, x, y in rooms[3:]:
    world.paste(im, (x * T, y * T))

world.save(sys.argv[1])
print(f"ok -> {sys.argv[1]} ({W}x{H}, {W // T}x{H // T} tiles)")
