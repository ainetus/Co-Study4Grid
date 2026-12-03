# Several Game Mode players on one Hugging Face Space — design and measurements

Status (2026-12-03): **implemented** (PR ainetus/Co-Study4Grid#242; the gateway,
`expert_backend/gateway/`, is the Space's `CMD`). This is the design record: the
measurements, the options compared and the plan as it was proposed. How the
shipped feature behaves, its settings, how to run it and its tests:
[`../features/multi-player-space.md`](../features/multi-player-space.md).

What changed from the plan below while implementing it:

- the session id is new at every page load and never stored: a duplicated tab
  copies `sessionStorage` and would share its seat, and a reload restarts the
  game anyway;
- the optional Phase-1 occupancy guard was dropped, since Phase 2 shipped with
  it;
- the per-client cap was left out: players at one event often share one
  public IP;
- `MAX_CONTINGENCY_VARIANTS` stays fixed: with a fresh worker per study, a
  player views one contingency per worker;
- before its first study, a tab's GETs are answered by a warm worker (what a
  fresh backend says); only a seat that *ended* gets `410 SESSION_EXPIRED`.
  Gateway errors carry `Cache-Control: no-store`, because a cached early 404 /
  410 on `/api/context-map` hid the Context tab in the first browser run.

Verified end to end (2 vCPU, 16 GB budget):
- the repro exits 0 through the real gateway;
- a second European player gets `503 SERVER_FULL` while two French players
  and one European player hold seats, and gets in after a release;
- in the browser, two tabs played the High set (base French network) and
  France 2025 (the July 2025 hour). They ran Analyze & Suggest at the same
  time, each with its own overflow graph and Context tab.

Phase 3's Game Mode polish is done too:
- the start screen shows the seats left for the selected set (`GET /s/<sid>/gw/seats`);
- a seat that ends mid-study reloads the study with the time that was left, with a banner.

With the implemented budget (16 GiB − 1.5 GiB headroom − one warm worker), the
French grids get **8** seats and the European one 2. The §4 figures below (7
French seats) are the plan's estimate. Only the `docker run --cpus 2 --memory 16g`
load test is still to do.

