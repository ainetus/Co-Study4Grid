# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""An interaction log as a replay reads it (``interaction_log.py``)."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from interaction_log import (
    CARRY,
    COME,
    PASS,
    POINT,
    PRESS,
    RELEASE,
    SCROLL,
    SHOW,
    WRITE,
    Entry,
    Passage,
    analyses,
    changed_under,
    drawn_at,
    files_of,
    frame_before,
    game_config,
    iso,
    language_of,
    last_parts,
    ms,
    other_letters,
    read_log,
    relocated,
    segments,
    shared_base_answer,
    steps,
    told_answer,
    versions_of,
    way_of,
    way_to,
    with_element_ids,
    worked_until,
    zoom_of,
)

START = ms("2026-12-31T10:00:00.000Z")
VIEW = {
    "windows": [{"window": "main", "x": 0, "y": 0, "width": 1440, "height": 900}],
    "contingency_pins": True, "sld_in_detached_window": True, "tables_beside_app": False,
}


def entry(kind: str, at: int = 0, gesture: dict[str, Any] | None = None, link: str = "", **details: Any) -> Entry:
    """An entry ``at`` ms after the log starts."""
    return {"type": kind, "timestamp": iso(START + at), "details": details, "correlation_id": link or f"{kind}{at}",
            **({"gesture": gesture} if gesture else {})}


def press(n: int, on: str = "", kind: str = "click", **more: Any) -> dict[str, Any]:
    return {"n": n, "kind": kind, "on": on, **more}


def held(down: int, for_ms: int, n: int = 1, **more: Any) -> dict[str, Any]:
    """A press that lasts: the button down ``down`` ms after the log starts."""
    return press(n, **{"at": [1, 2], "pressed": iso(START + down), "held": for_ms, **more})


def answered(request: str, n: int = 1, at: int = 0, **more: Any) -> Entry:
    return entry("server_answered", at, request=request, n=n, **{"ok": True, **more})


# ----- Reading


def test_a_time_goes_both_ways_to_the_ms() -> None:
    assert iso(ms("2026-12-31T23:59:59.007Z")) == "2026-12-31T23:59:59.007Z"


def test_elements_are_read_by_id_again() -> None:
    logged = {
        "type": "x", "ids": {"Load 1": "L.A", "LINE A": "l1", "LINE B": "l2"},
        "details": {"one": "LINE A", "pair": "LINE A + LINE B", "several": ["Load 1", "other"], "by_name": {"Load 1": 3}},
    }
    assert with_element_ids(logged) == {
        "type": "x", "details": {"one": "l1", "pair": "l1+l2", "several": ["L.A", "other"], "by_name": {"L.A": 3}}}


@pytest.mark.parametrize("content", [
    lambda log: log,
    lambda log: {"interaction_log": log, "configuration": {}},
], ids=["a log", "a session, a game"])
def test_a_log_is_read_wherever_it_was_saved(tmp_path: Path, content: Any) -> None:
    log = [entry("contingency_selected", element="A")]
    (tmp_path / "interaction_log.json").write_text(json.dumps(content(log)), "utf-8")
    assert read_log(tmp_path) == read_log(tmp_path / "interaction_log.json") == log


def test_a_file_without_a_log_says_so(tmp_path: Path) -> None:
    (tmp_path / "session.json").write_text("{}", "utf-8")
    with pytest.raises(ValueError, match="no interaction log"):
        read_log(tmp_path / "session.json")


# ----- The openings of the app


def test_a_session_loaded_again_starts_another_part() -> None:
    log = [
        entry("study_load_requested", 0, network_path="grid", config_file_path="mine.json", output_folder_path="out"),
        entry("view_state", 1, **VIEW),
        answered("config", at=500),
        entry("view_state", 9000, **{**VIEW, "tables_beside_app": True}),
        answered("load-session", at=9100),
        entry("session_reloaded", 9101, session_name="s", output_folder="there"),
    ]
    first, again = segments(log)
    assert (first.kind, again.kind) == ("load", "session")
    assert first.settings["network_path"] == "grid" and first.config_path == "mine.json"
    # The page that loads it had the settings of the study before, and its folder.
    assert again.settings["network_path"] == "grid" and again.settings["output_folder_path"] == "there"
    assert (first.settings["tables_beside_app"], again.settings["tables_beside_app"]) == (False, True)


