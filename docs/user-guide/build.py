"""Build the printable Co-Study4Grid onboarding guide (A4 landscape).

Reads the raw screenshots + element boxes captured by capture/ (manifest.json),
crops them, and writes out/guide.html + out/img/*.webp. Every size inside a
sheet is expressed in cqw (1 % of the sheet width), so a sheet scales as one
block on screen and prints at exactly 297 x 210 mm.
"""
import json
import math
import os
import re
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "img"
OUT = ROOT / "out"
# GUIDE_MEDIA=print builds the PDF variant: JPEG images (Chrome embeds them as
# they are, where it re-encodes WebP losslessly) sized for 300 dpi at the size
# they print (GUIDE_DPI, 250 by default), beside the web variant's WebP images.
PRINT = os.environ.get("GUIDE_MEDIA", "web") == "print"
DPI = int(os.environ.get("GUIDE_DPI", "250"))
IMGDIR = "img_print" if PRINT else "img"
OUTIMG = OUT / IMGDIR
OUTIMG.mkdir(parents=True, exist_ok=True)
for old in OUTIMG.glob("*.jpg" if PRINT else "*.webp"):
    old.unlink()
M = json.loads((ROOT / "capture" / "manifest.json").read_text())
# the cover is the user's own screenshot (1x), not a captured shot
M["cover_user"] = {"file": "cover_user.png", "clip": {"x": 0, "y": 0, "width": 1844, "height": 872}, "marks": {}}

NNBSP, NBSP = "\u202f", "\u00a0"

# One layout, two text sets: every French string goes through tr(), which
# looks it up in i18n_en.EN when GUIDE_LANG=en (a missing key is reported
# in out/i18n_missing.json and left in French).
LANG = os.environ.get("GUIDE_LANG", "fr")
EN = {}
if LANG == "en":
    from i18n_en import EN
MISSING = []


def tr(s):
    if LANG == "fr":
        return s
    v = EN.get(s)
    if v is None:
        if s not in MISSING:
            MISSING.append(s)
        return s
    return v


def typo(s):
    """French spacing for text we write (never applied to markup attributes)."""
    if LANG != "fr":
        return s
    s = s.replace("\u00ab ", "\u00ab" + NBSP).replace(" \u00bb", NBSP + "\u00bb")
    return re.sub(r" ([:;!?%])(?=[\s<.,)]|$)", NNBSP + r"\1", s)


def fr(s):
    """Translate (when building the English guide), then apply the typography."""
    return typo(tr(s))


# Strings with quoted HTML attributes, kept out of the f-strings below
# (a backslash in an f-string expression needs Python 3.12).
_Q1 = fr('<b class="mk inline ph-a">1</b> un numéro = une étape, détaillée à la page indiquée. <b class="mk inline ph-c">A</b> une lettre sur une capture = une explication dans la colonne de droite. « À essayer » invite à manipuler, « Bon à savoir » évite les pièges.')
_Q2 = fr('<b class="mk inline ph-d">G</b> Double-clic sur un poste du graphe : son schéma s’ouvre sur l’onglet OVERFLOW, en écarts. À Mandarins, +588,8 MW arrivent d’Argoeuves et +591,6 MW de Fond Gosson.')
_Q3 = fr('Export vers la GB −600 MW · <b class="cg">89,2 %</b>')
_Q4 = fr('Couplage de Mandarins · <b class="cg">70 %</b>')
_Q5 = fr('MANDAL71PEUP5 ouverte · <b class="cw">90 %</b>')
_Q6 = fr('Export vers la GB −1 550 MW · <b class="cg">73,8 %</b>')
_Q7 = fr('Manœuvre à Warande · <b class="cr">138,6 %</b>')
_Q8 = fr('Export, piquage Tunnel · <b class="cg">84,8 %</b>')
_Q9 = fr('<b>Vert, tirets</b> : export ; <b style="color:#d9652e">orange</b> : import')


# --------------------------------------------------------------------------
# Images and annotated figures
# --------------------------------------------------------------------------
_made = {}


def print_px(wcqw):
    """Pixels an image printed wcqw wide (1 cqw = 2.97 mm) needs at DPI."""
    return math.ceil(wcqw * 2.97 / 25.4 * DPI)


def crop_img(shot, crop=None, maxw=2400, q=84, wcqw=None):
    clip = M[shot]["clip"]
    x, y, w, h = crop or (clip["x"], clip["y"], clip["width"], clip["height"])
    if PRINT and wcqw:
        maxw = min(maxw, print_px(wcqw))
    key = (shot, round(x), round(y), round(w), round(h), maxw)
    if key not in _made:
        im = Image.open(RAW / M[shot]["file"])
        s = im.width / clip["width"]
        c = im.crop((round((x - clip["x"]) * s), round((y - clip["y"]) * s),
                     round((x - clip["x"] + w) * s), round((y - clip["y"] + h) * s))).convert("RGB")
        if c.width > maxw:
            c = c.resize((maxw, round(c.height * maxw / c.width)), Image.LANCZOS)
        name = "{}_{}_{}_{}_{}_w{}".format(*key)
        if PRINT:
            c.save(OUTIMG / f"{name}.jpg", "JPEG", quality=88, subsampling=0, optimize=True)
            _made[key] = f"{IMGDIR}/{name}.jpg"
        else:
            c.save(OUTIMG / f"{name}.webp", "WEBP", quality=q, method=6)
            _made[key] = f"{IMGDIR}/{name}.webp"
    return _made[key], (x, y, w, h)


def mark_box(shot, mk):
    if "k" in mk:
        b = M[shot]["marks"].get(mk["k"])
        if b is None:
            print(f"  ! {shot}: no box for {mk['k']} (marker {mk.get('l', 'cursor')} skipped)")
            return None
        return b["x"], b["y"], b["width"], b["height"]
    if "box" in mk:
        return mk["box"]
    return (*mk["pt"], 0, 0)


AT = {"tl": ("l", "t"), "tr": ("r", "t"), "bl": ("l", "b"), "br": ("r", "b"),
      "c": ("c", "c"), "l": ("l", "c"), "r": ("r", "c"), "t": ("c", "t"), "b": ("c", "b")}


def anchor(box, at):
    x, y, w, h = box
    ax, ay = AT[at]
    return ({"l": x, "c": x + w / 2, "r": x + w}[ax], {"t": y, "c": y + h / 2, "b": y + h}[ay])


def pct(v, o, span):
    return (v - o) / span * 100


CURSOR = ('<svg viewBox="0 0 16 22" aria-hidden="true"><path d="M1.5 1.5 L1.5 17.5 L5.6 13.6 L8.4 20 L11 18.9 '
          'L8.3 12.6 L14 12.6 Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>')


def fig(shot, crop=None, x=0.0, y=0.0, w=30.0, marks=(), tag=None, cls="", big=False, ph=None):
    """Absolutely placed screenshot (cqw in its container) with markers.

    A mark either sits on the image ({"at": ..., "dx", "dy"}), or on a rail
    just outside it ({"rail": "top"|"left"|"right"|"bottom"}) with a leader
    line to its target, so it never hides what it points at. A mark with
    "cur" draws a mouse pointer ("click" or "dbl") on its target instead.
    """
    src, (cx, cy, cw, ch) = crop_img(shot, crop, wcqw=w)
    h = w * ch / cw
    phc = f" ph-{ph}" if ph else ""
    out = [f'<figure class="shot {cls}" style="left:{x:.2f}cqw;top:{y:.2f}cqw;'
           f'width:{w:.2f}cqw;height:{h:.2f}cqw"><img src="{src}" alt="">']
    lines, dots, badges, curs = [], [], [], []
    for mk in marks:
        box = mark_box(shot, mk)
        if box is None:
            continue
        if mk.get("cur"):
            px, py = anchor(box, mk.get("at", "c"))
            px += mk.get("dx", 0)
            py += mk.get("dy", 0)
            dbl = "<em>2×</em>" if mk["cur"] == "dbl" else ""
            curs.append(f'<i class="mcur" style="left:{pct(px, cx, cw):.2f}%;top:{pct(py, cy, ch):.2f}%">{CURSOR}{dbl}</i>')
            continue
        if mk.get("hl"):
            pad = mk.get("pad", 3)
            out.append(f'<i class="hl{phc}" style="left:{pct(box[0] - pad, cx, cw):.2f}%;top:{pct(box[1] - pad, cy, ch):.2f}%;'
                       f'width:{(box[2] + 2 * pad) / cw * 100:.2f}%;height:{(box[3] + 2 * pad) / ch * 100:.2f}%"></i>')
        rail = mk.get("rail")
        mph = f' ph-{mk["ph"]}' if mk.get("ph") else phc
        if rail:
            tx, ty = anchor(box, mk.get("at", "c"))
            ro = mk.get("ro", 1.6) / w * cw   # rail offset given in cqw
            px = {"top": mk.get("rx", tx), "bottom": mk.get("rx", tx), "left": cx - ro, "right": cx + cw + ro}[rail]
            py = {"top": cy - ro, "bottom": cy + ch + ro, "left": mk.get("ry", ty), "right": mk.get("ry", ty)}[rail]
            lines.append((px - cx, py - cy, tx - cx, ty - cy, mph))
            dots.append((tx, ty, mph))
        else:
            px, py = anchor(box, mk.get("at", "tl"))
            px += mk.get("dx", 0)
            py += mk.get("dy", 0)
        badges.append(f'<b class="mk{" big" if big else ""}{mph}" style="left:{pct(px, cx, cw):.2f}%;'
                      f'top:{pct(py, cy, ch):.2f}%">{mk["l"]}</b>')
    if lines:
        segs = "".join(f'<g class="{c.strip()}"><line class="u" x1="{a:.1f}" y1="{b:.1f}" x2="{x2:.1f}" y2="{y2:.1f}"/>'
                       f'<line x1="{a:.1f}" y1="{b:.1f}" x2="{x2:.1f}" y2="{y2:.1f}"/></g>' for a, b, x2, y2, c in lines)
        out.append(f'<svg class="lead" viewBox="0 0 {cw:.0f} {ch:.0f}" preserveAspectRatio="none">{segs}</svg>')
        out.extend(f'<i class="dot{c}" style="left:{pct(tx, cx, cw):.2f}%;top:{pct(ty, cy, ch):.2f}%"></i>'
                   for tx, ty, c in dots)
    out.extend(curs)
    out.extend(badges)
    if tag:
        out.append(f'<span class="tag{phc}">{fr(tag)}</span>')
    out.append("</figure>")
    return "".join(out), h


def plain_img(shot, crop, cls="", alt="", wcqw=None):
    src, _ = crop_img(shot, crop, wcqw=wcqw)
    return f'<img class="{cls}" src="{src}" alt="{alt}">'


def arrow(x, y, w, label=""):
    """A horizontal 'then' arrow between two figures (cqw in the container)."""
    lab = f"<span>{fr(label)}</span>" if label else ""
    return (f'<div class="farrow" style="left:{x:.2f}cqw;top:{y:.2f}cqw;width:{w:.2f}cqw">'
            f'<svg viewBox="0 0 40 12" preserveAspectRatio="none"><path d="M1 6 H33"/><path d="M30 1.5 L38 6 L30 10.5 Z"/></svg>{lab}</div>')


def note(x, y, w, html, cls="box info"):
    return f'<div class="{cls} pinned" style="left:{x:.2f}cqw;top:{y:.2f}cqw;width:{w:.2f}cqw">{html}</div>'


