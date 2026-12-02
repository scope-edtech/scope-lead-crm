"""Draw the Scope CRM app icons (blue tile with a white tick) as PNG files.

Usage: python scripts/make-icons.py          -> public/icons/*.png
No third-party packages needed.
"""
import math
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'public' / 'icons'
BLUE = (31, 111, 235)
WHITE = (255, 255, 255)
# tick drawn in a 24x24 box (same as the in-app logo)
TICK = [(6.0, 12.5), (10.0, 16.5), (18.0, 7.5)]


def seg_dist(px, py, a, b):
    (ax, ay), (bx, by) = a, b
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def render(size, radius_frac, tick_scale):
    """radius_frac: corner radius as a share of size (0 = square). tick_scale: tick box as a share of size."""
    ss = 3  # supersampling per axis
    box = size * tick_scale
    off = (size - box) / 2
    k = box / 24.0
    pts = [(off + x * k, off + y * k) for x, y in TICK]
    half_w = 1.45 * k  # stroke width 2.9 in the 24-unit box
    r = radius_frac * size
    rows = []
    for y in range(size):
        row = bytearray([0])  # filter type 0
        for x in range(size):
            bg = tk = 0
            for sy in range(ss):
                for sx in range(ss):
                    px, py = x + (sx + .5) / ss, y + (sy + .5) / ss
                    # rounded-rectangle coverage
                    cx = min(max(px, r), size - r)
                    cy = min(max(py, r), size - r)
                    inside = r == 0 or math.hypot(px - cx, py - cy) <= r
                    if inside:
                        bg += 1
                        if min(seg_dist(px, py, pts[0], pts[1]), seg_dist(px, py, pts[1], pts[2])) <= half_w:
                            tk += 1
            n = ss * ss
            a = bg / n
            t = tk / bg if bg else 0
            col = [round(BLUE[i] * (1 - t) + WHITE[i] * t) for i in range(3)]
            row += bytes(col + [round(a * 255)])
        rows.append(bytes(row))
    raw = b''.join(rows)

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    jobs = {
        'icon-192.png': (192, .22, .78),
        'icon-512.png': (512, .22, .78),
        'maskable-512.png': (512, 0, .56),   # full bleed; tick inside the 80% safe zone
        'apple-touch-icon.png': (180, 0, .7),  # iOS rounds the corners itself
    }
    for name, (size, rad, scale) in jobs.items():
        (OUT / name).write_bytes(render(size, rad, scale))
        print('wrote', name)
