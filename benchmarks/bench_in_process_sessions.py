# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Can several studies share ONE backend process? (option (b) of
``docs/architecture/multi-player-space-design.md``).

Two questions, measured on the bundled grid:

1. **Memory** — RSS after importing the backend, after one pypowsybl
   ``Network`` + AC load flow + base NAD, after a second and a third one in
   the same process: the marginal cost of an in-process session's network
   (the per-session ``RecommenderService`` caches come on top).
2. **Parallelism** — the same work (AC load flow, NAD SVG) done by two
   threads on two networks vs. one thread doing both in a row. A ratio
   near 1.0 means pypowsybl holds the GIL (or serializes in its native
   layer) and two in-process players compute one after the other; near
   0.5 means it runs them in parallel.

Run it pinned like the Space (2 vCPU) from the repo root::

    taskset -c 0,1 python benchmarks/bench_in_process_sessions.py

Linux only (reads ``/proc/self/status``).
"""
from __future__ import annotations

import os
import sys
import threading
import time
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

NETWORK = os.environ.get("BENCH_NETWORK", "data/pypsa_eur_fr225_400/network.xiidm")
LAYOUT = os.environ.get("BENCH_LAYOUT", "data/pypsa_eur_fr225_400/grid_layout.json")


def rss_mb() -> float:
    with open("/proc/self/status") as f:
        for line in f:
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) / 1024
    return 0.0


def timed(label: str, fn) -> float:
    t0 = time.perf_counter()
    fn()
    dt = time.perf_counter() - t0
    print(f"{label:<46} {dt:7.2f} s   rss {rss_mb():7.0f} MB", flush=True)
    return dt


def main() -> int:
    print(f"start{'':<41} {'':>9}   rss {rss_mb():7.0f} MB")
    import pypowsybl as pp  # noqa: F401
    import pypowsybl.loadflow as lf
    import pypowsybl.network as pn
    timed("import pypowsybl", lambda: None)
    import expert_backend.main  # noqa: F401  (full backend import footprint)
    timed("import expert_backend.main", lambda: None)

    from expert_backend.services.diagram.nad_params import default_nad_parameters
    params = lf.Parameters(distributed_slack=True)
    nad_params = default_nad_parameters()

    import pandas as pd
    import json
    layout_raw = json.loads(Path(LAYOUT).read_text())
    layout = pd.DataFrame(
        [(k, v[0], v[1]) for k, v in layout_raw.items()], columns=["id", "x", "y"]
    ).set_index("id")

    nets = []

    def load():
        nets.append(pn.load(NETWORK))

    def lf_run(n):
        lf.run_ac(n, params)

    def nad(n):
        n.get_network_area_diagram(nad_parameters=nad_params, fixed_positions=layout)

    for k in range(3):
        timed(f"session {k + 1}: pn.load", load)
        timed(f"session {k + 1}: AC load flow", lambda: lf_run(nets[-1]))
        timed(f"session {k + 1}: base NAD", lambda: nad(nets[-1]))

    print("\n--- parallelism: same work, 1 thread vs 2 threads (2 networks) ---")
    for label, work in (("AC load flow x3", lambda n: [lf_run(n) for _ in range(3)]),
                        ("base NAD", nad)):
        seq = timed(f"{label}: sequential, 2 networks", lambda: [work(n) for n in nets[:2]])

        def par():
            ts = [threading.Thread(target=work, args=(n,)) for n in nets[:2]]
            for t in ts:
                t.start()
            for t in ts:
                t.join()
        conc = timed(f"{label}: 2 threads, 2 networks", par)
        print(f"{'':<46} ratio {conc / seq:.2f} (0.5 = parallel, 1.0 = serialized)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
