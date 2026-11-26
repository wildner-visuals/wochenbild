#!/usr/bin/env python3
"""Erzeugt die App-Icons (Sucher-Ecken mit rotem Punkt) ohne Zusatzpakete."""
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'icons'
BG, FG, DOT = (20, 22, 28), (255, 255, 255), (232, 62, 62)


def pixel(x, y):
    """x, y in 0..1"""
    dx, dy = min(x, 1 - x), min(y, 1 - y)  # Abstand zur nächsten Kante (gespiegelt)
    if (0.18 <= dx <= 0.40 and 0.18 <= dy <= 0.245) or (0.18 <= dy <= 0.40 and 0.18 <= dx <= 0.245):
        return FG
    if (x - 0.5) ** 2 + (y - 0.5) ** 2 <= 0.15 ** 2:
        return DOT
    return BG


def png(size):
    raw = b''.join(
        b'\x00' + bytes(v for i in range(size) for v in pixel((i + 0.5) / size, (j + 0.5) / size))
        for j in range(size))

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


OUT.mkdir(exist_ok=True)
for name, size in (('icon-192.png', 192), ('icon-512.png', 512), ('apple-touch-icon.png', 180)):
    (OUT / name).write_bytes(png(size))
