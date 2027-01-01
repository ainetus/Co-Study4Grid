# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid, a Power Grid Study tool.

"""An estimate is judged by the lines a simulation is judged by.

1. Lines without permanent thermal limits (branches_with_limits) are excluded
   from both estimation and simulation max_rho.
2. N-1 overloaded lines (lines_overloaded_ids) are force-included in both, even
   if they are pre-existing N-state overloads.
3. Without an analysis, the overloaded lines are those of the N-1 state that are
   in lines_we_care_about AND branches_with_limits.
4. The overloads of the analysis take priority over that recomputation.
"""
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import pytest

from expert_backend.services.recommender_service import RecommenderService
from expert_backend.services.superposition import UnitAction
from expert_op4grid_recommender import config

CONTINGENCY = ["CONTINGENCY"]


def state(name_line, rho):
    """A state whose currents are its loadings, all in phase: with the
    coefficients ``betas`` the loadings are |(1 - Σβ)·rho(N-1) + Σ βᵢ·rhoᵢ|."""
    rho = np.array(rho, dtype=float)
    zero, one = np.zeros_like(rho), np.ones_like(rho)
    return SimpleNamespace(
        name_line=np.array(name_line), rho=rho, line_status=rho >= 0, line_x=one, line_r=zero,
        a_or=rho, a_ex=rho, p_or=rho, p_ex=-rho, q_or=zero, q_ex=zero, _limit_or=one, _limit_ex=one)


def estimate(name_line, n, n_1, after, betas=(0.5, 0.5), limits=None, care=None, context=None):
    """The estimate of two actions whose loadings alone are ``after``."""
    config.MONITORING_FACTOR_THERMAL_LIMITS = 0.95
    config.PRE_EXISTING_OVERLOAD_WORSENING_THRESHOLD = 0.02
    service = RecommenderService()
    service._ensure_contingency_state_ready = MagicMock()
    service._get_monitoring_parameters = MagicMock(return_value=(care or list(name_line), set(limits or name_line)))
    service._analysis_context = {"obs": state(name_line, n), "obs_simu_defaut": state(name_line, n_1), **(context or {})}
    service._last_result = {"prioritized_actions": {
        action_id: {"observation": state(name_line, rho), "contingency": CONTINGENCY}
        for action_id, rho in zip(("act1", "act2"), after)}}
    with patch("expert_backend.services.superposition.superposition_betas", return_value={"betas": list(betas)}), \
         patch("expert_backend.services.simulation_mixin.read_action",
               side_effect=lambda _, action_id, simulated: UnitAction(simulated["observation"], action_id)):
        return service.compute_superposition(["act1", "act2"], CONTINGENCY)


class TestLinesWithoutALimit:
    """Lines NOT in branches_with_limits never appear as max_rho_line."""

    def test_never_the_highest_loading(self):
        """Regression: CIVAUY712 had no permanent thermal limit, was
        force-included through the overloaded lines, and showed 441 %."""
        told = estimate(["CANTEY761", "CIVAUY712", "BIESL61PRAGN"], n=[0.50, 0.40, 0.74], n_1=[1.10, 0.98, 0.86],
                        after=([0.90, 0.95, 0.85], [0.88, 0.90, 0.80]), limits=["CANTEY761", "BIESL61PRAGN"])
        assert told["max_rho_line"] == "CANTEY761"

    def test_never_an_overload_to_solve(self):
        told = estimate(["LINE_A", "LINE_B", "LINE_C"], n=[0.30, 0.30, 0.30], n_1=[0.50, 1.20, 1.05],
                        after=([0.45, 0.90, 0.80], [0.45, 0.85, 0.80]), limits=["LINE_A", "LINE_C"])
        assert told["max_rho_line"] == told["target_max_rho_line"] == "LINE_C"
        assert len(told["rho_after"]) == 1


