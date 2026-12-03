# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Readability controls of the overflow viewer, injected with the overlay.

* The SVG text takes the app's font; a report label gets an outline of the
  canvas colour so it reads across the strokes it sits on.
* **Dim reports under N MW** — a slider over |report|: an edge under the
  threshold is dimmed (an overload never is), and so is a node whose every
  edge is.
* **Fold passive chains** — a run of passive nodes (no production or
  consumption above 1 MW, not a hub, exactly two edges in the same
  direction) between two others reads as one line: the chain's own strokes
  joined, its first report, and a ``+k`` badge listing the folded nodes;
  a click on the badge unfolds that chain. Folded elements are hidden with
  ``visibility`` so the pin overlay still measures them.

The script reads the upstream viewer's ``MODEL`` (adjacency and node
attributes) and touches nothing else of it.
"""
from __future__ import annotations

# Flow redispatch drawn in the NAD's Impacts palette (tokens.css
# --signal-delta-positive / --signal-delta-negative, the same in both
# themes): a flow that grows reads orange, one that drops blue, in every
# tab. test_overflow_overlay pins them to tokens.css.
DELTA_POSITIVE = "#ff9800"
DELTA_NEGATIVE = "#2196f3"

STYLE_ID = "cs4g-readability-style"
SCRIPT_ID = "cs4g-readability-script"

FONT_STACK = "Inter, system-ui, Avenir, Helvetica, Arial, sans-serif"
CANVAS_LIGHT = "#ffffff"
CANVAS_DARK = "#0c0f13"
TEXT_LIGHT = "#111111"
TEXT_DARK = "#e6e8eb"

_STYLE = """<style id="__STYLE_ID__">
  #stage svg text { font-family: __FONT__ !important; }
  #stage svg g.edge text, #stage svg g.cs4g-fold text {
    paint-order: stroke; stroke: __CANVAS_LIGHT__; stroke-width: 3px;
    stroke-linejoin: round;
  }
  html[data-cs4g-theme="dark"] #stage svg g.edge text,
  html[data-cs4g-theme="dark"] #stage svg g.cs4g-fold text {
    stroke: __CANVAS_DARK__;
  }
  #stage svg g.cs4g-fold text { fill: __TEXT_LIGHT__; font-size: 10px; }
  html[data-cs4g-theme="dark"] #stage svg g.cs4g-fold text.cs4g-fold-report { fill: __TEXT_DARK__; }
  #stage svg .cs4g-below { opacity: var(--dim-opacity, 0.12); }
  #stage svg .cs4g-folded { visibility: hidden; pointer-events: none; }
  #stage svg g.cs4g-fold .cs4g-fold-badge { cursor: pointer; }
  #stage svg g.cs4g-fold .cs4g-fold-badge circle {
    fill: __CANVAS_LIGHT__; stroke-width: 2px;
  }
  html[data-cs4g-theme="dark"] #stage svg g.cs4g-fold .cs4g-fold-badge circle { fill: __CANVAS_DARK__; }
  #stage svg g.cs4g-fold .cs4g-fold-badge text { font-weight: 600; stroke-width: 0; }
  html[data-cs4g-theme="dark"] #stage svg g.cs4g-fold .cs4g-fold-badge text { fill: __TEXT_DARK__; }
  #cs4g-readability .row {
    display: flex; align-items: center; gap: 6px;
    margin-bottom: 6px; font-size: 12px; flex-wrap: wrap;
  }
  #cs4g-readability .row-label { flex-basis: 100%; }
  #cs4g-readability input[type=range] { flex: 1; min-width: 90px; }
  #cs4g-readability [data-threshold-value] {
    min-width: 52px; text-align: right; font-variant-numeric: tabular-nums;
  }
  #cs4g-readability label.toggle {
    display: inline-flex; align-items: center; gap: 4px;
    cursor: pointer; user-select: none;
  }
  #cs4g-readability label.toggle.disabled { opacity: 0.45; cursor: default; }