The design PR (#241) shipped:

- the design;
- the three benchmark scripts behind its numbers
  (`benchmarks/bench_multi_player.py`, `benchmarks/bench_in_process_sessions.py`,
  `benchmarks/bench_shared_network_sessions.py`);
- the two-player interference repro that any chosen design must pass
  (`scripts/game_mode/repro_two_player_interference.py`).

A throwaway gateway prototype was run locally to check the routing and
streaming claims; it is not part of the PR.

## Recommendation in one paragraph

Put a small **gateway** process in front of **one backend worker process per
player**, and give the player a **fresh worker at every study load** (each
`POST /api/config` already wipes all study state, so nothing is lost). The
browser keeps a random session id for the tab and sends every request under a
**path prefix** `/s/<session-id>/…`: there are no cookies, so routing works
inside the huggingface.co iframe. The gateway admits a player only if the
memory that player's grid needs is still free, and answers `503 SERVER_FULL`
otherwise. On the free tier (2 vCPU / 16 GB) that means about **7 concurrent
players on the French grids** ("High", "France 2025") and **2 on the
pan-European grid** (the default "Medium" tier). Today the limit is one player
for any tier.

| | Today | Recommended (a′): process per player, recycled per study | (b′) per-session state, one shared network | (b) per-session services in one process |
|---|---|---|---|---|
| French grid (fr225_400) | 1 | **7** (8 at best) | more at first, but the shared process grows toward the whole memory budget (+0.2 GB per analysis, never returned) | ~3–4 once a few studies have run |
| Pan-European grid | 1 | **2** | 2 (step 2 one player at a time) | 2 |
| Players on different networks or settings | — | yes | no | yes, after a library refactor |
| One player's crash or OOM | kills the game | kills **that** player's study | kills **every** player | kills **every** player |
| Work | — | ~2 weeks, no library change | ~1.5 weeks, plus locking Settings in game mode | 3–5 weeks + an upstream `expert_op4grid_recommender` refactor |

The two-player interference this fixes is reproduced by
[`scripts/game_mode/repro_two_player_interference.py`](../../scripts/game_mode/repro_two_player_interference.py)
(§1), which is also the acceptance test.

---

## 1. Why one Space serves one player today

- **Module-level singletons.** `network_service`, `recommender_service` and
  `context_map_service` hold *the* study (58 references in `main.py`). A second
  player's `POST /api/config` replaces the first player's network, analysis,
  caches and Context-tab snapshot, with no error.
- **Busy gate.** `services/service_lock.py` turns two *concurrent* study
  mutations (config / step 1 / step 2) into `409 STUDY_BUSY`. It serializes
  requests; it does not separate players.
- **Process-global library config.** `RecommenderService.update_config` writes
  ~30 attributes of `expert_op4grid_recommender.config` (`ENV_PATH`, the
  `MIN_*` minima, `MONITORING_FACTOR_THERMAL_LIMITS`,
  `SAVE_FOLDER_VISUALIZATION`, …). The library reads 46 such names **at call
  time** from 13 runtime modules (`grep "config\.[A-Z_]"` in
  `expert_op4grid_recommender/`, release 0.3.4.post2).
- **Shared files** found while measuring (they break *any* multi-player
  design until fixed):
  - the overflow graph is written to one folder (`services/paths.py:
    OVERFLOW_DIR`) under a name fixed by the contingency
    (`Overflow_Graph_<contingency>_chronic_network.xiidm_timestep_9_….html`),
    and the step-2 stream picks "the newest file in the folder"
    (`services/analysis/pdf_watcher.py`). Two players on the same preset
    overwrite each other's graph, and one can be shown the other's.
  - `POST /api/user-config` is not locked down. The app's boot-time auto-save
    rewrites the server's one `config.json`, which `loadGameStudy` reads back
    (`GET /api/user-config`) at every study. One player's Settings leak into
    the other's next study.
  - the shared solution base (`services/game_solutions.py`) serializes its
    read-modify-write with a `threading.Lock`, which only works inside one
    process.

### Reproduced: two players on different contingencies

[`scripts/game_mode/repro_two_player_interference.py`](../../scripts/game_mode/repro_two_player_interference.py)
plays the two-browser test on the real backend, with player A on
`relation_8417719_a-225` and player B on `merged_way_1458387157-225_1`
(fr225_400 presets s9 and s10). The calls are interleaved as two people on one
Space would send them. This is today's backend, in process, ~15 s:

```
control  A alone: overloads ['relation_8417718-225', 'relation_8417720-225'] → 10 action(s), overflow graph Overflow_Graph_relation_8417719_a-225_…
A step 1: ['relation_8417718-225', 'relation_8417720-225']
B step 1: ['way_393286753-225']
A step 2: status 200, lines_overloaded [], 0 action(s), overflow graph Overflow_Graph_merged_way_1458387157-225_1_…
B step 2: status 200, lines_overloaded [], 0 action(s), overflow graph Overflow_Graph_merged_way_1458387157-225_1_…
A action-variant-diagram(load_shedding_L_way_118400623-225) after B's analysis: 400
INTERFERENCE:
  - A's step 2 returned no action
  - A's step 2 analysed [], not A's overloads ['relation_8417718-225', 'relation_8417720-225']
  - A's overflow graph is not A's (Overflow_Graph_merged_way_1458387157-225_1_…)
  - A's action diagram failed (400) after B's analysis
```

Why both players lose:

- **B's study load wipes A's analysis.** Every game study goes through
  `loadGameStudy` → `POST /api/config` → `recommender_service.reset()` + a
  network reload.
- **Step 2 runs on whoever ran step 1 last.** Its request carries no
  contingency; it reads `self._analysis_context`, which B's step 1 set.
- **A's step 2 also ruins B's.** `_narrow_context_to_selected_overloads`
  narrows that one shared context **in place** to A's selected lines, which are
  not in B's list. B's own step 2 then finds no overload either.
- **The action diagram reads the last result.** `/api/action-variant-diagram`
  reads `_last_result` (B's) through `_require_action`, and answers
  `400 ACTION_RESULT_UNAVAILABLE`. The frontend catches that and silently
  re-simulates the action live (`useDiagrams.ts`), so players never see the
  conflict.
- **Some requests stay correct.** Those that carry their contingency
  (`simulate-manual-action`, `contingency-diagram`, `compute-superposition`)
  keep working as long as both players are on the same network.

Two browsers on the **same** study show nothing, because each one rewrites the
shared state with identical values. That is why a quick same-study test looks
fine.

The script is the acceptance test for any multi-player design. It exits 0
when player A is untouched, 1 on interference, and 2 when player B is refused
(A is protected but B cannot play). Run it in process against today's app, or
with `--url … --session-prefix` against a multi-player deployment. Run
against the throwaway process-per-session gateway prototype (§2), it already
exits 0.

## 2. Measurements

### Setup

- Laptop i7-13700H. Each backend pinned with `taskset -c 0,1` to the **two
  hyperthreads of one physical core**, which is what "2 vCPU" usually is on a
  cloud host. Python 3.10, pypowsybl 1.15.0, `expert_op4grid_recommender`
  0.3.4.post2 (the pinned version), `EXPERT_OP4GRID_REASSESSMENT_PARALLEL=0`
  and `COSTUDY4GRID_LOCKDOWN=1` as in the `Dockerfile`.
- `bench_multi_player.py` drives a real backend over HTTP the way the Game Mode
  frontend does for one study: `config` → the five parallel base reads +
  `context-map` → N-1 patch → step 1 → step 2 (NDJSON drained) → top action's
  variant patch → two manual simulations → one SLD. Memory is read from
  `/proc/<pid>/smaps_rollup`: RSS, and PSS, which splits shared library pages
  between processes and is what a memory cgroup charges for several workers.
  CPU is `utime+stime` of the backend's threads.
- **The Space is slower per core than this laptop.** The Space breakdown in
  [`analyze-suggest-2vcpu.md`](../performance/history/analyze-suggest-2vcpu.md),
  with its two fixes applied (1.8 + 8.3 + 2.7 + ~15 + 2.2 s), comes to ~31 s
  for the Pyrenees Analyze & Suggest, against 18.4 s here. The latency
  estimates below therefore multiply laptop times by **≈1.7**. This factor is
  an estimate, not a Space measurement. Memory does not need that
  correction.
- Run-to-run variance: about ±15 % on the step-2 memory peak (1.39–1.70 GB for
  the same fr225 study).

### One player, one study

| Phase | fr225_400 (1 196 VLs) wall / CPU | Pan-European (5 247 VLs) wall / CPU |
|---|---|---|
| `POST /api/config` | 1.0 s / 1.1 s | 3.5 s / 4.3 s |
| base reads (branches, VLs, NAD, …) | 0.7 s / 0.8 s | 2.3 s / 2.8 s |
| N-1 diagram patch | 0.4 s / 0.4 s | 1.9 s / 1.9 s |
| step 1 | 0.1 s / 0.1 s | 0.6 s / 0.6 s |
| step 2 (Analyze & Suggest) | 2.3–2.6 s / 2.6 s | 18.4 s / 19.3 s |
| action variant + 2 manual simulations + SLD | 0.8 s / 0.8 s | 3.4 s / 3.5 s |
| **Whole study** | **5.6 s / 5.7 CPU-s** | **30 s / 32 CPU-s** |
| Worker memory, idle (imports done) | 328 MB | 328 MB |
| Worker memory after the study (peak) | **1.4–1.7 GB** | **4.4–5.5 GB** (depends on the contingency) |

Step 2 is the memory step: +0.6–0.9 GB on fr225, +2.4–3.5 GB on the European
grid. Only ~250 MB of it is the overflow graph (with
`compute_overflow_graph: false` step 2 still adds 640 MB on fr225).

### One worker playing study after study: memory only goes up

| Studies played in the same process | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| fr225_400, default malloc | 1.70 GB | 2.18 | 2.44 | 3.33 | 3.41 | **3.62 GB** |
| fr225_400, `MALLOC_ARENA_MAX=2` | 1.79 GB | 2.14 | 2.26 | 2.40 | 2.51 | **2.58 GB** |
| Pan-European, default malloc | 4.38 GB | 5.05 | 5.51 | | | |

`/api/config` resets every cache, so this growth is not study state: it is
allocator fragmentation and native (pypowsybl) heap high-water marks.
`MALLOC_ARENA_MAX=2` cuts it by ~60 % (+0.8 GB instead of +1.9 GB over six
studies, one run) but does not stop it. **Only ending
the process gives the memory back.** In the gateway prototype, replacing a
worker at the next study took a session from 5.4 GB to 1.6 GB on the European
grid (1.37 GB to 0.65 GB on fr225).

### Several players at once, one worker each, on the same 2 vCPU

| | fr225_400, 3 players | Pan-European, 2 players |
|---|---|---|
| step 2, alone → all players at the same time | 2.6 s → **5.1–6.1 s** | 18.4 s → **29 s** |
| study load (`config`), alone → together | 1.0 s → 1.6–2.5 s | 3.5 s → 6.0 s |
| whole study, alone → together | 5.6 s → 12–14 s | 30 s → ~48 s |
| PSS per idle worker (shared libraries split) | 240 MB | 260 MB |
| total PSS after one study each | ~4.2 GB | **9.7 GB** |

The two hyperthreads deliver ~1.27× one thread's throughput (2 × 18.4 s of
work done in 29 s), not 2×. On the Space, two simultaneous European Analyze &
Suggest should take **~50 s** each (×1.7) instead of ~31 s.

### Several studies in ONE process (option b probe)

`bench_in_process_sessions.py`, fr225_400, two threads on the same 2 vCPU:

| | Result |
|---|---|
| each extra `Network` + AC load flow + base NAD in the process | +150–330 MB, never returned |
| 2 × AC load flow, two threads vs. one after the other | ratio **0.65** (partly parallel: pypowsybl releases the GIL in the load flow) |
| 2 × base NAD, two threads vs. one after the other | ratio **1.10** (serialized) |

### Gateway prototype (throwaway, run locally)

A ~150-line FastAPI + `httpx` gateway forwarding `/s/<sid>/<path>` to a
per-session uvicorn worker, binding a fresh pre-started worker on each
`POST /api/config`:

| Check | fr225_400 | Pan-European |
|---|---|---|
| base NAD (`?format=text`, gzip), proxied vs direct | 82 ms vs 82 ms (0.5 MB) | 254 ms vs 248 ms (1.9 MB) |
| step-2 NDJSON through the proxy | `pdf` event at 0.9 s, `result` at 2.6 s | `pdf` at 5.2 s, `result` at 19.1 s |
| second study → fresh worker, old one stopped | 1.37 GB → 0.65 GB | 5.4 GB → 1.6 GB |
| request before any study | `410` | `410` |
| `repro_two_player_interference.py --url … --session-prefix` | **exit 0**: A's step 2 → its own 2 overloads, 10 actions, its own overflow graph; B's → 9 actions; A's action diagram after B's analysis → 200 | |

So proxying costs nothing measurable, and the stream is not buffered: the
early overflow-graph event still arrives early.

## 3. Options

### (a) One worker process per player, behind a gateway

A gateway (the only process HF's port 7860 reaches) serves the SPA, owns the
shared Game Mode store and the per-player settings, and forwards each
player's study requests to that player's own `uvicorn expert_backend.main:app`
worker.

- **Isolation for free.** Each worker is today's single-player backend,
  unchanged: its singletons, its `expert_op4grid_recommender.config`, its
  GraalVM isolate, its busy gate. A second player cannot touch the first one's
  study. A crash or the kernel's OOM killer takes out one worker, so one
  player's study.
- **Memory per player** = one worker = 0.3 GB idle + the study (table above).
  Shared library pages are counted once (PSS 240–260 MB per idle worker when
  several run).
- **CPU**: real parallelism, limited by the hardware (~1.27× on 2 hyperthreads).
- **Variant (a′), recommended: recycle the worker at every study load.**
  `POST /api/config` already resets all study state, so the gateway can send
  it to a **fresh pre-started worker** and stop the old one. A worker's memory
  is then capped at one study's peak instead of creeping by ~0.4 GB per
  study on fr225 and ~0.55 GB on the European grid. A warm spare hides the 3 s worker start-up.
- Cost: a new gateway package (~400 lines + tests), a one-line frontend base-URL
  change plus Game Mode UX for "server full" and "session expired", and moving
  three shared-file behaviours to the gateway or per worker.

### (b) Per-session services inside one process

Replace the singletons by a `SessionRegistry` (one `NetworkService` +
`RecommenderService` + `ContextMapService` per session id, injected with
`Depends`).

- **The library config is the blocker.** The 48 `config.X` names are module
  globals read at call time, so two sessions' settings (paths, minima,
  monitoring factor, output folder) collide. The fixes are an upstream refactor
  of `expert_op4grid_recommender` to read a per-context `Settings`
  (`contextvars`, then copied into every worker thread the backend and the
  library start: NAD prefetch, analysis runner, reassessment), or one
  process-wide lock around every library call, which serializes all players'
  analyses and gives up the concurrency this option is for.
- **Memory is never handed back.** It saves the 0.3 GB import baseline per
  player, but a long-lived process keeps every session's high-water mark (see
  the creep table). Getting memory back means restarting the process, which
  ends everyone's game.
