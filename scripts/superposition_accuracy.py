#!/usr/bin/env python3
# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""How far the estimate of several actions is from their simulation.

Analyses a contingency, then draws combinations of 2 to 4 actions among the
suggested ones and manoeuvres such as an operator makes on the diagram of a
substation (1 to 3 breakers opened, near the most loaded lines). Each
combination is estimated (``expert_backend/services/superposition.py``) and
simulated; the table gives the error in points of loading.

The figures of ``docs/features/combined-actions.md`` come from it, and so do the
limits ``BETA_MAX`` and ``LEFT_MAX`` of the module: raise them here to see what
the combinations they refuse are worth.

    python scripts/superposition_accuracy.py data/pypsa_eur_fr225_400 way_121500507-225
"""
from __future__ import annotations

import argparse
import contextlib
import io
import json
import logging
import os
import random
import shutil
import sys
import tempfile
import warnings
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from itertools import repeat
from pathlib import Path
from typing import Any

import numpy as np

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))
warnings.filterwarnings("ignore")


def analysed(grid: Path, contingency: str, work: Path) -> tuple[Any, list[str]]:
    """The service once it has analysed the contingency, and the actions it
    suggests. The action file is copied: a load may complete it."""
    os.environ.update(COSTUDY4GRID_SIMULATION_HELPERS="0", COSTUDY4GRID_OVERFLOW_DIR=str(work))
    from fastapi.testclient import TestClient

    from expert_backend import main

    logging.disable(logging.WARNING)
    client = TestClient(main.app)
    actions = shutil.copy(grid / "actions.json", work / "actions.json")
    network = next(p for p in (grid / "network.xiidm", grid / "network.xiidm.zip", grid / "grid.xiidm") if p.exists())
    settings = json.loads((REPO / "config.default.json").read_text())
    settings.update(network_path=str(network), layout_path=str(grid / "grid_layout.json"), action_file_path=str(actions))
    client.post("/api/config", json={k: v for k, v in settings.items() if k in main.ConfigRequest.model_fields}).raise_for_status()

    overloads = client.post("/api/run-analysis-step1", json={"disconnected_elements": [contingency]}).json()["lines_overloaded"]
    *_, result = main.recommender_service.run_analysis_step2(overloads, all_overloads=overloads)
    return main.recommender_service, [
        action_id for action_id, card in result["actions"].items()
        if "+" not in action_id and not card.get("non_convergence") and not card.get("is_islanded")]


def manoeuvres(service: Any, contingency: str, how_many: int, rng: random.Random) -> list[str]:
    """Breakers opened together in the substations of the most loaded lines, each
    set simulated as one action; those that may be combined at all."""
    from expert_backend.services.superposition import read_action

    obs = service._obs_n1_from_context()
    switches = service._get_base_network().get_switches(attributes=["voltage_level_id", "kind", "open"])
    closed = switches[(switches.kind == "BREAKER") & ~switches.open]
    substations = dict.fromkeys(
        obs.name_sub[int(side)] for line in np.argsort(-obs.rho)[:60]
        for side in (obs.line_or_to_subid[line], obs.line_ex_to_subid[line]))
    made: list[str] = []
    for substation in substations:
        breakers = list(closed.index[closed.voltage_level_id == substation])
        for size in (1, 2, 3) if len(breakers) >= 3 else ():
            if len(made) == how_many:
                return made
            action_id = f"user_topo_{substation}_{size}"
            card = service.simulate_manual_action(
                action_id, [contingency], action_content={"switches": dict.fromkeys(rng.sample(breakers, size), True)})
            simulated = service._last_result["prioritized_actions"].get(action_id, {})
            if not card.get("is_islanded") and not read_action(obs, action_id, simulated).problem:
                made.append(action_id)
    return made


def compared(service: Any, contingency: str, action_ids: list[str]) -> dict[str, Any]:
    """The errors of one estimate, or why there is none."""
    from expert_backend.services.superposition import SimulatedState, estimated_loadings, read_action

    estimate = service.compute_superposition(action_ids, [contingency])
    if "error" in estimate:
        return {"refused": estimate["error"].split("'")[-1]}
    together = "+".join(estimate["action_ids"])
    simulated = service.simulate_manual_action(together, [contingency])
    if simulated.get("non_convergence") or simulated.get("is_islanded"):
        return {"refused": " by the simulation (no convergence, or a part of the network cut off)"}

    start, cards = service._obs_n1_from_context(), service._last_result["prioritized_actions"]
    units = [read_action(start, action_id, cards[action_id]) for action_id in estimate["action_ids"]]
    lines, with_limits = service._get_monitoring_parameters(start)
    watched = np.isin(start.name_line, list(lines)) & np.isin(start.name_line, list(with_limits))
    rho = estimated_loadings(SimulatedState(start), units, estimate["betas"])
    return {
        "actions": len(units),
        "coefficient": max(map(abs, estimate["betas"])),
        "several": any(len(unit.switched) > 1 for unit in units),
        "max loading": estimate["max_rho"] - simulated["max_rho"],
        "overload to solve": estimate["target_max_rho"] - max(simulated["rho_after"], default=0.0),
        "any line": np.abs(rho - cards[together]["observation"].rho)[watched].max(),
    }


def report(rows: list[dict[str, Any]]) -> None:
    kept = [row for row in rows if "refused" not in row]
    print(f"{len(rows)} combinations, {len(kept)} estimated and simulated. Not estimated:")
    for reason, n in Counter(row["refused"].strip() for row in rows if "refused" in row).most_common():
        print(f"  {n:4d}  {reason}")
    measures = ("max loading", "overload to solve", "any line")
    print("\nError in points of loading: median / 90 % / 97 % / worst")
    print(f"{'':34s}{'n':>5s}" + "".join(f"{measure:>28s}" for measure in measures))
    one, several = ([row for row in kept if row["several"] is told] for told in (False, True))
    groups = [("one thing switched per action", one)]
    groups += [(f"  {n} actions", [r for r in one if r["actions"] == n]) for n in (2, 3, 4)]
    groups += [(f"  coefficients {low} to {high}", [r for r in one if low <= r["coefficient"] < high])
               for low, high in ((0, 1.5), (1.5, 3), (3, 10), (10, 1000))]
    groups += [("an action switching several things", several)]
    for name, group in groups:
        if group:
            cells = (np.percentile([100 * abs(row[measure]) for row in group], (50, 90, 97, 100)) for measure in measures)
            print(f"{name:34s}{len(group):5d}" + "".join(f"{' / '.join(f'{v:.2f}' for v in cell):>28s}" for cell in cells))


def studied(contingency: str, args: argparse.Namespace) -> list[dict[str, Any]]:
    """The combinations of one contingency, in a process of its own: a study is
    held by the process."""
    from expert_backend.services import superposition

    superposition.BETA_MAX, superposition.LEFT_MAX = args.beta_max, args.left_max
    rng = random.Random(args.seed)
    with tempfile.TemporaryDirectory() as work, contextlib.redirect_stdout(io.StringIO()):
        service, suggested = analysed(args.grid.resolve(), contingency, Path(work))
        pool = suggested + manoeuvres(service, contingency, args.manoeuvres, rng)
        drawn = {tuple(sorted(rng.sample(pool, rng.choice((2, 3, 4))))) for _ in range(args.combinations)}
        return [compared(service, contingency, list(action_ids)) for action_ids in sorted(drawn)]


def main() -> None:
    from expert_backend.services import superposition

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("grid", type=Path, help="folder of the network, its actions.json and its grid_layout.json")
    parser.add_argument("contingency", nargs="+", help="branch ids, each studied on its own")
    # The library keeps 256 states per study and then drops the one of the contingency
    parser.add_argument("--combinations", type=int, default=150, help="per contingency (150)")
    parser.add_argument("--manoeuvres", type=int, default=20, help="made on diagrams, per contingency (20)")
    parser.add_argument("--beta-max", type=float, default=superposition.BETA_MAX)
    parser.add_argument("--left-max", type=float, default=superposition.LEFT_MAX)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    with ProcessPoolExecutor(max_workers=min(4, len(args.contingency))) as processes:
        report([row for rows in processes.map(studied, args.contingency, repeat(args)) for row in rows])


if __name__ == "__main__":
    main()
