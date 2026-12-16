# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""The overflow viewer in the app's colours, injected with the overlay.

* **Flow redispatch** in the NAD's Impacts palette (``DELTA_*``): upstream
  draws it coral / blue. Its edges and their legend swatches are repainted;
  edges only — a coral NODE is a production.
* **The structural swatches** as the Geo view's legend draws them
  (``OverflowGeoLayersPanel.tsx``): the constrained path in the colours of
  its lines — the overload black, the negative reports blue — and an
  overload black within the constraint's brick orange (``OVERLOAD_HALO``,
  the relayout's halo, tokens.css ``--signal-overload``). A swatch follows
  its layer's checkbox (``layer-`` + the layer key).
* **The overloaded line stays black in both themes** — cut, out of the
  computation. On the dark canvas its brick halo keeps it in sight, and its
  arrowhead, past the halo, takes an outline of the halo's colour.
"""
from __future__ import annotations

from expert_backend.services.overflow_readability import DELTA_NEGATIVE, DELTA_POSITIVE
from expert_backend.services.overflow_relayout import OVERLOAD_HALO

STYLE_ID = "cs4g-palette-style"

# The overloaded line, black in both themes (tokens.css
# --signal-overflow-overload-line).
OVERLOAD_LINE = "#000000"

_PATH = "#sidebar #layer-semantic-on-constrained-path + .swatch"
_OVERLOAD = "#sidebar #layer-semantic-is-overload + .swatch"
_DARK = 'html[data-cs4g-theme="dark"]'

PALETTE_BLOCK = f"""<style id="{STYLE_ID}">
  #stage svg g.edge path[stroke="coral"],
  #stage svg g.edge polygon[stroke="coral"] {{ stroke: {DELTA_POSITIVE}; }}
  #stage svg g.edge polygon[fill="coral"] {{ fill: {DELTA_POSITIVE}; }}
  #stage svg g.edge path[stroke="blue"],
  #stage svg g.edge polygon[stroke="blue"] {{ stroke: {DELTA_NEGATIVE}; }}
  #stage svg g.edge polygon[fill="blue"] {{ fill: {DELTA_NEGATIVE}; }}
  #sidebar .swatch[style="background:coral"] {{ background: {DELTA_POSITIVE} !important; }}
  #sidebar .swatch[style="background:blue"] {{ background: {DELTA_NEGATIVE} !important; }}
  {_PATH} {{ background: linear-gradient(90deg, {OVERLOAD_LINE} 50%, {DELTA_NEGATIVE} 50%) !important; }}
  {_OVERLOAD} {{
    background: {OVERLOAD_LINE} !important;
    border-color: {OVERLOAD_HALO} !important;
    box-shadow: 0 0 0 1px {OVERLOAD_HALO};
  }}
  {_PATH} svg, {_OVERLOAD} svg {{ display: none; }}
  {_DARK} #stage svg g.edge polygon[fill="black"],
  {_DARK} #stage svg g.edge polygon[fill="#000000"] {{ stroke: {OVERLOAD_HALO} !important; }}
</style>
"""

__all__ = ["DELTA_NEGATIVE", "DELTA_POSITIVE", "OVERLOAD_HALO", "PALETTE_BLOCK", "STYLE_ID"]
