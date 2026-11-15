#!/usr/bin/env python3
"""生成每页签的 PWA 图标到 public/pwa/tabs/。

源图 = src/pageIcons.ts 里各页签配的 page-icons/chr_*.png（赛马娘头像）。
输出（每个页签 3 张）：
  <tab>-192.png / <tab>-512.png        any 图标：头像居中裁方、满幅
  <tab>-maskable-512.png              maskable：边缘色底 + 头像缩进 80% 安全区
*.svg 图标的页签（如 customStory）跳过，manifest 回落默认 /pwa/icon-*.png。

新加页签 / 换头像后重跑：python scripts/gen-pwa-tab-icons.py
需要 Pillow。
"""
import re
import sys
from pathlib import Path
from PIL import Image, ImageStat

ROOT = Path(__file__).resolve().parent.parent
MAP_FILE = ROOT / "src" / "pageIcons.ts"
SRC_DIR = ROOT / "public" / "page-icons"
OUT_DIR = ROOT / "public" / "pwa" / "tabs"
S = 1024
SAFE = 0.80  # maskable 安全区占比

ENTRY_RE = re.compile(r'^\s*(\w+):\s*"([^"]+\.png)"', re.M)


def tab_icon_map() -> list[tuple[str, str]]:
    return ENTRY_RE.findall(MAP_FILE.read_text(encoding="utf-8"))


def edge_color(im: Image.Image) -> tuple[int, int, int]:
    """取四边 4px 条带平均色，作透明头像的衬底色。"""
    rgb = im.convert("RGB")
    w, h = rgb.size
    strips = [
        rgb.crop((0, 0, w, 4)),
        rgb.crop((0, h - 4, w, h)),
        rgb.crop((0, 0, 4, h)),
        rgb.crop((w - 4, 0, w, h)),
    ]
    means = [ImageStat.Stat(s).mean for s in strips]
    return tuple(int(sum(m[i] for m in means) / len(means)) for i in range(3))


def cover_square(im: Image.Image) -> Image.Image:
    """居中裁成正方形后放大到 S。"""
    w, h = im.size
    side = min(w, h)
    x, y = (w - side) // 2, (h - side) // 2
    return im.crop((x, y, x + side, y + side)).resize((S, S), Image.LANCZOS)


def flatten(im: Image.Image, bg: tuple[int, int, int]) -> Image.Image:
    out = Image.new("RGB", im.size, bg)
    out.paste(im, mask=im.split()[3] if im.mode == "RGBA" else None)
    return out


def make_icons(tab: str, src: Path) -> None:
    im = Image.open(src).convert("RGBA")
    bg = edge_color(im)

    any_sq = flatten(cover_square(im), bg)
    any_sq.resize((192, 192), Image.LANCZOS).save(OUT_DIR / f"{tab}-192.png", optimize=True)
    any_sq.resize((512, 512), Image.LANCZOS).save(OUT_DIR / f"{tab}-512.png", optimize=True)

    maskable = Image.new("RGB", (S, S), bg)
    inner = int(S * SAFE)
    # thumbnail 只缩不放大，这里要显式按比例放大到安全区
    av = cover_square(im)
    av = av.resize((inner, inner), Image.LANCZOS)
    maskable.paste(av, ((S - av.width) // 2, (S - av.height) // 2), av)
    maskable.resize((512, 512), Image.LANCZOS).save(OUT_DIR / f"{tab}-maskable-512.png", optimize=True)


def main() -> int:
    entries = tab_icon_map()
    if not entries:
        print("pageIcons.ts 里没解析到页签图标映射", file=sys.stderr)
        return 1
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ok = skip = 0
    for tab, fname in entries:
        src = SRC_DIR / fname
        if not src.exists():
            print(f"跳过 {tab}: 缺源图 {src}")
            skip += 1
            continue
        make_icons(tab, src)
        ok += 1
    print(f"完成：{ok} 个页签图标 → {OUT_DIR}（跳过 {skip} 个）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
