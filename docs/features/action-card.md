# Action card — readable names, pictograms, grouped outcome

The remedial-action card (`frontend/src/components/ActionCard.tsx`, shared by
the Action feed and the overview-pin popover `ActionCardPopover`) names what
an action acts on instead of its raw id, says the rest with pictograms that
recall their meaning on hover, and groups the information in the order the
operator reads it.

## Before / after

Before, on the 1 July 2025 Les Attaques – Mandarins case (a breaker opened by
hand on the Mandarins 400 kV SLD):

```
(x) #1 — user_topo_VL_way_1271288345-400_1795338763679
    Max loading: 138.6% on ATTAQL61MANDA
    ─────────────────────────────────────
    Manoeuvre manuelle sur VL_way_1271288345-400:
    VL_way_1271288345-400_BK_relation_5674501-400_s1 ouvert
    Overload loading after: MANDAL71WARAN: 1.1% — open one end · 19.9 MVAr capacitive
    Source: Manual simulation (user)
```

After:

```
(x) #1 ┆ Substation - MANDARINS 400kV                      ☆ ✕
        Manoeuvre manuelle sur MANDARINS 400kV: disjoncteur MANDAL71WARAN ouvert
      ┌──────────────────────────────────────────────┐
      │ ◠ 138.6%  ATTAQL61MANDA                       │
      │ ⋀ 1.1%  MANDAL71WARAN  [⌐ open one end · 19.9 MVAr] │
      └──────────────────────────────────────────────┘
        👤 Manual simulation (user)      user_topo_VL_way_12… ⧉
```

## Layout — the order the operator reads

1. **Outcome first, in its own column**: the severity pictogram (✓ solves /
   ! low margin / ✕ still overloaded, divergent, islanded), colour-coded,
   wording in its tooltip. It sits in a column of its own so the eye scans
   the outcomes down the feed, and every line of text starts on one left
   edge.
2. **What** — the title row: rank (`#1`, muted), the action-type
   pictogram(s) (`ActionTypeIcon`, tooltip `ACTION_TYPE_LABELS`), then the
   **elements the action acts on, read `Type - Name`** (see *Title
   convention* below). The raw action id is the title's tooltip. The rail
   stays at the right, revealed on hover: the *Table* pictogram, then the
   star / reject decisions.
3. **How** — the description, right under the title: one line at rest
   (ellipsis, full text on hover), in full on the viewing card (the raw
   description on hover when names replaced ids). **On the viewing card
   only, at its end, the SLD chips** — one green pin chip per voltage level
   the action acts on or sits in (click: zoom, double-click: open its SLD).
   They share the description's line when both fit and drop to the next one
   otherwise, a long name wrapping. At rest the row is the description alone:
   the chips are where the operator goes *next*, once the card is the one in
   focus. They are *not* in the loading frame below: that frame is figures
   only.
