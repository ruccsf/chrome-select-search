"""生成插件图标（纯标准库，无第三方依赖）。

用法：python tools/make_icons.py
输出：icons/icon16.png、icon48.png、icon128.png
"""

import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")
BG = (79, 70, 229)      # 靛蓝
FG = (255, 255, 255)    # 白色放大镜


def in_rounded_rect(u, v, radius):
    if (radius < u < 1 - radius) or (radius < v < 1 - radius):
        return True
    cu = radius if u < radius else (1 - radius if u > 1 - radius else u)
    cv = radius if v < radius else (1 - radius if v > 1 - radius else v)
    return (u - cu) ** 2 + (v - cv) ** 2 <= radius * radius


def point_segment_distance(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    length_sq = dx * dx + dy * dy
    if length_sq == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length_sq))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def sample(u, v):
    """返回 (r, g, b, a)。"""
    if not in_rounded_rect(u, v, 0.22):
        return (0, 0, 0, 0)

    color = BG
    cx, cy, radius, width = 0.44, 0.44, 0.215, 0.062

    ring = abs(math.hypot(u - cx, v - cy) - radius)
    if ring <= width / 2:
        color = FG
    else:
        ax, ay = cx + radius * 0.707, cy + radius * 0.707
        if point_segment_distance(u, v, ax, ay, 0.80, 0.80) <= width / 2:
            color = FG

    return (color[0], color[1], color[2], 255)


def make_rows(size):
    ss = 4  # 每像素 4x4 超采样
    rows = []
    for py in range(size):
        row = bytearray()
        for px in range(size):
            sum_a = 0
            sum_ra = sum_ga = sum_ba = 0
            for sy in range(ss):
                for sx in range(ss):
                    u = (px + (sx + 0.5) / ss) / size
                    v = (py + (sy + 0.5) / ss) / size
                    r, g, b, a = sample(u, v)
                    sum_a += a
                    sum_ra += r * a
                    sum_ga += g * a
                    sum_ba += b * a
            if sum_a == 0:
                row.extend((0, 0, 0, 0))
            else:
                row.extend((
                    round(sum_ra / sum_a),
                    round(sum_ga / sum_a),
                    round(sum_ba / sum_a),
                    round(sum_a / (ss * ss)),
                ))
        rows.append(bytes(row))
    return rows


def write_png(path, size):
    rows = make_rows(size)
    raw = b"".join(b"\x00" + row for row in rows)

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data +
                struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


if __name__ == "__main__":
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in (16, 48, 128):
        target = os.path.join(OUT_DIR, f"icon{size}.png")
        write_png(target, size)
        print(f"generated {target}")
