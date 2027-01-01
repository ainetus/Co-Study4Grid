# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""Several actions together, estimated from each of them simulated alone.

The superposition theorem, for any number of actions: from the state they all
start from and from the state after each one, the active flows of the N actions
together are

    p = (1 - Σβ)·p_start + Σ βᵢ·pᵢ

An action that only moves power (load shedding, curtailment, redispatch, the
tap of a phase shifter) has β = 1. One that opens or closes something, a line
or the tie between two nodes of a substation, is known by the flow ``c`` this
thing carries: the one it interrupts, or the one that the angle difference
would drive through it. With all the actions together none is left, hence one
equation per thing switched:

    Σᵢ (c(start) - c(i))·βᵢ = c(start)        with c = 0 after its own action

Exact in DC. A loading is no flow, see :func:`estimated_loadings`.

What an action did is read from the states before and after it
(:func:`read_action`): neither an id nor a description says it for a manoeuvre
made on a diagram.

The library (``utils.superposition``) estimates the pairs of its suggestions in
its own way: loadings added up, a tap change taken for a line switched. Every
estimate the interface shows, those pairs included, is made here instead, so
that a combination reads the same wherever it does. Figures and method:
``docs/features/combined-actions.md``.
"""
from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from functools import cached_property
from typing import Any

import numpy as np

from expert_op4grid_recommender.utils.injections import consumption_mw, production_mw

from expert_backend.services.simulation_helpers import (
    compute_target_max_rho,
    monitored_lines,
    without_unmoved_overloads,
)

# Under these, what an action switches is noise: a flow (MW), an angle difference.
_FLOW_MIN = 0.1
_ANGLE_MIN = 1e-6
# Beyond, the errors of the loadings are multiplied by too much. Coefficients of
# hundreds are those of actions that cut a part of the network off together.
BETA_MAX = 10.0
# The flow (MW) the estimate may leave on something open. An action that switches
# several things at once has one coefficient for all of them: it fits them only
# as well as this says.
LEFT_MAX = 5.0


@dataclass(frozen=True, eq=False)
class SimulatedState:
    """A state, and the currents the estimates read of it."""

    obs: Any

    @cached_property
    def currents(self) -> np.ndarray:
        return line_currents(self.obs)


@dataclass(frozen=True)
class Switched:
    """A line, or the tie between two nodes of a substation, that an action
    opened or closed."""

    #: ``("line", index)`` or ``("substation", index)``
    thing: tuple[str, int]
    closed: bool
    #: The flow it carries in a state (MW)
    carried: Callable[[Any], float]


@dataclass(frozen=True, eq=False)
class UnitAction(SimulatedState):
    """An action simulated alone: the state after it, and what it did."""

    action_id: str
    switched: tuple[Switched, ...] = ()
    #: The loads, generators and phase shifters it sets, ``(kind, name)``
    sets: frozenset[tuple[str, str]] = frozenset()
    #: Why no combination with it can be estimated
    problem: str | None = None

    @property
    def handled(self) -> set[tuple[str, Any]]:
        """Each thing it acts on: a second action on one of them would undo it."""
        return {switched.thing for switched in self.switched} | set(self.sets)


class _Node:
    """A node of a substation, known by the elements on it in ``obs``: its
    number may change from one state to another."""

    def __init__(self, obs: Any, substation: int, number: int) -> None:
        on_it = obs.sub_topology(substation) == number
        there = obs.get_obj_connect_to(substation_id=substation)
        members, first = [], 0
        for kind in ("loads_id", "generators_id", "lines_or_id", "lines_ex_id"):
            ids = np.asarray(there[kind], dtype=int)
            members.append(ids[on_it[first:first + ids.size]])
            first += ids.size
        self.loads, self.generators, self.lines_or, self.lines_ex = members

    def outflow(self, obs: Any) -> float:
        """The active power its elements draw from it (MW), nil once it stands
        alone — but for what an observation leaves out, an HVDC line say."""
        return float(obs.p_or[self.lines_or].sum() + obs.p_ex[self.lines_ex].sum()
                     + consumption_mw(obs)[self.loads].sum() - production_mw(obs)[self.generators].sum())

    def angle(self, obs: Any) -> float:
        """Its voltage angle, NaN when it is dead. Read on the lines in service that
        carry a current: an end that is open or dead is given the angle of its
        neighbours."""
        lines = np.concatenate([self.lines_or, self.lines_ex])
        angles = np.concatenate([obs.theta_or[self.lines_or], obs.theta_ex[self.lines_ex]])
        live = obs.line_status[lines] & ((obs.a_or[lines] > 0) | (obs.a_ex[lines] > 0))
        return float(np.median(angles[live])) if live.any() else float("nan")


def _flow_of(line: int) -> Callable[[Any], float]:
    return lambda obs: float(obs.p_or[line])


def _beyond(node: _Node, alone: float) -> Callable[[Any], float]:
    """The flow of a tie, as the rest of the substation draws it from ``node``."""
    return lambda obs: node.outflow(obs) - alone


def _once_closed(obs_start: Any, a: _Node, b: _Node, brought: float) -> Callable[[Any], float]:
    """The flow that something closed between two nodes carries: the one it
    ``brought``, in proportion to the angle difference."""
    at_start = a.angle(obs_start) - b.angle(obs_start)
    per_radian = 0.0 if abs(at_start) < _ANGLE_MIN else brought / at_start
    return lambda obs: per_radian * (a.angle(obs) - b.angle(obs))


def _lines_switched(obs_start: Any, obs: Any) -> Iterator[Switched]:
    before, after = obs_start.line_status, obs.line_status
    for line in map(int, np.flatnonzero(before & ~after)):
        yield Switched(("line", line), False, _flow_of(line))
    for line in map(int, np.flatnonzero(after & ~before)):
        ends = (_Node(obs, int(obs.line_or_to_subid[line]), obs.line_or_bus[line]),
                _Node(obs, int(obs.line_ex_to_subid[line]), obs.line_ex_bus[line]))
        yield Switched(("line", line), True, _once_closed(obs_start, *ends, float(obs.p_or[line])))


def _ties_switched(obs_start: Any, obs: Any) -> Iterator[Switched | None]:
    """The nodes the action split or merged; ``None`` for a substation where it
    did both, as when a line goes from one node to another."""
    regrouped = [
        substations[(before > 0) & (after > 0) & (before != after)]
        for substations, before, after in (
            (obs.line_or_to_subid, obs_start.line_or_bus, obs.line_or_bus),
            (obs.line_ex_to_subid, obs_start.line_ex_bus, obs.line_ex_bus),
        )
    ]
    for substation in map(int, np.unique(np.concatenate(regrouped))):
        there = obs.get_obj_connect_to(substation_id=substation)
        n_lines = len(there["lines_or_id"]) + len(there["lines_ex_id"])
        before, after = (state.sub_topology(substation)[-n_lines:] for state in (obs_start, obs))
        stayed = (before > 0) & (after > 0)
        # A node's number may change alone: what counts is who stands with whom
        moves = sorted({(int(b), int(a)) for b, a in zip(before[stayed], after[stayed])})
        n_before, n_after = len({b for b, _ in moves}), len({a for _, a in moves})
        thing = ("substation", substation)
        if len(moves) > max(n_before, n_after):
            yield None
        elif n_after > n_before:
            for i, (b, a) in enumerate(moves):
                if any(b == other for other, _ in moves[:i]):
                    node = _Node(obs, substation, a)
                    yield Switched(thing, False, _beyond(node, node.outflow(obs)))
        elif n_before > n_after:
            for i, (b, a) in enumerate(moves):
                other = next((other for other, joined in moves[:i] if joined == a), None)
                if other is not None:
                    node, kept = _Node(obs_start, substation, b), _Node(obs_start, substation, other)
                    brought = node.outflow(obs) - node.outflow(obs_start)
                    yield Switched(thing, True, _once_closed(obs_start, node, kept, brought))


def _set_by(obs_start: Any, obs: Any, action: Any) -> Iterator[tuple[str, str]]:
    """The loads, generators and phase shifters ``action`` sets, and those it
    connects or disconnects."""
    for kind, field in (("load", "loads_p"), ("generator", "gens_p"), ("tap", "pst_tap")):
        yield from ((kind, str(name)) for name in getattr(action, field, None) or ())
    for position in np.flatnonzero((obs_start.topo_vect > 0) != (obs.topo_vect > 0)):
        element = obs.topo_vect_element(int(position))
        if "load_id" in element:
            yield "load", str(obs.name_load[element["load_id"]])
        elif "gen_id" in element:
            yield "generator", str(obs.name_gen[element["gen_id"]])


def read_action(obs_start: Any, action_id: str, simulated: Mapping[str, Any]) -> UnitAction:
    """What an action did, from its own simulation (its entry in
    ``_last_result["prioritized_actions"]``)."""
    obs = simulated.get("observation")
    if obs is None or simulated.get("non_convergence"):
        return UnitAction(obs, action_id, problem=f"'{action_id}' does not converge on its own: "
                                                  "nothing to estimate from.")
    switched = [*_lines_switched(obs_start, obs), *_ties_switched(obs_start, obs)]
    sets = frozenset(_set_by(obs_start, obs, simulated.get("action")))
    moved = float(np.max(np.abs(obs.p_or - obs_start.p_or), initial=0.0))
    problem = None
    if None in switched:
        problem = (f"'{action_id}' moves lines from one node of a substation to another: "
                   "what it does with the others cannot be told from what it does alone.")
    elif switched and sets:
        problem = (f"'{action_id}' switches something and moves power at once: "
                   "its two effects cannot be told apart.")
    elif not switched and moved < _FLOW_MIN:
        problem = f"'{action_id}' changes nothing on its own: nothing to combine."
    elif not switched and not sets:
        problem = f"What '{action_id}' acts on is not known: it can only be simulated."
    return UnitAction(obs, action_id, tuple(s for s in switched if s), sets, problem)


def _why_not_combined(obs_start: Any, actions: Sequence[UnitAction]) -> str | None:
    """What makes the estimate meaningless whatever the coefficients."""
    handled: dict[tuple[str, Any], str] = {}
    for action in actions:
        if action.problem:
            return action.problem
        for thing in action.handled:
            if thing in handled:
                return (f"'{handled[thing]}' and '{action.action_id}' act on the same element: "
                        "their effects do not add up.")
            handled[thing] = action.action_id

    split = {s.thing[1]: a.action_id for a in actions for s in a.switched
             if s.thing[0] == "substation" and not s.closed}
    for action in actions:
        for line in (s.thing[1] for s in action.switched if s.thing[0] == "line" and s.closed):
            for substation in (obs_start.line_or_to_subid[line], obs_start.line_ex_to_subid[line]):
                if split.get(int(substation), action.action_id) != action.action_id:
                    return (f"'{action.action_id}' puts back a line of the substation that "
                            f"'{split[int(substation)]}' splits: the node it would join is not known.")
    return None


def superposed(start: Any, states: Iterable[Any], betas: Sequence[float]) -> np.ndarray:
    """``(1 - Σβ)·start + Σ βᵢ·stateᵢ``."""
    total = (1.0 - float(np.sum(betas))) * np.asarray(start, dtype=float)
    for beta, state in zip(betas, states):
        total = total + beta * np.asarray(state, dtype=float)
    return total


def superposition_betas(obs_start: Any, actions: Sequence[UnitAction]) -> dict[str, Any]:
    """The coefficient of each action, in order: ``{"betas"}``, or ``{"error"}``
    when the combination cannot be estimated."""
    reason = _why_not_combined(obs_start, actions)
    if reason:
        return {"error": reason}

    betas = np.ones(len(actions))
    # Per thing switched: the flow it carries, and what each action takes off it
    carried, taken = [], []
    for own, action in enumerate(actions):
        at_start = [switched.carried(obs_start) for switched in action.switched]
        if at_start and np.max(np.abs(at_start)) < _FLOW_MIN:
            return {"error": f"'{action.action_id}' switches something that carries nothing: "
                             "what it does with the others cannot be told from what it does alone."}
        for flow, switched in zip(at_start, action.switched):
            carried.append(flow)
            taken.append([flow if i == own else flow - switched.carried(other.obs)
                          for i, other in enumerate(actions)])
    if taken:
        flows, effects = np.array(carried), np.array(taken)
        if not np.isfinite(effects).all():
            return {"error": "One of these actions switches a part of the network that has no voltage: "
                             "what it does with the others cannot be told from what it does alone."}
        switching = np.array([bool(action.switched) for action in actions])
        betas[switching], _, rank, _ = np.linalg.lstsq(
            effects[:, switching], flows - effects[:, ~switching].sum(axis=1), rcond=None)
        if rank < switching.sum() or np.max(np.abs(betas)) > BETA_MAX:
            return {"error": "These actions depend too much on one another to be estimated: "
                             "together they may even cut a part of the network off."}
        if np.max(np.abs(effects @ betas - flows)) > LEFT_MAX:
            several = next(action.action_id for action in actions if len(action.switched) > 1)
            return {"error": f"'{several}' switches several things at once: "
                             "what each of them does with the other actions cannot be told apart."}
    return {"betas": betas.tolist()}


def line_currents(obs: Any) -> np.ndarray:
    """The current at each end of each line over its limit, ``(2, n_lines)``,
    as a vector on the axes of the line's impedance: what the difference of the
    voltage angles drives, then what the difference of their magnitudes does."""
    impedance = np.asarray(obs.line_x, dtype=float) + 1j * np.asarray(obs.line_r, dtype=float)
    axes = _directions(impedance)
    return np.array([
        np.abs(current) / np.maximum(np.asarray(limit, dtype=float), 1e-6) * _directions(p + 1j * q) * axes
        for current, limit, p, q in (
            (obs.a_or, obs._limit_or, obs.p_or, obs.q_or),
            (obs.a_ex, obs._limit_ex, obs.p_ex, obs.q_ex),
        )
    ])


def _directions(vectors: np.ndarray) -> np.ndarray:
    sizes = np.abs(vectors)
    return np.divide(vectors, sizes, out=np.zeros_like(vectors), where=sizes > 1e-9)


def estimated_loadings(start: SimulatedState, actions: Sequence[UnitAction], betas: Sequence[float]) -> np.ndarray:
    """The loading (``rho``) of every line once all the actions are applied.

    A loading is the size of a current. Added up with the coefficients, it is
    wrong as soon as one of the actions turns the flow of the line round. So the
    current itself is combined, at each end: what the voltage angles drive
    follows the coefficients, as the active flow does; what the voltage
    magnitudes drive does not, and takes the change of each action once.

    A line opened by one of the actions is left as this action leaves it.
    """
    angles = superposed(start.currents.real, [a.currents.real for a in actions], betas)
    magnitudes = superposed(start.currents.imag, [a.currents.imag for a in actions], [1.0] * len(actions))
    loadings = np.hypot(angles, magnitudes).max(axis=0)
    in_service = start.obs.line_status
    for action in actions:
        opened = in_service & ~action.obs.line_status
        loadings[opened] = action.obs.rho[opened]
    return loadings


class Monitoring:
    """The lines whose loading counts, and how it is told."""

    def __init__(self, name_line: Sequence[str], lines_we_care_about: Any, branches_with_limits: Any,
                 rho_n: Any, lines_overloaded_ids: Sequence[int],
                 monitoring_factor: float, worsening_threshold: float) -> None:
        self.names = np.asarray(name_line)
        if lines_we_care_about is None or len(lines_we_care_about) == 0:
            lines_we_care_about = name_line
        self.monitored = monitored_lines(self.names, lines_we_care_about, branches_with_limits)
        self.rho_n = np.asarray(rho_n, dtype=float)
        self.overloaded = [int(i) for i in lines_overloaded_ids]
        self.factor = float(monitoring_factor)
        self.worsening_threshold = float(worsening_threshold)

    def outcome(self, rho_before: np.ndarray, rho: np.ndarray) -> dict[str, Any]:
        """What a combination is judged by, from the loadings after it: the
        highest one, and the highest of the overloads being solved (``target_*``).
        """
        counted = without_unmoved_overloads(
            self.monitored, rho, self.rho_n, self.overloaded, self.worsening_threshold)
        max_rho, max_rho_line = 0.0, "N/A"
        if counted.any():
            highest = int(np.argmax(np.where(counted, rho, -np.inf)))
            max_rho, max_rho_line = float(rho[highest]), str(self.names[highest])
        target_max_rho, target_max_rho_line = compute_target_max_rho(rho, self.names, self.overloaded)
        before, after = rho_before[self.overloaded], rho[self.overloaded]
        return {
            "max_rho": max_rho * self.factor,
            "max_rho_line": max_rho_line,
            "target_max_rho": target_max_rho * self.factor,
            "target_max_rho_line": target_max_rho_line,
            "is_rho_reduction": bool(np.all(after + 0.01 < before)),
            "rho_before": (before * self.factor).tolist(),
            "rho_after": (after * self.factor).tolist(),
        }


def estimate_combination(start: SimulatedState, actions: Sequence[UnitAction], monitoring: Monitoring) -> dict[str, Any]:
    """The actions together, as the API tells them: their ids, in the order of
    ``betas``, and what :meth:`Monitoring.outcome` says — or the ``error`` that
    keeps them from being estimated."""
    result = {"action_ids": [action.action_id for action in actions], **superposition_betas(start.obs, actions)}
    if "error" not in result:
        rho = estimated_loadings(start, actions, result["betas"])
        result.update(monitoring.outcome(start.obs.rho, rho), is_estimated=True)
    return result