4. **Outcome in figures** — one loading group: the max loading (gauge
   pictogram, value in the severity colour, the worst line as a link) and,
   on the viewing card, the loading after the action of each line the
   contingency overloads (peak-line pictogram, each value in its own
   severity colour, a half-open line flagged by an "open one end · MVAr"
   chip whose tooltip explains the charging current). Both rows read alike:
   the rate first, then the line. When the most loaded line is still the
   overloaded one (same line, same value), the second row would only repeat
   the first: it is left out and the max-loading row marks it (a pictogram in
   front of the figure, *still the most loaded* on hover — taking the
   half-open chip along, when there is one). On the
   viewing card the group is a framed panel: same kind of information, one
   place.
   **Several overloads left**: when more than one line is still overloaded
   after the action, a count pill (warning pictogram + number,
   `action-card-<id>-overload-count`) sits at the end of the max-loading row —
   on every card, at rest included, where the max line alone would hide that
   others remain. On hover (the pill's tooltip) it lists each of them, most
   loaded first, with its loading after the action (`121.6%  SE Garaguso —
   Matera`). The lines are the backend's `lines_overloaded_after` (so a line
   the action newly overloads counts), read through `utils/overloadsAfter.ts`:
   a line the action leaves open at one end is not counted (its loading is
   charging current), one already overloaded in N is flagged `(already
   overloaded in N)`. The loading of each line comes from the backend's
   `lines_overloaded_after_rho` (parallel to `lines_overloaded_after`, read from
   the action's post-action observation — `rho_after` only covers the
   *contingency's* overloads, so a line the action newly overloads had no
   figure and read `—`); a session saved before that field still shows `—` for
   those. The Contingency state keeps its own list of the overloads before any
   action (the sidebar summary).
   **Before → after, on the viewing card**: each loading reads `N-1 → after
   the action` (`85.2% → 97.1%  LINE_A`, the N-1 rate muted, the hover text
   giving both and the change in points) — the most loaded line and, of the
   constraints the contingency had (those the operator left out of the
   analysis included), **only the one still the most loaded after the
   action**: on the max row when it is the most loaded line, else on a row of
   its own. With several constraints, a **resolved pill** (`✓ 1/2`, green when
   all, red when none, amber between) says how many the action brings to the
   monitoring factor or below; its hover gives each of the others before →
   after, resolved or still overloaded (`utils/loadingEvolution.priorConstraints`,
   `components/ResolvedConstraintsPill`). The one that was the most loaded
   before the action is told on hovering its figure. Under the most
   loaded line, the **new constraints** the action creates — the other lines
   it overloads that the contingency did not, nor the N state — each
   `before → after`, led by the warning pictogram; when it creates none, the
   most loaded line stands alone (the count pill tells them at rest). No words are added
   to the rows: what stands out is said by a pictogram **in front of the
   figure**, its meaning on hover:
   - the overloads' **peak-line** pictogram on the max row — the former
     *still the most loaded* words — when the most loaded line is still the
     contingency's overload;
   - **rising trend** (amber) — the **largest rise**: of the lines the action
     leaves at or above 80 %, the one whose loading rose the most;
   - **falling trend** (green) — the **largest drop**: of the lines at or
     above 80 % in N-1 and still in service after the action (a line it opens
     is cut, not relieved), the one whose loading fell the most.
   When no row shows the line of the rise / drop, it gets a row of its own,
   led by its trend pictogram. A change under 0.1 point is neither. The
   figures come from the backend's `loading_evolution`
   (`compute_loading_evolution` in `services/analysis/action_enrichment.py`:
   `max_line` with its N-1 loading, `most_increased`, `most_decreased`, each
   `{line, rho_before, rho_after}`, `overloads_after`, the same for each line
   of `lines_overloaded_after`, and `constraints`, the same for each N-1
   overload of step 1 — step 2 narrows `lines_overloaded_names` to the
   selected ones and keeps the whole list as `lines_overloaded_names_all`,
   while `rho_before` / `rho_after` cover the selected ones only; rise and
   drop are read over the lines of the max loading —
   monitored, with a permanent limit), for the suggestions (step 2, against
   the step-1 N-1 observation) and the manual simulations alike, saved with
   the session; the card reads them through `utils/loadingEvolution.ts`. A
   session saved before the field shows the analysed overloads' N-1 rate
   (from `rho_before`) and no rise / drop. At rest the card keeps the max loading
   alone.
   The **sidebar summary** reads the contingency's overloads the same way,
   one step earlier: `MANDAL71WARAN (78.0% → 105.2%)` — before the
   contingency (N, the N-1 diagram's `lines_overloaded_rho_before`) → after
   it.
5. **The rest** — fault pills
   (load-flow failure, islanding, pre-existing N overloads), the parameter
   editors (shedding / curtailment / redispatch MW, PST tap — with the tap
   it **starts from** beside the input: `tap: [29] [0..32] start 24`), and last the
   provenance: source pictogram (a person for a manual simulation, a chip
   for a recommender model) and the raw action id with a copy button — and,
   on a line of its own under it, *also suggested by Expert system* when the
   model suggested the operator's action too (see *One card for an action the
   operator and the model both chose* below).

Progressive disclosure is kept: at rest a card is three lines (title,
description, max loading); the SLD chips, the editors, the overloads-after
line and the provenance only open on the viewing card.

## Title convention

Every title reads **`Type - Name`**: the kind of element first, then its name
or location after a dash, so a feed of mixed actions scans down one column of
type words.

