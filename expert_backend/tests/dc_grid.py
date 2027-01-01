# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""A meshed grid solved in DC, where the superposition theorem is exact, seen
through what ``services/superposition.py`` reads of an observation.

Each substation has two nodes, numbered 1 and 2; -1 is off, as in grid2op.
"""
from __future__ import annotations

import copy
import random
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Callable

import numpy as np


class DcGrid:
    """``lines``: (origin, extremity, MW per radian); ``loads`` and
    ``generators``: (substation, MW)."""

    def __init__(self, n_substations: int, lines: list, loads: list, generators: list) -> None:
        self.n_substations, self.lines = n_substations, lines
        self.load_sub, self.gen_sub = [s for s, _ in loads], [s for s, _ in generators]
        self.load_p = np.array([mw for _, mw in loads], dtype=float)
        self.gen_p = np.array([mw for _, mw in generators], dtype=float)
        self.or_bus, self.ex_bus = np.ones(len(lines), int), np.ones(len(lines), int)
        self.load_bus, self.gen_bus = np.ones(len(loads), int), np.ones(len(generators), int)
        self.shift = np.zeros(len(lines))

    def with_(self, *actions: DcAction) -> DcGrid:
        grid = copy.deepcopy(self)
        for action in actions:
            action.apply(grid)
        return grid

    def ends(self, substation: int) -> list[tuple[str, int]]:
        return ([("or", i) for i, line in enumerate(self.lines) if line[0] == substation]
                + [("ex", i) for i, line in enumerate(self.lines) if line[1] == substation])

    def put(self, end: tuple[str, int], node: int) -> None:
        """An end of a line on a node, unless the line is open."""
        bus = self.or_bus if end[0] == "or" else self.ex_bus
        if bus[end[1]] > 0:
            bus[end[1]] = node


class DcObservation:
    """The state of a grid, 100 MW being the limit of every line."""

    def __init__(self, grid: DcGrid) -> None:
        self._grid = grid
        origins, extremities = (np.array([line[side] for line in grid.lines]) for side in (0, 1))
        susceptance = np.array([line[2] for line in grid.lines], dtype=float)
        self.line_or_to_subid, self.line_ex_to_subid = origins, extremities
        self.line_or_bus, self.line_ex_bus = grid.or_bus.copy(), grid.ex_bus.copy()
        self.line_status = (grid.or_bus > 0) & (grid.ex_bus > 0)
        self.load_p, self.gen_p = grid.load_p.copy(), grid.gen_p.copy()

        n_nodes = 2 * grid.n_substations
        node = lambda substation, bus: 2 * substation + bus - 1
        matrix, injection = np.zeros((n_nodes, n_nodes)), np.zeros(n_nodes)
        for substation, bus, mw in zip(grid.load_sub, grid.load_bus, grid.load_p):
            injection[node(substation, bus)] -= mw
        for substation, bus, mw in zip(grid.gen_sub, grid.gen_bus, grid.gen_p):
            injection[node(substation, bus)] += mw
        for i in np.flatnonzero(self.line_status):
            u, v = node(origins[i], grid.or_bus[i]), node(extremities[i], grid.ex_bus[i])
            matrix[[u, v], [u, v]] += susceptance[i]
            matrix[[u, v], [v, u]] -= susceptance[i]
            injection[[u, v]] -= susceptance[i] * grid.shift[i] * np.array([1, -1])

        # The first node takes the imbalance. What it does not feed is dead.
        slack = node(0, 1)
        fed = {slack}
        while more := {v for u in fed for v in np.flatnonzero(matrix[u]) if v not in fed}:
            fed |= more
        others = sorted(fed - {slack})
        angle = np.zeros(n_nodes)
        angle[others] = np.linalg.solve(matrix[np.ix_(others, others)], injection[others])
        drawn = {node(s, b) for s, b in zip(grid.load_sub + grid.gen_sub, [*grid.load_bus, *grid.gen_bus])}
        wired = {k for k in range(n_nodes) if matrix[k, k] > 0}
        self.whole = (wired | drawn) <= fed

        self.theta_or, self.theta_ex = np.zeros(len(grid.lines)), np.zeros(len(grid.lines))
        for i in np.flatnonzero(self.line_status):
            self.theta_or[i] = angle[node(origins[i], grid.or_bus[i])]
            self.theta_ex[i] = angle[node(extremities[i], grid.ex_bus[i])]
        self.p_or = self.line_status * susceptance * (self.theta_or - self.theta_ex + grid.shift)
        self.p_ex = -self.p_or
        self.q_or, self.q_ex = np.zeros_like(self.p_or), np.zeros_like(self.p_or)
        self.a_or, self.a_ex = np.abs(self.p_or), np.abs(self.p_ex)
        self.rho = self.a_or / 100.0
        self._limit_or, self._limit_ex = np.full_like(self.p_or, 100.0), np.full_like(self.p_or, 100.0)
        self.line_r, self.line_x = np.zeros_like(self.p_or), 1.0 / susceptance
        self.name_line, self.name_load, self.name_gen = (
            np.array([f"{kind}{i}" for i in range(len(elements))])
            for kind, elements in (("LINE", grid.lines), ("LOAD", grid.load_sub), ("GEN", grid.gen_sub)))

    def get_obj_connect_to(self, substation_id: int) -> dict[str, list[int]]:
        ends = self._grid.ends(substation_id)
        return {
            "loads_id": [i for i, s in enumerate(self._grid.load_sub) if s == substation_id],
            "generators_id": [i for i, s in enumerate(self._grid.gen_sub) if s == substation_id],
            "lines_or_id": [i for side, i in ends if side == "or"],
            "lines_ex_id": [i for side, i in ends if side == "ex"],
        }

    def _elements(self) -> list[tuple[dict[str, int], int, int]]:
        """What stands in ``topo_vect``, in its order: (key, substation, node)."""
        grid = self._grid
        nodes = {"load_id": grid.load_bus, "gen_id": grid.gen_bus, "line_or_id": grid.or_bus, "line_ex_id": grid.ex_bus}
        return [
            ({key: i}, substation, int(nodes[key][i]))
            for substation in range(grid.n_substations)
            for key, ids in zip(nodes, self.get_obj_connect_to(substation).values()) for i in ids
        ]

    @property
    def topo_vect(self) -> np.ndarray:
        return np.array([node for _, _, node in self._elements()])

    def topo_vect_element(self, position: int) -> dict[str, int]:
        return self._elements()[position][0]

    def sub_topology(self, sub_id: int) -> np.ndarray:
        return np.array([node for _, substation, node in self._elements() if substation == sub_id])


@dataclass(frozen=True)
class DcAction:
    """What an action changes, and what its action object says it sets."""

    name: str
    apply: Callable[[DcGrid], None]
    loads_p: tuple[str, ...] = ()
    gens_p: tuple[str, ...] = ()
    pst_tap: tuple[str, ...] = ()
    at: float = 1  # the MW, or the tap, it says it sets them to

    def simulated(self, start: DcGrid) -> dict:
        """Its entry once simulated alone on ``start``."""
        return {
            "observation": DcObservation(start.with_(self)),
            "action": SimpleNamespace(
                **{f: dict.fromkeys(getattr(self, f), self.at) for f in ("loads_p", "gens_p", "pst_tap")}),
        }


def _set_line(line: int, node: int) -> Callable[[DcGrid], None]:
    def apply(grid: DcGrid) -> None:
        grid.or_bus[line] = grid.ex_bus[line] = node
    return apply


def open_line(line: int) -> DcAction:
    return DcAction(f"open_{line}", _set_line(line, -1))


def close_line(line: int) -> DcAction:
    return DcAction(f"close_{line}", _set_line(line, 1))


def split(substation: int, ends: list[tuple[str, int]], loads: tuple[int, ...] = ()) -> DcAction:
    """``ends`` and ``loads`` go to the second node of the substation."""
    def apply(grid: DcGrid) -> None:
        for end in ends:
            grid.put(end, 2)
        grid.load_bus[list(loads)] = 2
    return DcAction(f"split_{substation}", apply)


def merge(substation: int) -> DcAction:
    def apply(grid: DcGrid) -> None:
        for end in grid.ends(substation):
            grid.put(end, 1)
        for subs, bus in ((grid.load_sub, grid.load_bus), (grid.gen_sub, grid.gen_bus)):
            bus[np.array(subs) == substation] = 1
    return DcAction(f"merge_{substation}", apply)


def turn_tap(line: int, radians: float) -> DcAction:
    def apply(grid: DcGrid) -> None:
        grid.shift[line] += radians
    return DcAction(f"tap_{line}", apply, pst_tap=(f"LINE{line}",))


def shed(load: int, share: float = 1.0) -> DcAction:
    def apply(grid: DcGrid) -> None:
        grid.load_p[load] *= 1 - share
    return DcAction(f"shed_{load}", apply, loads_p=(f"LOAD{load}",))


def redispatch(up: int, down: int, mw: float) -> DcAction:
    def apply(grid: DcGrid) -> None:
        grid.gen_p[[up, down]] += np.array([mw, -mw])
    return DcAction(f"redispatch_{up}", apply, gens_p=(f"GEN{up}", f"GEN{down}"))


KINDS = ("open", "close", "split", "merge", "tap", "shed", "redispatch")


def random_study(kinds: list[str], seed: int) -> tuple[DcGrid, list[DcAction]]:
    """A random grid, and one action of each of ``kinds`` on it."""
    r = random.Random(seed)
    n = 9
    ring = [(i, (i + 1) % n, r.uniform(300, 1500)) for i in range(n)]
    grid = DcGrid(
        n, ring + [(*r.sample(range(n), 2), r.uniform(300, 1500)) for _ in range(17)],
        [(i, r.uniform(20, 160)) for i in range(n)] + [(r.randrange(n), r.uniform(20, 90)) for _ in range(5)],
        [(r.randrange(n), r.uniform(50, 300)) for _ in range(6)])
    actions = []
    lines, loads = r.sample(range(len(grid.lines)), len(kinds)), r.sample(range(len(grid.load_sub)), len(kinds))
    for kind, substation, line, load in zip(kinds, r.sample(range(1, n), len(kinds)), lines, loads):
        half = r.sample(grid.ends(substation), len(grid.ends(substation)) // 2)
        its_loads = tuple(i for i, s in enumerate(grid.load_sub) if s == substation and r.random() < .5)
        if kind == "close":
            grid = grid.with_(open_line(line))
        elif kind == "merge":
            grid = grid.with_(split(substation, half, its_loads))
        actions.append({
            "open": lambda: open_line(line), "close": lambda: close_line(line),
            "split": lambda: split(substation, half, its_loads), "merge": lambda: merge(substation),
            "tap": lambda: turn_tap(line, r.choice((-1, 1)) * r.uniform(.05, .15)),
            "shed": lambda: shed(load, r.uniform(.2, .8)),
            "redispatch": lambda: redispatch(*r.sample(range(6), 2), r.uniform(10, 40)),
        }[kind]())
    return grid, actions
