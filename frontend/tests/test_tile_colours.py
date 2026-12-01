"""The timetable tiles' solid colours keep text readable (WCAG 4.5:1) in both themes, read from style.css."""
import os
import re

CSS = open(os.path.join(os.path.dirname(__file__), "..", "static", "style.css"), encoding="utf-8").read()
WHITE = (255, 255, 255)


def _rgb(h):
    h = h.lstrip("#")
    h = "".join(c * 2 for c in h) if len(h) == 3 else h
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _lum(rgb):
    lin = [(c / 255) / 12.92 if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def _contrast(a, b):
    hi, lo = sorted((_lum(a), _lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def _mix(a, b, t):
    return tuple(round(a[i] * (1 - t) + b[i] * t) for i in range(3))


def _tokens(block):
    return dict(re.findall(r"--((?:t|x)(?:\d|-bad)):\s*(#[0-9a-fA-F]{3,6})", block))


def _themes():
    light = _tokens(CSS[CSS.index(":root{"):CSS.index("html[data-theme=dark]{")])
    dark = {**light, **_tokens(CSS[CSS.index("html[data-theme=dark]{"):][:4000])}
    return {"light": light, "dark": dark}


def test_every_tile_colour_has_readable_text_in_both_themes():
    for theme, tok in _themes().items():
        for k in [str(i) for i in range(6)] + ["-bad"]:
            fill = _rgb(tok[f"t{k}"])
            text = _rgb(tok.get(f"x{k}", "#fff"))
            spot = _mix(fill, WHITE, 0.07)                     # the soft highlight at its brightest
            room = _mix(fill, text, 0.85)                      # the room line is 85 % of the text colour
            worst = min(_contrast(text, fill), _contrast(text, spot), _contrast(room, fill))
            assert worst >= 4.5, f"{theme} tile {k}: contrast {worst:.2f}"


def test_tile_has_round_corners_no_border_and_a_soft_highlight():
    tile = re.search(r"\.class\.tile\{--fill[^}]*\}", CSS).group(0)
    assert "border:0" in tile and "border-radius:14px" in tile and "radial-gradient" in tile
