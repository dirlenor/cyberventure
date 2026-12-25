"""Small pixel icons drawn from text grids -> assets/ui/icons/. usage: python3 tools/build_pixel_icons.py"""
from PIL import Image
INK = {"#": "#3a2530", "w": "#fff8ee", "c": "#ecd5c4", "p": "#f2668b", "t": "#1d857b", "y": "#f5c542", "b": "#b97a5a", "g": "#cfc0b6", "k": "#f48aa5", "s": "#b7d8e3"}
ICONS = {
    "submitted": """
..############..
..#wwwwwwwwww#..
..#wwwwwwwwtw#..
..#wwwwwwwttw#..
..#wtwwwwttww#..
..#wttwwttwww#..
###wwttttwwww###
#p##wwttwwww##p#
#pp##wwwwww##pp#
#ppp########ppp#
#pppppppppppppp#
#pppppppppppppp#
#pppppppppppppp#
################""",
    "chat": """
................
..############..
.#tttttttttttt#.
#tttttttttttttt#
#tttttttttttttt#
#ttwwttwwttwwtt#
#ttwwttwwttwwtt#
#tttttttttttttt#
#tttttttttttttt#
.#tttttttttttt#.
..####tt######..
.....#tt#.......
.....#t#........
.....##.........
................
................""",
    "phone": """
..##........##..
.#kk#......#kk#.
.#kkk######kkk#.
.#kkkkkkkkkkkk#.
.#kk########kk#.
.#k#wwwwwwww#k#.
.#k#wwwwwwww#k#.
.#k#sttttsss#k#.
.#k#sttttsss#k#.
.#k#stssssss#k#.
.#k#sssswwws#k#.
.#k#sssswwws#k#.
.#k#ssssssws#k#.
.#k#sttttsss#k#.
.#k#stssssss#k#.
.#k#ssssssss#k#.
.#kk########kk#.
.#kkkkk##kkkkk#.
.#kkkkkkkkkkkk#.
..############..""",
    "walk": """
.........###....
........#ttt#...
........#ttt#...
..###...#ttt#...
.#ttt#..#ttt#...
.#ttt#..#ttt#...
.#ttt#...#t#....
.#ttt#...###....
.#ttt#..#ttt#...
..#t#...#ttt#...
..###....###....
.#ttt#..........
.#ttt#..........
..###...........""",
    "door": """
..############..
..#bbbbbbbbbb#..
..#byyyyyyyyb#..
..#byywwwwyyb#..
..#byywwwwyyb#..
..#byywwwwyyb#..
..#byyyyyyyyb#..
..#byyyyyyppb#..
..#byyyyyyppb#..
..#byyyyyyyyb#..
..#byyyyyyyyb#..
..#byyyyyyyyb#..
..#byyyyyyyyb#..
################""",
    "report": """
.....######.....
.#####gggg#####.
.#bb##gggg##bb#.
.#b##########b#.
.#bwwwwwwwwwwb#.
.#bwwwwwwwttwb#.
.#bwwwwwwwttwb#.
.#bwwwwyywttwb#.
.#bwwwwyywttwb#.
.#bwppwyywttwb#.
.#bwppwyywttwb#.
.#bwppwyywttwb#.
.#bbbbbbbbbbbb#.
.##############.""",
}
for name, grid in ICONS.items():
    rows = grid.strip("\n").split("\n")
    assert len({len(r) for r in rows}) == 1, name
    im = Image.new("RGBA", (len(rows[0]), len(rows)))
    for y, r in enumerate(rows):
        for x, ch in enumerate(r):
            if ch != ".":
                im.putpixel((x, y), tuple(int(INK[ch][i:i + 2], 16) for i in (1, 3, 5)) + (255,))
    if name == "chat":
        im = im.resize((96, 96), Image.NEAREST)  # the size of the other icons in the top tray
    im.save(f"assets/ui/icons/{name}.png")
    print("ok ->", name, im.size)
