# Readable voltage-level names (NAD tabs, large grids)

On a large grid the voltage-level (VL) names pypowsybl draws are unreadable
until the operator zooms far in: a name is as big as the disk it belongs to,
in user units, and the disks of a 5 000-VL grid are specks at the zoom where a
region is in view (a ~4 px name on `fr225_400`, measured). The flow values
beside them (`BranchLabelLayer`) read at any zoom, so the names looked
forgotten. `VlLabelLayer` gives them the same treatment: **CSS px whatever
the zoom, laid out each time the view settles, no overlap**.

## What the operator sees

- On the **Network (N)**, **Contingency (N-1)** and **Remedial action** tabs
  of a grid with at least `VL_LABELS_MIN_VLS` = 500 voltage levels (the
  threshold of the large-grid boost, `svgBoost.ts`), each voltage level in
  view is named under its disk, 11 px, dark text with a halo of the diagram's
  own colour (light on dark in dark mode — tokens only).
- Names compete for room. They are set in **rank order**, and a name that
  would overlap one already placed is left out (zoom in to read it): the
  voltage levels at the ends of the **contingency and of the overloaded lines**
  first, in bold — whatever their voltage —, then by **nominal voltage**
  (400 kV before 225 kV), then by **number of branches**. At most 600 names.
- The text is the name every other view reads (`displayName`, e.g. `Poste près
  de BEAUTOR / CAPELLE (LA) 225kV`), else the name pypowsybl drew, else the id.
  A PyPSA virtual bus (a point on a line) is never named; the kV filter's range
  is honoured; the `🏷 VL` switch hides the names as it hid pypowsybl's.
- **Click a name → the voltage level's SLD** (as a name box always did). The
  name under the pointer is underlined in the brand colour. A press on a name
  still pans, the wheel still zooms: the layer takes no pointer events.
- While the pointer is over a name the **branch tooltip** stays off (as it does
  over a disk).
- During a pan / zoom gesture the names are hidden (the flow labels are too);
  they are laid out again when the view settles.
- A grid under 500 voltage levels keeps pypowsybl's own names (they read at its
  native zoom, with their connectors).

## How it works

| Piece | Role |
|---|---|
| `components/VlLabelLayer.tsx` | The overlay of one NAD tab (a sibling of `BranchLabelLayer`, z-index just under it): relayout on settle (MutationObserver on the `<svg>`'s `viewBox`, the container's class / `data-gesture-proxy`, a ResizeObserver), the hover underline, the `<text>` per placed name. Sets `data-vl-labels` on the container while it names the diagram. |
| `utils/svg/vlLabels.ts` | Pure: `isLargeNad`, `buildVlLabelItems` (what to name, text, rank), `readNativeVlNames` (pypowsybl's names, both DOM shapes), `layoutVlLabels` (project, cull, rank order, `CollisionGrid` — shared with the flow labels, with its own 2 px gap), `vlLabelAtPoint`, `createNameMeasurer` (text width: a canvas in a browser, an estimate in jsdom, cached). |
| `utils/svg/vlLabelHits.ts` | A `WeakMap` container → "which name is at this point?", registered by the layer after each layout. |
| `utils/svg/vlInteractions.ts` | `attachVlInteractions` asks that first on a press: a name drawn over a disk wins (what is on top is what is clicked); it opens the SLD like a name box. |
| `App.css` | `.svg-container[data-vl-labels] …` hides pypowsybl's own names in every shape `.nad-hide-vl-labels` lists (and their connectors); `.vl-label` styles. |
| `useDiagramHighlights` → `branchLabels.nominalVoltages` | The rank's voltage. |

## Decisions worth remembering

- **No pointer events on the layer.** Names that were hit-test targets would
  swallow the press (no pan from a name) and the wheel (no zoom over a name) —
  on a dense view they cover a quarter of the map. Clicks are found by
  position instead (`vlLabelHits.ts`), like the flow labels' hover.
- **No pointer cursor over a name.** The cursor is inherited: flipping it on the
  container (one attribute) restyles its whole subtree — **~85 ms** per flip
  on the European grid (104 000 SVG nodes, measured; the same attribute
  without a cursor rule costs 0). A class on the one hovered `<text>` costs
  ≤ 0.4 ms, hence the underline.
- **Gated on size, not on zoom.** Switching between pypowsybl's names and this
  layer by the zoom would make names change look as the operator zooms.
- The flow labels (`BranchLabelLayer`) are laid out independently: a name may sit
  partly under a flow value (the flow layer is on top). Sharing the occupancy of
  the two layers is the next lever if that bothers.
- The Geo view of the Overflow tab keeps its own names (the overflow graph's,
  `overflowGeoRender.ts`, which are clickable too — see
  [vl-disk-interactions.md](vl-disk-interactions.md)); without a graph it shows
  the dimmed NAD with pypowsybl's names.

## Performance (headless Chrome, software rendering)

| Grid | Voltage levels (named candidates) | Layout per settle | Names placed |
|---|---|---|---|
| `pypsa_eur_eur220_225_380_400` | 3 635 (of 5 247, virtual buses excluded) | 3 – 9 ms | 99 (whole grid) – 184 |
| `pypsa_eur_fr225_400` | ≈ 600 | < 3 ms | 62 – 135 |

Nothing runs per frame: the layout is a timer after the view settles; a hover
is a lookup in ≤ 600 boxes. A layout over 8 ms logs `[PERF] vlLabels:layout`.

## Tests

- `utils/svg/vlLabels.test.ts` — the size gate, the text sources, the rank
  (contingency / overload ends — an end the diagram does not know is skipped —
  voltage, degree), the two native DOM shapes (a bare box, a stray id, an empty
  box), placement (under the disk, overlap, tie-break in either order, culling,
  the cap), the hit test, and the text measurer (canvas path with the right font
  and weight, asked for once and cached; the estimate without one).
- `utils/svg/vlLabelHits.test.ts` — the registry.
- `utils/svg/branchLabels.test.ts` — `CollisionGrid`, now shared: overlap, the
  default and a custom gap, a box spanning several cells.
- `components/VlLabelLayer.test.tsx` — names in view, small grid left alone, rank,
  the kV filter, pypowsybl's own text as the fallback and re-read from each new
  `<svg>`, the `🏷 VL` switch, a hidden tab (ResizeObserver) that names once it
  shows and lets its observer go, gestures (both renderers; a layout asked for
  during one stays hidden), the hit registration and its teardown, nothing left
  behind by an unmount before the first layout, the slow-layout log, the hover
  underline (no change on the container, none during a drag).
- `components/VisualizationPanel.test.tsx` — what the panel hands the layer per
  tab (metadata, display names, voltages, kV filter, the contingency and
  overloaded lines to name first, none on the N tab, none without a diagram,
  the same list from one render to the next) and `hooks/useDiagramHighlights.test.ts`
  — the nominal voltages it forwards.
- `utils/svg/vlInteractions.test.ts` (names drawn over the diagram) — a click or
  double-click on a name opens the SLD above the disk beneath it; a drag does not;
  an unknown voltage level is ignored; nothing while the proxy covers the diagram.
- `components/BranchLabelLayer.test.tsx` — no branch tooltip over a name.
- `uxConsistency.test.tsx` — the CSS contract (every native shape hidden under
  `[data-vl-labels]`, the underline, no cursor on the container, tokens only).
