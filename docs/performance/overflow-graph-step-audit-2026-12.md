# Overflow-graph step — performance audit (2026-12)

**Status:** the app's own part, lot 1 (§6), ships: G1 and G4. The libraries'
part is written, for the release 0.3.6.post1 of each. ExpertOp4Grid has lots 0
and 2: the frozen contingency (G0), then G2, G5 and one `dot` run instead of
three (G7), and the same graph from one run to the next (§5). The recommender
has its own part of lot 0, then lot 3: G3, G6 and G1 at its source. Only lot 4
is left, measured on a prototype that patches the installed versions at run time
([`benchmarks/overflow_step/prototypes.py`](../../benchmarks/overflow_step/prototypes.py)).
**Scope:** the *Overflow analysis* stage of Analyze & Suggest
(`overflow_graph_time`), from the start of step 2 to its `pdf` event. Step 1,
action prediction and assessment are other stages
([`history/analyze-suggest-2vcpu.md`](history/analyze-suggest-2vcpu.md)).
**Versions:** `expert_op4grid_recommender` 0.3.4.post2 ("the recommender"
below), `expertop4grid` 0.3.4 (imported as `alphaDeesp`), `pypowsybl` 1.18.0.
Checked again on 0.3.5 and 0.3.6 of both, out since: on this path only the
null-flow step changed, the frozen contingency below is still there, and the
prototypes still give the same graphs (§5). Lot 1 was measured on 0.3.5.

## TL;DR

- **On the European grid the stage takes 7.5 s for the first graph of a study
  and 5.3 s for the next ones.** One load flow, about 0.6 s, is the only
  expensive part it needs. The rest is work done twice, or done on all 7,853
  branches when fewer than 150 end up drawn.
- **With every gain below it takes 1.1 s, first graph or not** — same graphs,
  same recommendations.
- **One bug comes first.** On one contingency of the shipped 380/400 kV grid
  the stage takes **34 minutes**, and the whole backend is frozen meanwhile.
  One line of ExpertOp4Grid is responsible; with it changed, the stage takes
  3.3 s. The action search that follows then took a minute, for the same
  reason; fixed too, it takes 2 s, and the complete analysis 12 s. Both fixes
  are written, for 0.3.6.post1.
- **Four changes bring most of the rest**: read the voltage levels from memory
  instead of parsing the network file twice more, build only the null-flow
  components that matter, solve the state after the cut once, and stop copying
  the graph to filter it by colour.
- **Shipped, without waiting for a library release**: two changes in the app
  alone take 2.1 s off the first graph on the European grid and 0.5 s off the
  next ones; 2.8 and 0.9 s on MATPOWER RTE (§6).
- **Written, for ExpertOp4Grid 0.3.6.post1**: three changes that take 1.5 to
  1.8 s off every graph on the European grid, 2.0 to 2.3 s on MATPOWER RTE, and
  0.4 to 0.6 s on the three others (§6).
- **Written, for the recommender's 0.3.6.post1**: the state after the cut solved
  once and lighter loops. The stage takes 33 to 55 % less: 1.2 then 1.1 s on
  the European grid, 1.3 s on MATPOWER RTE (§6).
- **Found on the way, and fixed for the same release**: on France THT, the same
  study could give another graph, and other suggestions, after a restart (§5).

| Grid (voltage levels / branches) | First graph | Next graphs | Islanded pocket |
|---|---|---|---|
| France 225/400 kV (1,196 / 1,990) | 1.3 → **0.2 s** | 1.0 → **0.2 s** | 0.11 → 0.05 s |
| France THT, RTE7000 (1,464 / 2,499) | 1.9 → **0.6 s** | 1.9 → **0.7 s** | — |
| Europe 380/400 kV (1,922 / 2,864) | 2.2 → **0.4 s** | 1.7 → **0.4 s** | 0.18 → 0.08 s |
| Europe 220–400 kV (5,247 / 7,853) | 7.5 → **1.1 s** | 5.3 → **1.0 s** | 0.7 → 0.3 s |
| France, MATPOWER RTE (6,249 / 9,037) | 9.0 → **1.5 s** | 6.2 → **1.4 s** | 0.9 → 0.5 s |