- **CPU**: load flows run partly in parallel (0.65), NAD generation does not
  (1.10), and the Python-heavy step 2 (discovery, superposition, JSON) runs
  under the GIL. With only ~1.27× of hardware parallelism to begin with,
  that is a small loss.
- **Fault isolation**: none. One player's OOM or native crash restarts the
  Space for all.
- Effort: 40 endpoints in `main.py` / `context_map_api.py` re-plumbed, the
  `network_service` imports inside `RecommenderService.update_config` /
  `_get_base_network` injected, plus the library change. Highest risk, lowest
  isolation. **Not recommended.**

### (b′) Per-session analysis state on one shared network

A lighter version of (b). All players stay on the one loaded network.
`/api/config` stops resetting and reloading when the network and settings are
unchanged, and clears only the caller's state. Only the per-contingency state
is keyed by session id: step-1 context, last result, cached N-1 observation,
step-2 graph context and signature, overflow layout cache, computed pairs,
about 13 `RecommenderService` attributes in all.

Measured with `benchmarks/bench_shared_network_sessions.py` (one network
loaded once, players' analyses one after the other, their state kept or
dropped):

| | fr225_400 | Pan-European |
|---|---|---|
| state kept per extra session (keep − drop) | ≲0.1 GB (within run-to-run noise) | ≲0.2 GB (noise: 0.9 GB on the same first analysis) |
| shared process, analysis after analysis, no network reload | 1.18 → 2.26 (4) → 2.95 (8) → **3.70 GB (12)**, no plateau | 4.7–5.6 → 5.8–6.1 GB (3) |

