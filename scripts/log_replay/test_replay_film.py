# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The operator's desktop on film (``film.py``)."""
from __future__ import annotations

import io
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

from film import Camera, Film, Window, desktop_of
from interaction_log import Segment, iso

_ON_SCREEN = {"frame_width": 0, "frame_height": 20, "pixel_ratio": 1}
MAIN = {"window": "main", "x": 100, "y": 50, "width": 400, "height": 300, **_ON_SCREEN}
TABLE = {"window": "table", "x": 300, "y": 100, "width": 400, "height": 200, **_ON_SCREEN}


def _part(start: int, end: int, windows: list[dict[str, Any]], *placed: dict[str, Any]) -> Segment:
    entries = [{"type": "study_load_requested", "timestamp": iso(start), "details": {}},
               *({"type": "window_placed", "timestamp": iso(start), "details": place} for place in placed),
               {"type": "tab_changed", "timestamp": iso(end), "details": {}}]
    return Segment("load", entries, {}, view={"windows": windows})


def _page(colour: str, width: int, height: int) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (width, height), colour).save(out, "PNG")
    return out.getvalue()


def _window(place: dict[str, Any], colour: str) -> Window:
    return Window.at(place, _page(colour, place["width"], place["height"]))


def test_the_desktop_holds_every_place_a_window_took() -> None:
    assert desktop_of([_part(0, 9, [MAIN], TABLE)]) == ((100, 50, 700, 370), 1)


def test_the_densest_screen_sets_the_pixels_of_the_film() -> None:
    assert desktop_of([_part(0, 9, [MAIN], {**TABLE, "pixel_ratio": 2})])[1] == 2
    # Zoomed in, on the same screen: no denser.
    zoomed = {**MAIN, "width": 320, "height": 240, "frame_width": 80, "frame_height": 80, "pixel_ratio": 1.25}
    assert desktop_of([_part(0, 9, [MAIN], zoomed)]) == ((100, 50, 500, 370), 1)


def test_a_page_the_browser_enlarges_fills_its_window(tmp_path: Path) -> None:
    zoomed = {**MAIN, "width": 320, "height": 240, "frame_width": 80, "frame_height": 80, "pixel_ratio": 1.25}
    film = Film(tmp_path, (100, 50, 500, 370), 1)
    window = _window(zoomed, "red")
    assert (window.bar, window.width, window.height, window.zoom) == (20, 400, 300, 1.25)
    film.shoot([window], (window, 80, 40), 1)
    picture = Image.open(tmp_path / "frames" / film.shown[0][0]).convert("RGB")
    assert picture.getpixel((390, 310)) == (255, 0, 0)
    # 80, 40 in the page: 100, 50 under the title, on the desktop.
    assert picture.getpixel((102, 76)) == (0, 0, 0)


def test_a_log_that_says_no_window_cannot_be_filmed() -> None:
    with pytest.raises(ValueError, match="where the windows were"):
        desktop_of([_part(0, 9, [])])


def test_the_window_worked_in_covers_the_others_and_the_pointer_all_of_them(tmp_path: Path) -> None:
    film = Film(tmp_path, (100, 50, 700, 370), 1)
    main, table = _window(MAIN, "red"), _window(TABLE, "blue")
    film.shoot([main, table], (table, 10, 50), 1)
    film.shoot([table, main], None, 1)
    table_front, main_front = (Image.open(tmp_path / "frames" / file).convert("RGB") for file, _ in film.shown)
    # 350, 150 in the page of the main window, under the table's: 250, 100 on the desktop, and the title bar.
    assert table_front.getpixel((250, 130)) == (0, 0, 255) and main_front.getpixel((250, 130)) == (255, 0, 0)
    # The tip of the arrow, in the table's page: x 300 + 10, y 100 + 20 + 50 on the desktop.
    assert table_front.getpixel((212, 126)) == (0, 0, 0)
    assert table_front.size == (600, 320)


def test_a_screen_that_does_not_change_is_one_picture(tmp_path: Path) -> None:
    film = Film(tmp_path, (100, 50, 500, 370), 1)
    for _ in range(4):
        film.shoot([_window(MAIN, "red")], None, 0.25)
    film.shoot([_window(MAIN, "green")], None, 0.5)
    assert film.shown == [("00000.png", 1.0), ("00001.png", 0.5)]
    assert film.script().splitlines() == [
        "ffconcat version 1.0", "file frames/00000.png", "duration 1.000", "file frames/00001.png", "duration 0.500",
        "file frames/00001.png"]


def test_without_ffmpeg_the_pictures_and_their_times_are_left(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    film = Film(tmp_path, (100, 50, 500, 370), 1)
    film.shoot([_window(MAIN, "red")], None, 1)
    monkeypatch.setattr("film.shutil.which", lambda _: None)
    assert film.develop() is None
    assert (tmp_path / "frames.ffconcat").is_file()


class _Player:
    """What a camera asks of a replay."""

    def stack(self) -> list[str]:
        return ["main", "table"]

    def place_of(self, name: str) -> dict[str, Any]:
        return {"main": MAIN, "table": TABLE}[name]

    def title_of(self, name: str) -> str:
        return name.title()

    def pointer(self) -> tuple[str, float, float]:
        return "table", 1, 2


def test_a_camera_films_each_part_at_its_pace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    camera = Camera(tmp_path, [_part(0, 600, [MAIN, TABLE]), _part(60_000, 60_100, [MAIN])], 250)
    assert camera.moments == [0, 250, 500, 600, 60_000, 60_100]
    seen = []
    monkeypatch.setattr(camera.film, "shoot", lambda *shot: seen.append(shot))
    shots = {"main": b"m", "table": b"t"}
    for at in camera.moments:
        camera.shoot(_Player(), at, shots)  # type: ignore[arg-type]
    # The minute between the two parts is a second; so is the last picture.
    assert [seconds for _, _, seconds in seen] == [0.25, 0.25, 0.1, 1.0, 0.1, 1.0]
    windows, pointer, _ = seen[0]
    assert [(window.title, window.picture) for window in windows] == [("Main", b"m"), ("Table", b"t")]
    assert pointer == (windows[1], 1, 2)