# --------------------------------------------------------------------------
# Pictograms quoted from the app (ActionTypeIcon, Glyph, SeverityIcon)
# --------------------------------------------------------------------------
DOT = '<circle cx="{}" cy="{}" r="1.15" fill="currentColor" stroke="none"/>'
TYPE_PATHS = {
    "disco": '<path d="M8 2 V14" stroke-dasharray="2.8 2.4"/>',
    "reco": '<path d="M8 2 V14"/>',
    "open": DOT.format(2, 8) + '<path d="M2 8 H5.6"/><path d="M5.6 8 L10 3.7"/><path d="M11.4 8 H14"/>' + DOT.format(14, 8),
    "close": DOT.format(2, 8) + '<path d="M2 8 H14"/>' + DOT.format(14, 8),
    "ls": '<path d="M8 2 V9.5"/><path d="M4.8 6.3 L8 9.5 L11.2 6.3"/><path d="M3 13.5 H13"/>',
    "rc": ('<circle cx="8" cy="5.4" r="2.3"/><path d="M8 1.1 V2.1 M3.7 5.4 H4.7 M11.3 5.4 H12.3 M4.9 2.3 L5.6 3 '
           'M11.1 2.3 L10.4 3 M5.5 10.5 L8 13.6 L10.5 10.5 M8 9 V13.4"/>'),
    "redispatch": ('<circle cx="8" cy="8" r="3"/><path d="M13 4.5 V8.5 M11.4 6.9 L13 8.5 L14.6 6.9 '
                   'M3 11.5 V7.5 M1.4 9.1 L3 7.5 L4.6 9.1"/>'),
    "pst": '<circle cx="8" cy="8" r="6"/><path d="M8 8 L11.6 5.2"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
}
GLYPH_PATHS = {
    "gauge": '<path d="M2.2 11.5 A5.8 5.8 0 0 1 13.8 11.5"/><path d="M8 11.5 L11.3 6.6"/><circle cx="8" cy="11.5" r="1.1" fill="currentColor" stroke="none"/>',
    "after": '<circle cx="1.9" cy="11.5" r="1.1" fill="currentColor" stroke="none"/><path d="M1.9 11.5 H5.2 L8 4.2 L10.8 11.5 H14.1"/><circle cx="14.1" cy="11.5" r="1.1" fill="currentColor" stroke="none"/>',
    "openEnd": '<circle cx="2.2" cy="8" r="1.1" fill="currentColor" stroke="none"/><path d="M2.2 8 H8.5"/><path d="M8.5 8 L12 4.6"/><path d="M13.8 8 H14.4"/>',
    "user": '<circle cx="8" cy="5.3" r="2.6"/><path d="M3 14 C3.4 10.6 12.6 10.6 13 14"/>',
    "model": '<rect x="4" y="4" width="8" height="8" rx="1.6"/><path d="M6.5 2 V4 M9.5 2 V4 M6.5 12 V14 M9.5 12 V14 M2 6.5 H4 M2 9.5 H4 M12 6.5 H14 M12 9.5 H14"/>',
    "pin": '<path d="M8 14.6 C6 12.4 3.6 9.6 3.6 6.6 A4.4 4.4 0 0 1 12.4 6.6 C12.4 9.6 10 12.4 8 14.6 Z"/><circle cx="8" cy="6.6" r="1.5"/>',
    "copy": '<rect x="5.5" y="5.5" width="8" height="8.5" rx="1.4"/><path d="M10.5 5.5 V3.4 A1.4 1.4 0 0 0 9.1 2 H3.4 A1.4 1.4 0 0 0 2 3.4 V9.1 A1.4 1.4 0 0 0 3.4 10.5 H5.5"/>',
    "star": '<path d="M8 1.9 L9.8 5.8 L14 6.2 L10.8 9 L11.8 13.2 L8 11 L4.2 13.2 L5.2 9 L2 6.2 L6.2 5.8 Z"/>',
    "cross": '<path d="M4 4 L12 12 M12 4 L4 12"/>',
    "warning": '<path d="M8 2 L14.5 13.5 H1.5 Z"/><path d="M8 6.4 V9.6"/><circle cx="8" cy="11.7" r="0.8" fill="currentColor" stroke="none"/>',
}
SEV_PATHS = {
    "ok": '<path d="M4.5 8.2 L7 10.5 L11.5 5.8"/>',
    "warn": '<path d="M8 4 L8 9"/><circle cx="8" cy="11.6" r=".95" fill="currentColor" stroke="none"/>',
    "ko": '<path d="M5 5 L11 11 M11 5 L5 11"/>',
}


