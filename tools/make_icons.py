"""Génère les icônes PNG de l'application (sans dépendance externe).

Usage : python tools/make_icons.py
"""
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(__file__), '..', 'icons')

BG = (13, 15, 30)
BG2 = (30, 34, 70)
BLUE = (63, 197, 240)
ORANGE = (255, 138, 76)
WHITE = (243, 240, 232)
BLACK = (28, 29, 38)


def write_png(path, size, pixels):
    raw = b''.join(b'\x00' + bytes(c for px in row for c in px) for row in pixels)

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xFFFFFFFF)

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


def inside_rounded(x, y, x0, y0, x1, y1, r):
    if x < x0 or x >= x1 or y < y0 or y >= y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def make(size, maskable, inner=None):
    s = size / 512
    pad = 0 if maskable else 0
    corner = 0 if maskable else 110 * s
    # zone de dessin (plus petite pour l'icône « maskable »)
    inner = inner or (0.72 if maskable else 1.0)
    off = (1 - inner) * 256 * s

    def m(v):
        return off + v * s * inner

    # touches du clavier : 5 blanches
    kb_top, kb_bot = m(330), m(440)
    whites = [(m(76 + i * 72), m(76 + (i + 1) * 72 - 6)) for i in range(5)]
    blacks = [(m(76 + 72 * k - 20), m(76 + 72 * k + 14)) for k in (1, 2, 4)]
    notes = [  # (x0, x1, y0, y1, couleur)
        (m(96), m(150), m(70), m(200), BLUE),
        (m(240), m(294), m(130), m(310), ORANGE),
        (m(312), m(366), m(40), m(150), BLUE),
        (m(168), m(222), m(220), m(312), BLUE),
    ]

    pixels = []
    for y in range(size):
        row = []
        for x in range(size):
            if not inside_rounded(x, y, pad, pad, size - pad, size - pad, corner):
                row.append((0, 0, 0, 0))
                continue
            t = y / size
            c = tuple(int(BG[i] + (BG2[i] - BG[i]) * t) for i in range(3))
            for x0, x1, y0, y1, col in notes:
                if inside_rounded(x, y, x0, y0, x1, y1, 12 * s * inner):
                    c = col
            if kb_top <= y < kb_bot:
                for x0, x1 in whites:
                    if inside_rounded(x, y, x0, kb_top, x1, kb_bot, 8 * s * inner):
                        c = WHITE
                if y < kb_top + (kb_bot - kb_top) * 0.6:
                    for x0, x1 in blacks:
                        if x0 <= x < x1:
                            c = BLACK
            row.append(c + (255,))
        pixels.append(row)
    return pixels


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    write_png(os.path.join(OUT, 'icon-192.png'), 192, make(192, False))
    write_png(os.path.join(OUT, 'icon-512.png'), 512, make(512, False))
    write_png(os.path.join(OUT, 'icon-maskable-512.png'), 512, make(512, True))
    # Appli Android : icône adaptative, dont le téléphone ne montre que le centre
    android = os.path.join(OUT, '..', 'android', 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi')
    if os.path.isdir(android):
        write_png(os.path.join(android, 'ic_launcher_foreground.png'), 432, make(432, True, 0.6))
    print('Icônes générées dans', os.path.abspath(OUT))