class TestOverloadsToSolve:
    """Always watched, even those already there in N."""

    def test_watched_even_when_already_there_in_n(self):
        told = estimate(["OVERLOADED", "NORMAL"], n=[1.05, 0.40], n_1=[1.10, 0.50],
                        after=([1.05, 0.45], [1.05, 0.40]), context={"lines_overloaded": ["OVERLOADED"]})
        assert told["max_rho_line"] == "OVERLOADED"

    @pytest.mark.parametrize("key", ["lines_overloaded_names", "lines_overloaded"])
    def test_those_of_the_analysis_come_first(self, key):
        """Of an analysis (``lines_overloaded_names``) or of a reloaded session
        (``lines_overloaded``), rather than every line above its limit."""
        told = estimate(["SELECTED", "NOT_SELECTED"], n=[0.30, 0.30], n_1=[1.05, 1.08],
                        after=([0.80, 0.85], [0.75, 0.80]), context={key: ["SELECTED"]})
        assert told["target_max_rho_line"] == "SELECTED"
        assert told["rho_before"] == [pytest.approx(1.05 * 0.95)]

    def test_the_effect_on_them_is_told_beside_the_highest_loading(self):
        """Regression for "Estimated Max Loading: 81.9% on LOUHAL31PYMON": the
        highest loading may be on a line the actions were not chosen for."""
        told = estimate(["OVERLOAD_TARGET", "FARLINE"], n=[0.3, 0.3], n_1=[0.4, 0.5],
                        after=([0.3, 0.6], [0.3, 0.55]), betas=(1.5, 0.5), context={"lines_overloaded_names": ["OVERLOAD_TARGET"]})
        # OVERLOAD_TARGET: |-0.4 + 1.5·0.3 + 0.5·0.3| ; FARLINE: |-0.5 + 1.5·0.6 + 0.5·0.55|
        assert (told["target_max_rho_line"], told["target_max_rho"]) == ("OVERLOAD_TARGET", pytest.approx(0.20 * 0.95))
        assert (told["max_rho_line"], told["max_rho"]) == ("FARLINE", pytest.approx(0.675 * 0.95))

    def test_a_reduction_is_that_of_all_of_them(self):
        def reduction(after):
            return estimate(["A", "B"], n=[0.5, 0.5], n_1=[1.1, 1.1], after=(after, after),
                            context={"lines_overloaded_names": ["A", "B"]})["is_rho_reduction"]
        assert reduction([0.8, 0.9]) is True
        assert reduction([0.8, 1.1]) is False


class TestOverloadsAlreadyThereInN:
    """Left out while the actions leave them as they were in N (±2 %): then they
    are another issue than the one studied. ``rho`` is over the monitored limit:
    an overload is 1.0 or more."""

    @pytest.mark.parametrize("n, after, highest", [
        pytest.param(1.05, 1.05, "OTHER", id="as in N"),
        pytest.param(1.05, 1.30, "PRE_EXISTING", id="worse"),
        pytest.param(1.05, 0.80, "PRE_EXISTING", id="better"),
        # Regression: a line at 91 % in N, no overload, was hidden when it did not get worse
        pytest.param(0.91, 0.90, "PRE_EXISTING", id="no overload in N"),
    ])
    def test_left_out_only_while_they_do_not_move(self, n, after, highest):
        told = estimate(["PRE_EXISTING", "OTHER"], n=[n, 0.40], n_1=[n, 0.70],
                        after=([after, 0.65], [after, 0.60]), context={"lines_overloaded_names": []})
        assert told["max_rho_line"] == highest


def test_every_watched_line_can_be_the_highest():
    """Not only the overloads to solve: the actions may load another line."""
    told = estimate(["LINE_A", "LINE_B", "LINE_C"], n=[0.40, 0.30, 0.20], n_1=[1.05, 0.80, 0.70],
                    after=([0.60, 0.95, 0.50], [0.55, 0.90, 0.45]), betas=(1.0, 1.0), context={"lines_overloaded": ["LINE_A"]})
    # LINE_A |-1.05 + 0.60 + 0.55|, LINE_B |-0.80 + 0.95 + 0.90|, LINE_C |-0.70 + 0.50 + 0.45|
    assert (told["max_rho_line"], told["max_rho"]) == ("LINE_B", pytest.approx(1.05 * 0.95))


def test_a_line_not_monitored_is_never_the_highest():
    told = estimate(["CHOSEN", "NOT_CHOSEN"], n=[0.3, 0.3], n_1=[1.1, 0.5],
                    after=([0.7, 0.99], [0.7, 0.99]), care=["CHOSEN"])
    assert told["max_rho_line"] == "CHOSEN"