*First graph*: the first one a backend process builds. On the multi-player
Space every study starts a process, so every study pays it. *Islanded pocket*:
the overloads hang on a radial pocket; the library builds a small synthetic
graph.

---

## 1. What the stage does

`AnalysisMixin.run_analysis_step2` calls the recommender's
`pipeline.run_analysis_step2_graph`, which:

1. solves the network with the contingency **and the overloads** open, to know
   whether it converges (`check_simu_overloads`); if not, switches to DC;
2. solves that state again and turns the change of flow on every line into a
   coloured graph (`build_overflow_graph` → `OverflowSimulator` →
   `alphaDeesp`'s `OverFlowGraph`);
3. finds its structure: constrained path, hubs, red loops
   (`Structured_Overload_Distribution_Graph`), the open lines worth
   reconnecting (`null_flow_graph.py`), the structural antennas;
4. styles it, drops the gray lines, lays it out with graphviz `dot` and writes
   the interactive HTML (`make_overflow_graph_visualization`).

The UI opens on the Geo view, which reads the graph **as data** from that HTML
(`GET /api/overflow-graph`) and draws it over the N-1 diagram. The layout only
serves the Hierarchical view — and the app lays that one out again anyway, with
its own names and styles (`overflow_relayout.py`).

**Method.** `benchmarks/bench_overflow_graph.py` drives the app's own path
(`/api/config`, step 1, step 2 stopped at its `pdf` event) on a copy of each
bundle, pinned to 2 CPUs as on the Space (Xeon 2.1 GHz). Times are the best of
two processes per contingency, then the median contingency, over five or six
contingencies per grid. Two identical runs differ by 12 % in the median and by
more than 38 % one time in ten, so differences of 0.1 to 0.2 s mean little. The
Space's own figure for the European grid is 8.3 s
([`analyze-suggest-2vcpu.md`](history/analyze-suggest-2vcpu.md)), close to the
7.5 s measured here.

## 2. Where the time goes

Seconds, garbage collector counted apart. One traced process per grid, so the
totals differ a little from the table above.

| | Europe 220–400 kV: first graph | next graphs | *with every gain* | MATPOWER RTE: first graph | next graphs | *with every gain* |
|---|---|---|---|---|---|---|
| Network file parsed again, twice | 1.8 | — | — | 2.2 | — | — |
| Null-flow lines | 1.2 | 1.3 | *0.02* | 1.5 | 1.1 | *0.04* |
| AC load flows, the same state twice | 1.1 | 1.1 | *0.5* | 1.2 | 1.5 | *0.7* |
| Garbage collector | 1.0 | 1.1 | *0.04* | 1.2 | 1.2 | *0.07* |
| Around the load flows: variants, observation, flow tables | 0.9 | 0.7 | *0.2* | 1.1 | 0.8 | *0.3* |
| The graph and its structure: paths, hubs, loops | 0.5 | 0.5 | *0.2* | 0.6 | 0.5 | *0.2* |
| Styling, antennas, drawn part | 0.4 | 0.4 | *0.1* | 0.3 | 0.4 | *0.1* |
| Graphviz and HTML | 0.1 | 0.1 | *0* | 0.1 | 0.2 | *0* |
| **Total** | **6.8** | **5.2** | ***1.1*** | **8.2** | **5.7** | ***1.5*** |

The cost follows the size of the grid, not of the graph the operator sees. The
median graph draws 67 lines out of 7,853 on the European grid (3 to 143), 47
out of 9,037 on MATPOWER RTE and 5 out of 1,990 on France 225/400 kV; almost
every pass walks, copies or styles all of them.

## 3. The gains

Each row adds one change to the previous ones; the times are the whole stage
once it is in, first graph / next graphs. *Size* is the number of lines of the
prototype.

| | Change | Where | Size | Europe 220–400 kV | MATPOWER RTE |
|---|---|---|---|---|---|
| | *As installed* | | | 7.5 / 5.3 s | 9.0 / 6.2 s |
| **G1** | Read the voltage levels from memory | the app (shipped), the recommender (written) | 10 | 5.6 / 5.3 s | 5.9 / 6.5 s |
| **G2** | Null-flow lines: build only the components that matter | ExpertOp4Grid (written) | 50 | 3.4 / 3.5 s | 4.5 / 3.9 s |
| **G3** | Solve the state after the cut once | recommender (written) | 45 | 2.3 / 2.4 s | 3.2 / 2.8 s |
| **G4** | Keep the study out of the garbage collector's way | the app (shipped) | 10 | 2.0 / 2.4 s | 2.4 / 2.3 s |
| **G5** | Filter by colour without copying the graph | ExpertOp4Grid (written) | 30 | 1.4 / 1.7 s | 2.0 / 1.8 s |
| **G6** | Style what is drawn, plain adjacency sets, flows read once | recommender (written) | 100 | 1.3 / 1.2 s | 1.4 / 1.4 s |
| **G7** | One `dot` run instead of three | ExpertOp4Grid (written) | 20 | 1.2 / 1.1 s | 1.4 / 1.3 s |
| | then none | ExpertOp4Grid, app | 35 | 1.1 / 1.0 s | 1.5 / 1.4 s |

**G0**, the 34-minute contingency, is not in the table: it changes nothing on
the others.

### G0 — Gather the loop nodes in one pass (0.3.6.post1)

Up to 0.3.6, `Structured_Overload_Distribution_Graph.get_dispatch_edges_nodes`
turns the list of loop paths into a set of nodes with `list(set(sum(paths, [])))`.
`sum` copies the accumulated list once per path, so the time grows with the
square of their number — and `_find_loops` lists *every* simple path between
two hubs, on purpose (`DEFAULT_LOOP_PATH_CUTOFF = None`).

| Grid | Contingencies tried / full graphs | Loop paths: median | 90th percentile | Largest |
|---|---|---|---|---|
| France 225/400 kV | 76 / 28 | 5 | 48 | 1,198 |
| France THT | 59 / 59 | 17 | 102 | 300 |
| Europe 380/400 kV | 71 / 46 | 16 | 94 | **175,609**, then 1,545 |
| Europe 220–400 kV | 41 / 26 | 7 | 124 | 414 |
| MATPOWER RTE | 60 / 55 | 3 | 19 | 100 |

The largest is `way_178441344-400`, listed in
`data/pypsa_eur_eur380_400/n1_overload_contingencies.json`. Its 175,609 paths
name 46 distinct nodes; concatenating them took 34 min 25 s of a 34 min 29 s
stage. `sum` runs in C without ever releasing the interpreter, so no other
Python thread runs meanwhile: the backend answers no request until it ends.
Action prediction calls the same function again (`discovery/_orchestrator.py`),
so a complete analysis would take over an hour.

```python
nodes = set(itertools.chain.from_iterable(self.red_loops.Path))
```

ExpertOp4Grid does this, with a test, from 0.3.6.post1. On that contingency the
stage takes 3.3 s with lot 1 (2.0 s with the gains below). Its graph is the same
as before, and so are those of 27 other contingencies over the five grids.

**The action search tripped on the same list**, outside this audit's stage: it
then took 57 to 70 s of a 67 to 80 s analysis.
`_node_splitting.py::identify_node_splitting_type`, in the recommender, rebuilt
the set of loop nodes for each of 38 voltage levels, reading every path through
pandas (`red_loops.Path[loop]`). From 0.3.6.post1 the recommender builds it once,
and only when a voltage level is off the constrained path. The search takes 2 s
and the complete analysis 11 to 12 s, with the same scores and the same 16
actions. The 27 other contingencies keep theirs too.

### G1 — Read the voltage levels from memory

`visualization.get_zone_voltage_levels` and `get_zone_voltage_level_names` each
call `pp.network.load(config.ENV_PATH)`: the network file is parsed twice to
read two columns that the loaded network holds. The result is cached per
process, so the first graph pays: **−1.9 s** on the European grid, −3.1 s on
MATPOWER RTE, −0.3 s on France 225/400 kV.

**Shipped in the app** (`services/analysis/voltage_level_tables.py`): when a
study loads, `/api/config` fills the two module caches
(`_zone_voltage_levels_cache`, `_zone_voltage_level_names_cache`, keyed by path
and modification time) from the network it has just read. That takes 2 to 12 ms,
and gives the tables the library would read in the file, order included, on the
six networks tried. The caches are private to the library: should a release
keep them another way, the app logs it, the library reads the file as before,
and `test_voltage_level_tables.py` fails.

**At its source**, from 0.3.6.post1, the recommender reads them from the network
in memory (`NetworkManager.get_voltage_levels`) and no longer opens the file.
`voltage_level_tables.py` then serves nothing more: delete it once
`recommender-pin.txt` asks for that version.

### G2 — Null-flow lines: build only the components that matter (0.3.6.post1)

`add_relevant_null_flow_lines_all_paths` looks for open or unloaded lines that
would complete the constrained path or a red loop. It tries four strategies.
Up to 0.3.6, each one doubles the null-flow edges, copies every gray edge into
a new graph, copies each connected component of it (`_build_gray_components`),
undoes the doubling — then skips the components without a line of interest, once
copied. On a grid that is 98 % gray that is most of the graph, four times.

The prototype starts from the lines of interest: it walks the gray component
around each and builds only those, and returns at once when none of them is
gray next to a coloured node. **−1.8 to −2.1 s** on the European grid, −1.4 to
−2.6 s on MATPOWER RTE.

**ExpertOp4Grid goes further**, as a component of interest can be the whole
grid. A path is kept when it has at most 7 voltage levels, so each of them is at
most 3 lines away from an end of the path: only the voltage levels that close to
the coloured graph are built and searched. The step takes 0.03 s on the European
grid and 0.04 s on MATPOWER RTE, and 0.3 s at most with 300 more open lines. A
search weighted by the capacities (`capacity_weighted=True`, which the
recommender does not use) follows no such limit and still reads whole
components.

It is the one change that touches the reasoning of the algorithm, so the most
tested one. Before and after, the step gives the same colours, tags and order of
the edges on 36 real graphs, and on 5,099 random ones out of 5,100. On the last
one it keeps another of two equally short paths, a choice that the former code
also made one way or the other from one process to the next. It is now always
the same (§5).

### G3 — Solve the state after the cut once (0.3.6.post1)

Up to 0.3.6, `check_simu_overloads` clones the base variant, opens the
contingency and the overloads, runs the AC load flow, reads a whole observation,
and its caller keeps one boolean: did it converge. `compute_flow_changes_and_rho`
then clones the same variant, opens the same lines and runs the same load flow.
The prototype leaves the first variant in place and reads the flows from it;
when the check does not converge, the DC fallback runs unchanged. **−1.1 to
−1.2 s** on both large grids.

**In the recommender**, the check solves the state as the graph does, keeps what
it read (`SolvedCut`) and hands it over. The graph takes it only when it is the
state it wants: same observation, same lines, same load flow. Extra lines to
cut, a DC graph on an AC observation, the DC fallback and lines back from
maintenance are solved as before.

The app solves that state a third time, after the stage, for the *overflow
analysis* card (`AnalysisMixin._simulate_overflow_cut`). Keeping the variant a
little longer would save that one too; it is not counted here.

### G4 — Keep the study out of the garbage collector's way

A loaded study keeps 361,000 Python objects alive on the European grid. Every
full collection walks them all, 0.2 to 0.3 s each time, three or four times per
graph.

**Shipped in the app** (`services/study_gc.py`): `/api/config` ends with
`gc.freeze()`, which takes the study out of the collector's view.
`RecommenderService.reset()` undoes it, for a desktop process that loads another
study.

Freezing alone gives about half of what this audit first announced (−1.1 to
−1.5 s, part of it noise). Python runs a full collection each time the objects
in view have grown by a quarter; with the study out of view that is soon
reached, twelve times per graph. So the app also raises the first threshold,
from 700 to 10,000 new objects. On the European grid, median of the five
contingencies:

| Per graph | Time in the collector | Full collections |
|---|---|---|
| Before | 1.24 s | 4 |
| Study frozen | 0.73 s | 12 |
| Study frozen, threshold at 10,000 | **0.37 s** | 1 |

The rest of step 2 gains too: over a complete analysis (one CPU, assessment in
series) the collector takes 0.5 s instead of 1.7 s on the European grid, 0.1 s
instead of 0.35 s on France 225/400 kV. The peak memory stays within the noise:
over complete analyses, five studies loaded in a row in one process — each
network freed when the next one loads — and series of 12 and 36 contingency
diagrams. The study loads in the same time, the collection included.

The gain shrinks as the other changes allocate less: at most −0.3 s on the
European grid once G2 and G3 are in, −0.5 to −0.8 s on MATPOWER RTE.

### G5 — Filter by colour without copying the graph (0.3.6.post1)

Up to 0.3.6, `delete_color_edges` copies the whole graph, then removes most of
it; `Structured_Overload_Distribution_Graph.__init__` starts with another full
copy, and the class is built twice per graph. The prototype copies only the
edges that stay, and starts the class from a snapshot without the gray ones:
**−0.4 to −0.8 s**.

ExpertOp4Grid does the same, but its snapshot keeps the gray edges, which two of
the public views show: as plain lists, not as a graph (`GraphSnapshot`). The
search for the hubs reads the view of the coral lines, the only ones it looks
for. On the European grid the structure, its hubs and its loops take 0.01 to
0.02 s instead of 0.17.

### G6 — The recommender's own loops (0.3.6.post1)

- structural antennas searched on plain adjacency sets, not on filtered
  networkx views;
- colours, shapes and labels set on the drawn part only, not on every voltage
  level and line before 98 % of them are dropped;
- `p1`, `i1` and `i2` read in one call instead of two; the nominal voltages
  that only DC needs not built in AC.

Together **−0.1 to −0.6 s**.

**In the recommender**, on an idle machine:

| | Europe 220–400 kV | MATPOWER RTE |
|---|---|---|
| Flows read, nominal voltages | 267 → 23 ms | 230 → 42 ms |
| Styling, without the drawing itself | 181 → 34 ms | 210 → 39 ms |
| Structural antennas | 84 → 53 ms | 95 → 56 ms |

A drawn voltage level keeps all its lines while it is styled, hidden ones
included: its shape depends on them. `p1`, `i1` and `i2` are still read in two
calls, but of these columns only. The nominal voltages are still built in AC,
from the table the network manager keeps in memory.

### G7 — Graphviz

Up to 0.3.6, `Printer.display_geo` runs `dot` three times in HTML mode: a PDF,
deleted right away, then the SVG and the JSON of the same layout. One run writes
both (`dot -Tsvg -o g.svg -Tjson -o g.json`) and the PDF can go: **−0.1 to
−0.2 s** on most graphs, −0.4 s on the largest one timed (452 lines drawn).

From 0.3.6.post1, one run writes the three. The PDF stays, since ExpertOp4Grid's
other users read it; without a second layout it costs some 13 ms. Over 18 real
graphs the drawings are the same, on Graphviz 2.43 and 14.1.

Then none is needed. The prototype `no_layout` writes the same model without
any layout: the Geo view gets the same lines, and the Hierarchical view the
same drawing, since the app lays it out again from the model. It changes little
on a small graph and takes the 452-line one from 0.64 to 0.38 s.

In the app, the Hierarchical iframe is mounted even while the Geo view is shown
(`VisualizationPanel.tsx`, `display: none`), so the browser asks for that second
layout after every analysis: two more `dot` runs, 0.05 to 0.25 s of server time
(0.7 s for the 452 lines), taken while action prediction runs. Mounting it the
first time the operator opens that view removes them.

## 4. Looked at and left out

- **DC for the flow changes** (`USE_DC_FOR_OVERFLOW_GRAPH`): no faster — the
  convergence check stays in AC and the DC runs come on top — and other
  results: loadings off by up to 0.55 p.u., two to four lines of another colour.
- **Starting the load flow from the N-1 state** instead of N: the same seven
  iterations (695 against 681 ms on the European grid).
- **Finding the loop nodes by reachability** instead of listing the paths: the
  same nodes on four grids (310 calls out of 310), but too many on France THT
  (16 calls out of 118), where unloaded lines are walked both ways. Listing the
  paths takes 17 ms at most outside the contingency above, and 0.9 s on it.
- **Limiting the length of the loop paths**: drops real loops; the library
  leaves it off for that reason.

One item is measured but not prototyped: **a load flow that diverges is run four
times** before DC takes over (`NetworkManager.run_load_flow`: two starting
points, in fast then in slow mode), 0.4 s on France THT and 2.2 s on MATPOWER
RTE. It happens on 4 of the 59 THT contingencies tried and 6 of the 60
MATPOWER RTE ones. Whether the slow mode ever recovers a case the fast one
loses is worth counting before cutting it.

## 5. Same graphs?

`--compare` builds each graph with the installed libraries, then with the
prototypes, and compares the flow of every line, the loadings after the cut,
every node and line of the graph with its attributes, the constrained path, the
loop nodes, the antennas and the model embedded in the HTML.

| Grid | Graphs compared (full, pocket, DC) | Identical |
|---|---|---|
| France 225/400 kV | 40 (10, 30, 0) | 40 |
| Europe 380/400 kV | 12 (7, 5, 0) | 12 |
| Europe 220–400 kV | 8 (5, 3, 0) | 8 |
| MATPOWER RTE | 7 (5, 1, 1) | 7 |
| France THT | 16 (13, 0, 3) | 3, and 10 but for the last digits of the solver |

On the three THT graphs left, no flow differs by more than 0.00001 MW, but a
line without flow takes its direction from that rounding. Two still draw the
same graph; the third draws one idle line with another arrow. A control that
only solves one more load flow beforehand (`extra_lf`) gives the same
differences on the same three graphs, and on one more.

- **Lot 1 as shipped**, on 0.3.5: 27 contingencies over the five grids, before
  and after, 27 identical graphs; and 5 complete analyses on two grids, the
  same actions with the same figures.
- **Lots 0 and 2 as written**, on 0.3.6: the same 27 contingencies and the
  frozen one, 28 identical graphs; and their 28 complete analyses, the same
  actions with the same scores, in the same order.
- **Lot 3 as written**, on top of them: the same 28 contingencies. 24 graphs are
  identical, and the 4 others, on THT, but for the last digits of the solver:
  one load flow fewer is enough to change them. Their complete analyses give the
  same actions with the same scores, in the same order. Solved from the same
  state, the flows and loadings after the cut are the same bit for bit, in AC, in
  DC and with a DC transfer, on four grids.
- **The other prototypes on 0.3.5 and 0.3.6**: 20 contingencies, four per grid.
  The 16 outside THT are identical. On THT, three differ by the last digits of
  the solver only, and one draws idle lines with another arrow, as above; the
  control gives that one too.
- **Complete analyses** (step 1 to the last suggestion): the same actions in
  the same order on the 8 contingencies compared, two of them on THT. One
  combined pair of THT differs, one the library already flags as unreliable.
- **Served pages without a layout**: on 3 contingencies, up to 452 lines, the
  Hierarchical view draws every element at the same place. The Geo data hold
  the same lines, a few of them listed in another order.
- **ExpertOp4Grid's own tests** all pass with lots 0 and 2 (518 on
  Python 3.12). One was adapted: it calls `_build_gray_components` directly, and
  G2 changes what that takes.
