# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""What a state changes in the network's drawing (``diagram/state_drawing.py``).

The N-1 and action diagrams are the N drawing with a patch applied: it has to
carry what pypowsybl would draw differently. The unit tests run on hand-built
pandas tables; the last class holds the reading against the drawings of the
real pypowsybl.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from unittest.mock import MagicMock

import pandas as pd
import pytest

from expert_backend.services.diagram.action_patch import (
    extract_vl_subtrees_with_edges,
    redraw_voltage_levels,
)
from expert_backend.services.diagram.state_drawing import (
    StateDrawing,
    read_state_drawing,
    voltage_levels_to_redraw,
)

_BRANCH = ["connected1", "connected2", "bus1_id", "bus2_id", "voltage_level1_id", "voltage_level2_id", "p1", "p2"]
_END = ["voltage_level_id", "bus_id", "connected", "p"]
NAN = float("nan")


class _FakeNetwork:
    """The pypowsybl tables the reading uses. A branch is ``(bus1, bus2)`` —
    ``None`` for an open end, whose voltage level comes from ``vl_of`` —, with
    a flow but when it is open at both ends or in ``dead``; a boundary line or
    a converter station is ``(voltage level, bus, p)``."""

    def __init__(self, buses, lines=(), transformers=(), boundary=(), ties=(), hvdc=(), stations=(),
                 limits=None, vl_of=None, dead=()):
        self._vl_of, self._dead, self.reads = vl_of or {}, dead, []
        vls = {vl for vl, _ in buses.values()}
        self._tables = {
            "get_buses": (buses, ["voltage_level_id", "v_mag"]),
            "get_voltage_levels": (
                {vl: (limits or {}).get(vl, (NAN, NAN)) for vl in vls},
                ["low_voltage_limit", "high_voltage_limit"]),
            "get_lines": (self._branches(lines), _BRANCH),
            "get_2_windings_transformers": (self._branches(transformers), _BRANCH),
            "get_dangling_lines": (self._ends(boundary), _END),
            "get_tie_lines": (dict(ties), ["dangling_line1_id", "dangling_line2_id"]),
            "get_hvdc_lines": (dict(hvdc), ["converter_station1_id", "converter_station2_id"]),
            "get_vsc_converter_stations": (self._ends(stations), _END),
        }

    def _branches(self, branches):
        rows = {}
        for branch, (bus1, bus2) in dict(branches).items():
            vl1, vl2 = (b.rsplit("_", 1)[0] if b else self._vl_of[(branch, end)]
                        for end, b in ((1, bus1), (2, bus2)))
            p = NAN if branch in self._dead or not (bus1 or bus2) else 10.0
            rows[branch] = (bus1 is not None, bus2 is not None, bus1 or "", bus2 or "", vl1, vl2, p, -p)
        return rows

    @staticmethod
    def _ends(lines):
        return {line: (vl, bus or "", bus is not None, p) for line, (vl, bus, p) in dict(lines).items()}

    def __getattr__(self, getter):
        if getter not in self.__dict__.get("_tables", {}):
            raise AttributeError(getter)
        rows, columns = self._tables[getter]

        def read(attributes, id=None):
            self.reads.append((getter, tuple(attributes), id))
            table = pd.DataFrame.from_dict(rows, orient="index", columns=columns)[attributes]
            return table if id is None else table.loc[id]

        return read


BUSES = {"A_0": ("A", 400.0), "B_0": ("B", 400.0), "C_0": ("C", 225.0)}


