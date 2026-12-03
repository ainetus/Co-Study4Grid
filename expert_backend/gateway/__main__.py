# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""``python -m expert_backend.gateway`` — serve several players (HuggingFace Space).

Settings come from the environment (see :class:`GatewaySettings` and
:class:`~expert_backend.gateway.capacity.Capacity`):
``COSTUDY4GRID_WARM_WORKERS`` (1), ``COSTUDY4GRID_IDLE_TIMEOUT_S`` (300),
``COSTUDY4GRID_MAX_PLAYERS`` (0: memory decides), ``COSTUDY4GRID_MEMORY_BUDGET_MB``
(default: the container's limit), ``COSTUDY4GRID_MEMORY_HEADROOM_MB`` (1536),
``COSTUDY4GRID_PLAYER_RESERVATION_MB`` (default: from the network's size),
``COSTUDY4GRID_GATEWAY_RUN_DIR`` (worker sockets; default a fresh ``/tmp/cs4g-*``),
``COSTUDY4GRID_FRONTEND_DIST`` (the built SPA to serve).
"""
from __future__ import annotations

import argparse
import logging
import os

import uvicorn

from expert_backend.gateway.app import create_app


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Co-Study4Grid multi-player gateway.")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "7860")))
    ap.add_argument("--log-level", default="info")
    args = ap.parse_args(argv)
    logging.basicConfig(level=args.log_level.upper(), format="%(asctime)s %(name)s %(levelname)s %(message)s")
    uvicorn.run(create_app(), host=args.host, port=args.port, log_level=args.log_level)


if __name__ == "__main__":
    main()
