#!/usr/bin/env python3
# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# SPDX-License-Identifier: MPL-2.0
"""Two Game Mode players on one backend: do they disturb each other?

The acceptance check of ``docs/architecture/multi-player-space-design.md``. Two players
play different contingencies of the same grid, interleaved the way two people
on one Space would:

    control   A alone: config → step 1 → step 2              (A's reference result)
    A         config → step 1 (contingency A)
    B         config → step 1 (contingency B)
    A         step 2                    ← today: runs on B's step-1 context
    B         step 2
    A         action-variant-diagram (A's top action)   ← today: 400, B's result

Player A is isolated when its step 2 resolves A's own overloads with at least
one action, its overflow graph is named after A's contingency, and its action
diagram still opens after B's analysis.

Exit codes: 0 isolated · 1 interference · 2 player B refused (409 / 503: the
backend protects player A but does not serve B in parallel) · 3 setup failure.

Usage (real pypowsybl + expert_op4grid_recommender, from the repo root, ~10 s)::

    # today's single backend, in process — exits 1 (interference)
    python scripts/game_mode/repro_two_player_interference.py
    # run on a copy of the app so the overflow graphs land there
    python scripts/game_mode/repro_two_player_interference.py --app-root /path/to/copy
    # a running multi-player deployment: each player under its own /s/<uuid> prefix
    python scripts/game_mode/repro_two_player_interference.py --url http://127.0.0.1:7860 --session-prefix
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import uuid

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# fr225_400 "High" presets s9 and s10 (frontend/src/game/presets.ts).
NETWORK_DIR = "data/pypsa_eur_fr225_400"
CONTINGENCY_A = "relation_8417719_a-225"
CONTINGENCY_B = "merged_way_1458387157-225_1"


class Player:
    """One player's view of the backend: a shared client plus its own URL prefix."""

    def __init__(self, name: str, client, prefix: str, config: dict, contingency: str):
        self.name, self.client, self.prefix = name, client, prefix
        self.config, self.contingency = config, contingency
        self.overloads: list[str] = []

    def _post(self, path: str, body: dict):
        return self.client.post(self.prefix + path, json=body)

    def load(self) -> int:
        return self._post("/api/config", self.config).status_code

    def step1(self) -> int:
        r = self._post("/api/run-analysis-step1", {"disconnected_elements": [self.contingency]})
        if r.status_code == 200:
            self.overloads = r.json().get("lines_overloaded", [])
        return r.status_code

    def step2(self) -> dict:
        """Drain the NDJSON stream; return the `result` event plus the overflow file name."""
        out: dict = {"status": None, "pdf": "", "actions": [], "lines_overloaded": None}
        body = {"selected_overloads": self.overloads, "all_overloads": self.overloads}
        with self.client.stream("POST", self.prefix + "/api/run-analysis-step2", json=body) as r:
            out["status"] = r.status_code
            if r.status_code != 200:
                return out
            for line in r.iter_lines():
                if not line.strip():
                    continue
                ev = json.loads(line)
                if ev.get("pdf_url") or ev.get("pdf_path"):
                    out["pdf"] = os.path.basename(ev.get("pdf_url") or ev.get("pdf_path"))
                if ev.get("type") == "result":
                    out["actions"] = list((ev.get("actions") or {}).keys())
                    out["lines_overloaded"] = ev.get("lines_overloaded")
                    out["message"] = ev.get("message")
                if ev.get("type") == "error":
                    out["error"] = ev.get("message")
        return out

    def action_diagram(self, action_id: str) -> int:
        return self._post("/api/action-variant-diagram", {"action_id": action_id}).status_code


def _make_client(args):
    if args.url:
        import httpx
        return httpx.Client(base_url=args.url.rstrip("/"), timeout=None, trust_env=False)
    root = os.path.abspath(args.app_root or REPO)
    os.chdir(root)  # the study paths are repo-root relative, as on the Space
    sys.path.insert(0, root)
    from fastapi.testclient import TestClient
    from expert_backend.main import app
    return TestClient(app)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--url", default="", help="a running deployment (default: today's app, in process)")
    ap.add_argument("--session-prefix", action="store_true",
                    help="send each player's requests under /s/<uuid4> (multi-player gateway)")
    ap.add_argument("--app-root", default="", help="in-process mode: run the app from this copy")
    ap.add_argument("--network-dir", default=NETWORK_DIR)
    ap.add_argument("--contingency-a", default=CONTINGENCY_A)
    ap.add_argument("--contingency-b", default=CONTINGENCY_B)
    args = ap.parse_args()

    client = _make_client(args)
    with open(os.path.join(args.app_root or REPO, "config.default.json")) as f:
        config = json.load(f)
    d = args.network_dir
    config.update(network_path=f"{d}/network.xiidm", action_file_path=f"{d}/actions.json",
                  layout_path=f"{d}/grid_layout.json")

    def prefix() -> str:
        return f"/s/{uuid.uuid4()}" if args.session_prefix else ""

    # --- control: A alone (same player, so same session, as A later) --------
    prefix_a = prefix()
    ctrl = Player("A (alone)", client, prefix_a, config, args.contingency_a)
    if ctrl.load() != 200 or ctrl.step1() != 200:
        print("setup failure: player A cannot load its study")
        return 3
    ref = ctrl.step2()
    print(f"control  A alone: overloads {ctrl.overloads} → {len(ref['actions'])} action(s), "
          f"overflow graph {ref['pdf'][:60]}")
    if not ref["actions"]:
        print("setup failure: A's study yields no action even alone")
        return 3

    # --- two players, interleaved -----------------------------------------
    a = Player("A", client, prefix_a, config, args.contingency_a)
    b = Player("B", client, prefix(), config, args.contingency_b)
    if a.load() != 200 or a.step1() != 200:
        print("setup failure: player A cannot load its study")
        return 3
    b_load = b.load()
    if b_load in (409, 503):
        print(f"player B refused ({b_load}): A is protected, but B cannot play in parallel")
        return 2
    b.step1()
    ra = a.step2()
    rb = b.step2()
    print(f"A step 1: {a.overloads}")
    print(f"B step 1: {b.overloads}")
    print(f"A step 2: status {ra['status']}, lines_overloaded {ra['lines_overloaded']}, "
          f"{len(ra['actions'])} action(s), overflow graph {ra['pdf'][:60]}")
    print(f"B step 2: status {rb['status']}, lines_overloaded {rb['lines_overloaded']}, "
          f"{len(rb['actions'])} action(s), overflow graph {rb['pdf'][:60]}")
    a_diag = a.action_diagram(ref["actions"][0])
    print(f"A action-variant-diagram({ref['actions'][0]}) after B's analysis: {a_diag}")

    problems = []
    if ra["status"] != 200 or not ra["actions"]:
        problems.append("A's step 2 returned no action")
    if sorted(ra["lines_overloaded"] or []) != sorted(a.overloads):
        problems.append(f"A's step 2 analysed {ra['lines_overloaded']}, not A's overloads {a.overloads}")
    if args.contingency_a not in ra["pdf"]:
        problems.append(f"A's overflow graph is not A's ({ra['pdf'][:60]})")
    if a_diag != 200:
        problems.append(f"A's action diagram failed ({a_diag}) after B's analysis")
    if set(ra["actions"]) != set(ref["actions"]):
        print(f"note: A's actions differ from the control run ({len(ra['actions'])} vs {len(ref['actions'])})")

    if problems:
        print("\nINTERFERENCE:\n  - " + "\n  - ".join(problems))
        return 1
    print("\nisolated: player A's study is untouched by player B")
    return 0


if __name__ == "__main__":
    sys.exit(main())
