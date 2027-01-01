# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""The hierarchical viewer tells the app the gestures made in it: what its
interaction log needs to play a session again."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from expert_backend.services.overflow_gestures import GESTURES_BLOCK, SCRIPT_ID
from expert_backend.services.overflow_overlay import inject_overlay

_JSDOM = Path(__file__).resolve().parents[2] / "frontend" / "node_modules" / "jsdom"
_NEEDS_JSDOM = pytest.mark.skipif(
    shutil.which("node") is None or not _JSDOM.is_dir(), reason="node / jsdom not installed")

_BASE_HTML = (
    '<!doctype html><html><head><title>x</title></head>'
    '<body><div id="stage"><svg></svg></div></body></html>'
)


def test_injected_once_whatever_the_number_of_fetches() -> None:
    out = inject_overlay(inject_overlay(_BASE_HTML))
    assert out.count(f'<script id="{SCRIPT_ID}">') == 1


def test_every_placeholder_is_filled() -> None:
    assert not re.search(r"__[A-Z_]+__", GESTURES_BLOCK)


# The upstream viewer (alphaDeesp interactive_html), reduced: a layer box and
# its message, the search, a tooltip, the zoom button that moves the view.
_VIEWER = r"""<!doctype html><html><head><title>x</title></head><body>
<aside id="sidebar">
  <h2>Search</h2><input type="text" id="search">
  <div id="layers"><label><input type="checkbox" id="layer-coral" checked><span class="layer-text">Positive (4)</span></label></div>
  <h2>Selection</h2><div id="info">Nothing selected.</div>
</aside>
<section id="stage">
  <div class="toolbar"><button id="zoom-in" title="Zoom in">+</button></div>
  <svg viewBox="0 0 400 300"><g id="graph0" class="graph">
    <g class="node" id="node1" data-name="VL_A" data-attr-label="Saucats 400kV"><text class="in-node">VL_A</text></g>
    <g class="cs4g-pin" data-action-id="disco_L1"><path class="glyph"/></g>
  </g></svg>
  <div id="tooltip" style="display: none"></div>
</section>
<script>
const MODEL = { adjacency: {} };
document.getElementById('layer-coral').addEventListener('change', function(e) {
  window.parent.postMessage({ type: 'cs4g:overflow-layer-toggled', visible: e.target.checked }, '*');
});
document.getElementById('zoom-in').onclick = function() {
  document.querySelector('#stage svg').setAttribute('viewBox', '40 30 320 240');
};
</script></body></html>"""