class TestReadStateDrawing:
    def test_open_ends_of_lines_and_transformers(self):
        state = read_state_drawing(_FakeNetwork(
            BUSES,
            lines={"CLOSED": ("A_0", "B_0"), "HALF": ("A_0", None), "OUT": (None, None)},
            transformers={"T_HALF": (None, "C_0"), "T_DEAD": ("B_0", "C_0")},
            vl_of={("HALF", 2): "B", ("OUT", 1): "A", ("OUT", 2): "B", ("T_HALF", 1): "B"},
            dead=["T_DEAD"],
        ))
        assert state.open_ends == {"HALF": (2,), "OUT": (1, 2), "T_HALF": (1,)}
        assert state.without_flow == {"OUT": "A", "T_DEAD": "B"}
        fields = state.patch_fields()
        assert fields["disconnected_edges"] == ["HALF", "OUT", "T_HALF"]
        assert fields["half_open_edges"] == {"HALF": 2, "T_HALF": 1}
        assert fields["no_flow_edges"] == ["OUT", "T_DEAD"]

    def test_boundary_tie_and_hvdc_lines(self):
        state = read_state_drawing(_FakeNetwork(
            BUSES,
            boundary={"X_BE": ("A", "A_0", -56.4), "X_IT": ("B", None, NAN),
                      "D1": ("A", "A_0", 302.0), "D2": ("B", None, NAN)},
            ties={"TIE": ("D1", "D2")},
            stations={"S1": ("A", "A_0", 10.0), "S2": ("B", "B_0", -9.8)},
            hvdc={"DC": ("S1", "S2")},
        ))
        # A boundary line has no second voltage level: open, it is open altogether.
        assert state.open_ends == {"TIE": (2,), "X_IT": (1, 2)}
        assert state.without_flow == {"X_IT": "B"}
        assert state.p1 == {"TIE": 302.0, "X_BE": -56.4, "X_IT": 0.0, "DC": 10.0}
        assert state.p2 == {"TIE": 0.0, "DC": -9.8}

    def test_buses_out_of_their_voltage_range(self):
        state = read_state_drawing(_FakeNetwork(
            {**BUSES, "D_0": ("D", NAN)},
            limits={"A": (380.0, 399.0), "B": (401.0, 420.0), "D": (380.0, 420.0)},
        ))
        assert state.patch_fields()["voltage_alerts"] == {"over": ["A_0"], "under": ["B_0"]}

    def test_the_bus_of_a_branch_is_read_where_there_are_several(self):
        network = _FakeNetwork(
            {**BUSES, "A_1": ("A", 400.0)},
            lines={"L1": ("A_0", "B_0"), "L2": ("B_0", "A_1"), "L3": (None, "B_0"), "L4": ("B_0", "C_0")},
            transformers={"T": ("B_0", "C_0")},
            boundary={"X": ("A", "A_1", 5.0)},
            vl_of={("L3", 1): "A"},
        )
        state = read_state_drawing(network)
        assert state.bus_counts == {"A": 2, "B": 1, "C": 1}
        assert state.bus_of == {("L1", 1): ("A", "A_0"), ("L2", 2): ("A", "A_1"), ("X", 1): ("A", "A_1")}
        # The slowest columns to read, only for the branches that end there.
        assert [(getter, ids) for getter, columns, ids in network.reads if "bus1_id" in columns] == [
            ("get_lines", ["L1", "L2"])]

    def test_a_pypowsybl_without_the_rarer_tables(self):
        network = _FakeNetwork(BUSES, lines={"L": ("A_0", "B_0")})
        for getter in ("get_dangling_lines", "get_tie_lines", "get_hvdc_lines"):
            del network._tables[getter]
        assert read_state_drawing(network).open_ends == {}

    def test_the_names_pypowsybl_1_16_gives_the_boundary_lines(self):
        network = _FakeNetwork(
            BUSES, boundary={"D1": ("A", "A_0", 302.0), "D2": ("B", None, NAN), "X": ("C", "C_0", 7.0)},
            ties={"TIE": ("D1", "D2")})
        tables = network._tables
        tables["get_boundary_lines"] = tables.pop("get_dangling_lines")
        tables["get_tie_lines"] = (tables["get_tie_lines"][0], ["boundary_line1_id", "boundary_line2_id"])
        state = read_state_drawing(network)
        assert state.open_ends == {"TIE": (2,)}
        assert state.p1 == {"TIE": 302.0, "X": 7.0}


def _state(counts, bus_of=(), without_flow=()):
    return StateDrawing(bus_counts=counts, bus_of=dict(bus_of), without_flow=dict(without_flow))