</style>
"""

_SCRIPT = """<script id="__SCRIPT_ID__">
(function() {
  if (typeof MODEL === 'undefined') return;
  const svg = document.querySelector('#stage svg');
  const sidebar = document.getElementById('sidebar');
  if (!svg || !sidebar) return;
  const root = svg.querySelector('g.graph') || svg;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PASSIVE_FLOOR_MW = 1.0;
  const PALETTE = { coral: '__DELTA_POSITIVE__', blue: '__DELTA_NEGATIVE__' };
  const flag = function(v) { return String(v).toLowerCase() === 'true'; };

  const edgeEls = {};
  root.querySelectorAll('g.edge').forEach(function(g) { edgeEls[g.id] = g; });
  const nodeEls = {};
  root.querySelectorAll('g.node').forEach(function(g) {
    const name = g.getAttribute('data-name');
    if (name) nodeEls[name] = g;
  });
  const nodeAttrs = {};
  (MODEL.nodes || []).forEach(function(n) { nodeAttrs[n.name] = n.attrs || {}; });
  const edgeModel = {};
  (MODEL.edges || []).forEach(function(e) { edgeModel[e.id] = e; });
  const adjacency = MODEL.adjacency || {};

  function report(g) {
    const v = parseFloat(g.getAttribute('data-attr-capacity'));
    return isFinite(v) ? Math.abs(v) : null;
  }

  // ---- Dim reports under a threshold -------------------------------
  let threshold = 0;
  let maxReport = 0;
  Object.keys(edgeEls).forEach(function(id) {
    const r = report(edgeEls[id]);
    if (r !== null && r > maxReport) maxReport = r;
  });
  function isBelow(id) {
    const g = edgeEls[id];
    if (!g || threshold <= 0 || flag(g.getAttribute('data-attr-is_overload'))) return false;
    const r = report(g);
    return r !== null && r < threshold;
  }
  function applyThreshold() {
    Object.keys(edgeEls).forEach(function(id) {
      edgeEls[id].classList.toggle('cs4g-below', isBelow(id));
    });
    Object.keys(nodeEls).forEach(function(name) {
      const adj = adjacency[name] || [];
      const dim = threshold > 0 && adj.length > 0 && adj.every(function(a) { return isBelow(a.edge); });
      nodeEls[name].classList.toggle('cs4g-below', dim);
    });
    folds.forEach(function(f) {
      if (f.group) f.group.classList.toggle('cs4g-below', isBelow(f.edges[0]));
    });
  }

  // ---- Fold passive chains -------------------------------------------
  function isPassive(name) {
    const a = nodeAttrs[name] || {};
    if (!nodeEls[name] || flag(a.is_hub) || a.shape === 'point' || a.shape === 'diamond') return false;
    const v = parseFloat(a.value);
    if (isFinite(v) && Math.abs(v) >= PASSIVE_FLOOR_MW) return false;
    const adj = adjacency[name] || [];
    if (adj.length !== 2 || adj[0].node === adj[1].node) return false;
    // A swapped-flow edge is drawn as polygons, no stroke to join.
    return adj.every(function(x) {
      const e = edgeModel[x.edge];
      return e && edgeEls[x.edge] && mainPath(edgeEls[x.edge]) && !flag((e.attrs || {}).is_overload);
    });
  }
  const passive = new Set(Object.keys(nodeAttrs).filter(isPassive));
  const seen = new Set();
  function walk(from, step) {
    const edges = [step.edge];
    const nodes = [];
    let cur = step.node;
    while (passive.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      nodes.push(cur);
      const last = edges[edges.length - 1];
      const next = adjacency[cur].find(function(x) { return x.edge !== last; });
      edges.push(next.edge);
      cur = next.node;
    }
    return { edges: edges, nodes: nodes, end: cur };
  }
  // Each chain oriented along its flow: edges[i] runs from nodes[i - 1]
  // (from = nodes[-1]) to nodes[i] (to = nodes[k]).
  const folds = [];
  passive.forEach(function(start) {
    if (seen.has(start)) return;
    seen.add(start);
    const adj = adjacency[start];
    const left = walk(start, adj[0]);
    const right = walk(start, adj[1]);
    let from = left.end, to = right.end;
    if (from === to || passive.has(from) || passive.has(to)) return;
    let nodes = left.nodes.slice().reverse().concat([start], right.nodes);
    let edges = left.edges.slice().reverse().concat(right.edges);
    const chain = [from].concat(nodes, [to]);
    const forward = edges.every(function(id, i) { return edgeModel[id].source === chain[i]; });
    const backward = edges.every(function(id, i) { return edgeModel[id].target === chain[i]; });
    if (!forward && !backward) return;
    if (backward) {
      nodes = nodes.reverse(); edges = edges.reverse();
      const t = from; from = to; to = t;
    }
    folds.push({ from: from, to: to, nodes: nodes, edges: edges, group: null });
  });

  function mainPath(g) { return g.querySelector('path:not(.cs4g-halo)'); }
  function nodeCentre(name) {
    const shape = nodeEls[name] && nodeEls[name].querySelector('ellipse, polygon');
    if (!shape) return null;
    if (shape.tagName.toLowerCase() === 'ellipse') {
      return { x: parseFloat(shape.getAttribute('cx')), y: parseFloat(shape.getAttribute('cy')) };
    }
    const b = shape.getBBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  function nodeLabel(name) {
    const a = nodeAttrs[name] || {};
    const label = a.label && a.label !== '\\\\N' ? a.label : name;
    return String(label).replace(/\\\\n/g, ' ');
  }
  function el(tag, attrs) {
    const e = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach(function(k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  function fold(f) {
    if (f.group) return;
    const paths = f.edges.map(function(id) { return mainPath(edgeEls[id]); });
    if (paths.some(function(p) { return !p; })) return;
    const d = paths.map(function(p, i) {
      const di = p.getAttribute('d') || '';
      return i === 0 ? di : di.replace(/^\\s*M/, 'L');
    }).join(' ');
    const first = paths[0];
    const raw = first.getAttribute('stroke') || '';
    const stroke = PALETTE[raw] || raw;
    const width = first.getAttribute('stroke-width') || '1';
    const group = el('g', { 'class': 'cs4g-fold' });
    group.appendChild(el('path', { d: d, fill: 'none', stroke: stroke, 'stroke-width': width }));
    const head = edgeEls[f.edges[f.edges.length - 1]].querySelector('polygon');
    if (head) {
      const h = head.cloneNode(true);
      h.setAttribute('fill', stroke); h.setAttribute('stroke', stroke);
      group.appendChild(h);
    }
    const firstLabel = edgeEls[f.edges[0]].querySelector('text');
    if (firstLabel) {
      const t = firstLabel.cloneNode(true);
      t.setAttribute('class', 'cs4g-fold-report');
      t.removeAttribute('fill');
      group.appendChild(t);
    }
    const centre = nodeCentre(f.nodes[Math.floor(f.nodes.length / 2)]);
    if (centre) {
      const badge = el('g', { 'class': 'cs4g-fold-badge' });
      const title = el('title', {});
      title.textContent = 'Folded: ' + f.nodes.map(nodeLabel).join(', ') + ' (click to unfold)';
      badge.appendChild(title);
      badge.appendChild(el('circle', { cx: centre.x, cy: centre.y, r: 9, stroke: stroke }));
      const t = el('text', { x: centre.x, y: centre.y + 3.5, 'text-anchor': 'middle' });
      t.textContent = '+' + f.nodes.length;
      badge.appendChild(t);
      badge.addEventListener('click', function(ev) { ev.stopPropagation(); unfold(f); });
      group.appendChild(badge);
    }
    f.edges.forEach(function(id) { edgeEls[id].classList.add('cs4g-folded'); });
    f.nodes.forEach(function(n) { nodeEls[n].classList.add('cs4g-folded'); });
    root.appendChild(group);
    f.group = group;
    group.classList.toggle('cs4g-below', isBelow(f.edges[0]));
  }
  function unfold(f) {
    if (!f.group) return;
    f.group.remove();
    f.group = null;
    f.edges.forEach(function(id) { edgeEls[id].classList.remove('cs4g-folded'); });
    f.nodes.forEach(function(n) { nodeEls[n].classList.remove('cs4g-folded'); });
  }

  // ---- Sidebar section -----------------------------------------------
  const folded = folds.reduce(function(n, f) { return n + f.nodes.length; }, 0);
  const max = Math.max(1, Math.ceil(maxReport));
  const section = document.createElement('section');
  section.id = 'cs4g-readability';
  section.innerHTML =
    '<h2>Readability</h2>'
    + '<div class="row" title="Dim the edges whose report is under this value (overloads stay)">'
    +   '<span class="row-label">Dim reports under</span>'
    +   '<input type="range" min="0" max="' + max + '" step="' + (max > 200 ? 5 : 1) + '" value="0" data-threshold />'
    +   '<span data-threshold-value>0 MW</span>'
    + '</div>'
    + '<div class="row">'
    +   '<label class="toggle' + (folds.length ? '' : ' disabled') + '"'
    +     ' title="Draw each run of passive nodes (no production or consumption, two edges) as one line">'
    +     '<input type="checkbox" data-fold' + (folds.length ? '' : ' disabled') + ' />'
    +     '<span>Fold passive chains (' + folded + ' nodes)</span>'
    +   '</label>'
    + '</div>';
  const selectionHeader = Array.prototype.find.call(
    sidebar.querySelectorAll('h2'),
    function(h) { return h.textContent.trim().toLowerCase() === 'selection'; });
  if (selectionHeader) sidebar.insertBefore(section, selectionHeader);
  else sidebar.appendChild(section);

  const slider = section.querySelector('input[data-threshold]');
  const value = section.querySelector('[data-threshold-value]');
  slider.addEventListener('input', function() {
    threshold = parseFloat(slider.value) || 0;
    value.textContent = threshold + ' MW';
    applyThreshold();
  });
  section.querySelector('input[data-fold]').addEventListener('change', function(ev) {
    folds.forEach(ev.target.checked ? fold : unfold);
  });
})();
</script>
"""

READABILITY_BLOCK = (
    (_STYLE + _SCRIPT)
    .replace("__STYLE_ID__", STYLE_ID)
    .replace("__SCRIPT_ID__", SCRIPT_ID)
    .replace("__FONT__", FONT_STACK)
    .replace("__CANVAS_LIGHT__", CANVAS_LIGHT)
    .replace("__CANVAS_DARK__", CANVAS_DARK)
    .replace("__TEXT_LIGHT__", TEXT_LIGHT)
    .replace("__TEXT_DARK__", TEXT_DARK)
    .replace("__DELTA_POSITIVE__", DELTA_POSITIVE)
    .replace("__DELTA_NEGATIVE__", DELTA_NEGATIVE)
)

__all__ = ["DELTA_NEGATIVE", "DELTA_POSITIVE", "READABILITY_BLOCK", "SCRIPT_ID", "STYLE_ID"]
