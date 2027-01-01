# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""``services/superposition.py``: several actions together, estimated from each alone.

On a grid solved in DC (``dc_grid.py``), where the theorem is exact: any error
there is one of the calculation, not of the linearisation.
"""
import random
from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pytest

import expert_op4grid_recommender.utils.injections as library_injections
from expert_backend.services import superposition
from expert_backend.services.superposition import (
    Monitoring,
    SimulatedState,
    UnitAction,
    estimate_combination,
    estimated_loadings,
    read_action,
    superposed,
    superposition_betas,
)
from expert_backend.tests.dc_grid import (
    KINDS,
    DcAction,
    DcGrid,
    DcObservation,
    close_line,
    merge,
    open_line,
    random_study,
    redispatch,
    shed,
    split,
    turn_tap,
)

pytestmark = pytest.mark.skipif(
    isinstance(library_injections, MagicMock), reason="needs the real expert_op4grid_recommender")


def read(grid: DcGrid, actions: list[DcAction]) -> tuple[DcObservation, list[UnitAction]]:
    start = DcObservation(grid)
    return start, [read_action(start, action.name, action.simulated(grid)) for action in actions]


def flow_error(grid: DcGrid, actions: list[DcAction], betas: list[float]) -> float:
    """The largest error (MW) of the flows estimated with ``betas``."""
    start, units = read(grid, actions)
    estimated = superposed(start.p_or, [unit.obs.p_or for unit in units], betas)
    return float(np.abs(estimated - DcObservation(grid.with_(*actions)).p_or).max())


def refusal(grid: DcGrid, *actions: DcAction) -> str:
    result = superposition_betas(*read(grid, list(actions)))
    assert "betas" not in result
    return result["error"]


@pytest.fixture
def ring() -> DcGrid:
    """Six substations in a ring, with three chords; the load is away from the
    generators, so every line carries something."""
    lines = [(i, (i + 1) % 6, 500.0 + 70 * i) for i in range(6)] + [(0, 3, 400.0), (1, 4, 650.0), (2, 5, 300.0)]
    return DcGrid(6, lines, [(2, 90.0), (3, 140.0), (4, 60.0), (5, 30.0)], [(0, 200.0), (1, 120.0)])


# ---------------------------------------------------------------------------
# The theorem
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("n_actions", [1, 2, 3, 4, 5])
def test_exact_for_any_number_of_actions_of_any_kind(n_actions):
    r = random.Random(n_actions)
    estimated = 0
    for seed in range(150):
        kinds = [r.choice(KINDS) for _ in range(n_actions)]
        grid, actions = random_study(kinds, seed)
        start, units = read(grid, actions)
        if not all(state.whole for state in (start, *(u.obs for u in units), DcObservation(grid.with_(*actions)))):
            continue
        result = superposition_betas(start, units)
        if "betas" in result:
            estimated += 1
            assert flow_error(grid, actions, result["betas"]) < 1e-6, (kinds, seed)
    assert estimated > 70  # the rest: elements shared by two actions, coefficients beyond the limit


def test_actions_that_only_move_power_add_up(ring):
    actions = [shed(1), redispatch(0, 1, 50.0), turn_tap(4, 0.1)]
    result = superposition_betas(*read(ring, actions))
    assert result == {"betas": [1.0, 1.0, 1.0]}
    assert flow_error(ring, actions, result["betas"]) < 1e-9


def test_a_line_opened_beside_actions_that_move_power(ring):
    """The line interrupts the flow the others leave it: its coefficient says so,
    theirs stay 1."""
    actions = [open_line(6), shed(1, .5), turn_tap(7, 0.08)]
    start, units = read(ring, actions)
    betas = superposition_betas(start, units)["betas"]
    without_it = superposed(start.p_or, [u.obs.p_or for u in units[1:]], [1.0, 1.0])
    assert betas[1:] == [1.0, 1.0]
    assert betas[0] == pytest.approx(without_it[6] / start.p_or[6])
    assert flow_error(ring, actions, betas) < 1e-9


# ---------------------------------------------------------------------------
# What an action did, read from the states before and after it
# ---------------------------------------------------------------------------

def things(action: UnitAction) -> list[tuple[tuple[str, int], bool]]:
    return [(switched.thing, switched.closed) for switched in action.switched]


def test_lines_and_ties_switched_are_read_from_the_states(ring):
    halves = split(3, [("ex", 2), ("ex", 6)], loads=(1,))
    prepared = ring.with_(open_line(8), split(1, [("or", 1), ("or", 7)]))
    _, units = read(prepared, [open_line(0), close_line(8), halves, merge(1)])
    assert [things(u) for u in units] == [
        [(("line", 0), False)], [(("line", 8), True)],
        [(("substation", 3), False)], [(("substation", 1), True)],
    ]
    assert not any(u.problem or u.sets for u in units)


def test_what_an_action_sets_is_told_by_its_action_object(ring):
    _, units = read(ring, [shed(1), redispatch(0, 1, 20.0), turn_tap(4, 0.1)])
    assert [set(u.sets) for u in units] == [
        {("load", "LOAD1")}, {("generator", "GEN0"), ("generator", "GEN1")}, {("tap", "LINE4")}]
    assert not any(u.problem or u.switched for u in units)


def test_a_load_disconnected_counts_as_set(ring):
    def off(grid):
        grid.load_bus[2], grid.load_p[2] = -1, 0.0
    _, [unit] = read(ring, [DcAction("off", off)])
    assert unit.sets == {("load", "LOAD2")} and unit.problem is None


def test_a_node_that_only_changes_its_number_is_not_switched(ring):
    renumbered = split(3, [*ring.ends(3)], loads=(1,))
    start = DcObservation(ring)
    unit = read_action(start, "renumbered", renumbered.simulated(ring))
    assert unit.switched == ()
    assert "changes nothing" in unit.problem


@pytest.mark.parametrize("simulated", [{}, {"observation": None}, {"observation": object(), "non_convergence": "diverged"}])
def test_an_action_that_does_not_converge_alone_is_told(ring, simulated):
    unit = read_action(DcObservation(ring), "a", simulated)
    assert unit.problem == "'a' does not converge on its own: nothing to estimate from."


def test_an_action_that_moves_power_without_saying_what_it_sets_is_refused(ring):
    assert refusal(ring, DcAction("unknown", shed(1).apply), open_line(0)) == (
        "What 'unknown' acts on is not known: it can only be simulated.")


def test_an_action_that_switches_and_moves_power_is_refused(ring):
    def both(grid):
        open_line(0).apply(grid)
        shed(1).apply(grid)
    assert "switches something and moves power at once" in refusal(
        ring, DcAction("both", both, loads_p=("LOAD1",)), open_line(6))


def test_lines_moved_from_one_node_to_another_are_refused(ring):
    two_nodes = ring.with_(split(3, [("ex", 2)], loads=(1,)))
    moved = DcAction("moved", lambda grid: grid.put(("ex", 6), 2))
    assert "moves lines from one node of a substation to another" in refusal(two_nodes, moved, open_line(0))


# ---------------------------------------------------------------------------
# Combinations that cannot be estimated
# ---------------------------------------------------------------------------

def test_two_actions_on_one_element_are_refused(ring):
    twice = DcAction("other_shed", shed(1, .3).apply, loads_p=("LOAD1",))
    assert refusal(ring, shed(1), twice) == (
        "'shed_1' and 'other_shed' act on the same element: their effects do not add up.")


def test_a_line_put_back_on_a_substation_that_another_action_splits_is_refused(ring):
    grid = ring.with_(open_line(6))
    assert "puts back a line of the substation that 'split_3' splits" in refusal(
        grid, close_line(6), split(3, [("ex", 2)], loads=(1,)))


def test_an_action_on_something_that_carries_nothing_is_refused():
    """Two equal lines in series between equal halves: no flow in the bridge."""
    bridge = DcGrid(4, [(0, 1, 500.0), (0, 2, 500.0), (1, 3, 500.0), (2, 3, 500.0), (1, 2, 500.0)],
                    [(3, 100.0)], [(0, 100.0)])
    assert "'open_4' switches something that carries nothing" in refusal(bridge, open_line(4), open_line(0))


def test_actions_that_cut_a_part_off_together_are_refused():
    """Each line of the pair feeds the load once the other is open. The flows
    each one interrupts say it: no coefficients leave both without current."""
    antenna = DcGrid(4, [(0, 1, 500.0), (0, 1, 300.0), (0, 2, 400.0), (2, 3, 400.0), (0, 3, 400.0)],
                     [(1, 80.0), (2, 50.0), (3, 50.0)], [(0, 180.0)])
    assert "together they may even cut a part of the network off" in refusal(antenna, open_line(0), open_line(1))


def test_coefficients_beyond_the_limit_are_refused(ring, monkeypatch):
    actions = [open_line(0), open_line(6)]
    biggest = max(map(abs, superposition_betas(*read(ring, actions))["betas"]))
    monkeypatch.setattr(superposition, "BETA_MAX", biggest - 0.01)
    assert "depend too much on one another" in refusal(ring, *actions)


def test_an_action_that_switches_several_things_is_kept_while_its_coefficient_fits_them(ring, monkeypatch):
    def two_lines(grid):
        open_line(0).apply(grid)
        open_line(8).apply(grid)
    actions = [DcAction("two_lines", two_lines), shed(3, .1)]
    start, units = read(ring, actions)
    assert things(units[0]) == [(("line", 0), False), (("line", 8), False)]
    monkeypatch.setattr(superposition, "LEFT_MAX", 1e9)
    betas = superposition_betas(start, units)["betas"]
    flows = superposed(start.p_or, [u.obs.p_or for u in units], betas)
    left = np.abs(flows[[0, 8]]).max()
    assert left > 0.01  # one coefficient for two lines: neither is left without any flow
    assert flow_error(ring, actions, betas) < 3 * left

    monkeypatch.setattr(superposition, "LEFT_MAX", left / 2)
    assert "'two_lines' switches several things at once" in refusal(ring, *actions)


# ---------------------------------------------------------------------------
# Loadings
# ---------------------------------------------------------------------------

def a_line(p: float, q: float = 0.0, limit_ex: float = 1.0, in_service: bool = True) -> SimpleNamespace:
    """The state of one line, its impedance a pure reactance, its limit 1."""
    size = float(np.hypot(p, q))
    return SimpleNamespace(
        p_or=np.array([p]), q_or=np.array([q]), p_ex=np.array([-p]), q_ex=np.array([-q]),
        a_or=np.array([size]), a_ex=np.array([size]), _limit_or=np.array([1.0]), _limit_ex=np.array([limit_ex]),
        line_r=np.zeros(1), line_x=np.ones(1), line_status=np.array([in_service]),
        rho=np.array([size / min(1.0, limit_ex)]))


def loading(start, states, betas) -> float:
    units = [UnitAction(state, f"a{i}") for i, state in enumerate(states)]
    return float(estimated_loadings(SimulatedState(start), units, betas)[0])


def test_a_flow_turned_round_is_not_added_up_as_a_loading():
    """0.5 becomes -0.4 with either action: -1.3 together. The loadings alone
    (0.5, 0.4, 0.4) would add up to 0.3."""
    assert loading(a_line(0.5), [a_line(-0.4), a_line(-0.4)], [1.0, 1.0]) == pytest.approx(1.3)


def test_the_part_driven_by_voltage_magnitudes_takes_each_action_once():
    """The coefficients say how the flows driven by the angles redistribute, not
    the reactive ones: their changes add up whatever the coefficients."""
    start, first, second = a_line(0.6, 0.10), a_line(0.5, 0.15), a_line(0.7, 0.05)
    betas = [3.0, 2.0]
    active = (1 - 5.0) * 0.6 + 3.0 * 0.5 + 2.0 * 0.7
    reactive = 0.10 + (0.15 - 0.10) + (0.05 - 0.10)
    assert loading(start, [first, second], betas) == pytest.approx(np.hypot(active, reactive))


def test_the_loading_is_that_of_the_more_loaded_end():
    assert loading(a_line(0.5, limit_ex=0.8), [a_line(0.6, limit_ex=0.8)], [1.0]) == pytest.approx(0.6 / 0.8)


def test_a_line_opened_is_left_as_its_action_leaves_it():
    """Open at one end, it still carries its charging current: 4 % of its limit."""
    charging = a_line(0.0, 0.04, in_service=False)
    assert loading(a_line(0.5), [charging, a_line(0.9)], [1.8, 1.0]) == pytest.approx(0.04)


# ---------------------------------------------------------------------------
# What a combination is judged by
# ---------------------------------------------------------------------------

LINES = ["SOLVED", "OLD", "OTHER", "UNLIMITED"]


def judged(rho_before, rho, rho_n=(0.5, 1.05, 0.5, 0.5), solved=(0,), care=LINES) -> dict:
    monitoring = Monitoring(LINES, care, ["SOLVED", "OLD", "OTHER"], rho_n, solved, 0.95, 0.02)
    return monitoring.outcome(np.array(rho_before, float), np.array(rho, float))


def test_the_highest_loading_and_the_highest_of_the_overloads_solved():
    told = judged([1.2, 1.05, 0.4, 0.4], [0.8, 1.05, 0.9, 2.0])
    # OLD is as in N, UNLIMITED has no limit: neither counts
    assert (told["max_rho_line"], told["max_rho"]) == ("OTHER", pytest.approx(0.9 * 0.95))
    assert (told["target_max_rho_line"], told["target_max_rho"]) == ("SOLVED", pytest.approx(0.8 * 0.95))
    assert told["rho_before"] == [pytest.approx(1.2 * 0.95)] and told["rho_after"] == [pytest.approx(0.8 * 0.95)]
    assert told["is_rho_reduction"] is True


def test_an_overload_already_there_in_n_counts_once_it_moves():
    assert judged([1.2, 1.05, 0.4, 0.4], [0.8, 1.3, 0.9, 0.0])["max_rho_line"] == "OLD"


def test_an_overload_being_solved_counts_whatever_n_says():
    told = judged([1.05] * 4, [0.2, 1.05, 0.9, 0.0], solved=(1,))
    assert told["max_rho_line"] == told["target_max_rho_line"] == "OLD"
    assert told["is_rho_reduction"] is False


def test_nothing_to_watch_is_told_as_such():
    told = judged([0.5] * 4, [0.6] * 4, solved=(), care=["UNLIMITED"])
    assert (told["max_rho"], told["max_rho_line"]) == (0.0, "N/A")
    assert (told["target_max_rho"], told["target_max_rho_line"]) == (0.0, "N/A")


def test_every_line_with_a_limit_is_watched_when_none_is_chosen():
    assert judged([0.5] * 4, [0.6, 0.6, 0.7, 9.0], care=None)["max_rho_line"] == "OTHER"


# ---------------------------------------------------------------------------
# As the API tells it
# ---------------------------------------------------------------------------

def test_a_combination_as_the_api_tells_it(ring):
    actions = [open_line(0), shed(1, .5), turn_tap(7, 0.08)]
    start, units = read(ring, actions)
    truth = DcObservation(ring.with_(*actions))
    names = start.name_line.tolist()
    told = estimate_combination(SimulatedState(start), units, Monitoring(names, names, names, start.rho, [6], 1.0, 0.02))
    assert told["action_ids"] == ["open_0", "shed_1", "tap_7"] and told["is_estimated"] is True
    assert told["max_rho"] == pytest.approx(truth.rho.max())
    assert told["max_rho_line"] == names[truth.rho.argmax()]
    assert told["target_max_rho"] == pytest.approx(truth.rho[6])


def test_a_combination_refused_tells_only_why(ring):
    start, units = read(ring, [shed(1), shed(1)])
    monitoring = Monitoring(start.name_line, None, start.name_line, start.rho, [], 1.0, 0.02)
    told = estimate_combination(SimulatedState(start), units, monitoring)
    assert set(told) == {"action_ids", "error"}
