# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Overflow graph laid out again to read like the rest of the app.

The recommender draws the overflow graph once, with graphviz ``dot``, in
its own vocabulary: Times 10 pt, raw ids, a 2 px voltage border, edge
widths linear in the report up to 15 px, an overload drawn as three
parallel 15 px strokes. ``relayout_overflow_html`` rebuilds the graph from
the model the viewer embeds (``const MODEL = …``: every node and edge with
its graphviz attributes) and runs ``dot`` again through the upstream
``build_interactive_html``, so the viewer, its layers and its ``data-*``
contract stay the recommender's own:

* nodes are named by the display-name rule (``Piquage A / B 225kV``, two
  lines when long) and ``dot`` sizes them for it;
* the app's sans font (``dot`` measures Helvetica; the overlay shows the
  app's stack);
* the voltage ring is thicker and takes the NAD's colour for the voltage;
* edge width grows as the square root of the report, so small reports stay
  readable without the large ones saturating;
* reports read ``+29 MW`` / ``-62 MW``;
* the constrained path is one ``dot`` group: a straight backbone;
* an overload is a single stroke under the NAD's brick-orange halo, a
  low-margin line under a yellow one.

Nothing changes when the HTML has no model, was already relaid out, or
``dot`` fails: the caller serves what it had.
"""
from __future__ import annotations

import json
import logging
import math
import os
import re
from collections import OrderedDict
from typing import Any, Iterable, Mapping

from lxml import etree

from expert_backend.services.overflow_graph_model import in_steady_order

logger = logging.getLogger(__name__)

MARKER = "<!-- cs4g-relayout:1 -->"

# Graphviz has metrics for the PostScript fonts only: lay out in Helvetica,
# the closest to the app's sans stack the overlay sets on the SVG text.
_FONT = "Helvetica"
_NODE_FONT_SIZE = "11"
_EDGE_FONT_SIZE = "10"
_NODE_PENWIDTH = "3.5"
# A name longer than this goes on two lines.
_ONE_LINE_MAX = 26

# Edge width: _MAX_PENWIDTH · sqrt(|report| / max |report|), at least
# _MIN_PENWIDTH.
_MAX_PENWIDTH = 8.0
_MIN_PENWIDTH = 1.2

# pypowsybl's default NAD palette (``.nad-vl<low>to<high>``, kV, low bound
# included), so a voltage reads in the colour of the state tabs.
_NAD_VOLTAGE_COLORS: tuple[tuple[float, str], ...] = (
    (300.0, "#d32f2f"),
    (180.0, "#2e7d32"),
    (120.0, "#00acc1"),
    (70.0, "#e65100"),
    (50.0, "#9c27b0"),
    (30.0, "#ef9a9a"),
    (0.0, "#afb42b"),
)

# Halos drawn under an overload (the NAD's ``--signal-overload``, the
# constraint's brick orange — test_overflow_overlay pins it to tokens.css)
# and a low-margin line.
OVERLOAD_HALO = "#d65616"
LOW_MARGIN_HALO = "#ffd54f"

BACKBONE_GROUP = "cs4g_constrained_path"

# Graphviz outputs that are not inputs: the layout recomputes them.
_NODE_OUTPUTS = frozenset({"name", "pos", "width", "height"})
_EDGE_OUTPUTS = frozenset({"tail", "head", "pos", "lp", "xlp", "head_lp", "tail_lp"})

_MODEL_RE = re.compile(r"const MODEL = (\{.*?\});\s*\n", re.DOTALL)
_TITLE_RE = re.compile(r"<title>(.*?)</title>", re.DOTALL)
_KV_RE = re.compile(r"(\d+(?:\.\d+)?)\s*kV\s*$", re.IGNORECASE)
_NUMBER_RE = re.compile(r"^\s*(-?\d+(?:\.\d+)?)\s*$")
_LEADING_NUMBER_RE = re.compile(r"^(\s*)(-?\d+(?:\.\d+)?)")

_CACHE: "OrderedDict[tuple, str]" = OrderedDict()
_CACHE_SIZE = 16


def relayout_for_network(path: str, html: str, network_service: Any) -> str:
    """``relayout_overflow_file`` named and coloured from the loaded
    network (display names, nominal voltages); either may be missing."""
    from expert_backend.services.overflow_labels import overflow_node_names

    voltages: Mapping[str, float] = {}
    try:
        if network_service.network is not None:
            voltages = network_service.get_nominal_voltages()
    except Exception:
        logger.warning("Overflow relayout: nominal voltages unavailable", exc_info=True)
    return relayout_overflow_file(path, html, overflow_node_names(network_service), voltages)


def relayout_overflow_file(
    path: str,
    html: str,
    names: Mapping[str, str] | None = None,
    nominal_voltages: Mapping[str, float] | None = None,
) -> str:
    """``relayout_overflow_html`` of the file at ``path`` (whose content is
    ``html``), cached on the file's identity: ``dot`` runs once per file."""
    try:
        st = os.stat(path)
        key = (os.path.realpath(path), st.st_mtime_ns, st.st_size, len(names or ()))
    except OSError:
        return relayout_overflow_html(html, names, nominal_voltages)
    cached = _CACHE.get(key)
    if cached is not None:
        _CACHE.move_to_end(key)
        return cached
    out = relayout_overflow_html(html, names, nominal_voltages)
    _CACHE[key] = out
    while len(_CACHE) > _CACHE_SIZE:
        _CACHE.popitem(last=False)
    return out


