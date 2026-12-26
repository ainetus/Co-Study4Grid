# Actions simulated several at a time (2026-12)

**Status:** in the app; needs `expert_op4grid_recommender` 0.3.8, and
0.3.8.post2 for the actions in one run (§ 5, whose times are those of that version).
**Scope:** the assessment of the suggested actions, the longest stage of
Analyze & Suggest: one load flow per action, one after the other until now
([`action-simulation-2026-12.md`](action-simulation-2026-12.md)).
**Code:** `expert_backend/services/parallel_simulation/`.

## TL;DR

- Up to three **helper processes** hold a copy of the study beside the server
  and simulate the actions it sends them. **Step 2 takes 1.7 to 2.5 times
  less**, with the same results.
- They start with the first contingency of a study and end with the study, or
  after ten minutes without work. Each one takes **0.5 to 1 GB**.
- None on the small grids, on a machine short of memory or processors, nor on
  the multi-player Space. `COSTUDY4GRID_SIMULATION_HELPERS` decides otherwise.
- **On the Space, all the actions in one run instead** (§ 5): Analyze & Suggest
  takes 1.5 to 2.2 times less, for no other process. The loadings move by less
  than 0.1 point.

## 1. Who does what

1. The operator picks a contingency. The server draws it; meanwhile each helper
   loads the study, then solves the same N-1 state. The next contingencies only
   cost it that load flow.
2. Step 2 reaches the assessment. The server simulates the first action itself,
   so the first card waits for nobody, and the helpers take the next ones. Whoever
   is done takes the next action left.
3. The cards come out in the order of the server alone.
4. A helper returns the values of the state after the action (flows, loadings,
   voltages…). The diagrams of an action, though, read the server's network,
   where that state does not exist yet: the server solves it there after the
   `result` event, one action at a time, leaving the network free in between. It
   stops as soon as the operator goes on to another analysis, contingency or
   study; a card still on screen then has its state solved on the first click.

An analysis that starts before the helpers are ready goes on without them, and
they join in when they are.

## 2. Same results

A load flow starts from the state before it, so its last digits depend on the
path followed. A helper follows the server's: network, N load flow, contingency
load flow, action load flow. Its N-1 state is compared with the server's before
it is given an action, and it is left aside if they differ (by more than 1e-6).

Every answer of the app was compared, helpers against server alone, on the
contingencies of [`action-simulation-2026-12.md`](action-simulation-2026-12.md)
§ 3, with 3 helpers and all of them at work:

| Grid | Values compared | Different |
|---|---|---|
| Small test grid | 12,127 | 0 |
| France 225/400 kV | 276,908 | 0 |
| France, MATPOWER RTE | 782,076 | 0 |
| Europe 220–400 kV | 1,072,767 | 0 |
| France, RTE (1 contingency) | 502,607 | 0 |
| France THT, RTE7000 | 337,977 | 6,674, by 1e-9 MW at most (4e-11 on a loading) |

France THT is the grid whose last digits already move when the same analysis is
run twice in a row: as many differences, of the same size. Two results made of
these digits alone can then read otherwise, before this change as after it: the
arrow of a line that carries nothing, and the coefficients of a combined pair
already rejected as unreliable.

## 3. Times

Same session, helpers used one analysis out of two, medians of 2 to 4 runs, on a
12-core machine where other programs kept 7 to 8 cores busy.

| Grid (actions) | Step 2, server alone | With 3 helpers | First card |
|---|---|---|---|
| France 225/400 kV (10) | 0.94 s | 0.47 s | 0.19 → 0.23 s |
| France THT, RTE7000 (15) | 4.2 s | 1.75 s | 0.74 → 0.79 s |
| France, MATPOWER RTE (3) | 2.7 s | 1.6 s | 1.1 → 1.2 s |
| Europe 220–400 kV (15) | 8.7 s | 4.6 s | 1.7 → 2.0 s |
| France, RTE (15) | 19.1 s | 7.6 s | 3.05 → 3.03 s |