def test_a_game_is_one_part_whatever_it_loads() -> None:
    log = [
        entry("game_session_started", studies=[]), entry("view_state", 1, **VIEW),
        entry("view_state", 5000, **VIEW), answered("load-session", at=5001),
    ]
    assert [part.kind for part in segments(log)] == ["game"]


def test_a_game_starts_with_the_config_the_app_had() -> None:
    study = {"study_id": "s9", "label": "A", "contingency": "c", "contingency_label": "C", "network_path": "n",
             "action_file_path": "a", "layout_path": None, "lines_monitoring_path": "m"}
    config = game_config({
        "session_name": "S", "player": "P", "timer_seconds": 300, "max_actions": 3, "assistance": True,
        "record_session": False, "studies": [study]})
    assert config["timerSeconds"] == 300 and config["requireFirstGuess"] is False
    assert config["studies"] == [{
        "id": "s9", "label": "A", "networkPath": "n", "actionFilePath": "a", "contingencyElementId": "c",
        "contingencyLabel": "C", "linesMonitoringPath": "m"}]


# ----- The server's answers


def test_the_parts_of_a_stream_are_counted() -> None:
    log = [answered("run-analysis-step2", part=part) for part in ("pdf", "action", "result")]
    log += [answered("run-analysis-step2", 2, part="pdf"), answered("config")]
    assert last_parts(log) == {("run-analysis-step2", 1): 2, ("run-analysis-step2", 2): 0}


def test_an_analysis_is_known_by_its_rank_the_cancelled_ones_counted() -> None:
    log = [
        entry("analysis_step2_started", link="a"), entry("analysis_step2_started", 5, link="b"),
        entry("analysis_step2_completed", 9, link="b", seed=7),
    ]
    assert analyses(log) == {2: {"seed": 7}}


def test_a_path_picked_comes_from_the_log() -> None:
    log = [answered("pick-path"), entry("path_picked", 1, path="/grid"), answered("pick-path", 2)]
    assert told_answer(log, 0) == {"path": "/grid"}
    assert told_answer(log, 2) == {"path": ""}  # closed without a choice
    assert told_answer([answered("config")], 0) is None


def test_the_settings_of_another_file_are_those_the_study_then_had() -> None:
    log = [
        entry("config_file_path_changed", path="b.json"), answered("config-file-path", at=1),
        entry("config_loaded", 9, network_path="grid", config_file_path="b.json", versions={}),
    ]
    assert told_answer(log, 1) == {"status": "success", "config_file_path": "b.json", "config": {"network_path": "grid"}}


def test_what_other_players_did_is_what_the_game_showed() -> None:
    hints = entry("game_hints_shown", levers=["x"], total_retentions=4, shown=[{"signature": "x", "count": 4}])
    assert shared_base_answer(hints)["levers"] == [{"signature": "x", "count": 4}]
    logged = entry("game_solution_logged", new_proposition=False, new_levers=[], effective=True, bonus_points=0, frequencies=[])
    assert shared_base_answer(logged)["duplicate"] is True


def test_the_page_works_on_an_answer_until_what_it_then_does_by_itself() -> None:
    log = [answered("network-diagram"), entry("game_study_ready", 80), entry("tab", 90, press(1))]
    assert worked_until(log, 0) == START + 80