def relayout_overflow_html(
    html: str,
    names: Mapping[str, str] | None = None,
    nominal_voltages: Mapping[str, float] | None = None,
) -> str:
    """Return ``html`` laid out again (see the module docstring), or
    ``html`` itself when that is not possible."""
    if MARKER in html:
        return html
    match = _MODEL_RE.search(html)
    if not match:
        return html
    try:
        model = json.loads(match.group(1))
        title_match = _TITLE_RE.search(html)
        title = title_match.group(1).strip() if title_match else "Overflow graph"
        graph = build_dot_graph(model, names or {}, nominal_voltages or {})
        from alphaDeesp.core.interactive_html import build_interactive_html

        out = build_interactive_html(graph, prog="dot", title=title)
        return finish_html(out)
    except Exception:
        logger.warning("Overflow relayout failed, serving the recommender's layout", exc_info=True)
        return html


# ----------------------------------------------------------------------
# Graph
# ----------------------------------------------------------------------

def build_dot_graph(
    model: Mapping[str, Any],
    names: Mapping[str, str],
    nominal_voltages: Mapping[str, float],
) -> Any:
    """A ``pydot`` digraph of ``model`` restyled for the app."""
    import pydot

    graph = pydot.Dot(graph_type="digraph", strict=False)
    graph.set_graph_defaults(fontname=_FONT)
    graph.set_node_defaults(fontname=_FONT)
    graph.set_edge_defaults(fontname=_FONT)

    nodes, edges = in_steady_order(model)
    for node in nodes:
        name = node["name"]
        attrs = node_attrs(name, node.get("attrs", {}), names, nominal_voltages)
        graph.add_node(pydot.Node(_node_id(name), **_dot_attrs(attrs)))

    max_report = max((abs(_report(e.get("attrs", {})) or 0.0) for e in edges), default=0.0)
    for edge in edges:
        attrs = edge_attrs(edge.get("attrs", {}), max_report)
        graph.add_edge(pydot.Edge(
            _node_id(edge["source"]), _node_id(edge["target"]),
            **_dot_attrs(attrs),
        ))
    return graph


def _dot_attrs(attrs: Mapping[str, Any]) -> dict[str, Any]:
    """``attrs`` as the strings dot reads. Typed ``Any`` so mypy does not
    match the ``**`` against pydot's ``obj_dict`` parameter."""
    return {k: str(v) for k, v in attrs.items()}


