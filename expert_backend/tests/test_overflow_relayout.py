# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Overflow graph laid out again for the app — the parts that need no
``dot`` (graph building, attributes, labels, halos, fallbacks, cache).
``test_overflow_relayout_dot.py`` runs the real layout."""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from expert_backend.services import overflow_relayout as relayout
from expert_backend.services.overflow_relayout import (
    BACKBONE_GROUP,
    LOW_MARGIN_HALO,
    MARKER,
    OVERLOAD_HALO,
    add_halos,
    build_dot_graph,
    edge_attrs,
    finish_html,
    node_attrs,
    relayout_for_network,
    relayout_overflow_file,
    relayout_overflow_html,
    report_label,
    voltage_color,
    wrap_label,
)

PIQUAGE = "Piquage PRAGNERES / Subestación de Sabiñánigo 225kV"


def _model() -> dict:
    return {
        "nodes": [
            {"name": "VL_a", "attrs": {
                "name": "VL_a", "label": "virtual_relation_1_a 225kV", "color": "darkgreen",
                "pos": "1,2", "width": "1.9", "height": "0.5", "penwidth": "2",
                "on_constrained_path": "True", "is_hub": "False", "shape": "oval"}},
            {"name": "VL_b", "attrs": {
                "name": "VL_b", "label": "\\N", "color": "red", "shape": "diamond", "is_hub": "True"}},
            {"name": "VL_p", "attrs": {
                "name": "VL_p", "label": "ROUSSON 225kV", "shape": "point",
                "width": "0.05", "height": "0.05"}},
        ],
        "edges": [
            {"id": "edge1", "source": "VL_a", "target": "VL_b", "attrs": {
                "tail": 0, "head": 1, "capacity": "-400.0", "color": "black:yellow:black",
                "label": "-400 <BR/>  <B>108%</B>  → 0%", "is_overload": "True",
                "name": "line_1", "penwidth": "15.0", "pos": "e,1,2 3,4", "lp": "5,6"}},
            {"id": "edge2", "source": "VL_b", "target": "VL_p", "attrs": {
                "capacity": "100.0", "color": "coral", "label": "100", "name": "line_2"}},
            {"id": "edge3", "source": "VL_p", "target": "VL_a", "attrs": {
                "capacity": "1.0", "color": "blue", "label": "-1", "name": "line_3"}},
        ],
    }


def _html(model: dict | None = None) -> str:
    model = model if model is not None else _model()
    return (
        "<!doctype html>\n<html><head><title>g_overflow_print.html</title></head><body>"
        '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><g class="graph"></g></svg>'
        f"<script>\nconst MODEL = {json.dumps(model)};\n</script></body></html>"
    )


# ----------------------------------------------------------------------
# Labels and colours
# ----------------------------------------------------------------------

@pytest.mark.parametrize("raw, expected", [
    ("29", "+29 MW"),
    ("-62", "-62 MW"),
    ("0", "0 MW"),
    ("12.5", "+12.5 MW"),
    ("-533 <BR/>  <B>108%</B>  → 0%", "-533 MW <BR/>  <B>108%</B>  → 0%"),
    (" 80 <BR/>  80% → <B>92%</B> ", " +80 MW <BR/>  80% → <B>92%</B> "),
    ("n/a", "n/a"),
])
def test_reports_read_in_signed_mw(raw: str, expected: str) -> None:
    assert report_label(raw) == expected


def test_a_long_name_goes_on_two_lines_at_the_slash() -> None:
    assert wrap_label("NEMOURS 225kV") == "NEMOURS 225kV"
    assert wrap_label(PIQUAGE) == "Piquage PRAGNERES /\\nSubestación de Sabiñánigo 225kV"
    assert wrap_label("Subestación eléctrica de Sabiñánigo 225kV") == (
        "Subestación eléctrica\\nde Sabiñánigo 225kV")
    assert wrap_label("X" * 40) == "X" * 40


@pytest.mark.parametrize("kv, colour", [
    (400.0, "#d32f2f"), (380.0, "#d32f2f"), (225.0, "#2e7d32"), (150.0, "#00acc1"),
    (90.0, "#e65100"), (63.0, "#9c27b0"), (45.0, "#ef9a9a"), (20.0, "#afb42b"),
])
def test_voltage_takes_the_nads_colour(kv: float, colour: str) -> None:
    assert voltage_color(kv) == colour


def test_voltage_read_from_the_label_when_not_given() -> None:
    assert voltage_color(None, "\\N", "NEMOURS 225kV") == "#2e7d32"
    assert voltage_color(None, "GURREA 400 kV") == "#d32f2f"
    assert voltage_color(None, ".ARAG 7") is None


# ----------------------------------------------------------------------
# Graph attributes
# ----------------------------------------------------------------------

def test_a_node_is_named_ringed_and_sized_again() -> None:
    raw = _model()["nodes"][0]["attrs"]
    attrs = node_attrs("VL_a", raw, {"VL_a": PIQUAGE}, {})
    assert attrs["label"] == wrap_label(PIQUAGE)
    assert attrs["color"] == "#2e7d32"
    assert attrs["penwidth"] == "3.5"
    assert attrs["group"] == BACKBONE_GROUP
    # Layout outputs go: dot sizes the node for its new label.
    assert not {"pos", "width", "height", "name"} & attrs.keys()
    # The flags the viewer's layers read stay.
    assert attrs["on_constrained_path"] == "True" and attrs["is_hub"] == "False"


def test_a_node_off_the_constrained_path_is_not_in_the_backbone() -> None:
    raw = _model()["nodes"][1]["attrs"]
    attrs = node_attrs("VL_b", raw, {}, {"VL_b": 400.0})
    assert "group" not in attrs
    assert attrs["label"] == "\\N"  # graphviz's "the node's name"
    assert attrs["color"] == "#d32f2f"


def test_a_collapsed_red_loop_point_keeps_its_size() -> None:
    raw = _model()["nodes"][2]["attrs"]
    attrs = node_attrs("VL_p", raw, {"VL_p": "Rousson"}, {})
    assert attrs["width"] == "0.05" and attrs["height"] == "0.05"
    assert attrs["label"] == "ROUSSON 225kV"


def test_edge_width_grows_as_the_square_root_of_the_report() -> None:
    def width(capacity: str) -> float:
        return float(edge_attrs({"capacity": capacity, "label": capacity}, 400.0)["penwidth"])

    assert width("-400") == pytest.approx(8.0)
    assert width("100") == pytest.approx(4.0)
    assert width("1") == pytest.approx(1.2)  # the floor
    attrs = edge_attrs({"capacity": "400", "label": "400"}, 400.0)
    assert float(attrs["arrowsize"]) == pytest.approx(0.3)


def test_an_overload_is_one_stroke_with_an_html_label() -> None:
    raw = _model()["edges"][0]["attrs"]
    attrs = edge_attrs(raw, 400.0)
    assert attrs["color"] == "black"
    assert attrs["label"] == "<-400 MW <BR/>  <B>108%</B>  → 0%>"
    assert attrs["name"] == "line_1" and attrs["is_overload"] == "True"
    assert not {"pos", "lp", "tail", "head"} & attrs.keys()


def test_two_processes_lay_the_same_graph_out_alike() -> None:
    """The recommender writes its sets in the order of each process's hashes."""
    model = _model()
    backwards = {"nodes": model["nodes"][::-1], "edges": model["edges"][::-1]}
    assert build_dot_graph(backwards, {}, {}).to_string() == build_dot_graph(model, {}, {}).to_string()


