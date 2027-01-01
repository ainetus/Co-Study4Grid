# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""Whether a replay did what the session did: the log the app made of it,
entry by entry, and the screens, pixel by pixel."""
from __future__ import annotations

import io
import json
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

from PIL import Image, ImageChops
from interaction_log import Entry, ms

# A measured time, and a rounded one, are the same to that much.
_CLOSE = 0.002
# What follows a click by itself: noted while the page reacts to it, or right after.
_BY_ITSELF = ("window_closed", "overview_shown", "overview_hidden")
# How a gesture went on, until what its entry says.
_GOING_ON = ("pressed", "held", "way", "along", "typed")
# How far apart two measures of one wait may be; and two entries that came
# together, which may have swapped places.
_MEASURED_MS = 50
_TOGETHER_MS = 20


def plain(entries: list[Entry]) -> list[dict[str, Any]]:
    """The entries without what differs from one run to the next: no date, and
    the link or the gesture several share by how far back the first of them is.
    The gesture a log starts with is not looked at: the operator may have come
    to it from another study, which asks them to confirm. Nor is what lay under
    the wheel as it scrolled: the browser scrolls first, and tells after. Nor
    how long the button stayed down: the entries' own times say it. Nor the way
    of the pointer, of a drag, of a text being typed: the replay goes through the
    places and the texts they tell, and notes them at its own pace. Nor how wide
    the machine writes: `replay.py` says when it is another font."""

    def told(entry: Entry) -> dict[str, Any]:
        details = entry["details"]
        if entry["type"] != "view_state" or "machine" not in details:
            return details
        return {**details, "machine": {**details["machine"], "letters": None}}

    firsts: dict[Any, int] = {}
    began = entries[0].get("gesture", {}).get("n") if entries else None
    out = []
    for i, entry in enumerate(entries):
        same_link = i - firsts.setdefault(entry["correlation_id"], i)
        kept: dict[str, Any] = {"type": entry["type"], "details": told(entry), "link": same_link}
        gesture = entry.get("gesture")
        if gesture and gesture["n"] != began and entry["type"] not in _BY_ITSELF:
            # Counted among the gestures' entries: an answer may come in between.
            made = sum("gesture" in earlier for earlier in entries[:i])
            kept["gesture"] = {name: value for name, value in gesture.items() if name not in _GOING_ON}
            kept["gesture"]["n"] = made - firsts.setdefault(gesture["n"], made)
            if entry["type"] == "scroll_settled" and gesture["kind"] == "scroll":
                del kept["gesture"]["on"]
        out.append(kept)
    return out


def _of_this_study(entries: list[Entry]) -> list[Entry]:
    """The entries without the graph of the study before, put away as this one opens."""
    shown = next((i for i, entry in enumerate(entries) if entry["type"] == "overview_shown"), len(entries))
    return [entry for i, entry in enumerate(entries) if entry["type"] != "overview_hidden" or i > shown]


def same(a: Any, b: Any) -> bool:
    """Equal, but for what a clock measures."""
    if isinstance(a, float) or isinstance(b, float):
        return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) <= _CLOSE
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(
            abs(value - b[key]) <= _MEASURED_MS if key == "duration_ms" else same(value, b[key]) for key, value in a.items())
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(map(same, a, b))
    return bool(a == b)


@dataclass
class LogDifferences:
    """What sets the replay's log apart from the session's."""
    missing: list[Entry] = field(default_factory=list)
    added: list[Entry] = field(default_factory=list)
    # The entry of the session, the replay's.
    changed: list[tuple[dict[str, Any], dict[str, Any]]] = field(default_factory=list)
    entries: int = 0
    # The largest gap between the two times of an entry, in ms, and that entry.
    late_ms: int = 0
    latest: Entry | None = None

    @property
    def none(self) -> bool:
        return not (self.missing or self.added or self.changed)

    def lines(self) -> list[str]:
        """Each difference in a line."""
        return [
            *(f"not in the replay: {_told(entry)}" for entry in self.missing),
            *(f"only in the replay: {_told(entry)}" for entry in self.added),
            *(f"in the session {_told(ours)}, in the replay {_told(theirs)}" for ours, theirs in self.changed),
        ]


def _told(entry: dict[str, Any]) -> str:
    kept = {name: entry[name] for name in ("timestamp", "details", "gesture", "link") if name in entry}
    return f"{entry['type']} {json.dumps(kept, ensure_ascii=False)}"[:600]


def compare_logs(session: list[Entry], replay: list[Entry]) -> LogDifferences:
    session, replay = _of_this_study(session), _of_this_study(replay)
    out = LogDifferences(entries=len(session))
    a, b = plain(session), plain(replay)

    def keys(entries: list[dict[str, Any]]) -> list[str]:
        """What tells an entry among its neighbours."""
        def key(entry: dict[str, Any]) -> str:
            details = entry["details"]
            what = [details.get(name) for name in ("request", "n", "part", "action_id", "control", "area", "window", "tab")]
            return json.dumps([entry["type"], what])
        return [key(entry) for entry in entries]

    def pair(i: int, j: int) -> None:
        gap = abs(ms(session[i]["timestamp"]) - ms(replay[j]["timestamp"]))
        if gap > out.late_ms:
            out.late_ms, out.latest = gap, session[i]
        if not same(a[i], b[j]):
            out.changed.append((a[i], b[j]))

    lone_a: list[int] = []
    lone_b: list[int] = []
    left, right = keys(a), keys(b)
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, left, right, autojunk=False).get_opcodes():
        if tag == "equal":
            for i, j in zip(range(i1, i2), range(j1, j2)):
                pair(i, j)
        else:
            lone_a += range(i1, i2)
            lone_b += range(j1, j2)
    # Two entries close in time may have swapped places.
    for i in lone_a:
        at = ms(session[i]["timestamp"])
        swapped = next((j for j in lone_b if left[i] == right[j] and abs(ms(replay[j]["timestamp"]) - at) < _TOGETHER_MS), None)
        if swapped is None:
            out.missing.append(session[i])
        else:
            lone_b.remove(swapped)
            pair(i, swapped)
    out.added = [replay[j] for j in lone_b]
    return out


@dataclass
class ScreenDifference:
    """The pixels that are not the same in two pictures of one window."""
    pixels: int = 0
    # Where they are: left, top, right, bottom.
    box: tuple[int, int, int, int] | None = None
    note: str = ""

    @property
    def none(self) -> bool:
        return not self.pixels and not self.note

    def __str__(self) -> str:
        return self.note or f"{self.pixels} pixels off, in {self.box}"


def compare_screens(session: bytes, replay: bytes, shown_in: Path | None = None) -> ScreenDifference:
    """``shown_in``: a picture of the two and of what differs, when they do."""
    a, b = (Image.open(io.BytesIO(shot)).convert("RGB") for shot in (session, replay))
    if a.size != b.size:
        return ScreenDifference(note=f"{a.size} in the session, {b.size} in the replay")
    red, green, blue = ImageChops.difference(a, b).split()
    off = ImageChops.lighter(ImageChops.lighter(red, green), blue).point([0] + [255] * 255)
    apart = ScreenDifference(off.histogram()[255], off.getbbox())
    if not apart.none and shown_in is not None:
        sheet = Image.new("RGB", (a.width * 3 + 20, a.height), "white")
        for i, picture in enumerate((a, b, off.convert("RGB"))):
            sheet.paste(picture, (i * (a.width + 10), 0))
        sheet.save(shown_in)
    return apart
