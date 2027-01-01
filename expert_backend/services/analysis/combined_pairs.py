# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""The pairs of an analysis' suggestions, estimated with its results.

The recommender hands over pairs of its own. They are left aside for those of
``services/superposition.py``, the calculation behind every other estimate: a
pair reads the same here and once selected in the Combine Actions window.
"""
from __future__ import annotations

from itertools import combinations
from typing import Any

from expert_backend.services.superposition import (
    Monitoring,
    SimulatedState,
    estimate_combination,
    read_action,
)


def estimated_pairs(prioritized_actions: dict[str, Any], obs_start: Any, monitoring: Monitoring) -> dict[str, dict]:
    """Every pair of the actions that converge on their own, by its canonical id."""
    start = SimulatedState(obs_start)
    actions = [
        read_action(obs_start, action_id, simulated)
        for action_id, simulated in sorted(prioritized_actions.items())
        if "+" not in action_id and simulated.get("non_convergence") is None
    ]
    return {
        f"{first.action_id}+{second.action_id}": estimate_combination(start, (first, second), monitoring)
        for first, second in combinations(actions, 2)
    }
