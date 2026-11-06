#!/usr/bin/env python3
"""生成 PWA 图标（icon-192/512、icon-maskable-192/512、apple-touch-icon）。

用法: python3 scripts/gen-pwa-icons.py <输出目录> <文字> <背景色#hex> <glyph: cube|book>
例:   python3 scripts/gen-pwa-icons.py infinityfree_pwa/eh EH "#9d174d" book
需要 Pillow。
"""
import math
import sys
from PIL import Image, ImageDraw, ImageFont

S = 1024
# 候选字体按序取第一个存在的：Linux DejaVu → Windows 中文字体（雅黑/黑体）→ Windows Arial
import os as _os
FONT = next(
    (
        p
        for p in [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "C:/Windows/Fonts/msyhbd.ttc",
            "C:/Windows/Fonts/simhei.ttf",
            "C:/Windows/Fonts/arialbd.ttf",
        ]
        if _os.path.exists(p)
    ),
    "",
)


def cube(d, cx, cy, sc):
    r = 230 * sc
    pt = lambda a: (cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a)))
    p = [pt(-90), pt(-30), pt(30), pt(90), pt(150), pt(210)]
    c = (cx, cy)
    d.polygon([p[0], p[1], c, p[5]], fill=(255, 255, 255))
    d.polygon([p[5], c, p[3], p[4]], fill=(191, 219, 254))
    d.polygon([c, p[1], p[2], p[3]], fill=(147, 197, 253))
    w = max(2, int(10 * sc))
    for a, b in [(p[0], p[1]), (p[1], p[2]), (p[2], p[3]), (p[3], p[4]), (p[4], p[5]), (p[5], p[0]), (c, p[1]), (c, p[3]), (c, p[5])]:
        d.line([a, b], fill=(30, 64, 175), width=w)


def book(d, cx, cy, sc):
    # 打开的书：左右两页 + 书脊 + 几行字
    w, h = 250 * sc, 300 * sc
    sag = 34 * sc
    left = [(cx, cy - h / 2 + sag), (cx - w, cy - h / 2), (cx - w, cy + h / 2), (cx, cy + h / 2 + sag)]
    right = [(cx, cy - h / 2 + sag), (cx + w, cy - h / 2), (cx + w, cy + h / 2), (cx, cy + h / 2 + sag)]
    d.polygon(left, fill=(255, 255, 255))
    d.polygon(right, fill=(253, 230, 240))
    lw = max(2, int(10 * sc))
    d.line([left[0], left[3]], fill=(131, 24, 67), width=lw)
    for i in range(4):
        y = cy - h / 2 + 70 * sc + i * 55 * sc
        d.line([(cx - w + 40 * sc, y), (cx - 40 * sc, y + sag * 0.8)], fill=(244, 114, 182), width=max(2, int(14 * sc)))
        d.line([(cx + 40 * sc, y + sag * 0.8), (cx + w - 40 * sc, y)], fill=(244, 114, 182), width=max(2, int(14 * sc)))


def make(text, bg, glyph, maskable):
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if maskable:
        d.rectangle([0, 0, S, S], fill=bg)
        sc = 0.78
    else:
        d.rounded_rectangle([40, 40, S - 40, S - 40], radius=200, fill=bg)
        sc = 0.92
    cx, cy = S / 2, S / 2 - 90 * sc
    (cube if glyph == "cube" else book)(d, cx, cy, sc)
    f = ImageFont.truetype(FONT, int(190 * sc))
    bb = d.textbbox((0, 0), text, font=f)
    d.text((S / 2 - (bb[2] - bb[0]) / 2 - bb[0], cy + 250 * sc), text, font=f, fill=(255, 255, 255))
    return im


def main():
    out, text, color, glyph = sys.argv[1:5]
    bg = tuple(int(color.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)) + (255,)
    for maskable, name in [(False, "icon"), (True, "icon-maskable")]:
        im = make(text, bg, glyph, maskable)
        for sz in (192, 512):
            im.resize((sz, sz), Image.LANCZOS).save(f"{out}/{name}-{sz}.png", optimize=True)
    make(text, bg, glyph, True).convert("RGB").resize((180, 180), Image.LANCZOS).save(f"{out}/apple-touch-icon.png", optimize=True)


if __name__ == "__main__":
    main()
