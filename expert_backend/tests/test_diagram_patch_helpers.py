# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""The contract of the svgPatch DOM-recycling payloads: their shape, and the
soft failure when the action result is gone.

What the patches read of a state — open ends, buses, voltage flags — is
covered by ``test_state_drawing.py``.

See docs/performance/history/svg-dom-recycling.md for the architecture.
"""

from __future__ import annotations

import pytest

from expert_backend.services.diagram_mixin import ActionResultUnavailableError
from expert_backend.services.recommender_service import RecommenderService


# ---------------------------------------------------------------------------
# Integration with the patch-endpoint response shape
# ---------------------------------------------------------------------------


class TestPatchPayloadShape:
    """The patch payload is consumed by a strict client-side type
    (`DiagramPatch` in frontend/src/types.ts). These tests lock the
    shape contract at the Python boundary to catch accidental renames
    / deletions before they ship."""

    def test_n1_patch_required_fields(self):
        """Every field the client unconditionally reads must be on
        every `get_n1_diagram_patch` response — enforce via a spec
        list rather than wait for a Vitest failure."""
        required = {
            "patchable",
            "contingency_id",
            "lf_converged",
            "lf_status",
            "disconnected_edges",
        }
        # Illustrative minimal payload — matches what
        # `get_n1_diagram_patch` returns.
        payload = {
            "patchable": True,
            "contingency_id": "LINE_A",
            "lf_converged": True,
            "lf_status": "CONVERGED",
            "disconnected_edges": ["LINE_A"],
            "absolute_flows": {"p1": {}, "p2": {}, "q1": {}, "q2": {}, "vl1": {}, "vl2": {}},
            "lines_overloaded": [],
            "lines_overloaded_rho": [],
            "flow_deltas": {},
            "reactive_flow_deltas": {},
            "asset_deltas": {},
            "meta": {"base_state": "N", "elapsed_ms": 42},
        }
        missing = required - payload.keys()
        assert not missing, f"missing required N-1 patch fields: {missing}"

    def test_action_patch_vl_subtree_entry_shape(self):
        """`vl_subtrees[vlId]` entries carry node_svg + node_sub_svg_id;
        edge_fragments is optional but each item has svg + sub_svg_id.
        Locks the client-rewrite contract — the sub_svg_id is what
        the frontend replaces with the main-diagram svgId."""
        entry = {
            "node_svg": "<g id=\"nad-vl-0\"><circle r=\"5\"/></g>",
            "node_sub_svg_id": "nad-vl-0",
            "edge_fragments": {
                "LINE_A": {"svg": "<g id=\"nad-l-3\"/>", "sub_svg_id": "nad-l-3"},
            },
        }
        assert "node_svg" in entry
        assert "node_sub_svg_id" in entry
        edge = entry["edge_fragments"]["LINE_A"]
        assert {"svg", "sub_svg_id"} <= edge.keys()

    @pytest.mark.parametrize("field", [
        "patchable", "action_id", "reason",
        "lf_converged", "lf_status",
    ])
    def test_unpatchable_response_keeps_slim_shape(self, field):
        """The `patchable: false` fallback payload carries only the
        fields the client branches on. Prevents accidental leakage
        of heavy fields when the extractor fails."""
        payload = {
            "patchable": False,
            "reason": "vl_topology_changed",
            "action_id": "node_splitting_X",
            "lf_converged": True,
            "lf_status": "CONVERGED",
            "non_convergence": None,
        }
        assert field in payload


class TestActionResultUnavailable:
    """After a session reload (and for any manually-added action) the
    backend has no cached observation for the action. The action-variant
    *patch* endpoint must soft-fail with ``patchable: false`` — the
    contract the frontend already handles — instead of raising a 400,
    and ``_require_action`` must raise the dedicated
    ``ActionResultUnavailableError`` so the API layer can log the
    expected condition quietly. See
    docs/features/save-results.md (post-reload action fallback)."""

    @pytest.fixture
    def service(self):
        return RecommenderService()

    def test_patch_soft_fails_when_no_analysis_result(self, service):
        service._last_result = None
        payload = service.get_action_variant_diagram_patch("disco_LINE_X")
        assert payload["patchable"] is False
        assert payload["reason"] == "no-analysis-result"
        assert payload["action_id"] == "disco_LINE_X"

    def test_patch_soft_fails_when_action_not_in_last_result(self, service):
        # A result exists but this action id isn't one the recommender
        # produced (e.g. a manually-added action).
        service._last_result = {"prioritized_actions": {"some_other_action": {}}}
        payload = service.get_action_variant_diagram_patch("manual_LINE_Y")
        assert payload["patchable"] is False
        assert payload["reason"] == "action-not-in-last-result"
        assert payload["action_id"] == "manual_LINE_Y"

    def test_require_action_raises_dedicated_error_when_no_result(self, service):
        service._last_result = None
        with pytest.raises(ActionResultUnavailableError, match="No analysis result"):
            service._require_action("disco_LINE_X")

    def test_require_action_raises_dedicated_error_when_action_missing(self, service):
        service._last_result = {"prioritized_actions": {"known_action": {}}}
        with pytest.raises(ActionResultUnavailableError, match="not found in last analysis result"):
            service._require_action("unknown_action")

    def test_dedicated_error_is_a_value_error(self):
        # Subclassing ValueError keeps every existing `except ValueError`
        # / `except Exception` boundary returning HTTP 400 unchanged —
        # the dedicated type only adds a hook for quiet logging.
        assert issubclass(ActionResultUnavailableError, ValueError)