What it would give:

- **Memory per extra player is small.** That is the attraction: the network,
  its simulation environment and the base NAD are paid once.

What it would cost:

- **The process keeps growing.** It grows ~0.2 GB per analysis on fr225, by
  whoever runs it, and never gives the memory back. Seven French players
  playing eight studies each is ~56 analyses. Extrapolated linearly
  (+0.23 GB per analysis), that takes the process to ~14 GB, the whole player
  budget of §4, within one event. Getting the memory back means restarting
  the process, which ends every player's game.
- **It only works when everyone is on the same network file with the same
  settings.** The three tiers use four network files. France 2025 alone switches
  from its July starter to the January hour, so players moving at their own
  pace are on different networks. The recommender `config` globals stay
  shared, so Settings and the model dropdown would have to be locked in game
  mode.
- **Step 2 runs one player at a time.** The cached simulation environment
  (`_cached_env_context`) and the network's working variant are shared. Today
  the busy gate would answer the second player's step 2 with 409; it would
  have to queue instead. On the Space, the second of two European players
  waits ~31 s before their own ~31 s. Every diagram request also queues on the
  one network lock.
- **A bug looks like the repro.** Every forgotten attribute, every background
  thread (the step-2 runner, the NAD prefetch) that loses track of the
  session, and every in-place edit like `_narrow_context_to_selected_overloads`
  leaks one player's analysis into another's. That is exactly the failure
  above, and just as silent. The overflow folder would also have to be set
  per call inside the serialized step 2.
