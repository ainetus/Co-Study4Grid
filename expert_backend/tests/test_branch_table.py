# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""The action card's *Table* — ``services/diagram/branch_table`` and
``DiagramMixin.get_action_branch_table``."""
from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import pandas as pd
import pytest

from expert_backend.services.context_map.aggregate import Zoning
from expert_backend.services.diagram.branch_table import (
    BranchMeta,
    BranchState,
    build_branch_rows,
    read_branch_states,
    zone_places,
)
from expert_backend.services.diagram_mixin import DiagramMixin


def _state(**branches) -> BranchState:
    """``name=(kind, vl1, vl2, p1, status, loading)`` per branch."""
    state = BranchState()
    for bid, (kind, vl1, vl2, p1, status, loading) in branches.items():
        state.kind[bid], state.vl1[bid], state.vl2[bid] = kind, vl1, vl2
        state.p1[bid], state.status[bid] = p1, status
        if loading is not None:
            state.loading[bid] = loading
    return state


META = BranchMeta(
    names={"L1": "LINE ONE"},
    vl_names={"VL_A": "ALPHA 400kV", "VL_B": "BETA 400kV"},
    nominal_kv={"VL_A": 400.0, "VL_B": 400.0, "VL_C": 225.0},
    vl_region={"VL_A": "Lyon"},
    vl_country={"VL_A": "FR", "VL_B": "CH"},
    country_names={"FR": "France", "CH": "Switzerland"},
)


class TestBuildBranchRows:
    def test_flows_loadings_and_their_changes(self):
        before = _state(L1=("line", "VL_A", "VL_B", 100.0, "closed", 80.0))
        after = _state(L1=("line", "VL_A", "VL_B", 130.04, "closed", 104.06))
        [row] = build_branch_rows(before, after, META)
        assert row["p_before"] == 100.0 and row["p_after"] == 130.0
        assert row["p_delta"] == 30.0
        assert row["loading_before"] == 80.0 and row["loading_after"] == 104.1
        assert row["loading_delta"] == 24.1

    def test_a_shrinking_flow_reads_negative_whatever_its_direction(self):
        """Terminal-aware, as the Impacts view: a flow from end 2 to end 1
        (negative p1) that shrinks changes by a negative amount."""
        before = _state(L1=("line", "VL_A", "VL_B", -200.0, "closed", None))
        after = _state(L1=("line", "VL_A", "VL_B", -150.0, "closed", None))
        [row] = build_branch_rows(before, after, META)
        assert row["p_before"] == -200.0 and row["p_after"] == -150.0
        assert row["p_delta"] == -50.0

    def test_a_reversed_flow_changes_by_the_sum_of_both(self):
        before = _state(L1=("line", "VL_A", "VL_B", 30.0, "closed", None))
        after = _state(L1=("line", "VL_A", "VL_B", -50.0, "closed", None))
        [row] = build_branch_rows(before, after, META)
        assert row["p_delta"] == 80.0

    def test_no_loading_without_a_limit_on_either_side(self):
        before = _state(L1=("line", "VL_A", "VL_B", 10.0, "closed", None))
        after = _state(L1=("line", "VL_A", "VL_B", 12.0, "closed", 40.0))
        [row] = build_branch_rows(before, after, META)
        assert row["loading_before"] is None and row["loading_after"] == 40.0
        assert row["loading_delta"] is None

    def test_ends_places_names_and_statuses(self):
        before = _state(L1=("line", "VL_A", "VL_B", 10.0, "closed", 10.0),
                        T1=("transformer", "VL_A", "VL_C", 5.0, "closed", 5.0))
        after = _state(L1=("line", "VL_A", "VL_B", 0.0, "open", 0.0),
                       T1=("transformer", "VL_A", "VL_C", 15.0, "half", 15.0))
        rows = {r["id"]: r for r in build_branch_rows(before, after, META)}
        line, trafo = rows["L1"], rows["T1"]
        assert line["name"] == "LINE ONE" and trafo["name"] == "T1"
        assert line["kind"] == "line" and trafo["kind"] == "transformer"
        assert (line["vl1_name"], line["vl2_name"]) == ("ALPHA 400kV", "BETA 400kV")
        assert trafo["vl2_name"] == "VL_C"  # no display name: the id
        assert (trafo["kv1"], trafo["kv2"]) == (400.0, 225.0)
        assert (line["region1"], line["region2"]) == ("Lyon", None)
        assert (line["country1"], line["country2"]) == ("FR", "CH")
        assert (line["status_before"], line["status_after"]) == ("closed", "open")
        assert trafo["status_after"] == "half"

    def test_a_branch_the_before_state_misses_reads_no_flow(self):
        before = _state()
        after = _state(L1=("line", "VL_A", "VL_B", 25.0, "closed", 30.0))
        [row] = build_branch_rows(before, after, META)
        assert row["p_before"] == 0.0 and row["p_delta"] == 25.0
        assert row["loading_before"] is None and row["status_before"] == "closed"


def _frame(rows: dict[str, dict]) -> pd.DataFrame:
    return pd.DataFrame.from_dict(rows, orient="index")


class TestReadBranchStates:
    def test_reads_lines_and_transformers_with_their_loading(self):
        lines = _frame({
            "L1": {"voltage_level1_id": "VL_A", "voltage_level2_id": "VL_B", "p1": 50.0,
                   "connected1": True, "connected2": True, "i1": 500.0, "i2": 480.0},
            "L2": {"voltage_level1_id": "VL_A", "voltage_level2_id": "VL_B", "p1": np.nan,
                   "connected1": False, "connected2": True, "i1": np.nan, "i2": 3.0},
        })
        trafos = _frame({
            "T1": {"voltage_level1_id": "VL_A", "voltage_level2_id": "VL_C", "p1": -20.0,
                   "connected1": False, "connected2": False, "i1": np.nan, "i2": np.nan},
        })
        network = MagicMock()
        network.get_lines.side_effect = lambda attributes: lines[attributes]
        network.get_2_windings_transformers.side_effect = lambda attributes: trafos[attributes]
        limits = {"L1": {"ONE": 1000.0}, "T1": {"TWO": 100.0}}

        state = read_branch_states(network, limits)

        assert state.kind == {"L1": "line", "L2": "line", "T1": "transformer"}
        assert state.p1 == {"L1": 50.0, "L2": 0.0, "T1": -20.0}
        assert state.status == {"L1": "closed", "L2": "half", "T1": "open"}
        assert state.vl2["T1"] == "VL_C"
        # The larger end; a branch without a limit has none.
        assert state.loading == {"L1": 50.0, "T1": 0.0}


class TestZonePlaces:
    def test_regions_on_the_region_mesh_and_countries_always(self):
        zoning = Zoning(mesh="region", home="FR",
                        vl_zone={"VL_A": "LYON", "VL_B": "CH", "VL_X": "?"},
                        zone_country={"LYON": "FR", "CH": "CH", "?": ""})
        region, country, names = zone_places(zoning, {"FR": "France"}.get)
        assert region == {"VL_A": "Lyon"}
        assert country == {"VL_A": "FR", "VL_B": "CH"}
        assert names == {"FR": "France", "CH": "CH"}

    def test_no_region_on_the_country_mesh(self):
        zoning = Zoning(mesh="country", home=None, vl_zone={"VL_A": "DE"}, zone_country={"DE": "DE"})
        region, country, _ = zone_places(zoning, lambda code: None)
        assert region == {} and country == {"VL_A": "DE"}


class TestGetActionBranchTable:
    @pytest.fixture
    def mixin(self):
        mixin = DiagramMixin()
        action_net = MagicMock()
        action_net.get_working_variant_id.return_value = "ACTION_HOME"
        base_net = MagicMock()
        base_net.get_working_variant_id.return_value = "BASE_HOME"
        obs = SimpleNamespace(_network_manager=SimpleNamespace(network=action_net),
                              _variant_id="ACT_VAR", _last_info={})
        mixin._require_action = MagicMock(return_value={"act_1": {"observation": obs}})
        mixin._get_base_network = MagicMock(return_value=base_net)
        mixin._get_contingency_variant = MagicMock(return_value="N1_VAR")
        mixin._side_limits_for = MagicMock(return_value={})
        mixin._last_disconnected_elements = ["L_CONT"]
        mixin.action_net, mixin.base_net = action_net, base_net
        return mixin

    def test_reads_both_states_and_restores_both_variants(self, mixin):
        after = _state(L1=("line", "VL_A", "VL_B", 120.0, "closed", 90.0))
        before = _state(L1=("line", "VL_A", "VL_B", 100.0, "closed", 75.0))
        seen = []

        def read(network, limits):
            variant = network.set_working_variant.call_args.args[0]
            seen.append(variant)
            return after if variant == "ACT_VAR" else before

        with patch("expert_backend.services.diagram_mixin.read_branch_states", side_effect=read), \
                patch("expert_backend.services.diagram_mixin.study_branch_meta",
                      return_value=(META, "region")):
            table = mixin.get_action_branch_table("act_1")

        assert seen == ["ACT_VAR", "N1_VAR"]
        mixin._get_contingency_variant.assert_called_once_with(["L_CONT"])
        assert mixin.action_net.set_working_variant.call_args.args[0] == "ACTION_HOME"
        assert mixin.base_net.set_working_variant.call_args.args[0] == "BASE_HOME"
        assert table["action_id"] == "act_1" and table["contingency"] == ["L_CONT"]
        assert table["zone_mesh"] == "region"
        assert table["countries"] == {"FR": "France", "CH": "Switzerland"}
        assert table["lf_converged"] is True
        [row] = table["rows"]
        assert row["p_delta"] == 20.0 and row["loading_delta"] == 15.0

    def test_restores_the_action_variant_when_reading_fails(self, mixin):
        with patch("expert_backend.services.diagram_mixin.read_branch_states", side_effect=RuntimeError("boom")):
            with pytest.raises(RuntimeError):
                mixin.get_action_branch_table("act_1")
        assert mixin.action_net.set_working_variant.call_args.args[0] == "ACTION_HOME"
