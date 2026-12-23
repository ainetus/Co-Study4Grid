# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""The voltage levels of the overflow graph, read from the network in memory.

The recommender colours and names the graph's nodes from two tables: the
nominal voltage and the name of each voltage level. It reads each one in the
network file, parsed again every time (``get_zone_voltage_levels``,
``get_zone_voltage_level_names``): 2 s of the first graph on the European
grid. It then keeps them in two module caches, per file. The app fills those
caches when it loads a study, from the network it already holds.

From 0.3.6.post1 the recommender reads the network in memory itself: delete this
module once ``recommender-pin.txt`` asks for that version.

See docs/performance/overflow-graph-step-audit-2026-12.md (G1).
"""
from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


def share_voltage_levels(network: Any, env_path: Path) -> bool:
    """Fill the recommender's voltage-level caches for ``env_path`` from ``network``.

    The tables are the ones it would read in the file. The caches are private
    to it, so nothing here may stop a study from loading: when it keeps them
    another way, it reads the file as before. Returns whether they are filled.
    """
    try:
        from expert_op4grid_recommender.graph_analysis import visualization

        caches = (visualization._zone_voltage_levels_cache, visualization._zone_voltage_level_names_cache)
        network_file = visualization._resolve_network_file(env_path)
        key = (str(network_file), os.path.getmtime(network_file))
        table = network.get_voltage_levels(attributes=["nominal_v", "name"])
        voltages = dict(zip(table.index, table["nominal_v"]))
        names = {str(vl): str(name) for vl, name in zip(table.index, table["name"])
                 if name is not None and str(name) not in ("", "nan", str(vl))}
    except Exception as e:
        logger.warning("Voltage levels not shared with the recommender, which will read the network file again: %s", e)
        return False
    for cache, content in zip(caches, (voltages, names)):
        cache.clear()  # one network at a time, as the recommender does
        cache[key] = content
    return True