- **No fault isolation**, as in (b).

Verdict: not instead of (a′). It could later become an optimisation *inside*
(a′): one worker shared by the players on the same network. That only makes
sense if memory, not CPU, becomes the limit on the French tiers, and only once
the per-analysis growth is understood and bounded.

### (c) Other ideas

- **(c1) A fleet of duplicated Spaces + a lobby page.** Each player gets a whole
  Space (best latency) and the backend stays as it is. But every deploy goes
  to N Spaces, sleeping Spaces cold-start, and the **shared solution base
  splits** per Space: the novelty bonus would score a solution as new when
  another Space already holds it, unless the base moves to an external store
  every Space writes to. Worth keeping as a *scale-out* step on top of (a′)
  (Phase 4), not as the base design.
- **(c2) A fork server (zygote) to share the Python imports.** Forking after
  pypowsybl has created its GraalVM isolate is not safe. Forking before that
  shares only pure-Python modules, and PSS already shares the big native
  libraries (328 MB RSS vs 240 MB PSS per idle worker). Not worth it.
- **(c3) Bigger hardware.** HF's *CPU Upgrade* (8 vCPU / 32 GB, $0.03 / h,
  ~$22 / month, and the Space no longer sleeps) roughly doubles (a′)'s
  capacity: ~15 players on French grids, 5 on the European one. It is an
  orthogonal setting, not a design.
- **(c4) Cheaper studies.** `MALLOC_ARENA_MAX=2` (measured above), fewer
  cached contingency variants in Game Mode (`MAX_CONTINGENCY_VARIANTS` 8 → 2:
  a study has one contingency), and an upstream look at step 2's 0.6–3.5 GB.
  These raise every option's ceiling and are listed in the phases.

## 4. Capacity on the free tier (2 vCPU / 16 GB)

**Memory budget.** 16 GB minus the gateway (~0.1 GB, no pypowsybl import),
one warm spare worker (0.33 GB) and ~1.5 GB of headroom (kernel, page cache of
the data files, graphviz, the ±15 % variance) leaves **≈14 GB for players**.

**Per-player reservation with (a′)** = worst single-study peak observed + 5 %:

| Tier (grid) | Reservation | Players by memory | Worst-case Analyze if all click at once (Space ≈1.7× laptop) |
|---|---|---|---|
| High / France 2025 (fr225_400 and its 2025 situations) | 1.8 GB | **7** | 7 × 2.6 s × 1.7 / 1.27 ≈ **24 s** (≈4.4 s alone) |
| Medium (pan-European, default) | 5.8 GB | **2** | ≈ **49 s** (≈31 s alone); a third player would wait ≈ 75 s |
| Mixed | per grid | e.g. 1 European + 4 French = 13 GB | |

Average CPU is not the limit on the French grids: a study costs ~10 CPU-s on
the Space every ~5 minutes (the High timer), or ~0.03 vCPU per player. The
European grid's ~55 CPU-s per study and its ~50 s bursts make CPU a second
limit there, which also lands at 2–3.

