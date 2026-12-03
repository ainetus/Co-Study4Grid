# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Streaming pass-through from the gateway to a player's worker.

The response is relayed chunk by chunk, as raw bytes: an NDJSON stream keeps
its early events (step 2's overflow-graph event arrives seconds before the
result), and a gzipped diagram is passed on still compressed, with its
``content-encoding``. The worker's ``inflight`` count covers the whole
response, so a retired worker is stopped only once its streams are done.
"""
from __future__ import annotations

from collections.abc import AsyncIterator

import httpx
from fastapi import Request
from fastapi.responses import StreamingResponse

from expert_backend.gateway.workers import Worker

HOP_BY_HOP = frozenset({
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te",
    "trailers", "transfer-encoding", "upgrade", "host", "content-length",
})


class WorkerGone(Exception):
    """The worker could not be reached (it died or was stopped)."""


async def forward(worker: Worker, request: Request, path: str, body: bytes | None = None) -> StreamingResponse:
    """Send ``request`` to ``worker`` at ``/<path>`` and stream its response back."""
    url = "/" + path + (f"?{request.url.query}" if request.url.query else "")
    headers = [(k, v) for k, v in request.headers.items() if k.lower() not in HOP_BY_HOP]
    # httpx would add its own ``Accept-Encoding: gzip`` and the raw gzip bytes
    # would reach a client that never asked for them.
    if "accept-encoding" not in request.headers:
        headers.append(("accept-encoding", "identity"))
    content = body if body is not None else await request.body()
    upstream_request = worker.client.build_request(request.method, url, headers=headers, content=content)
    worker.inflight += 1
    try:
        upstream = await worker.client.send(upstream_request, stream=True)
    except httpx.TransportError as exc:
        worker.inflight -= 1
        raise WorkerGone(str(exc)) from exc

    async def relay() -> AsyncIterator[bytes]:
        try:
            async for chunk in upstream.aiter_raw():
                yield chunk
        finally:
            await upstream.aclose()
            worker.inflight -= 1

    response_headers = {k: v for k, v in upstream.headers.items() if k.lower() not in HOP_BY_HOP}
    return StreamingResponse(relay(), status_code=upstream.status_code, headers=response_headers)