@pytest.mark.parametrize("after", [
    entry("tab", 80, press(1)),                       # the operator
    answered("branches", at=80),                      # another answer
    entry("inspect_query_changed", 80, query="A"),    # a timer of the app's
    entry("overview_shown", 9000),                    # too late to come of it
], ids=lambda after: after["type"])
def test_the_page_does_not_work_until_what_comes_by_another_way(after: Entry) -> None:
    assert worked_until([answered("network-diagram"), after], 0) == START


# ----- What to do, and when


def _does(log: list[Entry]) -> list[tuple[int, str, str]]:
    segment = segments([entry("study_load_requested", -1000), *log])[0]
    return [(step.at - START, step.does, step.entry["type"]) for step in steps(segment)[1:]]


def test_the_pointer_is_there_before_its_hover_text_is_read() -> None:
    log = [entry("tab", 700, press(1)), entry("pointer_rested", 1000, press(2, kind="hover", at=[1, 2]))]
    assert _does(log) == [(400, POINT, "pointer_rested"), (700, "", "tab"), (1000, "", "pointer_rested")]


def test_a_pointer_that_left_a_window_has_no_place_to_be_brought_to() -> None:
    assert _does([entry("pointer_rested", 1000, press(2, kind="hover"))]) == [(1000, "", "pointer_rested")]


def test_the_pointer_comes_before_it_presses_once_it_is_done_elsewhere() -> None:
    first, second = entry("tab", 700, press(1, at=[1, 2])), entry("zoom", 760, press(2, at=[8, 9]))
    typed = entry("key_pressed", 1500, press(3, kind="key", key="Enter"))
    assert _does([first, second, typed]) == [
        (600, COME, "tab"), (700, "", "tab"), (700, COME, "zoom"), (760, "", "zoom"), (1500, "", "key_pressed")]


def test_a_click_lasts_as_it_did_an_answer_may_come_under_it() -> None:
    log = [answered("compute-superposition", at=450), entry("control_clicked", 493, held(400, 90))]
    assert _does(log) == [
        (300, COME, "control_clicked"), (400, PRESS, "control_clicked"), (450, "", "server_answered"),
        # Noted 3 ms after its end, nothing in between: released then.
        (493, RELEASE, "control_clicked"), (493, "", "control_clicked")]


def test_a_click_is_over_before_the_answer_that_comes_right_after() -> None:
    log = [answered("compute-superposition", at=491), entry("control_clicked", 493, held(400, 90))]
    assert _does(log)[2:] == [(490, RELEASE, "control_clicked"), (491, "", "server_answered"), (493, "", "control_clicked")]


def test_a_click_noted_as_it_starts_ends_in_its_time() -> None:
    log = [entry("tab", 401, held(400, 90)), answered("config", at=450), entry("zoom", 600, press(2))]
    assert _does(log) == [
        (300, COME, "tab"), (400, PRESS, "tab"), (401, "", "tab"), (450, "", "server_answered"), (490, RELEASE, "tab"), (600, "", "zoom")]


def test_the_pointer_rests_after_a_click_once_the_button_is_up() -> None:
    log = [entry("control_clicked", 506, held(400, 100)), entry("pointer_rested", 1100, press(2, kind="hover", at=[1, 2]))]
    assert _does(log)[2:] == [
        (506, RELEASE, "control_clicked"), (506, "", "control_clicked"), (506, POINT, "pointer_rested"), (1100, "", "pointer_rested")]


def test_the_way_of_the_pointer_is_read_place_after_place() -> None:
    way = f"{iso(START)} main:1,2 +100 3.5,4~-120,13.33/-7 +40 costudy4grid_combine:5,6~0"
    assert way_to({"window": "overflow-viewer", "way": way}) == [
        Passage(START, ("main", 1, 2)), Passage(START + 100, ("overflow-viewer", 3.5, 4), (-120, 13.33), -7),
        Passage(START + 140, ("costudy4grid_combine", 5, 6), (0,))]
    assert way_to({}) == []