_HARNESS = r"""
const { JSDOM } = require(process.argv[2]);
const html = require('fs').readFileSync(process.argv[3], 'utf8');
let posted = [];
const dom = new JSDOM(html, { runScripts: 'dangerously', beforeParse(window) {
  Object.defineProperty(window, 'parent', { value: { postMessage: m => posted.push(JSON.parse(JSON.stringify(m))) }, configurable: true });
  window.SVGElement.prototype.getBBox = function() { return { x: 0, y: 0, width: 1, height: 1 }; };
  window.SVGElement.prototype.getCTM = function() {
    return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse() { return this; }, multiply(m) { return m; } };
  };
} });
const { window } = dom, doc = window.document;
const $ = name => doc.getElementById(name) || doc.querySelector('.' + name);
const wait = ms => new Promise(r => setTimeout(r, ms));
const mouse = (type, el, init) => el.dispatchEvent(new window[type === 'wheel' ? 'WheelEvent' : 'MouseEvent'](type,
  Object.assign({ bubbles: true, cancelable: true, button: 0, clientX: 50, clientY: 60 }, init)));
function press(el, init) {
  const { travel = 0, detail = 1 } = init || {};
  mouse('mousedown', el, { detail: detail });
  mouse('mouseup', el, { detail: detail, clientX: 50 + travel });
  if (!travel) mouse('click', el, { detail: detail });
}
const out = {};
async function told(name, act, ms) {
  posted = [];
  await act();
  await wait(ms || 5);
  out[name] = posted.filter(m => m.type !== 'cs4g:overlay-ready');
}
(async () => {
  await wait(20);
  await told('layer', () => press($('layer-text')));
  await told('node', () => press($('in-node'), { detail: 2 }));
  await told('pin', () => press($('glyph')));
  await told('slipped', () => {
    mouse('mousedown', $('glyph'));
    mouse('mousemove', $('glyph'), { clientX: 52 });
    mouse('mouseup', $('graph0'), { clientX: 53 });
  });
  await told('selection', async () => {
    mouse('mousedown', $('info'));
    mouse('dragstart', $('info'));
    mouse('mousemove', $('in-node'), { clientX: 90 });
  }, 700);
  await told('pan', () => {
    mouse('mousedown', $('graph0'));
    mouse('mousemove', $('graph0'), { clientX: 90 });
    doc.querySelector('#stage svg').setAttribute('viewBox', '-40 0 400 300');
    mouse('mouseup', $('graph0'), { clientX: 90 });
  });
  await told('wheel', async () => {
    for (const x of [10, 20]) {
      mouse('wheel', $('graph0'), { clientX: x });
      doc.querySelector('#stage svg').setAttribute('viewBox', x + ' 0 400 300');
      await wait(5);
    }
  });
  await told('zoom', () => press($('zoom-in')));
  await told('typed', () => {
    $('search').value = 'Sau';
    $('search').dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  await told('keys', () => [['a'], ['Enter'], ['Escape'], ['Tab'], ['Tab', true]].forEach(([key, shift]) =>
    $('search').dispatchEvent(new window.KeyboardEvent('keydown', { key: key, shiftKey: !!shift, bubbles: true }))));
  await told('threshold', () => {
    $('cs4g-min-report').value = '0';
    $('cs4g-min-report').dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  await told('scroll', () => {
    mouse('wheel', $('info'));
    $('sidebar').scrollTop = 30;
    $('sidebar').dispatchEvent(new window.Event('scroll'));
  });
  await told('hover', () => {
    $('tooltip').style.display = 'block';
    $('tooltip').innerHTML = '<b>Saucats</b>\n 400kV';
    mouse('mousemove', $('in-node'));
  }, 700);
  await told('still', () => mouse('mousemove', $('in-node')), 700);
  await told('off', () => {
    $('tooltip').style.display = 'none';
    // Each element left is told too: the frame is not.
    mouse('mouseleave', $('in-node'), { bubbles: false });
    mouse('mousemove', $('graph0'));
  }, 700);
  await told('out', () => mouse('mouseleave', doc.documentElement, { bubbles: false }));
  await told('passing', () => {
    ['in-node', 'glyph', 'glyph'].forEach((name, i) => mouse('mousemove', $(name), { clientX: 50 + i }));
    mouse('wheel', $('graph0'), { clientX: 53, deltaY: -120, deltaX: 4 });
    mouse('wheel', $('graph0'), { clientX: 53, deltaY: 3, deltaMode: 1 });
  });
  await told('busy', () => {
    mouse('mousemove', $('in-node'));
    const until = Date.now() + 650;
    while (Date.now() < until);
    press($('zoom-in'));
  });
  console.log(JSON.stringify(out));
  process.exit(0);
})();
"""


