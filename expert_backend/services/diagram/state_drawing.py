# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""What a state of the network changes in its drawing.

The N-1 and action diagrams are the N drawing with a patch applied to it
(``frontend/src/utils/svgPatch.ts``). For that drawing to be the one
pypowsybl would make of the state, the patch carries, besides the flows of
the lines and transformers (``flows.get_network_flows``):

- the open ends of every branch, not only the contingency's — a real
  situation has hundreds of branches out of service: pypowsybl dashes the
  open half of a branch;
- the branches without a flow — de-energised, or left out of the load
  flow —, on which it writes none;
- the flows of the other branches: boundary, tie and HVDC lines;
- the buses above or below their voltage range, which pypowsybl flags;
- the substations to draw again (``action_patch.extract_vl_subtrees_with_edges``):
  those with other buses, or a branch end on another bus.

3-winding transformers are not covered: a patch leaves their drawing as it
is.
"""
from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from expert_backend.services.diagram.layout_completion import BOUNDARY_GETTERS, TIE_COLUMNS

logger = logging.getLogger(__name__)

_BRANCH = ["connected1", "connected2", "voltage_level1_id", "voltage_level2_id", "p1", "p2"]
_LINE_END = ["voltage_level_id", "bus_id", "connected", "p"]


@dataclass(frozen=True)
class StateDrawing:
    """The working variant's part in the drawing — see the module docstring."""

    #: Open end(s) of every branch that has one: ``(1,)``, ``(2,)`` or ``(1, 2)``.
    open_ends: dict[str, tuple[int, ...]] = field(default_factory=dict)
    #: Voltage level, at end 1, of the branches without a flow at either end.
    without_flow: dict[str, str] = field(default_factory=dict)
    #: Active power at end 1 / end 2 of the boundary (end 1 only), tie and HVDC lines.
    p1: dict[str, float] = field(default_factory=dict)
    p2: dict[str, float] = field(default_factory=dict)
    #: Buses above / below their voltage level's range.
    over_voltage: list[str] = field(default_factory=list)
    under_voltage: list[str] = field(default_factory=list)
    bus_counts: dict[str, int] = field(default_factory=dict)
    #: ``(branch, end) → (voltage level, bus)`` where the voltage level has several buses.
    bus_of: dict[tuple[str, int], tuple[str, str]] = field(default_factory=dict)

    def patch_fields(self) -> dict:
        """The fields of the patch the frontend draws the open ends and the voltage flags from."""
        return {
            "disconnected_edges": list(self.open_ends),
            "half_open_edges": {b: ends[0] for b, ends in self.open_ends.items() if len(ends) == 1},
            "no_flow_edges": list(self.without_flow),
            "voltage_alerts": {"over": self.over_voltage, "under": self.under_voltage},
        }


def read_state_drawing(network: Any) -> StateDrawing:
    """Read :class:`StateDrawing` off ``network``'s working variant (about 20 ms on 10,000 branches)."""
    buses = network.get_buses(attributes=["voltage_level_id", "v_mag"])
    counts = {str(vl): int(n) for vl, n in buses["voltage_level_id"].value_counts().items()}
    over, under = _voltage_alerts(network, buses)
    state = StateDrawing(over_voltage=over, under_voltage=under, bus_counts=counts)
    _read_two_ended(network.get_lines, state)
    _read_two_ended(network.get_2_windings_transformers, state)
    _read_other_lines(network, state)
    return state


def voltage_levels_to_redraw(
    state: StateDrawing, n_state: StateDrawing, contingency: StateDrawing | None = None,
) -> list[str]:
    """The voltage levels the diagram a patch of ``state`` is applied to does
    not draw as ``state`` has them. That diagram is the N one or, for an
    action, the contingency's when its tab is mounted: the patch fits both.

    - other buses, or a branch end on another bus;
    - a branch without a flow in N that has one in ``state`` (an action put
      it back in service): no diagram derived from the N drawing has any.
    """
    changed = {vl for branch, vl in n_state.without_flow.items() if branch not in state.without_flow}
    for base in filter(None, (n_state, contingency)):
        vls = state.bus_counts.keys() | base.bus_counts.keys()
        changed.update(vl for vl in vls if state.bus_counts.get(vl, 0) != base.bus_counts.get(vl, 0))
        changed.update(vl for end, (vl, bus) in state.bus_of.items() if base.bus_of.get(end) != (vl, bus))
    return sorted(changed)


def _voltage_alerts(network: Any, buses: pd.DataFrame) -> tuple[list[str], list[str]]:
    """The buses above, then below, their voltage level's limits — pypowsybl's
    ``nad-overvoltage`` / ``nad-undervoltage`` rule."""
    limits = network.get_voltage_levels(attributes=["low_voltage_limit", "high_voltage_limit"])
    v = pd.to_numeric(buses["v_mag"], errors="coerce").to_numpy(dtype=float)
    vl = buses["voltage_level_id"]
    high = pd.to_numeric(vl.map(limits["high_voltage_limit"]), errors="coerce").to_numpy(dtype=float)
    low = pd.to_numeric(vl.map(limits["low_voltage_limit"]), errors="coerce").to_numpy(dtype=float)
    with np.errstate(invalid="ignore"):
        return buses.index[v > high].tolist(), buses.index[v < low].tolist()


