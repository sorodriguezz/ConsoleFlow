# Draws the shapes of the prompt: its ends, its joins, its signs and an icon for each piece. The terminal
# draws the ends and joins by itself with the graphics card; without it, and in the settings, these are used.
#   uv run --no-project --with 'fonttools[woff]' python scripts/symbols.py src/styles/symbols.woff2
import sys
from math import cos, pi, sin
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
UP, DOWN, W = 1020, -300, 600
MID, H = (UP + DOWN) / 2, (UP - DOWN) / 2

def turned(points, clockwise):
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(points, points[1:] + points[:1]))
    return points if (area < 0) == clockwise else points[::-1]
def draw(*full, holes=()):
    """What is full goes one way round and the holes the other, or they would be filled."""
    pen = TTGlyphPen(None)
    for points in [turned(list(p), True) for p in full] + [turned(list(p), False) for p in holes]:
        pen.moveTo(points[0]); [pen.lineTo(p) for p in points[1:]]; pen.closePath()
    return pen.glyph()
def round_(x, y, r, start=0, end=2, steps=32):
    return [(x + r * cos(pi * (start + (end - start) * i / steps)), y + r * sin(pi * (start + (end - start) * i / steps))) for i in range(steps + (end - start < 2))]
def bar(a, b, wide=52):
    (x, y), (z, w) = a, b; long = ((z - x) ** 2 + (w - y) ** 2) ** .5; dx, dy = (w - y) / long * wide / 2, (x - z) / long * wide / 2
    return [(x + dx, y + dy), (z + dx, w + dy), (z - dx, w - dy), (x - dx, y - dy)]
def path(*points, wide=52):
    return [bar(a, b, wide) for a, b in zip(points, points[1:])] + [round_(*p, wide / 2) for p in points]
def half(left):
    pen = TTGlyphPen(None); f = (lambda x: x) if left else (lambda x: W - x); k = 0.4142
    q = [((W, UP),), ((W - W * k, UP), (W * .293, MID + H * .707)), ((0, MID + H * k), (0, MID)), ((0, MID - H * k), (W * .293, MID - H * .707)), ((W - W * k, DOWN), (W, DOWN))]
    pts = [tuple((f(x), y) for x, y in seg) for seg in q]
    pen.moveTo(pts[0][0]); [pen.qCurveTo(*seg) for seg in pts[1:]]; pen.closePath(); return pen.glyph()

teeth = [bar((300 + 170 * cos(pi * i / 4), 360 + 170 * sin(pi * i / 4)), (300 + 262 * cos(pi * i / 4), 360 + 262 * sin(pi * i / 4)), 96) for i in range(8)]
top, left, right, low = (300, 640), (55, 500), (545, 500), (300, 360)
glyphs = {
    ".notdef": (None, draw()), "space": (0x20, draw()),
    "left": (0xE0B6, half(True)), "right": (0xE0B4, half(False)), "arrow": (0xE0B0, draw([(0, UP), (W, MID), (0, DOWN)])),
    "rise": (0xE0BA, draw([(0, DOWN), (W, UP), (W, DOWN)])), "fall": (0xE0BC, draw([(0, DOWN), (0, UP), (W, UP)])),
    "branch": (0xE725, draw(round_(170, 640, 88), round_(170, 80, 88), round_(430, 540, 88), *path((170, 560), (170, 160)), *path((430, 460), (425, 370), (360, 300), (170, 225)), holes=[round_(170, 640, 38), round_(170, 80, 38), round_(430, 540, 38)])),
    "folder": (0xF07B, draw([(40, 80), (560, 80), (560, 540), (300, 540), (245, 630), (40, 630)])),
    "user": (0xF007, draw(round_(300, 510, 135), round_(300, 60, 235, 0, 1))),
    "cube": (0xF1B2, draw([top, right, low, left], [(35, 455), (275, 318), (275, 45), (35, 182)], [(565, 455), (325, 318), (325, 45), (565, 182)])),
    "glass": (0xF252, draw(bar((80, 640), (520, 640), 70), bar((80, 70), (520, 70), 70), [(130, 560), (470, 560), (315, 355), (470, 150), (130, 150), (285, 355)])),
    "clock": (0xF017, draw(round_(300, 355, 265), *path((300, 500), (300, 345), (405, 285), wide=50), holes=[round_(300, 355, 208)])),
    "gear": (0xF013, draw(round_(300, 360, 205), *teeth, holes=[round_(300, 360, 88)])),
    "chevron": (0x276F, draw(*path((190, 610), (420, 355), (190, 100), wide=84))),
    "point": (0x279C, draw(bar((60, 355), (400, 355), 84), [(320, 590), (565, 355), (320, 120)])),
    "thin": (0x2192, draw(*path((60, 355), (530, 355), wide=62), *path((340, 545), (530, 355), (340, 165), wide=62))),
    "cross": (0x2715, draw(*path((120, 535), (480, 175), wide=78), *path((120, 175), (480, 535), wide=78))),
    "dot": (0x25CF, draw(round_(300, 355, 195))),
}
fb = FontBuilder(1000, isTTF=True); fb.setupGlyphOrder(list(glyphs)); fb.setupCharacterMap({code: name for name, (code, _) in glyphs.items() if code})
fb.setupGlyf({name: glyph for name, (_, glyph) in glyphs.items()}); fb.setupHorizontalMetrics({name: (W, 0) for name in glyphs}); fb.setupHorizontalHeader(ascent=UP, descent=DOWN)
fb.setupNameTable({"familyName": "ConsoleFlow Symbols", "styleName": "Regular"}); fb.setupOS2(sTypoAscender=UP, sTypoDescender=DOWN, usWinAscent=UP, usWinDescent=-DOWN); fb.setupPost()
fb.font.flavor = "woff2"; fb.save(sys.argv[1])
