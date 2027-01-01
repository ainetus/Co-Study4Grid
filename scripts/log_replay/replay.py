# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""Replays a session from its interaction log, and films the screen over its whole length.

    python scripts/log_replay/replay.py <log> --out <folder>

``<log>``: a saved session's folder, its ``interaction_log.json``, the log a
game exported, or a game's record on the server. The folder gets:

* ``session.mp4``, what the operator had on screen, at its real pace (its
  pictures in ``frames/``; without ffmpeg, ``frames.ffconcat`` says how long
  each stays);
* ``replayed_log.json``, the log the app made of the replay.

What did not go as the session's log says is told at the end; the exit code is
then 1. README.md says what a replay needs, and what no log tells.
"""
from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path
from typing import Any

from app_server import build_app
from backend import ROOT, Backend
from compare import compare_logs
from film import Camera
from interaction_log import Entry, files_of, language_of, other_letters, read_log, relocated, segments, versions_of
from machine import Machine
from player import replay
from playwright.sync_api import sync_playwright


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("log", type=Path, help="a session's folder, or its log")
    parser.add_argument("--out", type=Path, required=True, help="where the film and the replay's log go")
    parser.add_argument("--every", type=int, default=250, metavar="MS", help="time between two pictures (%(default)s ms)")
    parser.add_argument("--no-film", action="store_true", help="only replay, and compare the logs")
    parser.add_argument("--relocate", action="append", default=[], metavar="THERE=HERE",
                        help="where a folder of the operator's machine is on this one (as often as needed)")
    parser.add_argument("--font", help="the font of this machine to draw the app in: the operator's, when it is not this machine's own")
    parser.add_argument("--python", default=sys.executable, help="a Python with the backend's dependencies")
    parser.add_argument("--dist", type=Path, help="the app already built (VITE_API_BASE_URL='' VITE_EXPOSE_LOGGER=1)")
    args = parser.parse_args()
    if not 0 < args.every <= 1000:
        parser.error("--every: from 1 to 1000 ms")

    entries = read_log(args.log)
    parts = segments(entries)
    if not parts[0].view.get("windows"):
        parser.error("this log does not say which screen it was made on: it predates the replay")
    moves = dict(move.split("=", 1) for move in args.relocate)
    lost = [path for path in files_of(entries) if not (ROOT / relocated(path, moves)).exists()]
    if lost:
        parser.error("not on this machine, give their folder with --relocate THERE=HERE:\n  " + "\n  ".join(lost))

    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    camera = None if args.no_film else Camera(out, parts, args.every)

    problems: list[str] = []
    replayed: list[Entry] = []
    latest = 0
    with tempfile.TemporaryDirectory() as scratch, sync_playwright() as playwright:
        dist = args.dist.resolve() if args.dist else Path(scratch) / "app"
        if not args.dist:
            build_app(dist)
        machine = Machine(playwright, language_of(entries), args.font)
        with Backend(Path(scratch) / "server", args.python) as backend:
            for played in replay(entries, machine, dist, backend, Path(scratch), relocate=moves,
                                 moments=camera.moments if camera else (), keep=camera.shoot if camera else None):
                apart = compare_logs(played.segment.entries, played.log)
                latest = max(latest, apart.late_ms)
                problems += [_told(astray) for astray in played.astray] + apart.lines()
                replayed += played.log
        machine.close()

    (out / "replayed_log.json").write_text(json.dumps(replayed, indent=1), "utf-8")
    then, now = versions_of(entries), versions_of(replayed)
    if then != now:
        problems.insert(0, f"calculated with {now}, the session with {then}: its numbers may not be the same")
    if other_letters(entries, replayed):
        problems.insert(0, "drawn in another font than the session: its texts are laid out otherwise; --font names another one")
    print(f"{len(entries)} entries replayed, at most {latest} ms apart")
    if camera:
        print(f"film: {camera.film.develop() or out / 'frames.ffconcat'}")
    for problem in problems:
        print(f"  {problem}")
    return 1 if problems else 0


def _told(astray: dict[str, Any]) -> str:
    return f"{astray['type']} at {astray['at']}: {astray['problem']}"


if __name__ == "__main__":
    raise SystemExit(main())