- **The recommender's own tests** all pass with lot 3 (2,197, slow ones left
  out), on ExpertOp4Grid 0.3.5, 0.3.6 and 0.3.6.post1.
- **The app's backend tests** all pass on the two 0.3.6.post1 packages, built as
  their release will build them (1,712). Six of them read the recommender's
  sample grid, which no version of its package holds: it was put beside it.

**France THT gave another graph from one run to the next; ExpertOp4Grid
0.3.6.post1 ends it.** To close a loop through an open line, the null-flow step
keeps the shortest path, and of two equally short ones the first it reads. It
read the ends of the paths in the order of a Python set, which changes with each
process. Over 12 processes, five of the six THT contingencies tried gave 2 to 9
different results; the 18 tried on the other grids always gave the same one. On
`MARMAL61SSVA6` and `DAMBRL72VERGE` the suggestions changed too: two complete
analyses out of four proposed to reconnect the transformers `EGUZOY761` and
`EGUZOY772`, the two others put two other actions in their place.

The step now reads the ends by name:

- **Graphs**: under three processes, each of the 28 contingencies gives the same
  one. The 22 of the four other grids are those of before.
- **Complete analyses**: the same scores and suggestions under 6 processes on
  THT, 2 or 3 on the other grids. On the four other grids nothing changes. On
  THT, each analysis is one the former code gave.
