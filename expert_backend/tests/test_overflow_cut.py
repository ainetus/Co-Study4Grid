# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""The overflow analysis as an action card: the lines its graph cut,
disconnected, added to the step-2 suggestions."""
from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

from expert_backend.services.analysis.overflow_cut import (
    OVERFLOW_CUT_ORIGIN,
    add_to_suggestions,
    as_suggestion,
    ensure_disconnections,
    overflow_cut_action_id,
    overflow_cut_lines,
)
from expert_backend.services.analysis_mixin import AnalysisMixin

_OBS = SimpleNamespace(name_line=["L0", "L1", "L2", "L3"])


def _context(kept, extras=None, obs=_OBS):
    return {"lines_overloaded_ids_kept": kept, "extra_lines_to_cut_ids": extras or [],
            "obs_simu_defaut": obs, "lines_overloaded_names": ["L2", "L0"]}


class TestCutLines:
    def test_the_kept_overloads_then_the_extra_lines(self):
        assert overflow_cut_lines(_context([2, 0], [3])) == ["L2", "L0", "L3"]

    def test_a_line_cut_twice_counts_once_and_a_bad_index_none(self):
        assert overflow_cut_lines(_context([1, 1, 9, "x"], [1])) == ["L1"]

    def test_nothing_cut_in_antenna_mode_or_without_observation(self):
        assert overflow_cut_lines(_context(None, [3])) == []
        assert overflow_cut_lines(_context([1], obs=None)) == []
        assert overflow_cut_lines({}) == []


class TestActionId:
    def test_the_disconnections_sorted_as_every_combined_id(self):
        assert overflow_cut_action_id(["L2", "L0", "L2"]) == "disco_L0+disco_L2"
        assert overflow_cut_action_id(["L1"]) == "disco_L1"

    def test_none_without_a_line(self):
        assert overflow_cut_action_id([]) is None


def _build_entry(action_id, topo):
    return {"description_unitaire": f"Restored action: {action_id}", "content": {"topo": topo}}


def test_the_dictionary_gets_the_disconnections_it_lacks():
    dict_action = {"disco_L0": {"description_unitaire": "own"}}
    added = ensure_disconnections(dict_action, ["L0", "L2"], _build_entry)
    assert added == ["disco_L2"]
    assert dict_action["disco_L0"] == {"description_unitaire": "own"}
    assert dict_action["disco_L2"]["content"] == {"topo": {"lines_or_bus": {"L2": -1}, "lines_ex_bus": {"L2": -1}}}
    assert dict_action["disco_L2"]["description_unitaire"] == "Ouverture de la ligne 'L2'"


class TestAsSuggestion:
    def test_a_card_of_the_overflow_analysis_named_as_such(self):
        card = as_suggestion({
            "action_id": "disco_L0+disco_L2", "content": {"set_bus": {}}, "lines_overloaded": ["L5"],
            "description_unitaire": "[COMBINED] Ouverture de la ligne 'L0' + Ouverture de la ligne 'L2'",
            "max_rho": 1.2, "lines_overloaded_after": ["L5"],
        })
        assert card == {
            "description_unitaire": "Overflow analysis: Ouverture de la ligne 'L0' + Ouverture de la ligne 'L2'",
            "max_rho": 1.2, "lines_overloaded_after": ["L5"], "origin": OVERFLOW_CUT_ORIGIN,
        }

    def test_without_a_description(self):
        assert as_suggestion({"description_unitaire": None})["description_unitaire"] == "Overflow analysis"


def _service(**overrides):
    svc = SimpleNamespace(
        _dict_action={"disco_L2": {"description_unitaire": "own"}},
        _build_action_entry_from_topology=_build_entry,
        _last_disconnected_elements=["CONTINGENCY"],
    )

    def simulate(action_id, *args, **kwargs):
        # As the real one: the combined id lands in the action dictionary.
        svc._dict_action[action_id] = {"observation": "obs"}
        return {"action_id": action_id, "content": {}, "lines_overloaded": [],
                "description_unitaire": "[COMBINED] a + b", "max_rho": 0.9}

    svc.simulate_manual_action = MagicMock(side_effect=simulate)
    for key, value in overrides.items():
        setattr(svc, key, value)
    return svc


_CARD = {"description_unitaire": "Overflow analysis: a + b", "max_rho": 0.9, "origin": OVERFLOW_CUT_ORIGIN}


class TestSimulated:
    def test_simulated_as_a_manual_action(self):
        svc = _service()
        assert AnalysisMixin._simulate_overflow_cut(svc, _context([2, 0])) == ("disco_L0+disco_L2", _CARD)
        # On the step-1 contingency, against the operator's overloads.
        svc.simulate_manual_action.assert_called_once_with(
            "disco_L0+disco_L2", ["CONTINGENCY"], lines_overloaded=["L2", "L0"])
        # The missing disconnection is in the dictionary, the file's own is
        # kept; the combined id is not: the discovery reads that dictionary.
        assert set(svc._dict_action) == {"disco_L0", "disco_L2"}
        assert svc._dict_action["disco_L2"] == {"description_unitaire": "own"}

    def test_not_again_when_the_recommender_suggested_it(self):
        svc = _service()
        assert AnalysisMixin._simulate_overflow_cut(svc, _context([1]), {"disco_L1": {}}) == ("disco_L1", None)
        svc.simulate_manual_action.assert_not_called()

    def test_a_single_disconnection_stays_in_the_dictionary(self):
        svc = _service()
        assert AnalysisMixin._simulate_overflow_cut(svc, _context([1]))[0] == "disco_L1"
        assert "disco_L1" in svc._dict_action

    def test_no_card_without_a_cut(self):
        svc = _service()
        assert AnalysisMixin._simulate_overflow_cut(svc, _context(None)) == (None, None)
        svc.simulate_manual_action.assert_not_called()

    def test_a_failed_simulation_gives_no_card(self):
        svc = _service(simulate_manual_action=MagicMock(side_effect=RuntimeError("diverged")))
        assert AnalysisMixin._simulate_overflow_cut(svc, _context([0])) == (None, None)


class TestAmongTheSuggestions:
    def test_added_to_the_suggestions(self):
        enriched = {"other": {"max_rho": 0.5}}
        add_to_suggestions(enriched, "disco_L0+disco_L2", dict(_CARD))
        assert enriched == {"other": {"max_rho": 0.5}, "disco_L0+disco_L2": _CARD}

    def test_a_suggestion_of_the_recommender_too_stays_one_card(self):
        enriched = {"disco_L1": {"description_unitaire": "Ouverture de la ligne 'L1'", "max_rho": 1.1}}
        add_to_suggestions(enriched, "disco_L1", dict(_CARD))
        assert enriched["disco_L1"] == {"description_unitaire": "Overflow analysis: Ouverture de la ligne 'L1'",
                                        "max_rho": 1.1, "origin": OVERFLOW_CUT_ORIGIN}

    def test_nothing_without_a_card(self):
        enriched = {"other": {}}
        add_to_suggestions(enriched, None, None)
        assert enriched == {"other": {}}
