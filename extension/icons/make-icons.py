#!/usr/bin/env python3
"""Regenerate the toolbar icons.

Pure standard library, so the icons can be rebuilt without installing an image
toolchain. The mark is a price tag with a rupee sign: a filled rounded square,
a punched-out hole, and a ₹ drawn from strokes.

    python3 extension/icons/make-icons.py
"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
SIZES = (16, 32, 48, 128)

INK = (255, 255, 255, 255)
BG = (17, 94, 62, 255)  # a deep green, legible on light and dark toolbars
CLEAR = (0, 0, 0, 0)

SS = 4  # supersampling factor, for smooth edges at small sizes


def rounded_square(x: float, y: float, size: float, radius: float) -> bool:
    """Is (x, y) inside a rounded square of `size` starting at the origin?"""
    if not (0 <= x <= size and 0 <= y <= size):
        return False
    cx = min(max(x, radius), size - radius)
    cy = min(max(y, radius), size - radius)
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius**2


def in_stroke(px: float, py: float, ax: float, ay: float, bx: float, by: float, w: float) -> bool:
    """Distance from a point to a line segment, thresholded — i.e. a thick line."""
    dx, dy = bx - ax, by - ay
    length_sq = dx * dx + dy * dy
    t = 0.0 if length_sq == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length_sq))
    nx, ny = ax + t * dx, ay + t * dy
    return (px - nx) ** 2 + (py - ny) ** 2 <= (w / 2) ** 2


def sample(x: float, y: float, size: int) -> tuple[int, int, int, int]:
    """Colour of one point, in a coordinate space of `size` units square."""
    u = size / 128.0  # everything below is described at 128px and scaled

    if not rounded_square(x, y, size, 26 * u):
        return CLEAR

    # The rupee sign: two horizontal bars, a stem, and the diagonal leg.
    strokes = [
        (38, 34, 92, 34),   # top bar
        (38, 56, 92, 56),   # second bar
        (44, 34, 44, 102),  # stem
        (44, 66, 90, 102),  # the diagonal leg
    ]
    width = 11 * u
    for ax, ay, bx, by in strokes:
        if in_stroke(x, y, ax * u, ay * u, bx * u, by * u, width):
            return INK

    return BG


def render(size: int) -> bytes:
    rows = []
    for py in range(size):
        row = bytearray([0])  # PNG filter byte: none
        for px in range(size):
            r = g = b = a = 0
            for sy in range(SS):
                for sx in range(SS):
                    x = px + (sx + 0.5) / SS
                    y = py + (sy + 0.5) / SS
                    cr, cg, cb, ca = sample(x, y, size)
                    r += cr * ca
                    g += cg * ca
                    b += cb * ca
                    a += ca
            n = SS * SS
            if a == 0:
                row += bytes(4)
            else:
                row += bytes((round(r / a), round(g / a), round(b / a), round(a / n)))
        rows.append(bytes(row))
    return b"".join(rows)


def chunk(tag: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + tag
        + data
        + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def write_png(path: Path, size: int) -> None:
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(render(size), 9))
        + chunk(b"IEND", b"")
    )
    path.write_bytes(png)
    print(f"wrote {path.name} ({len(png)} bytes)")


if __name__ == "__main__":
    for size in SIZES:
        write_png(HERE / f"icon{size}.png", size)