- **The two reconnections** are no longer proposed on these two contingencies.
  They added 12 to 16 points to the overload of `MARMAL61PAUDY`.
- **Studies made before** in the same process change no suggestion either: the
  six THT contingencies were also run in the reverse order. One more
  disconnection is then scored on `DAMBRL72VERGE`, far too low to be proposed.
  It comes from the app, not from the graph: the disconnection of the lines that
  a graph cuts joins the action dictionary (`ensure_disconnections`) and stays
  there for the next studies.

The comparisons at the top of this section date from before, and fix the order
of the sets (`PYTHONHASHSEED=0`).

## 6. Order of work

Lots 1 to 4 have the times of the prototypes (§3), each lot on top of the
previous ones. Those of the code as written follow.

| Lot | Changes | Where | Europe 220–400 kV | MATPOWER RTE |
|---|---|---|---|---|
| | *As audited* | | 7.5 / 5.3 s | 9.0 / 6.2 s |
| 0, **fixed**, to be released | G0 | ExpertOp4Grid, one line; recommender, its action search | 34 min → 3.3 s on the frozen contingency, then 57 → 2 s for the search | |
| 1, **shipped** | G1 by filling the caches, G4 | app only, no release needed | 4.1 / 4.2 s | 5.5 / 4.9 s |
| 2, **written**, to be released | G2, G5, G7 (one `dot`); the same graph every time | ExpertOp4Grid | 2.5 / 2.2 s | 2.8 / 2.8 s |
| 3, **written**, to be released | G3, G6, G1 at its source | recommender | 1.2 / 1.1 s | 1.4 / 1.3 s |
| 4 | G7 without a layout, iframe on demand | ExpertOp4Grid, app | 1.1 / 1.0 s | 1.5 / 1.4 s |