class TestVoltageLevelsToRedraw:
    N = _state({"A": 1, "B": 1})

    def test_none_when_only_flows_or_breakers_change(self):
        assert voltage_levels_to_redraw(self.N, self.N) == []
        assert voltage_levels_to_redraw(self.N, self.N, self.N) == []

    @pytest.mark.parametrize("before, after, expected", [
        ({"A": 1, "B": 2}, {"A": 1, "B": 1}, ["B"]),          # node merging
        ({"A": 1, "B": 1}, {"A": 2, "B": 2}, ["A", "B"]),     # couplers opened at two of them
        ({"A": 1, "B": 1}, {"A": 1}, ["B"]),                  # dead: no bus left
    ])
    def test_other_buses(self, before, after, expected):
        assert voltage_levels_to_redraw(_state(after), _state(before)) == expected

    def test_a_branch_moved_to_another_bus(self):
        """As many buses before and after, the line on the other one."""
        counts = {"A": 2, "B": 1}
        before = _state(counts, {("L", 1): ("A", "A_0"), ("M", 1): ("A", "A_1")})
        after = _state(counts, {("L", 1): ("A", "A_1"), ("M", 1): ("A", "A_1")})
        assert voltage_levels_to_redraw(after, before) == ["A"]

    def test_a_branch_opened_does_not_redraw(self):
        counts = {"A": 2, "B": 1}
        before = _state(counts, {("L", 1): ("A", "A_0"), ("M", 1): ("A", "A_1")})
        after = _state(counts, {("M", 1): ("A", "A_1")})
        assert voltage_levels_to_redraw(after, before) == []

    def test_a_branch_put_back_in_service(self):
        """The N drawing has no flow written on it — whatever the N-1 state is."""
        out = _state({"A": 1, "B": 1}, without_flow={"L": "A", "M": "B"})
        after = _state({"A": 1, "B": 1}, without_flow={"M": "B"})
        assert voltage_levels_to_redraw(after, out, out) == ["A"]

    def test_an_action_patch_fits_both_diagrams_it_may_be_applied_to(self):
        """The page clones the N-1 diagram when it is mounted, else the N one."""
        contingency = _state({"A": 1})                        # it leaves B without a bus
        after = _state({"A": 2})                              # the action splits A
        assert voltage_levels_to_redraw(after, self.N, contingency) == ["A", "B"]
        closed_back = _state({"A": 1, "B": 1})                # as in N, not as in N-1
        assert voltage_levels_to_redraw(closed_back, self.N, contingency) == ["B"]


class TestRedrawVoltageLevels:
    def test_nothing_to_redraw_draws_nothing(self):
        draw = MagicMock()
        assert redraw_voltage_levels(MagicMock(), [], generate_diagram=draw) == {}
        draw.assert_not_called()

    def test_none_when_one_of_them_could_not_be_drawn(self):
        draw = MagicMock(return_value={"svg": "", "metadata": "{}"})
        assert redraw_voltage_levels(MagicMock(), ["A"], generate_diagram=draw) is None


def _real_pypowsybl():
    try:
        import pypowsybl.network as pn
        import pypowsybl_jupyter.util as pju
    except ImportError:
        return None
    return None if isinstance(pn, MagicMock) or isinstance(pju, MagicMock) else pn


