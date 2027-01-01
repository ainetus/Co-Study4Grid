# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""The gestures made in the hierarchical overflow viewer, told to the app for
its interaction log.

The viewer is a document of its own, shown in a frame the app may not read
(another origin, in development): its selection, its search, its report
threshold, its folded chains, where its view and its sidebar were left never
reached the log, and a session could not be played again through it. Injected
with the overlay, the script tells the app what
``frontend/src/utils/screenLog.ts`` notes of the app's own windows:

* ``cs4g:pointer``, where the pointer goes, or the wheel turns: its way to the
  next gesture, or along a drag — ``cs4g:dragged`` once it ends;
* ``cs4g:gesture``, a click, a key, an input or the pointer at rest, before the
  viewer reacts to it — what the viewer then posts comes from that gesture —
  and ``cs4g:gesture-done`` once it has;
* ``cs4g:view-changed`` and ``cs4g:scrolled``, the view and the sidebar, with
  the wheel or the drag that moves them.

docs/features/interaction-logging.md § Gestures on screen.
"""
from __future__ import annotations

from expert_backend.services.overflow_selection import CLICK_SLOP_PX

SCRIPT_ID = "cs4g-gestures-script"

# As screenLog.ts: how long the pointer stays before it counts as at rest; how
# far apart two turns of the wheel are still the same gesture.
REST_MS = 600
SCROLL_GAP_MS = 300

_SCRIPT = """<script id="__SCRIPT_ID__">
(function() {
  if (window.parent === window) return;
  const svg = document.querySelector('#stage svg');
  const tooltip = document.getElementById('tooltip');
  const KEYS = ['Escape', 'Enter', 'Tab', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];

  function post(type, fields) { window.parent.postMessage(Object.assign({ type: type }, fields), '*'); }
  function closest(target, selector) { return target && target.closest ? target.closest(selector) : null; }
  // The control a label is for, else the nearest element with a name: its id, or the action of a pin.
  function nameOf(target) {
    const label = closest(target, 'label');
    const named = (label && label.control) || closest(target, '[id], [data-action-id]');
    return named ? named.id || named.getAttribute('data-action-id') : '';
  }
  function clip(text) { return (text || '').replace(/\\s+/g, ' ').trim().slice(0, 200); }
  function labelOf(target) {
    const control = closest(target, 'button, label, input, g.node, g.edge, g.cs4g-pin, g.cs4g-fold-badge');
    return clip(control && (control.getAttribute('data-attr-label') || control.textContent || control.title));
  }
  function typed(target) { return target && target.tagName === 'INPUT' && target.type !== 'checkbox'; }
  function at(ev) { return [ev.clientX, ev.clientY].map(function(v) { return Math.round(v * 100) / 100; }); }
  function told(gesture, more) {
    mover = null;
    post('cs4g:gesture', Object.assign({ gesture: gesture }, more));
    setTimeout(function() { post('cs4g:gesture-done'); }, 0);
  }

  // The wheel, or a press that drags, goes with what it moves.
  let mover = null;
  let movers = 0;
  let movedAt = 0;
  function goesOn() { return mover && performance.now() - movedAt < __SCROLL_GAP_MS__; }
  function moved(type, fields) { post(type, goesOn() ? Object.assign({ mover: mover }, fields) : fields); }
  function onWheel(ev) {
    hadRested();
    // In px: some browsers count in lines, or in pages.
    const px = [1, 33, window.innerHeight][ev.deltaMode] || 1;
    post('cs4g:pointer', { time: Date.now(), at: at(ev), turns: [ev.deltaY * px], aside: ev.deltaX * px });
    if (!goesOn() || mover.kind !== 'scroll') mover = { rank: ++movers, kind: 'scroll', on: nameOf(ev.target) };
    mover.at = at(ev);
    movedAt = performance.now();
    // What comes under the pointer is another thing, seen once it moves.
    stirred();
    pointed = null;
  }

  let press = null;
  function onPress(ev) {
    hadRested();
    stirred();
    press = ev.button === 0 ? { from: ev, since: Date.now(), drag: null } : null;
  }
  function dragTo(ev) {
    const from = press.from;
    if (!press.drag) {
      if (Math.abs(ev.clientX - from.clientX) + Math.abs(ev.clientY - from.clientY) <= __CLICK_SLOP_PX__) return;
      press.drag = { rank: ++movers, kind: 'drag', on: nameOf(from.target), at: at(from), pressed: new Date(press.since).toISOString() };
    }
    press.drag.to = at(ev);
    mover = press.drag;
    movedAt = performance.now();
    post('cs4g:pointer', { time: Date.now(), at: at(ev), dragging: press.drag.rank });
  }
  function onRelease(ev) {
    if (!press) return;
    dragTo(ev);
    const from = press.from;
    const since = press.since;
    const dragged = press.drag;
    press = null;
    pointed = { on: ev.target, text: '' };
    // A drag pans: the view says where to.
    if (dragged) return post('cs4g:dragged', { mover: Object.assign(dragged, { held: Date.now() - since }) });
    const gesture = {
      kind: 'click', on: nameOf(from.target), at: at(from),
      pressed: new Date(since).toISOString(), held: Date.now() - since,
    };
    if (ev.clientX !== from.clientX || ev.clientY !== from.clientY) gesture.to = at(ev);
    if (ev.detail > 1) gesture.count = ev.detail;
    told(gesture, { label: labelOf(from.target) });
  }
  function onKey(ev) {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || KEYS.indexOf(ev.key) === -1) return;
    if (typed(ev.target) && ev.key !== 'Escape' && ev.key !== 'Tab') return;
    told({ kind: 'key', on: nameOf(ev.target), key: (ev.shiftKey ? 'Shift+' : '') + ev.key });
  }
  function onInput(ev) {
    if (typed(ev.target)) told({ kind: 'input', on: nameOf(ev.target), value: ev.target.value });
  }
  function onScroll(ev) {
    const area = ev.target;
    if (!area.getAttribute) return;
    moved('cs4g:scrolled', { area: nameOf(area), top: Math.round(area.scrollTop), left: Math.round(area.scrollLeft) });
  }

  let over = null;
  function passed(ev) {
    const under = closest(ev.target, 'button, label, input, [title], [data-action-id]');
    post('cs4g:pointer', { time: Date.now(), at: at(ev), elsewhere: under !== over });
    over = under;
  }

  // The pointer at rest: on something else than the last time, or reading
  // another text. Null: it may be anywhere. `still`: where it may be resting.
  let rest = 0;
  let still = null;
  let pointed = null;
  function stirred() { clearTimeout(rest); still = null; }
  // It goes on: it may have rested meanwhile, which a page at work has not seen yet.
  function hadRested() {
    const last = still;
    if (!last || performance.now() - last.since < __REST_MS__) return;
    stirred();
    rested(last.ev);
  }
  function rested(ev) {
    const on = ev && ev.target;
    const shown = ev && tooltip && tooltip.style.display === 'block';
    const titled = closest(on, '[title]');
    const text = clip(shown ? tooltip.textContent : titled && titled.getAttribute('title'));
    if (pointed && pointed.on === on && pointed.text === text) return;
    pointed = { on: on, text: text };
    told(ev ? { kind: 'hover', on: nameOf(on), at: at(ev) } : { kind: 'hover', on: '' }, { tooltip: text });
  }
  function onMove(ev) {
    hadRested();
    stirred();
    if (press) return dragTo(ev);
    passed(ev);
    still = { ev: ev, since: performance.now() };
    rest = setTimeout(function() { stirred(); rested(ev); }, __REST_MS__);
  }
  function onLeave() { hadRested(); stirred(); rested(null); }

  const quiet = { capture: true, passive: true };
  window.addEventListener('mousedown', onPress, quiet);
  window.addEventListener('mouseup', onRelease, quiet);
  // Selected text, dragged: the browser keeps the pointer, no release comes.
  window.addEventListener('dragstart', function() { press = null; }, quiet);
  window.addEventListener('keydown', onKey, quiet);
  window.addEventListener('input', onInput, quiet);
  window.addEventListener('scroll', onScroll, quiet);
  window.addEventListener('wheel', onWheel, quiet);
  window.addEventListener('mousemove', onMove, quiet);
  // Before what it leaves reacts: its tooltip is still there.
  window.addEventListener('mouseout', hadRested, quiet);
  // Not in the capture phase, which each element the pointer leaves goes through.
  document.documentElement.addEventListener('mouseleave', onLeave, { passive: true });

  if (!svg) return;
  new MutationObserver(function() {
    const box = (svg.getAttribute('viewBox') || '').trim().split(/[\\s,]+/).map(Number);
    if (box.length === 4) moved('cs4g:view-changed', { x: box[0], y: box[1], w: box[2], h: box[3] });
  }).observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
})();
</script>
"""

GESTURES_BLOCK = (
    _SCRIPT
    .replace("__SCRIPT_ID__", SCRIPT_ID)
    .replace("__CLICK_SLOP_PX__", str(CLICK_SLOP_PX))
    .replace("__REST_MS__", str(REST_MS))
    .replace("__SCROLL_GAP_MS__", str(SCROLL_GAP_MS))
)

__all__ = ["GESTURES_BLOCK", "SCRIPT_ID"]
