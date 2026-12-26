# A study loaded and drawn sooner (December 2026)

`POST /api/config` and the N diagram after it, best of four loads on a laptop, each
in a fresh process — as a player of the online Space gets, two to three times
slower there:

| Grid | Load + diagram, before | Now |
|---|---|---|
| Europe 220–400 kV | 1.86 + 0.93 s | **1.56 + 0.82 s** |
| MATPOWER RTE | 2.52 + 0.87 s | **2.01 + 0.98 s** |
| France THT, RTE 7000 | 0.79 + 1.12 s | **0.62 + 0.32 s** |
| France 225/400 kV (January 2025) | 0.48 + 0.28 s | **0.43 + 0.28 s** |

The diagram is drawn while the load ends: what is counted for it is what is left to
wait then, more of it when the load is shorter.

On the Space, the N diagram of a grid is also [drawn once for all the
players](../../features/multi-player-space.md#how-it-works): it is then sent in 10 to
30 ms.

## What changed

In the app:

- **The N state is solved once.** The library solves it when it builds its
  environment, and the diagrams solved it again from the same network with the same
  parameters. They now start from a copy of that state (`services/study_env.py`).
  In slow mode, or when that load flow did not converge, they solve their own.
- **The actions are read once**: `update_config` hands them to the library
  (`setup_environment_configs_pypowsybl(dict_action=…)`) instead of letting it read
  the file again.
- **No garbage collection during the load** (`study_gc.pause_collections`): nearly
  all it makes stays, and the collector walked it several times for nothing. What
  the previous study left is freed before.
- **The border lines have a position** (`diagram/layout_completion.py`): pypowsybl
  placed their far end itself, far away from the network, which took it most of the
  drawing on the RTE 7000 grids.
- The consigned lines of the Context tab read their tables as lists.

In `expert_op4grid_recommender` 0.3.8.post3:

- The tables of the network (`NetworkTopologyCache`, the thermal limits) are read as
  plain lists. Read through pandas, a text column costs six to ten times more with
  pandas 3, and row by row a hundred times more.
- An action is classified without deriving the bus of each element from its
  switches, which the classifier does not read.
- `SimulationEnvironment.base_load_flow` tells how the first load flow ended.

## Same results

- The tables the library builds are identical before and after on five grids with
  pandas 3 and three with pandas 2, and so are the types of 116,110 actions.
- The snapshot of the Context tab is identical on eleven grids.
- Nine studies played whole — diagrams, both steps, cards, tables, actions by hand,
  pairs —, each on a network of its own (three French 225/400 kV, two pan-European,
  two RTE 7000, two MATPOWER), 0.5 to 2.3 million values each: no difference. The
  border lines' position had been compared apart, being a change of the drawing ([`grid-layout-coordinate-scale.md`](../../data/grid-layout-coordinate-scale.md)).

## What is left

Reading the network in pypowsybl takes a quarter of the load, the environment of the
library a third — half of it the first load flow — and the actions a tenth to a
fifth. Drawing is pypowsybl's.