def test_a_drag_is_read_from_its_press_to_its_release() -> None:
    drag = held(400, 300, kind="drag", to=[9, 0], along="+20 3,2 +100 9,0")
    there = [Passage(START + 420, ("main", 3, 2)), Passage(START + 520, ("main", 9, 0))]
    assert way_of(drag) == there
    # Released a little further, with no move to tell it.
    assert way_of({**drag, "to": [10, 0]}) == [*there, Passage(START + 700, ("main", 10, 0))]
    assert way_of(held(400, 300, to=[2, 2])) == []


def test_the_pointer_goes_its_way_before_it_presses() -> None:
    way = f"{iso(START + 300)} 5,5 +360 1,2"
    log = [entry("tab", 193, held(100, 90)), entry("zoom", 793, held(700, 90, n=2, way=way))]
    assert _does(log)[4:] == [
        (300, PASS, "zoom"), (660, PASS, "zoom"), (660, COME, "zoom"), (700, PRESS, "zoom"), (793, RELEASE, "zoom"), (793, "", "zoom")]


def test_the_pointer_does_not_go_while_the_button_is_down() -> None:
    # The click is noted 3 ms after its end; the drag, made at once, as it ends.
    log = [entry("tab", 193, held(100, 90)), entry("zoom", 500, press(2, at=[3, 4], way=f"{iso(START + 191)} 5,5"))]
    assert _does(log)[2:5] == [(193, RELEASE, "tab"), (193, "", "tab"), (193, PASS, "zoom")]


def test_a_drag_goes_where_it_went_until_it_ends() -> None:
    drag = held(400, 300, kind="drag", to=[9, 0], along="+20 3,2 +100 9,0")
    assert _does([entry("pointer_dragged", 700, drag)]) == [
        (300, COME, "pointer_dragged"), (400, PRESS, "pointer_dragged"), (420, CARRY, "pointer_dragged"),
        (520, CARRY, "pointer_dragged"), (700, RELEASE, "pointer_dragged"), (700, "", "pointer_dragged")]


def test_what_an_entry_changed_shows_once_the_page_has_drawn_it() -> None:
    log = [answered("contingency-diagram", at=100), entry("overview_shown", 104), entry("zoom", 300, press(1))]
    log[0]["drawn_ms"], log[1]["drawn_ms"] = 320, 316
    assert [drawn_at(log, index) - START for index in range(3)] == [420, 420, 300]
    # A log that does not say so: at the next thing the app did by itself.
    assert drawn_at([answered("contingency-diagram", at=100), entry("overview_shown", 104)], 0) == START + 104


def test_a_view_dragged_is_shown_as_it_was_with_the_last_move() -> None:
    drag = held(400, 300, kind="drag", to=[9, 0], along="+20 3,2 +100 9,0")
    # Noted at the release; or as of the last move, were the button still down.
    for view, at in (("diagram_view_settled", 702), ("sld_view_settled", 521)):
        does = _does([entry(view, at, drag)])
        assert [(at, step) for at, step, _ in does if step][-3:] == [(520, CARRY), (520, SHOW), (702 if at == 702 else 700, RELEASE)]


def test_a_drag_that_pauses_shows_each_view_it_stops_at() -> None:
    drag = held(400, 900, kind="drag", to=[9, 0], along="+20 3,2 +700 9,0")
    log = [entry("sld_view_settled", 421, drag), entry("sld_view_settled", 1121, drag), entry("pointer_rested", 2000, press(2, kind="hover"))]
    assert _does(log)[1:-1] == [
        (400, PRESS, "sld_view_settled"), (420, CARRY, "sld_view_settled"), (420, SHOW, "sld_view_settled"), (421, "", "sld_view_settled"),
        (1120, CARRY, "sld_view_settled"), (1120, SHOW, "sld_view_settled"), (1121, "", "sld_view_settled"), (1300, RELEASE, "sld_view_settled")]


