# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""Overflow graph as JSON — the Geo view of the Overflow Analysis tab,
drawn by the frontend over the N-1 network diagram.

Registered on the app via :func:`install_overflow_graph_routes`, kept out of
``main.py`` for the module-size ceiling. The graph is read from the overflow
HTML the analysis wrote (the file the hierarchical view serves), so it
works the same for a fresh analysis and a reloaded session.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Callable

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import Response

from expert_backend.services.gzip_response import maybe_gzip_json
from expert_backend.services.overflow_graph_model import overflow_graph_payload
from expert_backend.services.overflow_labels import overflow_node_names


def install_overflow_graph_routes(
    app: FastAPI,
    overflow_dir: Callable[[], Path],
    network_service: Any,
) -> None:
    """Register ``GET /api/overflow-graph`` on ``app`` (call once at import).
    ``overflow_dir`` returns the folder the overflow files live in."""

    @app.get("/api/overflow-graph")
    def get_overflow_graph(
        http_request: Request,
        file: str = Query(..., description="Overflow HTML file name, as /results/pdf/{file} serves it"),
    ) -> Response:
        """Nodes (voltage levels), edges (lines, with their report and
        flags) and layers of an overflow graph."""
        root = overflow_dir().resolve()
        candidate = (root / file).resolve()
        try:
            candidate.relative_to(root)
        except ValueError:
            raise HTTPException(status_code=404, detail="Not found")
        if candidate.suffix.lower() != ".html" or not candidate.is_file():
            raise HTTPException(status_code=404, detail="Not found")
        try:
            html = candidate.read_text(encoding="utf-8")
        except OSError:
            raise HTTPException(status_code=500, detail="Cannot read overflow file")
        payload = overflow_graph_payload(html, overflow_node_names(network_service))
        if payload is None:
            raise HTTPException(status_code=404, detail="No overflow graph in this file")
        return maybe_gzip_json(payload, http_request)