@pytest.fixture(scope="module")
def told(tmp_path_factory) -> dict:
    folder = tmp_path_factory.mktemp("viewer")
    page, script = folder / "viewer.html", folder / "harness.js"
    page.write_text(inject_overlay(_VIEWER), encoding="utf-8")
    script.write_text(_HARNESS, encoding="utf-8")
    result = subprocess.run(["node", str(script), str(_JSDOM), str(page)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    out = json.loads(result.stdout.strip().splitlines()[-1])
    # Where the pointer goes, apart: `way`.
    way = {name: [message for message in messages if message["type"] == "cs4g:pointer"] for name, messages in out.items()}
    out = {name: [message for message in messages if message["type"] != "cs4g:pointer"] for name, messages in out.items()}
    # When each press started and how long it lasted, apart too: `lasted`.
    lasted = {}
    for name, messages in out.items():
        for made in (message.get("gesture") or message.get("mover") or {} for message in messages):
            if "pressed" in made:
                lasted[name] = (made.pop("pressed"), made.pop("held", None))
    return {**out, "way": way, "lasted": lasted}


_DONE = {"type": "cs4g:gesture-done"}


def _gesture(**made) -> dict:
    more = {key: made.pop(key) for key in ("label", "tooltip") if key in made}
    return {"type": "cs4g:gesture", "gesture": made, **more}


@_NEEDS_JSDOM
def test_what_the_viewer_posts_comes_between_the_gesture_and_its_end(told: dict) -> None:
    # Pressed on its text, a box goes by the box's name.
    assert told["layer"] == [
        _gesture(kind="click", on="layer-coral", at=[50, 60], label="Positive (4)"),
        {"type": "cs4g:overflow-layer-toggled", "visible": False},
        _DONE,
    ]


@_NEEDS_JSDOM
def test_a_node_or_a_pin_goes_by_its_name(told: dict) -> None:
    assert told["node"] == [_gesture(kind="click", on="node1", at=[50, 60], count=2, label="Saucats 400kV"), _DONE]
    assert told["pin"][0]["gesture"] == {"kind": "click", "on": "disco_L1", "at": [50, 60]}


@_NEEDS_JSDOM
def test_a_click_that_moved_a_little_says_where_it_ended(told: dict) -> None:
    assert told["slipped"] == [_gesture(kind="click", on="disco_L1", at=[50, 60], to=[53, 60], label=""), _DONE]


@_NEEDS_JSDOM
def test_a_press_the_browser_keeps_for_itself_ends_there(told: dict) -> None:
    assert told["selection"] == [_gesture(kind="hover", on="node1", at=[90, 60], tooltip=""), _DONE]


@_NEEDS_JSDOM
def test_a_press_says_when_it_started_and_how_long_it_lasted(told: dict) -> None:
    started, held = told["lasted"]["layer"]
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT[\d:.]+Z", started) and 0 <= held < 1000
    started, held = told["lasted"]["pan"]
    assert started and 0 <= held < 1000


@_NEEDS_JSDOM
def test_the_pointer_is_told_where_it_goes_and_what_it_comes_to(told: dict) -> None:
    passing = told["way"]["passing"]
    assert all(place.pop("time") > 1_700_000_000_000 for place in passing)
    pointer = {"type": "cs4g:pointer"}
    assert passing == [
        {**pointer, "at": [50, 60], "elsewhere": False}, {**pointer, "at": [51, 60], "elsewhere": True},
        {**pointer, "at": [52, 60], "elsewhere": False},
        {**pointer, "at": [53, 60], "turns": [-120], "aside": 4}, {**pointer, "at": [53, 60], "turns": [99], "aside": 0}]
    # A click that slips says itself where it ends; a drag goes on.
    assert told["way"]["slipped"] == []
    assert [(place["at"], place["dragging"]) for place in told["way"]["pan"]] == [([90, 60], 1), ([90, 60], 1)]


@_NEEDS_JSDOM
def test_a_rest_the_page_was_too_busy_to_see_is_told_as_the_pointer_goes_on(told: dict) -> None:
    gestures = [message["gesture"] for message in told["busy"] if message["type"] == "cs4g:gesture"]
    assert [(gesture["kind"], gesture["on"]) for gesture in gestures] == [("hover", "node1"), ("click", "zoom-in")]


@_NEEDS_JSDOM
def test_a_view_comes_with_the_drag_or_the_wheel_that_moves_it(told: dict) -> None:
    view = {"type": "cs4g:view-changed", "y": 0, "w": 400, "h": 300}
    drag = {"rank": 1, "kind": "drag", "on": "graph0", "at": [50, 60], "to": [90, 60]}
    assert told["pan"] == [{"type": "cs4g:dragged", "mover": drag}, {**view, "x": -40, "mover": drag}]
    # One gesture as long as it goes on.
    wheel = {"rank": 2, "kind": "scroll", "on": "graph0"}
    assert told["wheel"] == [{**view, "x": x, "mover": {**wheel, "at": [x, 60]}} for x in (10, 20)]


@_NEEDS_JSDOM
def test_a_view_changed_by_a_button_comes_from_its_click(told: dict) -> None:
    assert told["zoom"][0]["gesture"]["on"] == "zoom-in"
    assert {"type": "cs4g:view-changed", "x": 40, "y": 30, "w": 320, "h": 240} in told["zoom"]


@_NEEDS_JSDOM
def test_what_is_typed_and_the_keys_that_act(told: dict) -> None:
    assert told["typed"] == [_gesture(kind="input", on="search", value="Sau"), _DONE]
    # Letters and Enter are the field's; Esc clears the selection and the search.
    # In the search, Enter does nothing; Tab goes to the next control.
    assert [m["gesture"]["key"] for m in told["keys"] if "gesture" in m] == ["Escape", "Tab", "Shift+Tab"]
    assert told["threshold"][0]["gesture"] == {"kind": "input", "on": "cs4g-min-report", "value": "0"}


@_NEEDS_JSDOM
def test_a_scroll_says_where_the_wheel_turned(told: dict) -> None:
    wheel = {"rank": 3, "kind": "scroll", "on": "info", "at": [50, 60]}
    assert told["scroll"] == [{"type": "cs4g:scrolled", "area": "sidebar", "top": 30, "left": 0, "mover": wheel}]


@_NEEDS_JSDOM
def test_the_pointer_at_rest_is_told_once_on_each_thing(told: dict) -> None:
    assert told["hover"] == [_gesture(kind="hover", on="node1", at=[50, 60], tooltip="Saucats 400kV"), _DONE]
    assert told["still"] == []
    assert told["off"] == [_gesture(kind="hover", on="graph0", at=[50, 60], tooltip=""), _DONE]
    assert told["out"] == [_gesture(kind="hover", on="", tooltip=""), _DONE]