@pytest.mark.skipif(_real_pypowsybl() is None, reason="needs the real pypowsybl")
class TestAsPypowsyblDrawsIt:
    @staticmethod
    def _draw(network, voltage_level_ids=None, depth=0):
        from expert_backend.services.diagram.nad_params import default_nad_parameters
        from expert_backend.services.diagram.nad_render import generate_diagram

        vls = list(network.get_voltage_levels(attributes=[]).index)
        layout = pd.DataFrame({"x": [1000.0 * i for i in range(len(vls))],
                               "y": [700.0 * (i % 3) for i in range(len(vls))]}, index=vls)
        return generate_diagram(network, df_layout=layout, nad_parameters=default_nad_parameters(),
                                voltage_level_ids=voltage_level_ids, depth=depth)

    @staticmethod
    def _four_substations(hvdc_line_open="HVDC1"):
        """A line open at one end, and either a line out of service and an HVDC
        line open at one end, or the other HVDC line open at both."""
        import pypowsybl.loadflow as lf

        network = _real_pypowsybl().create_four_substations_node_breaker_network()
        network.update_lines(id="LINE_S3S4", connected2=False)
        if hvdc_line_open == "HVDC1":
            network.disconnect("LINE_S2S3")
            network.update_vsc_converter_stations(id="VSC2", connected=False)
        else:
            network.update_lcc_converter_stations(id=["LCC1", "LCC2"], connected=[False, False])
        lf.run_ac(network)
        return network

    @pytest.mark.parametrize("hvdc_line_open, expected", [
        ("HVDC1", {"LINE_S3S4": (2,), "LINE_S2S3": (1, 2), "HVDC1": (2,)}),
        ("HVDC2", {"LINE_S3S4": (2,), "HVDC2": (1, 2)}),
    ])
    def test_the_open_ends_are_the_halves_it_dashes(self, hvdc_line_open, expected):
        network = self._four_substations(hvdc_line_open)
        edges = json.loads(self._draw(network)["metadata"])["edges"]
        dashed = {e["equipmentId"]: tuple(end for end in (1, 2) if "nad-disconnected" in e.get(f"classes{end}", ()))
                  for e in edges}
        state = read_state_drawing(network)
        assert state.open_ends == {branch: ends for branch, ends in dashed.items() if ends} == expected
        # And it writes a flow on every branch that has one, open or not.
        assert {e["equipmentId"] for e in edges if "edgeInfo1" not in e} == set(state.without_flow)
        assert "LINE_S3S4" not in state.without_flow

    def test_the_voltage_flags_are_its_own(self):
        network = self._four_substations()
        v_mag = network.get_buses(attributes=["v_mag"]).v_mag
        network.update_voltage_levels(id=["S1VL1", "S3VL1"], low_voltage_limit=[v_mag["S1VL1_0"] + 1, 0.0],
                                      high_voltage_limit=[999.0, v_mag["S3VL1_0"] - 1])
        diagram = self._draw(network)
        flagged = {
            css: {b["equipmentId"] for b in json.loads(diagram["metadata"])["busNodes"]
                  if re.search(rf'id="{b["svgId"]}" class="[^"]*{css}', diagram["svg"])}
            for css in ("nad-overvoltage", "nad-undervoltage")
        }
        state = read_state_drawing(network)
        assert (set(state.over_voltage), set(state.under_voltage)) == tuple(flagged.values())
        assert "S1VL1_0" in state.under_voltage and "S3VL1_0" in state.over_voltage

    def test_a_redrawn_substation_brings_the_flows_of_its_branches(self):
        network = self._four_substations()
        [vl] = {network.get_lines(attributes=["voltage_level1_id"]).voltage_level1_id["LINE_S3S4"]}
        subtree = extract_vl_subtrees_with_edges(network, [vl], generate_diagram=self._draw)[vl]
        half, out = (subtree["edge_fragments"][line] for line in ("LINE_S3S4", "LINE_S2S3"))
        assert all("nad-arrow" in info for info in half["infos"])
        assert out["infos"] == [None, None]
        [(svg_id, bus)] = subtree["buses"].items()
        assert bus == f"{vl}_0" and f'id="{svg_id}"' in subtree["node_svg"]

    def test_the_frontend_draws_the_same_arrows(self):
        """``svgPatch.ts`` turns the arrow of a flow that reversed."""
        svg = self._draw(self._four_substations())["svg"]
        source = (Path(__file__).parents[2] / "frontend/src/utils/svgPatch.ts").read_text()
        for css in ("nad-arrow-in", "nad-arrow-out"):
            [shape] = set(re.findall(rf'class="[^"]*{css}" d="([^"]+)"', svg))
            assert f"'{css}', d: '{shape}'" in source
