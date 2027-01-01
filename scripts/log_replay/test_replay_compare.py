# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""What counts as the same session: its log, its screens (``compare.py``)."""
from __future__ import annotations

import io
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

from compare import compare_logs, compare_screens
from interaction_log import Entry, iso


def entry(kind: str, at: int, link: str, gesture: dict[str, Any] | None = None, **details: Any) -> Entry:
    return {"type": kind, "timestamp": iso(at), "correlation_id": link, "details": details, **({"gesture": gesture} if gesture else {})}


def press(n: int, on: str = "button") -> dict[str, Any]:
    return {"n": n, "kind": "click", "on": on, "at": [1, 2]}


def _log(ids: str, first: int) -> list[Entry]:
    """The same session, its ids and its gestures numbered in its own way."""
    return [
        entry("study_load_requested", 0, f"{ids}1", press(first)),
        entry("tab_changed", 100, f"{ids}2", press(first + 1), tab="n"),
        entry("step_started", 200, f"{ids}3", press(first + 2)),
        entry("tooltip", 210, f"{ids}4", press(first + 2)),
        entry("step_completed", 900, f"{ids}3", time=1.2345),
    ]


# ----- The logs


def test_two_runs_of_a_session_are_the_same_log() -> None:
    apart = compare_logs(_log("a", 1), _log("b", 40))
    assert apart.none and apart.entries == 5 and apart.lines() == []


def test_an_entry_missing_one_added_and_one_changed_are_told() -> None:
    session, replay = _log("a", 1), _log("b", 1)
    del replay[3]
    replay.append(entry("tab_changed", 5000, "b9", tab="action"))
    replay[1]["details"]["tab"] = "n"
    replay[3]["details"]["time"] = 2.5
    apart = compare_logs(session, replay)
    assert [e["type"] for e in apart.missing] == ["tooltip"]
    assert [e["details"]["tab"] for e in apart.added] == ["action"]
    assert [(ours["details"], theirs["details"]) for ours, theirs in apart.changed] == [({"time": 1.2345}, {"time": 2.5})]
    assert [line.split(":")[0].split(" {")[0] for line in apart.lines()] == [
        "not in the replay", "only in the replay", "in the session step_completed"]


def test_the_time_a_study_took_may_be_a_little_off() -> None:
    def committed(took: int) -> list[Entry]:
        return [entry("game_study_committed", 0, "a", duration_ms=took)]

    assert compare_logs(committed(27981), committed(27982)).none
    assert not compare_logs(committed(27981), committed(29000)).none


def test_what_the_app_does_by_itself_may_come_with_the_click_or_after() -> None:
    def shown(gesture: dict[str, Any] | None) -> list[Entry]:
        return [entry("load", 0, "a", press(1)), entry("tab_changed", 100, "b", press(2)), entry("overview_shown", 110, "c", gesture)]

    assert compare_logs(shown(press(2)), shown(None)).none


def test_a_press_lasts_as_long_as_its_entries_say() -> None:
    def clicked(**lasted: Any) -> list[Entry]:
        return [entry("load", 0, "a", press(1)), entry("tab_changed", 100, "b", {**press(2), **lasted})]

    assert compare_logs(clicked(pressed=iso(10), held=88), clicked(pressed=iso(11), held=89)).none
    # And the pointer goes its way, as what is dragged or typed, which the replay notes at its own pace.
    going_on = {"way": f"{iso(10)} 1,2 +40 3,4", "along": "+5 1,2", "typed": [[10, "a"]]}
    assert compare_logs(clicked(**going_on), clicked(way=f"{iso(10)} 1,2")).none


def test_how_wide_the_machine_writes_is_no_difference_of_the_logs() -> None:
    then, now = ({"letters": letters, "language": "fr"} for letters in (1404, 1390))
    assert compare_logs([entry("view_state", 0, "a", machine=then)], [entry("view_state", 0, "a", machine=now)]).none
    assert not compare_logs([entry("view_state", 0, "a", machine=then)], [entry("view_state", 0, "a", machine={**now, "language": "en"})]).none


def test_a_time_measured_may_be_a_little_off() -> None:
    session, replay = _log("a", 1), _log("b", 1)
    replay[4]["details"]["time"] = 1.235
    assert compare_logs(session, replay).none


def test_the_same_click_made_somewhere_else_is_not_the_same() -> None:
    session, replay = _log("a", 1), _log("b", 1)
    replay[1]["gesture"] = press(2, "another-button")
    assert len(compare_logs(session, replay).changed) == 1


def test_two_entries_of_the_same_few_ms_may_swap_places() -> None:
    session, replay = _log("a", 1), _log("b", 1)
    replay[2], replay[3] = {**replay[3], "timestamp": iso(205)}, {**replay[2], "timestamp": iso(206)}
    apart = compare_logs(session, replay)
    assert not apart.missing and not apart.added
    assert apart.late_ms == 6
    replay[2]["timestamp"] = iso(180)
    assert [e["type"] for e in compare_logs(session, replay).missing] == ["tooltip"]


def test_the_graph_of_the_study_before_is_not_of_this_one() -> None:
    leaves = entry("overview_hidden", 5, "a0")
    assert compare_logs([leaves, *_log("a", 1)], _log("b", 1)).none
    shown = [entry("overview_shown", 1000, "a8", pins=1), entry("overview_hidden", 1100, "a9")]
    assert len(compare_logs([*_log("a", 1), *shown], _log("b", 1)).missing) == 2


# ----- The screens


def _screen(draw: Any = None, size: tuple[int, int] = (200, 100)) -> bytes:
    picture = Image.new("RGB", size, "white")
    pen = ImageDraw.Draw(picture)
    pen.rectangle((20, 20, 90, 60), fill="navy")
    if draw:
        draw(pen)
    out = io.BytesIO()
    picture.save(out, "PNG")
    return out.getvalue()


def test_a_screen_is_the_same_as_itself() -> None:
    assert compare_screens(_screen(), _screen()).none


def test_a_digit_that_changed_is_seen(tmp_path: Path) -> None:
    apart = compare_screens(_screen(lambda pen: pen.text((120, 40), "8", fill="black")),
                            _screen(lambda pen: pen.text((120, 40), "3", fill="black")), tmp_path / "apart.png")
    assert not apart.none and apart.box and 119 <= apart.box[0] <= 130
    # The two and what differs, side by side.
    assert Image.open(tmp_path / "apart.png").size == (620, 100)


def test_one_pixel_off_is_a_difference() -> None:
    apart = compare_screens(_screen(), _screen(lambda pen: pen.point((100, 70), (255, 255, 254))))
    assert not apart.none and str(apart) == "1 pixels off, in (100, 70, 101, 71)"


def test_windows_of_two_sizes_are_not_compared() -> None:
    apart = compare_screens(_screen(), _screen(size=(200, 120)))
    assert not apart.none and "(200, 120) in the replay" in apart.note