def ticon(kind, cls="ticon"):
    return (f'<svg class="{cls}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" '
            f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{TYPE_PATHS[kind]}</svg>')


def glyph(kind, cls="glyph"):
    return (f'<svg class="{cls}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" '
            f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{GLYPH_PATHS[kind]}</svg>')


def sicon(kind, cls="sicon"):
    disc = ('<circle cx="8" cy="8" r="7" fill="currentColor" stroke="none"/>' if kind == "div"
            else '<circle cx="8" cy="8" r="7" fill="currentColor" fill-opacity=".18" stroke="none"/>')
    path = SEV_PATHS["ko"].replace("<path", '<path stroke="#fff"') if kind == "div" else SEV_PATHS[kind]
    return (f'<svg class="{cls} sv-{kind}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" '
            f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{disc}{path}</svg>')


# --------------------------------------------------------------------------
# Structure
# --------------------------------------------------------------------------
PHASES = {
    "a": ("Prendre en main une situation et son contexte", [1, 2, 3]),
    "b": ("Diagnostiquer", [4, 5]),
    "c": ("Proposer vos parades", [6, 7, 8]),
    "d": ("Solliciter l’assistance de l’IA", [9, 10, 11, 12]),
    "e": ("Décider", [13, 14]),
}
PHASE_OF = {n: p for p, (_, ns) in PHASES.items() for n in ns}
TEMPS = {9: "temps 1 · comprendre", 10: "temps 2 · comparer", 11: "temps 2 · comparer", 12: "temps 2 · comparer"}

STEPS = {
    1: ("Charger l’étude", "En-tête · bouton ⚙ (Settings)"),
    2: ("Lire le contexte de la situation", "Onglet « Context », ouvert au chargement"),
    3: ("Explorer le réseau en N", "Onglet « Network (N) »"),
    4: ("Déclencher la contingence", "Colonne de gauche · « Select Contingency »"),
    5: ("Analyser l’état N-1", "Onglet « Contingency (N-1) » et bandeau des surcharges"),
    6: ("Proposer une parade du catalogue", "Colonne de gauche · « 💡 Make a first guess » ou « + Manual Selection »"),
    7: ("Manœuvrer dans le poste", "Double-clic sur un poste · fenêtre du schéma unifilaire (SLD)"),
    8: ("Évaluer votre parade", "Onglet « Remedial action » et carte de l’action"),
    9: ("Comprendre la contrainte", "« 🔍 Analyze & Suggest » · onglet « Overflow Analysis & Actions »"),
    10: ("Comparer les suggestions à vos parades", "« 📊 Show prioritized actions » · « Suggested Actions » · épingles"),
    11: ("Lire les scores, régler les volumes", "Bouton « + Manual Selection », après l’analyse"),
    12: ("Combiner plusieurs parades", "Bouton « ++ Combine »"),
    13: ("Retenir ou rejeter", "Cartes d’action · « Selected Actions » et « Rejected Actions »"),
    14: ("Sauvegarder et reprendre", "En-tête · « 💾 Save Results » et « Reload Session »"),
}
N_STEPS = 14
PAGE = {n: n + 2 for n in range(1, 10)}
PAGE["9b"] = 12
PAGE.update({n: n + 3 for n in range(10, 15)})
ANNEX_PAGES = [18, 19, 20, 21]
N_PAGES = 21

# where each step lives on the overview screenshot (viewport CSS px); the
# first rectangle gets the "you are here" veil, the others an outline
ZONES = {
    1: [(1076, 6, 512, 54)],
    2: [(401, 72, 1199, 928)],
    3: [(401, 72, 1199, 928)],
    4: [(0, 66, 400, 84)],
    5: [(401, 72, 1199, 928), (0, 66, 400, 84)],
    6: [(131, 180, 132, 51), (26, 236, 334, 40)],
    7: [(412, 124, 483, 573)],
    8: [(401, 72, 1199, 928), (26, 315, 334, 190)],
    9: [(401, 72, 1199, 928)],
    10: [(0, 830, 400, 170)],
    11: [(131, 180, 132, 51)],
    12: [(265, 180, 95, 51)],
    13: [(26, 315, 334, 190), (0, 830, 400, 170)],
    14: [(1210, 14, 280, 44)],
}
TAB_OF = {2: "tabContext", 3: "tabN", 5: "tabN1", 8: "tabAction", 9: "tabOverflow"}


def thumbs(cur=None):
    out = ['<nav class="thumbs" aria-label="Étapes">']
    for n in range(1, N_STEPS + 1):
        out.append(f'<span class="th ph-{PHASE_OF[n]}{" cur" if n == cur else ""}">{n}</span>')
    out.append("</nav>")
    return "".join(out)


def minimap(n):
    src, _ = crop_img("s00_overview", None, maxw=640, q=80, wcqw=15.6)
    zones = list(ZONES[n])
    if n in TAB_OF:
        b = M["s00_overview"]["marks"][TAB_OF[n]]
        zones.append((b["x"], b["y"], b["width"], b["height"]))
    zs = "".join(f'<i class="{"veil" if i == 0 else "ring"}" style="left:{x / 16:.2f}%;top:{y / 10:.2f}%;'
                 f'width:{w / 16:.2f}%;height:{h / 10:.2f}%"></i>' for i, (x, y, w, h) in enumerate(zones))
    return (f'<div class="minimap"><div class="mm-img"><img src="{src}" alt="">{zs}</div>'
            f'<span>{fr("Vous êtes ici")}</span></div>')


def footer(pageno, prev=None, nxt=None):
    nav = ""
    if prev or nxt:
        nav = f'<span class="fnav">{typo(prev or "")}</span><span class="fnav">{typo(nxt or "")}</span>'
    return (f'<footer class="foot"><span>{fr("Co-Study4Grid · Guide de prise en main")}</span>{nav}'
            f'<span class="pno">{pageno}<em>/{N_PAGES}</em></span></footer>')


def step_nav(n, cont=False):
    def t(k):
        return tr(STEPS[k][0])
    if cont:
        return f"← {n}. {t(n)}", f"{n + 1}. {t(n + 1)} →"
    prev = f"← {n - 1}. {t(n - 1)}" if n > 1 else "← " + tr("Vue d’ensemble")
    if n == 9:
        nxt = tr("9 (suite). Lire le graphe de report") + " →"
    else:
        nxt = f"{n + 1}. {t(n + 1)} →" if n < N_STEPS else tr("Annexes") + " →"
    return prev, nxt


def callouts(items, ph):
    rows = "".join(f'<li><b class="mk inline ph-{ph}">{letter}</b><div><strong>{fr(label)}</strong> {fr(text)}</div></li>'
                   for letter, label, text in items)
    return f'<ol class="callouts">{rows}</ol>'


def box(kind, title, text, img=""):
    return f'<aside class="box {kind}">{img}<h4>{fr(title)}</h4><p>{fr(text)}</p></aside>'


def eyebrow(n, cont=False):
    ph = PHASE_OF[n]
    t = f" — {tr(TEMPS[n])}" if n in TEMPS else ""
    if LANG == "fr":
        num = f"Étape {n} (suite)" if cont else f"Étape {n} sur {N_STEPS}"
    else:
        num = f"Step {n} (continued)" if cont else f"Step {n} of {N_STEPS}"
    return f"{num} · {tr(PHASES[ph][0])}{t}"


def step_page(n, why, figs_html, notes_html, wide=False, band_top=None, cont=False, title=None, where=None, page=None):
    ph = PHASE_OF[n]
    t, w = STEPS[n]
    t, w = title or t, where or w
    notes_style = f' style="top:{15.4 + band_top:.2f}cqw"' if wide else ""
    prev, nxt = step_nav(n, cont)
    return f'''
<section class="page step ph-{ph}{" wide" if wide else ""}" id="etape-{n}{"-suite" if cont else ""}">
  <header class="shead">
    <div class="num">{n}</div>
    <div class="stitle">
      <p class="eyebrow">{typo(eyebrow(n, cont))}</p>
      <h2>{fr(t)}</h2>
      <p class="where"><span>{fr("Où ?")}</span> {fr(w)}</p>
      <p class="why"><span>{fr("Pourquoi ?")}</span> {fr(why)}</p>
    </div>
    {minimap(n)}
  </header>
  <div class="figs">{figs_html}</div>
  <div class="notes"{notes_style}>{notes_html}</div>
  {thumbs(n)}
  {footer(page or PAGE[n], prev, nxt)}
</section>'''


pages = []

# ---- 1. Cover -------------------------------------------------------------
cover_src, _ = crop_img("cover_user", (0, 0, 1844, 859), maxw=1844, q=90)
CW = 55.0
CH = CW * 859 / 1844
phase_items = "".join(
    f'<li class="ph-{p}"><b>{ns[0]}–{ns[-1]}</b>{fr(name)}</li>' for p, (name, ns) in PHASES.items())
pages.append(f'''
<section class="page cover" id="couverture">
  <div class="cover-text">
    <p class="kicker">{fr("Guide de prise en main")}</p>
    <h1>Co-Study4Grid</h1>
    <p class="lede">{fr("Analyser une contingence N-1 et construire la parade : votre expertise d’abord, puis l’assistance de l’IA, vue par vue.")}</p>
    <ul class="phase-list">{phase_items}</ul>
    <p class="howto">{fr("Commencez par la <b>vue d’ensemble</b> (page 2) : chaque numéro posé sur l’écran renvoie à la page qui détaille cette vue. Les onglets numérotés au bord des pages permettent de la retrouver d’un coup de pouce.")}</p>
    <p class="meta">{fr("Captures réalisées le 16 décembre 2026 (étape 12 : le 31) sur la version de développement (après la 0.9.0), réseau France 225/400 kV et situation réelle reconstituée du 1er juillet 2025 à 11 h (données ouvertes PyPSA-Eur, OpenStreetMap, Energy-Charts, ENTSO-E).")}</p>
  </div>
  <figure class="cover-art" style="top:{(70.71 - CH) / 2 - 2.2:.2f}cqw;width:{CW:.2f}cqw">
    <div class="cover-shot" style="height:{CH:.2f}cqw"><img src="{cover_src}" alt=""></div>
    <figcaption>{fr("L’onglet « Context » sur le cas suivi dans ce guide : situation du 1er juillet 2025 à 11 h, perte de la ligne ATTAQL72MANDA, surcharge de MANDAL71WARAN (105 %) et une première parade de l’expert déjà simulée.")}</figcaption>
  </figure>
  <div class="cover-band"></div>
</section>''')

# ---- 2. Overview ----------------------------------------------------------
OV = [
    dict(l="1", k="load", rail="top", ph="a"),
    dict(l="2", k="tabContext", rail="top", ph="a"),
    dict(l="3", k="tabN", rail="top", ph="a"),
    dict(l="4", k="summary", at="l", rail="left", ry=96, ph="b"),
    dict(l="5", k="tabN1", rail="top", ph="b"),
    dict(l="6", k="manual", at="c", rail="top", rx=150, ph="c"),
    dict(l="7", pt=(640, 600), at="c", ph="c"),
    dict(l="8", k="tabAction", rail="top", rx=1492, ph="c"),
    dict(l="9", k="tabOverflow", rail="top", ph="d"),
    dict(l="10", k="suggested", at="l", rail="left", ph="d"),
    dict(l="11", k="manual", at="c", rail="top", rx=232, ph="d"),
    dict(l="12", k="combine", at="c", rail="top", rx=318, ph="d"),
    dict(l="13", k="retained", at="l", rail="left", ry=400, ph="e"),
    dict(l="14", box=(1217, 20, 266, 32), at="c", rail="top", rx=1352, ph="e"),
]
ov_html, ov_h = fig("s00_overview", None, 2.9, 2.9, 61.0, OV, cls="ov", big=True)
bus = []
for p, (pname, ns) in PHASES.items():
    items = []
    for n in ns:
        if n in (9, 10) and p == "d":
            items.append(f'<li class="sub"><span>{typo(tr(TEMPS[n]).capitalize())}</span></li>')
        pg = f"p.{NBSP}{PAGE[n]}–{PAGE['9b']}" if n == 9 else f"p.{NBSP}{PAGE[n]}"
        items.append(f'<li><b class="node">{n}</b><span class="lbl">{fr(STEPS[n][0])}</span><span class="pg">{pg}</span></li>')
    bus.append(f'<div class="bus-sec ph-{p}"><p class="bus-ph">{fr(pname)}</p><ol>{"".join(items)}</ol></div>')

pages.append(f'''
<section class="page overview" id="vue-ensemble">
  <header class="ohead">
    <p class="eyebrow">{fr("Vue d’ensemble")}</p>
    <h2>{fr("L’écran en un coup d’œil")}</h2>
    <p class="why">{fr("Chaque numéro repère une vue par laquelle vous passerez pour résoudre une situation. Suivez-les dans l’ordre la première fois, puis revenez à la page indiquée dès qu’une vue vous pose question.")}</p>
  </header>
  <div class="figs">{ov_html}
    <div class="ov-notes" style="top:{2.9 + ov_h + 1.5:.2f}cqw">
      <aside class="box story"><h4>{fr("Le fil rouge de ce guide")}</h4><p>{fr("Réseau France 225/400 kV, situation réelle du 1er juillet 2025 à 11 h. On perd la ligne 400 kV <b>ATTAQL72MANDA</b> (Les Attaques – Mandarins, près de Calais) : <b>MANDAL71WARAN</b> (Mandarins – Warande) monte à 105,2 %. Vous proposez d’abord vos parades, dont une baisse de l’export vers la Grande-Bretagne, puis l’IA explique la contrainte et suggère des actions à comparer aux vôtres.")}</p></aside>
      <aside class="box legend-how"><h4>{fr("Lire les pages suivantes")}</h4><p>{_Q1}</p></aside>
    </div>
  </div>
  <div class="bus">
    <p class="bus-title">{fr("Le parcours de résolution")}</p>
    {"".join(bus)}
  </div>
  {thumbs()}
  {footer(2)}
</section>''')

S = {}
# the session folder the capture saved (latest one), quoted on step 14
_sess = sorted((ROOT.parents[1] / "sessions").glob("costudy4grid_session_*"))
SESSION_DIR = _sess[-1].name if _sess else "costudy4grid_session_relation_5674508-400_2026-12-16T11-41-13"

# ---- Step 1 — Load the study ----------------------------------------------
f1, h1 = fig("s01_boot", (0, 0, 800, 72), 0, 2.4, 52.0, [
    dict(l="A", k="path", at="c", rail="top", rx=520),
])
f2, h2 = fig("s01_boot", (800, 0, 800, 72), 0, 2.4 + h1 + 1.2, 52.0, [
    dict(l="B", k="picker", at="c", rail="bottom"),
    dict(l="C", k="notices", at="c", rail="bottom"),
    dict(l="D", k="load", at="c", rail="bottom"),
    dict(l="E", k="save", at="c", rail="bottom"),
    dict(l="F", k="reload", at="c", rail="bottom"),
    dict(l="G", k="theme", at="c", rail="bottom"),
    dict(l="H", k="settings", at="c", rail="bottom"),
])
top = 2.4 + h1 + 1.2 + h2 + 5.2
w3 = (50.0 - top) * 524 / 684
f3, h3 = fig("s01_settings_paths", (538, 158, 524, 684), 0, top, w3, [
    dict(l="I", k="tabs", at="l", dx=-8),
    dict(l="J", k="out", at="l", hl=True, dx=-10),
    dict(l="K", k="apply", at="l", dx=-10),
], tag="⚙ › Paths")
f4, h4 = fig("s01_settings_reco", (538, 100, 524, 700), w3 + 2.0, top, (50.0 - top) * 524 / 700, [
    dict(l="L", k="model", at="l", hl=True, dx=-14),
    dict(l="M", k="first", at="l", hl=True, dx=-10),
], tag="⚙ › Recommender")
S[1] = step_page(1, "tout commence par le réseau à étudier : ici une situation réelle reconstituée, avec son dictionnaire d’actions et sa disposition géographique.",
    f1 + f2 + f3 + f4,
    callouts([
        ("A", "Network Path", "chemin du fichier réseau (<i>.xiidm</i>) : ici la situation du 1er juillet 2025 à 11 h."),
        ("B", "📄", "ouvre un sélecteur de fichier."),
        ("C", "🔔 Notices", "messages sur l’étude chargée : dictionnaire d’actions, lignes surveillées, seuils."),
        ("D", "🔄 Load Study", "charge l’étude ; l’onglet « Context » s’ouvre."),
        ("E–F", "💾 Save Results · Reload Session", "sauvegarder puis reprendre une session (étape 14)."),
        ("G", "☾", "thème sombre ou clair."),
        ("H", "⚙ Settings", "trois volets : <i>Paths</i>, <i>Recommender</i>, <i>Configurations</i>."),
        ("I–J", "Paths", "réseau, dictionnaire d’actions, disposition (<i>layout</i>), dossier de sortie des sessions."),
        ("K", "Apply", "enregistre les réglages et charge l’étude."),
        ("L", "Recommender", "modèle de recommandation et nombre minimal d’actions proposées par famille."),
        ("M", "Require a first guess", "garde les recommandations verrouillées tant que vous n’avez pas proposé votre propre parade (étape 6)."),
    ], "a")
    + box("try", "À essayer", "Ouvrez ⚙ › <i>Configurations</i> : <b>Monitoring Factor</b> (0,95) fixe le seuil de surcharge à 95 % de la limite permanente.")
    + box("info", "Bon à savoir", "<i>Close</i> ou Échap annule les modifications. Avec une étude déjà chargée, <i>Apply</i> demande confirmation puis recharge."))

# ---- Step 2 — Context tab -------------------------------------------------
MAP = (401, 107, 1199, 893)
f1, h1 = fig("s02_context", MAP, 0, 0, 40.0, [
    dict(l="A", pt=(676, 150), at="c"),
    dict(l="B", k="paris", at="tr", dx=-30, dy=16),
    dict(l="C", k="lblTransfer", at="l", dx=-14, dy=-2),
    dict(l="D", k="gb", at="b", dy=12),
    dict(l="D", k="de", at="b", dy=12),
    dict(l="E", k="legend", at="tr", dx=-8, dy=12),
])
f2, h2 = fig("s02_legend", None, 41.8, 0, 13.4, [
    dict(l="F", k="selAll", at="l", dx=-6),
    dict(l="E", k="nuclear", at="r", dx=4),
    dict(l="G", k="level", at="r", dx=4),
    dict(l="I", k="net400", at="l", dx=-8, dy=8),
], tag="Légende, sites affichés")
f3, h3 = fig("s02_units_all", (600, 120, 820, 440), 0, h1 + 2.2, 31.0, [
    dict(l="H", pt=(928, 272), at="c", dx=-20, dy=-14),
], tag="Clic sur « Nuclear »")
f3b, h3b = fig("s02_tip_zone", None, 41.8, h2 + 2.8, 13.4, [], tag="Survol d’une région")
S[2] = step_page(2, "situer l’heure étudiée : production, consommation, échanges entre régions et avec les pays voisins.",
    f1 + f2 + f3 + f3b,
    callouts([
        ("A", "Situation", "date et heure, production et barre du mix, consommation, solde exportateur (2 700 MW)."),
        ("B", "Régions", "camembert = production par filière, surface proportionnelle au volume ; anneau violet pointillé = consommation."),
        ("C", "Transferts", "flèches bleues entre régions, valeur en MW."),
        ("D", "Frontières", "flèches en tirets, vertes à l’export, orange à l’import, MW par liaison ; l’étiquette donne le solde du pays : 3 100 MW exportés vers la Grande-Bretagne."),
        ("E", "Légende interactive", "la carte s’ouvre sur la vue d’ensemble. Clic sur une filière = afficher ses sites ; double-clic = n’afficher qu’elle."),
        ("F", "Select all · Unselect all", "toutes les filières, ou retour à la vue d’ensemble."),
        ("G", "Load ≥ N %", "curseur : ne garder que les sites les plus chargés (ici 2 sur 18 à 80 %)."),
        ("H", "Sites", "un anneau par site, un point par groupe, du jaune au rouge selon P/Pmax ; creux = à l’arrêt."),
        ("I", "Network · Consignations", "tracé du réseau 400 et 225 kV, ouvrages consignés."),
    ], "a")
    + box("try", "À essayer", "Survolez une région : production par filière, consommation et solde importateur ou exportateur (en encart). Cliquez « Nuclear » dans la légende, puis faites glisser le curseur de charge.")
    + box("info", "Bon à savoir", "Molette pour zoomer, double-clic pour recentrer. Après le déclenchement d’une contingence, la carte se cadre sur elle (étape 4)."))

# ---- Step 3 — Network (N) -------------------------------------------------
f1, h1 = fig("s03_network", (400, 64, 1200, 936), 0, 0, 62.0, [
    dict(l="A", k="label", at="tr", dx=4, dy=-6),
    dict(l="B", k="metric", at="l", dx=-12),
    dict(l="C", k="values", at="l", dx=-12),
    dict(l="D", k="unzoom", at="t", dy=-14),
    dict(l="E", k="inspect", at="t", dx=-40, dy=-14),
    dict(l="F", k="vl", at="r", dx=12),
    dict(l="G", k="legend", at="l", dx=-12),
    dict(l="H", k="kv", at="c", dx=-10, dy=-200),
    dict(l="I", k="detach", at="b", dy=6),
])
f2, h2 = fig("s03_network_loading", (990, 108, 560, 360), 1.2, 8.6, 20.0, [], tag="Loading %", cls="inset")
S[3] = step_page(3, "connaître l’état de référence, sans incident : transits et taux de charge.",
    f1 + f2,
    callouts([
        ("A", "Schéma du réseau", "400 kV en rouge, 225 kV en vert. Étiquette = transit en MW, flèche = sens."),
        ("B", "MW · Loading %", "transit actif ou taux de charge (% de la limite permanente, en encart)."),
        ("C", "Values", "masque ou affiche les valeurs ; les couleurs restent."),
        ("D", "+ · 🔍 Unzoom · -", "zoom ; <i>Unzoom</i> revient au réseau entier."),
        ("E", "🔍 Inspect...", "trouve un poste ou une ligne par son nom, zoome et le surligne."),
        ("F", "🏷 VL", "affiche ou masque le nom des postes."),
        ("G", "🗺️ Legend", "rappel des couleurs (annexe 1)."),
        ("H", "kV ▸", "filtre de tension, au bord droit."),
        ("I", "⧉", "détache l’onglet dans une autre fenêtre, pour un second écran."),
    ], "a")
    + box("try", "À essayer", "Molette pour zoomer, glisser pour se déplacer. Sur un poste : survol = son nom (noms masqués), clic = <i>Inspect</i>, double-clic ou clic sur son nom = schéma du poste (étape 7).")
    + box("info", "Bon à savoir", "Le zoom suit d’un onglet à l’autre entre <i>Network (N)</i>, <i>Contingency (N-1)</i> et <i>Remedial action</i> : on compare les états au même endroit."))

# ---- Step 4 — Trigger the contingency ------------------------------------
f1, h1 = fig("s04_picker", (0, 64, 401, 236), 0, 0, 25.0, [
    dict(l="A", k="input", at="r", dx=-26),
    dict(l="B", k="opt", at="r", dx=-12, hl=True, pad=1),
], tag="1. Chercher")
f2, h2 = fig("s04_picked", (0, 64, 401, 190), 0, h1 + 2.4, 25.0, [
    dict(l="C", k="input", at="r", dx=-40, dy=-8),
    dict(l="D", k="trigger", at="l", dx=-4),
], tag="2. Déclencher")
f3, h3 = fig("s04_context_contingency", (401, 64, 800, 843), 26.6, 0, 35.4, [
    dict(l="E", k="hl", at="tr", dx=14, dy=-10),
    dict(l="F", k="card", at="tr", dx=-10, dy=10),
    dict(l="G", k="n1tab", at="l", dx=10),
], tag="3. Résultat sur la carte")
S[4] = step_page(4, "simuler la perte d’un ouvrage pour faire apparaître les surcharges qu’elle provoque.",
    f1 + f2 + f3,
    callouts([
        ("A", "Search line/bus…", "tapez une partie du nom ou de l’identifiant ; la liste affiche « nom — identifiant »."),
        ("B", "Choisir", "ici ATTAQL72MANDA (Les Attaques – Mandarins, 400 kV). Plusieurs choix donnent une contingence N-k."),
        ("C", "Sélection", "chaque ouvrage devient une étiquette, ✕ pour le retirer."),
        ("D", "▶ Trigger", "lance le calcul de l’état N-1."),
        ("E", "Sur la carte", "la carte se cadre sur l’incident : contingence en jaune, surcharge en orange brique avec son taux (105 %), cerclées."),
        ("F", "Contingency · Overloads", "rappel de l’ouvrage perdu et des surcharges, bouton « Zoom to contingency »."),
        ("G", "Contingency (N-1)", "l’onglet clignote en orange brique : le schéma N-1 est prêt."),
    ], "b")
    + box("info", "Bon à savoir", "Pour changer de contingence, cliquez <i>Clear</i> dans le bandeau du haut ; une confirmation est demandée si une analyse existe déjà."))

# ---- Step 5 — N-1 tab -----------------------------------------------------
f1, h1 = fig("s05_n1", None, 0, 1.6, 57.0, [
    dict(l="A", k="clear", at="c", rail="top", rx=250),
    dict(l="B", k="overName", at="c", rail="top", rx=150),
    dict(l="C", k="bubble", at="c", rail="top", rx=381),
    dict(l="D", k="cont", at="c", dx=-8, dy=26),
    dict(l="E", k="lbl1874", at="t", dy=-14),
    dict(l="F", k="mode", at="r", rail="right", ry=178),
    dict(l="G", k="metric", at="r", rail="right", ry=112),
])
row = 1.6 + h1 + 2.0
f2, h2 = fig("s05_popover", (250, 92, 345, 126), 0, row, 23.0, [], tag="Détail « ? »")
f3, h3 = fig("s05_n1_loading", (600, 230, 520, 330), 24.6, row, 16.0, [], tag="Loading %")
f4, h4 = fig("s05_n1_impacts", (600, 230, 520, 330), 41.6, row, 16.0, [], tag="Impacts")
# The tooltip's first section (the overloaded line), wherever it opens.
_tip = M["s05_branch_tip"]["marks"]["tip"]
_TIP_CROP = (_tip["x"], _tip["y"], _tip["width"], 104)

S[5] = step_page(5, "comprendre la surcharge : où, de combien, et ce qui a changé par rapport à N.",
    f1 + f2 + f3 + f4,
    callouts([
        ("A", "Contingency", "nom de l’ouvrage perdu (clic = zoom) et <i>Clear</i>."),
        ("B", "Overloads", "MANDAL71WARAN à 105,2 %. Clic = zoom ; double-clic = exclure ou réintégrer la ligne dans les contraintes à résoudre."),
        ("C", "?", "lignes surveillées, surcharges déjà présentes en N, cases à cocher des surcharges N-1 à traiter."),
        ("D", "Halo jaune", "l’ouvrage perdu."),
        ("E", "Halo orange brique", "la ligne en surcharge : 1 874 MW."),
        ("F", "Flows · Impacts", "valeurs de l’état N-1, ou écart par rapport à N : orange = hausse, bleu = baisse."),
        ("G", "MW · Loading %", "transits ou taux de charge."),
    ], "b")
    + box("try with-img", "À essayer", "Survolez la ligne : transit et taux de charge à chaque extrémité, puis l’écart avec N (+678,8 MW, +38,6 points).",
          plain_img("s05_branch_tip", _TIP_CROP, "boximg", wcqw=12.4))
    + box("info", "Bon à savoir", "Une ligne est signalée en surcharge dès 95 % de sa limite permanente (facteur de surveillance réglable dans ⚙)."))

# ---- Step 6 — First guess from the catalogue ------------------------------
SB = (0, 72, 401, 505)
f1, h1 = fig("s06_side_before", SB, 0, 0, 19.0, [
    dict(l="A", k="guess", at="b", dy=10),
    dict(l="B", k="manual", at="t", dy=-4),
], tag="Avant toute parade")
f2, h2 = fig("s06_search", (0, 72, 401, 502), 21.5, 0, 19.0, [
    dict(l="C", k="input", at="r", dx=-12),
    dict(l="D", k="typeRing", at="b", dy=10),
    dict(l="E", k="manualId", at="r", dx=-18),
    dict(l="F", k="row", at="l", dx=-2),
    dict(cur="click", k="row", at="c", dx=40, dy=2),
], tag="Recherche « MANDA »")
f3, h3 = fig("s06_card", (0, 72, 401, 423), 43.0, 0, 19.0, [
    dict(l="G", k="card", at="tr", dx=-30, dy=-6),
    dict(l="H", k="sev", at="b", dy=12),
], tag="Votre parade")
f4, h4 = fig("s01_settings_reco", (560, 676, 465, 122), 0, h1 + 3.2, 28.0, [
    dict(l="I", k="first", at="l", dx=-2, dy=18),
], tag="⚙ › Recommender")
story = note(30.0, h1 + 3.2, 32.0, f'<h4>{fr("Le choix de l’expert")}</h4><p>{fr("Ouvrir <b>MANDAL71PEUP5</b>, une autre liaison 400 kV partant des Mandarins, pour soulager l’axe Warande – Mandarins : la surcharge est levée, mais de justesse : <b>90 %</b> sur ATTAQL61MANDA, carte orange.")}</p>', "box story")
S[6] = step_page(6, "votre expertise d’abord : proposez votre propre parade avant de regarder les recommandations.",
    f1 + f2 + f3 + f4 + story,
    callouts([
        ("A", "💡 Make a first guess", "ouvre le catalogue des actions ; affiché tant qu’aucune parade n’est sélectionnée ni suggérée."),
        ("B", "+ Manual Selection", "le même catalogue, à tout moment."),
        ("C", "Recherche", "par nom, identifiant ou description : « MANDA » liste les actions autour des Mandarins."),
        ("D", "Type d’action", "une famille à la fois (pictogrammes : annexe 1)."),
        ("E", "✨ Simulate manual ID", "simule une action par son identifiant exact."),
        ("F", "Clic sur une action", "elle est simulée sur l’état N-1 en quelques secondes."),
        ("G", "Selected Actions", "la carte rejoint vos parades, avec l’origine « Manual simulation (user) »."),
        ("H", "! orange", "surcharge levée de justesse (entre 90 et 95 %)."),
        ("I", "Require a first guess", "case de ⚙ › Recommender : les recommandations restent verrouillées tant que vous n’avez rien proposé."),
    ], "c")
    + box("info", "Bon à savoir", "Vos propositions servent de référence : l’outil signalera si l’IA retrouve la même action (étape 10)."))

# ---- Step 7 — SLD manoeuvre -------------------------------------------------
SLDBOX = (417, 126, 894, 675)
f1, h1 = fig("s07_hover", (760, 238, 440, 120), 0, 1.6, 22.0, [
    dict(l="A", k="tip", at="r", dx=8),
    dict(cur="dbl", k="disk", at="c", dx=-9, dy=-8),
], tag="1. Double-clic sur le poste")
f2, h2 = fig("s07_sld_n1", (417, 126, 894, 560), 0, 1.6 + h1 + 2.6, 35.0, [
    dict(l="B", k="title", at="l", rail="left", ry=141),
    dict(l="C", k="subN1", at="l", rail="left", ry=166),
    dict(l="D", k="halo", at="r", dx=14, dy=-30),
], tag="2. Le poste en N-1")
f3, h3 = fig("s07_sld_edit", (417, 480, 894, 321), 0, 1.6 + h1 + 2.6 + h2 + 2.6, 35.0, [
    dict(l="E", k="bk", at="r", dx=12),
    dict(cur="click", k="bk", at="c", dx=2, dy=2),
    dict(l="F", k="simulate", at="l", dx=-12),
], tag="3. Clic sur le disjoncteur")
f4, h4 = fig("s07_export_pop", None, 37.4, 1.6, 24.6, [
    dict(l="G", k="inj", at="l", dx=-2),
], tag="Poste des Mandarins : l’export")
f5, h5 = fig("s07_cards", None, 37.4, 1.6 + h4 + 3.4, 24.6, [
    dict(l="H", k="exportCard", at="tr", dx=-34, dy=-4),
    dict(l="H", k="card", at="tr", dx=-34, dy=-4),
], tag="4. Vos cartes")
S[7] = step_page(7, "construire une manœuvre qui n’est pas au catalogue, directement sur les organes du poste.",
    f1 + f2 + f3 + f4 + f5,
    callouts([
        ("A", "Survol d’un poste", "son nom s’affiche (noms masqués avec 🏷 VL). Double-clic, ou clic sur son nom : le schéma unifilaire s’ouvre."),
        ("B", "WARANDE 400kV", "nom du poste ; ⧉ copie son identifiant."),
        ("C", "N · N-1 · ACTION", "le poste dans chaque état ; <i>MW · Loading %</i> et <i>Flows · Impacts</i> en tête."),
        ("D", "Départ en surcharge", "halo orange brique ; chaque départ porte le nom du poste d’en face (ici MANDARINS 400kV = MANDAL71WARAN) ; un clic sur ce nom ouvre ce poste."),
        ("E", "Clic sur un disjoncteur", "prépare la manœuvre : pointillés magenta = ouverture ; valeurs grisées pendant l’aperçu."),
        ("F", "Edit topology", "liste des manœuvres préparées, <i>Reset</i>, puis <i>Simulate action</i>."),
        ("G", "Groupe, charge, échange", "clic sur son nom : éditeur de puissance. Ici, aux Mandarins, l’export vers la Grande-Bretagne passe de 1 550 à 950 MW, puis « Appliquer » et <i>Simulate action</i>."),
        ("H", "Vos cartes", "la manœuvre à Warande donne 138,6 % (rouge) ; l’export réduit de 600 MW, 89,2 % (vert). Le volume se règle aussi depuis la carte, puis « Re-simulate »."),
    ], "c")
    + box("info", "Bon à savoir", "On manœuvre dans les vues N-1, OVERFLOW et ACTION, jamais en N. Glissez l’en-tête vert pour déplacer la fenêtre, le coin pour l’agrandir ; ✕ la ferme."))

# ---- Step 8 — Evaluate the manoeuvre ----------------------------------------
f1, h1 = fig("s08_action", None, 0, 1.6, 55.0, [
    dict(l="A", k="tab", at="c", rail="top", rx=1440),
    dict(l="B", k="target", at="tr", dx=8, dy=-10),
    dict(l="C", k="cont", at="l", dx=-10, dy=-14),
    dict(l="D", pt=(700, 360), at="c", dx=-16, dy=16),
    dict(l="E", k="openEnd", at="r", rail="left", ry=505),
    dict(l="F", k="link", at="l", rail="left", ry=470),
    dict(cur="click", k="link", at="c", dx=8, dy=3),
    dict(l="G", k="chip", at="l", rail="left", ry=440),
    dict(l="H", k="mode", at="r", rail="right", ry=167),
    dict(l="I", k="origin", at="l", rail="left", ry=560),
])
row = 1.6 + h1 + 2.4
f2, h2 = fig("s08_action_impacts", (560, 150, 760, 560), 0, row, 18.0, [], tag="Impacts : écart avec N-1")
f3, h3 = fig("s08_zoom", (820, 220, 720, 360), 19.6, row, 26.0, [], tag="Après le clic sur ATTAQL61MANDA")
take = note(47.4, row, 14.6, f'<h4>{fr("À retenir")}</h4><p>{fr("Ouvrir la ligne surchargée déplace la contrainte : elle passe sur ATTAQL61MANDA. L’étape 9 montre pourquoi.")}</p>', "box story")
S[8] = step_page(8, "vérifier sur le réseau ce que fait votre manœuvre, et où part le flux.",
    f1 + f2 + f3 + take,
    callouts([
        ("A", "Remedial Action", "l’onglet porte l’étiquette de l’action affichée ; un clic sur une carte l’ouvre ici."),
        ("B", "Halo rose", "l’organe manœuvré : MANDAL71WARAN, ouverte côté Warande."),
        ("C", "Halo jaune", "la contingence."),
        ("D", "Nouvelle surcharge", "ATTAQL61MANDA à 138,6 %, halo orange brique."),
        ("E", "Carte ouverte", "taux max et lignes encore chargées ; « open one end · 19.9 MVAr » : ligne ouverte d’un seul côté, qui ne porte plus que son courant de charge."),
        ("F", "Nom souligné", "clic = zoom sur l’ouvrage dans cette vue (en bas)."),
        ("G", "Poste", "clic = zoom ; double-clic = schéma du poste après action."),
        ("H", "Flows · Impacts", "en <i>Impacts</i>, l’écart avec N-1 : le flux coupé repart vers le sud, en orange."),
        ("I", "Manual simulation (user)", "origine de l’action ; ⧉ copie son identifiant."),
    ], "c")
    + box("info", "Bon à savoir", "Comparez vos trois cartes : export réduit de 600 MW 89,2 %, ouverture de MANDAL71PEUP5 90 %, manœuvre à Warande 138,6 %."))

# ---- Step 9 — Analyze & the overflow graph --------------------------------
f1, h1 = fig("s09_before", (0, 630, 401, 190), 0, 1.6, 19.0, [
    dict(l="A", k="lines", at="r", dx=6),
    dict(l="B", k="model", at="r", dx=-18),
    dict(l="C", k="analyze", at="r", dx=-14),
], tag="Avant")
f2, h2 = fig("s09_running", (0, 664, 401, 58), 0, 1.6 + h1 + 2.6, 19.0, [
    dict(l="D", k="cancel", at="r", dx=-14),
], tag="Pendant")
f3, h3 = fig("s09_done", (0, 600, 401, 112), 0, 1.6 + h1 + h2 + 5.2, 19.0, [
    dict(l="E", k="show", at="r", dx=-14),
], tag="Après")
f4, h4 = fig("s09_geo", MAP, 20.6, 1.6, 41.4, [
    dict(l="F", k="geo", at="l", dx=-10),
    dict(l="G", pt=(905, 247), at="c", dy=-22),
    dict(l="H", pt=(912, 533), at="c", dx=26, dy=-4),
    dict(l="I", pt=(1083, 871), at="c", dx=26, dy=-4),
    dict(l="J", pt=(781, 225), at="c", dx=-22, dy=-8),
    dict(l="K", k="layers", at="tr", dx=-10, dy=12),
])
S[9] = step_page(9, "obtenir une visualisation d’où se reporteraient les flux des contraintes, pour identifier la zone d’influence et des leviers propices.",
    f1 + f2 + f3 + f4,
    callouts([
        ("A", "Additional lines…", "lignes saines à protéger : elles sont coupées avec la surcharge dans le calcul, pour éviter d’y reporter du flux."),
        ("B", "Model", "<i>Expert system</i> ; les modèles <i>Random</i> servent de comparaison."),
        ("C", "🔍 Analyze & Suggest", "calcule le graphe de report, puis cherche et simule des actions (ici en 3 s)."),
        ("D", "✕ Cancel", "interrompt l’analyse."),
        ("E", "📊 Show prioritized actions", "affiche les 15 actions trouvées (étape 10)."),
        ("F", "Geo · Hierarchical", "graphe posé sur la carte, ou vue hiérarchique (page suivante)."),
        ("G", "Ligne surchargée", "en noir sous halo, coupée pour le calcul : −1 855 MW."),
        ("H", "Orange", "le transit augmente : c’est par là que le flux se reporterait (+592, +598 MW…)."),
        ("I", "Bleu", "le transit diminue : chemin qui alimente ou évacue la surcharge."),
        ("J", "Épingles ★", "vos parades, déjà placées sur le graphe : 90 % et 139 %."),
        ("K", "Overflow layers", "couches : chemin contraint, boucles, nœuds-pivots…, seuil « Dim reports under », filtres d’épingles."),
    ], "d")
    + box("info", "Bon à savoir", "L’onglet s’ouvre de lui-même dès que le graphe est prêt. Il ne simule aucune parade : il révèle la structure du problème."))

# ---- Step 9 (continued) — how to read the overflow graph -------------------
SCHEMA = f'''<svg class="schema" viewBox="0 0 640 400" role="img" aria-label="{fr("Schéma du graphe de report")}">
  <defs>
    <marker id="ah-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="#2196f3"/></marker>
    <marker id="ah-o" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="#ff9800"/></marker>
    <marker id="ah-k" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="#17202b"/></marker>
  </defs>
  <!-- loops (orange) -->
  <path class="lp" d="M214 104 C 240 210, 300 236, 320 236" marker-end="url(#ah-o)"/>
  <path class="lp" d="M340 236 C 380 236, 420 200, 434 112" marker-end="url(#ah-o)"/>
  <path class="lp" d="M206 112 C 200 330, 270 360, 320 360" marker-end="url(#ah-o)"/>
  <path class="lp" d="M340 360 C 420 360, 450 300, 446 116" marker-end="url(#ah-o)"/>
  <!-- constrained path (blue) and the overload (black) -->
  <path class="cp" d="M72 96 H186" marker-end="url(#ah-b)"/>
  <path class="ov-halo" d="M232 96 H418"/>
  <path class="ov" d="M232 96 H414" marker-end="url(#ah-k)"/>
  <path class="cp" d="M470 96 H566" marker-end="url(#ah-b)"/>
  <!-- nodes -->
  <circle class="nprod" cx="56" cy="96" r="15"/>
  <path class="hub" d="M210 74 L232 96 L210 118 L188 96 Z"/>
  <path class="hub" d="M440 74 L462 96 L440 118 L418 96 Z"/>
  <circle class="ncons" cx="584" cy="96" r="15"/>
  <circle class="nloop" cx="330" cy="236" r="10"/>
  <circle class="nloop" cx="330" cy="360" r="10"/>
  <!-- cut mark on the overload -->
  <g class="cut" transform="translate(323 96)"><path d="M-9 -13 L9 13 M9 -13 L-9 13"/></g>
  <!-- labels -->
  <text class="t b" x="56" y="140" text-anchor="middle">{fr("Production")}</text>
  <text class="t" x="56" y="156" text-anchor="middle">{fr("(amont)")}</text>
  <text class="t b" x="210" y="58" text-anchor="middle">{fr("Warande")}</text>
  <text class="t s" x="210" y="40" text-anchor="middle">{fr("nœud-pivot amont")}</text>
  <text class="t b" x="440" y="58" text-anchor="middle">{fr("Mandarins")}</text>
  <text class="t s" x="440" y="40" text-anchor="middle">{fr("nœud-pivot aval")}</text>
  <text class="t b" x="584" y="140" text-anchor="middle">{fr("Conso., export")}</text>
  <text class="t" x="584" y="156" text-anchor="middle">{fr("(aval)")}</text>
  <text class="t k" x="323" y="80" text-anchor="middle">{fr("MANDAL71WARAN coupée")}</text>
  <text class="t k" x="323" y="128" text-anchor="middle">{fr("−1 855 MW (105 % → 0 %)")}</text>
  <text class="t o" x="330" y="262" text-anchor="middle">{fr("+532 MW par Les Attaques 225 kV")}</text>
  <text class="t o" x="330" y="386" text-anchor="middle">{fr("+598 MW par le sud (Argoeuves)")}</text>
  <text class="t bl" x="128" y="86" text-anchor="middle">{fr("chemin contraint")}</text>
  <text class="t bl" x="518" y="86" text-anchor="middle">{fr("chemin contraint")}</text>
  <text class="t o" x="118" y="300" text-anchor="middle">{fr("boucles :")}</text>
  <text class="t o" x="118" y="316" text-anchor="middle">{fr("le flux s’y reporte")}</text>
</svg>'''

geo, gh = fig("s09_geo", (640, 150, 820, 300), 0, 0, 31.6, [], tag="Vue Geo : les mêmes couleurs sur la carte", ph="d")
hier, hh = fig("s09_hier", (680, 340, 920, 440), 0, 0, 30.0, [
    dict(l="A", pt=(1493, 368), at="c", dx=-62, dy=-2),
    dict(l="B", pt=(1493, 520), at="c", dx=-16),
    dict(l="C", pt=(1493, 660), at="c", dx=-62, dy=-2),
    dict(l="D", pt=(1168, 537), at="c", dx=-44, dy=6),
    dict(l="E", pt=(997, 401), at="c", dx=-24),
    dict(l="F", pt=(1424, 401), at="c", dx=22, dy=10),
], ph="d")
ovcard, och = fig("s10_ovcard", (31, 860, 323, 95), 0, 0, 28.6, [], ph="d")
# The SLD overlay (captured with a 12 px margin), its top 430 px.
_c = M["s09_sld_overflow"]["clip"]
_SLD_CROP = (_c["x"] + 12, _c["y"] + 12, _c["width"] - 24, 430)
sldov, soh = fig("s09_sld_overflow", _SLD_CROP, 0, 0, 28.0, [
    dict(l="G", k="subOverflow", at="r", dx=14),
], ph="d")
how_rows = [
    ("disco", "Ouvrir une ligne du chemin contraint."),
    ("open", "Scinder un poste-pivot du chemin contraint (ouvrir un couplage) : 70 % ici, à Mandarins."),
    ("ls", "En aval : baisser une consommation ou un export (export vers la Grande-Bretagne : 73,8 %)."),
    ("rc", "En amont : écrêter une production renouvelable."),
    ("redispatch", "Redispatching : baisser en amont, monter en aval ou sur une boucle."),
    ("reco", "Sur une boucle : reconnecter une ligne ouverte."),
    ("close", "Sur une boucle : fusionner deux nœuds (fermer un couplage)."),
    ("pst", "Déphaseur : plus d’impédance sur le chemin contraint, moins sur une boucle."),
]
how_html = "".join(f'<li>{ticon(k)}<span>{fr(t)}</span></li>' for k, t in how_rows)
X = f'''
<div class="xcol x1">
  <h3>{fr("1. Ce qu’il représente")}</h3>
  <p>{fr("Une question : <b>si la ligne surchargée était coupée, par où passerait son flux ?</b> Chaque ligne porte son <b>report</b>, la variation de son transit en MW.")}</p>
  {SCHEMA}
  <ul class="xl">
    <li><i class="sw-b"></i><span>{fr("<b>Bleu</b> : le transit diminue. Avec la ligne surchargée, c’est le <b>chemin contraint</b> (noir et bleu dans la légende), qui alimente la surcharge en <b>amont</b> et l’évacue en <b>aval</b>.")}</span></li>
    <li><i class="sw-o"></i><span>{fr("<b>Orange</b> : le transit augmente. Ce sont les <b>boucles</b>, chemins parallèles qui reprendraient le flux.")}</span></li>
    <li><i class="sw-k"></i><span>{fr("<b>Noir</b>, sous un halo orange brique : la ligne surchargée, coupée pour le calcul. ◇ <b>Nœud-pivot</b> : là où une boucle quitte ou rejoint le chemin contraint.")}</span></li>
  </ul>
  <div class="xfig" style="height:{gh:.2f}cqw;margin-top:1.4cqw">{geo}</div>
</div>
<div class="xcol x2">
  <h3>{fr("2. Sur le cas étudié")}</h3>
  <div class="xfig" style="height:{hh:.2f}cqw">{hier}</div>
  <ol class="callouts">
    <li><b class="mk inline ph-d">A</b><div>{fr("<strong>Warande</strong>, amont : le flux part de là.")}</div></li>
    <li><b class="mk inline ph-d">B</b><div>{fr("<strong>MANDAL71WARAN</strong>, coupée : 105 % → 0 %.")}</div></li>
    <li><b class="mk inline ph-d">C</b><div>{fr("<strong>Mandarins</strong>, aval : export vers la Grande-Bretagne, transformation vers le 225 kV.")}</div></li>
    <li><b class="mk inline ph-d">D</b><div>{fr("<strong>Boucle par Les Attaques 225 kV</strong> : +532 MW, ATTAQL61MANDA de 30 % à 138 %. C’est ce que votre manœuvre a révélé (étape 8).")}</div></li>
    <li><b class="mk inline ph-d">E–F</b><div>{fr("<strong>Bleu, orange</strong> : −429 MW sur un chemin qui alimentait la surcharge, +598 MW sur une boucle par le sud.")}</div></li>
  </ol>
  <div class="xfig" style="height:{soh:.2f}cqw">{sldov}</div>
  <p class="small">{_Q2}</p>
</div>
<div class="xcol x3">
  <h3>{fr("3. Sur quelle base ?")}</h3>
  <p>{fr("Un calcul de répartition des flux (load flow) en courant alternatif, à partir de l’état N-1, où l’on ouvre les surcharges retenues (cases du « ? » du bandeau) et les lignes ajoutées dans « Additional lines… ». Report = |transit après| − |transit avant| ; la flèche suit le sens du transit N-1 ; un report inférieur à 5 % de celui de la ligne coupée reste gris. Le recommandeur (bibliothèque <i>expert_op4grid_recommender</i>, méthode ExpertOp4Grid) en extrait chemins et nœuds-pivots.")}</p>
  <h3>{fr("4. Où agir ?")}</h3>
  <p class="small">{fr("Le graphe met en évidence où tirer et où pousser le flux :")}</p>
  <ul class="how">{how_html}</ul>
  <p class="small">{fr("Ce qu’il écarte : agir hors du graphe, reconnecter ou fusionner sur le chemin contraint, ouvrir ou scinder sur une boucle.")}</p>
  <div class="xfig" style="height:{och:.2f}cqw">{ovcard}</div>
  <p class="small">{fr("<b>La carte « Overflow analysis »</b> simule cette coupure : 138,6 %. C’est l’état que le graphe esquisse, et le résultat de votre manœuvre à Warande.")}</p>
</div>'''
prev, nxt = step_nav(9, cont=True)
S["9b"] = f'''
<section class="page step xpl ph-d" id="etape-9-suite">
  <header class="shead">
    <div class="num">9</div>
    <div class="stitle">
      <p class="eyebrow">{typo(eyebrow(9, cont=True))}</p>
      <h2>{fr("Lire le graphe de report")}</h2>
      <p class="where"><span>{fr("Où ?")}</span> {fr("Onglet « Overflow Analysis & Actions », vues Geo et Hierarchical")}</p>
      <p class="why"><span>{fr("Pourquoi ?")}</span> {fr("comprendre la contrainte avant de choisir : par où passe le flux, où il se reporterait, donc où agir ; mettre en évidence où tirer et où pousser.")}</p>
    </div>
    {minimap(9)}
  </header>
  <div class="xbody">{X}</div>
  {thumbs(9)}
  {footer(PAGE["9b"], prev, nxt)}
</section>'''

# ---- Step 10 — Compare the suggestions -----------------------------------
f1, h1 = fig("s10_feed", (0, 72, 401, 928), 0, 0, 19.5, [
    dict(l="A", k="also", at="r", dx=-6, dy=-2),
    dict(l="B", k="exp2", at="tr", dx=-34, dy=-6),
    dict(l="C", k="suggested", at="r", dx=8),
    dict(l="D", k="best", at="tr", dx=-30, dy=-4),
    dict(l="I", k="rings", at="b", dx=80, dy=10),
])
f2, h2 = fig("s10_geo_pins", (640, 420, 820, 360), 21.2, 0, 40.8, [
    dict(l="E", k="expert1", at="t", dy=-12),
    dict(l="E", k="expert2", at="t", dy=-12),
    dict(l="D", k="best", at="l", dx=-14),
    dict(l="H", k="overflowCut", at="b", dy=14),
], tag="Les épingles sur le graphe")
f3, h3 = fig("s10_pin_popover", (660, 478, 354, 170), 21.2, h2 + 2.6, 19.2, [
    dict(l="F", k="pop", at="tl", dx=-4, dy=-4),
    dict(cur="click", k="pin", at="c", dx=0, dy=-8),
], tag="Clic sur une épingle")
f4, h4 = fig("s10_card", None, 42.4, h2 + 2.6, 19.6, [
    dict(l="G", k="sev", at="l", dx=-10),
    dict(cur="click", k="fav", at="c", dx=2, dy=2),
], tag="Anatomie d’une carte")
f5, h5 = fig("s10_ovcard", None, 42.4, h2 + h4 + 5.4, 19.6, [
    dict(l="H", k="card", at="tr", dx=-12, dy=8),
], tag="« Overflow analysis »")
cmp_html = (f'<h4>{fr("Vos parades et celles de l’IA")}</h4><table class="cmp"><tr><th>{fr("Vous")}</th><th>{fr("L’IA")}</th></tr>'
            f'<tr><td>{_Q3}</td><td>{_Q4}</td></tr>'
            f'<tr><td>{_Q5}</td><td>{_Q6}</td></tr>'
            f'<tr><td>{_Q7}</td><td>{_Q8}</td></tr></table>'
            f'<p class="cmp-note">{fr("Pas de vainqueur d’office : vos 600 MW suffisent là où l’IA en propose 1 550 ; à vous de peser marge, volume et faisabilité.")}</p>')
cmpbox = note(21.2, h2 + max(h3, h4 + h5 + 2.8) + 5.2, 40.8, cmp_html, "box story")
S[10] = step_page(10, "confronter les parades de l’IA aux vôtres et choisir celles à approfondir.",
    f1 + f2 + f3 + f4 + f5 + cmpbox,
    callouts([
        ("A", "Also recommended…", "l’IA a retrouvé votre ouverture de MANDAL71PEUP5 : votre intuition est confirmée."),
        ("B", "Vos parades", "elles restent en tête, dans « Selected Actions »."),
        ("C", "Suggested Actions", "les 14 suggestions, triées du taux de charge le plus bas au plus haut ; modèle et durée de calcul au-dessus."),
        ("D", "La meilleure", "ouvrir le couplage de MANDARINS 400kV : 70 %, carte verte."),
        ("E", "Épingles ★", "chaque action se place sur le poste où elle agit ; l’étoile marque vos parades."),
        ("F", "Clic sur une épingle", "sa carte s’ouvre ; double-clic = le poste après action."),
        ("G", "Une carte", "efficacité, rang, type, titre, taux max et ligne la plus chargée ; ☆ · ✕ au survol (étape 13)."),
        ("H", "Overflow analysis", "la coupure de la ligne surchargée, simulée : 138,6 %, comme votre manœuvre."),
        ("I", "Filtres", "efficacité, type, seuil 150 % : ils s’appliquent aussi aux épingles (annexe 1)."),
    ], "d"))

# ---- Step 11 — Scores (wide) -------------------------------------------------
W = 91.4
f1, h1 = fig("s11_scores", (153, 69, 1294, 452), 0, 2.8, 57.0, [
    dict(l="A", k="lsHead", at="r", dx=14),
    dict(l="A", k="ocHead", at="r", dx=14),
    dict(l="B", k="gbScore", at="c", rail="top", ro=1.3),
    dict(l="C", k="gbStart", at="c", rail="top", ro=1.3),
    dict(l="D", k="gbTarget", at="c", rail="top", ro=1.3),
    dict(l="E", k="gbRho", at="c", rail="top", ro=1.3),
    dict(l="F", k="iOc", at="r", dx=12),
])
f2, h2 = fig("s11_target", (151, 270, 1298, 68), 0, 2.8 + h1 + 2.4, 57.0, [
    dict(l="D", k="gbTarget", at="l", dx=-10),
], tag="Target MW réglé à 300 MW")
f3, h3 = fig("s11_params_oc", None, 58.8, 0, 32.6, [], tag="« i » : paramètres du score")
expl = note(58.8, h3 + 1.6, 32.6, f'''<h4>{fr("Que mesure le score ?")}</h4>
<p>{fr("Une <b>pertinence estimée avant simulation</b>, calculée sur le graphe de report. Elle classe les actions <b>d’une même famille</b> : ne comparez pas d’une famille à l’autre. Plus haut = plus prometteur.")}</p>
<ul>
<li>{fr("<b>Délestage, export, écrêtement, redispatching</b> : influence × couverture, de 0 à 1. Il faut retirer (105,2 / 95 − 1) × 1 855 ≈ 200 MW, 210 MW avec la marge. L’export vers la GB couvre ce besoin (1 550 MW) : <b>1,00</b> ; la charge de Mandarins, 107 MW : <b>0,51</b>.")}</li>
<li>{fr("<b>Couplage</b> : à quel point scinder le poste sépare le flux contraint (bleu, 1 855 MW entrant à Mandarins) des boucles (orange). En MW ; négatif = contre-productif.")}</li>
<li>{fr("<b>Ouverture de ligne</b> : part du flux de la surcharge portée par la ligne ; négatif si l’ouverture crée une surcharge (MANDAL71WARAN : −1,34).")}</li>
</ul>''', "box info expl")
band = 2.8 + h1 + h2 + 4.6
S[11] = step_page(11, "comprendre pourquoi l’IA propose ces actions, et régler le volume d’une action avant de la simuler.",
    f1 + f2 + f3 + expl,
    callouts([
        ("A", "Familles", "un tableau par type d’action : délestage, couplage, écrêtement, ouverture de ligne…"),
        ("B", "Score", "pertinence estimée par le recommandeur (encadré ci-dessus)."),
        ("C", "MW Start", "volume de départ : charge ou export, production, transit de la ligne ou du couplage."),
        ("D", "Target MW · Δ MW", "le volume que vous choisissez (Δ MW signé pour un redispatching) ; cliquez la ligne pour la simuler à nouveau."),
        ("E", "Simulated Max ρ", "taux de charge max simulé et ligne concernée ; « computed » = déjà simulée."),
        ("F", "i", "les paramètres du score : poste amont ou aval, flux entrants, MW nécessaires…"),
    ], "d")
    + box("try", "Le score estime, la simulation tranche", "Baisser l’export vers la Grande-Bretagne de 300 MW laisse 97,2 % ; vos 600 MW (étape 7) donnent 89,2 % ; les 1 550 MW proposés par l’IA, 73,8 %. Réglez au plus juste.")
    + box("info", "Bon à savoir", "Reconnexion et fusion de nœuds : écart d’angle entre les deux côtés. Déphaseur : report sur le PST rapporté au flux de la surcharge. La fenêtre reste ouverte après chaque simulation ; ✕ la ferme."),
    wide=True, band_top=band)

# ---- Step 12 — Combine ------------------------------------------------------
f1, h1 = fig("s12_computed", (396, 108, 1211, 322), 0, 1.6, 62.0, [
    dict(l="A", k="computed", at="l", dx=-6),
    dict(l="B", k="betas", at="l", dx=-22),
    dict(l="B", k="est", at="r", dx=24),
    dict(l="C", k="simBtn", at="l", dx=-16),
    dict(l="D", k="explore", at="r", dx=6),
])
y2 = 1.6 + h1 + 2.8
f2, h2 = fig("s12_explore_pick", (396, 238, 1211, 345), 0, y2, 62.0, [
    dict(l="E", k="chips", at="r", dx=-300),
    dict(l="F", k="row1", at="l", dx=-4),
], tag="Explore Combinations : votre MANDAL71PEUP5 + une suggestion de l’IA")
y3 = y2 + h2 + 2.8
f3, h3 = fig("s12_estimate", (422, 726, 780, 145), 0, y3, 40.0, [
    dict(l="H", k="cmp", at="l", dx=270, dy=-4),
    dict(l="G", k="simulate", at="b", dx=-44, dy=22),
    dict(cur="click", k="simulate", at="c", dx=30, dy=4),
], tag="Estimation puis simulation")
a3 = arrow(41.2, y3 + h3 / 2 - 1.0, 5.0, "simulée")
f4, h4 = fig("s12_result", (1012, 726, 290, 145), 47.2, y3, 14.8, [
    dict(l="I", k="cmp", at="c", dx=250, dy=-40),
])
S[12] = step_page(12, "estimer d’un coup l’effet de plusieurs actions ensemble, puis le vérifier par une simulation.",
    f1 + f2 + f3 + a3 + f4,
    callouts([
        ("A", "Computed Combinations", "les suggestions deux à deux, estimées avec l’analyse, la moins chargée en tête."),
        ("B", "Betas · Max Loading (Est.)", "poids de chaque action et taux de charge max, estimés par superposition, sans nouveau calcul de répartition."),
        ("C", "Simulate", "vérifie la combinaison par un calcul complet."),
        ("D", "Explore Combinations", "composez la vôtre, d’autant d’actions que vous voulez."),
        ("E", "Selected Actions (2)", "les actions choisies, avec leur beta ; ✕ pour en retirer une."),
        ("F", "Cases à cocher", "une ligne = une action, classée par famille avec son score. Changez ses MW : l’estimation suit."),
        ("G", "Simulate Combined", "lance le calcul complet de la combinaison."),
        ("H", "ESTIMATED EFFECT", "s’affiche seul dès que deux actions sont cochées et suit vos choix : 83,6 %."),
        ("I", "SIMULATION RESULT", "83,6 % aussi ; une carte « A + B » rejoint « Selected Actions »."),
    ], "d")
    + box("info", "Bon à savoir", "L’estimation est approchée ; seule la simulation fait foi et crée une carte. Échap ne ferme pas cette fenêtre : ✕ ou « Close »."))

# ---- Step 13 — Retain or reject ---------------------------------------------
f1, h1 = fig("s13_hover", None, 0, 2.8, 24.0, [
    dict(l="A", k="card", at="l", dx=-2, dy=-14),
    dict(l="B", k="fav", at="t", dy=-12),
    dict(cur="click", k="fav", at="c", dx=1, dy=1),
], tag="1. Survol, puis ☆")
a1 = arrow(25.0, 2.8 + h1 / 2 - 1.0, 7.0, "retenue")
f2, h2 = fig("s13_selected_list", (0, 225, 392, 225), 33.0, 0, 29.0, [
    dict(l="B", k="retained", at="tr", dx=-40, dy=-6),
], tag="2. Dans « Selected Actions »")
r2 = max(2.8 + h1, h2) + 4.4
f3, h3 = fig("s13_hover_red", None, 0, r2 + 2.8, 24.0, [
    dict(l="C", k="rej", at="t", dy=-12),
    dict(cur="click", k="rej", at="c", dx=1, dy=1),
], tag="1. Survol, puis ✕")
a2 = arrow(25.0, r2 + 2.8 + h3 / 2 - 1.0, 7.0, "rejetée")
f4, h4 = fig("s13_rejected", None, 33.0, r2, 29.0, [
    dict(l="D", k="tab", at="t", dy=-10),
    dict(l="E", k="fav", at="b", dy=12),
], tag="2. Dans « Rejected Actions »")
r3 = r2 + max(2.8 + h3, h4) + 4.0
f5, h5 = fig("s10_geo_pins", (800, 440, 640, 200), 0, r3, 24.0, [
    dict(l="F", k="expert1", at="t", dy=-10),
], tag="Sur le graphe")
S[13] = step_page(13, "trier les parades : garder celles qui comptent, écarter les autres, en gardant la trace de vos choix.",
    f1 + a1 + f2 + f3 + a2 + f4 + f5,
    callouts([
        ("A", "Survol d’une carte", "☆ et ✕ apparaissent en haut à droite."),
        ("B", "☆ Retenir", "la carte rejoint « Selected Actions », à côté de vos parades."),
        ("C", "✕ Rejeter", "la carte part dans « Rejected Actions »."),
        ("D", "Rejected Actions", "les actions écartées, avec leur nombre."),
        ("E", "☆ sur une carte rejetée", "la récupère : elle passe dans « Selected Actions »."),
        ("F", "Épingle", "étoile dorée = retenue ; croix rouge = rejetée."),
    ], "e")
    + box("info", "Bon à savoir", "Sur une carte retenue, ✕ devient « Remove from selected » : la carte est alors rejetée. Une action rejetée ne revient pas dans les suggestions.")
    + box("try", "À essayer", "Retenez la meilleure suggestion, rejetez une carte rouge, puis ouvrez « Rejected Actions » pour la récupérer."))

# ---- Step 14 — Save and reload ------------------------------------------------
f1, h1 = fig("s01_boot", (1190, 0, 410, 72), 0, 2.6, 32.0, [
    dict(l="A", k="save", at="c", rail="bottom", ro=1.8),
    dict(l="B", k="reload", at="c", rail="bottom", ro=1.8),
])
f2, h2 = fig("s14_reload", None, 0, h1 + 7.6, 32.0, [
    dict(l="C", box=(570, 470, 400, 24), at="l", dx=-6),
], tag="Reload Session")
f3, h3 = fig("s13_selected_list", (0, 225, 392, 560), 34.5, 16.0, 16.0, [], tag="Vos choix, sauvegardés")
tree = (f'<div class="tree" style="left:34.5cqw;top:2.6cqw;width:27.5cqw">'
        f'<p class="tree-h">{fr("Dans le dossier de sortie (⚙ › Paths › Output Folder)")}</p>'
        f'<ul><li class="dir">{SESSION_DIR}/'
        f'<ul><li><code>session.json</code><span>{fr("état complet : contingence, actions et statuts (retenue, rejetée, manuelle), combinaisons")}</span></li>'
        f'<li><code>interaction_log.json</code><span>{fr("journal horodaté de vos gestes")}</span></li>'
        f'<li><code>Overflow_Graph_….html</code><span>{fr("le graphe de report")}</span></li></ul></li></ul></div>')
S[14] = step_page(14, "garder la trace de l’étude et de vos choix, et pouvoir la reprendre plus tard, telle quelle.",
    f1 + f2 + tree + f3,
    callouts([
        ("A", "💾 Save Results", "écrit un dossier de session dans le dossier de sortie ; un message confirme son emplacement."),
        ("B", "Reload Session", "liste les sessions de ce dossier."),
        ("C", "Restaurer", "un clic sur une session la rouvre telle quelle, sans recalcul : cartes, statuts, combinaisons."),
    ], "e")
    + box("info", "Bon à savoir", "Sans dossier de sortie, la session est téléchargée par le navigateur au format JSON. Chaque geste est journalisé pour pouvoir rejouer la session.")
    + box("try", "À essayer", "Sauvegardez, rechargez l’étude, puis « Reload Session » : vous retrouvez vos parades, les suggestions et vos choix."))

for n in range(1, N_STEPS + 1):
    pages.append(S[n])
    if n == 9:
        pages.append(S["9b"])

# ---- Annex 1: colours -------------------------------------------------------


def acard(title, body, shot=None, crop=None, cap=None):
    img = ""
    if shot:
        img = (f'<figure class="aimg">{plain_img(shot, crop, wcqw=28)}'
               f'<figcaption>{fr(cap or "Dans l’application")}</figcaption></figure>')
    return f'<div class="acard"><h3>{fr(title)}</h3>{body}{img}</div>'


A1 = [
    acard("Halos sur les schémas", f'''
      <div class="sw"><i class="line halo" style="--h:var(--sig-cont)"></i><span>{fr("<b>Jaune</b> : ouvrage perdu (contingence)")}</span></div>
      <div class="sw"><i class="line halo" style="--h:var(--sig-over)"></i><span>{fr("<b>Orange brique</b> : ligne en surcharge")}</span></div>
      <div class="sw"><i class="line halo" style="--h:var(--sig-target)"></i><span>{fr("<b>Rose</b> : ouvrage manœuvré par l’action")}</span></div>
      <div class="sw"><i class="line halo" style="--h:var(--sig-breaker)"></i><span>{fr("<b>Violet clair</b> (poste) : organe changé par l’action")}</span></div>
      <div class="sw"><i class="line dash"></i><span>{fr("<b>Pointillés</b> : ouvrage ouvert ou déconnecté")}</span></div>''',
          "s08_action", (600, 262, 330, 110), "Action : ligne ouverte (rose), contingence (jaune), nouvelle surcharge"),
    acard("Taux de charge et impacts", f'''
      <div class="ramp"><i style="flex:50;background:var(--load-low)"></i><i style="flex:9;background:var(--load-1)"></i><i style="flex:9;background:var(--load-2)"></i><i style="flex:9;background:var(--load-3)"></i><i style="flex:9;background:var(--load-4)"></i><i style="flex:9;background:var(--load-5)"></i><i style="flex:25;background:var(--load-over)"></i></div>
      <div class="ramp-scale"><span>0</span><span style="left:41.7%">50{NNBSP}%</span><span style="left:79.2%">95{NNBSP}%</span><span style="left:100%">120{NNBSP}%</span></div>
      <p>{fr("<b>Loading %</b> : gris sous 50 %, du jaune pâle à l’orange jusqu’au facteur de surveillance, orange vif au-delà.")}</p>
      <div class="pills"><b>Impacts</b><span class="pill up">+592</span><span>{fr("hausse")}</span><span class="pill down">−429</span><span>{fr("baisse")}</span></div>''',
          "s05_n1_loading", (600, 250, 520, 150), "N-1 en Loading % : MANDAL71WARAN en orange vif"),
    acard("Efficacité d’une action", f'''
      <div class="sev">{sicon("ok")}<span>{fr("<b>Surcharge levée</b> : taux max ≤ 90 %")}</span></div>
      <div class="sev">{sicon("warn")}<span>{fr("<b>Marge faible</b> : entre 90 et 95 %")}</span></div>
      <div class="sev">{sicon("ko")}<span>{fr("<b>Toujours en surcharge</b> : au-delà de 95 %")}</span></div>
      <div class="sev">{sicon("div")}<span>{fr("<b>Non convergé ou îlotage</b>")}</span></div>
      <p class="small">{fr("Seuils pour un facteur de surveillance de 95 %. Même code sur les cartes, les épingles et les tableaux.")}</p>''',
          "s10_card", None, "Une carte qui lève la surcharge"),
    acard("Épingles d’action", f'''
      <div class="pins"><span class="pin" style="--p:var(--ok)"><b>70%</b></span><span class="pin" style="--p:var(--warn)"><b>90%</b></span><span class="pin" style="--p:var(--ko)"><b>139%</b></span><span class="pin" style="--p:var(--na)"><b>DIV</b></span><span class="pin faded" style="--p:var(--ko)"><b>106%</b></span></div>
      <ul class="plist">
        <li>{fr("Valeur = taux de charge max après l’action ; pâle = pas encore dans le fil.")}</li>
        <li>{fr("Étoile dorée : retenue · croix rouge : rejetée.")}</li>
        <li>{fr("« ? » en pointillés : non simulée · « + » : action combinée.")}</li>
      </ul>''',
          "s10_geo_pins", (790, 500, 620, 150), "Épingles autour de Mandarins et Warande"),
    acard("Graphe de report", f'''
      <div class="sw"><i class="line" style="background:var(--rep-pos)"></i><span>{fr("<b>Orange</b> : report positif, le transit augmente (boucles)")}</span></div>
      <div class="sw"><i class="line" style="background:var(--rep-neg)"></i><span>{fr("<b>Bleu</b> : report négatif, le transit diminue")}</span></div>
      <div class="sw"><i class="line" style="background:linear-gradient(90deg,var(--ink) 50%,var(--rep-neg) 50%)"></i><span>{fr("<b>Noir et bleu</b> : le chemin contraint")}</span></div>
      <div class="sw"><i class="line halo" style="--h:var(--sig-over);background:var(--ink)"></i><span>{fr("<b>Noir sous halo orange brique</b> : ligne surchargée, coupée pour le calcul")}</span></div>
      <div class="sw"><i class="ring" style="--r:var(--rep-prod)"></i><span>{fr("Nœud producteur ; anneau bleu : consommateur ; ◇ : nœud-pivot")}</span></div>''',
          "s09_hier", (1100, 350, 480, 200), "Vue Hierarchical : la surcharge en noir, de Warande à Mandarins"),
    acard("Carte Context", f'''
      <div class="fil">{"".join(f'<span style="--f:{c}">{fr(n)}</span>' for c, n in [("#f3a900", "Nucléaire"), ("#fdd835", "Solaire"), ("#1e88e5", "Hydraulique"), ("#26c6da", "Éolien"), ("#43a047", "Bioénergie"), ("#ef5350", "Gaz"), ("#78909c", "Pompage"), ("#4d4d4d", "Charbon"), ("#6d4c41", "Fioul")])}</div>
      <div class="sw"><i class="ring dashed" style="--r:#9b51e0"></i><span>{fr("Anneau violet pointillé : consommation de la région")}</span></div>
      <div class="sw"><i class="line" style="background:#4f9bd9"></i><span>{fr("<b>Bleu</b> : transfert entre régions")}</span></div>
      <div class="sw"><i class="line dash2" style="--d:#1f9d8f"></i><span>{_Q9}</span></div>''',
          "s02_context", (700, 112, 720, 230), "Exports vers la Grande-Bretagne, imports de Belgique et d’Allemagne"),
]
pages.append(f'''
<section class="page annex" id="couleurs">
  <header class="ahead"><p class="eyebrow">{fr("Annexe 1 · Couleurs et symboles")}</p><h2>{fr("Les couleurs")}</h2>
  <p class="why">{fr("Les mêmes codes reviennent dans toutes les vues : schémas, carte de situation, graphe de report, cartes d’action.")}</p></header>
  <div class="agrid">{"".join(A1)}</div>
  {thumbs()}
  {footer(ANNEX_PAGES[0])}
</section>''')

# ---- Annex 2: action symbols ---------------------------------------------------
TYPES = [
    ("disco", "Line disconnection", "Ouvrir une ligne.", "Sur le chemin contraint, ou la ligne surchargée elle-même."),
    ("reco", "Line reconnection", "Reconnecter une ligne ouverte.", "Sur une boucle, pour qu’elle reprenne du flux."),
    ("open", "Open coupling", "Ouvrir un couplage : le poste se scinde en deux nœuds.", "Sur un nœud-pivot ou un poste du chemin contraint."),
    ("close", "Close coupling", "Fermer un couplage : deux nœuds fusionnent.", "Sur une boucle."),
    ("ls", "Load shedding", "Effacer une consommation ou baisser un export.", "En aval de la surcharge."),
    ("rc", "Renewable curtailment", "Écrêter une production renouvelable.", "Là où elle alimente le chemin contraint, surtout en amont."),
    ("redispatch", "Redispatching", "Monter ou baisser la production d’un groupe (Δ MW).", "Baisser en amont ; monter en aval ou sur une boucle."),
    ("pst", "Phase shifter tap", "Changer la prise d’un transformateur déphaseur.", "Plus d’impédance sur le chemin contraint, moins sur une boucle."),
]
trows = "".join(
    f'<tr><td class="ic">{ticon(k)}</td><td><b>{lab}</b></td><td>{fr(what)}</td><td>{fr(where)}</td></tr>'
    for k, lab, what, where in TYPES)
types_card = f'''<div class="acard wide2"><h3>{fr("Types d’action")}</h3>
  <table class="ttab"><thead><tr><th></th><th>{fr("Dans l’interface")}</th><th>{fr("Ce que fait l’action")}</th><th>{fr("Où l’IA la cherche (graphe de report, étape 9)")}</th></tr></thead><tbody>{trows}</tbody></table>
  <p class="small">{fr("Le pictogramme suit le rang sur chaque carte (#1 ⋯), dans le filtre de type et dans le catalogue ; survolez-le pour lire son nom.")}</p></div>'''
GL_CARD = [
    ("gauge", "Taux de charge max après l’action, et la ligne la plus chargée."),
    ("after", "Lignes encore surchargées après l’action (carte ouverte)."),
    ("openEnd", "Ligne ouverte d’un seul côté : ne porte que son courant de charge."),
    ("warning", "Nombre de lignes encore en surcharge (survol = liste)."),
    ("pin", "Poste concerné : clic = zoom, double-clic = schéma du poste."),
    ("star", "Retenir l’action (au survol)."),
    ("cross", "Rejeter l’action, ou la retirer des actions retenues."),
    ("user", "Origine : simulation manuelle (vous)."),
    ("model", "Origine : un modèle (Expert system) ou l’analyse de report."),
    ("copy", "Copier l’identifiant de l’action."),
]
glyph_rows = "".join(f'<li>{glyph(k)}<span>{fr(t)}</span></li>' for k, t in GL_CARD)
glyph_card = f'<div class="acard"><h3>{fr("Sur une carte d’action")}</h3><ul class="glist">{glyph_rows}</ul></div>'
sev_card = f'''<div class="acard"><h3>{fr("Efficacité et filtres")}</h3>
  <div class="sevrow">{sicon("ok")}{sicon("warn")}{sicon("ko")}{sicon("div")}<span>{fr("levée · marge faible · toujours en surcharge · non convergé")}</span></div>
  <figure class="aimg ring-img">{plain_img("s10_feed", (8, 112, 380, 32), wcqw=36)}<figcaption>{fr("La rangée de filtres de la colonne de gauche")}</figcaption></figure>
  <ul class="plist">
    <li>{fr("<b>Pastilles d’efficacité</b> : clic = n’afficher que celle-ci ; double-clic = la masquer.")}</li>
    <li>{fr("<b>Pictogrammes de type</b> : une famille à la fois ; nouveau clic = toutes.")}</li>
    <li>{fr("<b>Seuil</b> (150 %) : masque les actions au-delà de ce taux de charge.")}</li>
    <li>{fr("Les filtres s’appliquent au fil, aux épingles, au catalogue et au combiné.")}</li>
  </ul></div>'''
pages.append(f'''
<section class="page annex" id="symboles">
  <header class="ahead"><p class="eyebrow">{fr("Annexe 1 (suite) · Couleurs et symboles")}</p><h2>{fr("Les symboles des actions")}</h2>
  <p class="why">{fr("Huit familles d’actions, chacune avec son pictogramme ; elles se lisent avec le graphe de report : chacune agit à un endroit précis du problème.")}</p></header>
  <div class="agrid g2x">{types_card}{sev_card}{glyph_card}</div>
  {thumbs()}
  {footer(ANNEX_PAGES[1])}
</section>''')

# ---- Annex 3: gestures --------------------------------------------------------
ICONS = '''<svg width="0" height="0" style="position:absolute" aria-hidden="true">
 <symbol id="i-mouse" viewBox="0 0 20 30"><rect x="1.5" y="1.5" width="17" height="27" rx="8.5" fill="#fff" stroke="currentColor" stroke-width="2"/><path d="M10 1.5v10M1.5 11.5h17" stroke="currentColor" stroke-width="1.6"/></symbol>
 <symbol id="i-click" viewBox="0 0 20 30"><use href="#i-mouse"/><path d="M10 2.5v8.2H2.6V10A7.6 7.6 0 0 1 10 2.5z" fill="var(--ph-a)"/></symbol>
 <symbol id="i-dbl" viewBox="0 0 20 30"><use href="#i-click"/><text x="10" y="24" text-anchor="middle" font-size="9" font-weight="700" fill="var(--ph-a)" font-family="sans-serif">2×</text></symbol>
 <symbol id="i-wheel" viewBox="0 0 20 30"><use href="#i-mouse"/><rect x="8.4" y="4" width="3.2" height="6" rx="1.6" fill="var(--ph-a)"/><path d="M10 15.5l-2.6 3h5.2zM10 25l-2.6-3h5.2z" fill="var(--ph-a)"/></symbol>
 <symbol id="i-drag" viewBox="0 0 20 30"><use href="#i-click"/><path d="M4 21h12M13.5 18.5 16 21l-2.5 2.5M6.5 18.5 4 21l2.5 2.5" stroke="var(--ph-a)" stroke-width="1.6" fill="none"/></symbol>
 <symbol id="i-hover" viewBox="0 0 20 30"><path d="M5 3l10.5 11.2-5.2.3 3.2 7-2.3 1-3.1-7-3.1 3.5z" fill="#fff" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></symbol>
 <symbol id="i-key" viewBox="0 0 30 30"><rect x="2" y="6" width="26" height="18" rx="3" fill="#fff" stroke="currentColor" stroke-width="2"/><text x="15" y="19" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" font-family="sans-serif">Esc</text></symbol>
</svg>'''


def gi(icon):
    vb = "0 0 30 30" if icon == "key" else "0 0 20 30"
    return f'<svg class="gico" viewBox="{vb}"><use href="#i-{icon}"/></svg>'


G = [
    ("Schémas du réseau (N, N-1, action, Geo)", [
        ("wheel", "Molette", "zoomer"), ("drag", "Glisser", "se déplacer"),
        ("hover", "Survol d’une ligne", "transit et taux de charge à chaque extrémité"),
        ("hover", "Survol d’un poste", "son nom (quand les noms sont masqués)"),
        ("click", "Clic sur un poste", "<i>Inspect</i> : zoom et surlignage"),
        ("dbl", "Double-clic sur un poste", "schéma unifilaire ; ou clic sur son nom"),
    ]),
    ("Carte de situation (Context)", [
        ("wheel", "Molette · glisser", "zoomer, se déplacer"), ("dbl", "Double-clic", "recentrer la carte"),
        ("hover", "Survol d’une région", "production, consommation, solde"),
        ("click", "Clic sur une filière", "afficher ou masquer ses sites"), ("dbl", "Double-clic sur une filière", "n’afficher qu’elle"),
        ("drag", "Curseur « Load ≥ N % »", "ne garder que les sites chargés"),
    ]),
    ("Cartes et épingles d’action", [
        ("click", "Clic sur une carte", "onglet « Remedial action » ; nouveau clic = refermer"),
        ("click", "Nom souligné d’une carte", "zoom sur l’ouvrage dans la vue de l’action"),
        ("dbl", "Double-clic sur le poste d’une carte", "schéma du poste après action"),
        ("hover", "Survol d’une carte", "☆ retenir, ✕ rejeter"),
        ("click", "Clic sur une épingle", "sa carte ; double-clic = le poste après action"),
    ]),
    ("Bandeau et filtres", [
        ("click", "Nom de la surcharge", "zoom sur la ligne (vue N-1)"),
        ("dbl", "Double-clic sur la surcharge", "l’exclure ou la réintégrer"),
        ("click", "Pastille d’efficacité", "n’afficher que celle-ci ; double-clic = la masquer"),
        ("click", "Pictogramme de type", "une famille à la fois"),
    ]),
    ("Schéma unifilaire (SLD)", [
        ("click", "Clic sur un disjoncteur", "préparer son ouverture ou sa fermeture"),
        ("click", "Clic sur un groupe ou une charge", "éditeur de puissance (Entrée = appliquer)"),
        ("click", "Clic sur un départ", "ouvrir le poste d’en face"),
        ("drag", "Glisser l’en-tête", "déplacer ; coin inférieur droit = redimensionner"),
    ]),
    ("Fenêtres et affichage", [
        ("key", "Échap", "ferme Settings, Reload Session, les confirmations ; pas le SLD ni le combiné (✕)"),
        ("click", "⧉ sur un onglet", "détacher la vue dans une fenêtre"),
        ("click", "‹ (colonne de gauche)", "replier la colonne pour agrandir les schémas"),
        ("click", "☾ / ☀", "thème sombre ou clair"),
    ]),
]
gcards = []
for title, rows in G:
    lis = "".join(f'<li>{gi(ic)}<kbd>{fr(a)}</kbd><span>{fr(b)}</span></li>' for ic, a, b in rows)
    gcards.append(f'<div class="acard g"><h3>{fr(title)}</h3><ul class="gl">{lis}</ul></div>')
pages.append(f'''
<section class="page annex" id="gestes">
  {ICONS}
  <header class="ahead"><p class="eyebrow">{fr("Annexe 2")}</p><h2>{fr("Gestes et raccourcis")}</h2>
  <p class="why">{fr("Tout se fait à la souris, avec les mêmes gestes d’une vue à l’autre : survol pour lire, clic pour cibler, double-clic pour ouvrir.")}</p></header>
  <div class="agrid g3">{"".join(gcards)}</div>
  {thumbs()}
  {footer(ANNEX_PAGES[2])}
</section>''')

# ---- Annex 4: glossary ----------------------------------------------------
GL = [
    ("N · N-1 · N-k", "État complet du réseau (N), après la perte d’un ouvrage (N-1) ou de plusieurs (N-k)."),
    ("Situation", "Heure réelle reconstituée sur le réseau d’étude : consommations, productions et échanges mesurés."),
    ("Ouvrage", "Ligne, transformateur, groupe ou charge du réseau."),
    ("Contingence", "Perte d’un ouvrage que l’on simule."),
    ("Surcharge", "Ligne dont le courant dépasse le seuil de surveillance de sa limite permanente."),
    ("Taux de charge (ρ, Loading %)", "Courant de la ligne rapporté à sa limite permanente, en %."),
    ("Facteur de surveillance", "Part de la limite à partir de laquelle on signale une surcharge (0,95 par défaut)."),
    ("Parade (remedial action)", "Action qui lève la surcharge : ouverture ou fermeture de ligne, couplage, PST, effacement, écrêtement, redispatching."),
    ("First guess", "Votre propre parade, proposée avant de voir les recommandations."),
    ("Report de flux", "Variation du transit d’une ligne quand on coupe la ligne surchargée, en MW."),
    ("Graphe de report", "Représentation de ces reports : chemin contraint, boucles, nœuds-pivots."),
    ("Chemin contraint", "La ligne surchargée et les lignes dont le transit baisse (bleu), qui l’alimentent en amont et l’évacuent en aval ; noir et bleu dans la légende."),
    ("Boucle", "Chemin parallèle dont le transit augmente (orange) : il reprendrait le flux."),
    ("Amont · aval", "D’où vient le flux de la ligne surchargée, et où il va."),
    ("Nœud-pivot (hub)", "Poste où une boucle quitte ou rejoint le chemin contraint."),
    ("Score", "Pertinence d’une action estimée sur le graphe, avant simulation ; comparable dans une même famille."),
    ("Influence · couverture", "Part de la surcharge qu’un poste peut soulager ; part du besoin en MW qu’une action couvre."),
    ("Couplage", "Liaison entre jeux de barres d’un poste ; l’ouvrir sépare le poste en deux nœuds."),
    ("Disjoncteur · sectionneur", "Organes de coupure d’un départ, manœuvrables dans le schéma unifilaire."),
    ("PST", "Transformateur déphaseur ; sa prise oriente le flux."),
    ("Effacement · écrêtement", "Baisse volontaire d’une consommation (ou d’un export) ; baisse de production renouvelable."),
    ("Redispatching", "Hausse ou baisse de la production d’un groupe (Δ MW)."),
    ("Superposition (betas)", "Estimation rapide de plusieurs actions combinées à partir de leurs effets séparés."),
    ("Consignation", "Ouvrage mis hors service pour travaux, visible sur la carte Context."),
    ("NAD · SLD", "Schéma du réseau (Network Area Diagram) ; schéma unifilaire d’un poste (Single Line Diagram)."),
    ("Session", "Dossier sauvegardé d’une étude : contingence, actions et choix, journal des gestes."),
]
gl_html = "".join(f'<div class="gi"><dt>{fr(a)}</dt><dd>{fr(b)}</dd></div>' for a, b in GL)
pages.append(f'''
<section class="page annex" id="glossaire">
  <header class="ahead"><p class="eyebrow">{fr("Annexe 3")}</p><h2>{fr("Glossaire")}</h2>
  <p class="why">{fr("Les termes de l’exploitation et leurs équivalents dans l’interface, qui est en anglais.")}</p></header>
  <dl class="gloss">{gl_html}</dl>
  <aside class="box info endnote"><h4>{fr("Pour aller plus loin")}</h4><p>{fr("La documentation technique de chaque vue se trouve dans le dépôt, dossier <code>docs/features/</code> (carte Context, schéma unifilaire, graphe de report, sauvegarde des sessions).")}</p></aside>
  {thumbs()}
  {footer(ANNEX_PAGES[3])}
</section>''')

# --------------------------------------------------------------------------
CSS = (ROOT / "guide.css").read_text()
doc = f'''<title>{tr("Prise en main Co-Study4Grid")}</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Source+Sans+3:ital,wght@0,400;0,600;0,700;1,400&family=JetBrains+Mono:wght@400;500&display=swap">
<style>
{CSS}
</style>
<p class="screen-note">{fr(f"Guide conçu pour l’impression A4 paysage ({N_PAGES} pages).")}</p>
<main class="book">
{"".join(pages)}
</main>
'''
out_name = ("guide" if LANG == "fr" else f"guide_{LANG}") + ("_print" if PRINT else "") + ".html"
(OUT / out_name).write_text(doc)
if MISSING:
    (OUT / "i18n_missing.json").write_text(json.dumps(MISSING, ensure_ascii=False, indent=1))
elif (OUT / "i18n_missing.json").exists():
    (OUT / "i18n_missing.json").unlink()
print(out_name, "pages:", len(pages), "images:", len(_made), "missing translations:", len(MISSING))