def test_the_turns_of_the_wheel_lead_to_the_view_it_leaves() -> None:
    wheel = press(1, kind="scroll", at=[1, 2], way=f"{iso(START + 50)} 9,9 +50 1,2~-100")
    after = press(2, at=[5, 5], way=f"{iso(START + 200)} 1,2~-100,-100 +60 1,2~-100 +500 5,5")
    log = [entry("diagram_view_settled", 520, wheel, tab="n"), entry("zoom", 900, after)]
    assert _does(log) == [
        (50, PASS, "diagram_view_settled"), (100, PASS, "diagram_view_settled"), (200, PASS, "zoom"), (260, PASS, "zoom"),
        (260, SHOW, "diagram_view_settled"), (520, "", "diagram_view_settled"),
        (760, PASS, "zoom"), (800, COME, "zoom"), (900, "", "zoom")]


def test_an_area_scrolls_turn_after_turn_to_where_the_last_one_led() -> None:
    wheel = press(1, kind="scroll", at=[1, 2], way=f"{iso(START + 40)} 1,2~90 +60 1,2~100")
    after = press(2, at=[5, 5], way=f"{iso(START + 200)} 1,2~100,50/3 +60 other:1,2~70 +20 1,2~100 +500 5,5")
    log = [entry("scroll_settled", 290, wheel, area="feed", top=300, left=0), entry("zoom", 900, after)]
    # Neither those of another window, nor those before this gesture.
    segment = segments([entry("study_load_requested", -1000), *log])[0]
    scrolls = [(step.at - START, sum(step.passage.turns), step.passage.aside) for step in steps(segment) if step.does == SCROLL and step.passage]
    assert scrolls == [(100, 100, 0), (200, 150, 3)]


def test_each_area_one_gesture_scrolls_has_its_own_turns() -> None:
    wheel = press(1, kind="scroll", at=[1, 2], way=f"{iso(START + 100)} 1,2~100")
    after = press(2, at=[5, 5], way=f"{iso(START + 200)} 1,2~100 +100 1,2~100 +100 1,2~100")
    log = [entry("scroll_settled", 201, wheel, area="list"), entry("scroll_settled", 401, wheel, area="page"), entry("zoom", 900, after)]
    segment = segments([entry("study_load_requested", -1000), *log])[0]
    assert [(step.at - START, step.entry["details"]["area"]) for step in steps(segment) if step.does == SCROLL] == [(100, "list"), (300, "page")]


def test_a_scroll_by_a_key_has_no_turn() -> None:
    log = [entry("zoom", 50, press(1, way=f"{iso(START)} 1,2~100")), entry("scroll_settled", 100, press(2, kind="scroll"), area="feed")]
    assert SCROLL not in [does for _, does, _ in _does(log)]


def test_a_text_is_typed_letter_after_letter() -> None:
    typed = press(1, "search", "input", value="abc", typed=[[300, "a"], [120, "ab"]])
    log = [answered("branches", at=250), entry("inspect_query_changed", 500, typed)]
    segment = segments([entry("study_load_requested", -1000), *log])[0]
    assert [(step.at - START, step.does, step.text) for step in steps(segment)[1:]] == [
        (200, WRITE, "a"), (250, "", ""), (380, WRITE, "ab"), (500, "", "")]


def test_a_slider_is_held_while_its_values_change() -> None:
    log = [
        entry("range", 100, press(2, "kv", "input", value="1")), entry("range", 200, press(3, "kv", "input", value="2")),
        entry("pointer_dragged", 300, held(80, 215, on="kv", kind="drag", to=[9, 0], along="+20 3,2 +150 9,0")),
    ]
    assert changed_under(log) == {2: [0, 1]}
    # The browser slides it before the log says so.
    assert _does(log)[1:] == [
        (80, PRESS, "pointer_dragged"), (100, CARRY, "pointer_dragged"), (100, "", "range"), (200, "", "range"),
        (250, CARRY, "pointer_dragged"), (300, RELEASE, "pointer_dragged"), (300, "", "pointer_dragged")]


