# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The state after an action simulated by a helper, or with others in one run,
solved on the server's network.

Its card reads the values that came back. Its diagrams read a variant of the
server's network: solved on the first click, it would make that click wait for a
simulation (0.3 s on the European grid, 1 s on the detailed French one).
"""
from __future__ import annotations

import logging
import math
import threading
import time
from typing import Any

logger = logging.getLogger(__name__)

# Between two variants, for the requests that wait for the network lock.
PAUSE_S = 0.05


def _shown(service: Any) -> list[Any]:
    """The observations of the actions the diagrams can be asked for, in the order
    of the feed: the lowest max loading first."""
    cards = ((service._last_result or {}).get("prioritized_actions") or {}).values()
    return [card.get("observation") for card in sorted(cards, key=lambda card: card.get("max_rho") or math.inf)]


def _in_hand(service: Any) -> tuple[Any, Any]:
    """What the operator is on: another value once an analysis or a study load
    begins, or once the N-1 state of another contingency is asked for."""
    return service._study_mutations, service._cached_obs_n1_elements


def solve_variants_in_background(service: Any) -> threading.Thread | None:
    """Solve the variants the actions of ``service._last_result`` still lack, one
    at a time: a request waits for one of them at most.

    It stops once the operator goes on to something else, which it would slow
    down. A card still on screen then has its variant solved by the first
    diagram it is asked for.
    """
    # ``has_variant``: the library's ``SolvedElsewhere``
    missing = [obs for obs in _shown(service) if getattr(obs, "has_variant", True) is False]
    if not missing:
        return None
    in_hand = _in_hand(service)

    def solve() -> None:
        for obs in missing:
            with service.network_lock():
                if _in_hand(service) != in_hand:
                    return
                # An action simulated again by hand has another state by now
                if any(obs is shown for shown in _shown(service)):
                    try:
                        obs._variant_id  # solves it
                    except Exception as e:
                        logger.warning("[helpers] variant not solved in advance: %s", e)
            time.sleep(PAUSE_S)

    thread = threading.Thread(target=solve, name="SolveVariants", daemon=True)
    thread.start()
    return thread
