# Overflow-graph step — performance audit (2026-12)

**Status:** audit and measured prototypes; nothing here ships yet. The
prototypes patch the installed libraries at run time
([`benchmarks/overflow_step/prototypes.py`](../../benchmarks/overflow_step/prototypes.py));
the changes belong in ExpertOp4Grid, Expert_op4grid_recommender and the app.
**Scope:** the *Overflow analysis* stage of Analyze & Suggest
(`overflow_graph_time`), from the start of step 2 to its `pdf` event. Step 1,
action prediction and assessment are other stages
([`history/analyze-suggest-2vcpu.md`](history/analyze-suggest-2vcpu.md)).
**Versions:** `expert_op4grid_recommender` 0.3.4.post2 (the pin, "the
recommender" below), `expertop4grid` 0.3.4 (imported as `alphaDeesp`),
`pypowsybl` 1.18.0.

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
  4.5 s.
- **Four changes bring most of the rest**: read the voltage levels from memory
  instead of parsing the network file twice more, build only the null-flow
  components that matter, solve the state after the cut once, and stop copying
  the graph to filter it by colour.
- **Without waiting for a library release**, two changes in the app alone take
  the European grid from 7.5 to 4.1 s for the first graph, and from 5.3 to
  4.2 s for the next ones (§6).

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
| **G1** | Read the voltage levels from memory | recommender, or the app | 10 | 5.6 / 5.3 s | 5.9 / 6.5 s |
| **G2** | Null-flow lines: build only the components that matter | ExpertOp4Grid | 50 | 3.4 / 3.5 s | 4.5 / 3.9 s |
| **G3** | Solve the state after the cut once | recommender | 45 | 2.3 / 2.4 s | 3.2 / 2.8 s |
| **G4** | Keep the study out of the garbage collector's way | app | 10 | 2.0 / 2.4 s | 2.4 / 2.3 s |
| **G5** | Filter by colour without copying the graph | ExpertOp4Grid | 30 | 1.4 / 1.7 s | 2.0 / 1.8 s |
| **G6** | Style what is drawn, plain adjacency sets, flows read once | recommender | 100 | 1.3 / 1.2 s | 1.4 / 1.4 s |
| **G7** | One `dot` run instead of three | ExpertOp4Grid | 20 | 1.2 / 1.1 s | 1.4 / 1.3 s |
| | then none | ExpertOp4Grid, app | 35 | 1.1 / 1.0 s | 1.5 / 1.4 s |

**G0**, the 34-minute contingency, is not in the table: it changes nothing on
the others.

### G0 — Gather the loop nodes in one pass (fix first)

`Structured_Overload_Distribution_Graph.get_dispatch_edges_nodes` turns the
list of loop paths into a set of nodes with `list(set(sum(paths, [])))`.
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

Same result, and the stage takes 4.5 s on that contingency, 2.0 s with the
gains below.

Action prediction, outside this audit, trips on the same list: it takes 45 s
there once the stage is fixed. `_node_splitting.py::identify_node_splitting_type`
rebuilds the set of loop nodes for each of 38 voltage levels, reading every
path through pandas (`red_loops.Path[loop]`). Iterating over the column
(`for path in red_loops.Path`) brings it to 7 s, with the same 16 actions;
building the set once would take most of the rest away.

### G1 — Read the voltage levels from memory

`visualization.get_zone_voltage_levels` and `get_zone_voltage_level_names` each
call `pp.network.load(config.ENV_PATH)`: the network file is parsed twice to
read two columns that the loaded network holds. The result is cached per
process, so the first graph pays: **−1.9 s** on the European grid, −3.1 s on
MATPOWER RTE, −0.3 s on France 225/400 kV.

Fix: `env.network_manager.network.get_voltage_levels(attributes=["name",
"nominal_v"])`, a few milliseconds. Before a release, the app can fill the two
module caches (`_zone_voltage_levels_cache`, `_zone_voltage_level_names_cache`,
keyed by path and modification time) itself at the end of `/api/config`.

### G2 — Null-flow lines: build only the components that matter

`add_relevant_null_flow_lines_all_paths` looks for open or unloaded lines that
would complete the constrained path or a red loop. It tries four strategies.
Each one doubles the null-flow edges, copies every gray edge into a new graph,
copies each connected component of it (`_build_gray_components`), undoes the
doubling — then skips the components without a line of interest, once copied.
On a grid that is 98 % gray that is most of the graph, four times.

The prototype starts from the lines of interest: it walks the gray component
around each and builds only those, and returns at once when none of them is
gray next to a coloured node. **−1.8 to −2.1 s** on the European grid, −1.4 to
−2.6 s on MATPOWER RTE.

It is the one change that touches the reasoning of the algorithm, so the one to
review and test most (§5).

### G3 — Solve the state after the cut once

`check_simu_overloads` clones the base variant, opens the contingency and the
overloads, runs the AC load flow, reads a whole observation, and its caller
keeps one boolean: did it converge. `compute_flow_changes_and_rho` then clones
the same variant, opens the same lines and runs the same load flow. The
prototype leaves the first variant in place and reads the flows from it; when
the check does not converge, today's DC fallback runs unchanged. **−1.1 to
−1.2 s** on both large grids.

The app solves that state a third time, after the stage, for the *overflow
analysis* card (`AnalysisMixin._simulate_overflow_cut`). Keeping the variant a
little longer would save that one too; it is not counted here.

### G4 — Keep the study out of the garbage collector's way

A loaded study keeps 345,000 Python objects alive on the European grid, and
every full collection walks them all, 0.17 s each time: 1.0 to 1.1 s per graph.
`gc.freeze()` at the end of `/api/config` takes them out of its view, with
`gc.unfreeze()` in `RecommenderService.reset()` for a desktop process that
loads another study. It costs one collection when the study loads.

Today it is worth **−1.1 to −1.5 s** on the European grid (§6, first lot). Its
gain shrinks as the other changes allocate less: at most −0.3 s there once G2
and G3 are in, −0.5 to −0.8 s on MATPOWER RTE. It should help every other stage
that allocates, action prediction and assessment included; that was not
measured.

### G5 — Filter by colour without copying the graph

`delete_color_edges` copies the whole graph, then removes most of it;
`Structured_Overload_Distribution_Graph.__init__` starts with another full copy,
and the class is built twice per graph. Its views never read a gray edge.
Building the copies from the edges that stay, and a snapshot without the gray
ones, gives the same views: **−0.4 to −0.8 s**.

### G6 — The recommender's own loops

- structural antennas searched on plain adjacency sets, not on filtered
  networkx views;
- colours, shapes and labels set on the drawn part only, not on every voltage
  level and line before 98 % of them are dropped;
- `p1`, `i1` and `i2` read in one call instead of two; the nominal voltages
  that only DC needs not built in AC.

Together **−0.1 to −0.6 s**.

### G7 — Graphviz

`Printer.display_geo` runs `dot` three times in HTML mode: a PDF, deleted right
away, then the SVG and the JSON of the same layout. One run writes both
(`dot -Tsvg -o g.svg -Tjson -o g.json`) and the PDF can go: **−0.1 to −0.2 s**
on most graphs, −0.4 s on the largest one timed (452 lines drawn).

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

- **Complete analyses** (step 1 to the last suggestion): the same actions in
  the same order on the 8 contingencies compared, two of them on THT. One
  combined pair of THT differs, one the library already flags as unreliable.
- **Served pages without a layout**: on 3 contingencies, up to 452 lines, the
  Hierarchical view draws every element at the same place. The Geo data hold
  the same lines, a few of them listed in another order.
- **ExpertOp4Grid's own tests**: 433 of the 434 that pass as installed still
  do. The last one calls `_build_gray_components` directly, and G2 changes what
  it returns. 27 others fail either way, nearly all for test data the published
  package does not hold; five of them cover null-flow lines, to run with G2.

## 6. Order of work

| Lot | Changes | Where | Europe 220–400 kV | MATPOWER RTE |
|---|---|---|---|---|
| | *Today* | | 7.5 / 5.3 s | 9.0 / 6.2 s |
| 0 | G0 | ExpertOp4Grid, one line | 34 min → 4.5 s on the frozen contingency | |
| 1 | G1 by filling the caches, G4 | app only, no release needed | 4.1 / 4.2 s | 5.5 / 4.9 s |
| 2 | G2, G5, G7 (one `dot`) | ExpertOp4Grid | 2.5 / 2.2 s | 2.8 / 2.8 s |
| 3 | G3, G6, G1 at its source | recommender | 1.2 / 1.1 s | 1.4 / 1.3 s |
| 4 | G7 without a layout, iframe on demand | ExpertOp4Grid, app | 1.1 / 1.0 s | 1.5 / 1.4 s |

Lots 0 and 1 depend on nothing. Lots 2 and 3 are independent of each other; the
app takes them with a bump of `recommender-pin.txt`. Lot 4 mostly helps the
graphs with hundreds of lines.

What is left is one load flow (0.5 to 0.7 s) and 0.5 to 0.8 s of everything
else. Over a whole step 2 (one CPU, assessment in series), the gains take the
European grid from 19.6 to 12.4 s and MATPOWER RTE from 36.4 to 30.4 s: the
stage to look at next is the assessment of the actions, 8 and 20 s of what
remains.

## 7. Reproducing

```bash
git lfs pull                                   # the European network
pip install -r recommender-pin.txt             # the backend's environment, plus graphviz

python benchmarks/bench_overflow_graph.py --grid eur --cpus 0,1             # call tree, libraries as installed
python benchmarks/bench_overflow_graph.py --grid eur --cpus 0,1 --compare   # against the prototypes: times and graphs
python benchmarks/bench_overflow_graph.py --grid eur --no-tree --prototypes vl_tables,gc_freeze
python benchmarks/bench_overflow_graph.py --grid eur380 --contingencies way_178441344-400 --prototypes loops
```

The prototypes are one function each in `benchmarks/overflow_step/prototypes.py`:
`loops` (G0), `vl_tables` (G1), `null_flow` (G2), `single_lf` (G3), `gc_freeze`
(G4), `colour_views` (G5), `antennas`, `style_drawn`, `flow_arrays` (G6),
`one_dot`, `no_layout` (G7). They patch the versions named at the top; another
version may move what they patch.
