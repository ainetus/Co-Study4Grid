# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""The branches a manual action connects or disconnects (``switched_branches``).

A breaker opened in the SLD reaches the simulation as a switch, not a line, so
the action tab could not tell which line it cuts. ``switched_branches_from_obs``
compares the terminals of every line / 2-winding transformer between the N-1
variant and the post-action one.
"""

from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pandas as pd

from expert_backend.services.simulation_helpers import (
    branch_connections,
    serialize_action_result,
    switched_branches_from_obs,
)

COLUMNS = ["connected1", "connected2"]


def _frame(rows: dict) -> pd.DataFrame:
    return pd.DataFrame.from_dict(rows, orient="index", columns=COLUMNS) if rows else pd.DataFrame(columns=COLUMNS)


def _network_manager(variants: dict):
    """A network manager over one network whose tables answer for the working
    variant: ``variants = {variant_id: {"lines": rows, "trafos": rows}}``."""
    state = {"variant": "orig"}
    network = MagicMock()
    network.get_working_variant_id.side_effect = lambda: state["variant"]
    network.get_lines.side_effect = lambda attributes=None: _frame(variants[state["variant"]].get("lines", {}))
    network.get_2_windings_transformers.side_effect = (
        lambda attributes=None: _frame(variants[state["variant"]].get("trafos", {}))
    )
    nm = MagicMock()
    nm.network = network
    nm.set_working_variant.side_effect = lambda v: state.__setitem__("variant", v)
    return nm, state


def _obs(nm, variant_id):
    obs = MagicMock()
    obs._network_manager = nm
    obs._variant_id = variant_id
    return obs


BOTH = {"connected1": True, "connected2": True}
NONE = {"connected1": False, "connected2": False}


class TestSwitchedBranchesFromObs:
    def _run(self, n1: dict, after: dict):
        nm, state = _network_manager({"orig": {}, "n1": n1, "after": after})
        return switched_branches_from_obs(_obs(nm, "n1"), _obs(nm, "after")), state

    def test_a_breaker_opened_at_one_end_names_its_line(self):
        # MARSIL61PRAGN opened at the Pragnères end, the rest untouched.
        out, state = self._run(
            {"lines": {"MARSIL61PRAGN": BOTH, "L2": BOTH}, "trafos": {"T1": BOTH}},
            {"lines": {"MARSIL61PRAGN": {"connected1": True, "connected2": False}, "L2": BOTH},
             "trafos": {"T1": BOTH}},
        )
        assert out == ["MARSIL61PRAGN"]
        # The shared network is back on its working variant.
        assert state["variant"] == "orig"

    def test_a_reconnection_and_a_transformer_are_listed_too(self):
        out, _ = self._run(
            {"lines": {"CONT": NONE, "L2": BOTH}, "trafos": {"T1": BOTH}},
            {"lines": {"CONT": BOTH, "L2": BOTH}, "trafos": {"T1": {"connected1": False, "connected2": True}}},
        )
        assert out == ["CONT", "T1"]

    def test_a_coupler_opening_cuts_no_branch(self):
        # The branches move to another bus: their terminals stay connected.
        tables = {"lines": {"L1": BOTH, "L2": BOTH, "CONT": NONE}}
        out, _ = self._run(tables, tables)
        assert out == []

    def test_no_variant_on_the_obs_lists_nothing(self):
        obs = MagicMock()
        obs._network_manager = None
        assert switched_branches_from_obs(obs, obs) == []


class TestReadFromTheObservations:
    """An observation tells which ends are open (bus -1): the network, whose
    variant may not be solved yet, is not asked."""

    @staticmethod
    def _state(or_bus, ex_bus):
        return SimpleNamespace(
            name_line=np.array(["L1", "L2", "L3", "T1"]), line_or_bus=np.array(or_bus), line_ex_bus=np.array(ex_bus))

    def test_every_end_opened_or_closed_names_its_branch(self):
        before = self._state([1, 1, 1, -1], [1, 2, 1, -1])
        after = self._state([1, 1, 2, 1], [1, -1, 1, 1])
        # L3 moved from one busbar to the other: not cut.
        assert switched_branches_from_obs(before, after) == ["L2", "T1"]

    def test_the_network_when_one_of_them_does_not_tell(self):
        nm, _ = _network_manager({"orig": {}, "n1": {"lines": {"L1": BOTH}}, "after": {"lines": {"L1": NONE}}})
        before = self._state([1, 1, 1, 1], [1, 1, 1, 1])
        before._network_manager, before._variant_id = nm, "n1"
        assert switched_branches_from_obs(before, _obs(nm, "after")) == ["L1"]


class TestBranchConnections:
    def test_a_failed_table_is_skipped(self):
        network = MagicMock()
        network.get_lines.return_value = _frame({"L1": {"connected1": True, "connected2": False}})
        network.get_2_windings_transformers.side_effect = RuntimeError("no trafo table")
        assert branch_connections(network) == {"L1": (True, False)}


def test_the_manual_result_carries_them():
    out = serialize_action_result("user_topo_VL_1", {"switched_branches": ["MARSIL61PRAGN"]})
    assert out["switched_branches"] == ["MARSIL61PRAGN"]
    assert serialize_action_result("a", {})["switched_branches"] == []
