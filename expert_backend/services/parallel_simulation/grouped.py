# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The actions of an analysis simulated in one run of the server, without a helper.

For the multi-player Space, where a player has neither the memory nor the
processors of the helpers: the network is handed over to the load flow once
instead of once per action (``grouped_simulations`` of the recommender). The run
stops closer to the exact solution than the simulation of one action, so a
loading can move by a tenth of a point: it is only done when asked for.
"""
from __future__ import annotations

import os
from collections.abc import Mapping

# "1" asks for it, instead of the helpers; the gateway does for its players.
ENV = "COSTUDY4GRID_GROUPED_SIMULATION"


def grouped_simulation(env: Mapping[str, str] = os.environ) -> bool:
    """Whether the actions of an analysis are to be simulated in one run."""
    return env.get(ENV, "").strip().lower() in ("1", "true", "yes", "on")
