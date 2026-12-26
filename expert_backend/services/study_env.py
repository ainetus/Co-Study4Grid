# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""What the ``SimulationEnvironment`` built with the study serves beside the analysis."""
from __future__ import annotations

from typing import Any

import pypowsybl.loadflow as lf

from expert_op4grid_recommender import config


def n_state_solved_at_load(env: Any) -> str | None:
    """The variant that holds the N state, solved when ``env`` was built;
    ``None`` when the diagrams must solve their own.

    Both load flows start from the network as read, with the same parameters
    in fast mode: they end on the same state, to the last digit. In slow mode
    the environment's one stays fast.
    """
    result = getattr(env, "base_load_flow", None)
    if result is None or result.status != lf.ComponentStatus.CONVERGED:
        return None
    if not getattr(config, "PYPOWSYBL_FAST_MODE", True):
        return None
    return env.network_manager.base_variant_id
