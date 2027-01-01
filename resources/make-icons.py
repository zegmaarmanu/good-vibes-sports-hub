#!/usr/bin/env python3
"""Make every icon from the Good Vibes logo.

The full logo (resources/images/Good Vibes Logo.png) is too wide for small icons, so the
icons use its mark: the two bike wheels that form the OO, redrawn here with the logo's
lime-to-yellow gradient. Run from the repo root: python3 resources/make-icons.py
"""
import math
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / 'resources/images/Good Vibes Logo.png'
TOP, BOTTOM = (0x50, 0xFF, 0x00), (0xF0, 0xFF, 0x00)   # sampled from the logo
SS = 4                                                  # supersampling


def gradient(w, h):
    g = Image.new('RGB', (w, h))
    px = g.load()
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM))
        for x in range(w):
            px[x, y] = c
    return g


def mark(width, spokes=True):
    """The two wheels on transparent, `width` px wide (height = width / 1.77)."""
    W = width * SS
    R = W / (2 + 1.54)              # outer radius; centres 1.54 R apart, as in the logo
    H = int(math.ceil(2 * R))
    m = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(m)
    rim = max(R * 0.11, 1.6 * SS)   # thicker rim when small so it stays visible
    for cx in (R, W - R):
        cy = R
        d.ellipse((cx - R, cy - R, cx + R, cy + R), outline=255, width=int(rim))
        if spokes:
            hub = R * 0.13
            d.ellipse((cx - hub, cy - hub, cx + hub, cy + hub), fill=255)
            for i in range(18):
                a = math.pi * 2 * i / 18 + 0.09
                d.line((cx, cy, cx + math.cos(a) * (R - rim / 2), cy + math.sin(a) * (R - rim / 2)),
                       fill=255, width=max(1, int(R * 0.035)))
        else:
            hub = R * 0.22
            d.ellipse((cx - hub, cy - hub, cx + hub, cy + hub), fill=255)
    out = gradient(W, H).convert('RGBA')
    out.putalpha(m)
    return out.resize((width, max(1, round(H / SS))), Image.LANCZOS)


def on_canvas(size, mark_w, bg=None, radius=0, spokes=True):
    c = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    if bg:
        d = ImageDraw.Draw(c)
        d.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=bg)
    mk = mark(mark_w, spokes)
    c.alpha_composite(mk, ((size - mk.width) // 2, (size - mk.height) // 2))
    return c


def main():
    # Pebble launcher icon (menu icon), 25x25: black on transparent. The launcher tints it
    # itself (black on a plain row, white on the highlighted row), so colour would vanish.
    icon = on_canvas(25, 25, spokes=False)
    black = Image.new('RGBA', icon.size, (0, 0, 0, 255))
    black.putalpha(icon.split()[3].point(lambda a: 255 if a > 96 else 0))
    black.save(ROOT / 'resources/images/menu_icon.png')

    # Android adaptive icon: 108dp foreground, mark inside the 66dp safe circle; black background.
    res = ROOT / 'android/app/src/main/res'
    for dpi, scale in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
        s = round(108 * scale)
        (res / f'drawable-{dpi}').mkdir(exist_ok=True)
        on_canvas(s, round(57 * scale)).save(res / f'drawable-{dpi}/ic_launcher_foreground.png')
        # Legacy icon (API 24-25): 48dp black rounded square.
        s = round(48 * scale)
        (res / f'mipmap-{dpi}').mkdir(exist_ok=True)
        on_canvas(s, round(40 * scale), bg=(0, 0, 0, 255), radius=round(9 * scale)).save(res / f'mipmap-{dpi}/ic_launcher.png')
        on_canvas(s, round(36 * scale), bg=(0, 0, 0, 255), radius=s // 2).save(res / f'mipmap-{dpi}/ic_launcher_round.png')

    # Web: touch icon, favicon PNG, and the full logo for the header and login page.
    pub = ROOT / 'web/public'
    on_canvas(180, 150, bg=(0, 0, 0, 255)).save(pub / 'apple-touch-icon.png')
    on_canvas(32, 30, bg=(0, 0, 0, 255), radius=6, spokes=False).save(pub / 'favicon-32.png')
    on_canvas(512, 440, bg=(0, 0, 0, 255)).save(pub / 'icon-512.png')
    # The logo comes in two layers, so its green can follow the accent chosen on the site:
    # logo-ink.png is the black and white of the sticker with a hole where the green was,
    # logo-shape.png is the outline of the whole sticker. CSS puts the accent behind the ink
    # and cuts it to the shape (see .logo in app.css).
    logo = Image.open(LOGO).convert('RGBA')
    logo = logo.crop(logo.getbbox())
    logo = logo.resize((round(logo.width * 360 / logo.height), 360), Image.LANCZOS)
    r, g, b, a = logo.split()
    green = ImageChops.subtract(g, b)                    # 255 on the gradient, 0 on black and white
    rest = ImageChops.invert(green)
    # What is left is black and white; white is the only part with blue in it.
    px_b, px_r, px_a = b.load(), rest.load(), a.load()
    ink = Image.new('RGBA', logo.size)
    out = ink.load()
    for y in range(logo.height):
        for x in range(logo.width):
            k = px_r[x, y]
            v = 255 if px_a[x, y] < 128 else (min(255, round(px_b[x, y] * 255 / k)) if k else 0)
            out[x, y] = (v, v, v, k)
    ink.save(pub / 'logo-ink.png', optimize=True)
    black = Image.new('L', logo.size, 0)
    Image.merge('RGBA', (black, black, black, a)).save(pub / 'logo-shape.png', optimize=True)
    # The same two layers for the bar on top of the Android app (see Ui.logo), 176 px high (44dp at 4x).
    nodpi = res / 'drawable-nodpi'
    nodpi.mkdir(exist_ok=True)
    small = (round(logo.width * 176 / logo.height), 176)
    ink.resize(small, Image.LANCZOS).save(nodpi / 'logo_ink.png', optimize=True)
    Image.open(pub / 'logo-shape.png').resize(small, Image.LANCZOS).save(nodpi / 'logo_shape.png', optimize=True)

if __name__ == '__main__':
    main()
