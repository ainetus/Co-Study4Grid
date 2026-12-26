# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Multi-player gateway: several Game Mode players on one deployment.

The backend (``expert_backend.main``) holds ONE study in module-level
singletons. The gateway runs one such backend per player, each in its own
process (a *worker*), and routes every request sent under
``/s/<session-id>/…`` to that player's worker. Each player therefore has
their own network, analysis, recommender settings and overflow graphs, and
one player's crash or out-of-memory kill ends only that player's study.

- :mod:`.capacity` — memory budget and the reservation a player's grid needs.
- :mod:`.workers` — start / stop a worker process, its HTTP client.
- :mod:`.pool` — seats (session → worker), warm spares, a fresh worker at
  every study load, idle eviction, memory watchdog.
- :mod:`.proxy` — streaming pass-through to a worker.
- :mod:`.prepare` — the N diagrams of the game's grids, drawn while the image is
  built.
- :mod:`.app` — the gateway's FastAPI app; ``python -m expert_backend.gateway``.

Design and measurements: ``docs/architecture/multi-player-space-design.md``.
"""
