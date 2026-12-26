# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""What the diagrams read of a solved state, each part once (``diagram/state_values.py``).

The service keeps what it read of N and of the last contingency. The last test
plays a whole study on the small grid: nothing in it changes a state once
solved, which is what makes keeping its values safe.
"""
from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from expert_backend.services.diagram import state_values as module
from expert_backend.services.diagram.state_values import StateValues
from expert_backend.services.recommender_service import RecommenderService

DATA = Path(__file__).parents[2] / "data"
PARTS = ("drawing", "flows", "assets", "loading")


class _Network:
    """The working variant, and nothing else."""

    def __init__(self):
        self.variant = "WORKING"

    def get_working_variant_id(self):
        return self.variant

    def set_working_variant(self, variant):
        self.variant = variant


@pytest.fixture
def service(monkeypatch):
    """A service whose readings are written down in ``service.reads``: ``(part, variant)``."""
    service, reads = RecommenderService(), []

    def reader(part):
        def read(network):
            reads.append((part, network.variant))
            return f"{part} of {network.variant}"
        return read

    monkeypatch.setattr(module, "read_state_drawing", reader("drawing"))
    service._get_network_flows = reader("flows")
    service._get_asset_flows = reader("assets")
    service._get_branch_loading = reader("loading")
    service._base_network = _Network()
    service._get_n_variant = lambda: "N"
    service._get_contingency_variant = lambda elements: "-".join(["N", *elements])
    service.reads = reads
    return service


class TestStateValues:
    def test_each_part_is_read_once_on_the_variant(self, service):
        network = service._base_network
        state = StateValues(service, network, "N")
        for _ in range(2):
            assert [getattr(state, part) for part in PARTS] == [f"{part} of N" for part in PARTS]
        assert service.reads == [(part, "N") for part in PARTS]
        assert network.variant == "WORKING"

    def test_a_failed_reading_brings_the_network_back_and_is_not_kept(self, service):
        service._get_network_flows = MagicMock(side_effect=[RuntimeError("boom"), {"p1": {}}])
        state = StateValues(service, service._base_network, "N")
        with pytest.raises(RuntimeError):
            state.flows
        assert service._base_network.variant == "WORKING"
        assert state.flows == {"p1": {}}


class TestKeptStates:
    def test_n_and_the_last_contingency(self, service):
        n, a = service._n_state(), service._contingency_state(["A"])
        assert (n.flows, a.flows) == ("flows of N", "flows of N-A")
        assert service._contingency_state(["A"]) is a

        assert service._contingency_state(["B"]).flows == "flows of N-B"
        assert service._contingency_state(["A"]) is not a  # one contingency at a time
        assert service._n_state() is n

    def test_another_network_is_read_again(self, service):
        service._n_state().flows
        service._base_network = _Network()
        service._n_state().flows
        assert service.reads == [("flows", "N")] * 2

    def test_n_read_once_the_diagram_is_sent(self, service):
        service.read_n_state()
        assert service.reads == [(part, "N") for part in PARTS]
        service.reads.clear()
        diagram: dict = {}
        service._compute_deltas = MagicMock()
        service._attach_loading_vs_base(diagram, service._contingency_state(["A"]))
        assert service.reads == [("loading", "N-A")]  # nothing left to read of N

    def test_n_is_not_read_without_a_study(self, service):
        service._base_network = None
        service._get_n_variant = MagicMock(side_effect=AssertionError)
        service.read_n_state()

    def test_n_that_cannot_be_read_ahead_only_leaves_a_warning(self, service, caplog):
        service._get_n_variant = MagicMock(side_effect=RuntimeError("boom"))
        service.read_n_state()
        assert "could not be read ahead: boom" in caplog.text


@pytest.mark.skipif(
    isinstance(sys.modules["pypowsybl"], MagicMock)
    or isinstance(sys.modules["expert_op4grid_recommender"], MagicMock),
    reason="needs the real pypowsybl and recommender")
def test_a_study_leaves_the_solved_states_as_they_were(load_study):
    from expert_backend.services.recommender_service import recommender_service as service

    contingency = ["P.SAOL31RONCI"]
    load_study(SimpleNamespace(
        network_path=str(DATA / "bare_env_small_grid_test"),
        action_file_path=str(DATA / "action_space" / "reduced_model_actions_test.json"),
        min_line_reconnections=2, min_close_coupling=3, min_open_coupling=2, min_line_disconnections=3,
        n_prioritized_actions=10, monitoring_factor=0.95, pre_existing_overload_threshold=0.02,
        lines_monitoring_path=None, pypowsybl_fast_mode=True, do_visualization=False,
    ))
    first = service.get_contingency_diagram_patch(contingency)
    overloads = service.run_analysis_step1(contingency)["lines_overloaded"]
    *_, result = service.run_analysis_step2(overloads, overloads)
    assert len(result["actions"]) >= 10  # not vacuous
    for action in result["actions"]:
        service.get_action_variant_diagram_patch(action)
        service.simulate_manual_action(action, contingency)

    network, kept = service._get_base_network(), dict(service._kept_states)
    assert {kind: state.variant_id for kind, state in kept.items()} == {
        "n": service._get_n_variant(), "contingency": service._get_contingency_variant(contingency)}
    for state in kept.values():
        now = StateValues(service, network, state.variant_id)
        assert [getattr(state, part) for part in PARTS] == [getattr(now, part) for part in PARTS]

    again = service.get_contingency_diagram_patch(contingency)
    assert {**again, "meta": None} == {**first, "meta": None}
