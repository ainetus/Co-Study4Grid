# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""A browser that draws the app as an operator's machine does: in its language
and its font, with its scroll bars, on screens of its densities."""
from __future__ import annotations

import base64
import json
from typing import Any

from playwright.sync_api import BrowserContext, CDPSession, Page, Playwright

# The app asks for Inter first: under that name, it gets a font of the machine.
_AS_INTER = """addEventListener('DOMContentLoaded', () => document.head?.insertAdjacentHTML('afterbegin', `<style>
    @font-face { font-family: Inter; src: local("FONT"); }
    @font-face { font-family: Inter; font-weight: 700; src: local("FONT Bold"), local("POSTSCRIPT-Bold"); }
</style>`));"""

# Scroll bars of a given width, whatever this machine's are: a frame has its
# page's. No caret: it blinks by itself. No bounce of a page the wheel turns on
# at its end: this machine's browser may have one. Every underline as thick:
# Chromium takes it from the size of a text nearby, which one depends on what it
# drew last. And the letters of a single-line diagram in their own shape: on a
# busy machine, Chromium may leave them that of the zoom before.
_FURNISHED = """((given) => {
    const NAME = 'replay-machine';
    window.__scrollBars = room => {
        window.__scrollBarsRoom = room;
        // More than one: the app gives a copy of its page's styles to the windows it opens.
        document.querySelectorAll(`#${NAME}`).forEach(style => style.remove());
        document.head.append(Object.assign(document.createElement('style'), { id: NAME, textContent: `
            ::-webkit-scrollbar { width: ${room}px; height: ${room}px; }
            ::-webkit-scrollbar, ::-webkit-scrollbar-corner { background: light-dark(#f1f1f1, #2b2b2b); }
            ::-webkit-scrollbar-thumb { background: light-dark(#c1c1c1, #6b6b6b); }
            input, textarea { caret-color: transparent !important; }
            * { text-decoration-thickness: 1px !important; }
            [data-testid="sld-overlay-body"] text { text-rendering: geometricPrecision !important; }
            html { overscroll-behavior: none; }` }));
    };
    const above = window.parent === window ? null : window.parent;
    const furnish = () => window.__scrollBars(window.__scrollBarsRoom ?? above?.__scrollBarsRoom ?? given);
    // Before the app's scripts, which measure them; and once the page is
    // there: a frame may get its own after this has run, in the same window.
    addEventListener('DOMContentLoaded', furnish);
    if (document.head) return furnish();
    const born = new MutationObserver(() => {
        if (!document.head) return;
        born.disconnect();
        furnish();
    });
    born.observe(document, { childList: true, subtree: true });
})(ROOM);"""

# No scroll that glides: the wheel moves what it moves at once. The language of
# the number fields. And what has changed drawn again by whole tiles: by parts,
# the smoothing of a line depends on the parts, which depend on the time it took.
_OPTIONS = ["--disable-smooth-scrolling", "--disable-partial-raster"]

# What moves by itself, in the page and its frames: at its end, or, without
# any, where it starts from — then on again.
_STILL = """() => {
    const endless = [];
    for (const page of [document, ...Array.from(document.querySelectorAll('iframe'), frame => frame.contentDocument)]) {
        for (const animation of page?.getAnimations() ?? []) {
            if (!animation.effect || animation.playbackRate === 0) continue;
            if (Number.isFinite(animation.effect.getComputedTiming().endTime)) {
                animation.finish();
            } else {
                endless.push([animation, animation.startTime]);
                animation.cancel();
            }
        }
    }
    window.__goOn = () => {
        for (const [animation, since] of endless) {
            animation.play();
            // As if nobody had looked.
            if (since !== null) animation.startTime = since;
        }
    };
}"""


class Machine:
    """The browser of an operator's machine. ``language``: a number field
    writes 0,95 in French. ``font``: one of this machine's, for the app."""

    def __init__(self, playwright: Playwright, language: str, font: str | None = None) -> None:
        self._language = language
        self._font = font
        self._browser = playwright.chromium.launch(args=[*_OPTIONS, f"--lang={language}"], ignore_default_args=["--hide-scrollbars"])

    def new_context(self, *, scroll_bars: float, **options: Any) -> BrowserContext:
        context = self._browser.new_context(locale=self._language, **options)
        context.add_init_script(_FURNISHED.replace("ROOM", json.dumps(scroll_bars)))
        if self._font:
            context.add_init_script(_AS_INTER.replace("FONT", self._font).replace("POSTSCRIPT", self._font.replace(" ", "")))
        return context

    def close(self) -> None:
        self._browser.close()


class Glass:
    """The pages of a browser as their screens show them, each at its own
    density: Playwright has one for a whole context, which it puts back at
    each of its own pictures."""

    def __init__(self) -> None:
        self._screens: dict[Page, CDPSession] = {}

    def lay_out(
        self, page: Page, width: int, height: int, pixel_ratio: float, *,
        scroll_bars: float | None = None, screen: tuple[int, int] | None = None,
    ) -> None:
        """A page of that size (px), on a screen of that density. The room of
        its scroll bars and the size of the screen: as they were, by default."""
        if page not in self._screens:
            self._screens[page] = page.context.new_cdp_session(page)
        across, down = screen or page.evaluate("[screen.width, screen.height]")
        self._screens[page].send("Emulation.setDeviceMetricsOverride", {
            "width": width, "height": height, "screenWidth": across, "screenHeight": down,
            "deviceScaleFactor": pixel_ratio, "mobile": False})
        if scroll_bars is not None:
            for frame in page.frames:
                frame.evaluate("room => window.__scrollBars?.(room)", scroll_bars)

    def picture(self, page: Page, still: bool = True) -> bytes:
        """What is on it now: a PNG, in the pixels of its screen. What moves by
        itself is ``still``, or where a replay's clock has it (clock.js)."""
        if page not in self._screens:
            self.lay_out(page, *page.evaluate("[innerWidth, innerHeight, devicePixelRatio]"))
        page.evaluate(_STILL if still else "() => __replay.pose()")
        taken = self._screens[page].send("Page.captureScreenshot", {"format": "png", "optimizeForSpeed": True})
        if still:
            page.evaluate("() => window.__goOn()")
        return base64.b64decode(taken["data"])