| Action on | Title |
|---|---|
| a bus coupler (open / close) | `Coupling - MANDARINS 400kV` |
| a line or transformer | `Branch - MANDAL71PEUP5` |
| a phase shifter | `Phase shifter - …` |
| a voltage level, by a manual SLD manoeuvre | `Substation - MANDARINS 400kV` |
| a load | `Load - MANDARINS 400kV` (the backend's `Load — …` fallback name drops its noun) |
| an exchange (fictitious boundary load) | `Exchange - with GB`; `Exchange - with GB at MANDARINS 400kV` when the country lands at several voltage levels (the name says where) |
| a generator named after its carrier | `Solar - WARANDE 400kV`, `Reservoir - MALLEMORT 225kV` |
| any other generator | `Production - Blayais 1` |

The type of a generator comes from the carrier its display name ends with —
the PyPSA-EUR pipeline names its synthetic generators `<voltage level>
<carrier>` (`utils/actionLabels.describeTarget`, `CARRIER_SUFFIX`) — and is
`Production` when the name carries none (a matched power plant, the backend's
`Generator — …` fallback, the bare ids of the small grid). Consecutive
elements of one type share its word (`Load - A, B`); a combined action
chains its parts (`Branch - A + Coupling - B`). Past three elements the
title shows the first two and `+N`.

## One card for an action the operator and the model both chose

The operator's manoeuvre and a suggestion can be one action under two ids:
opening the coupling breaker of MANDARINS 400kV in the SLD mints
`user_topo_VL_way_1271288345-400_<ts>`, the catalogue calls the same
manoeuvre `open_coupler_VL_way_1271288345-400` — same switch, same result
(70.0 % on P.ORGL61RQROU on the 1 July 2025 ATTAQL72MANDA case). Before, the
Suggested list repeated it as its #1, with a pin of its own. Now the
operator's card stands for both:

- **The suggestion gets no card nor pin** — App leaves it out of the actions
  the feed, the progressive reveal and the pin layers read (`feedActions`);
  the next suggestion becomes #1 and the count drops by one.
- **Under *Suggestions produced by …***: *1 suggestion already simulated by
  you, not repeated: **Coupling - MANDARINS 400kV*** — named by the
  operator's card; the tooltip pairs the ids
  (`open_coupler_… = user_topo_…`).
- **Over *Selected Actions***: the hint *Also recommended by the recent
  analysis: Coupling - MANDARINS 400kV* (by name, the ids on hover;
  dismissable). It used to fire only when the ids matched, and listed them.
- **On the operator's card**, under its source row: *also suggested by Expert
  system*, tooltip "… it is not listed again among the suggestions".

The same applies when the model re-emits the operator's own id (a first
guess from the catalogue): one card already, it is tagged and hinted, nothing
is hidden.

**What makes two actions the same** (`utils/actionTwins.ts`,
`actionEffectKey`): their `action_topology`. A switch action reads by its
switches (open = `true`) and its setpoints (`pst_tap`, `loads_p`, `gens_p`),
*not* by the bus moves the recommender adds as their consequence — the SLD
edit only carries the breaker, the catalogue entry also the three branches
it moves to bus 2, plus a `voltage_level_id` hint that says where, not what.
An action without switches reads by its bus assignments too. Key order and
float noise (MW to 1e-3) don't count; an action whose topology says nothing
is never matched; combined actions (`a+b`) are left out. Only an operator
action (`origin: "user"`) absorbs another: two suggestions alike stay two.

The relation is **derived on every render, never stored**: it holds in
either order (the suggestion displayed first, then the same manoeuvre made in
the SLD — its card and pin go at once), and after a session reload (both
actions are saved as they are). While the step-2 result awaits *Show
prioritized actions*, nothing is tagged: the model's answer stays unseen
until the operator asks for it. The *+ Manual Selection* path now keeps the
simulated action's `action_topology` (and `half_open_overloads` /
`switched_branches`), as the SLD path did, so a catalogue action picked by
hand is matched too.

## On the pins — the same title