def node_attrs(
    name: str,
    raw: Mapping[str, Any],
    names: Mapping[str, str],
    nominal_voltages: Mapping[str, float],
) -> dict[str, Any]:
    attrs = {k: v for k, v in raw.items() if k not in _NODE_OUTPUTS}
    if raw.get("shape") == "point":
        # A collapsed red-loop node: a dot, no label — keep its size.
        for k in ("width", "height"):
            if k in raw:
                attrs[k] = raw[k]
        return attrs

    old_label = str(raw.get("label") or name)
    label = names.get(name) or old_label
    attrs["label"] = wrap_label(label)
    attrs["fontsize"] = _NODE_FONT_SIZE
    attrs["margin"] = "0.06,0.02"
    attrs["penwidth"] = _NODE_PENWIDTH
    color = voltage_color(nominal_voltages.get(name), old_label, label)
    if color:
        attrs["color"] = color
    if _flag(raw.get("on_constrained_path")):
        attrs["group"] = BACKBONE_GROUP
    return attrs


def edge_attrs(raw: Mapping[str, Any], max_report: float) -> dict[str, Any]:
    attrs = {k: v for k, v in raw.items() if k not in _EDGE_OUTPUTS}
    color = str(attrs.get("color") or "")
    if ":" in color:
        # "X:yellow:X" — the recommender's highlight of an overload / a
        # low-margin line; the halo says it now (see finish_html).
        attrs["color"] = color.split(":", 1)[0]
    report = _report(raw)
    if report is not None and max_report > 0:
        width = max(_MIN_PENWIDTH, _MAX_PENWIDTH * math.sqrt(abs(report) / max_report))
        attrs["penwidth"] = f"{width:.2f}"
        # Graphviz grows the arrowhead with the stroke: keep it in scale.
        attrs["arrowsize"] = f"{min(1.0, 2.4 / width):.2f}" if width > 2.4 else "1"
    label = attrs.get("label")
    if label is not None:
        label = report_label(str(label))
        # The model keeps an HTML label (an overload's) without its <…>.
        attrs["label"] = f"<{label}>" if "<" in label else label
    attrs["fontsize"] = _EDGE_FONT_SIZE
    return attrs


def report_label(label: str) -> str:
    """``29`` → ``+29 MW``; the report leading an overload's HTML label
    (``-533 <BR/> <B>108%</B> → 0%``) likewise."""
    m = _NUMBER_RE.match(label)
    if m:
        return _signed_mw(m.group(1))
    if "<" in label:
        return _LEADING_NUMBER_RE.sub(lambda mm: mm.group(1) + _signed_mw(mm.group(2)), label, count=1)
    return label


def wrap_label(name: str) -> str:
    """One line, or two (``\\n``, DOT's line break) split after the " / " nearest the middle
    — the substations a nameless bus ties — else at the middle space."""
    if len(name) <= _ONE_LINE_MAX:
        return name
    middle = len(name) / 2
    slashes = [m.end() for m in re.finditer(r" / ", name)]
    spaces = [m.start() for m in re.finditer(r" ", name)]
    candidates = slashes or spaces
    if not candidates:
        return name
    cut = min(candidates, key=lambda i: abs(i - middle))
    first, second = name[:cut].rstrip(), name[cut:].lstrip()
    if not first or not second:
        return name
    return f"{first}\\n{second}"


def voltage_color(nominal_kv: float | None, *labels: str) -> str | None:
    """The NAD colour of a voltage, from ``nominal_kv`` else the ``…kV``
    ending a label; ``None`` when unknown."""
    kv = nominal_kv
    if kv is None:
        for label in labels:
            m = _KV_RE.search(label or "")
            if m:
                kv = float(m.group(1))
                break
    if kv is None:
        return None
    for low, color in _NAD_VOLTAGE_COLORS:
        if kv >= low:
            return color
    return None