def test_a_field_typed_in_after_a_click_is_not_changed_under_it() -> None:
    log = [entry("control_clicked", 100, press(1, "name")), entry("input_changed", 200, press(2, "name", "input", value="a"))]
    assert changed_under(log) == {}


def test_the_action_named_by_the_clock_is_made_at_the_ms_of_its_name() -> None:
    log = [entry("sld_topology_simulated", 502, press(1), action_id=f"user_topo_A_{START + 500}")]
    assert _does(log) == [(500, "", "sld_topology_simulated")]


def test_a_floating_window_was_where_the_drag_took_it_from() -> None:
    place = {"frame": "table", "x": 300, "y": 200, "width": 500, "height": 400}
    by_its_title = {"at": [340, 110], "to": [440, 210]}
    assert frame_before(place, by_its_title) == {**place, "x": 200, "y": 100}
    by_its_corner = {"at": [895, 695], "to": [795, 595]}
    assert frame_before(place, by_its_corner) == {**place, "width": 600, "height": 500}


# ----- The machine it was made on


def test_the_files_of_a_game_are_those_of_its_studies_too() -> None:
    log = [
        entry("game_session_started", studies=[{"network_path": "/grids/b.xiidm", "action_file_path": "/grids/b.json"}]),
        entry("config_loaded", network_path="/grids/a.xiidm", layout_path=None, lines_monitoring_path=""),
    ]
    assert files_of(log) == ["/grids/a.xiidm", "/grids/b.json", "/grids/b.xiidm"]


def test_a_file_is_found_where_its_folder_now_is() -> None:
    moves = {"/home/operator/grids": "/data"}
    assert relocated("/home/operator/grids/a.xiidm", moves) == "/data/a.xiidm"
    assert relocated("data/a.xiidm", moves) == "data/a.xiidm"


def test_the_versions_the_server_calculated_with() -> None:
    assert versions_of([entry("tab"), entry("config_loaded", versions={"pypowsybl": "1.18.0"})]) == {"pypowsybl": "1.18.0"}
    assert versions_of([entry("config_loaded")]) == {}


@pytest.mark.parametrize(("then", "now", "other"), [(1404, 1404, False), (1404, 1407, False), (1404, 1520, True), (None, 1520, False)])
def test_another_font_writes_another_width(then: int | None, now: int, other: bool) -> None:
    session = [entry("view_state", **({"machine": {"letters": then}} if then else {}))]
    assert other_letters(session, [entry("view_state", machine={"letters": now})]) is other


def test_the_language_of_the_browser() -> None:
    assert language_of([entry("load"), entry("view_state", machine={"language": "fr-FR"})]) == "fr-FR"
    assert language_of([entry("load")]) == "en-US"


# The page, what the frame adds to it, its pixels in a px; how far it was zoomed.
@pytest.mark.parametrize(("page", "frame", "pixel_ratio", "zoom"), [
    ((1512, 813), (0, 87), 2, 1),
    ((1210, 650), (302, 250), 2.5, 1.25),
    ((1374, 739), (138, 161), 2.2, 1.1),
    ((1680, 903), (-168, -3), 1.8, 0.9),
    # Windows: a screen at 125 %, a window with borders, a small one.
    ((1536, 730), (0, 94), 1.25, 1),
    ((984, 660), (16, 40), 1, 1),
    ((140, 200), (16, 40), 1, 1),
    # Edge, its tabs at the side: the frame is wide, the page is not enlarged.
    ((1200, 813), (300, 87), 1.25, 1),
    # The whole screen; a density no screen has.
    ((1512, 982), (0, 0), 2, 1),
    ((1000, 700), (0, 30), 1.37, 1),
])
def test_how_far_the_browser_was_zoomed(page: tuple[int, int], frame: tuple[int, int], pixel_ratio: float, zoom: float) -> None:
    place = {"width": page[0], "height": page[1], "frame_width": frame[0], "frame_height": frame[1], "pixel_ratio": pixel_ratio}
    assert zoom_of(place) == zoom
