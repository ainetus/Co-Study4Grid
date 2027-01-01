# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""The operator's desktop, picture after picture: each window of the app where
it was, the one worked in on top, and the pointer."""
from __future__ import annotations

import io
import shutil
import subprocess
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from PIL import Image, ImageDraw

from interaction_log import Segment, zoom_of

if TYPE_CHECKING:
    from player import Player, Shots

_DESKTOP = (58, 64, 72)
_TITLE_BAR = (222, 225, 230)
_BORDER = (120, 126, 134)
# The strip over a window, where its browser frame was too thin, or not told.
_TITLE_PX = 18
# The arrow of a pointer, from its tip.
_ARROW = ((0, 0), (0, 16), (4, 12.5), (6.5, 18), (9, 17), (6.5, 11.5), (11.5, 11.5))
# As wide as a film is.
_WIDEST = 3840
# The least frames a second a player shows without stuttering.
_FRAMES_A_SECOND = 10

Box = tuple[float, float, float, float]


@dataclass
class Window:
    """A window on the desktop, in the desktop's px: where it is, the bar of
    its title, its page under it — by how much the browser enlarges that one —,
    the page's picture, and what the window is called."""
    x: float
    y: float
    bar: float
    width: float
    height: float
    zoom: float = 1
    picture: bytes = b""
    title: str = ""

    @classmethod
    def at(cls, place: dict[str, Any], picture: bytes = b"", title: str = "") -> Window:
        """The window of a ``window_placed``."""
        zoom = zoom_of(place)
        height = place["height"] * zoom
        bar = max(_TITLE_PX, place["height"] + place["frame_height"] - height)
        return cls(place["x"], place["y"], bar, place["width"] * zoom, height, zoom, picture, title)


# The window it is in, and where in its page, in the page's px.
Pointer = tuple[Window, float, float]


def desktop_of(parts: Iterable[Segment]) -> tuple[Box, float]:
    """What the windows ever covered — left, top, right, bottom —, and the
    pixels in a px of the densest screen they were on."""
    placed = [place for part in parts for place in (
        *part.view.get("windows", []),
        *(entry["details"] for entry in part.entries if entry["type"] == "window_placed"))]
    if not placed:
        raise ValueError("this log does not say where the windows were")
    windows = [Window.at(place) for place in placed]
    box = (min(window.x for window in windows), min(window.y for window in windows),
           max(window.x + window.width for window in windows),
           max(window.y + window.bar + window.height for window in windows))
    return box, max(place["pixel_ratio"] / window.zoom for place, window in zip(placed, windows))


class Film:
    """``shoot`` the desktop at each moment, then ``develop`` it."""

    def __init__(self, folder: Path, desktop: Box, density: float) -> None:
        self._frames = folder / "frames"
        shutil.rmtree(self._frames, ignore_errors=True)
        self._frames.mkdir(parents=True)
        self._left, self._top, right, bottom = desktop
        self._scale = min(density, _WIDEST / (right - self._left))
        # Even: the usual codecs want it.
        self._size = tuple(2 * max(1, round(side * self._scale / 2)) for side in (right - self._left, bottom - self._top))
        # Each picture that differs from the one before, and how long it stayed, in s.
        self.shown: list[tuple[str, float]] = []
        self._last: object = None

    def shoot(self, windows: list[Window], pointer: Pointer | None, seconds: float) -> None:
        """The desktop for the next ``seconds``: ``windows`` from the one
        behind to the one in front, the pointer in one of them."""
        now = (windows, pointer)
        if now == self._last:
            file, before = self.shown[-1]
            self.shown[-1] = (file, before + seconds)
            return
        self._last = now
        file = f"{len(self.shown):05d}.png"
        self._draw(windows, pointer).save(self._frames / file)
        self.shown.append((file, seconds))

    def _at(self, x: float, y: float) -> tuple[int, int]:
        return round((x - self._left) * self._scale), round((y - self._top) * self._scale)

    def _draw(self, windows: list[Window], pointer: Pointer | None) -> Image.Image:
        desktop = Image.new("RGB", self._size, _DESKTOP)
        pen = ImageDraw.Draw(desktop)
        for window in windows:
            left, top = self._at(window.x, window.y)
            right, bottom = self._at(window.x + window.width, window.y + window.bar + window.height)
            page = self._at(window.x, window.y + window.bar)[1]
            pen.rectangle((left, top, right - 1, bottom - 1), fill=_TITLE_BAR, outline=_BORDER)
            pen.text((left + 8, (top + page) // 2), window.title, fill=_BORDER, anchor="lm")
            picture = Image.open(io.BytesIO(window.picture)).convert("RGB")
            size = (right - left, bottom - page)
            desktop.paste(picture if picture.size == size else picture.resize(size, Image.Resampling.LANCZOS), (left, page))
        if pointer:
            window, left, top = pointer
            pen.polygon([self._at(window.x + left * window.zoom + x, window.y + window.bar + top * window.zoom + y) for x, y in _ARROW],
                        fill=(0, 0, 0), outline=(255, 255, 255))
        return desktop

    def script(self) -> str:
        """The pictures and their times, as ffmpeg's ``concat`` reads them."""
        lines = ["ffconcat version 1.0"]
        for file, seconds in self.shown:
            lines += [f"file frames/{file}", f"duration {seconds:.3f}"]
        # The time of the last one only counts when another follows.
        return "\n".join([*lines, f"file frames/{self.shown[-1][0]}", ""])

    def develop(self) -> Path | None:
        """The film, in the folder of its pictures; None without ffmpeg."""
        folder = self._frames.parent
        (folder / "frames.ffconcat").write_text(self.script(), "utf-8")
        ffmpeg = shutil.which("ffmpeg")
        if ffmpeg is None:
            return None
        film = folder / "session.mp4"
        subprocess.run(
            [ffmpeg, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "frames.ffconcat",
             "-vf", f"fps={_FRAMES_A_SECOND},format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
             "-movflags", "+faststart", film.name], cwd=folder, check=True)
        return film


class Camera:
    """Films a replay: what is on screen at each of its ``moments`` (ms), for as long as until the next."""

    def __init__(self, folder: Path, parts: list[Segment], every: int) -> None:
        self.moments = [at for part in parts for at in (*range(part.start, part.end, every), part.end)]
        self._until = dict(zip(self.moments, self.moments[1:]))
        self.film = Film(folder, *desktop_of(parts))

    def shoot(self, player: Player, at: int, shots: Shots) -> None:
        windows = {}
        for name in player.stack():
            if name in shots:
                windows[name] = Window.at(player.place_of(name), shots[name], player.title_of(name))
        where = player.pointer()
        pointer = (windows[where[0]], *where[1:]) if where and where[0] in windows else None
        # Nothing is known of what lies between two parts of a log: a second of it.
        seconds = min((self._until.get(at, at) - at) / 1000, 1.0) or 1.0
        self.film.shoot(list(windows.values()), pointer, seconds)
