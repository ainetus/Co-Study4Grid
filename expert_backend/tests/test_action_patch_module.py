# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the MPL was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Coverage for ``services/diagram/action_patch.py``.

The action-variant patch pipeline (``/api/action-variant-diagram-patch``)
moved out of ``diagram_mixin.py`` into its own module to keep the
mixin under the function-LoC ceiling. What the patch reads of a state is
covered by ``test_state_drawing.py``; this file covers:

* The three private orchestrator helpers:
  ``_extract_convergence_status``, ``_capture_action_snapshots``,
  ``_unpatchable_response``.
* ``extract_vl_subtrees_with_edges`` — exercised with a
  ``generate_diagram`` callable now that the NAD-generation seam is
  injected rather than read off ``self``.
* ``build_action_patch_payload``: its soft failures (no analysis result,
  unknown action, a state or a substation that cannot be read), which the
  React frontend relies on to take the full diagram, and the payload of a
  patchable action.
"""
from __future__ import annotations

import pandas as pd
import pytest
from unittest.mock import MagicMock

from expert_backend.services.diagram import action_patch
from expert_backend.services.diagram.action_patch import (
    _capture_action_snapshots,
    _extract_convergence_status,
    _unpatchable_response,
    build_action_patch_payload,
    extract_vl_subtrees_with_edges,
)
from expert_backend.services.diagram.state_drawing import StateDrawing
from expert_backend.services.diagram.state_values import StateValues


def _network(lines=(), buses=("B1",)):
    """The tables a state's drawing is read from: ``lines`` = ``{id: (connected1, connected2)}``
    between VL1 and VL2, one bus a voltage level."""
    columns = ["connected1", "connected2", "bus1_id", "bus2_id", "voltage_level1_id", "voltage_level2_id", "p1", "p2"]
    network = MagicMock()
    network.get_lines.return_value = pd.DataFrame.from_dict(
        {line: (*ends, "", "", "VL1", "VL2", 1.0, -1.0) for line, ends in dict(lines).items()},
        orient="index", columns=columns)
    network.get_2_windings_transformers.return_value = pd.DataFrame(columns=columns)
    network.get_buses.return_value = pd.DataFrame(
        {"voltage_level_id": [f"VL{i + 1}" for i in range(len(buses))], "v_mag": 400.0}, index=list(buses))
    network.get_voltage_levels.return_value = pd.DataFrame(
        {"low_voltage_limit": 380.0, "high_voltage_limit": 420.0}, index=["VL1", "VL2"])
    return network


# ---------------------------------------------------------------------
# _extract_convergence_status
# ---------------------------------------------------------------------

class TestExtractConvergenceStatus:
    def test_converged_when_no_exception(self):
        obs = MagicMock()
        obs._last_info = {"exception": None}
        lf_converged, lf_status, non_convergence = _extract_convergence_status(obs)
        assert lf_converged is True
        assert lf_status == "CONVERGED"
        assert non_convergence is None

    def test_missing_last_info_treated_as_converged(self):
        # Some upstream code paths don't stamp ``_last_info`` on the
        # observation at all. The helper must tolerate that — the
        # downstream payload would otherwise crash before the
        # frontend can fall back.
        obs = MagicMock(spec=[])  # no attributes at all
        lf_converged, lf_status, non_convergence = _extract_convergence_status(obs)
        assert lf_converged is True
        assert lf_status == "CONVERGED"
        assert non_convergence is None

    def test_single_exception_serialized_as_string(self):
        obs = MagicMock()
        obs._last_info = {"exception": ValueError("boom")}
        lf_converged, lf_status, non_convergence = _extract_convergence_status(obs)
        assert lf_converged is False
        assert "boom" in non_convergence
        assert lf_status == non_convergence

    def test_list_of_exceptions_joined_with_semicolon(self):
        # grid2op / pypowsybl wrappers sometimes return a list of
        # exceptions in ``info["exception"]``. The helper joins them
        # into a single human-readable string for the LF-status field
        # the React UI surfaces under each action card.
        obs = MagicMock()
        obs._last_info = {"exception": [ValueError("a"), RuntimeError("b")]}
        _, lf_status, non_convergence = _extract_convergence_status(obs)
        assert "a" in non_convergence and "b" in non_convergence
        assert "; " in non_convergence
        assert lf_status == non_convergence


# ---------------------------------------------------------------------
# _capture_action_snapshots
# ---------------------------------------------------------------------

class TestCaptureActionSnapshots:
    def test_reads_the_drawing_the_flows_the_assets_and_the_loading(self):
        service = MagicMock()
        service._get_network_flows.return_value = {"p1": {"L1": 1.0}}
        service._get_asset_flows.return_value = {"GEN1": 50.0}
        service._get_branch_loading.return_value = {"L1": [42.0, 41.0]}

        snaps = _capture_action_snapshots(service, _network({"L1": (True, True), "L2": (True, False)}))
        assert set(snaps) == {"drawing", "flows", "assets", "loading"}
        assert snaps["drawing"].open_ends == {"L2": (2,)}
        assert snaps["flows"] == {"p1": {"L1": 1.0}}
        assert snaps["assets"] == {"GEN1": 50.0}
        assert snaps["loading"] == {"L1": [42.0, 41.0]}

    def test_each_snapshot_failure_independently_yields_none(self):
        # Pypowsybl can raise on any individual frame; the helper must
        # isolate failures so a single bad query doesn't prevent the
        # patch endpoint from soft-failing with a useful payload.
        network = _network()
        network.get_buses.side_effect = RuntimeError("get_buses boom")
        service = MagicMock()
        service._get_network_flows.return_value = {"p1": {}}
        service._get_asset_flows.side_effect = RuntimeError("assets boom")

        snaps = _capture_action_snapshots(service, network)
        assert snaps["drawing"] is None
        assert snaps["flows"] == {"p1": {}}
        assert snaps["assets"] is None


# ---------------------------------------------------------------------
# _unpatchable_response
# ---------------------------------------------------------------------

class TestUnpatchableResponse:
    def test_carries_the_fixed_reason_and_supplied_metadata(self):
        out = _unpatchable_response(
            action_id="a1", lf_converged=True, lf_status="CONVERGED",
            non_convergence=None,
        )
        assert out == {
            "patchable": False,
            "reason": "vl_topology_changed",
            "action_id": "a1",
            "lf_converged": True,
            "lf_status": "CONVERGED",
            "non_convergence": None,
        }

    def test_propagates_non_convergence_string(self):
        out = _unpatchable_response(
            action_id="a2", lf_converged=False, lf_status="boom; bang",
            non_convergence="boom; bang",
        )
        assert out["lf_converged"] is False
        assert out["non_convergence"] == "boom; bang"
        assert out["lf_status"] == "boom; bang"


# ---------------------------------------------------------------------
# extract_vl_subtrees_with_edges — uses the injected callable seam
# ---------------------------------------------------------------------

class TestExtractVlSubtreesWithEdges:
    def test_returns_empty_when_no_vl_ids(self):
        # No VL needs a sub-NAD → no work, no calls.
        gen = MagicMock()
        out = extract_vl_subtrees_with_edges(
            action_network=MagicMock(), vl_ids=[], generate_diagram=gen,
        )
        assert out == {}
        gen.assert_not_called()

    def test_uses_injected_generate_diagram_for_each_vl(self):
        # The helper used to read ``self._generate_diagram``; the
        # extraction swapped that for a callable kwarg. Smoke-check
        # that the callable is invoked with the right shape (depth=1
        # focused sub-NAD per VL).
        gen = MagicMock(return_value={"svg": "", "metadata": "{}"})
        out = extract_vl_subtrees_with_edges(
            action_network=MagicMock(),
            vl_ids=["VL_A", "VL_B"],
            generate_diagram=gen,
        )
        assert gen.call_count == 2
        for call_args in gen.call_args_list:
            assert call_args.kwargs["depth"] == 1
            assert isinstance(call_args.kwargs["voltage_level_ids"], list)
            assert len(call_args.kwargs["voltage_level_ids"]) == 1
        # Empty svg / metadata → nothing extractable, but the helper
        # must NOT raise — the orchestrator handles the partial result.
        assert out == {}

    def test_per_vl_failure_is_swallowed(self):
        # If pypowsybl raises for VL_B, VL_A's subtree must still be
        # returned (`redraw_voltage_levels` then sees one is missing, and
        # the orchestrator falls back to the full NAD).
        gen = MagicMock(side_effect=[
            {"svg": "", "metadata": "{}"},  # VL_A: empty (no actual SVG)
            RuntimeError("VL_B exploded"),  # VL_B: hard failure
        ])
        out = extract_vl_subtrees_with_edges(
            action_network=MagicMock(),
            vl_ids=["VL_A", "VL_B"],
            generate_diagram=gen,
        )
        # Both VLs attempted; result dict size determined by what we
        # could extract (here zero — empty svg → no <g id> match —
        # but no exception bubbled up).
        assert gen.call_count == 2
        assert isinstance(out, dict)


# ---------------------------------------------------------------------
# build_action_patch_payload — early-return contract
# ---------------------------------------------------------------------

class TestBuildActionPatchPayloadEarlyReturns:
    """The patch endpoint MUST soft-fail with
    ``patchable: false`` (not raise) on the two "no usable cached
    action" cases so the React frontend can fall back to the full
    NAD without surfacing a 400 to the operator."""

    def test_soft_fails_when_no_analysis_result(self):
        service = MagicMock()
        service._last_result = None
        out = build_action_patch_payload(service, "any_action")
        assert out["patchable"] is False
        assert out["reason"] == "no-analysis-result"
        assert out["action_id"] == "any_action"

    def test_soft_fails_when_last_result_has_no_prioritized_actions(self):
        service = MagicMock()
        service._last_result = {}  # missing the key
        out = build_action_patch_payload(service, "x")
        assert out["patchable"] is False
        assert out["reason"] == "no-analysis-result"

    def test_soft_fails_when_action_id_not_in_last_result(self):
        service = MagicMock()
        service._last_result = {"prioritized_actions": {"a1": {}}}
        out = build_action_patch_payload(service, "a2")
        assert out["patchable"] is False
        assert out["reason"] == "action-not-in-last-result"
        assert out["action_id"] == "a2"


class TestBuildActionPatchPayload:
    """The payload of an action's state, over the contingency's and the N one's."""

    @staticmethod
    def _service(action_network, n_state=None):
        observation = MagicMock(_variant_id="ACT", _last_info={})
        observation._network_manager.network = action_network
        service = MagicMock()
        service._last_result = {"prioritized_actions": {"A1": {"observation": observation}}}
        service._last_disconnected_elements = ["X"]
        service._n_state.return_value.drawing = n_state or StateDrawing(bus_counts={"VL1": 1})
        service._contingency_state.return_value = StateValues(service, _network({"L1": (True, True)}), "N-1")
        service._get_network_flows.return_value = {"p1": {}, "p2": {}, "q1": {}, "q2": {}, "vl1": {}, "vl2": {}}
        service._get_asset_flows.return_value = {}
        service._compute_deltas.return_value = {"flow_deltas": {}, "reactive_flow_deltas": {}}
        service._compute_asset_deltas.return_value = {}
        service._get_overloaded_lines.return_value = ([], [])
        service._get_branch_loading.return_value = {}
        return service

    def test_branch_loading_and_its_deltas_vs_the_contingency(self):
        """The Loading view's data: the action variant's loading (snapshot taken
        before the variant switch), then its change vs the contingency."""
        service = self._service(_network({"L1": (True, True)}))
        service._get_branch_loading.side_effect = [{"L1": [80.0, 79.0]}, {"L1": [60.0, 59.0]}]
        out = build_action_patch_payload(service, "A1")
        assert out["patchable"] is True
        assert out["branch_loading"] == {"L1": [80.0, 79.0]}
        assert out["loading_deltas"] == {"L1": {"delta": 20.0, "category": "positive"}}

    def test_the_open_ends_and_no_substation_to_redraw(self):
        out = build_action_patch_payload(self._service(_network({"L1": (False, True)})), "A1")
        assert out["disconnected_edges"] == ["L1"]
        assert out["half_open_edges"] == {"L1": 1}
        assert out["vl_subtrees"] == {}

    def test_the_redrawn_substations_are_drawn_on_the_action_variant(self, monkeypatch):
        service = self._service(_network({"L1": (True, True)}, buses=("B1", "B2")))
        observation = service._last_result["prioritized_actions"]["A1"]["observation"]
        manager = observation._network_manager
        drawn = {}

        def redraw(network, vl_ids, *, generate_diagram):
            drawn.update(vls=vl_ids, variant=manager.set_working_variant.call_args.args[0])
            return {vl: {"node_svg": "<g/>"} for vl in vl_ids}

        monkeypatch.setattr(action_patch, "redraw_voltage_levels", redraw)
        out = build_action_patch_payload(service, "A1")
        assert drawn == {"vls": ["VL2"], "variant": "ACT"}
        assert out["vl_subtrees"] == {"VL2": {"node_svg": "<g/>"}}

    @pytest.mark.parametrize("failing", ["the action's state", "a substation"])
    def test_what_cannot_be_read_or_drawn_takes_the_full_diagram(self, failing, monkeypatch):
        network = _network({"L1": (True, True)}, buses=("B1", "B2"))
        if failing == "the action's state":
            network.get_lines.side_effect = RuntimeError("boom")
        monkeypatch.setattr(action_patch, "redraw_voltage_levels", lambda *a, **kw: None)
        out = build_action_patch_payload(self._service(network), "A1")
        assert out["patchable"] is False
        assert out["reason"] == "vl_topology_changed"
