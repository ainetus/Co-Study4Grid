# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""Checks that a session is replayed from its log alone, screen for screen.

Each session of ``reference_sessions`` is made in the app with a real mouse
and keyboard, its screens kept; then replayed in a new browser, on another
backend, from its interaction log. The replay must leave the same log and
show the same screens, each window's, at the same times.

    python scripts/log_replay/check_replay.py              # all of them
    python scripts/log_replay/check_replay.py maps game    # some
    python scripts/log_replay/check_replay.py --again      # replay what was recorded last
    python scripts/log_replay/check_replay.py --film       # and film each replay

Needs Playwright (Chromium) and Pillow, Node to build the app, and a Python
with the backend's dependencies (``--python``, this one by default).
"""
from __future__ import annotations

import argparse
import json
import multiprocessing
import os
import shutil
import sys
import tempfile
import time
import traceback
from concurrent.futures import ProcessPoolExecutor, as_completed
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app_server import build_app
from backend import Backend
from compare import compare_logs, compare_screens
from film import Camera
from interaction_log import language_of, read_log, segments
from machine import Machine
from operator_at_work import Operator, SlowApp
from player import Player, Shots, replay
from playwright.sync_api import sync_playwright
from reference_sessions import SESSIONS

# The backends iterate over their sets in two different orders, as any two
# processes would: what depends on it shows.
RECORDED, REPLAYED = 1, 2

FILM_EVERY_MS = 250

# A Mac spaces the letters of its own font by the sizes the page has drawn
# before. This one stays put.
FONT = "Helvetica"


@dataclass
class Report:
    """How the replay of a session went."""
    name: str
    entries: int = 0
    screens: int = 0
    # Screens of which the log says nothing: a study's log starts as it loads.
    outside: int = 0
    late_ms: int = 0
    seconds: tuple[float, float] = (0, 0)
    problems: list[str] = field(default_factory=list)


def record(name: str, folder: Path, dist: Path, python: str, machine: Machine) -> list[str]:
    """Make the session, its log and its screens written in ``folder``: what went wrong."""
    session = SESSIONS[name]
    shutil.rmtree(folder, ignore_errors=True)
    (folder / "sessions").mkdir(parents=True)
    with Backend(folder / "recorded_on", python, RECORDED) as backend, \
            SlowApp(dist, backend, session.settings_in(folder / "sessions")) as app:
        op = Operator(machine, app, folder, session.address,
                      scroll_bars=session.scroll_bars, fewer_animations=session.fewer_animations)
        try:
            session.play(op)
        except Exception as error:  # noqa: BLE001 — a step that failed is what this reports
            step = next((f for f in traceback.extract_tb(error.__traceback__) if "reference_sessions" in f.filename), None)
            for window, page in op.windows().items():
                page.screenshot(path=str(folder / f"failed_{window}.png"))
            op.problems.append(f"line {step.lineno if step else '?'} of the session: {str(error).splitlines()[0]}")
        op.leave()
        return op.problems


def play(name: str, folder: Path, dist: Path, python: str, machine: Machine, film: bool) -> Report:
    """Replay the session recorded in ``folder``, and compare."""
    report = Report(name)
    # The screens of the replay, under the names of the session's; those of both that differ, side by side.
    shown, differing, scratch = folder / "shown", folder / "differing", folder / "replayed"
    for old in (shown, differing, scratch):
        shutil.rmtree(old, ignore_errors=True)
        old.mkdir()
    entries = read_log(folder)
    logged = {(entry["timestamp"], entry["type"]) for entry in entries}
    seen: dict[int, list[dict[str, Any]]] = {}
    for look in json.loads((folder / "seen.json").read_text("utf-8")):
        if tuple(look["after"]) in logged:
            seen.setdefault(look["at"], []).append(look)
        else:
            report.outside += 1
    camera = Camera(folder, segments(entries), FILM_EVERY_MS) if film else None
    filmed = camera.moments if camera else []

    def keep(player: Player, at: int, shots: Shots) -> None:
        if camera and at in camera.moments:
            camera.shoot(player, at, shots)
        for look in seen.pop(at, []):
            report.screens += 1
            what = f"{look['file']} ({look['what']})"
            if look["window"] not in shots:
                report.problems.append(f"screen {what}: no window {look['window']}")
                continue
            (shown / look["file"]).write_bytes(shots[look["window"]])
            apart = compare_screens((folder / "seen" / look["file"]).read_bytes(), shots[look["window"]], differing / look["file"])
            if not apart.none:
                report.problems.append(f"screen {what}: {apart}")

    with Backend(folder / "replayed_on", python, REPLAYED) as backend:
        for number, played in enumerate(replay(
                entries, machine, dist, backend, scratch, moments={*seen, *filmed}, keep=keep, still=frozenset(seen))):
            (folder / f"replayed_{number}.json").write_text(json.dumps(played.log, indent=1), "utf-8")
            apart = compare_logs(played.segment.entries, played.log)
            report.entries += apart.entries
            report.late_ms = max(report.late_ms, apart.late_ms)
            report.problems += apart.lines()
            report.problems += [f"{astray['type']} at {astray['at']}: {astray['problem']}" for astray in played.astray]
    if camera:
        camera.film.develop()
    report.problems += [f"screen {look['file']} never shown" for looks in seen.values() for look in looks]
    return report


def check(name: str, folder: Path, dist: Path, python: str, again: bool, film: bool) -> Report:
    """One session, made then replayed."""
    started = time.monotonic()
    with sync_playwright() as playwright:
        failed: list[str] = []
        if not again:
            machine = Machine(playwright, SESSIONS[name].language, FONT)
            failed = record(name, folder, dist, python, machine)
            machine.close()
        made = time.monotonic()
        report = Report(name, problems=failed)
        if not failed:
            machine = Machine(playwright, language_of(read_log(folder)), FONT)
            report = play(name, folder, dist, python, machine, film)
            machine.close()
    report.seconds = (made - started, time.monotonic() - made)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("sessions", nargs="*", metavar="session", help=f"among {', '.join(SESSIONS)} (all)")
    parser.add_argument("--folder", type=Path, default=Path(tempfile.gettempdir()) / "costudy4grid_replay_check",
                        help="where the recordings go (%(default)s)")
    parser.add_argument("--python", default=sys.executable, help="a Python with the backend's dependencies")
    parser.add_argument("--dist", type=Path, help="the app already built (VITE_API_BASE_URL='' VITE_EXPOSE_LOGGER=1)")
    parser.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 3) // 3), help="sessions at a time (%(default)s)")
    parser.add_argument("--again", action="store_true", help="replay the last recordings, without making them again")
    parser.add_argument("--film", action="store_true", help="a film of each replay beside its screens: session.mp4")
    args = parser.parse_args()
    unknown = set(args.sessions) - set(SESSIONS)
    if unknown:
        parser.error(f"no session {', '.join(sorted(unknown))}: there are {', '.join(SESSIONS)}")

    folder = args.folder.resolve()
    folder.mkdir(parents=True, exist_ok=True)
    dist = args.dist.resolve() if args.dist else folder / "app"
    if not args.dist:
        build_app(dist)
    failed = 0
    # Playwright wants a process of its own.
    with ProcessPoolExecutor(args.jobs, mp_context=multiprocessing.get_context("spawn")) as pool:
        checks = [pool.submit(check, name, folder / name, dist, args.python, args.again, args.film) for name in args.sessions or SESSIONS]
        for done in as_completed(checks):
            report = done.result()
            made, played = report.seconds
            print(f"{'DIFFERS' if report.problems else 'same   '}  {report.name:9} {report.entries:4} entries  "
                  f"{report.screens:3} screens  at most {report.late_ms} ms apart  "
                  f"(made in {made:.0f} s, replayed in {played:.0f} s)", flush=True)
            for problem in report.problems:
                print(f"    {problem}", flush=True)
            failed += bool(report.problems)
    if failed:
        print(f"{failed} of {len(checks)} sessions are not replayed as they were: see {folder}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
