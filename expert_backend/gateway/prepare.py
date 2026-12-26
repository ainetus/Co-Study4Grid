# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""``python -m expert_backend.gateway.prepare`` — draw the grids of the game.

The image of the Space runs it while it is built, with
``COSTUDY4GRID_KEPT_DIAGRAMS_DIR`` set: the N diagram of every grid of the game
(``game_grids.json``) is kept (:mod:`expert_backend.services.diagram.kept_diagram`)
before a player opens it. Nothing else is: the analyses are always calculated.

Each grid is opened as a player opens it, in a process of its own and by the
requests of the page: the diagram is then kept under the very settings the page
sends. One that fails, or that runs out of time, is drawn for its first player.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import tempfile
from pathlib import Path

from expert_backend.gateway.workers import ProcessWorker

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
GRIDS = Path(__file__).with_name("game_grids.json")


async def prepare(grids: list[dict[str, str]], run_dir: Path, processes: int) -> None:
    seats = asyncio.Semaphore(processes)
    settings = json.loads((PROJECT_ROOT / "config.default.json").read_text(encoding="utf-8"))

    async def one(paths: dict[str, str]) -> None:
        async with seats:
            worker = ProcessWorker(run_dir, PROJECT_ROOT)
            try:
                await worker.wait_ready()
                (await worker.client.post("/api/config", json={**settings, **paths})).raise_for_status()
                (await worker.client.get("/api/network-diagram", params={"format": "text"})).raise_for_status()
                logger.info("%s drawn", paths["network_path"])
            except Exception as e:
                logger.warning("%s not drawn: %r", paths["network_path"], e)
            finally:
                await worker.stop()

    await asyncio.gather(*map(one, grids))


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Draw the grids of the game ahead of its players.")
    ap.add_argument("--processes", type=int, default=2, help="grids drawn at once")
    ap.add_argument("--minutes", type=float, default=10, help="what is not drawn by then is left to the players")
    args = ap.parse_args(argv)
    logging.basicConfig(level="INFO", format="%(asctime)s %(message)s")
    logging.getLogger("httpx").setLevel("WARNING")
    grids = json.loads(GRIDS.read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory(prefix="cs4g-") as run_dir:
        try:
            asyncio.run(asyncio.wait_for(prepare(grids, Path(run_dir), args.processes), args.minutes * 60))
        except asyncio.TimeoutError:
            logger.warning("stopped after %g minutes", args.minutes)


if __name__ == "__main__":
    main()
