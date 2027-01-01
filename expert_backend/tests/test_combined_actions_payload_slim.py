# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The step-2 result must not ship full-grid per-branch arrays.

One float per line of the grid (~6–8k on the PyPSA-EUR grids) × ~100 combined
pairs = tens of MB of JSON, once the dominant chunk of the "Other (network /
streaming)" time — and nothing the frontend reads.
"""
from types import SimpleNamespace

import numpy as np

from expert_backend.services.analysis.combined_pairs import estimated_pairs
from expert_backend.services.superposition import Monitoring

N_LINES = 8000


def _state(rho):
    values, ones = np.full(N_LINES, rho), np.ones(N_LINES)
    topology = np.ones(N_LINES, dtype=int)
    return SimpleNamespace(
        rho=values, a_or=values, a_ex=values, p_or=values, p_ex=-values, q_or=0 * ones, q_ex=0 * ones,
        _limit_or=ones, _limit_ex=ones, line_x=ones, line_r=0 * ones, line_status=ones > 0, topo_vect=topology,
        line_or_bus=topology, line_ex_bus=topology, line_or_to_subid=topology, line_ex_to_subid=topology)


def test_a_pair_carries_no_value_per_line():
    names = [f"L{i}" for i in range(N_LINES)]
    cards = {
        f"load_shedding_{load}": {"observation": _state(rho), "action": SimpleNamespace(loads_p={load: 0.0})}
        for load, rho in (("A", 0.9), ("B", 0.8), ("C", 0.7))}
    monitoring = Monitoring(names, None, names, np.full(N_LINES, 0.5), [0, 1], 0.95, 0.02)

    pairs = estimated_pairs(cards, _state(1.1), monitoring)

    assert len(pairs) == 3
    for pair in pairs.values():
        assert "error" not in pair
        # One value per action, or per overload to solve
        assert max(len(value) for value in pair.values() if isinstance(value, (list, dict))) == 2