An action's pin (the N-1 network, the Overflow Geo view and the hierarchical
overflow graph's overlay) reads by the card's title on hover, no longer by its
raw id: `Coupling - MANDARINS 400kV — Manoeuvre manuelle sur MANDARINS 400kV:
disjoncteur de couplage ouvert — max loading 70.0% on P.ORGL61RQROU` instead of
`user_topo_VL_way_1271288345-400_1797523196224 — … on relation_6691717-225`.
The description reads its ids by name (`humanizeIds`), the backend's *No
description available* placeholder is left out as on the card, the max
loading's line is named, and a combined pin chains its parts (`Branch - A +
Coupling - B`). A pin not simulated yet keeps its score summary under the
title it gets from its id. The pin builders stay id-based and pure
(`formatPinTitle` / `buildUnsimulatedPinTitle` are their defaults); the views
pass `actionLabels.pinTitles(displayName)` — `useOverviewPins` for the N-1 and
Geo pins, App for the overflow overlay's payload (its `title`, which the
overlay already showed for un-simulated pins and now gets for every pin).

## In the tables — Manual Selection, Combine Actions

The modals that list actions name them by the same title, as text:
`Coupling - MANDARINS 400kV`, `Exchange - with GB`, `Solar - WARANDE
400kV`, a pair's parts in the Computed Pairs columns. That covers the
Manual Selection score tables and search results, and the Combine Actions
Computed Pairs columns, Explore Pairs rows and selection chips.
`ActionName` renders it: the raw id is its tooltip and sits behind a copy
button.

| The action | Its title comes from |
|---|---|
| simulated (in the feed, the analysis or the modal) | its details, as on its card (`collectActionTargets`) |
| not simulated yet | its id (`actionIdTargets`): per `+` part, a manual manoeuvre's voltage level, an antenna aggregate's generators (score params), the element after the recommender's prefix (`open_coupler_`, `close_coupler_`, `disco_`, `reco_`, `pst_tap_` … `_inc2`, `load_shedding_`, `curtail_`, `redispatch_`), else the longest end of the id the name map knows, typed by the kind of action |

When no element of the title has a name of its own (a catalogue UUID, a grid
without names), the row keeps the action id: `Load - LOAD_1` would only
restate it under a table section that already gives the type.

The Manual Selection search matches the title and the description with its
ids named (shown that way under each result, the raw text on hover), as well
as the id and the raw description. The lines (*Simulated Line*, *Line
(Est.)*, `target: … on …`, the comparison card) read by name with their id
on hover. Everything the tables send or record stays an id: sorting, the
filters, the simulate buttons, the session file and the interaction log.

## Compare Actions — the cards side by side

**Compare**, on the right of the *Remedial Actions* title, opens a table of
the actions the feed lists — the selected cards, the suggestions revealed so
far (not the ones still behind *Show N more*) and the rejected ones, as the
shared overview filter leaves them: what is compared is what is on screen.
While suggestions stay hidden, the table's footer carries the feed's own
*Show N more* / *Show all* (below). It is greyed out while the feed lists
none. **+ Manual Selection** and
**++ Combine**, the two ways to add an action, sit on the right of the
*Selected Actions* title instead; in a narrow sidebar the title takes two
lines first (as *Remedial Actions* used to), the buttons drop under it last,
and the Manual Selection dropdown opens under that header.

| Column | Reads |
|---|---|
| Action | the title the card gives it (`ActionName`, the id on hover / copy), and *divergent* / *islanded* for a load-flow failure or an islanding |
| Contingency overload — Loading, Line | of the lines the contingency overloads — those left out of the analysis too (`loading_evolution.constraints`, else `rho_after` aligned with the analysed overloads) — the one still the most loaded after the action: its loading and its name; its N-1 loading on hover, and *open one end · N MVAr* when the action leaves it open at one end (charging current, not power flow) |
| Contingency overload — Resolved | the card's resolved pill: how many of those constraints the action resolves (`1/2`), the others before → after on hover |
| Max loading — Loading, Line | the highest loading in the network after the action (`max_rho`) and its line (`max_rho_line`) — the card's max-loading row |
| Overloads left | the card's count pill, at 1 and 0 too: how many lines stay overloaded after the action, their list on hover (`utils/overloadsAfter`) |
| Decision | the card's star (select) and cross (reject), pictograms alone — each named by its tooltip — through the same handlers. The decision taken shows pressed (tinted, the star filled) and inert; the other button changes it: a selected action rejected leaves the selection, a rejected one selected joins it. A suggestion has neither pressed |

Each loading takes the card's colours: above the monitoring factor red,
within 5 % of it orange, else green. When the two *Line* columns name the
same line, the contingency's overload is still the most loaded line of the
network; when they differ, the action moved the constraint elsewhere.

Each opening starts sorted by max loading, lowest first — the feed's own
order — whatever the last look sorted by. A click on a *Loading* header sorts
by that column, lowest first; a second one flips it. Faults, then rows without a figure, stay last either way, and the
other loading breaks a tie. The row of the action on view is highlighted.
Headers, loadings and line ids never break inside a word: the shared
`.action-table` rule lets a cell break anywhere (for the long ids of the
Combine tables), which made those columns one character wide at their
narrowest, so the table squeezed them ("Loadin / g", "MANDAL71WAR / AN").
The action names wrap at their spaces and take the room left; a very long id
widens the table, whose body then scrolls.
✕, *Close*, Escape or a click on the backdrop closes it (focus returns to
*Compare*). It records `compare_modal_opened` (`n_actions`),
`compare_modal_sorted` (`column`, `direction`) and `compare_modal_closed`;
a decision records the card's own `action_favorited` / `action_rejected`
(or `action_favorite_blocked`), and the footer's reveal the feed's own
`suggestions_show_more` / `suggestions_show_all`
([`interaction-logging.md`](interaction-logging.md)).

The table is where the operator can decide with every result in sight: a
decision moves the card in the feed behind (Selected / Suggested / Rejected
Actions) while its row keeps its place, with its new decision. Since the
table lists the suggestions the feed reveals, a suggestion decided here makes
room for the next one, which joins the table as in the feed. In Game Mode a
*Select* past the study's action cap is refused as on a card — its toast
shows above the modal (`NotificationHost` sits above the modals).

Nor does comparing more suggestions mean going back to the feed: while its
progressive reveal still hides some, the footer carries the feed's own bar
(`SuggestionRevealBar`) beside *Close* — *N of M suggestions shown*, **Show N
more**, **Show all** — through the same `useSuggestionReveal` controls. The
suggestions it reveals join the table, sorted in, and the feed's list behind;
the bar leaves once every suggestion is listed. A result still awaiting
*Show prioritized actions* is not offered: that button also switches the
diagram tab.

Code: `components/ActionComparisonModal.tsx` (the modal, owned by
`ActionFeed`), `utils/actionComparison.ts` (the rows and their order, pure).

## The Table — every branch, before and after the action

**Table** — the ranked-bars pictogram first in the card's rail, before the
star and the cross — opens the detail behind the card's figures: **every
branch of the network**, its active flow and its loading in the
contingency state (N-1) and after the action, and their changes — the
largest loading changes first, whatever their sign. Like the star and the
cross it shows on the card under the pointer and on the card on view,
named by its tooltip. (It sat first at the end of the max-loading row:
wrapping under a full row, it cut the outcome summary in two, so it moved
up to the card's actions.)

**A floating panel, the network in sight.** The table opens as a
non-modal panel over the diagrams — no backdrop: the diagrams, the feed
and every card stay live behind it. It opens along the bottom of the
window, over the diagram's lower part, the feed and the diagram's top in
sight; its title bar moves it (it never leaves the screen entirely), its
bottom-right corner resizes it, and it opens again where it was left.
**⧉ Own window** moves it into a browser window of its own — beside the
app, or on another screen, the diagram then whole — and **⇲ Back into the
app** brings it back (`useDetachedWindow`: the viz tabs' popup document —
the app's stylesheets cloned, its theme mirrored live — and the same
`DetachableTabHost` move, so the table is never re-read or remounted).
Closing that window closes the table.

**It follows the cards; the operator closes it.** The Table pictogram
opens it on its card's action and views that action (unless it is already
on view), so the table and the diagram beside it show the same state.
While open, the table follows the card on view: clicking another card
shows that action's table — the last rows stay, dimmed under *Reading the
flows of the action now on view…*, until the new ones arrive. With no card
on view it keeps the last action. A re-simulated action is read again.
Only its ✕ (or its own window closed) closes it — not Escape, not a click
elsewhere — and it closes by itself only when its action leaves the feed
(a new contingency, a new analysis).

**A row zooms the diagram on its branch.** A click anywhere on a row
zooms the action's diagram on that branch — the card's own link to its
most loaded lines (`onAssetClick(action, branch, 'action')`) — and the row
stays marked; the table stays open. The name is a button too, the
keyboard's way in. While the table floats, every zoom on an element
(`useDiagrams.zoomToElement`: a row, a card's line, the Inspect field)
frames it in the part of the diagram the panel leaves in sight — the
largest strip above, below or beside it (`utils/diagramOcclusion.ts`; the
panel publishes its rectangle while it floats) — not under the panel;
without the panel, or in its own window, the zoom is unchanged.

**A substation opens its single-line diagram.** A substation's name, in
the End 1 / End 2 columns, is a link (dotted underline under the pointer):
a click opens that voltage level's SLD on its **Action** tab — the state
after the action — through the card's location chips' own handler
(`onVlDoubleClick(action, voltage level, 'action')`), instead of the row's
zoom. A 3-winding transformer's end 2 holds two links; a boundary has no
voltage level, so none. The SLD overlay and the floating table each come
in front when touched: an SLD opened (from the table or elsewhere) rises
above the table (`SLD_ABOVE_TABLE_Z`), a click on the table brings it back
above (`utils/diagramOcclusion.ts`, `bringToFront`).

**Every kind of branch.** The backend reads lines, 2-winding transformers
— phase shifters (with a phase tap changer) told apart —, 3-winding
transformers (one row, the third leg on end 2), tie lines (one row for
their two paired boundary lines), unpaired boundary (dangling) lines —
end 2 is the boundary, often the border with a neighbouring grid — and
HVDC lines between their converter stations (no current limit, so no
loading). On the project's grids: fr225_400 1 861 lines + 129
transformers; the RTE7000 grids add their phase shifters and 35 boundary
lines; a real RTE snapshot its 51 phase shifters and 6 HVDC lines.

| Column | Reads |
|---|---|
| Branch | its display name (`branch_names`, else the network's own), the id on hover; a chip when the action changes its state — *opened*, *closed*, *open one end* — or for the *contingency* and a branch *out* in both states |
| Type | `Line`, `TR`, `PST`, `3W`, `Tie`, `Bnd` (boundary line), `HVDC` — the kind in full on hover |
| kV | the nominal voltage of its ends, `400/225` for a transformer, `400/225/63` for a 3-winding one |
| End 1 / End 2 — Substation, Region, Ctry | each end's voltage level (display name, id on hover), its RTE region and its country (name on hover) — the Context tab's zoning. *Region* only on the region mesh (a French grid with `regionCvg`, or the regions `context_map/regions` infers for a France-only PyPSA grid), *Ctry* only when the grid spans two countries or more. A 3-winding transformer's end 2 reads both other legs (`B · C`); a boundary line's, `Boundary <X-node>` |
| Active flow (MW) — N-1, After, Δ | the active power at end 1, its direction by an arrow (→ from end 1 to end 2, ← back), `⇄` when the action reverses it; Δ is the diagrams' Impacts change (terminal-aware: positive, the flow grows in its main direction — a reversal changes by the sum of both) |
| Loading — N-1, After, Δ pt | the larger end's loading, % of its permanent limit, tinted as the card's (above the monitoring factor red, within 5 % of it orange); `—` without a limit; Δ in percentage points |

Each Δ carries a data bar in the left part of its cell, tinted by its sign
(the Impacts orange for a rise, its blue for a drop) and scaled on the whole
grid's largest change, so the bars read alike whatever the filters.

**How many rows.** The toolbar above the table says it first:
`1,990 branches`, and once the filters keep some only `11 of 1,990
branches`, tinted — followed by the rows shown by kind (`9 lines · 2
transformers`) and the sort (`sorted by |Δ loading| ▼`).

**Filters — under each column's header.** The header's last row holds
each column's own filter, right under its name, so a filter always says
which values it reads:

| Under | Filter |
|---|---|
| Branch | text: every word typed must be in the branch's name or id (accents aside) — the focus is there when the table opens |
| Type | the kinds picked |
| kV | the voltages picked: a branch with an end at one stays (a 3-winding transformer's three) |
| Substation (end 1, end 2) | text, on that end's voltage-level name or id (end 2: the third leg too) |
| Region, Ctry (end 1, end 2) | the values picked, on that end: the picker lists that column's own values |
| each figure | a threshold: `50` keeps 50 or more either way (an amplitude), `+5` 5 or more (a rise, or a flow from end 1 to end 2), `-5` -5 or less, `<20` under 20 either way; a decimal comma reads as a point, an invalid entry is outlined red and filters nothing, a row without the figure fails it |

A picker (`ColumnPicker`) is a compact button — `All`, the value picked,
`2 picked` — over a menu of the column's values, a checkbox each with its
count, that stays open while several are picked (a search past eight
values, *Show all* to clear); Escape or a click elsewhere closes it. Plain
app CSS, so it works the same in the table's own window. A filter in use
is tinted. The toolbar carries what belongs to no single column: **End
filters match either end** — end 1 / end 2 is only the branch's own
orientation, so with it an end's filter (substation, region, country)
keeps a branch when either end matches, whichever end's column it is set
under, and its picker then lists both ends' values; **Cross-border only**
(multi-country grids: the two ends in different countries); *N filters
on*, **Reset filters** and **Export CSV**. **The filters outlive the
table** (`useBranchTable`, in `ActionFeed`): going through several actions
keeps the same view of the grid.

**Sort.** A header sorts by its column: the first click on a figure puts
the largest first (flows and changes by their amplitude, loadings by
value), on a text A → Z; a second click flips it. Rows without the figure
stay last either way; the larger loading change, then the larger flow
change, break a tie. Each opening starts on *Δ pt*, largest first.

**Scale.** The body draws only the rows in sight (fixed-height rows, two
spacers; the rows' drawn height is measured so the window never drifts,
and re-measured when the panel or its window is resized): a European
grid's tens of thousands of branches scroll as smoothly as fr225_400's
1 990. **Export CSV** downloads the rows shown (RFC 4180, flows signed from
end 1 to end 2, every column the table shows plus the ids, the third leg's
too). A load flow that did not converge after the action is said above the
table; an action whose simulated state the backend no longer holds (a
reloaded session) asks to open its card first, with **Retry**.

The table opens with the focus in the branch filter (not when it follows
the cards). It records `branch_table_opened`, `branch_table_action_changed`
(following), `branch_table_detached` / `branch_table_attached`,
`branch_table_sorted`, `branch_table_filtered` (the whole filter state,
once the typing pauses), `branch_table_exported` and `branch_table_closed`;
a row's zoom is the card's `asset_clicked`
([`interaction-logging.md`](interaction-logging.md)).

Data: `POST /api/action-branch-table` (`DiagramMixin.get_action_branch_table`,
`services/diagram/branch_table.py`) reads both states under the network
lock — the action's variant, then the contingency variant — and restores
each; the names come from the network service, the zones from the Context
tab's map. ~0.1–0.3 s and ~0.9 MB (before gzip) on fr225_400, 0.3 s to read
the 11 232 branches of a real RTE snapshot.

Code: `components/BranchTablePanel.tsx` (the floating panel, owned by
`ActionFeed` through `hooks/useBranchTable.ts`), `hooks/useDetachedWindow.ts`
(its own window), `utils/diagramOcclusion.ts` (the zoom's visible band),
`components/ColumnPicker.tsx` (the filter row's value
picker), `utils/branchTable.ts` (kinds, filters, thresholds, sort, counts,
CSV, pure — and the payload types).

## Design principles applied

No design skill was available when this landed, so the redesign states its
principles explicitly:

- **Names over ids.** Everything the operator reads is a name; every id
  stays one hover (tooltip) or one click (copy) away for traceability.
- **Each name once, except the way into an SLD.** The elements an action
  acts on form its title and are links (click: zoom; double-click a voltage
  level: its SLD), but a title link only underlines under the pointer, so
  nothing on the card said it opened an SLD. The unfolded card therefore also
  gets a visible chip (pin pictogram) after the description — for a shed load
  or a redispatched generator it is the only place the voltage level is named;
  for a coupling or a manoeuvre it repeats the title, on purpose. A card at
  rest carries no chip: the feed stays a list of titles to scan.
- **Pictograms replace repeated labels** ("Max loading:", "Overload loading
  after:", "Source:"), each with a tooltip spelling out its meaning; no
  pictogram means two things (the overloads-after glyph is a line with a
  loading peak, not the arrow-onto-a-bar of load shedding). Emoji
  affordances (⭐ ❌ ⚠️ 🏝️ ℹ️) became monochrome glyphs (`Glyph.tsx`) in the
  `ActionTypeIcon` / `SeverityIcon` family.
- **Group by kind of information**: description with the title; max loading
  with the overloads after; attribution last.
- **Tokens only**, so both themes follow (`colors` / `radius` / `text` from
  `styles/tokens.ts`; no hex literal).

## Where the names come from

| On the card | Source |
|---|---|
| Title — lines, coupled voltage levels, shed loads, curtailed / redispatched generators | `utils/actionLabels.collectActionTargets` (the former badge logic, plus the voltage level a `user_topo_<vl>_<ts>` manoeuvre was built on; each element carries its `role` — coupling / substation / branch / phaseShifter / load / generator) read through `displayName`, typed by `describeTarget` |
| SLD chips (unfolded card, after the description) | the voltage levels of the injection details; the voltage levels the title names (coupling hint, manoeuvre, description); the two ends of **every branch the title names** — an opened / closed line, a transformer, a tap-changed phase shifter — resolved through the NAD metadata (`edge.node1` / `node2` → voltage-level node), so they appear once the diagram is loaded; a voltage level two branches share is offered once |
| PST start tap (editor row) | `pst_details[].tap_start`, set by the backend (`action_enrichment.compute_pst_details`) from the taps snapshotted at network load (`_initial_pst_taps`) — the N-state tap, as the *Tap Start* column of the Manual Selection table. Absent (nothing shown) on a session saved before the field existed |
| Description | the backend's `description_unitaire`, every known id replaced by its name (`humanizeIds`, display only); the overflow analysis's card starts it with `Overflow analysis:` |
| Source row (unfolded card) | `origin`: *Manual simulation (user)*, the recommender model's label, or *Overflow analysis* — the lines the overflow graph cut, disconnected, added by step 2 ([`interactive-overflow-analysis.md`](interactive-overflow-analysis.md) § 6.8b) |
| Manual-action description | built by the backend in names: `Manoeuvre manuelle sur MANDARINS 400kV: disjoncteur MANDAL71WARAN ouvert` (`simulation_helpers.describe_manual_action`) |
| Dictionary coupling description | the step-2 enrichment drops the coupler's switch id (`action_enrichment.name_switches_in`): `Ouverture du couplage dans le poste 'MANDARINS 400kV'` |

`displayName` reads the `/api/branches` name map, which carries the display
names of the branches **and of the generators and loads** (own name, else
the plant matched in `power_plants.json`, else `Generator — MANDARINS
400kV`); the voltage-level names come from `/api/voltage-levels`. The naming
rules live in `expert_backend/services/element_names.py` and
`services/equipment_names.py` — see
[`sld-diagram-feeder-labels.md`](sld-diagram-feeder-labels.md) § 4.

The notice above the feed when the contingency islands a radial pocket
(*⚠ Islanded radial pocket — injection actions only*, `AntennaNotice`) reads
the same names. The recommender's `antenna_meta` reports the cut line, the
voltage level feeding the pocket and the pocket's voltage levels by id, and
`displayName` names each one, its id on hover (`idTooltip`). The voltage
levels past the first six are listed by name in the *+N more* tooltip. On
fr225_400, `BATZEL61REICH` reads *Disconnecting the overloaded line
BATZEL61MARL6 … isolates a radial pocket of 4 substations fed from Piquage
BATZENDORF / DETTWILLER / MARLENHEIM 225kV*, not `relation_9259308_c-225` …
`VL_virtual_relation_9259308_b_1-225`.

The stored description, the session file and the interaction log keep what
they always carried; the action-type classifier still reads the description
(each switch clause of a manual description ends with its state word,
`ouvert` / `fermé`, and a coupling switch is named "… de couplage").

## Tests

`ActionCard.test.tsx` (layout order, readable title / manual title / the
`Type - Name` convention for each kind of action, description, SLD chip
position and its click / double-click, absent at rest, coupler and
transformer chips, fallbacks, pictograms and their tooltips, the
copy button), `utils/actionLabels.test.ts` (roles, `describeTarget`, the
titles read from an id, `actionTitle`), the progressive-disclosure spec
in `uxConsistency.test.tsx`, and the provenance end-to-end
`App.actionOrigin.test.tsx`. The tables: `ActionName.test.tsx`,
`ActionSearchDropdown.test.tsx` and `ActionFeed.test.tsx` (Manual Selection
rows, search by name), `ComputedPairsTable.test.tsx`,
`ExplorePairsTab.test.tsx` and `CombinedActionsModal.test.tsx`. Compare
Actions: `utils/actionComparison.test.ts` (the overload still the most
loaded, the order), `ActionComparisonModal.test.tsx` (columns, the
decisions — pressed, inert, select / reject, the star and the cross alone
named by their tooltip — the open-one-end note, cells kept whole, sorting and
its reset on each opening, the reveal footer, closing, logging, a toast above
the backdrop) and the *header layout and the Compare Actions table* block of
`ActionFeed.test.tsx` (the buttons' places, the rows listed — revealed
suggestions only — a decision taken from the table, the row keeping its
place, and a suggestion revealed from the table joining its rows). The Table:
`utils/branchTable.test.ts` (thresholds, filters, sort, facets, CSV),
`BranchTablePanel.test.tsx` (floating and non-modal, the order, the count
by kind, the figures, chips and kinds, the zone columns, each filter under
its header, either end, Escape in a picker, sorting, a row's zoom keeping
it open, following a new action, moving it, its own window and back, logging, showing a branch, CSV, a missing
state, a divergent load flow), the *action card's Table* block of
`ActionFeed.test.tsx` (the button viewing its card, filters kept from one
action to the next, a branch zoomed on with the table open, following the
card on view, closing when its action leaves the feed) and `test_branch_table.py` (backend).
