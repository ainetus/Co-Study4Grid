# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Readability controls of the overflow viewer (font, report labels,
report threshold, passive-chain folding), injected with the overlay."""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

from expert_backend.services.overflow_overlay import inject_overlay
from expert_backend.services.overflow_readability import (
    DELTA_NEGATIVE,
    DELTA_POSITIVE,
    FONT_STACK,
    READABILITY_BLOCK,
    SCRIPT_ID,
    STYLE_ID,
)

_BASE_HTML = (
    '<!doctype html><html><head><title>x</title></head>'
    '<body><div id="stage"><svg></svg></div></body></html>'
)
_FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src"


def _script() -> str:
    return re.search(rf'<script id="{SCRIPT_ID}">([\s\S]*?)</script>', READABILITY_BLOCK).group(1)


def test_injected_once_with_the_overlay() -> None:
    out = inject_overlay(inject_overlay(_BASE_HTML))
    assert out.count(f'<style id="{STYLE_ID}">') == 1
    assert out.count(f'<script id="{SCRIPT_ID}">') == 1
    assert out.index('<script id="cs4g-overlay-script">') < out.index(f'<script id="{SCRIPT_ID}">')


def test_every_placeholder_is_filled() -> None:
    assert not re.search(r"__[A-Z_]+__", READABILITY_BLOCK)
    assert f"coral: '{DELTA_POSITIVE}', blue: '{DELTA_NEGATIVE}'" in READABILITY_BLOCK


def test_svg_text_takes_the_apps_font() -> None:
    index_css = (_FRONTEND / "index.css").read_text(encoding="utf-8")
    assert f"font-family: {FONT_STACK};" in index_css
    assert f"#stage svg text {{ font-family: {FONT_STACK} !important; }}" in READABILITY_BLOCK


def test_report_labels_get_an_outline_of_the_canvas_colour() -> None:
    assert "paint-order: stroke" in READABILITY_BLOCK
    assert 'html[data-cs4g-theme="dark"] #stage svg g.edge text' in READABILITY_BLOCK


def test_threshold_dims_edges_under_it_but_never_an_overload() -> None:
    script = _script()
    assert "data-threshold" in script and "Dim reports under" in script
    assert "data-attr-capacity" in script
    assert "flag(g.getAttribute('data-attr-is_overload'))" in script
    # A node dims when every edge it has is under the threshold.
    assert "adj.every(function(a) { return isBelow(a.edge); })" in script


def test_passive_chains_fold_into_one_line_and_unfold_on_click() -> None:
    script = _script()
    # Passive: under 1 MW, not a hub, exactly two edges.
    assert "PASSIVE_FLOOR_MW = 1.0" in script
    assert "adj.length !== 2" in script
    # Hidden with visibility (the pin overlay still measures them), the
    # chain's own strokes joined.
    assert "cs4g-folded" in script
    assert "#stage svg .cs4g-folded { visibility: hidden; pointer-events: none; }" in READABILITY_BLOCK
    assert "replace(/^\\s*M/, 'L')" in script
    assert "badge.addEventListener('click'" in script and "unfold(f)" in script


def test_section_sits_above_the_selection_box() -> None:
    script = _script()
    assert "section.id = 'cs4g-readability'" in script
    assert "=== 'selection'" in script and "sidebar.insertBefore(section, selectionHeader)" in script


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_script_parses_as_javascript(tmp_path: Path) -> None:
    path = tmp_path / "readability.js"
    path.write_text(_script(), encoding="utf-8")
    result = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
