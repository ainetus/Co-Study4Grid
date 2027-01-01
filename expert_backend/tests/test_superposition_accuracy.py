# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""The estimate of several actions against their simulation, on the small grid.

The theorem is exact in DC (``test_superposition.py``); here the load flow is an
AC one. More figures, on a larger grid: ``docs/features/combined-actions.md``.
"""
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pypowsybl
import pytest

import expert_op4grid_recommender
from expert_backend.services.recommender_service import recommender_service

pytestmark = pytest.mark.skipif(
    isinstance(pypowsybl, MagicMock) or isinstance(expert_op4grid_recommender, MagicMock),
    reason="needs the real pypowsybl and expert_op4grid_recommender")

DATA = Path(__file__).parents[2] / "data"
CONTINGENCY = ["P.SAOL31RONCI"]

OPEN = "disco_BEON L31P.SAO"
CLOSE = "reco_GEN.PY762"
CLOSE_TOO = "reco_CHALOL31LOUHA"
MERGE = "node_merging_PYMONP3"
SHED = "load_shedding_P.SAO3TR312"
SHED_TOO = "load_shedding_BEON3 TR311"


@pytest.fixture(scope="module")
def study(load_study):
    load_study(SimpleNamespace(
        network_path=str(DATA / "bare_env_small_grid_test"),
        action_file_path=str(DATA / "action_space" / "reduced_model_actions_test.json"),
        min_line_reconnections=1, min_close_coupling=1, min_open_coupling=1, min_line_disconnections=1,
        n_prioritized_actions=20, monitoring_factor=0.95, pre_existing_overload_threshold=0.02,
        lines_monitoring_path=None, pypowsybl_fast_mode=False, do_visualization=False))
    overloads = recommender_service.run_analysis_step1(CONTINGENCY)["lines_overloaded"]
    *_, result = recommender_service.run_analysis_step2(overloads, all_overloads=overloads)
    return recommender_service, result


@pytest.mark.parametrize("actions", [
    pytest.param([OPEN, CLOSE], id="opened + closed"),
    pytest.param([CLOSE, MERGE], id="closed + nodes merged"),
    pytest.param([OPEN, SHED], id="opened + load shed"),
    pytest.param([SHED, SHED_TOO], id="two loads shed"),
    pytest.param([CLOSE, CLOSE_TOO, MERGE], id="three topological actions"),
    pytest.param([CLOSE, CLOSE_TOO, SHED], id="two closed + load shed"),
    pytest.param([CLOSE, CLOSE_TOO, MERGE, SHED], id="four actions"),
])
def test_close_to_the_simulation(study, actions):
    """Within a point of loading, on the line the simulation finds."""
    service, _ = study
    estimated = service.compute_superposition(actions, CONTINGENCY)
    simulated = service.simulate_manual_action("+".join(actions), CONTINGENCY)
    assert "error" not in estimated
    assert estimated["max_rho_line"] == simulated["max_rho_line"]
    assert estimated["max_rho"] == pytest.approx(simulated["max_rho"], abs=0.01)
    assert estimated["rho_after"] == pytest.approx(simulated["rho_after"], abs=0.01)


def test_a_simulation_leaves_the_estimate_as_it_was(study):
    """Both show side by side: simulating a combination must not change what is
    estimated of it, nor of a larger one."""
    service, _ = study
    before = service.compute_superposition([OPEN, CLOSE, SHED], CONTINGENCY)
    service.simulate_manual_action(f"{OPEN}+{CLOSE}", CONTINGENCY)
    assert service.compute_superposition([OPEN, CLOSE, SHED], CONTINGENCY) == before
    assert service.compute_superposition([f"{CLOSE}+{OPEN}", SHED], CONTINGENCY) == before


def test_the_pairs_of_an_analysis_are_those_estimated_on_demand(study):
    """A pair reads the same in the table of an analysis and once selected."""
    service, result = study
    cards = [aid for aid, card in result["actions"].items() if card["non_convergence"] is None]
    pairs = result["combined_actions"]
    assert len(pairs) == len(cards) * (len(cards) - 1) // 2 > 20
    estimated = [pair_id for pair_id, pair in pairs.items() if "error" not in pair]
    assert len(estimated) > len(pairs) / 2
    for pair_id in estimated:
        assert service.compute_superposition([pair_id], CONTINGENCY) == pairs[pair_id]