The app takes the recommender from `recommender-pin.txt`, and any ExpertOp4Grid
from the lower bound in `pyproject.toml` (0.3.5): raise both to 0.3.6.post1 once
the two versions are on PyPI, for lots 0, 2 and 3. Each library works with the
other's 0.3.5 and 0.3.6, so either can come first. ExpertOp4Grid's reaches the
app at the first build that follows its release, next to the recommender 0.3.5
still pinned. The 28 complete analyses were run on that pair too: the same
scores and actions as before it, or, on THT, those of one of the former code's
runs (§5). Lot 4 mostly helps the graphs with hundreds of lines.

**Lot 1 as shipped**, on 0.3.5: best of three processes per contingency, then
the median one. They ran one at a time on an idle machine; the audit's ran two
side by side, hence its longer times.

| Grid | First graph | Next graphs |
|---|---|---|
| France 225/400 kV | 1.2 → **0.75 s** | 0.9 → **0.8 s** |
| France THT, RTE7000 | 1.7 → **1.1 s** | 1.3 → **1.2 s** |
| Europe 380/400 kV | 1.9 → **1.35 s** | 1.6 → **1.2 s** |
| Europe 220–400 kV | 5.7 → **3.6 s** | 4.1 → **3.7 s** |
| France, MATPOWER RTE | 7.0 → **4.1 s** | 5.0 → **4.1 s** |

