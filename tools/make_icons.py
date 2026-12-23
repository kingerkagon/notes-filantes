"""Génère l'icône de l'application, « la touche allumée » : gros plan du clavier,
la touche à jouer en orange (sans dépendance externe).

Usage : python tools/make_icons.py

Un seul dessin, décrit plus bas dans un carré de 512, donne :
- icons/icon-192.png et icon-512.png : coins arrondis, fond transparent ;
- icons/icon-maskable-512.png : carré plein, aussi à envoyer au Play Store et
  utilisé par l'iPhone, qui arrondissent les coins eux-mêmes ;
- les deux dessins vectoriels de l'icône Android (couleur et monochrome).
"""
import os
import struct
import zlib

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'icons')
RES = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res')

KEY = 512 / 3      # largeur d'une touche blanche
GAP = 5            # demi-largeur du trait entre deux touches
BLEED = 128        # débord d'Android : 72 dp visibles sur 108
LO, HI = -BLEED, 512 + BLEED

INK = '#0C0E15'
# Dégradés : haut, bas, début et fin. L'ivoire est assez teinté pour que le contour
# de l'icône ressorte sur le blanc du Play Store.
IVORY = ('#E9EDF5', '#C3CCDD', 0, 512)
LIT = ('#FFB03A', '#FF6A2B', 40, 512)
EBONY = '#2A2E3B'

# (x0, y0, x1, y1, rayon des coins du bas, couleur ou dégradé), de l'arrière vers l'avant
SHAPES = [
    (LO, LO, HI, HI, 0, INK),
    (LO, LO, KEY - GAP, HI, 0, IVORY),
    (KEY + GAP, LO, 2 * KEY - GAP, HI, 0, LIT),
    (2 * KEY + GAP, LO, HI, HI, 0, IVORY),
]
for edge in (KEY, 2 * KEY):
    SHAPES.append((edge - 54, LO, edge + 54, 312, 20, INK))
    SHAPES.append((edge - 40, LO, edge + 40, 282, 14, EBONY))


def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def color_at(fill, y):
    if isinstance(fill, str):
        return rgb(fill)
    top, bottom, y0, y1 = fill
    t = min(max((y - y0) / (y1 - y0), 0), 1)
    return tuple(a + (b - a) * t for a, b in zip(rgb(top), rgb(bottom)))


def inside(x, y, x0, y0, x1, y1, r_top, r_bottom):
    if not (x0 <= x < x1 and y0 <= y < y1):
        return False
    r = r_top if y < (y0 + y1) / 2 else r_bottom
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r_top), y1 - r_bottom)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def shape_at(x, y, corner):
    """Forme visible en ce point, ou None hors des coins arrondis."""
    if corner and not inside(x, y, 0, 0, 512, 512, corner, corner):
        return None
    return next(s for s in reversed(SHAPES) if inside(x, y, *s[:4], 0, s[4]))


def render(size, corner, n=4):
    """Pixels RGBA ; n × n points par pixel sur les bords, pour les lisser."""
    step = 512 / size
    offsets = [(i + 0.5) / n for i in range(n)]
    rows = []
    for py in range(size):
        row = []
        for px in range(size):
            corners = {shape_at((px + i) * step, (py + j) * step, corner)
                       for i in (0.01, 0.99) for j in (0.01, 0.99)}
            points = offsets if len(corners) > 1 else [0.5]
            found = [(shape_at((px + i) * step, (py + j) * step, corner), (py + j) * step)
                     for j in points for i in points]
            colors = [color_at(s[5], y) for s, y in found if s]
            if colors:
                row.append(tuple(round(sum(c) / len(colors)) for c in zip(*colors))
                           + (round(255 * len(colors) / len(found)),))
            else:
                row.append((0, 0, 0, 0))
        rows.append(row)
    return rows


def write_png(path, pixels):
    size = len(pixels)
    raw = b''.join(b'\x00' + bytes(c for px in row for c in px) for row in pixels)

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xFFFFFFFF)

    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n'
                + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(raw, 9))
                + chunk(b'IEND', b''))


def num(v):
    return f'{v + BLEED:.2f}'.rstrip('0').rstrip('.')


def rect_path(x0, y0, x1, y1, r):
    if not r:
        return f'M{num(x0)},{num(y0)}H{num(x1)}V{num(y1)}H{num(x0)}Z'
    return (f'M{num(x0)},{num(y0)}H{num(x1)}V{num(y1 - r)}a{r},{r} 0 0 1 -{r},{r}'
            f'H{num(x0 + r)}a{r},{r} 0 0 1 -{r},-{r}Z')


def vector(paths):
    return ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<!-- Généré par tools/make_icons.py : ne pas modifier à la main. -->\n'
            '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
            '    xmlns:aapt="http://schemas.android.com/aapt"\n'
            '    android:width="108dp" android:height="108dp"\n'
            f'    android:viewportWidth="{HI - LO}" android:viewportHeight="{HI - LO}">\n'
            + ''.join(paths) + '</vector>\n')


def color_paths():
    for x0, y0, x1, y1, r, fill in SHAPES:
        d = rect_path(x0, y0, x1, y1, r)
        if isinstance(fill, str):
            yield f'    <path android:pathData="{d}" android:fillColor="{fill}"/>\n'
            continue
        top, bottom, g0, g1 = fill
        yield (f'    <path android:pathData="{d}">\n'
               '        <aapt:attr name="android:fillColor">\n'
               f'            <gradient android:type="linear" android:startX="0" android:endX="0"\n'
               f'                android:startY="{num(g0)}" android:endY="{num(g1)}"\n'
               f'                android:startColor="{top}" android:endColor="{bottom}"/>\n'
               '        </aapt:attr>\n'
               '    </path>\n')


def mono_paths():
    """Icônes à thème : le téléphone choisit la couleur, seules les formes comptent."""
    top, a, b = 96, KEY, 2 * KEY
    for edge in (a, b):
        yield f'    <path android:pathData="{rect_path(edge - 46, top, edge + 46, 296, 14)}" android:fillColor="#FFFFFF"/>\n'
    left, right, low, r = a + 60, b - 60, 416, 14
    yield (f'    <path android:pathData="M{num(left)},{num(top)}H{num(right)}V{num(310)}H{num(b)}V{num(low - r)}'
           f'a{r},{r} 0 0 1 -{r},{r}H{num(a + r)}a{r},{r} 0 0 1 -{r},-{r}V{num(310)}H{num(left)}Z" '
           'android:fillColor="#FFFFFF"/>\n')


def write_text(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    write_png(os.path.join(OUT, 'icon-192.png'), render(192, 112))
    write_png(os.path.join(OUT, 'icon-512.png'), render(512, 112))
    write_png(os.path.join(OUT, 'icon-maskable-512.png'), render(512, 0))
    if os.path.isdir(RES):
        write_text(os.path.join(RES, 'drawable', 'ic_launcher_foreground.xml'), vector(color_paths()))
        write_text(os.path.join(RES, 'drawable', 'ic_launcher_monochrome.xml'), vector(mono_paths()))
    print('Icônes générées dans', os.path.abspath(OUT))
