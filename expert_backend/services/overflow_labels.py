# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Overflow-graph nodes named the way every other view names them.

The recommender labels an overflow-graph node with its voltage level's
name, else its raw id (``virtual_relation_8423568_a_0-225 225kV``). The
NAD, the SLD and the action cards name the same voltage level by the
display-name rule (``VoltageLevelNames``: a nameless bus by the
substations it ties, ``Piquage PRAGNERES / Subestación de Sabiñánigo
225kV``). ``relabel_overflow_nodes`` rewrites each node's label to that
name when the HTML is served, so the graph reads like the rest of the app
(the fallback when ``overflow_relayout`` could not run ``dot``).

Graphviz sized each node for its original label: a longer name is set
smaller, on two lines when it is much longer, so it stays inside its node.
``data-attr-label`` carries the name too — the viewer's tooltip and
selection panel list it, and the overlay's search matches it.
"""
from __future__ import annotations

import logging
import re
from typing import Any, Mapping

from lxml import etree

logger = logging.getLogger(__name__)

# Old/new label length ratio under which the name goes on two lines.
_TWO_LINES_BELOW = 0.75
# Smallest font, as a fraction of graphviz's; a longer line is cut with "…".
_MIN_FONT_RATIO = 0.6
_DEFAULT_FONT_SIZE = 10.0


def overflow_node_names(network_service: Any) -> dict[str, str]:
    """``{voltage level id: display name}`` of the loaded network, or ``{}``."""
    try:
        if network_service.network is None:
            return {}
        return network_service.get_voltage_level_names()
    except Exception:
        logger.warning("Overflow labels: display names unavailable", exc_info=True)
        return {}


def relabel_overflow_nodes(html: str, names: Mapping[str, str]) -> str:
    """Return ``html`` with every node whose ``data-name`` has a display
    name in ``names`` labelled by it. Unchanged when nothing applies."""
    if not names:
        return html
    svg_match = re.search(r"<svg[^>]*>.*?</svg>", html, re.DOTALL)
    if not svg_match:
        return html
    parser = etree.XMLParser(remove_blank_text=False, recover=True)
    svg_root = etree.fromstring(svg_match.group(0).encode("utf-8"), parser)
    if svg_root is None:
        return html

    changed = False
    for node in svg_root.iter("{*}g"):
        if "node" not in (node.get("class") or "").split():
            continue
        name = names.get(node.get("data-name") or "")
        if name and _relabel_node(node, name):
            changed = True
    if not changed:
        return html
    new_svg = etree.tostring(svg_root, encoding="unicode")
    return html[: svg_match.start()] + new_svg + html[svg_match.end():]


def _relabel_node(node: Any, name: str) -> bool:
    texts = list(node.iter("{*}text"))
    if len(texts) != 1:
        return False  # no label, or one graphviz already split: leave it
    text = texts[0]
    old = (text.text or "").strip()
    if not old or old == name:
        return False

    node.set("data-attr-label", name)
    size = _float(text.get("font-size"), _DEFAULT_FONT_SIZE)
    ratio = len(old) / len(name)
    if ratio >= _TWO_LINES_BELOW:
        text.text = name
        if ratio < 1:
            text.set("font-size", _fmt(size * ratio))
        return True

    lines = _split_in_two(name)
    if lines is None:
        text.text = _fit(name, old, size, text)
        return True
    longest = max(len(line) for line in lines)
    scale = max(_MIN_FONT_RATIO, min(1.0, len(old) / longest))
    text.set("font-size", _fmt(size * scale))
    max_chars = int(len(old) / _MIN_FONT_RATIO)
    tspan_tag = text.tag[: -len("text")] + "tspan"  # keeps the SVG namespace
    text.text = None
    for line, dy in zip(lines, ("-0.55em", "1.15em")):
        tspan = etree.SubElement(text, tspan_tag)
        tspan.set("x", text.get("x", "0"))
        tspan.set("dy", dy)
        tspan.text = _cut(line, max_chars)
    return True


def _fit(name: str, old: str, size: float, text: Any) -> str:
    """One unsplittable line: smaller, then cut."""
    scale = max(_MIN_FONT_RATIO, len(old) / len(name))
    text.set("font-size", _fmt(size * scale))
    return _cut(name, int(len(old) / _MIN_FONT_RATIO))


def _split_in_two(name: str) -> tuple[str, str] | None:
    """Break after the " / " nearest the middle (the substations a nameless
    bus ties), else at the space nearest the middle."""
    middle = len(name) / 2
    slashes = [m.end() for m in re.finditer(r" / ", name)]
    spaces = [m.start() for m in re.finditer(r" ", name)]
    candidates = slashes or spaces
    if not candidates:
        return None
    cut = min(candidates, key=lambda i: abs(i - middle))
    first, second = name[:cut].rstrip(), name[cut:].lstrip()
    if not first or not second:
        return None
    return first, second


def _cut(line: str, max_chars: int) -> str:
    if len(line) <= max_chars:
        return line
    return line[: max(1, max_chars - 1)].rstrip() + "…"


def _float(raw: str | None, default: float) -> float:
    try:
        return float(raw) if raw is not None else default
    except ValueError:
        return default


def _fmt(v: float) -> str:
    return f"{v:.2f}".rstrip("0").rstrip(".")