**Without recycling** (one worker for a player's whole game), the creep sets
the limit: six French studies already reach 3.6 GB per player (2.6 GB with
`MALLOC_ARENA_MAX=2`), and the 8-study tour goes past that, so **3–5
players**. The European grid stays at 2.

**Max concurrent players, recommended design: 7 on the French tiers, 2 on the
default European tier.** Making a French tier the default for a public event
is the cheapest way to get the higher number. That is a product decision.

## 5. Recommended design (a′)

```
 browser tab                              Space container (port 7860)
 ─────────────                            ─────────────────────────────────────────────
 sessionStorage: sid = crypto.randomUUID()
 API_BASE_URL = "/s/<sid>"      ──HTTP──▶ gateway (FastAPI + httpx, no pypowsybl)
   /s/<sid>/api/...                        ├─ /                → built SPA (static)
   /s/<sid>/results/pdf/...  (iframe)      ├─ /s/<sid>/api/game/*      → shared solution base (one process)
                                           ├─ /s/<sid>/api/user-config → per-session settings (in memory)
                                           ├─ /s/<sid>/gw/heartbeat|release, /gw/status
                                           ├─ /s/<sid>/api/models      → cached from a worker
                                           └─ /s/<sid>/<anything else> → that sid's worker ──▶ uvicorn main:app
                                                                                (unix socket, own Overflow_Graph/)
                                              warm spare worker (imports done, no network)
```

**Session id and routing.** `frontend/src/utils/sessionId.ts` creates one
`crypto.randomUUID()` per tab and keeps it in `sessionStorage`, so a reload
keeps it. When the build sets `VITE_MULTI_SESSION=1`, `API_BASE_URL` becomes
`<base>/s/<sid>`. Every one of the 39 calls in `api.ts` and the overflow
iframe (`VisualizationPanel`: `${API_BASE_URL}${pdf_url}`) already go
through `API_BASE_URL`, so this is the whole routing change on the client.
Detached tabs render through portals from the main window, so they use the
same base. The prefix needs no cookies, so it is not blocked as a third-party
cookie when the app runs inside the huggingface.co iframe. It also makes the
overflow viewer's relative URLs resolve under the session. The gateway accepts
only UUID-shaped ids (no path traversal). The id is an unguessable capability:
send `Referrer-Policy: no-referrer`.

**Worker lifecycle.**
- Start: `uvicorn expert_backend.main:app --uds /tmp/cs4g/<wid>.sock` (keep that
  path short: Unix socket paths are limited to 108 bytes, which the prototype
  hit), with `COSTUDY4GRID_OVERFLOW_DIR=/tmp/cs4g/<wid>/Overflow_Graph`,
  `COSTUDY4GRID_LOCKDOWN=1`, `EXPERT_OP4GRID_REASSESSMENT_PARALLEL=0` and
  `MALLOC_ARENA_MAX=2`. The worker raises its own `oom_score_adj` (allowed
  without privileges) so the kernel kills a worker, never the gateway.
- `POST /s/<sid>/api/config`: read `network_path` from the body, reserve that
  grid's memory (or `503 SERVER_FULL`), bind the sid to the **warm spare before
  forwarding** (the Context tab polls `/api/context-map` while the config
  request is still running), start a new spare, and retire the previous worker
  once its in-flight requests finish.
- Idle eviction: the Game shell sends `POST gw/heartbeat` every 60 s while the
  game runs (background tabs still fire a 60 s timer) and
  `navigator.sendBeacon(gw/release)` on `pagehide`. The gateway stops a worker
  after 5 minutes without any request. A later request on that sid gets
  `410 SESSION_EXPIRED`, and the game reloads the current study.
- A watchdog reads each worker's RSS from `/proc` and stops a worker that goes
  past 1.5× its reservation. That player gets `SESSION_EXPIRED` instead of the
  OOM killer picking a victim.
- A per-client cap (2 sessions per `X-Forwarded-For` address, if HF forwards
  it) keeps one visitor from taking every seat.

**What moves out of the workers.**
- Game Mode routes (`game_api.install_game_routes`) mount on the gateway, so
  the shared solution base keeps one writer process and its existing thread
  lock is still enough.
- `GET/POST /api/user-config`: per-sid dictionaries seeded from the bundled
  `config.json`. A player's Settings no longer leak into the other players'
  studies.
- Stateless reads asked before any study (`/api/models`,
  `GET /api/config-file-path`) come from a cache filled once from the first
  worker.

**Unchanged.** Local dev, the desktop app and the standalone bundle: the
gateway only runs when the Dockerfile starts it, and the frontend prefix only
exists in a `VITE_MULTI_SESSION=1` build. Inside a worker, the busy gate, the
network lock and the variant LRU work exactly as they do now, for that
worker's one player.

## 6. Phased plan

### Phase 1: prerequisites, useful even for one player (~2 days)

| File | Change |
|---|---|
| `expert_backend/services/paths.py` | `OVERFLOW_DIR` honours `COSTUDY4GRID_OVERFLOW_DIR` (default unchanged) |
| `expert_backend/services/recommender_service.py` | `MAX_CONTINGENCY_VARIANTS` overridable by `COSTUDY4GRID_MAX_CONTINGENCY_VARIANTS`; the auto-generated `disco_*` action file is written atomically (temp file + `os.replace`), so concurrent workers never read a half-written file (the bundled game action files all carry `disco_` actions today, so none is written) |
| `Dockerfile` | `ENV MALLOC_ARENA_MAX=2` (−1 GB after six French studies, even with a single player) |
| `expert_backend/main.py` + `frontend/src/api.ts` | *Optional safety net until Phase 2 ships:* a middleware that strips a `/s/<sid>` prefix and records the sid that loaded the study. A **different** sid's `/api/config` within 10 minutes of the last activity gets `409 SPACE_OCCUPIED` ("someone is playing — use Duplicate this Space") instead of silently replacing the first player's game |

Tests: `test_paths.py` (env override), the atomic write in
`test_recommender_service*.py`, and `TestSpaceOccupied` in
`test_api_endpoints.py` (same sid passes, another sid gets 409, and it passes
again after the idle window). Acceptance: with the occupancy guard,
`repro_two_player_interference.py --session-prefix` (in process) exits **2**:
player B is refused, and player A's study is untouched.

### Phase 2: the gateway (~1 week)

| File | Change |
|---|---|
| `expert_backend/gateway/__init__.py`, `__main__.py` | `python -m expert_backend.gateway --port 7860` |
| `expert_backend/gateway/app.py` | routes above, SPA mount last, error envelope from `services/api_errors.py` (`SERVER_FULL` 503, `SESSION_EXPIRED` 410) |
| `expert_backend/gateway/pool.py` | `Worker` / `WorkerPool`: warm spares, bind on config, drain-then-retire, idle eviction, RSS watchdog |
| `expert_backend/gateway/capacity.py` | budget from `/sys/fs/cgroup/memory.max` (fallback: `COSTUDY4GRID_MEMORY_BUDGET_MB`), per-grid reservation table (env-overridable, defaults from §4), per-client cap |
| `expert_backend/gateway/proxy.py` | `httpx` streaming pass-through: raw bytes, no re-gzip, hop-by-hop headers dropped |
| `pyproject.toml` | `httpx` moves from the test extra to runtime dependencies |
| `Dockerfile` | `VITE_MULTI_SESSION=1` in the frontend stage; `CMD` → the gateway; `HEALTHCHECK` → `/gw/status` |
| `frontend/src/utils/sessionId.ts` (new), `frontend/src/api.ts` | session id + prefixed `API_BASE_URL` behind `VITE_MULTI_SESSION` |
| `frontend/src/utils/apiError.ts`, `frontend/src/types.ts` | `SERVER_FULL`, `SESSION_EXPIRED` in `ApiErrorCode` |

Tests:
- `expert_backend/tests/test_gateway_pool.py`: a new study binds a fresh
  worker and retires the old one only after its in-flight requests end; idle
  eviction (injected clock); reservation admission → 503; sid validation →
  400; an unbound or evicted sid → 410.
- `test_gateway_proxy.py`, against a stub worker app: the first NDJSON event
  reaches the client before the stream ends; gzip bytes and headers pass
  through; error envelopes pass through.
- `test_gateway_local_routes.py`: game routes answered by the gateway; two
  sids' user-configs are independent.
- A slow integration test with two real stub-worker subprocesses: two sids
  interleave config and reads with no cross-talk (each stub echoes its pid).
- Vitest: `sessionId.test.ts` (kept across reload, fallback when
  `sessionStorage` throws); `api` prefix on and off.
- Acceptance on the real backend: start the gateway locally and run
  `repro_two_player_interference.py --url http://127.0.0.1:7860 --session-prefix`.
  It must exit **0**: A's step 2 matches its control run, A's overflow graph
  is A's, and A's action diagram still opens after B's analysis.

### Phase 3: Game Mode UX, load test, docs, deploy (~3 days)

- `frontend/src/game/`: heartbeat + release beacon (`useGameSession`); a
  "seats" line on `GameConfigScreen` (`GET /gw/status`); a **server full**
  panel when the first study load returns `SERVER_FULL` (retry button + the
  Duplicate hint, timer not started); on `SESSION_EXPIRED`, reload the current
  study once with a notice. Vitest for each.
- `benchmarks/bench_multi_player.py --gateway <url>`: drive K sessions through
  one gateway. Acceptance run on `docker run --cpus 2 --memory 16g`: 7 French
  players or 2 European ones with no OOM and step 2 under ~30 s (French) /
  ~60 s (European) with everyone clicking at once; the 8th French player gets
  `SERVER_FULL`.
- Docs: rewrite `deploy/huggingface/README.md` "One player per instance"
  (below) and `SETUP.md` "Caveat: one active study per instance"; a gateway
  section in `expert_backend/CLAUDE.md`; the root `CLAUDE.md` layout + API
  table; `docs/architecture/deployment-trust.md` (session id as capability,
  per-client cap); `docs/architecture/shared-network-concurrency.md` (the gate
  is per worker now); `CHANGELOG.md`. Move this proposal into
  `docs/features/` once it has shipped.

### Phase 4: optional scale-out

- CPU Upgrade hardware (a Space setting, no code).
- A lobby across several Spaces (c1), once the solution base lives in a store
  that every Space can write to.
- (b′) inside (a′): one worker shared by the players on the same network, with
  per-session analysis state. This only pays if memory, not CPU, becomes the
  limit on the French tiers, and only once the per-analysis growth is bounded.
  The repro script guards it.
- Upstream: find where step 2's memory goes and what the per-study creep is
  (GraalVM heap vs Python), then lower the reservations.

## 7. What the README section becomes

> ## Several players at once
>
> Each player gets their own backend process, started fresh for every study,
> so players never see or disturb each other's grid. How many can play at the
> same time depends on the grid: about **7** on the French studies (High,
> France 2025) and **2** on the pan-European grid (Medium) on the free CPU tier
> (2 vCPU / 16 GB). When every seat is taken, the game says so: retry a minute
> later, or use **Duplicate this Space** for a private instance. A seat is
> released when you close the tab, or after 5 minutes without activity. For a
> bigger event, switch the Space to *CPU Upgrade* (8 vCPU / 32 GB), which about
> doubles the seats.

## 8. Risks and open questions

- **Speed of HF's vCPUs.** The 1.7× factor is estimated from one Space
  measurement. Phase 3's Docker run with `--cpus 2` checks the latency targets
  before go-live.
- **Can the container read `memory.max`?** If HF doesn't expose the cgroup
  file, the budget falls back to an env var set to 16 GB.
- **OOM.** Reservations are worst observed peaks (+5 %), but a new grid or
  contingency can exceed them. The RSS watchdog and `oom_score_adj` make the
  failure one player's `SESSION_EXPIRED`, not a Space restart.
- **Abuse.** Anonymous visitors can still occupy seats. Workers are only
  started by a study load, idle seats are freed after 5 minutes, and each
  client is capped (if HF forwards the client IP).
- **Start-up under churn.** Each study load needs a fresh worker. With one warm
  spare, two players switching studies in the same second means one of them
  waits ~3 s (laptop; more on the Space) for a worker to start. The spare count
  is a setting (0.33 GB each).
- **The default tier.** With the pan-European grid as the default, a public
  event tops out at 2 players. Making a French tier the default is a product
  decision.

## 9. Reproduce

```bash
APP=$(mktemp -d)/app && mkdir -p "$APP"
rsync -a --exclude __pycache__ --exclude tests expert_backend config.default.json "$APP"/
cp -r data "$APP"/data          # + decompress data/pypsa_eur_eur220_225_380_400/network.xiidm.zip for --grid eur
mkdir -p "$APP"/frontend/src/utils/svg && cp frontend/src/utils/svg/pinGlyph.js "$APP"/frontend/src/utils/svg/
python benchmarks/bench_multi_player.py --app-root "$APP" --players 1 --cpus 0,1 --studies 6
python benchmarks/bench_multi_player.py --app-root "$APP" --players 3 --cpus 0,1 --studies 2
python benchmarks/bench_multi_player.py --app-root "$APP" --grid eur --players 2 --cpus 0,1 --studies 1
MALLOC_ARENA_MAX=2 python benchmarks/bench_multi_player.py --app-root "$APP" --studies 6 --cpus 0,1
(cd "$APP" && cp "$OLDPWD"/benchmarks/bench_in_process_sessions.py . && taskset -c 0,1 python bench_in_process_sessions.py)
```

The two-player interference repro (today it exits 1), and option (b′)'s
measurement (each player's analysis state kept or dropped on one loaded
network):

```bash
python scripts/game_mode/repro_two_player_interference.py --app-root "$APP"
(cd "$APP" && taskset -c 0,1 python "$OLDPWD"/benchmarks/bench_shared_network_sessions.py --grid fr)
(cd "$APP" && taskset -c 0,1 python "$OLDPWD"/benchmarks/bench_shared_network_sessions.py --grid fr --keep)
(cd "$APP" && taskset -c 0,1 python "$OLDPWD"/benchmarks/bench_shared_network_sessions.py --grid fr --rounds 3)
```

Use a copy of the app, never a backend someone is playing on: each
`POST /api/config` replaces that backend's study.
