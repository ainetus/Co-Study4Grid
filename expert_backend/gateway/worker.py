# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Entry point of one player's worker: today's backend on a Unix socket.

Started by :class:`expert_backend.gateway.workers.ProcessWorker`. It makes
itself the first process the kernel's OOM killer picks (an unprivileged
process may raise its own ``oom_score_adj``), so memory pressure ends one
player's study rather than the gateway.
"""
from __future__ import annotations

import argparse
import logging

logger = logging.getLogger(__name__)

OOM_SCORE_ADJ = 500


def raise_oom_score(path: str = "/proc/self/oom_score_adj", value: int = OOM_SCORE_ADJ) -> bool:
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(str(value))
        return True
    except OSError:
        logger.info("could not set %s", path)
        return False


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="One player's Co-Study4Grid backend.")
    ap.add_argument("--uds", required=True, help="Unix socket to listen on")
    ap.add_argument("--log-level", default="warning")
    args = ap.parse_args(argv)
    raise_oom_score()
    import uvicorn

    uvicorn.run("expert_backend.main:app", uds=args.uds, log_level=args.log_level, access_log=False)


if __name__ == "__main__":
    main()
