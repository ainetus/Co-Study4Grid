# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""The estimate of several actions together, as the service makes it: which
states it starts from, which actions it simulates first, and the pairs that come
with an analysis. The calculation itself: ``test_superposition.py``; the lines it
is judged by: ``test_superposition_monitoring_consistency.py``.
"""
import dataclasses
from types import SimpleNamespace
from unittest.mock import MagicMock, call, patch

import numpy as np
import pytest

from expert_backend.services.recommender_service import RecommenderService
from expert_backend.tests.dc_grid import DcAction, DcGrid, DcObservation, open_line, shed, turn_tap
from expert_op4grid_recommender import config

CONTINGENCY = ["LINE5"]


class Study:
    """A service that has analysed ``CONTINGENCY``: its N and N-1 states, and
    the actions simulated on it."""

    def __init__(self, *simulated: DcAction) -> None:
        self.n = DcGrid(
            6, [(i, (i + 1) % 6, 500.0 + 70 * i) for i in range(6)] + [(0, 3, 400.0), (1, 4, 650.0), (2, 5, 300.0)],
            [(2, 90.0), (3, 140.0), (4, 60.0), (5, 30.0)], [(0, 200.0), (1, 120.0)])
        self.n_1 = self.n.with_(open_line(5))
        self.obs_n, self.obs_n_1 = DcObservation(self.n), DcObservation(self.n_1)
        self.lines = self.obs_n.name_line.tolist()

        self.service = RecommenderService()
        self.service._ensure_contingency_state_ready = MagicMock()
        self.service._get_monitoring_parameters = MagicMock(return_value=(self.lines, set(self.lines)))
        self.service._get_simulation_env = MagicMock()
        self.service.simulate_manual_action = MagicMock(side_effect=self._simulate)
        self.service._analysis_context = {
            "obs": self.obs_n, "obs_simu_defaut": self.obs_n_1,
            "lines_overloaded_names": ["LINE6"], "current_lines_defaut": CONTINGENCY,
        }
        self.service._last_result = {"prioritized_actions": {a.name: self.entry(a) for a in simulated}}
        self.known = {a.name: a for a in simulated}

    def entry(self, action: DcAction, contingency: list[str] | None = None) -> dict:
        return {**action.simulated(self.n_1), "contingency": contingency or CONTINGENCY}

    def _simulate(self, action_id: str, contingency: list[str], action_content: dict | None = None) -> None:
        self.service._last_result["prioritized_actions"][action_id] = self.entry(self.known[action_id], contingency)

    def truth(self, *actions: DcAction) -> np.ndarray:
        """The loadings of a simulation of the actions together."""
        return DcObservation(self.n_1.with_(*actions)).rho


@pytest.fixture(autouse=True)
def monitoring_settings():
    config.MONITORING_FACTOR_THERMAL_LIMITS = 0.95
    config.PRE_EXISTING_OVERLOAD_WORSENING_THRESHOLD = 0.02


# ---------------------------------------------------------------------------
# On demand: the actions selected, whatever their number
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("actions", [
    (open_line(0), shed(1, .5)),
    (open_line(0), shed(1, .5), turn_tap(7, 0.08)),
    (open_line(0), open_line(4), shed(1, .5), turn_tap(7, 0.08)),
])
def test_the_actions_selected_are_estimated_together(actions):
    study = Study(*actions)
    told = study.service.compute_superposition([a.name for a in actions], CONTINGENCY)
    truth = study.truth(*actions)
    assert told["action_ids"] == sorted(a.name for a in actions)
    assert len(told["betas"]) == len(actions)
    assert told["max_rho"] == pytest.approx(truth.max() * 0.95)
    assert told["max_rho_line"] == study.lines[truth.argmax()]
    assert (told["target_max_rho_line"], told["target_max_rho"]) == ("LINE6", pytest.approx(truth[6] * 0.95))
    study.service.simulate_manual_action.assert_not_called()


def test_the_betas_come_in_the_order_of_the_actions_returned():
    study = Study(open_line(0), shed(1, .5))
    told = study.service.compute_superposition(["shed_1", "open_0"], CONTINGENCY)
    by_action = dict(zip(told["action_ids"], told["betas"]))
    assert by_action["shed_1"] == 1.0 and by_action["open_0"] != 1.0


def test_a_combined_id_counts_for_the_actions_it_joins():
    actions = (open_line(0), shed(1, .5), turn_tap(7, 0.08))
    study = Study(*actions)
    told = study.service.compute_superposition(["shed_1+open_0", "tap_7", "shed_1"], CONTINGENCY)
    assert told["action_ids"] == ["open_0", "shed_1", "tap_7"]
    assert told["max_rho"] == pytest.approx(study.truth(*actions).max() * 0.95)


@pytest.mark.parametrize("selected", [[], ["open_0"], ["open_0", "open_0"], ["open_0", ""]])
def test_one_action_is_no_combination(selected):
    with pytest.raises(ValueError, match="at least two different actions"):
        Study(open_line(0)).service.compute_superposition(selected, CONTINGENCY)


def test_an_action_never_simulated_is_simulated_first():
    study = Study(open_line(0))
    study.known["shed_1"] = shed(1, .5)
    told = study.service.compute_superposition(["open_0", "shed_1"], CONTINGENCY)
    study.service.simulate_manual_action.assert_called_once_with("shed_1", CONTINGENCY, action_content=None)
    assert told["max_rho"] == pytest.approx(study.truth(open_line(0), shed(1, .5)).max() * 0.95)


def test_an_action_simulated_on_another_contingency_is_simulated_again():
    study = Study(open_line(0), shed(1, .5))
    study.service._last_result["prioritized_actions"]["shed_1"]["contingency"] = ["LINE2"]
    study.service.compute_superposition(["open_0", "shed_1"], CONTINGENCY)
    study.service.simulate_manual_action.assert_called_once_with("shed_1", CONTINGENCY, action_content=None)


@pytest.mark.parametrize("on_its_card, simulated_again", [({"LOAD1": 1.0}, False), ({"LOAD1": 40.0}, True)])
def test_an_action_is_estimated_at_the_mw_of_its_card(on_its_card, simulated_again):
    """Regression: after a session reload, or once an analysis has suggested the
    action again, the simulation known here may be at another MW."""
    study = Study(open_line(0), shed(1, .5))
    study.known["shed_1"] = dataclasses.replace(shed(1, .9), at=40.0)
    card = {"loads_p": on_its_card}
    told = study.service.compute_superposition(["open_0", "shed_1"], CONTINGENCY, {"shed_1": card})
    calls = study.service.simulate_manual_action.call_args_list
    assert calls == ([call("shed_1", CONTINGENCY, action_content=card)] if simulated_again else [])
    truth = study.truth(open_line(0), shed(1, .9 if simulated_again else .5))
    assert told["max_rho"] == pytest.approx(truth.max() * 0.95)


def test_an_mw_that_does_not_converge_alone_is_not_estimated_at_the_former_one():
    study = Study(open_line(0), shed(1, .5))
    study.service.simulate_manual_action = MagicMock()
    told = study.service.compute_superposition(["open_0", "shed_1"], CONTINGENCY, {"shed_1": {"loads_p": {"LOAD1": 40.0}}})
    assert told["error"].startswith("'shed_1' does not converge on its own")


def test_an_action_that_does_not_converge_alone_says_why():
    """Its simulation leaves no result behind."""
    study = Study(open_line(0))
    study.service.simulate_manual_action = MagicMock()
    told = study.service.compute_superposition(["open_0", "x"], CONTINGENCY)
    assert told == {"action_ids": ["open_0", "x"],
                    "error": "'x' does not converge on its own: nothing to estimate from."}


def test_the_states_are_those_the_simulations_started_from():
    """Regression: the N-1 state read again from the environment may not be the
    one the actions were simulated from; the coefficients then drift from those
    of the pairs of the analysis."""
    study = Study(open_line(0), shed(1, .5))
    study.service.compute_superposition(["open_0", "shed_1"], CONTINGENCY)
    study.service._get_simulation_env.assert_not_called()
    study.service._ensure_contingency_state_ready.assert_called_once_with(CONTINGENCY)


def test_without_an_analysis_the_states_are_read_on_their_variants():
    study = Study(open_line(0), shed(1, .5))
    study.service._analysis_context = None
    study.service._get_n_variant = MagicMock(return_value="N")
    study.service._get_contingency_variant = MagicMock(return_value="N-1")
    env = study.service._get_simulation_env.return_value
    network = env.network_manager.network
    network.get_working_variant_id.return_value = "before"
    states = {"N": study.obs_n, "N-1": study.obs_n_1}
    env.get_obs.side_effect = lambda: states[network.set_working_variant.call_args.args[0]]

    told = study.service.compute_superposition(["open_0", "shed_1"], CONTINGENCY)

    assert told["max_rho"] == pytest.approx(study.truth(open_line(0), shed(1, .5)).max() * 0.95)
    assert network.set_working_variant.call_args.args == ("before",)


# ---------------------------------------------------------------------------
# With an analysis: every pair of its actions
# ---------------------------------------------------------------------------

def test_the_pairs_of_an_analysis_are_those_estimated_on_demand():
    study = Study(turn_tap(7, 0.08), open_line(0), shed(1, .5))
    cards = study.service._last_result["prioritized_actions"]
    pairs = study.service._estimated_pairs(cards, study.service._analysis_context)
    assert set(pairs) == {"open_0+shed_1", "open_0+tap_7", "shed_1+tap_7"}
    for pair_id, pair in pairs.items():
        assert pair == study.service.compute_superposition([pair_id], CONTINGENCY)


def test_the_pairs_leave_out_what_does_not_converge_and_what_is_combined_already():
    study = Study(open_line(0), shed(1, .5))
    cards = study.service._last_result["prioritized_actions"]
    cards["bad"] = {**study.entry(open_line(2)), "non_convergence": "diverged"}
    cards["disco_a+disco_b"] = study.entry(open_line(3))
    assert set(study.service._estimated_pairs(cards, study.service._analysis_context)) == {"open_0+shed_1"}


def test_an_analysis_keeps_its_results_when_its_pairs_fail():
    study = Study(open_line(0), shed(1, .5))
    cards = study.service._last_result["prioritized_actions"]
    assert study.service._estimated_pairs(cards, {}) == {}


def test_run_analysis_step2_emits_result_event():
    """Regression: the real `run_analysis_step2` body must still build
    `enriched_actions` and yield a ``{type: 'result'}`` event.  Previous
    failure: when the target-max-rho augmentation was added we
    accidentally removed the `enriched_actions` block, so the final
    yield hit ``NameError: name 'enriched_actions' is not defined``
    at runtime — a frontend-visible 500 with no test coverage because
    the existing split-analysis test mocks the whole method at the
    module seam."""
    svc = RecommenderService()
    svc._analysis_context = {
        "obs_simu_defaut": SimpleNamespace(rho=np.array([0.8]), name_line=np.array(["L0"])),
        "lines_overloaded_ids": [0],
        "lines_overloaded_names": ["L0"],
        "lines_overloaded_ids_kept": [0],
        "lines_we_care_about": ["L0"],
    }

    results = {
        "prioritized_actions": {},
        "action_scores": {},
        "lines_overloaded_names": ["L0"],
        "combined_actions": {},
    }

    with patch("expert_backend.services.analysis_mixin.run_analysis_step2_graph",
               side_effect=lambda ctx: ctx), \
         patch("expert_backend.services.analysis_mixin.run_analysis_step2_discovery",
               return_value=results), \
         patch.object(svc, "_get_latest_pdf_path", return_value=None), \
         patch.object(svc, "_enrich_actions", return_value={}), \
         patch.object(svc, "_compute_mw_start_for_scores", return_value={}):
        events = list(svc.run_analysis_step2(["L0"]))

    # pdf event + result event, both typed, no error.
    event_types = [e.get("type") for e in events]
    assert "error" not in event_types, f"unexpected error event: {events}"
    assert "pdf" in event_types
    assert "result" in event_types
    result_event = next(e for e in events if e.get("type") == "result")
    assert result_event["actions"] == {}
    assert result_event["lines_overloaded"] == ["L0"]


def test_simulate_manual_action_pins_n1_variant_before_simulate_even_on_cache_hit():
    """Regression: `simulate_manual_action` must set the working variant
    to the N-1 id IMMEDIATELY BEFORE `obs.simulate(action, keep_variant=True)`,
    regardless of whether the N / N-1 observation caches hit.

    Why: `_fetch_n_and_contingency_observations` only calls `set_working_variant`
    when a cache misses.  When both caches hit (the common case after
    step1 has run), the working variant is left on whatever the previous
    caller positioned — often N.  `obs.simulate(action, keep_variant=True)`
    applies the action ON TOP OF THE CURRENT WORKING VARIANT in-place,
    so without an explicit pin to N-1 the combined-action simulation
    can run against the N state instead of N-1, surfacing on the
    frontend as Simulated Line landing on the contingency line itself
    with non-zero rho (physically impossible in true N-1).
    """
    svc = RecommenderService()
    svc._dict_action = {"act1": {"content": {}, "description_unitaire": "d1"}}
    svc._last_result = {"prioritized_actions": {}}

    env = MagicMock()
    n = env.network_manager.network
    n.get_working_variant_id.return_value = "orig"
    env.name_line = ["L1"]
    obs_n = MagicMock()
    obs_n.rho = np.array([0.5])
    obs_n.name_line = ["L1"]
    obs_n.n_components = 1
    obs_n1 = MagicMock()
    obs_n1.rho = np.array([0.8])
    obs_n1.name_line = ["L1"]
    obs_n1.n_components = 1
    obs_after = MagicMock()
    obs_after.rho = np.array([0.7])
    obs_after.name_line = ["L1"]
    obs_after.n_components = 1
    obs_n1.simulate.return_value = (obs_after, None, None, {"exception": None})

    svc._get_simulation_env = MagicMock(return_value=env)
    svc._get_base_network = MagicMock(return_value=n)
    svc._get_n_variant = MagicMock(return_value="n_var")
    svc._get_contingency_variant = MagicMock(return_value="n1_var")
    svc._get_monitoring_parameters = MagicMock(return_value=(["L1"], ["L1"]))

    # Prime both caches so `_fetch_n_and_contingency_observations` takes the
    # cache-hit branch — it will NOT touch set_working_variant, so we
    # must verify the explicit pin-to-N-1 kicks in before .simulate().
    svc._cached_obs_n = obs_n
    svc._cached_obs_n_id = "n_var"
    svc._cached_obs_n1 = obs_n1
    svc._cached_obs_n1_id = "n1_var"

    # Track the order of calls against the shared Network.
    call_log = []
    n.set_working_variant.side_effect = lambda vid: call_log.append(("set_working_variant", vid))
    orig_simulate = obs_n1.simulate
    def wrapped_simulate(*args, **kwargs):
        call_log.append(("simulate",))
        return orig_simulate.return_value
    obs_n1.simulate = wrapped_simulate

    config.MONITORING_FACTOR_THERMAL_LIMITS = 0.95
    config.PRE_EXISTING_OVERLOAD_WORSENING_THRESHOLD = 0.02
    config.PYPOWSYBL_FAST_MODE = False

    svc.simulate_manual_action("act1", "DISCO_A")

    # Find the last set_working_variant call before the simulate call.
    sim_idx = next((i for i, c in enumerate(call_log) if c[0] == "simulate"), None)
    assert sim_idx is not None, "simulate was never called"
    pre_simulate_variants = [c[1] for c in call_log[:sim_idx] if c[0] == "set_working_variant"]
    assert pre_simulate_variants, "no set_working_variant was called before simulate"
    assert pre_simulate_variants[-1] == "n1_var", (
        f"expected variant pinned to N-1 ('n1_var') right before simulate, "
        f"last set was {pre_simulate_variants[-1]!r}. Full pre-simulate order: {pre_simulate_variants}"
    )


def test_a_simulation_keeps_what_the_dictionary_says_of_its_action():
    """Only the state, the action object, its topology and its content are those
    of the last simulation."""
    svc = RecommenderService()
    svc._dict_action = {"pst_1": {
        "content": {"pst_tap": {"T": 29}}, "description": "PST action", "library_extra_field": "some_value",
        "observation": "old", "action": "old", "action_topology": {"pst_tap": {"T": 29}},
    }}
    last = {"content": {"pst_tap": {"T": 32}}, "observation": "new", "action": "new",
            "action_topology": {"pst_tap": {"T": 32}}}

    svc._register_action_result("pst_1", last, {"exception": None}, obs_simu_action=object())

    assert svc._dict_action["pst_1"] == {
        **last, "description": "PST action", "library_extra_field": "some_value"}
    assert svc._last_result["prioritized_actions"]["pst_1"] is last
