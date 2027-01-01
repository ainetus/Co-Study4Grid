# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""Somebody at the app: a real mouse and keyboard, at the browser's own pace,
and what they had on screen — the session a replay is checked against.
"""
from __future__ import annotations

import json
import math
import time
from collections.abc import Iterator
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path
from typing import Any

from app_server import AppServer, Request
from machine import Glass, Machine
from playwright.sync_api import FrameLocator, Locator, Page

MAIN = "main"
Point = tuple[float, float]
# A place the pointer has left a window for.
OUTSIDE = (-5, -5)
# How long a hand keeps the button down.
PRESS_MS = 90

# How far the wheel must turn, and over what, to bring an element in sight;
# null once it is.
_OUT_OF_SIGHT = """el => {
    const r = el.getBoundingClientRect(), middle = r.top + r.height / 2;
    for (let area = el.parentElement; area; area = area.parentElement) {
        const scrolls = area === document.scrollingElement || /auto|scroll/.test(getComputedStyle(area).overflowY);
        if (!scrolls || area.scrollHeight <= area.clientHeight + 1) continue;
        const a = area.getBoundingClientRect();
        let top = Math.max(a.top, 0), bottom = Math.min(a.bottom, innerHeight);
        // Not under what stays in place as it scrolls: a header, the buttons of a dialog.
        for (const bar of area.querySelectorAll('*')) {
            if (bar.contains(el) || getComputedStyle(bar).position !== 'sticky') continue;
            const b = bar.getBoundingClientRect();
            if (b.top + b.height / 2 < (top + bottom) / 2) top = Math.max(top, b.bottom);
            else bottom = Math.min(bottom, b.top);
        }
        const by = middle < top + 12 ? middle - top - 60 : middle > bottom - 12 ? middle - bottom + 60 : 0;
        if (by) return { x: a.left + a.width / 2 - r.left, y: (top + bottom) / 2 - r.top, by };
    }
    return null;
}"""

# What lies over a target there, in px from its corner; '' when a click reaches it —
# through what is written over it, in a drawing.
_OVER_IT = """(el, [x, y]) => {
    const { left, top } = el.getBoundingClientRect(), there = document.elementFromPoint(left + x, top + y);
    if (el.contains(there) || (el.ownerSVGElement && there?.closest('text'))) return '';
    return there?.outerHTML.slice(0, 200) ?? 'nothing';
}"""


class SlowApp(AppServer):
    """The app as on a large grid: some answers take their time, and one may fail."""

    # In seconds; the parts of a stream, each.
    DELAYS = {
        "config": 0.5, "network-diagram": 0.9, "contingency-diagram-patch": 0.7, "contingency-diagram": 0.7,
        "run-analysis-step1": 0.4, "state-table": 0.5, "action-variant-diagram-patch": 0.4, "contingency-sld": 0.3,
        "simulate-manual-action": 0.6, "overflow-graph": 0.4, "compute-superposition": 0.5, "sld-topology-preview": 0.8,
    }
    PART_DELAY = 0.25

    def __init__(self, dist: Path, backend: str, settings: dict[str, Any]) -> None:
        self._refused: dict[str, tuple[int | None, dict[str, str]]] = {}
        super().__init__(dist, backend, settings)

    @contextmanager
    def refusing(self, request: str, status: int | None = None, **told: str) -> Iterator[None]:
        """In the block, ``request`` fails with ``status`` — or gets no answer at all."""
        self._refused[request] = status, told
        yield
        del self._refused[request]

    def serve_api(self, page: Request, request: str, content: bytes) -> None:
        time.sleep(self.DELAYS.get(request, 0.02))
        status, told = self._refused.get(request, (0, {}))
        if status is None:
            page.drop()
        elif status:
            page.answer_json(told, status)
        elif request == "pick-path":
            # The system's own dialog: somebody chooses the layout, or the folder of the sessions.
            page.answer_json({"path": self.settings["output_folder_path" if "dir" in page.path else "layout_path"]})
        elif request == "config-file-path" and page.command == "POST":
            self.config_path = json.loads(content)["path"]
            page.answer_json({"status": "success", "config_file_path": self.config_path, "config": self.settings})
        else:
            super().serve_api(page, request, content)

    def serve_viewer(self, page: Request) -> None:
        time.sleep(0.5)
        super().serve_viewer(page)

    def pause(self) -> None:
        time.sleep(self.PART_DELAY)


class Operator:
    """The hands and the eyes of a session, in every window of the app."""

    def __init__(
        self, machine: Machine, app: SlowApp, folder: Path, address: str = "", *, size: tuple[int, int] = (1440, 900),
        scroll_bars: int = 15, fewer_animations: bool = False,
    ) -> None:
        self.folder = folder
        self._scroll_bars = scroll_bars
        self._glass = Glass()
        self.app = app
        self._disks: dict[str, str] = {}
        (folder / "seen").mkdir(parents=True, exist_ok=True)
        # What was on screen, and when: {at (ms), window, what, file}, and the last entry the log had then.
        self.seen: list[dict[str, Any]] = []
        self.context = machine.new_context(
            viewport={"width": size[0], "height": size[1]}, scroll_bars=scroll_bars,
            reduced_motion="reduce" if fewer_animations else "no-preference")
        self.context.set_default_timeout(5000)
        self.page = self.context.new_page()
        # The window the pointer is in.
        self._pointed: Page | None = None
        self.problems: list[str] = []
        self.page.on("pageerror", lambda error: self.problems.append(str(error)))
        self.page.goto(app.url + address)

    def open_again(self) -> None:
        """The page refreshed: the app starts afresh, the server still has its study."""
        self.page.reload()

    # ----- What is there

    def windows(self) -> dict[str, Page]:
        return {page.evaluate("window.name") or MAIN: page for page in self.context.pages if not page.is_closed()}

    def at(self, name: str, window: str = MAIN) -> Locator:
        return self.windows()[window].locator(f'[data-testid="{name}"], [id="{name}"]').first

    def card(self, rank: int) -> Locator:
        """An action's card in the feed — where a click selects it."""
        return self.page.locator('[data-testid^="action-card-"][data-testid$="-how"]').nth(rank)

    def star(self, rank: int) -> Locator:
        return self.page.locator('[data-testid^="favorite-"]').nth(rank)

    def cross(self, rank: int) -> Locator:
        return self.page.locator('[data-testid^="reject-"]').nth(rank)

    def pin(self, rank: int = 0, *, on: str = "overflow-geo-view", simulated: bool = True) -> Locator:
        """An action pinned on a diagram, among those a click would reach."""
        kind = ":not(.nad-action-overview-pin-unsimulated)" if simulated else ".nad-action-overview-pin-unsimulated"
        pins = self.at(on).locator(f".nad-action-overview-pin{kind} .nad-action-overview-pin-body")
        return pins.nth(self._within_reach(pins)[rank])

    @staticmethod
    def _within_reach(targets: Locator) -> list[int]:
        """Those a click in their middle would reach: in sight, nothing over them."""
        found: list[int] = targets.evaluate_all("""all => all.flatMap((el, rank) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(Math.round(x + width / 2), Math.round(y + height / 2))) ? [rank] : [];
        })""")
        assert found, "none within reach"
        return found

    def line_on_a_loop(self) -> Point:
        """Where to press on a line of the overflow graph that belongs to a
        reconnection loop: off the voltage levels, whose name takes the click."""
        lines = self.at("overflow-geo-view").locator(".nad-overflow-edge__hit")
        x, y = lines.evaluate_all("""all => {
            for (const line of all) {
                const length = line.getTotalLength();
                for (const part of [0.5, 0.35, 0.65, 0.2, 0.8]) {
                    const at = line.getPointAtLength(length * part).matrixTransform(line.getScreenCTM());
                    const x = Math.round(at.x), y = Math.round(at.y);
                    const there = document.elementsFromPoint(x, y);
                    if (there[0] === line && !there.some(el => el.closest('.nad-vl-nodes, [data-vl-name], [data-vl-disk]')))
                        return [x, y];
                }
            }
            return [-1, -1];
        }""")
        assert x >= 0, "no loop within reach"
        return x, y

    def viewer(self, window: str = MAIN) -> FrameLocator:
        return self.windows()[window].frame_locator('iframe[src*="/results/"]')

    def viewer_pin(self, rank: int = 0) -> Locator:
        """An action pinned on the hierarchical graph."""
        pins = self.viewer().locator(".cs4g-pin")
        return pins.nth(self._within_reach(pins)[rank])

    def log(self) -> list[dict[str, Any]]:
        return self.page.evaluate("__interactionLogger.log")

    @contextmanager
    def until(self, kind: str, **details: Any) -> Iterator[None]:
        """What is done in the block, then its outcome: an entry of that kind in the log,
        within a minute — an analysis is long on a busy machine."""
        since = self.page.evaluate("Date.now()")
        yield
        self.page.wait_for_function(
            """([since, kind, details]) => __interactionLogger.log.some(entry => entry.type === kind
                && Date.parse(entry.timestamp) >= since
                && Object.entries(details).every(([name, value]) => entry.details[name] === value))""",
            arg=[since, kind, details], timeout=60_000)

    def disk(self, tab: str, voltage_level: str, window: str = MAIN) -> Locator:
        """A voltage level's disk on the diagram of a tab."""
        if not self._disks:
            connection = HTTPConnection(self.app.backend, timeout=60)
            connection.request("GET", "/api/network-diagram")
            metadata = json.loads(json.load(connection.getresponse())["metadata"])
            self._disks = {node["equipmentId"]: node["svgId"] for node in metadata["nodes"]}
        diagram = ".nad-overflow-geo-container" if tab == "overflow" else f"#{tab}-svg-container"
        return self.windows()[window].locator(f'{diagram} .nad-vl-nodes [id="{self._disks[voltage_level]}"]')

    def disk_in_sight(self, tab: str, rank: int = 0) -> Locator:
        """One of the disks a click would reach, on the diagram of a tab."""
        disks = self.page.locator(f"#{tab}-svg-container .nad-vl-nodes > g")
        return disks.nth(self._within_reach(disks)[rank])

    # ----- What they do

    def pause(self, seconds: float = 0.35) -> None:
        self.page.wait_for_timeout(seconds * 1000)

    def _enter(self, page: Page) -> None:
        """The pointer comes to a window, and leaves the one it was in: a browser under test has one in each."""
        if self._pointed not in (None, page) and not self._pointed.is_closed():
            self._pointed.mouse.move(*OUTSIDE)
        self._pointed = page

    def _point_of(self, target: Locator, at: Point | None, page: Page) -> Point:
        """Where to press, once it is in sight — on a whole px, as a mouse is:
        ``at`` from the target's corner, else its middle."""
        target.wait_for(state="visible")
        for _ in range(20):
            box, scroll = target.bounding_box(), target.evaluate(_OUT_OF_SIGHT)
            assert box, "nothing on screen there"
            if scroll is None:
                break
            self._go(page, (round(box["x"] + scroll["x"]), round(box["y"] + scroll["y"])))
            page.mouse.wheel(0, scroll["by"])
            self.pause(0.5)
        x, y = at or (box["width"] / 2, box["height"] / 2)
        return round(box["x"] + x), round(box["y"] + y)

    def _reach(self, target: Locator, at: Point | None, page: Page) -> Point:
        """Bring the pointer on the target, and check that it is there: some
        controls show once the pointer comes, others may be under something."""
        there = self._point_of(target, at, page)
        self._go(page, there)
        box = target.bounding_box()
        assert box, "gone as the pointer came"
        over = target.evaluate(_OVER_IT, [there[0] - box["x"], there[1] - box["y"]])
        assert not over, f"under something else: {over}"
        return there

    def _go(self, page: Page, to: Point) -> None:
        self._enter(page)
        page.mouse.move(*to, steps=6)
        page.wait_for_timeout(40)

    def click(
        self, target: str | Locator | Point, *, window: str = MAIN, count: int = 1, at: Point | None = None, travel: Point = (0, 0),
    ) -> None:
        """A click — at ``at`` from the target's corner, else in its middle; or
        at a point of the window. ``travel``: how far the hand slips meanwhile."""
        page = self.windows()[window]
        if isinstance(target, tuple):
            self._go(page, target)
        else:
            target = self._reach(self.at(target, window) if isinstance(target, str) else target, at, page)
        for press in range(1, count + 1):
            page.mouse.down(click_count=press)
            page.wait_for_timeout(PRESS_MS)
            if travel != (0, 0):
                page.mouse.move(target[0] + travel[0], target[1] + travel[1])
            page.mouse.up(click_count=press)
            if press < count:
                page.wait_for_timeout(70)
        self.pause()

    @contextmanager
    def pressing(self, target: Locator) -> Iterator[None]:
        """The button down on the target as long as the block lasts."""
        self._reach(target, None, self.page)
        self.page.mouse.down()
        yield
        self.page.wait_for_timeout(PRESS_MS)
        self.page.mouse.up()
        self.pause()

    def rest(self, target: str | Locator, *, window: str = MAIN, at: Point | None = None) -> None:
        """The pointer at rest on something: long enough to read what it says."""
        there = self.at(target, window) if isinstance(target, str) else target
        self._reach(there, at, self.windows()[window])
        self.pause(0.9)

    def pass_by(self, target: str | Locator, *, window: str = MAIN) -> None:
        """The pointer on something for a moment: what it says shows, too short to be read."""
        self._reach(self.at(target, window) if isinstance(target, str) else target, None, self.windows()[window])
        self.pause(0.15)

    def stroll(self, *places: Point, window: str = MAIN) -> None:
        """The pointer from place to place at a hand's pace, without a stop: over whatever is there."""
        page = self.windows()[window]
        self._go(page, places[0])
        for (x0, y0), (x1, y1) in zip(places, places[1:]):
            steps = math.ceil(math.dist((x0, y0), (x1, y1)) / 15)
            for step in range(1, steps + 1):
                page.mouse.move(x0 + (x1 - x0) * step / steps, y0 + (y1 - y0) * step / steps)
                page.wait_for_timeout(14)

    def type(self, target: str | Locator, text: str, *, window: str = MAIN) -> None:
        self.click(target, window=window)
        self.windows()[window].keyboard.type(text, delay=60)
        self.pause(0.6)

    def pick(self, target: str | Locator, label: str) -> None:
        """A line of a drop-down list — which the browser opens outside the page, and this one not at all."""
        there = self.at(target) if isinstance(target, str) else target
        self.click(there)
        there.select_option(label=label)
        self.pause()

    def close(self, window: str) -> None:
        """A window of the app, by its own close button."""
        self.windows()[window].close()
        self.pause(0.8)

    def press(self, key: str, *, window: str = MAIN) -> None:
        self.windows()[window].keyboard.press(key)
        self.pause()

    def drag(self, start: Point, end: Point, *, window: str = MAIN) -> None:
        start, end = ((round(x), round(y)) for x, y in (start, end))
        page = self.windows()[window]
        self._enter(page)
        mouse = page.mouse
        mouse.move(*start, steps=4)
        mouse.down()
        mouse.move(*end, steps=12)
        self.pause(0.08)
        mouse.up()
        self.pause(0.7)

    def wheel(
        self, target: str | Locator, turns: int, *, window: str = MAIN, at: Point | None = None, drift: Point = (0, 0),
    ) -> None:
        """Turns of the wheel — down the page, else up. ``drift``: how far the hand slips at each of them."""
        there = self.at(target, window) if isinstance(target, str) else target
        page = self.windows()[window]
        x, y = self._point_of(there, at, page)
        self._go(page, (x, y))
        for turn in range(abs(turns)):
            if drift != (0, 0):
                page.mouse.move(x + drift[0] * turn, y + drift[1] * turn)
            page.mouse.wheel(0, 100 if turns > 0 else -100)
            page.wait_for_timeout(45)
        self.pause(0.8)

    def resize(self, window: str, width: int, height: int) -> None:
        """A window, by its corner."""
        page = self.windows()[window]
        self._glass.lay_out(page, width, height, page.evaluate("devicePixelRatio"))
        self.pause(1.0)

    def move(self, window: str, x: int, y: int) -> None:
        """A window, by its title bar: outside its page, where the pointer goes and comes back from."""
        page = self.windows()[window]
        page.mouse.move(*OUTSIDE)
        self.pause(0.5)
        page.evaluate("""([x, y]) => Object.defineProperties(window, {
            screenX: { value: x, configurable: true }, screenY: { value: y, configurable: true } })""", [x, y])
        self._go(page, (400, 300))
        self.pause(0.8)

    def zoom(self, zoom: float) -> None:
        """The browser's zoom, from 100 %: the same window, on a page of fewer px."""
        width, height = self.page.evaluate("[innerWidth, innerHeight]")
        self._glass.lay_out(self.page, round(width / zoom), round(height / zoom), zoom,
                            scroll_bars=round(self._scroll_bars / zoom))
        self.pause(0.8)

    def carry(self, window: str, density: float, screen: tuple[int, int]) -> None:
        """A window, to a screen of another density, and of another size."""
        page = self.windows()[window]
        self._glass.lay_out(page, *page.evaluate("[innerWidth, innerHeight]"), density, screen=screen)
        self.pause(0.8)

    # ----- What they see

    def look(self, what: str) -> None:
        """Keep what every window shows, once nothing moves there."""
        deadline = time.monotonic() + 15
        before: dict[str, bytes] = {}
        while True:
            at = self.page.evaluate("Date.now()")
            shots = {name: self._glass.picture(page) for name, page in self.windows().items()}
            if shots == before:
                break
            assert time.monotonic() < deadline, f"{what}: still moving"
            before = shots
        last = self.page.evaluate("(({ timestamp, type } = {}) => [timestamp, type])(window.__interactionLogger.log.at(-1))")
        for name, shot in shots.items():
            file = f"{len(self.seen):03d}_{name}.png"
            (self.folder / "seen" / file).write_bytes(shot)
            self.seen.append({"at": at, "window": name, "what": what, "file": file, "after": last})

    def leave(self) -> list[dict[str, Any]]:
        """The end of the session: its log and what was seen, written in the folder."""
        log = self.page.evaluate("__interactionLogger.getLog()")
        (self.folder / "interaction_log.json").write_text(json.dumps(log, indent=1), "utf-8")
        (self.folder / "seen.json").write_text(json.dumps(self.seen, indent=1), "utf-8")
        self.context.close()
        return log