def _read_two_ended(get_branches: Callable[..., pd.DataFrame], state: StateDrawing) -> None:
    """The lines, or the 2-winding transformers, column by column."""
    branches = get_branches(attributes=_BRANCH)[_BRANCH]
    connected = {end: branches[f"connected{end}"].to_numpy(dtype=bool) for end in (1, 2)}
    opened = ~(connected[1] & connected[2])
    for branch, c1, c2 in zip(branches.index[opened], connected[1][opened], connected[2][opened]):
        state.open_ends[str(branch)] = _open_ends(c1, c2)
    dead = (branches["p1"].isna() & branches["p2"].isna()).to_numpy()
    state.without_flow.update(zip(branches.index[dead].astype(str), branches["voltage_level1_id"][dead]))

    several = [vl for vl, n in state.bus_counts.items() if n > 1]
    ends = {end: connected[end] & branches[f"voltage_level{end}_id"].isin(several).to_numpy(dtype=bool)
            for end in (1, 2)}
    concerned = branches.index[ends[1] | ends[2]]
    if concerned.empty:
        return
    # The names of the buses are the slowest columns to read, and a synthetic
    # grid has no voltage level with several: only those that are looked at.
    buses = get_branches(id=concerned.tolist(), attributes=["bus1_id", "bus2_id"])
    for end, rows in ends.items():
        at = branches.index[rows]
        for branch, vl, bus in zip(at, branches.loc[at, f"voltage_level{end}_id"], buses.loc[at, f"bus{end}_id"]):
            state.bus_of[(str(branch), end)] = (str(vl), str(bus))


def _open_ends(connected1: Any, connected2: Any) -> tuple[int, ...]:
    return tuple(end for end, connected in ((1, connected1), (2, connected2)) if not connected)


def _read_other_lines(network: Any, state: StateDrawing) -> None:
    """Boundary, tie and HVDC lines: a few dozen at most, one by one.

    A boundary line is drawn as a branch whose far end is not a voltage level:
    open, both its halves are dashed. A tie line pairs two of them.
    """
    ends = _line_ends(network, *BOUNDARY_GETTERS)
    for tie, pair in _pairs(network, "get_tie_lines", *TIE_COLUMNS):
        _add_line(tie, (ends.pop(pair[0], None), ends.pop(pair[1], None)), state)
    for line, end in ends.items():
        _add_line(line, (end,), state)

    stations = {**_line_ends(network, "get_vsc_converter_stations"),
                **_line_ends(network, "get_lcc_converter_stations")}
    for line, pair in _pairs(network, "get_hvdc_lines", ("converter_station1_id", "converter_station2_id")):
        _add_line(line, (stations.get(pair[0]), stations.get(pair[1])), state)


def _add_line(line: str, ends: tuple[Any, ...], state: StateDrawing) -> None:
    """One line, from the ``(voltage_level_id, bus_id, connected, p)`` of its end(s)."""
    if None in ends:
        return
    opened = _open_ends(ends[0].connected, ends[-1].connected)
    if opened:
        state.open_ends[line] = opened
    if all(pd.isna(end.p) for end in ends):
        state.without_flow[line] = str(ends[0].voltage_level_id)
    for number, (end, powers) in enumerate(zip(ends, (state.p1, state.p2)), start=1):
        powers[line] = 0.0 if pd.isna(end.p) else float(end.p)
        vl = str(end.voltage_level_id)
        if end.connected and state.bus_counts.get(vl, 0) > 1:
            state.bus_of[(line, number)] = (vl, str(end.bus_id))


def _line_ends(network: Any, *getters: str) -> dict[str, Any]:
    """The rows of the first table of line ends (boundary lines, converter stations) there is, by id."""
    for getter in getters:
        table = _table(network, getter, _LINE_END)
        if table is not None:
            return {str(i): row for i, row in zip(table.index, table.itertuples(index=False))}
    return {}


def _pairs(network: Any, getter: str, *columns: tuple[str, str]) -> list[tuple[str, tuple[str, str]]]:
    """``(line, (end 1, end 2))`` of the lines a table pairs two line ends in,
    whichever of the ``columns`` this pypowsybl has."""
    for pair in columns:
        table = _table(network, getter, list(pair))
        if table is not None:
            return [(str(i), (str(a), str(b))) for i, a, b in zip(table.index, table[pair[0]], table[pair[1]])]
    return []


def _table(network: Any, getter: str, attributes: list[str]) -> pd.DataFrame | None:
    """``network.<getter>()``, ``None`` when this pypowsybl has no such table."""
    try:
        df = getattr(network, getter)(attributes=attributes)
    except Exception as e:
        logger.debug("State drawing: %s unavailable: %s", getter, e)
        return None
    return df[attributes] if isinstance(df, pd.DataFrame) else None
