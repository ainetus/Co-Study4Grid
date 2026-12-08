# Getting-started guide (printable, French + English)

A 21-page A4-landscape guide for operators who discover Co-Study4Grid:
an overview of the screen with 14 numbered steps, one page per view, and
annexes (colours and action symbols, gestures, glossary).

| File | Content |
|------|---------|
| `Guide_prise_en_main_Co-Study4Grid.pdf` | French guide (≈ 8.6 MB) |
| `Co-Study4Grid_Getting_Started_Guide.pdf` | English guide (≈ 8.5 MB) |
| `preview.jpg` | Its cover and overview side by side, shown in the root README |

The steps follow one case end to end, in five phases: get to grips with the
situation and its context (1–3), diagnose (4–5), propose your own remedial
actions first (6–8), call on AI assistance — understand the constraint with
the overflow graph, then compare the suggestions with your actions (9–12) —
and decide (13–14). Case: `pypsa_eur_fr225_400`, real situation of
1 July 2025 at 11:00 (`situations/2025-07-01_1100Z_opf`), contingency
ATTAQL72MANDA (`relation_5674508-400`) → MANDAL71WARAN at 105.2 %.

## Layout

```
user-guide/
├── build.py          # pages → out/*.html (layout, texts, callouts, annexes)
├── guide.css         # A4 sheets sized in cqw: they print at 297 × 210 mm
├── i18n_en.py        # English text of every French string (see Translation)
├── i18n/merge.py     # adds new translations to i18n_en.py
├── img/              # raw screenshots (device scale 2) the pages crop
└── capture/          # scripted capture through the Chrome DevTools protocol
    ├── cdp.mjs, lib.mjs, run.mjs, frame.mjs
    ├── manifest.json # element boxes per screenshot: they place the callouts
    ├── steps/        # one module per step of the scenario (n00 … n14)
    ├── run_all.sh    # replays the whole scenario (≈ 12 min)
    └── render.mjs    # out/<page>.html → out/<page>.pdf
```

## Rebuild the pages (no new capture)

```bash
python3 build.py                               # French web page   → out/guide.html
GUIDE_LANG=en python3 build.py                 # English web page  → out/guide_en.html
GUIDE_MEDIA=print python3 build.py             # French, for the PDF
GUIDE_MEDIA=print GUIDE_LANG=en python3 build.py
```

The web variant uses WebP images. The print variant writes JPEG images sized
for 250 dpi at the size they print (`GUIDE_DPI`): Chrome embeds JPEG as is
but re-encodes WebP losslessly, which made the PDFs three times larger.

To render a PDF, start a headless Chrome on port 9362
(`google-chrome --headless=new --remote-debugging-port=9362`), then
`node capture/render.mjs guide_print` (or `guide_en_print`); it also reports
any block that overflows its page.

After a new English PDF, rebuild `preview.jpg` (pages 1–2, 1600 px wide):

```bash
pdftoppm -r 110 -f 1 -l 2 -png Co-Study4Grid_Getting_Started_Guide.pdf /tmp/pv
python3 - <<'EOF'
from PIL import Image
a, b = (Image.open(f'/tmp/pv-0{i}.png').convert('RGB') for i in (1, 2))
im = Image.new('RGB', (a.width + 24 + b.width, max(a.height, b.height)), 'white')
im.paste(a, (0, 0))
im.paste(b, (a.width + 24, 0))
im = im.resize((1600, round(im.height * 1600 / im.width)), Image.LANCZOS)
im.save('preview.jpg', quality=86, subsampling=0, optimize=True)
EOF
```

## Capture again (after a UI change)

1. Start an isolated instance: a same-origin build of the frontend
   (`VITE_API_BASE_URL="" npx vite build`), then
   `COSTUDY4GRID_FRONTEND_DIST=$PWD/frontend/dist uvicorn expert_backend.main:app --port 8011`
   from a checkout whose `config.json` points at
   `data/pypsa_eur_fr225_400/situations/2025-07-01_1100Z_opf/network.xiidm`
   (`git lfs checkout` its `.zip`) with `output_folder_path: "sessions"`.
   Never point it at your own config: the app saves its settings on boot.
2. Start the capture Chrome:
   `google-chrome --headless=new --remote-debugging-port=9361 --window-size=1600,1087 --force-device-scale-factor=2`
   (a 1600 × 1000 viewport).
3. `capture/run_all.sh` (Node ≥ 22; `GUIDE_APP_URL` if the app is not on
   `http://127.0.0.1:8011/`). Move old folders out of `sessions/` first, so
   *Reload Session* lists only the new one.
4. Rebuild and render as above.

Network views are framed with `frameTo()` (`capture/frame.mjs`): Unzoom, one
drag, then fixed "Zoom In" clicks — wheel zoom settles on a pause and drifts
from run to run.

## Translation

Every French string of `build.py` goes through `tr()`. With
`GUIDE_LANG=en` it is looked up in `i18n_en.py`; a string without a
translation stays in French and is listed in `out/i18n_missing.json`. To add
translations, number the missing strings (`NNN<TAB>french` lines), write the
English ones the same way (`NNN<TAB>english`), and run
`python3 i18n/merge.py <keys.txt> <values.txt>`.