# ----------------------------------------------------------------------
# SVG
# ----------------------------------------------------------------------

def finish_html(html: str) -> str:
    """Flatten the two-line labels ``dot`` echoes into ``data-attr-label``
    and the model, add the overload / low-margin halos, mark the HTML."""
    html = re.sub(
        r'(data-attr-label="[^"]*")',
        lambda m: m.group(1).replace("\\n", " "),
        html,
    )
    model_match = _MODEL_RE.search(html)
    if model_match:
        model = json.loads(model_match.group(1))
        for node in model.get("nodes", []):
            attrs = node.get("attrs", {})
            if isinstance(attrs.get("label"), str):
                attrs["label"] = attrs["label"].replace("\\n", " ")
        html = (html[: model_match.start(1)] + json.dumps(model)
                + html[model_match.end(1):])
    html = add_halos(html)
    return html.replace("<!doctype html>", "<!doctype html>\n" + MARKER, 1)


def add_halos(html: str) -> str:
    """A wide translucent stroke under every overload (brick orange) and
    low-margin line (yellow), as the NAD halos them."""
    svg_match = re.search(r"<svg[^>]*>.*?</svg>", html, re.DOTALL)
    if not svg_match:
        return html
    parser = etree.XMLParser(remove_blank_text=False, recover=True)
    root = etree.fromstring(svg_match.group(0).encode("utf-8"), parser)
    if root is None:
        return html
    changed = False
    for edge in _edges(root):
        # The recommender draws the overloaded line black, flagged or not.
        overload = (_flag(edge.get("data-attr-is_overload"))
                    or (edge.get("data-attr-color") or "").split(":", 1)[0] == "black")
        if not overload and not _flag(edge.get("data-attr-is_monitored")):
            continue
        path = next(iter(edge.iter("{*}path")), None)
        if path is None:
            continue
        width = _float(path.get("stroke-width"), 1.0)
        halo = etree.Element(path.tag)
        halo.set("class", "cs4g-halo " + ("cs4g-halo-overload" if overload else "cs4g-halo-low-margin"))
        halo.set("d", path.get("d", ""))
        halo.set("fill", "none")
        halo.set("stroke", OVERLOAD_HALO if overload else LOW_MARGIN_HALO)
        halo.set("stroke-width", f"{width + (12 if overload else 8):.2f}")
        # Denser under an overload: the constraint reads brick, not salmon.
        halo.set("stroke-opacity", "0.85" if overload else "0.55")
        halo.set("stroke-linecap", "round")
        path.addprevious(halo)
        changed = True
    if not changed:
        return html
    new_svg = etree.tostring(root, encoding="unicode")
    return html[: svg_match.start()] + new_svg + html[svg_match.end():]


def _edges(root: Any) -> Iterable[Any]:
    for g in root.iter("{*}g"):
        if "edge" in (g.get("class") or "").split():
            yield g


# ----------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------

def _report(attrs: Mapping[str, Any]) -> float | None:
    raw = attrs.get("capacity")
    if raw is None:
        m = _NUMBER_RE.match(str(attrs.get("label") or ""))
        raw = m.group(1) if m else None
    try:
        value = float(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None
    if value is None or math.isnan(value):
        return None
    return value


def _signed_mw(number: str) -> str:
    value = float(number)
    text = number.lstrip("-")
    if value > 0:
        return f"+{text} MW"
    if value < 0:
        return f"-{text} MW"
    return f"{text} MW"


def _flag(value: Any) -> bool:
    return value is True or (isinstance(value, str) and value.strip().lower() == "true")


def _float(raw: Any, default: float) -> float:
    try:
        return float(raw)
    except (TypeError, ValueError):
        return default


def _node_id(name: str) -> str:
    """``pydot`` quotes an id when needed but reads ``a:b`` as a port."""
    return f'"{name}"' if ":" in name else name
