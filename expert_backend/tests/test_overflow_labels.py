# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Overflow-graph nodes relabelled by the app's display names."""
from __future__ import annotations

import re
from types import SimpleNamespace

from expert_backend.services.overflow_labels import (
    overflow_node_names,
    relabel_overflow_nodes,
)

HTML = """\
<!doctype html>
<html><head></head><body>
<svg width="400pt" height="400pt" viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg">
  <g class="graph">
    <g id="node1" class="node" data-name="VL_a" data-attr-label="virtual_relation_8423568_a_0-225 225kV" data-attr-pos="10,20">
      <title>VL_a</title>
      <ellipse cx="10" cy="-20" rx="90" ry="18" stroke="darkgreen"/>
      <text text-anchor="middle" x="10" y="-17.5" font-size="10.00">virtual_relation_8423568_a_0-225 225kV</text>
    </g>
    <g id="node2" class="node" data-name="VL_b" data-attr-label="NEMOUL61VLEMA 225kV" data-attr-pos="50,60">
      <title>VL_b</title>
      <ellipse cx="50" cy="-60" rx="70" ry="18" stroke="darkgreen"/>
      <text text-anchor="middle" x="50" y="-57.5" font-size="10.00">NEMOUL61VLEMA 225kV</text>
    </g>
    <g id="node3" class="node" data-name="VL_c" data-attr-pos="90,60">
      <title>VL_c</title>
      <ellipse cx="90" cy="-60" rx="40" ry="18" stroke="red"/>
      <text text-anchor="middle" x="90" y="-57.5" font-size="10.00">GURREA 220kV</text>
    </g>
    <g id="edge1" class="edge" data-source="VL_a" data-target="VL_b">
      <title>VL_a-&gt;VL_b</title>
      <path fill="none" stroke="coral" d="M 10,-20 L 50,-60"/>
      <text x="30" y="-40">29</text>
    </g>
  </g>
</svg>
<script>const MODEL = {};</script>
</body></html>
"""

PIQUAGE = "Piquage PRAGNERES / Subestación de Sabiñánigo 225kV"


def _node(html: str, name: str) -> str:
    m = re.search(rf'<g id="node\d+" class="node" data-name="{name}".*?</text>', html, re.DOTALL)
    assert m, name
    return m.group(0)


def _font_size(node: str) -> float:
    return float(re.search(r'<text[^>]*font-size="([\d.]+)"', node).group(1))


def test_names_a_node_by_its_display_name():
    out = relabel_overflow_nodes(HTML, {"VL_a": PIQUAGE})
    node = _node(out, "VL_a")
    assert f'data-attr-label="{PIQUAGE}"' in node
    assert "virtual_relation_8423568_a_0-225" not in node.split("<title>")[1]
    # 38 → 51 characters: two lines, each shorter than the old label, so
    # graphviz's font size still fits.
    lines = re.findall(r"<tspan[^>]*>([^<]*)</tspan>", node)
    assert lines == ["Piquage PRAGNERES /", "Subestación de Sabiñánigo 225kV"]
    assert _font_size(node) == 10.0


def test_a_slightly_longer_name_stays_on_one_line_set_smaller():
    name = "Subestación eléctrica Pragnères-Sabiñánigo 225kV"  # 38 → 48 characters
    node = _node(relabel_overflow_nodes(HTML, {"VL_a": name}), "VL_a")
    assert node.endswith(f">{name}</text>")
    assert _font_size(node) == round(10 * 38 / 48, 2)


def test_a_much_longer_name_goes_on_two_lines_split_at_the_slash():
    out = relabel_overflow_nodes(HTML, {"VL_b": "Piquage NEMOURS / VILLEMANDEUR 225kV"})
    node = _node(out, "VL_b") + "</text>"
    lines = re.findall(r"<tspan[^>]*>([^<]*)</tspan>", out)
    assert lines == ["Piquage NEMOURS /", "VILLEMANDEUR 225kV"]
    assert 'data-attr-label="Piquage NEMOURS / VILLEMANDEUR 225kV"' in node
    assert _font_size(node) >= 6.0


def test_leaves_nodes_without_a_display_name_and_the_edges_alone():
    out = relabel_overflow_nodes(HTML, {"VL_a": PIQUAGE})
    assert _node(out, "VL_c").endswith(">GURREA 220kV</text>")
    assert re.search(r"<text[^>]*>29</text>", out)
    assert "<script>const MODEL = {};</script>" in out


def test_unchanged_when_nothing_applies():
    assert relabel_overflow_nodes(HTML, {}) is HTML
    assert relabel_overflow_nodes(HTML, {"UNKNOWN": "x"}) is HTML
    assert relabel_overflow_nodes(HTML, {"VL_c": "GURREA 220kV"}) is HTML


def test_names_come_from_the_loaded_network():
    service = SimpleNamespace(network=object(), get_voltage_level_names=lambda: {"VL_a": PIQUAGE})
    assert overflow_node_names(service) == {"VL_a": PIQUAGE}
    assert overflow_node_names(SimpleNamespace(network=None)) == {}

    def broken():
        raise RuntimeError("boom")
    assert overflow_node_names(SimpleNamespace(network=object(), get_voltage_level_names=broken)) == {}
