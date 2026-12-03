# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Overflow graph laid out again through the real graphviz ``dot`` — the
graphviz CI lane (``.github/workflows/test.yml``) runs it."""
from __future__ import annotations

import json
import re
import shutil

import networkx as nx
import pytest

pydot = pytest.importorskip("pydot")
if shutil.which("dot") is None:
    pytest.skip("graphviz `dot` not installed", allow_module_level=True)

from alphaDeesp.core.interactive_html import build_interactive_html  # noqa: E402

from expert_backend.services.overflow_relayout import (  # noqa: E402
    MARKER,
    OVERLOAD_HALO,
    relayout_overflow_html,
)

PIQUAGE = "Piquage PRAGNERES / Subestación de Sabiñánigo 225kV"


def _upstream_html() -> str:
    """A small overflow graph drawn the recommender's way: a constrained
    path A → B → C → D with an overload on B → C, side branches pulling
    the path sideways."""
    g = nx.MultiDiGraph()
    cp = {"on_constrained_path": "True"}
    g.add_node("A", label="virtual_a 225kV", color="darkgreen", **cp)
    g.add_node("B", label="B 225kV", color="darkgreen", **cp)
    g.add_node("C", label="C 400kV", color="red", **cp)
    g.add_node("D", label="D 225kV", color="darkgreen", **cp)
    for side in ("S1", "S2", "S3"):
        g.add_node(side, label=f"{side} 225kV", color="darkgreen")
    g.add_edge("A", "B", name="L_AB", color="blue", label="-200", capacity="-200.0", **cp)
    g.add_edge("B", "C", name="L_BC", color='"black:yellow:black"', capacity="-400.0",
               label="< -400 <BR/>  <B>108%</B>  → 0%>", is_overload="True",
               is_monitored="True", fontcolor="darkred", penwidth="15.0", **cp)
    g.add_edge("C", "D", name="L_CD", color="blue", label="-190", capacity="-190.0", **cp)
    g.add_edge("S1", "A", name="L_S1A", color="coral", label="50", capacity="50.0")
    g.add_edge("S1", "C", name="L_S1C", color="coral", label="9", capacity="9.0")
    g.add_edge("S2", "B", name="L_S2B", color="coral", label="30", capacity="30.0")
    g.add_edge("S3", "D", name="L_S3D", color="coral", label="4", capacity="4.0")
    return build_interactive_html(nx.drawing.nx_pydot.to_pydot(g), prog="dot", title="g_overflow_print.html")


def _node_x(html: str, name: str) -> float:
    m = re.search(rf'<g id="node\d+" class="node" data-name="{name}".*?<ellipse[^>]*cx="([-\d.]+)"', html, re.DOTALL)
    assert m, name
    return float(m.group(1))


def _model(html: str) -> dict:
    return json.loads(re.search(r"const MODEL = (\{.*?\});\s*\n", html, re.DOTALL).group(1))


@pytest.fixture(scope="module")
def relaid() -> tuple[str, str]:
    upstream = _upstream_html()
    return upstream, relayout_overflow_html(upstream, {"A": PIQUAGE}, {"C": 400.0})


def test_the_constrained_path_is_a_straight_backbone(relaid) -> None:
    _, out = relaid
    xs = [_node_x(out, n) for n in ("A", "B", "C", "D")]
    assert max(xs) - min(xs) < 1.0


def test_nodes_read_by_display_name_and_voltage_colour(relaid) -> None:
    _, out = relaid
    node_a = re.search(r'data-name="A".*?</g>', out, re.DOTALL).group(0)
    assert 'data-attr-label="Piquage PRAGNERES / Subestación de Sabiñánigo 225kV"' in node_a
    lines = re.findall(r"<text[^>]*>([^<]*)</text>", node_a)
    assert lines == ["Piquage PRAGNERES /", "Subestación de Sabiñánigo 225kV"]
    assert "Helvetica" in node_a
    node_c = re.search(r'data-name="C".*?</g>', out, re.DOTALL).group(0)
    assert 'stroke="#d32f2f"' in node_c and 'stroke-width="3.5"' in node_c


def test_the_overload_is_one_stroke_under_an_orange_halo(relaid) -> None:
    upstream, out = relaid
    before = re.search(r'data-attr-name="L_BC".*?</g>', upstream, re.DOTALL).group(0)
    after = re.search(r'data-attr-name="L_BC".*?</g>', out, re.DOTALL).group(0)
    assert before.count("<path") == 3  # black / yellow / black
    assert after.count("<path") == 2   # halo + the line
    assert f'stroke="{OVERLOAD_HALO}"' in after
    assert "-400 MW" in after.replace("&#45;", "-")


def test_reports_read_in_mw_and_widths_follow_the_square_root(relaid) -> None:
    _, out = relaid
    model = _model(out)
    by_name = {e["attrs"]["name"]: e["attrs"] for e in model["edges"]}
    assert by_name["L_S1A"]["label"] == "+50 MW"
    assert by_name["L_AB"]["label"] == "-200 MW"
    assert float(by_name["L_BC"]["penwidth"]) == pytest.approx(8.0)
    assert float(by_name["L_S2B"]["penwidth"]) == pytest.approx(8.0 * (30 / 400) ** 0.5, abs=0.01)
    assert float(by_name["L_S3D"]["penwidth"]) == pytest.approx(1.2)  # the floor


def test_the_viewer_contract_is_kept(relaid) -> None:
    upstream, out = relaid
    assert MARKER in out
    before, after = _model(upstream), _model(out)
    assert sorted(n["name"] for n in before["nodes"]) == sorted(n["name"] for n in after["nodes"])
    assert sorted(e["attrs"]["name"] for e in before["edges"]) == sorted(e["attrs"]["name"] for e in after["edges"])
    # Layer membership (constrained path, overloads…) is unchanged.
    def layers(model: dict) -> dict:
        return {layer["key"]: (len(layer.get("nodes", [])), len(layer.get("edges", [])))
                for layer in model["layers"]}
    assert layers(before) == layers(after)
    # SVG edge ids still match the model's (the dim / pin logic reads them).
    for edge in after["edges"]:
        svg_edge = re.search(rf'<g id="{edge["id"]}" class="edge" data-source="([^"]*)" data-target="([^"]*)"', out)
        assert svg_edge and svg_edge.groups() == (edge["source"], edge["target"])
    # Laying it out twice changes nothing.
    assert relayout_overflow_html(out, {"A": PIQUAGE}) is out
