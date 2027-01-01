# Action Overview Diagram

## Overview

The actions overview is the **Geo view of the Overflow Analysis & Actions tab** (its default view; 2026-12 — it was the Remedial action tab's "overview" before, see [Where it lives](#where-it-lives)). It renders the post-contingency (N-1) Network Area Diagram as a dimmed background and overlays **Google-Maps-style pins** — one per prioritised remedial action — anchored on the grid asset each action targets, and, once an analysis has built one, the overflow graph drawn over the same network ([interactive-overflow-analysis.md § 4](interactive-overflow-analysis.md)). The operator can see all suggested actions at a glance, single-click a pin to preview the full action card (a click on the card opens the action on the **Remedial action** tab), or double-click it to open its substation's post-action SLD.

Pins visually reflect the operator's triage decisions: **selected** (starred) actions are highlighted with a gold star above the pin, while **rejected** actions are dimmed with a red cross. **Simulated combined actions** (two unitary actions applied together) appear as a dedicated pin at the midpoint of a curved dashed connection linking the two constituent pins.

The sidebar feed reveals the recommender's suggestions **progressively** — the first few cards, then "Show N more" / "Show all" — but the overview keeps a pin for **every** suggestion. Pins whose card the feed currently lists carry the blue **feed badge**; the hidden suggestions' pins are drawn **translucent**, in their full severity colour, and clicking one reveals its card in the feed. See [Progressive reveal of the suggestions](#progressive-reveal-of-the-suggestions).

The map's floating panel (`OverflowGeoLayersPanel`, top-left) ends with the pins' section: the **📌 Action pins** toggle (on by default) with the pin counter, the feed-badge legend, the **Show unsimulated** checkbox and the **Combined only** checkbox (PIN-SCOPED — restricts the overview to combined-action pins + their two constituents dimmed for context); the overflow graph's layers and report threshold sit above it once a graph exists. The severity / action-type filters and the **Max-loading threshold** numeric input live in the shared sidebar `<ActionFilterRings>` strip (📍 – ring | ring | threshold), which the overview, the Action Feed, the Manual Selection modal, the Combine Actions modal and the hierarchical overflow iframe all read from. The wholesale relocation freed the overview banner from filter clutter and keeps every surface in lock-step on a single `ActionOverviewFilters` state owned by `App.tsx` — except `showCombinedOnly`, which is intentionally pin-only and never hides feed cards. See [Filtering](#filtering) below.

When **Show unsimulated** is enabled, scored-but-not-yet-simulated actions (those present in `result.action_scores` but absent from the simulated `actions` dict) are rendered as dimmed, dashed **un-simulated pins**. Hovering one reveals a score-metadata tooltip (type, score, rank-in-type, MW/tap start); double-clicking it kicks off the same manual-simulation code path the Manual Selection dropdown uses. See [Un-simulated action pin](#un-simulated-action-pin) below.

Selecting an action (its card in the sidebar feed, or its card in a pin's popover) opens it on the **Remedial action** tab, which focuses on that one action — its variant diagram. The ✕ of the tab label's chip ("Remedial Action: **\<action-id\> ✕**") closes it and comes back here.

```
┌────────────────────────────────────────────────────────────────────────────┐
│  [Context] [Network (N)] [Contingency (N-1)] [Overflow Analysis & Actions] [Remedial action] │
├────────────────────────────────────────────────────────────────────────────┤
│  Sidebar: ⚡ Contingency | ⚠ Overloads | 📍 – ◉◉◉◉ | ▭▭▭▭▭▭▭ | 150 %     │
├────────────────────────────────────────────────────────────────────────────┤
│ ┌ OVERFLOW LAYERS ──────┐                          [Geo][Hierarchical]     │
│ │ (layers, threshold —  │                                                  │
│ │  once a graph exists) │   Background: N-1 NAD (dimmed)                   │
│ │ ☑ 📌 Action pins  7(+3)│   + the overflow graph, when there is one       │
│ │   ▣ 3 in feed          │                                                 │
│ │   ☑ Show unsimulated   │                                                 │
│ │   ☐ Combined only      │                                                 │
│ └───────────────────────┘                                                  │
│                                                                            │
│         ┌──────┐                                                           │
│      ★  │ 73%  │   ← green pin, selected (gold star)                      │
│         └──┬───┘                                                           │
│            │ points at line mid-point                                       │
│         ┌──────┐▣                                                          │
│         │ 61%  │   ← suggestion whose card the feed lists (feed badge)     │
│         └──┬───┘                                                           │
│         ┌┄┄┄┄┄┄┐                                                           │
│         ┊ 88%  ┊   ← suggestion not listed yet (translucent, colour kept)  │
│         └┄┄┬┄┄┄┘                                                           │
│         ┌──────┐                                                           │
│      ✕  │ 99%  │   ← red pin, rejected (cross, dimmed)                    │
│         └──┬───┘                                                           │
│            │                                                               │
│         ┌╌╌╌╌╌╌┐                                                           │
│         │  ?   │    ← un-simulated pin (dashed, grey, opacity 0.5)        │
│         └╌╌┬╌╌╌┘                                                           │
│            │                                                               │
│        ╭───────────╮                                                       │
│     pin A ╌╌╌ + ╌╌╌ pin B   ← combined pin on curve                       │
│        ╰───────────╯                                                       │
│                                                                            │
│   Zoom: +  Unzoom  -                                          [🗺️ Legend]  │
│   🔍 Focus asset...                                                        │
│                                                                            │
└────────────────────────────────────────────────────────────────────────────┘
```

## Where it lives

Until 2026-12 the overview was the **Remedial action** tab's content while no action was selected ("Remedial action: overview"), and the Overflow Analysis tab sat last with its Geo view drawing the graph over the same dimmed N-1 diagram. The two merged: the tabs read **Context | Network (N) | Contingency (N-1) | Overflow Analysis & Actions | Remedial action** (`components/VisualizationTabBar.tsx`), the Overflow Analysis & Actions tab opens on its Geo view (`hooks/useOverflowLayout.ts`, `DEFAULT_OVERFLOW_LAYOUT`) — `components/OverflowGeoView.tsx`, which carries everything the overview did — and the Remedial action tab focuses on one action.

- **Before any graph** — no analysis yet, or only manual actions: the tab is available as soon as the N-1 diagram is; the view shows the network and the pins, its panel reduced to the pins (titled *Action pins*), with no Hierarchical / Geo toggle. While the analysis runs, a notice at the top says its graph will be drawn there.
- **📊 Show prioritized actions** opens this tab (`useAnalysis.handleDisplayPrioritizedActions` → `'overflow'`), where the new suggestions are pinned.
- **The Remedial action tab without an action** shows an empty state (`action-tab-empty`) pointing to a card in the feed or a pin's card, with a button back here (`action-tab-open-overflow`).
- **A simulation that lands while the operator is on this tab** — an un-simulated pin double-clicked, a Manual Selection, an SLD edit — selects the action without leaving: its pin appears and the **Remedial action** tab glows (`.tab-attention`, `useDiagrams.actionAttention`, the N-1 tab's glow) until visited. A click on an action card (feed or popover) still opens the Remedial action tab.
- **Detached**: the overflow tab is the 'overflow' slot of the tied-tabs sync (`useTiedTabsSync`), its Tie button in the Geo view's control cluster.
- **Replaying an older log**: a `diagram_tab_changed { tab: 'action' }` recorded while no action was selected opened the overview — replay it as `{ tab: 'overflow' }` (the Geo view). The `overview_*` events keep their meaning ([interaction-logging.md](interaction-logging.md)).

### On the Contingency (N-1) tab too

The same pins can show on the **Contingency (N-1)** tab, over its live network — not dimmed: it stays the contingency state view (`components/ContingencyActionPins.tsx`).

- **On as they appear**: the moment pins exist (an analysis, a first manual simulation, a session reload), the tab shows them and its **Pins** switch is on — the operator sees them come and where they are (`useContingencyPinsArrival` → `useDiagrams.handleContingencyPinsArrived`). Each appearance does it again: a new contingency clears the actions, its analysis brings pins back on.
- **The Pins switch**: under Values in the tab's top-right stack, shown once there are pins. Turning it off is the operator's call and holds until pins appear again or the next study (`useDiagrams.contingencyPinsShown` / `handleContingencyPinsToggle`), logged as `contingency_pins_toggled { enabled }`.
- **The setting**: **Action pins on the Contingency tab as they appear** (Settings → Configurations, `contingency_pins_on_arrival` in the user config, **on** by default). Unticked, pins appear with the switch off. The study's `view_state` records it (`contingency_pins`). It replaces `show_pins_on_contingency` (off by default, Dec 2026), which every save wrote whether chosen or not — a stored value of that key is ignored.
- **Same pins, same gestures**: the shared filters (Show unsimulated, Combined only, the sidebar rings), the feed badges, the card on a click, the post-action SLD on a double-click, the simulation of an un-simulated pin. The pin layer, its gestures and its card are one piece the Geo view shares (`hooks/useActionPinLayer.ts`, `components/PinCardPopover.tsx`), so the events are the Geo view's (`overview_pin_clicked`, …).
- **A simulation that lands while the tab shows its pins** keeps the operator there, as on Overflow Analysis & Actions: the new pin appears and the Remedial action tab glows. With the pins hidden, the Remedial action tab opens as before.
- **During a pan / zoom** the canvas gesture proxy draws the network, not the pins: they leave with the gesture and come back as it settles, as the value labels do.
- **The live N-1 SVG carries them**, and two things copy it: the action-variant fast path (`svgPatch.cloneBaseSvg`) and the Geo view (`prepareDimmedNad`). Both drop the pin layer from their copy (`removeActionPinLayers`).

---

## Visual stack

The SVG layers are ordered as follows (back to front):

| Layer | Content | Opacity | Purpose |
|---|---|---|---|
| 1. `.nad-overview-highlight-layer` | Clone of contingency + overloaded edges | 1.0 | Matches N-1 tab halos (yellow contingency, brick-orange overloads) |
| 2. Original NAD content | All voltage-level nodes, edges, labels | 1.0 | The actual network diagram |
| 3. `.nad-overview-dim-rect` | White `<rect>` covering the entire viewBox | 0.65 | Dims the network + highlight halos so pins pop |
| 4. `.nad-action-overview-pins` | Teardrop pins + combined curves + un-simulated layer | 1.0 | Unitary pins, status symbols, combined curves + midpoint pins, dashed un-simulated previews |

Highlights are placed **behind** the NAD content (same background-layer pattern as the N-1 tab) so the halo peeks out around the line strokes. The dim rect sits on top of both, and pins ride above everything. Combined-action curves and un-simulated `.nad-action-overview-pin-unsimulated` glyphs also sit in the pin layer (above the dim rect) so they render vivid even against the dimmed NAD.

### Why a `<rect>` instead of `<g opacity>` or CSS opacity?

Earlier iterations tried two approaches that both failed on large grids (11k+ elements, ~43k SVG children):

1. **SVG transparency group** (`<g opacity="0.35">`): Forces Chrome to rasterise every child into an intermediate buffer before compositing — ~31s Layerize penalty.
2. **CSS per-child opacity** (`.nad-overview-dimmed > * { opacity: 0.35 }`): Each child element with `opacity < 1` creates its own stacking context — ~25s Layerize penalty.

The single white `<rect>` overlay (`opacity: 0.65`) achieves the same dim effect at zero compositing cost because the browser only needs to paint one extra element with no stacking contexts.

---

## Pin anatomy

### Unitary action pin

Each unitary pin is an SVG `<g>` with the following structure:

```
<g class="nad-action-overview-pin" transform="translate(x y)" data-action-id="..."
   opacity="0.55">                                       ← if rejected (0.45 if the feed hides its card)
  <g class="nad-action-overview-pin-body" transform="scale(k)">
    <title>action id — description — max loading XX.X%</title>
    <path d="M ... A ... L 0 0 Z"  fill="..."  stroke="..." />  ← teardrop
    <circle cx="0" cy="..." r="..."  fill="#fff" fill-opacity="0.92" />  ← inner disc
    <text fill="#1f2937" font-weight="800">73%</text>            ← label
    <path d="M ... Z"  fill="#eab308" />                         ← star (selected only)
    <path d="M ... Z"  fill="#ef4444" />                         ← cross (rejected only)
    <g class="cs4g-pin-feed-badge">                              ← feed badge (card listed in the feed)
      <title>Card shown in the action feed</title>
      <circle fill="#1e40af" stroke="#fff" />                    ← brand-blue disc on the bubble's upper-right rim
      <rect fill="#fff" /> <rect fill="#1e40af" />               ← white card glyph + one text line
    </g>
  </g>
</g>
```

A pin moved off its anchor to stay visible ([Overlapping pins](#overlapping-pins)) gains a leader line and an anchor dot, and its glyph moves inside an offset group:

```
<g class="nad-action-overview-pin" transform="translate(anchorX anchorY)" …>
  <line class="cs4g-pin-leader" x1="0" y1="0" x2="dx" y2="dy" />   ← anchor → pin tip
  <circle class="cs4g-pin-anchor" r="…" />                         ← dot on the anchor
  <g class="cs4g-pin-offset" transform="translate(dx dy)">
    <g class="nad-action-overview-pin-body" transform="scale(k)">…</g>
  </g>
</g>
```

The outer group also carries `data-selected` / `data-rejected` / `data-feed="shown" | "hidden"` sentinels for tests and the overflow overlay.

### Un-simulated action pin

Scored-but-not-yet-simulated actions — those present in `result.action_scores` but absent from the simulated `actions` dict — are rendered in a dedicated dimmed layer when the **Show unsimulated** filter toggle is enabled:

```
<g class="nad-action-overview-pin nad-action-overview-pin-unsimulated"
   transform="translate(x y)" data-action-id="..." data-unsimulated="true"
   opacity="0.5">
  <g class="nad-action-overview-pin-body" transform="scale(k)">
    <title>
      LINE_A — not yet simulated (double-click to run)
      Type: line_disconnection
      Score: 0.82 — rank 3 of 12 (max 0.95)
      MW start: 24.5 MW            ← only for LS / curtailment
      Tap start: 0 (range -8 … 8)  ← only for PST
    </title>
    <path d="..." fill="#c8cdd2" stroke="#6b7280" stroke-width="..."
          stroke-dasharray="..." />  ← dashed stroke distinguishes from simulated
    <circle ... fill="#fff" />       ← inner disc
    <text>?</text>                    ← placeholder label (no rho_after yet)
  </g>
</g>
```

Resolution: anchors go through `resolveActionAnchor` with a minimal `ActionDetail` stub, which falls back on edge/VL lookups keyed on the id alone — the same resolution the score table uses for line / coupling / PST actions. An injection's id names a generator or a load (`redispatch_G_…`, `load_shedding_L_…`, `curtail_…`), which the NAD's metadata does not know: such a pin sits on the voltage level the recommender scored it on, its score params' `substation` (`action_scores[type].params[id].substation`, a voltage-level id on pypowsybl grids), carried as `UnsimulatedActionScoreInfo.substation` (`scoredNodeAnchor`) — where the simulated pin will sit too (its `*_details[].voltage_level_id`). Before 2026-12 those pins were dropped, so a scored injection could not be simulated from the map. Items that resolve neither way are silently skipped.

Behaviour:
- The pin body uses the **grey** severity palette (no `rho_after` is available).
- A **dashed stroke pattern** visually distinguishes them from solid-outline simulated pins.
- The whole group renders at `opacity: 0.5` so the eye immediately reads them as "not yet evaluated".
- Ids already present in the simulated `actions` dict are **skipped** so a given action never produces both a simulated and an un-simulated pin.
- A **single click** opens the standard `ActionCardPopover` preview (minimal since no card details exist yet).
- A **double click** invokes `onUnsimulatedPinDoubleClick` → `onSimulateUnsimulatedAction(actionId)` in `App.tsx` → same code path as Manual Selection in the ActionFeed dropdown. After the simulation completes the pin is re-coloured with its real severity (regression-guarded by `OverflowGeoView.pins.test.tsx`).

The score info (`type`, `score`, `rankInType`, `countInType`, `maxScoreInType`, optional `mwStart` / `tapStart` for the tooltip, `substation` for the anchor) is wired by `App.tsx`, which flattens `result.action_scores` per type bucket, ranks within each bucket, and forwards the `UnsimulatedActionScoreInfo` map through `VisualizationPanel` → `OverflowGeoView` → `useOverviewPins` → `buildUnsimulatedActionPins`. When no score info is available the tooltip falls back to `"<id> — not yet simulated (double-click to run)"`.

### Filter-dimmed constituent pin

When a combined action passes the category/threshold/action-type filter but one of its constituent unitary actions does not, the constituent pin is kept visible but **dimmed** so the combined pin's link still has a visible endpoint to anchor on. It carries:

- `data-dimmed-by-filter="true"` attribute on the pin `<g>`,
- the **dimmed-severity fill** (`severityFillDimmed[severity]`, same palette as rejected pins),
- `opacity: 0.4` on the outer group (compared to 0.55 for rejected pins),
- no status symbol (neither star nor cross).

This "context-not-first-class-action" read is intentional: the operator sees the whole combination at a glance without being misled into thinking the constituents individually passed the filter.

### Combined action pin

Simulated combined actions (a key containing `+` in the `actions` dict) have a pin of their own amid the pins of their actions, a dashed link to each. Two actions are joined by a curve, off the straight line that often is the branch they share, with the pin on its middle; three or more are joined to the pin at their centre by straight links:

```
<!-- Two actions: a dashed curve from pin A to pin B. More: one dashed link each -->
<path class="nad-combined-action-curve" d="M ... Q ... ..."
      stroke="#28a745" stroke-width="5" stroke-dasharray="..." />

<!-- The combination's pin -->
<g class="nad-action-overview-pin nad-combined-action-pin" transform="translate(mx my)"
   data-action-id="actionA+actionB">
  <g class="nad-action-overview-pin-body" transform="scale(k)">
    <title>actionA + actionB — description — max loading XX.X%</title>
    <path d="..."  fill="#28a745" />           ← teardrop (severity colour)
    <circle ... fill="#fff" />                  ← inner disc
    <text>45%</text>                            ← label
    <circle fill="#28a745" stroke="white" />    ← "+" badge circle
    <text fill="white">+</text>                 ← "+" badge text
    <g class="cs4g-pin-feed-badge">…</g>        ← feed badge (its card listed in the feed)
  </g>
</g>
```

The curve stroke width is read from the first edge path in the SVG (`.nad-edge-paths path`) so it matches the underlying network edges exactly. No dynamic rescaling is applied — curves live in SVG-space and scale naturally with the viewBox.

### Severity palette

Mirrors the `ActionCard` sidebar palette exactly:

| Severity | Fill colour | Highlighted (selected) | Dimmed (rejected) | Condition |
|---|---|---|---|---|
| green | `#28a745` | `#1e9e3a` | `#a3c9ab` | `max_rho ≤ monitoringFactor - 0.05` |
| orange | `#f0ad4e` | `#e89e20` | `#dcd0b8` | `monitoringFactor - 0.05 < max_rho ≤ monitoringFactor` |
| red | `#dc3545` | `#c82333` | `#d4a5ab` | `max_rho > monitoringFactor` |
| grey | `#9ca3af` | `#7b8a96` | `#c8cdd2` | Load-flow divergent or islanding detected |

The label text always uses dark slate `#1f2937` for contrast on both the white inner disc and the coloured teardrop.

### Selection / rejection status symbols

| Status | Visual treatment |
|---|---|
| **Selected** (starred) | Highlighted fill + gold border (`#eab308`) on teardrop + gold 5-pointed star above the bubble |
| **Rejected** | Dimmed fill + red cross (`#ef4444`) above the bubble + whole pin group at `opacity: 0.55` |
| **Suggested, card in the feed** | Standard severity fill + the **feed badge** — a brand-blue disc (`#1e40af`) carrying a white card glyph, on the bubble's upper-right rim |
| **Suggested, card hidden** (progressive reveal) | Standard severity fill, no symbol, whole pin **translucent** (`opacity: 0.45`, `FEED_HIDDEN_OPACITY`); back to near-opaque on hover. Not the washed-out palette of rejected / un-simulated / filter-dimmed pins: the colour still tells the action's outcome |
| **Neutral** (no reveal wired, e.g. isolated tests) | Standard severity fill, no symbol, full opacity |

All three symbols are rendered inside the `.nad-action-overview-pin-body` group, so they scale with the pin on zoom. Every pin whose card is in the feed therefore carries a symbol — the star (Selected Actions), the cross (Rejected tab) or the feed badge (Suggested Actions list) — while the suggestions hidden behind "Show N more" carry none and are drawn translucent. The star / cross slot sits at the top of the bubble; the feed badge sits clear of it, and of a combined pin's "+" badge. A hidden combined pair fades its curve with its pin. The glyph comes from the shared `pinGlyph.js` (`appendFeedBadge`, `FEED_HIDDEN_OPACITY`, `createPinGlyph`'s `feed: 'shown' | 'hidden'`), so the overflow-graph pins draw the identical badge and translucency.

### Pin sizing

Base radius is read from the first VL circle in the SVG (`svg.querySelector('.nad-vl-nodes circle[r]').r`), so pins match voltage-level glyphs at normal zoom. A **screen-constant floor** (`PIN_MIN_SCREEN_RADIUS_PX = 22px`) is enforced: as the operator zooms out, `rescaleActionOverviewPins` upscales the `.nad-action-overview-pin-body` `scale()` transform so pins stay at least 22 screen pixels tall. An additional floor of 1/50th of the viewBox extent prevents pins from shrinking below a minimum proportion of the diagram.

The rescaler is driven by a `MutationObserver` on the SVG's `viewBox` attribute, rAF-throttled to avoid forced layouts during rapid wheel-zoom bursts (the source of the "Page ne répondant pas" lag on large grids).

### Pin anchor resolution

For each action, the anchor position is resolved in this order:

1. **Load shedding / curtailment / redispatch** → `voltage_level_id` from the first entry of `load_shedding_details`, `curtailment_details`, or (for redispatching) the generator's `voltage_level_id` from `redispatch_details` (direct VL node lookup, same pattern)
2. **Line / PST target** → mid-point of the edge's two node endpoints (via `getActionTargetLines`)
3. **Voltage-level target** → node (x, y) coordinate (via `getActionTargetVoltageLevels`)
4. **Fallback: `max_rho_line`** → mid-point of the line that carries the highest loading after the action

Actions whose asset cannot be located in the metadata are silently skipped.

### Overlapping pins

Pins crowd wherever several actions target nearby equipment — the same line, or voltage levels a few units apart in one substation. Every pin stays visible and clickable:

- Each pin group sits on its **true anchor** (`translate(x y)`); the data layer no longer nudges colocated pins.
- `spreadPins(anchors, r)` (shared `utils/svg/pinGlyph.js`) keeps every pin whose footprint is clear on its anchor. It regroups the ones whose footprints overlap — `SPREAD_PITCH_X` × `SPREAD_PITCH_Y` = 2.4 × 3.5 radii, the teardrop plus its badge and symbol slot — into compact rows just above their cluster, merging clusters until no two pins overlap. Lowest anchors go to the bottom row, and each row is in anchor x order, so leaders stay short and seldom cross.
- `setPinOffset(doc, g, dx, dy, r)` moves the glyph (wrapped in `.cs4g-pin-offset`) and draws a thin leader line (`.cs4g-pin-leader`, 1.5 px, non-scaling) from a small dot on the anchor (`.cs4g-pin-anchor`) to the pin tip; (0, 0) puts the pin back.
- Pins are screen-constant here (22 px minimum radius), so how many crowd depends on the zoom: the layout is recomputed at the current pin size on every rescale (`rescaleActionOverviewPins` → `spreadOverviewPins`). Zooming in splits the clusters and returns pins to their anchors.
- Unitary, combined (anchored amid their actions' pins) and un-simulated pins all take part; the links still join the actions' anchors.
- The click popover is placed against the glyph (`.cs4g-pin-offset`), not the leader.

The overflow-graph overlay runs the same `spreadPins` / `setPinOffset` once per render: its pins scale with the graph, so one layout holds at every zoom.

### Combined action detection

Simulated combined actions are identified by scanning the `actions` dict for keys containing `+` (e.g. `"disco_X+reco_Y"`). The key is split on `+` to locate the unitary pins of its actions, whatever their number; when one of them has none, the combination has none either. Only **simulated** combinations produce combined pins — those only estimated from the superposition theorem (which live in `combined_actions` but not in `actions`) are not rendered on the overview.

`combinedPinLinks(ends)` (shared `utils/svg/pinGlyph.js`, used by the overflow graph's overlay too) places the pin. Between two actions: the middle of a quadratic Bezier curve whose control point is offset perpendicular to the line between their pins (30% of inter-pin distance). Among more: their centre.

---

## Filtering

Filtering state is captured in a single `ActionOverviewFilters` object owned by `App.tsx` and piped through `VisualizationPanel` into both `OverflowGeoView` and `ActionFeed`. A card hidden in the feed is also hidden on the overview, and vice-versa.

```ts
interface ActionOverviewFilters {
    categories: Record<'green' | 'orange' | 'red' | 'grey', boolean>;
    threshold: number;            // ratio, e.g. 1.5 = 150 %
    showUnsimulated: boolean;
    actionType: 'all' | 'disco' | 'reco' | 'ls' | 'rc' | 'redispatch' | 'open' | 'close' | 'pst';
    /** Pin-only: hide everything except combined pins + those of their actions. */
    showCombinedOnly: boolean;
}
```

Default values: all four categories enabled, threshold `1.5`, `showUnsimulated: false`, `actionType: 'all'`, `showCombinedOnly: false`.

### Severity categories

Four toggles map 1:1 to the teardrop colour buckets:

| Chip | Colour | Meaning | Condition |
|---|---|---|---|
| Solves overload | green | `max_rho ≤ monitoringFactor - 0.05` | |
| Low margin | orange | `monitoringFactor - 0.05 < max_rho ≤ monitoringFactor` | |
| Still overloaded | red | `max_rho > monitoringFactor` | |
| Divergent / islanded | grey | `non_convergence || is_islanded \|\| max_rho == null` | |

Disabling a chip hides every pin in that bucket AND every sidebar card in that bucket. `All` and `None` bulk-apply to all four.

### Threshold spinner

A compact integer-percent number input (0–300 % step 1, stored as the fraction `1.0 = 100 %`) sits at the right end of the shared `<ActionFilterRings>` strip. The native spinner arrows are suppressed via inline `appearance: textfield` + a `::-webkit-inner-spin-button` rule in `App.css` so the column stays exactly three digits wide (real-world max-loading sits well under 200 %, never 1000 %); the leading ⚡ glyph that lived next to it was removed when ⚡ was promoted to the Contingency pictogram.

Any action whose **simulated** `max_rho` (or, when missing, the **estimated** `max_rho` reported by the recommender) is strictly greater than the threshold is hidden. The fallback precedence mirrors the severity bucket — both filters classify off the same value — so a row hides under the same conditions in the overview pins, the Action Feed cards, the Manual Selection score table and the Combine Actions Computed Pairs table (every surface routes through `rowPassesActionFilters` in `utils/actionTypes.ts`, or the equivalent inline check in `CombinedActionsModal.filteredComputedPairsList`). Actions with `max_rho == null` AND `estimated_max_rho == null` (divergent / islanded — all in the grey bucket) **bypass** the threshold so non-numeric outcomes remain visible whenever the grey category is enabled. **An action the operator played by hand (`is_manual`) is never hidden by the severity / max-loading filter** (`actionPassesOverviewFilter` returns `true` for it, so the Action Feed, its "N actions hidden" hint and the pins agree): the filter trims recommendations, and a simulation the operator just ran must show a card whatever it did — a 165 % overload past the 150 % cap used to leave no card, and the hint counted it as a hidden *suggestion*, which also suppressed **Analyze & Suggest**. The action-type chip still applies to it.

### Action-type chip row

Single-select chip row (`ALL / DISCO / RECO / LS / RC / OPEN / CLOSE / PST`) rendered by the shared `<ActionTypeFilterChips>` component. Behind the chip is the pure classifier `classifyActionType(actionId, description, scoreType)` in `utils/actionTypes.ts`, consulted by three UI surfaces (overview, feed, Combine Actions) to guarantee they never drift:

- The classifier's **coupling detector** (`isCouplingSignal`) checks id/type/description for `coupling`, `busbar`, `noeud`, `node_merging`, `node_splitting`, and the French `"du poste '<X>'"` marker.
- The earlier `"poste" + "ouverture"` rule was replaced in PR #105 after it mis-classified line-opening actions with descriptions like `"... DJ_OC dans le poste POSTE"`. The new signal, `/du poste\s+['"]/`, correctly targets the coupling phrasing only.
- A dedicated regression fixes a related issue where `"Ouverture … dans le poste"` was being routed to `open` instead of `disco`; the action-type commit `f356c2e` pins the expected bucket in `actionTypes.test.ts`.
- OPEN/CLOSE land in their buckets only when the coupling signal is also present — otherwise `ouverture` / `fermeture` descriptors route to DISCO / RECO.

For **combined-action pins**, the chip filter is satisfied if **any** of their actions matches the active token (combinations are inherently multi-type, so requiring all of them would surprise the operator).

### Protected constituent pins

The pin-building memo runs in **three passes** so combined-action constituents are kept visible even when they individually fail the filter:

1. Build every unitary pin **unfiltered** (`buildActionOverviewPins` without the `overviewFilter` arg).
2. Build combined pins from the unfiltered set, then drop those that fail the category/threshold/action-type filter themselves.
3. Compute the `protectedIds` set = all unitary ids referenced by any surviving combined pin.
4. Re-filter the unitary pins: passing pins go through as-is; `protectedIds` entries that fail come through with `dimmedByFilter: true`; everything else is dropped.

This keeps the visual grammar intact: every link of a combined pin has its visible endpoint, and the operator sees the filter narrowing the view to "what matters under the current criteria" without breaking the topology of the combined pins that matter.

### Combined-only toggle (`showCombinedOnly`)

A pin-scoped checkbox in the filter header restricts the overview to **combined-action pins + the pins of their actions** (these come through dimmed via the same `dimmedByFilter` flag the protected-constituent path uses). Solo unitary pins and every un-simulated pin disappear so the operator can focus on the recommender's multi-action remediations without scrolling past every standalone pin.

When `showCombinedOnly: true`:
- Combined pins still go through their own severity / threshold / action-type filter (one that fails its own filter is dropped, and so are the pins of its actions — nothing protects them).
- Unitary pins are emitted **only** when their id is in `protectedIds` (i.e. constituent of at least one passing combined pin), and always with `dimmedByFilter: true`.
- The un-simulated pin layer (`buildUnsimulatedActionPins`) short-circuits to `[]` — an un-simulated action has no simulated combination.

The flag is **pin-only**: the sidebar `ActionFeed` does NOT consult it, so cards remain visible even when the overview is restricted to combinations (the *Combine Actions* window lists them). This asymmetry is intentional — the toggle is a focusing aid for the network view, not a global filter.

The same flag drives the overflow-graph iframe via the shared `cs4g:filters` postMessage envelope; see `docs/features/interactive-overflow-analysis.md` §7 for the wire-format and round-trip contract.

### Shared predicate

`actionPassesOverviewFilter(details, monitoringFactor, categoryEnabled, threshold)` (exported from `utils/svgUtils.ts`) is the single predicate used by:

- `buildActionOverviewPins` (optional `overviewFilter` param, new in PR #105)
- `hooks/useOverviewPins.ts` (the three-pass pin build above)
- `ActionFeed.tsx` (sidebar card filtering)

The action-type check (`matchesActionTypeFilter`) is applied on top of this shared predicate at each call site. This lock-step is the reason a card and a pin can never disagree about visibility.

### Interaction logging

Each filter adjustment emits an `overview_filter_changed` event with the `kind` (`category` / `categories_bulk` / `threshold` / `action_type` / `combined_only`) plus kind-specific payload (the `combined_only` variant carries `{ enabled: boolean }`). Toggling unsimulated fires `overview_unsimulated_toggled`, and simulating an un-simulated pin via double-click fires `overview_unsimulated_pin_simulated`. See `docs/features/interaction-logging.md` for the replay contract.

---

## Interactions

### Auto-zoom on open

The view frames a **fit rectangle** that encloses:
- the contingency edge endpoints,
- all overloaded-line edge endpoints,
- every unitary pin position,
- every combined pin position,
- every **un-simulated pin position** (only contributes when `showUnsimulated` is on),
- the overflow graph's nodes, once there is a graph (`overflowGeoFitRect`, united with the rest),

padded by 5% on each side. This rectangle is set as the initial `viewBox` via `usePanZoom` so the operator always opens on a meaningful frame.

The fit rectangle is recomputed when those inputs change and kept **by value**: a re-render with the same frame (a star, a reject) does not move the view, a new pin outside it re-frames to show it. Coming back to the tab keeps the operator's zoom (the overview used to re-fit each time it re-appeared after an action drill-down; it now lives in its own tab).

### Pan, zoom, and inspect

The overview mounts its own `usePanZoom` instance (independent from the N-1 and action tabs):
- **Wheel zoom** + **drag pan**: handled by the hook's event listeners, active only when `visible && svgReady`.
- **Zoom +/−/Fit buttons**: rendered in the bottom-left control cluster. Fit restores the auto-fit rectangle and clears the `lastFocusedRef` so a subsequent asset focus works on the same id.
- **Inspect search field**: local to the overview. Typing / selecting an equipment id pans and zooms onto it via `computeEquipmentFitRect`. The focus is "consume-once" (mirrors `useDiagrams`'s `lastZoomState` pattern) so wheel-zoom after an asset focus does NOT snap back. The search matches an element by its **displayed name** (e.g. `LESQUIVE 400kV`) as well as its raw id, via `utils/inspectables.ts:filterInspectables(items, query, displayName?, limit)` — shared with every other inspect surface so they stay in lock-step.

### Single-click on a pin → card popover

A single click (deferred by 250ms to distinguish from double-click) opens a floating **ActionCardPopover** anchored near the pin. The popover renders the **same `ActionCard` component** the sidebar feed uses (see [Card sharing](#card-sharing) below).

Popover placement is computed by `utils/popoverPlacement.ts`:
- **Vertical**: below the pin if there's room, above if not (uses CSS `bottom` for above-placement so the bottom edge anchors at the pin regardless of popover height).
- **Horizontal**: left-aligned if pin is in the left viewport third, right-aligned if in the right third, centred otherwise. Always clamped to viewport edges.

Dismissed on: Escape, outside click, the ✕ button, card body click, or when `visible` flips false.

The same single click also scrolls the sidebar feed to the action's card (`onPinPreview` → `useSuggestionReveal.previewAction` → `scrollTarget`). When the card is hidden by the progressive reveal, the click first reveals it in the Suggested Actions list, at its rank, then scrolls to it — exactly as for a card already listed.

### Double-click on a pin → its post-action SLD

A double-click (detected via the browser's click + dblclick sequence; the 250ms single-click timer is cancelled) closes any open popover and opens the SLD of the substation the action sits on, on its post-action sub-tab — as on the hierarchical view (`onPinDoubleClick` = App's `handleOverflowPinDoubleClick`, logged `overflow_pin_double_clicked`; the substation comes from the hierarchical view's pin payload, `buildOverflowPinPayload`). A pin whose substation is unknown drills into the action instead: `onActionSelect(actionId)` on the Remedial action tab, logged `overview_pin_double_clicked` (the overview's double-click before the merge).

Opening the action itself is a click on its card — in the popover, or in the feed. That selects it (revealing its card when the progressive reveal hides it, then scrolling the feed to it) and opens the **Remedial action** tab on its variant diagram.

### Returning to the overview

On the Remedial action tab the label reads **"Remedial Action: \<chip\>"** where `<chip>` is a pink clickable badge around the action id with a ✕ circle. Clicking it closes the action (`onActionSelect(null)`) and goes back to Overflow Analysis & Actions (unless that tab is detached), at the zoom the operator left it.

### Double-click on an un-simulated pin → manual simulation

Un-simulated pins (dashed, grey, dimmed) intercept the double-click gesture via `onUnsimulatedPinDoubleClick` before it reaches the standard `onPinDoubleClick` path. The callback fires `onSimulateUnsimulatedAction(actionId)` in the parent, which runs the exact same code path as the Manual Selection dropdown in the ActionFeed. The logger records `overview_unsimulated_pin_simulated`. Once the simulation completes, the action appears in the `actions` dict and the pin swaps out of the dimmed un-simulated layer into the standard severity palette on the next render — regression-guarded by `OverflowGeoView.pins.test.tsx` (pin re-colour after double-click → completion). The operator stays on the tab: the action is selected without switching (`useDiagrams.handleActionSelect`, a forced select while the tab is `'overflow'`) and the **Remedial action** tab glows until visited.

---

## Progressive reveal of the suggestions

After **📊 Show prioritized actions** — the button's subtitle tells how many were found ("15 prioritized actions found") — the sidebar's Suggested Actions list shows only the first `n` cards (in feed order: max loading ascending, load-flow faults last, shared filters applied), where `n` is the **Suggestions Shown at First** setting (Settings → Recommender; default 3). A bar under the list reads "3 of 15 suggestions shown" and offers:

- **Show N more** — reveals the next `n` hidden cards (fewer when fewer remain);
- **Show all** — reveals every remaining card (offered while more than `n` are hidden).

**While the analysis runs**, the button is there as soon as the suggestions are found, before they are simulated (`components/AnalysisStatusSlot.tsx`, which says the stage under way: *searching for actions*, *simulating N actions*, *d/N actions assessed*). Once pressed, the list names those still simulated under the cards, as many as it has room for among its `n` (`components/PendingSuggestions.tsx`: the pictogram of the type, the title its card will have, *simulating…*; *and N more* for the others, named on hover), and each card takes its place when it is ready. Those the operator already has, rejected, or hides with the action-type filter are not named. With *require a first guess*, nothing is named before it.

The Compare Actions table's footer carries the same bar while suggestions stay hidden ([`action-card.md`](action-card.md) § "Compare Actions"): the table lists the revealed suggestions, so the operator reveals more of them from the table without going back to the feed.

The pin layers ignore the reveal: the overview and the overflow-graph overlay keep one pin per suggestion. Pins whose card the list shows carry the [feed badge](#selection--rejection-status-symbols), the hidden suggestions' pins are translucent (colour kept, near-opaque on hover), and the overview header counts the listed ones ("▣ 3 in feed", with a tooltip explaining the badge — shown while at least one pin carries it). A click on the pin of a hidden suggestion reveals that one card (not the ones ranked above it); a selection reveals it too (pin double-click, the popover's card body), since the action under review always has its card in the feed. Revealed cards keep their rank in the full list, so a card revealed from a pin reads e.g. "#12".

The window is count-based: starring or rejecting a listed card moves it to Selected Actions / the Rejected tab and the next suggestion takes its place, so the list keeps showing `n` cards. It restarts at the first `n` cards on every new batch of suggestions — a new analysis run, a session reload, a cleared study (a batch is one `result.action_scores` object) — and not on star / reject / re-simulation edits. Until the operator reveals more, the window follows the setting live.

| Piece | Role |
|---|---|
| `hooks/useSuggestionReveal.ts` | Reveal state (window size + cards revealed one by one), the feed `scrollTarget` and the pin-preview handler; returns the `SuggestionRevealControls` the feed reads and both pin layers read as a `FeedRevealState` (`displayedIds` / `hiddenIds`, `types.ts`). Owned by `App.tsx`. |
| `utils/feedEntries.ts` | Pure feed ordering (`sortFeedEntries`, `passesFeedFilters`) shared by `ActionFeed` and the hook, so the pins and the list agree on which cards are shown; reveal-window maths (`revealWindow`, `nextRevealCount`). |
| `components/SuggestionRevealBar.tsx` | The "N of M shown · Show N more · Show all" bar — under the Suggested list, and in the Compare Actions table's footer (test ids prefixed `compare-`). |
| `utils/svg/pinGlyph.js` | `appendFeedBadge`, `FEED_HIDDEN_OPACITY` and the `feed: 'shown' \| 'hidden'` option of `createPinGlyph` (overview pins and overflow overlay alike; the overlay payload carries `feed` per pin); `spreadPins` / `setPinOffset` keep crowded pins visible ([Overlapping pins](#overlapping-pins)). |

The two buttons (in the feed or the Compare table) log `suggestions_show_more` `{ step, n_shown }` and `suggestions_show_all` `{ n_shown }` (see `docs/features/interaction-logging.md`). The setting is persisted with the other recommender settings (user config, session `configuration.n_initial_suggestions`, `config_loaded` / `settings_applied` payloads); the reveal state itself is not saved — a reloaded session lists the first `n` cards again.

---

## Card sharing

Both the sidebar feed and the pin-click popover render the **same `ActionCard` component** from `components/ActionCard.tsx`. The popover-specific chrome (floating frame, close button, shadow, no-op stubs for re-simulate/edit controls) is encapsulated in `components/ActionCardPopover.tsx`, so adding or renaming a field on `ActionCard` only requires updating two call-sites (the feed render + the popover wrapper), never parallel implementations.

All text in the `ActionCard` uses a uniform **12px** font size for the title, description, and footer ("Loading after:", "Max loading:") so the card stays compact in both the sidebar feed and the popover.

---

## Files

| File | Responsibility |
|---|---|
| `components/OverflowGeoView.tsx` | The view (Overflow Analysis & Actions, Geo): SVG injection, dim rect, highlights, pins, combined pins, un-simulated pins, pan/zoom, fit, inspect, Tie, popover, the overflow graph layer, the status / hint |
| `hooks/useOverviewPins.ts` | The pins, filtered by the shared `ActionOverviewFilters` (three-pass build protecting combined constituents, un-simulated pins) |
| `hooks/usePinPopover.ts` | The pin popover's state: placement at click time (in the clicked window), Escape / outside-click dismissal, `overview_popover_closed` |
| `hooks/useActionPinLayer.ts` | The pin layer in a mounted NAD — drawn, kept at screen size as the viewBox moves, its click / double-click gestures — shared by the Geo view and the Contingency tab |
| `components/PinCardPopover.tsx` | The card a clicked pin opens (Geo view, Contingency tab) |
| `components/ContingencyActionPins.tsx` | The pins on the Contingency (N-1) tab, when the setting or its Pins switch says so |
| `components/OverflowGeoLayersPanel.tsx` | The map's panel: the graph's layers + threshold (once a graph exists), the pins toggle, counter, feed legend, Show unsimulated / Combined only |
| `components/VisualizationTabBar.tsx` | The tab bar: order, labels, the selected action's chip, the N-1 / Remedial action attention glow |
| `components/ActionTypeFilterChips.tsx` | Shared single-select chip row (`ALL / DISCO / RECO / LS / RC / OPEN / CLOSE / PST`) used by overview, feed, and explore-pairs |
| `components/ActionCard.tsx` | Shared action card rendered in sidebar feed and pin-click popover (uniform 12px text) |
| `components/ActionCardPopover.tsx` | Shared floating ActionCard wrapper (chrome + no-op stubs) |
| `utils/svgUtils.ts` | Barrel re-exporting helpers from `utils/svg/*`: `buildActionOverviewPins`, `buildUnsimulatedActionPins`, `buildCombinedActionPins`, `actionPassesOverviewFilter`, `applyActionOverviewPins`, `applyActionOverviewHighlights`, `rescaleActionOverviewPins`, `computeActionOverviewFitRect`, `computeEquipmentFitRect` |
| `utils/svg/actionPinData.ts` | Pure data: severity palette, anchor resolution, unitary + un-simulated pin builders, overview filter predicate |
| `utils/svg/actionPinRender.ts` | DOM-mutating render layer: unitary / combined / un-simulated pin glyphs, rescaler, click listeners |
| `utils/actionTypes.ts` | Shared classifier: `classifyActionType`, `matchesActionTypeFilter`, `ACTION_TYPE_FILTER_TOKENS` |
| `utils/popoverPlacement.ts` | Pure helpers: `decidePopoverPlacement`, `computePopoverStyle` |
| `components/VisualizationPanel.tsx` | Mounts the Geo view in the overflow tab's `DetachableTabHost` (beside the hierarchical iframe); forwards `overviewFilters`, `unsimulatedActionIds`, `unsimulatedActionInfo`, `onSimulateUnsimulatedAction`, `feedReveal`; the Remedial action tab's empty state |
| `hooks/useSuggestionReveal.ts` + `utils/feedEntries.ts` + `components/SuggestionRevealBar.tsx` | Progressive reveal of the suggestions in the feed — see [above](#progressive-reveal-of-the-suggestions) |
| `App.tsx` | Owns the `ActionOverviewFilters` state; computes `unsimulatedActionIds` + `unsimulatedActionInfo` from `result.action_scores` (type bucketing + rank within type); wires `n1MetaIndex`, `onActionSelect`, `onActionFavorite`, `onActionReject`, `selectedActionIds`, `rejectedActionIds`, `monitoringFactor`, and all of the above through to `VisualizationPanel` |
| `components/ActionFeed.tsx` | `scrollIntoView` effect on `selectedActionId` / `scrollTarget` change; orders and filters its cards with `utils/feedEntries.ts` (shared `actionPassesOverviewFilter` + `matchesActionTypeFilter`) so sidebar cards mirror overview visibility; lists only the revealed suggestions + the reveal bar |
| `App.css` | `.nad-overview-dimmed`, `.nad-action-overview-pin`, `.nad-action-overview-pin-unsimulated`, `.nad-action-overview-container` styles |

---

## Test coverage

| Test file | Covers |
|---|---|
| `utils/svgUtils.test.ts` (barrel) + `utils/svg/actionPinData.test.ts` + `utils/svg/actionPinRender.test.ts` | Pin resolution, severity, label, palette, idempotence, click semantics, mousedown stopPropagation, no-outline, dark label text, **combined pair exclusion from unitary pins**, **load shedding / curtailment VL anchoring**, **overlapping pin fan-out**, **combined pin building (Bezier midpoint, severity, label, p1/p2, skip on missing constituent)**, **selected pin highlighting (gold star, highlighted fill, gold stroke)**, **rejected pin dimming (red cross, dimmed fill, 0.55 opacity)**, **neutral pin unmodified**, **combined pin rendering (curved path, edge stroke-width, "+" badge, severity fill)**, **curve not rescaled on zoom**, **`actionPassesOverviewFilter` category/threshold/null-max-rho edge cases**, **`buildUnsimulatedActionPins` resolution, dedup, tooltip variants (generic / score-enriched / MW-start / PST-tap-range / missing-id fallback)**, **overview filter pass-through on `buildActionOverviewPins` (`overviewFilter` param)**, highlight cloning + background-layer ordering, pin rescale + rAF throttle + viewBox-fraction floor, fit-rect geometry |
| `components/OverflowGeoView.pins.test.tsx` | Feed badge on listed suggestions, translucent hidden ones, "N in feed" header legend; SVG injection, dim rect, pins + palette, no-outline, anchor positions, double-click → post-action SLD (drill-down without a substation), auto-fit, legend, pin count, visibility toggle, empty states, zoom +/−/Fit, inspect asset-focus + sticking regression, popover open/close/Escape/card-body-activate/placement (incl. viewport-clamping from PR #105's `d277597`), highlights ordering + refresh, pin rescale + rAF throttle, **filter header render (categories / All-None / threshold / unsimulated / action-type chips)**, **filter state propagation to pins (category hide / threshold cap / action-type chip)**, **protected constituent pins kept visible with `dimmedByFilter`**, **un-simulated pin rendering (dashed stroke, 0.5 opacity, `?` label)**, **un-simulated pin double-click → `onSimulateUnsimulatedAction`**, **un-simulated pin tooltip enrichment from score metadata**, **un-simulated pin re-colour after simulation completes** (commit `086e23e`) |
| `components/ActionTypeFilterChips.test.tsx` | Chip rendering, active state `aria-pressed`, click → `onChange`, custom token list override, test-id prefix forwarding |
| `utils/actionTypes.test.ts` | Classifier routing: `disco` / `reco` / `ls` / `rc` / `open` / `close` / `pst` / `unknown`; regression for `"Ouverture … dans le poste"` → `disco` (commit `f356c2e`); regression for description `"du poste 'X'"` → coupling bucket (commit `d479516`); `matchesActionTypeFilter` identity + `all` pass-through |
| `components/ActionCardPopover.test.tsx` | Shared ActionCard rendering, extraDataAttributes forwarding, custom testId, close ✕, stopPropagation, card-body activation, no-op stubs |
| `utils/popoverPlacement.test.ts` | Vertical + horizontal placement rules, top/bottom/left anchoring, viewport clamping, end-to-end corner cases |
| `components/OverflowGeoView.test.tsx` | The graph drawn under the pins; pins by default + their toggle; Show unsimulated / Combined only in the panel; no graph yet: network + pins, panel reduced to the pins; the analysis-running notice |
| `components/VisualizationPanel.test.tsx` | Tab order, the Remedial action glow, the overflow tab available with the N-1 diagram, the Remedial action tab's empty state; deselect chip render, click closes the action and goes back to the overflow tab, Enter/Space keyboard; the Geo Tie button when the overflow tab is detached |
| `hooks/useDiagrams.test.ts` | A simulation landing on the overflow tab: selected without leaving it, the glow until visited; a card click still opens the Remedial action tab |
| `components/ActionFeed.test.tsx` | `scrollIntoView` on selection change; **shared-filter predicate pass-through**: cards hidden when category disabled / threshold exceeded / action-type chip mismatches, in lock-step with the overview; **progressive reveal**: only revealed cards listed (rank kept), reveal-bar wiring, no bar once all are listed or without reveal controls |
| `hooks/useSuggestionReveal.test.ts` | Initial window, Show N more / Show all (+ log events), star / reject refill, pin-preview reveal + scroll target (stable handler), selection reveal, reset per batch (incl. models without scores), live setting until the first reveal, invalid setting fallback, shared filter |
| `utils/feedEntries.test.ts` | Score-type map, feed-card rule, filter predicate (combined either-side type match), ordering (faults last), reveal window + next-batch maths |
| `components/SuggestionRevealBar.test.tsx` | Count caption, Show N more / Show all wiring, single button for the last batch, the Compare table's prefixed copy |
| `utils/svg/pinGlyph.test.ts` + `utils/svg/actionPinRender.test.ts` + `utils/svg/overflowPinPayload.test.ts` | Feed badge drawn inside the scaled body (unitary + combined), badge geometry clear of the "+" slot, hidden suggestions translucent with their severity fill (pair curve included), `PIN_CHROME` ↔ `pinChrome` token parity, `feed` on the overflow payload |

---

## Performance notes

| Concern | Mitigation |
|---|---|
| SVG injection on large grids (>10k elements) | Pre-parsed via `DOMParser` in a `useMemo`, injected with `replaceChildren()` — zero double-parse |
| Dim layer compositing (Chrome Layerize) | Single `<rect>` overlay instead of `<g opacity>` wrapper or CSS per-child `opacity` — both alternatives force Chrome to create individual composite layers for every child element (~25-31s Layerize penalty on 11k-element NADs). The `<rect>` approach has zero stacking-context cost. |
| Highlight CTM reads | Batched: `cachedLayerCTM` is computed once per `applyActionOverviewHighlights` call, not per-clone |
| Pin rescale during wheel-zoom | `MutationObserver` + `requestAnimationFrame` throttle — at most one `getScreenCTM`-equivalent per frame. The rescaler now reads `viewBox` + `clientWidth` directly (pure math) instead of calling `getScreenCTM()` to avoid forced layouts entirely |
| Combined curve stroke width | Read once from the SVG edge paths at pin-apply time; no dynamic rescaling during zoom (curves scale naturally with the viewBox like all other SVG content) |
| ID-map lookups | `getIdMap` uses a `WeakMap` cache keyed on the container element, invalidated only when the SVG content changes |
| Filter re-compute on every slider tick | The three-pass pin build is memoised with fine-grained dependency keys (`categories`, `threshold`, `actionType`) so unrelated state updates (e.g. a pan gesture) don't rerun the combined-pin + protected-id computation |
| Un-simulated pin render ordering | The un-simulated layer is drawn AFTER combined + unitary pins in the same `DocumentFragment`, so a single DOM append still covers all three — no per-pin reflow |