def test_the_dot_graph_quotes_ids_and_keeps_html_labels() -> None:
    dot = build_dot_graph(_model(), {"VL_a": PIQUAGE}, {}).to_string()
    assert "digraph" in dot
    assert f'group="{BACKBONE_GROUP}"' in dot
    assert 'label="Piquage PRAGNERES /\\nSubestación de Sabiñánigo 225kV"' in dot
    assert "label=<-400 MW <BR/>  <B>108%</B>  → 0%>" in dot
    assert "VL_a -> VL_b" in dot
    assert 'fontname=Helvetica' in dot


def test_an_id_with_a_colon_is_not_read_as_a_port() -> None:
    model = {"nodes": [{"name": "a:b", "attrs": {}}, {"name": "c", "attrs": {}}],
             "edges": [{"id": "edge1", "source": "a:b", "target": "c", "attrs": {}}]}
    assert '"a:b" -> c' in build_dot_graph(model, {}, {}).to_string()


# ----------------------------------------------------------------------
# Finishing the HTML
# ----------------------------------------------------------------------

SVG_EDGES = (
    "<!doctype html>\n<html><body>"
    '<svg xmlns="http://www.w3.org/2000/svg"><g class="graph">'
    '<g id="node1" class="node" data-name="VL_a" data-attr-label="Piquage A /\\nB 225kV">'
    '<text>Piquage A /</text><text>B 225kV</text></g>'
    '<g id="edge1" class="edge" data-attr-is_overload="True" data-attr-is_monitored="True">'
    '<path fill="none" stroke="black" stroke-width="8" d="M0,0 L0,10"/></g>'
    '<g id="edge2" class="edge" data-attr-is_monitored="True">'
    '<path fill="none" stroke="coral" stroke-width="2" d="M1,0 L1,10"/></g>'
    '<g id="edge3" class="edge"><path fill="none" stroke="blue" d="M2,0 L2,10"/></g>'
    "</g></svg>"
    '<script>\nconst MODEL = {"nodes": [{"name": "VL_a", "attrs": {"label": "Piquage A /\\\\nB 225kV"}}]};\n</script>'
    "</body></html>"
)