A helper is ready 3 s (France 225/400 kV) to 8 s (France, RTE) after the first
contingency of the study, then a fraction of a second after the next ones.

### What it costs

- **Analysis started at once**, while the helpers load the study: no gain on
  Europe (9.7 to 11 s either way), some on France, where they join in (18.8 →
  15.0 s), and a loss on MATPOWER RTE (2.1 → 2.5 s), whose three actions are done
  before they are ready. A lower priority for the helpers (`nice`) does not help:
  same times on a calm machine, and with half of the processors busy, step 2 on
  Europe goes from 4.3 to 5.3 s once they are ready.
- **A card clicked within seconds of the end** of the analysis can wait for one
  simulation more: 0.3 → 0.5 to 1.2 s on Europe, 0.5 → 1.3 to 2.2 s on France.
  The analysis itself ended 4 to 11 s earlier.
- **An analysis started within 5 to 15 s of the end of the previous one** used
  to share the network with those states: 3.6 s on Europe (8 actions), 8.2 s on
  the detailed French grid. They stop for it since 2026-12-25: 2.1 and 5.9 s, as
  for an analysis on its own. It still waits for the state being solved, if any
  (0.3 to 0.4 s).
- **A machine already saturated by other programs**: four simulations share the
  processors left. On Europe, the first card then came after 4.6 s instead of
  1.6, and the last one no earlier.

## 4. How many

`helper_count`: the smallest of

- 3;
- half the processors;
- what fits in a quarter of the memory (of the container, if any), at 0.35 GB
  plus 0.1 MB per branch each: a bit more than they were seen to take (0.5 GB
  on France 225/400 kV, 0.6 on France THT, 0.9 on Europe, 1.0 on MATPOWER RTE).

None under 1,000 branches, where a simulation takes milliseconds.

| `COSTUDY4GRID_SIMULATION_HELPERS` | |
|---|---|
| unset, `auto` | the rule above |
| `0` | the server alone |
| a number | that many, on any grid |

The multi-player gateway starts each player's backend with `0`, unless the
variable is set: it admits the players on the memory of one process each, and the
Space has two processors.

## 5. In one run, for the online Space

The Space has two processors, and admits its players on the memory of one process
each: no room for helpers. The gateway sets `COSTUDY4GRID_GROUPED_SIMULATION=1`
for its players' processes, and the server then simulates the suggested actions in
one security analysis of pypowsybl (`grouped_simulations` of the recommender):
the network is handed over once instead of once per action, and each action starts
from the N-1 state. How it works, and which actions it leaves to the usual
simulation: `docs/architecture/simulation-pipeline.md` of the recommender, § 6.

It is off everywhere else, because **the results move a little**: the run stops
closer to the exact load flow than the simulation of one action, which leaves up
to 1 MW between production and consumption. Every answer of the app was compared,
one by one against one run, on 114 contingencies of 15 of the networks shipped
with the app (France 225/400 kV, Europe and their real hours, THT, MATPOWER RTE):

| | Compared | What moves |
|---|---|---|
| Max loading of a card | 1,566 | 0.055 point at most, 0.0002 in the middle; 15 cards show another tenth of a point |
| Whether the action relieves the overloads | 1,566 | 1: the overloaded line goes down by 1.0000 or 0.9992 point, and the threshold is 1 |
| Most loaded line | 1,566 | 3: circuits in series, equally loaded |
| Overloads listed after the action | 1,566 | 3: these circuits (2), and a line at 95.000 %, the threshold (1) |
| Estimated max loading of a pair | 8,972 | 8 by more than 0.1 point |
| Whether the pair relieves the overloads | 8,972 | 2 |

