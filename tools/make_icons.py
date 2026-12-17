#!/usr/bin/env python3
"""Erzeugt die App-Icons (Sucher-Ecken mit Auslöser auf Violett) ohne Zusatzpakete."""
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'icons'
OBEN, UNTEN = (112, 72, 214), (24, 18, 52)
FG, DOT = (255, 255, 255), (232, 62, 62)


def strich(px, py, ax, ay, bx, by, w):
    """Liegt der Punkt auf einem Strich mit runden Enden?"""
    t = max(0, min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
    return (px - ax - t * (bx - ax)) ** 2 + (py - ay - t * (by - ay)) ** 2 <= w * w


def pixel(x, y):
    """x, y in 0..1"""
    dx, dy = min(x, 1 - x), min(y, 1 - y)  # Abstand zur nächsten Kante (gespiegelt)
    if strich(dx, dy, .21, .21, .36, .21, .03) or strich(dx, dy, .21, .21, .21, .36, .03):
        return FG
    r = ((x - .5) ** 2 + (y - .5) ** 2) ** .5
    if r <= .115:
        return DOT
    if .145 <= r <= .18:
        return FG
    return tuple(round(a + (b - a) * (x * .3 + y * .7)) for a, b in zip(OBEN, UNTEN))


def glatt(i, j, size):
    """Mittelt 16 Punkte je Bildpunkt, damit die Kanten weich sind"""
    s = [pixel((i + a / 8) / size, (j + b / 8) / size) for a in (1, 3, 5, 7) for b in (1, 3, 5, 7)]
    return [sum(c) // 16 for c in zip(*s)]


def png(size):
    raw = b''.join(
        b'\x00' + bytes(v for i in range(size) for v in glatt(i, j, size))
        for j in range(size))

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


OUT.mkdir(exist_ok=True)
for name, size in (('icon-192.png', 192), ('icon-512.png', 512), ('apple-touch-icon.png', 180)):
    (OUT / name).write_bytes(png(size))