def test_overloads_and_low_margin_lines_get_a_halo_under_them() -> None:
    out = add_halos(SVG_EDGES)
    overload = out.split('id="edge1"')[1].split("</g>")[0]
    assert overload.index("cs4g-halo-overload") < overload.index('stroke="black"')
    assert f'stroke="{OVERLOAD_HALO}"' in overload
    assert 'stroke-width="20.00"' in overload and 'stroke-opacity="0.85"' in overload
    low_margin = out.split('id="edge2"')[1].split("</g>")[0]
    assert f'stroke="{LOW_MARGIN_HALO}"' in low_margin and 'stroke-width="10.00"' in low_margin
    assert 'stroke-opacity="0.55"' in low_margin
    assert "cs4g-halo" not in out.split('id="edge3"')[1]
    black = add_halos(SVG_EDGES.replace('<g id="edge3" class="edge">', '<g id="edge3" class="edge" data-attr-color="black">'))
    assert "cs4g-halo-overload" in black.split('id="edge3"')[1]
    assert add_halos("<html></html>") == "<html></html>"


def test_finishing_flattens_two_line_labels_and_marks_the_html() -> None:
    out = finish_html(SVG_EDGES)
    assert out.startswith("<!doctype html>\n" + MARKER)
    assert 'data-attr-label="Piquage A / B 225kV"' in out
    assert '"label": "Piquage A / B 225kV"' in out
    # The drawn text keeps its two lines.
    assert "<text>Piquage A /</text><text>B 225kV</text>" in out


# ----------------------------------------------------------------------
# Fallbacks and cache
# ----------------------------------------------------------------------

def test_unchanged_without_a_model_or_when_already_relaid_out() -> None:
    bare = "<html><body><svg></svg></body></html>"
    assert relayout_overflow_html(bare) is bare
    marked = "<!doctype html>\n" + MARKER + _html()[len("<!doctype html>\n"):]
    assert relayout_overflow_html(marked) is marked


def test_unchanged_when_dot_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    import alphaDeesp.core.interactive_html as viewer

    def broken(*_args, **_kwargs):
        raise RuntimeError("dot not found")

    monkeypatch.setattr(viewer, "build_interactive_html", broken)
    html = _html()
    assert relayout_overflow_html(html) is html


def _fake_viewer(monkeypatch: pytest.MonkeyPatch) -> list:
    import alphaDeesp.core.interactive_html as viewer

    calls: list = []

    def fake(graph, prog="dot", title=""):
        calls.append((graph.to_string(), prog, title))
        return "<!doctype html>\n<html><body><svg></svg><script>\nconst MODEL = {};\n</script></body></html>"

    monkeypatch.setattr(viewer, "build_interactive_html", fake)
    return calls


def test_the_viewer_is_rebuilt_with_dot_and_the_original_title(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _fake_viewer(monkeypatch)
    out = relayout_overflow_html(_html(), {"VL_a": "Rousson"})
    assert MARKER in out
    graph, prog, title = calls[0]
    assert prog == "dot" and title == "g_overflow_print.html"
    assert "label=Rousson" in graph


def test_a_file_is_relaid_out_once(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    calls = _fake_viewer(monkeypatch)
    relayout._CACHE.clear()
    path = tmp_path / "Overflow_Graph_x.html"
    path.write_text(_html(), encoding="utf-8")
    first = relayout_overflow_file(str(path), _html())
    second = relayout_overflow_file(str(path), _html())
    assert first == second and len(calls) == 1
    # Display names arriving later (the network loaded since) lay it out again.
    relayout_overflow_file(str(path), _html(), {"VL_a": "Rousson"})
    assert len(calls) == 2


def test_names_and_voltages_come_from_the_loaded_network(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    calls = _fake_viewer(monkeypatch)
    relayout._CACHE.clear()
    path = tmp_path / "Overflow_Graph_y.html"
    path.write_text(_html(), encoding="utf-8")
    service = SimpleNamespace(
        network=object(),
        get_voltage_level_names=lambda: {"VL_b": "Rousson"},
        get_nominal_voltages=lambda: {"VL_b": 63.0},
    )
    relayout_for_network(str(path), _html(), service)
    assert "label=Rousson" in calls[0][0] and '"#9c27b0"' in calls[0][0]

    def broken():
        raise RuntimeError("no network")

    relayout._CACHE.clear()
    relayout_for_network(str(path), _html(), SimpleNamespace(
        network=object(), get_voltage_level_names=broken, get_nominal_voltages=broken))
    assert len(calls) == 2  # laid out all the same, unnamed