- **A pair that moves is one the estimate hardly settles.** Two openings on the
  same path, each of which already cancels the flow of the other line (5 of the
  8); coefficients of 1.5 to 2.9, which amplify the last digits (2); a line at the
  2 % of worsening from which one already overloaded in N counts (1). One goes from
  281 to 152 %, which is what its simulation gives. One by one, the same analysis
  run again can move them too.
- **An action whose load flow does not converge on its own** can converge in the
  run: 2 of 2,134 on the detailed French grids. The card then shows a loading
  instead of the failure.
- **The same action simulated by hand** can read a few hundredths of a point
  otherwise than on its card.
- **The diagrams of a card show its values**: the state is solved on the server's
  network after the `result` event, as those of the helpers (§ 1), then takes the
  flows and the voltages of the run.

### Times

The server alone in both cases, on the machine of § 3 left to it alone this time;
medians of 2 to 6 analyses.

| Grid (actions) | Analyze & Suggest, one by one | In one run | First card |
|---|---|---|---|
| France 225/400 kV (16) | 1.2 s | 0.8 s | 0.3 → 0.65 s |
| France 225/400 kV (10) | 0.8 s | 0.4 s | 0.2 → 0.4 s |
| France THT, RTE7000 (16) | 2.0 s | 1.2 s | 0.5 → 1.0 s |
| Europe 220–400 kV (8) | 4.1 s | 2.3 s | 1.5 → 2.2 s |
| Europe 220–400 kV (16) | 7.1 s | 3.2 s | 1.7 → 2.6 s |
| France, MATPOWER RTE (16) | 12.4 s | 6.9 s | 4.3 → 5.8 s |

The Space is two to three times slower, depending on the day. An analysis on
Europe took 9.5 to 14 s there with 8 actions, one by one, and 17 to 22 s with 16:
a little over half of that is expected in one run.

- **The cards come after the run**: the first one later than one by one, the last
  one sooner. Since 0.3.8.post3 of the library, each state is handed over as soon as
  it is built, the lines the graph cut are one more action of the run, and the
  suggestions are named before it:
  [`analysis-wait-2026-12.md`](analysis-wait-2026-12.md) has the times of the whole
  wait.
- **Three actions or fewer are simulated one by one**: the run solves the N-1 state
  again first, and would take as long.
- **A card clicked as soon as the analysis ends** waits for its state to be solved:
  0.6 to 0.95 s instead of 0.25 on Europe. They all are 2 to 5 s later, the first
  card of the feed first.
- **Memory**: 1.65 GB at most instead of 1.57 on Europe.

## 6. When something goes wrong

The server never needs a helper: what one cannot do comes back to it.

| | |
|---|---|
| The action cannot be sent, or its simulation fails there | the server simulates it, and reports the failure if there is one |
| The process ends by itself (out of memory…) or cannot load the study | its action goes back to the server; it is not replaced before the next study |
| No answer for 60 s, the server having nothing else to do | the process is ended, its action goes back to the server |
| Its N-1 state is not the server's | it is given no action of that contingency |
| Another study is loaded, or the server stops, even killed | the helpers end: they live as long as their standard input |

The backend's log says how many actions the helpers simulated (`[helpers]` lines);
the `result` event carries it too (`reassessment_parallelism`).

## 7. Ruled out

- **Threads on the server's network**: it has one working variant for all of
  them. pypowsybl's option for one per thread only works from Python's main
  thread, and the analysis does not run there.
- **Threads, each on its own copy** (the recommender's own parallel
  reassessment): they share one Java memory, whose clean-up stops them all.
  Never faster at these numbers of actions
  (`docs/architecture/simulation-pipeline.md` of the recommender, § 6).
- **`fork`**: the Java machine inside pypowsybl does not survive it.
- **Handing the network over in binary** instead of loading the study: the N-1
  state then differs in its last digits, and so does what follows.
- **Several actions in one security analysis, beside the helpers**: the same time
  as three helpers at best, all the cards together at the end, and results that
  move. Only worth it where there is no helper (§ 5).