On MATPOWER RTE that is the gain the prototypes promised (41 % off the first
graph, 18 % off the next ones). On the European grid it is less: 37 % instead
of 45, and 12 % instead of 21, G4 having been overestimated.

**Lot 2 as written**, on 0.3.6 and with lot 1 in, measured the same way:

| Grid | First graph | Next graphs |
|---|---|---|
| France 225/400 kV | 0.85 → **0.45 s** | 0.8 → **0.45 s** |
| France THT, RTE7000 | 1.2 → **0.75 s** | 1.3 → **0.7 s** |
| Europe 380/400 kV | 1.35 → **0.8 s** | 1.2 → **0.7 s** |
| Europe 220–400 kV | 3.7 → **2.2 s** | 3.7 → **1.9 s** |
| France, MATPOWER RTE | 4.5 → **2.5 s** | 4.6 → **2.3 s** |

The stage takes 35 to 50 % less, on the small grids as on the large ones.

**Lot 3 as written**, on top of the others, measured the same way:

| Grid | First graph | Next graphs |
|---|---|---|
| France 225/400 kV | 0.6 → **0.25 s** | 0.6 → **0.25 s** |
| France THT, RTE7000 | 0.8 → **0.5 s** | 0.8 → **0.55 s** |
| Europe 380/400 kV | 0.95 → **0.55 s** | 0.85 → **0.5 s** |
| Europe 220–400 kV | 2.5 → **1.2 s** | 2.4 → **1.1 s** |
| France, MATPOWER RTE | 2.6 → **1.3 s** | 2.8 → **1.3 s** |

