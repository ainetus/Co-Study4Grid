# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""Plays one part of a log in a browser: each entry at its time.

An entry is a gesture to make again (its first, for a gesture that left
several), an answer of the server to let through, or what the app then did by
itself — nothing to do for that one, the replayed log says whether it did.
"""
from __future__ import annotations

import json
import time
from collections import deque
from collections.abc import Callable, Container, Iterable, Iterator
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gate import Astray, Gate
from machine import Glass, Machine
from playwright.sync_api import BrowserContext, Frame, Page
from playwright.sync_api import Error as BrowserError
from interaction_log import (
    CARRY,
    COME,
    PASS,
    POINT,
    PRESS,
    RELEASE,
    SCROLL,
    SHARED_BASE,
    SHOW,
    WRITE,
    Entry,
    Place,
    Segment,
    Step,
    changed_under,
    drawn_at,
    frame_before,
    game_config,
    iso,
    leaves_view,
    segments,
    shared_base_answer,
    steps,
    told_answer,
    with_element_ids,
    worked_until,
)

HERE = Path(__file__).parent
MAIN = "main"
VIEWER = "overflow-viewer"
TAB_WINDOW = "costudy4grid_tab_"

# The app opens, and settles, before the first entry.
LEAD_MS = 10_000
# How long the page may take to show what the server answered, or a window to open.
SHOWN_WITHIN_S = 60.0

LOAD, APPLY = "🔄 Load Study", "Apply"

# Where each view that the wheel or a drag moves is drawn — the viewer's apart.
_VIEWS = {
    "diagram_view_settled": "#{tab}-svg-container",
    "overview_view_settled": '[data-testid="overflow-geo-view"] .nad-overflow-geo-container',
    "sld_view_settled": '[data-testid="sld-overlay-body"]',
    "context_view_changed": '[data-testid="context-map"] > svg',
}

# A place the pointer has left a window for.
_OUTSIDE = (-5, -5)
# A hand does not jump from one place of its way to the next: the page hears of
# so many in all, and puts away what the pointer leaves.
_MOVES = 5

Shots = dict[str, bytes]


class Player:
    """One opening of the app, played from ``segment``."""

    def __init__(self, machine: Machine, gate: Gate, segment: Segment) -> None:
        if not segment.view.get("windows"):
            raise ValueError("this log does not say which screen it was made on: it predates the replay")
        self.segment = segment
        self._machine = machine
        self._glass = Glass()
        self._gate = gate
        # What did not go as the log says, in the order it was found.
        self.astray: list[dict[str, Any]] = []
        self.now = segment.start - LEAD_MS
        self.context: BrowserContext | None = None
        self._windows: dict[str, Page] = {}
        # Their names, from the one behind to the one in front.
        self._stack: list[str] = []
        self._made: set[int] = set()
        self._answers: dict[tuple[str, int], int] = {}
        # Where the pointer is, and whether it clicked there.
        self._pointer: tuple[str, float, float, bool] | None = None
        self._analysis_started = 0
        # The press that goes on now, and how far from the operator's it is; the
        # changes of a field made under it, among those of each press, by its entry.
        self._holding: tuple[dict[str, Any], tuple[float, float]] | None = None
        self._changes: list[int] = []
        self._changed = changed_under(segment.entries)
        # Where each drag left the floating window it took.
        self._frames = {entry["gesture"]["n"]: entry["details"] for entry in segment.entries
                        if entry["type"] == "floating_window_placed" and "to" in entry["gesture"]}
        # Each place a window took, by the entry that says it.
        self._places: dict[str, list[tuple[int, dict[str, Any]]]] = {}
        for place in segment.view["windows"]:
            self._places[place["window"]] = [(0, place)]
        for index, entry in enumerate(segment.entries):
            if entry["type"] == "window_placed":
                self._places.setdefault(entry["details"]["window"], []).append((index, entry["details"]))

    # ----- The whole of it

    def play(
        self, moments: Iterable[int] = (), keep: Callable[[int, Shots], None] | None = None, still: Container[int] = (),
    ) -> list[Entry]:
        """Replay the segment, and return the log the app made of it.
        ``keep`` gets the screen — each window's — at each of ``moments`` (ms);
        at those of ``still``, once what moves by itself no longer does."""
        waiting = deque(sorted(moments))
        frame: tuple[int, bool, bool] | None = None
        shots: Shots = {}

        def shoot_until(limit: float) -> None:
            nonlocal frame, shots
            while keep and waiting and waiting[0] < limit:
                at = waiting.popleft()
                self._go_to(at)
                # While something moves, and once more where it stops.
                moves = at not in still and self._main.evaluate("__replay.moves()")
                now = (self._main.evaluate("__replay.worked()"), at in still, moves)
                if moves or frame != now:
                    frame, shots = now, self.shots(at in still)
                keep(at, shots)

        self._open()
        script = steps(self.segment)
        for step in script:
            shoot_until(step.at)
            # Until the page has drawn it, the operator still sees the screen from before.
            drawn = step.at if step.does else drawn_at(self.segment.entries, step.index)
            unchanged: list[int] = []
            while keep and waiting and waiting[0] < drawn and waiting[0] not in still:
                unchanged.append(waiting.popleft())
            before = self.shots(False) if unchanged else {}
            if drawn > step.at:
                self._main.evaluate("at => { __replay.drawnAt = at }", drawn)
            frame = None
            try:
                self._go_to(step.at)
                self._do(step)
                self._go_to(step.at)
            except (Astray, BrowserError) as error:
                self._stray(step.entry, str(error).splitlines()[0])
            for at in unchanged if keep else ():
                keep(at, before)
        self._go_to(max(self.now, self.segment.end))
        shoot_until(float("inf"))
        return self.log()

    def close(self) -> None:
        if self.context:
            self.context.close()

    def log(self) -> list[Entry]:
        """What the app noted of the replay: the part this segment is."""
        entries = self._main.evaluate("__interactionLogger.getLog()")
        return segments([with_element_ids(entry) for entry in entries])[-1].entries if entries else []

    def shots(self, still: bool) -> Shots:
        """Each window of the app, as the operator saw it — what moves by itself ``still``, or where it was."""
        return {name: self._glass.picture(page, still) for name, page in self._windows.items() if not page.is_closed()}

    def place_of(self, window: str) -> dict[str, Any]:
        """Where a window is on the desktop now."""
        return self._main.evaluate("name => __replay.places[name]", window)

    def title_of(self, window: str) -> str:
        return self._windows[window].title()

    def stack(self) -> list[str]:
        """The windows open, from the one behind to the one in front: the last opened, or pressed in."""
        return [name for name in self._stack if not self._windows[name].is_closed()]

    def pointer(self) -> tuple[str, float, float] | None:
        """The window the pointer is in, and where."""
        if not self._pointer:
            return None
        try:
            page, x, y = self._on_page(*self._pointer[:3])
        except Astray:
            return None  # closed under it
        return next(name for name, here in self._windows.items() if here is page), x, y

    # ----- The app, as it was when the log starts

    @property
    def _main(self) -> Page:
        return self._windows[MAIN]

    def _open(self) -> None:
        view = self.segment.view
        main, machine = self._places[MAIN][0][1], view["machine"]
        given = {
            "start": self.now,
            "extended": view["other_screen"],
            "places": {name: places[0][1] for name, places in self._places.items()},
        }
        stored = {"cs4g-theme": view["theme"], "cs4g-smooth-pan-zoom": view["pan_zoom_mode"]}
        self.context = self._machine.new_context(
            viewport={"width": main["width"], "height": main["height"]}, device_scale_factor=main["pixel_ratio"],
            scroll_bars=main["scroll_bars"], user_agent=machine["browser"],
            reduced_motion="reduce" if machine["reduced_motion"] else "no-preference",
            storage_state={"cookies": [], "origins": [{
                "origin": self._gate.url,
                "localStorage": [{"name": name, "value": value} for name, value in stored.items()],
            }]},
        )
        self.context.add_init_script((HERE / "clock.js").read_text("utf-8").replace("__GIVEN__", json.dumps(given)))
        self.context.add_init_script((HERE / "hands.js").read_text("utf-8"))
        page = self.context.new_page()
        self._windows[MAIN] = page
        self._bring_forward(page)
        page.goto(self._gate.url + ("/?game=1" if self.segment.kind == "game" else "/"))
        # How long this machine takes to draw is nothing to note.
        page.evaluate("() => { __interactionLogger.onEntry = null }")
        self._go_to(self.now + 1000)
        if self.segment.kind == "game":
            return
        if view["sidebar_collapsed"]:
            self._press(MAIN, *self._place("sidebar-collapse-button"))
        self._hands(MAIN, "send", "cs4g:set-kept", {**view["kept"], "detached_tabs": view["detached_tabs"]})
        self._go_to(self.now + 1000)

    def _begin(self, step: Step) -> None:
        """The gesture the log starts with, from the page as it opens."""
        kind, entry = self.segment.kind, step.entry
        if kind == "game":
            self._gate.start()
            self._hands(MAIN, "send", "cs4g:start-game", game_config(entry["details"]))
            return
        if kind == "session":
            self._press(MAIN, *self._place("", "Reload Session"))
            self._gate.give({"request": "list-sessions", "n": 1, "ok": True}, at=step.at)
            self._go_to(self.now)
            name = next(e["details"]["session_name"] for e in self.segment.entries if e["type"] == "session_reloaded")
            at = self._place("reload-session-list", name)
        else:
            if kind == "apply":
                self._press(MAIN, *self._place("", "Settings"))
                # On the tab it was on; then, once it is drawn, as far down.
                for _ in range(2):
                    self._go_to(self.now)
                    self._hands(MAIN, "send", "cs4g:set-kept", self.segment.view["kept"])
                self._go_to(self.now)
            at = self._place("", LOAD if kind == "load" else APPLY)
        gesture = entry.get("gesture", {})
        self._gate.start()
        # Where the operator pressed it, when it is there: a study already
        # open had asked them to confirm.
        there = gesture.get("at")
        if there and self._hands(MAIN, "labelAt", *there) == self._hands(MAIN, "labelAt", *at):
            at = there
        self._press(MAIN, *at)
        if there and there != at:
            self._hands(MAIN, "unheard", True)
            self._point(MAIN, *there)
            self._hands(MAIN, "unheard", False)

    # ----- The clock

    def _go_to(self, at: int) -> None:
        """The page at ``at``, all it had to do until then done."""
        deadline = time.monotonic() + SHOWN_WITHIN_S
        while True:
            self._main.evaluate("to => __replay.advance(to)", at)
            self.now = max(self.now, at)
            if self._meet_windows() and self._gate.quiet() and all(
                self._hands(name, "framesLoaded") or self._gate.holds_viewer()
                for name, page in self._windows.items() if not page.is_closed()):
                return
            if time.monotonic() > deadline:
                raise Astray("the page is still loading")
            time.sleep(0.02)

    def _meet_windows(self) -> bool:
        """The windows the app opened since: by name, at the size they had. Whether they are all here."""
        assert self.context
        known = {id(page) for page in self._windows.values()}
        for page in self.context.pages:
            if id(page) in known or page.is_closed():
                continue
            name = page.evaluate("window.name")
            self._windows[name] = page
            self._bring_forward(page)
            place = self.place_of(name)
            if place:
                self._lay_out(page, place)
        return all(name in self._windows and not self._windows[name].is_closed()
                   for name in self._main.evaluate("__replay.openNames()"))

    def _bring_forward(self, page: Page) -> None:
        name = next(name for name, here in self._windows.items() if here is page)
        self._stack = [*(other for other in self._stack if other != name), name]

    def _lay_out(self, page: Page, place: dict[str, Any]) -> None:
        """A page as its window has it: its size, its density, its scroll bars."""
        self._glass.lay_out(page, place["width"], place["height"], place["pixel_ratio"], scroll_bars=place["scroll_bars"])

    # ----- One entry

    def _stray(self, entry: Entry, problem: str) -> None:
        self.astray.append({"at": iso(self.now), "seq": entry.get("seq"), "type": entry["type"], "problem": problem})

    def _do(self, step: Step) -> None:
        entry, details = step.entry, step.entry["details"]
        gesture = entry.get("gesture")
        if step.does:
            self._lead(step)
            return
        self._expect_windows(step.index)
        if step.index == 0:
            self._made.add((gesture or {}).get("n", -1))
            self._begin(step)
        elif entry["type"] == "server_answered":
            self._answer(step)
        elif entry["type"] in SHARED_BASE:
            self._gate.tell(SHARED_BASE[entry["type"]], shared_base_answer(entry))
        elif entry["type"] == "window_placed":
            if gesture and gesture["n"] not in self._made:
                self._make(step)
                self._go_to(self.now)
            self._place_window(details)
        elif leaves_view(entry):
            self._bring_view(entry)
        elif entry["type"] == "window_closed" and not gesture:
            self._close_window(details["window"])
        elif entry["type"] == "scroll_settled":
            self._scroll(entry)
        elif entry["type"] == "floating_window_placed":
            if not self._holding:
                self._put_frame(gesture.get("window", MAIN), details)
        elif gesture and gesture["n"] not in self._made:
            self._make(step)
        if entry["type"] == "analysis_step1_started":
            self._analysis_started = step.at

    def _lead(self, step: Step) -> None:
        """What leads to an entry."""
        entry, gesture = step.entry, step.entry["gesture"]
        window = gesture.get("window", MAIN)
        if step.does in (PRESS, RELEASE, WRITE):
            self._expect_windows(step.index)
        if step.does == PRESS:
            self._made.add(gesture["n"])
            self._hold(step)
        elif step.does == RELEASE:
            self._release()
        elif step.does == POINT:
            # Where it clicked, moving it again would bring back the title a click puts away.
            if self._pointer != (window, *gesture["at"], True):
                self._point(window, *gesture["at"])
        else:
            # What it is done on may come a little later here, or go a little earlier:
            # the entry then says whether it is there.
            with suppress(Astray):
                if step.does == COME:
                    there = (window, *gesture["at"])
                    if not self._pointer or self._pointer[:3] != there:
                        self._point(*there)
                elif step.does == SHOW:
                    self._show_view(entry)
                elif step.does == WRITE:
                    self._write(step, step.text)
                elif step.passage:
                    place, turns, aside = step.passage.place, step.passage.turns, step.passage.aside
                    if step.does == PASS:
                        self._pass(place)
                        if turns:
                            self._hands(place[0], "wheel", *place[1:], turns, aside)
                    elif step.does == CARRY:
                        self._carry(*place)
                    elif step.does == SCROLL:
                        self._hands(window, "scrollBy", entry["details"]["area"], sum(turns), aside)

    def _answer(self, step: Step) -> None:
        details = step.entry["details"]
        key = (details["request"], details["n"])
        times = next((e["details"].get("times") for e in self.segment.entries[step.index + 1:]
                      if e["type"] == "analysis_step2_completed"), None)
        measured = (times or {}).get("wall_clock_time") if details.get("part") == "result" and "run-analysis" in key[0] else None
        busy = worked_until(self.segment.entries, step.index)
        self._main.evaluate("to => __replay.worksUntil(to)", busy)
        if measured is not None:
            # The page measures its own wait, to less than a ms.
            self._main.evaluate("ms => { __replay.nudge = ms }", measured * 1000 - (busy - self._analysis_started))
        self._answers[key] = self._answers.get(key, 0) + 1
        self._gate.give(details, body=told_answer(self.segment.entries, step.index), at=step.at)
        deadline = time.monotonic() + SHOWN_WITHIN_S
        while self._hands(MAIN, "answers", *key) < self._answers[key]:
            if time.monotonic() > deadline:
                raise Astray(f"the page did not note the answer to {key[0]} #{key[1]}")
            self._main.evaluate("to => __replay.advance(to)", self.now)
        self._main.evaluate("() => { __replay.nudge = 0; __replay.worksUntil(null); }")

    # ----- The windows

    def _expect_windows(self, index: int) -> None:
        """Tell the page where the windows it may open now will be."""
        places = {}
        for name, placed in self._places.items():
            page = self._windows.get(name)
            if page is None or page.is_closed():
                later = next((place for at, place in placed if at >= index), None)
                if later:
                    places[name] = later
        self._main.evaluate("places => { Object.assign(__replay.places, places) }", places)

    def _place_window(self, place: dict[str, Any]) -> None:
        name = place["window"]
        self._main.evaluate("place => { __replay.places[place.window] = place }", place)
        page = self._windows.get(name)
        if page is None or page.is_closed():
            raise Astray(f"the window {name} is not open")
        self._lay_out(page, place)
        # Moved, nothing tells it: the app looks as the pointer comes back.
        page.evaluate("document.documentElement.dispatchEvent(new PointerEvent('pointerenter'))")

    def _close_window(self, name: str) -> None:
        """By its own close button — unless the app has just closed it."""
        if name in self._main.evaluate("__replay.openNames()"):
            self._window(name).close()

    def _window(self, name: str) -> Page:
        page = self._windows.get(name)
        if page is None or page.is_closed():
            self._meet_windows()
            page = self._windows.get(name)
        if page is None or page.is_closed():
            raise Astray(f"the window {name} is not open")
        return page

    def _viewer(self) -> tuple[str, Frame, tuple[float, float]]:
        """The hierarchical overflow viewer: its window, its frame, where it is there."""
        for name in (TAB_WINDOW + "overflow", MAIN):
            page = self._windows.get(name)
            if page is None or page.is_closed():
                continue
            for frame in page.frames[1:]:
                if "/results/" in frame.url:
                    box = frame.frame_element().bounding_box()
                    if box:
                        return name, frame, (box["x"], box["y"])
        raise Astray("the overflow viewer is not on screen")

    def _hands(self, window: str, does: str, *args: Any) -> Any:
        """What ``hands.js`` does, or reads, in a window or the viewer."""
        where = self._viewer()[1] if window == VIEWER else self._window(window)
        return where.evaluate("([does, args]) => window.__hands[does](...args)", [does, list(args)])

    # ----- The gestures

    def _place(self, name: str, label: str = "") -> tuple[float, float]:
        found = self._hands(MAIN, "placeOf", name, label)
        if not found:
            raise Astray(f"no {label or name} on screen")
        return tuple(found)

    def _on_page(self, window: str, x: float, y: float) -> tuple[Page, float, float]:
        if window != VIEWER:
            return self._window(window), x, y
        name, _, (left, top) = self._viewer()
        return self._window(name), left + x, top + y

    def _point(self, window: str, x: float, y: float) -> None:
        page, px, py = self._on_page(window, x, y)
        if self._pointer and self._pointer[:3] == (window, x, y):
            # It moved, if only there and back: at rest, again.
            page.mouse.move(px + 0.25, py)
        page.mouse.move(px, py, steps=_MOVES)
        self._pointer = (window, x, y, False)

    def _pass(self, place: Place) -> None:
        """The pointer goes there, out of the window it was in."""
        page = self._on_page(*place)[0]
        if self._pointer and self._pointer[0] != place[0]:
            with suppress(Astray):
                left = self._on_page(*self._pointer[:3])[0]
                if left is not page:
                    left.mouse.move(*_OUTSIDE)
        self._point(*place)

    def _press(self, window: str, x: float, y: float, *, count: int = 1, to: Any = None) -> None:
        page, px, py = self._on_page(window, x, y)
        self._bring_forward(page)
        page.mouse.move(px, py)
        page.mouse.down(click_count=count)
        if to:
            _, tx, ty = self._on_page(window, *to)
            page.mouse.move(tx, ty, steps=5)
        page.mouse.up(click_count=count)
        self._pointer = (window, *(to or (x, y)), True)

    def _hold(self, step: Step) -> None:
        """The button goes down: it goes up at a step of its own."""
        gesture = step.entry["gesture"]
        window, (x, y) = gesture.get("window", MAIN), gesture["at"]
        frame = self._frames.get(gesture["n"])
        if frame:
            # A floating window, from where it was: the app first lays it out by
            # its own measures, that another font changes by a px or two.
            self._put_frame(window, frame_before(frame, gesture))
        there = self._aim(step.entry, gesture)
        if there is None:
            return
        self._holding, self._changes = (gesture, (there[0] - x, there[1] - y)), self._changed.get(step.index, [])
        if self._changes:
            self._hands(window, "hold")
        page = self._on_page(window, *there)[0]
        self._bring_forward(page)
        page.mouse.down(click_count=gesture.get("count", 1))
        self._pointer = (window, *there, False)

    def _carry(self, window: str, x: float, y: float) -> None:
        """The press that goes on, as far from where it started as the operator's was there."""
        if not self._holding:
            return  # what it presses is not there: told as it went down
        by_x, by_y = self._holding[1]
        there = (window, x + by_x, y + by_y, False)
        if self._pointer != there:
            page, px, py = self._on_page(*there[:3])
            page.mouse.move(px, py)
            self._pointer = there

    def _release(self) -> None:
        """The press that went on ends, where it did."""
        if not self._holding:
            return
        gesture, changes = self._holding[0], self._changes
        window = gesture.get("window", MAIN)
        self._carry(window, *gesture.get("to", gesture["at"]))
        self._holding, self._changes = None, []
        assert self._pointer
        self._on_page(*self._pointer[:3])[0].mouse.up(click_count=gesture.get("count", 1))
        self._pointer = (*self._pointer[:3], True)
        if changes:
            self._hands(window, "released", gesture["on"])
        if gesture["n"] in self._frames:
            self._go_to(self.now)
            self._put_frame(window, self._frames[gesture["n"]])

    def _write(self, step: Step, value: str) -> None:
        """What a field reads: the browser has slid it there, under the press
        that goes on, or it is typed, picked, set."""
        gesture = step.entry["gesture"]
        window, on = gesture.get("window", MAIN), gesture["on"]
        slid = step.index in self._changes and self._hands(window, "slid", on, value)
        if not slid and not self._hands(window, "enter", on, value):
            raise Astray(f"no field {on} on screen")

    def _make(self, step: Step) -> None:
        """A gesture that no press makes."""
        gesture = step.entry["gesture"]
        self._made.add(gesture["n"])
        window, kind = gesture.get("window", MAIN), gesture["kind"]
        if kind == "key":
            self._hands(window, "focus", gesture["on"])
            self._on_page(window, 0, 0)[0].keyboard.press(gesture["key"])
        elif kind == "input":
            self._write(step, gesture["value"])
        elif kind == "hover" and "at" not in gesture:
            self._leave(window)

    def _leave(self, window: str) -> None:
        """The pointer out of a window — or of the viewer, back in the app."""
        if window != VIEWER:
            self._window(window).mouse.move(*_OUTSIDE)
        elif self._pointer:
            self._hands(window, "leave", *self._pointer[1:3])
        self._pointer = None

    def _aim(self, entry: Entry, gesture: dict[str, Any]) -> tuple[float, float] | None:
        """The pointer on what a gesture presses: where it was, or where it now is, which is told."""
        window, on, (x, y) = gesture.get("window", MAIN), gesture["on"], gesture["at"]
        label = entry["details"].get("label", "") if entry["type"] == "control_clicked" else ""
        # Some controls only show under the pointer: an action's star and cross.
        page, px, py = self._on_page(window, x, y)
        page.mouse.move(px, py)
        there = self._hands(window, "nameAt", x, y)
        if there != on or (label and self._hands(window, "labelAt", x, y) != label):
            found = self._hands(window, "placeOf", on, label)
            self._stray(entry, f"{on!r} {label!r} is not at {gesture['at']} ({there!r} is), but at {found}")
            if not found:
                return None
            x, y = found
            page.mouse.move(*self._on_page(window, x, y)[1:])
        return x, y

    def _wheel_of(self, gesture: dict[str, Any]) -> list[float] | None:
        """Where the wheel turned last, the pointer there; None when it has just
        turned here too, which the app's log then goes by."""
        window = gesture.get("window", MAIN)
        if gesture.get("kind") != "scroll" or "at" not in gesture or self._hands(window, "wheeled"):
            return None
        self._point(window, *gesture["at"])
        return gesture["at"]

    def _scroll(self, entry: Entry) -> None:
        details, gesture = entry["details"], entry.get("gesture", {})
        if not self._hands(gesture.get("window", MAIN), "scroll",
                           details["area"], details["top"], details["left"], self._wheel_of(gesture)):
            raise Astray(f"no area {details['area']} to scroll")

    def _put_frame(self, window: str, place: dict[str, Any]) -> None:
        """A window floating in the page, where the operator had it."""
        name = place["frame"]
        rect = self._hands(window, "rect", name)
        if rect is None:
            raise Astray(f"no window {name} on screen")
        moved = (place["x"] - rect["x"], place["y"] - rect["y"])
        if moved != (0, 0):
            grip = self._hands(window, "grip", name)
            if grip is None:
                raise Astray(f"{name} has no title bar in sight")
            self._press(window, *grip, to=(grip[0] + moved[0], grip[1] + moved[1]))
        if (place["width"], place["height"]) != (rect["width"], rect["height"]):
            self._hands(window, "resize", name, place["width"], place["height"])

    def _bring_view(self, entry: Entry) -> None:
        """The view the wheel or a drag left: shown as they led there, which the
        app then noted — else now."""
        if not self._hands(MAIN, "noted", entry["type"], entry["details"]):
            self._show_view(entry, self._wheel_of(entry.get("gesture", {})))

    def _show_view(self, entry: Entry, wheel: list[float] | None = None) -> None:
        """A view as the entry says it: made of the same moves, it would be up to
        half a pixel off."""
        kind, details = entry["type"], entry["details"]
        if kind == "overflow_graph_view_settled":
            self._hands(VIEWER, "setViewerView", [details[side] for side in ("x", "y", "w", "h")], wheel)
            return
        view = {name: value for name, value in details.items() if name != "tab"}
        selector = _VIEWS[kind].format(tab=details.get("tab"))
        if not self._hands(entry.get("gesture", {}).get("window", MAIN), "setView", selector, view, wheel):
            raise Astray(f"no view {selector} on screen")


@dataclass
class Played:
    """A segment of a log, replayed."""
    segment: Segment
    # The log the app made of it, and what did not go as the first one says.
    log: list[Entry]
    astray: list[dict[str, Any]]


def replay(
    entries: list[Entry], machine: Machine, dist: Path, backend: str, scratch: Path, *,
    relocate: dict[str, str] | None = None,
    moments: Iterable[int] = (), keep: Callable[[Player, int, Shots], None] | None = None, still: Container[int] = (),
) -> Iterator[Played]:
    """Replay a whole log, segment by segment: the app built in ``dist``, on
    ``backend`` (``host:port``). Sessions saved on the way go to ``scratch``.
    ``moments``, ``keep``, ``still``: as in ``Player.play``."""
    parts = segments(entries)
    times = sorted(moments)
    for part, following in zip(parts, [*parts[1:], None]):
        until = following.start if following else float("inf")
        with Gate(dist, backend, part, scratch, relocate) as gate:
            player = Player(machine, gate, part)
            try:
                log = player.play(
                    [at for at in times if part.start <= at < until],
                    (lambda at, shots, player=player: keep(player, at, shots)) if keep else None, still)
                yield Played(part, log, player.astray)
            finally:
                player.close()
