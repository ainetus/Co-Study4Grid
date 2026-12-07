# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""Context tab HTTP routes — the Carte-Front situation map.

Registered on the app via :func:`install_context_map_routes` (same
install-once pattern as ``game_api``), kept out of ``main.py`` for the
module-size ceiling. Service: ``services/context_map``.

None of the routes takes the network lock: the map is built from the snapshot
``/api/config`` captured at load, so it is served while the NAD prefetch
still holds the shared ``Network``.
"""
from __future__ import annotations

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel

from expert_backend.services.context_map import context_map_service
from expert_backend.services.context_map.sites import DEFAULT_SITE_MIN_MW
from expert_backend.services.gzip_response import maybe_gzip_json

_NO_STUDY_DETAIL = "No network loaded — load a study first."
#: Bound on one element lookup (contingency + its overloads, with margin).
MAX_ELEMENT_IDS = 500
#: Largest capacity threshold a request may name (MW) — far above any site.
MAX_SITE_MIN_MW = 1_000_000.0


class ContextMapElementsRequest(BaseModel):
    element_ids: list[str]


class ContextMapElementsResponse(BaseModel):
    elements: list[dict]


def install_context_map_routes(app: FastAPI) -> None:
    """Register the Context-tab routes on ``app`` (call once at import)."""

    @app.get("/api/context-map")
    def get_context_map(http_request: Request) -> Response:
        """Zones, production mix, consumption and inter-zone transfers of
        the loaded network, on a European basemap (see services/context_map)."""
        cmap = context_map_service.get_map()
        if cmap is None:
            raise HTTPException(status_code=404, detail=_NO_STUDY_DETAIL)
        # The basemap makes the payload ~100 kB, which gzip divides by four.
        return maybe_gzip_json(cmap.payload, http_request)

    @app.get("/api/context-map/network")
    def get_context_map_network(http_request: Request) -> Response:
        """The 400 / 225 kV network outline (Carte-Front's *liseré*) in the
        map's frame — optional and heavy, so apart from ``/api/context-map``."""
        outline = context_map_service.outline()
        if outline is None:
            raise HTTPException(status_code=404, detail=_NO_STUDY_DETAIL)
        return maybe_gzip_json(outline, http_request)

    @app.get("/api/context-map/sites")
    def get_context_map_sites(
        http_request: Request,
        min_mw: float = Query(DEFAULT_SITE_MIN_MW, ge=0.0, le=MAX_SITE_MIN_MW),
    ) -> Response:
        """The production sites of ``min_mw`` MW of capacity or more — the
        nuclear layer's drawing for every other type. Apart from
        ``/api/context-map`` so the threshold (an operator's setting) can
        change without rebuilding the map or reloading the study."""
        layer = context_map_service.sites(min_mw)
        if layer is None:
            raise HTTPException(status_code=404, detail=_NO_STUDY_DETAIL)
        return maybe_gzip_json(layer, http_request)

    @app.post("/api/context-map/elements", response_model=ContextMapElementsResponse)
    def get_context_map_elements(request: ContextMapElementsRequest) -> dict:
        """Map position of the elements the operator studies — the
        contingency and its overloads — in the frame of the context map."""
        if len(request.element_ids) > MAX_ELEMENT_IDS:
            raise HTTPException(status_code=400, detail=f"At most {MAX_ELEMENT_IDS} element ids.")
        if context_map_service.get_map() is None:
            raise HTTPException(status_code=404, detail=_NO_STUDY_DETAIL)
        return {"elements": context_map_service.elements(request.element_ids)}
