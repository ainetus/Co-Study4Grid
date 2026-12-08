# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""A new analysis keeps the actions simulated before it on its contingency.

Regression: after "Analyze & Suggest", the SLD overlay's ACTION sub-tab
failed for a manual action simulated before the analysis (a first guess)
with ``Action 'user_topo_…' not found in last analysis result.`` Step 2
replaced ``_last_result``, where ``/api/action-variant-sld`` and the NAD
variant endpoints read the action's observation, while the frontend keeps
first guesses across the analysis.

Every simulated entry now records the contingency it was simulated on and
step 2 keeps the entries of its own contingency it does not simulate
again (``AnalysisMixin._with_earlier_simulations``).
"""
from unittest.mock import MagicMock, patch

import numpy as np
import pytest

from expert_backend.services.diagram_mixin import ActionResultUnavailableError
from expert_backend.services.recommender_service import RecommenderService

FIRST_GUESS = "user_topo_VL_A_1"
CONTINGENCY = ["LINE_C"]


def _entry(contingency=None, variant="ACTION"):
    """A ``_last_result["prioritized_actions"]`` entry: its observation, and
    the contingency it was simulated on when it records one."""
    obs = MagicMock()
    obs._variant_id = variant
    obs._last_info = {}
    entry = {"observation": obs, "action": MagicMock()}
    if contingency is not None:
        entry["contingency"] = list(contingency)
    return entry


def _service_after_first_guess(**earlier):
    """A service holding a first guess simulated on ``CONTINGENCY``, plus
    ``earlier`` entries, about to run step 2 on that contingency."""
    svc = RecommenderService()
    svc._last_disconnected_elements = list(CONTINGENCY)
    svc._last_result = {"prioritized_actions": {FIRST_GUESS: _entry(CONTINGENCY), **earlier}}
    return svc


class TestSimulatedActionRecordsItsContingency:

    @patch.object(RecommenderService, "_get_contingency_variant", return_value="n1_var")
    @patch.object(RecommenderService, "_get_n_variant", return_value="n_var")
    def test_the_registered_entry_names_the_contingency(self, mock_n, mock_n1):
        svc = RecommenderService()
        env = MagicMock()
        nm = MagicMock()
        network = MagicMock()
        network.get_working_variant_id.return_value = "init"
        network.get_variant_ids.return_value = ["init", "n_var", "n1_var"]
        nm.network = network
        env.network_manager = nm
        svc._simulation_env = env
        svc._base_network = network

        def obs(rho, load_p, gen_p, **extra):
            o = MagicMock(rho=np.array([rho]), name_line=["L1"], n_components=1,
                          name_load=["LOAD"], load_p=np.array([load_p]),
                          name_gen=["GEN"], gen_p=np.array([gen_p]))
            for key, value in extra.items():
                setattr(o, key, value)
            return o

        obs_n1 = obs(0.8, 100.0, 80.0, _variant_id="n1_var", _network_manager=nm)
        obs_after = obs(0.5, 50.0, 40.0, main_component_load_mw=1000.0)
        obs_n1.simulate.return_value = (obs_after, None, None, {"exception": None})
        svc._cached_obs_n, svc._cached_obs_n_id = obs(0.3, 100.0, 80.0), "n_var"
        svc._cached_obs_n1, svc._cached_obs_n1_id = obs_n1, "n1_var"
        svc._dict_action = {
            FIRST_GUESS: {"description_unitaire": "Manoeuvre", "content": {"switches": {"SW_A": True}}},
        }
        action = MagicMock()
        for field in ("pst_tap", "lines_ex_bus", "lines_or_bus", "gens_bus", "loads_bus",
                      "substations", "switches", "loads_p", "gens_p"):
            setattr(action, field, {})
        env.action_space.return_value = action

        result = svc.simulate_manual_action(FIRST_GUESS, CONTINGENCY)

        assert svc._last_result["prioritized_actions"][FIRST_GUESS]["contingency"] == CONTINGENCY
        # Server-side bookkeeping only: the card's payload is unchanged.
        assert "contingency" not in result


class TestWithEarlierSimulations:

    def test_keeps_a_first_guess_of_the_contingency(self):
        svc = _service_after_first_guess()
        first_guess = svc._last_result["prioritized_actions"][FIRST_GUESS]

        last = svc._with_earlier_simulations({"prioritized_actions": {"disco_S": _entry()}})

        assert last["prioritized_actions"][FIRST_GUESS] is first_guess
        assert "disco_S" in last["prioritized_actions"]

    def test_an_n_2_contingency_matches_in_any_order(self):
        svc = RecommenderService()
        svc._last_disconnected_elements = ["LINE_B", "LINE_A"]
        svc._last_result = {"prioritized_actions": {FIRST_GUESS: _entry(["LINE_A", "LINE_B"])}}

        last = svc._with_earlier_simulations({"prioritized_actions": {}})

        assert FIRST_GUESS in last["prioritized_actions"]

    def test_drops_the_actions_of_another_contingency(self):
        svc = _service_after_first_guess(
            user_topo_VL_B_2=_entry(["LINE_OTHER"]),
            # Registered by the legacy single-step analysis: no contingency.
            disco_LEGACY=_entry(),
        )

        last = svc._with_earlier_simulations({"prioritized_actions": {}})

        assert set(last["prioritized_actions"]) == {FIRST_GUESS}

    def test_the_fresh_result_wins_and_records_the_contingency(self):
        svc = _service_after_first_guess(disco_S=_entry(CONTINGENCY, variant="OLD"))
        fresh = _entry(variant="NEW")

        last = svc._with_earlier_simulations({"prioritized_actions": {"disco_S": fresh}})

        assert last["prioritized_actions"]["disco_S"] is fresh
        assert fresh["contingency"] == CONTINGENCY

    def test_a_suggestion_of_an_earlier_run_survives_a_rerun(self):
        # Starred in the first run, the operator keeps it in the second.
        svc = _service_after_first_guess()
        svc._last_result = svc._with_earlier_simulations({"prioritized_actions": {"disco_S": _entry()}})

        last = svc._with_earlier_simulations({"prioritized_actions": {"disco_T": _entry()}})

        assert set(last["prioritized_actions"]) == {FIRST_GUESS, "disco_S", "disco_T"}

    def test_nothing_kept_joins_the_discovery_results(self):
        # The result event is built from the discovery results: a kept
        # action must not come back as a suggestion.
        svc = _service_after_first_guess()
        results = {"prioritized_actions": {"disco_S": _entry()}, "action_scores": {"x": 1}}

        last = svc._with_earlier_simulations(results)

        assert set(results["prioritized_actions"]) == {"disco_S"}
        assert last["action_scores"] == {"x": 1}

    def test_no_earlier_result(self):
        svc = RecommenderService()
        svc._last_disconnected_elements = list(CONTINGENCY)
        svc._last_result = None

        last = svc._with_earlier_simulations({"prioritized_actions": {"disco_S": _entry()}})

        assert set(last["prioritized_actions"]) == {"disco_S"}


def test_the_action_sld_renders_a_first_guess_after_the_analysis():
    """The reported symptom: the SLD ACTION sub-tab of a first guess."""
    svc = _service_after_first_guess()
    nm = MagicMock()
    svc._last_result["prioritized_actions"][FIRST_GUESS]["observation"]._network_manager = nm
    svc._last_result = svc._with_earlier_simulations({"prioritized_actions": {"disco_S": _entry()}})
    svc._sld_labels = lambda net, vl, injections: ({}, {})
    svc._safe_branch_loading = lambda net: None
    svc._snapshot_contingency_state = lambda elements: ({}, {})
    svc._diff_action_switches_vs_contingency = lambda snap, elements: {}

    module = "expert_backend.services.diagram_mixin"
    with patch(f"{module}.extract_sld_svg_and_metadata", return_value=("<svg/>", "{}")), \
         patch(f"{module}.extract_vl_switch_states", return_value={}), \
         patch(f"{module}.extract_vl_injections", return_value={}), \
         patch(f"{module}.get_network_flows", return_value={}), \
         patch(f"{module}.get_asset_flows", return_value={}), \
         patch(f"{module}.compute_deltas", return_value={"flow_deltas": {}, "reactive_flow_deltas": {}}), \
         patch(f"{module}.compute_asset_deltas", return_value={}):
        sld = svc.get_action_variant_sld(FIRST_GUESS, "VL_A")

    assert sld["svg"] == "<svg/>"
    assert sld["action_id"] == FIRST_GUESS
    nm.set_working_variant.assert_any_call("ACTION")


def test_step2_keeps_the_first_guess_out_of_its_suggestions():
    """Through ``run_analysis_step2`` itself — needs the real recommender
    package, whose registry the step-2 entry point imports."""
    pytest.importorskip("expert_op4grid_recommender.models.base")
    svc = _service_after_first_guess(user_topo_VL_B_2=_entry(["LINE_OTHER"]))
    svc._reset_model_settings()
    svc._compute_overflow_graph = False
    svc._analysis_context = {
        "lines_overloaded_names": ["L1"],
        "lines_overloaded_ids": [0],
        "lines_overloaded_ids_kept": [0],
        "lines_we_care_about": None,
    }
    svc._narrow_context_to_selected_overloads = MagicMock(side_effect=lambda ctx, *a, **k: ctx)
    svc._enrich_actions = MagicMock(side_effect=lambda actions, **kw: {aid: {} for aid in actions})
    svc._augment_combined_actions_with_target_max_rho = MagicMock()
    svc._compute_mw_start_for_scores = MagicMock(return_value={})
    recommender = MagicMock(requires_overflow_graph=False)
    recommender.name = "random"
    discovery = {
        "prioritized_actions": {"disco_S": _entry()},
        "action_scores": {},
        "lines_overloaded_names": ["L1"],
    }

    with patch("expert_backend.recommenders.registry.build_recommender", return_value=recommender), \
         patch("expert_backend.services.analysis_mixin.run_analysis_step2_discovery", return_value=discovery):
        events = list(svc.run_analysis_step2(
            selected_overloads=["L1"], all_overloads=["L1"],
            monitor_deselected=False, additional_lines_to_cut=[],
        ))

    result = next(e for e in events if e.get("type") == "result")
    assert set(result["actions"]) == {"disco_S"}
    assert FIRST_GUESS in svc._require_action(FIRST_GUESS)
    assert "disco_S" in svc._require_action("disco_S")
    with pytest.raises(ActionResultUnavailableError):
        svc._require_action("user_topo_VL_B_2")
