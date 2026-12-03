# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Memory held by one player's analysis state on a SHARED network.

Backs option (b′) of ``docs/architecture/multi-player-space-design.md``: every player
on the same loaded network, with only the per-contingency analysis state kept
per session. The script loads the network once, then plays N contingencies
(step 1 + step 2) one after the other, through the real app in process.

- ``--keep`` stashes each player's per-contingency state (the attributes a
  session-keyed store would have to hold) before the next player overwrites
  it.
- Without ``--keep``, each player's state is dropped, as today.

``RSS(--keep) − RSS(drop)`` after N players ≈ what the N−1 extra sessions
hold. The drop run alone shows how the shared process grows from analysis to
analysis with no network reload (``--rounds 3`` replays the list to see
whether that growth levels off). Run each mode in a fresh process, from a
copy of the app (repo-root-relative data paths)::

    cd <app copy> && taskset -c 0,1 python <repo>/benchmarks/bench_shared_network_sessions.py --grid fr
    cd <app copy> && taskset -c 0,1 python <repo>/benchmarks/bench_shared_network_sessions.py --grid fr --keep

Linux only (reads ``/proc/self/status``).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

GRIDS = {
    "fr": ("data/pypsa_eur_fr225_400", ["relation_8417719_a-225", "merged_way_1458387157-225_1",
                                        "relation_7013974-225", "way_1463717755-225"]),
    "eur": ("data/pypsa_eur_eur220_225_380_400", ["relation_8423570-225", "relation_13164355-380",
                                                  "way_170479605-400"]),
}
# RecommenderService attributes that belong to one player's contingency, not
# to the loaded network (see `reset()` in services/recommender_service.py).
SESSION_ATTRS = ["_analysis_context", "_last_result", "_last_disconnected_elements",
                 "_cached_obs_n1", "_cached_obs_n1_id", "_cached_obs_n1_elements",
                 "_last_step2_context", "_last_step2_signature", "_overflow_layout_cache",
                 "_saved_computed_pairs", "_generator", "_cached_obs_n", "_n_state_currents"]


def rss_mb() -> int:
    with open("/proc/self/status") as f:
        for line in f:
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) // 1024
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--grid", choices=sorted(GRIDS), default="fr")
    ap.add_argument("--keep", action="store_true", help="keep each player's analysis state")
    ap.add_argument("--rounds", type=int, default=1,
                    help="play the contingency list this many times (does the growth level off?)")
    args = ap.parse_args()

    sys.path.insert(0, os.getcwd())
    from fastapi.testclient import TestClient
    from expert_backend.main import app
    from expert_backend.services.recommender_service import recommender_service as svc

    net_dir, contingencies = GRIDS[args.grid]
    with open("config.default.json") as f:
        cfg = json.load(f)
    cfg.update(network_path=f"{net_dir}/network.xiidm", action_file_path=f"{net_dir}/actions.json",
               layout_path=f"{net_dir}/grid_layout.json")
    client = TestClient(app)
    if client.post("/api/config", json=cfg).status_code != 200:
        print("cannot load the network")
        return 1
    client.get("/api/network-diagram?format=text")
    mode = "keep" if args.keep else "drop"
    print(f"{mode} {args.grid}: after config + base NAD  rss {rss_mb()} MB", flush=True)

    stash = []
    for i, contingency in enumerate(contingencies * args.rounds):
        t0 = time.perf_counter()
        overloads = client.post("/api/run-analysis-step1",
                                json={"disconnected_elements": [contingency]}).json().get("lines_overloaded", [])
        with client.stream("POST", "/api/run-analysis-step2",
                           json={"selected_overloads": overloads, "all_overloads": overloads}) as r:
            for _ in r.iter_lines():
                pass
        if args.keep:
            stash.append({a: getattr(svc, a, None) for a in SESSION_ATTRS})
        print(f"  player {i + 1} ({contingency}): {time.perf_counter() - t0:5.1f}s  rss {rss_mb()} MB",
              flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