That is 33 to 55 % less, and what the prototypes promised. The machine was
slower that day than for lot 2, hence a first column above the last one of the
previous table.

With lot 4 too, what is left is one load flow (0.5 to 0.7 s) and 0.5 to 0.8 s of
everything else. Over a whole step 2 (one CPU, assessment in series), the gains
take the European grid from 19.6 to 12.4 s and MATPOWER RTE from 36.4 to 30.4 s:
the stage to look at next is the assessment of the actions, 8 and 20 s of what
remains.

## 7. Reproducing

```bash
git lfs pull                                   # the European network
pip install -r recommender-pin.txt             # the backend's environment, plus graphviz

python benchmarks/bench_overflow_graph.py --grid eur --cpus 0,1             # call tree, libraries as installed
python benchmarks/bench_overflow_graph.py --grid eur --cpus 0,1 --compare   # against the prototypes: times and graphs
python benchmarks/bench_overflow_graph.py --grid eur --no-tree --prototypes null_flow,single_lf
python benchmarks/bench_overflow_graph.py --grid eur380 --contingencies way_178441344-400 --prototypes loops
```

The prototypes are one function each in `benchmarks/overflow_step/prototypes.py`:
`loops` (G0), `null_flow` (G2), `single_lf` (G3), `colour_views` (G5),
`antennas`, `style_drawn`, `flow_arrays` (G6), `one_dot`, `no_layout` (G7). G1
and G4 left the file when they shipped: the bench now has them in both of its
runs. The others patch the versions named at the top; a later one may move what
they patch. On libraries that have lots 0, 2 and 3 (0.3.6.post1), all are passed
over but `no_layout`: `--compare --prototypes all_no_layout` measures what is
left to gain, lot 4.
