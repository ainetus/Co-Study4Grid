# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The gateway's FastAPI app: the only process the Space's port reaches.

A browser tab sends everything under ``/s/<session-id>/`` (the frontend's
``API_BASE_URL`` in a ``VITE_MULTI_SESSION=1`` build). The id is a random
UUID the tab keeps for its lifetime, sent in the path rather than a cookie,
so routing also works inside the huggingface.co iframe where third-party
cookies are blocked.

The gateway answers some routes itself:

- ``/gw/status``, and ``/s/<sid>/gw/heartbeat`` / ``gw/release`` /
  ``gw/seats``: the seat's keep-alive, its release when the tab closes, and
  the seats left for a grid (the Game Mode start screen);
- ``/s/<sid>/api/game/*``: the shared solution base, kept in this one
  process so its thread lock still serializes every write;
- ``/s/<sid>/api/user-config``: each player's own copy of the bundled
  settings, so one player's Settings never reach another player's study;
- ``/s/<sid>/api/config-file-path``: read-only, as under lockdown.

Everything else goes to that player's worker. ``POST /api/config`` first
gives the player a fresh worker (:meth:`WorkerPool.bind`). Before that, a tab's
GETs are answered by a warm worker, as a fresh backend would answer them; once
a seat has ended (idle, released, dead worker), its requests get
``410 SESSION_EXPIRED``.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import tempfile
from collections import OrderedDict
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

from fastapi import Body, FastAPI, Request
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from expert_backend.game_api import install_game_routes
from expert_backend.gateway.capacity import Capacity
from expert_backend.gateway.pool import ServerFull, WorkerPool
from expert_backend.gateway.proxy import WorkerGone, forward
from expert_backend.gateway.workers import ProcessWorker, Worker, WorkerStartError
from expert_backend.services.api_errors import (
    CODE_BAD_REQUEST,
    CODE_INTERNAL,
    CODE_LOCKED_DOWN,
    CODE_NOT_FOUND,
    CODE_SERVER_FULL,
    CODE_SESSION_EXPIRED,
    CODE_VALIDATION,
    AppHTTPException,
    install_error_handlers,
)

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
SESSION_PREFIX = "/s/{sid}"
_SID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
# Reads that need no study: a warm worker answers them even for a seat that ended.
STATELESS_READS = frozenset({"api/models"})
MAX_STORED_CONFIGS = 2000
METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"]

SERVER_FULL_DETAIL = (
    "Every seat on this server is taken right now. Try again in a few minutes, "
    "or use “Duplicate this Space” on Hugging Face for a copy of your own."
)
SESSION_EXPIRED_DETAIL = (
    "Your game session on this server has ended (no activity for a while, or its "
    "process stopped). Load the study again to continue."
)
OUTSIDE_SESSION_DETAIL = (
    "This server hosts several players: requests go under /s/<session-id>/. "
    "The frontend must be built with VITE_MULTI_SESSION=1."
)
LOCKED_DOWN_DETAIL = "This operation is disabled on the hosted deployment."


@dataclass
class GatewaySettings:
    project_root: Path = PROJECT_ROOT
    run_dir: Path | None = None
    warm: int = 1
    idle_timeout_s: float = 300.0
    max_players: int = 0
    frontend_dist: Path | None = None
    housekeeping_s: float = 30.0

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> "GatewaySettings":
        run_dir = env.get("COSTUDY4GRID_GATEWAY_RUN_DIR", "").strip()
        return cls(
            run_dir=Path(run_dir) if run_dir else None,
            warm=int(env.get("COSTUDY4GRID_WARM_WORKERS", "1")),
            idle_timeout_s=float(env.get("COSTUDY4GRID_IDLE_TIMEOUT_S", "300")),
            max_players=int(env.get("COSTUDY4GRID_MAX_PLAYERS", "0")),
            frontend_dist=Path(env.get("COSTUDY4GRID_FRONTEND_DIST", str(PROJECT_ROOT / "frontend" / "dist"))),
        )


def check_sid(sid: str) -> str:
    if not _SID_RE.match(sid):
        raise AppHTTPException(400, "Invalid session id.", CODE_BAD_REQUEST)
    return sid


def ensure_bundled_user_config(root: Path) -> None:
    """Create ``config.json`` from ``config.default.json`` once, before any
    worker starts (each worker's import would otherwise race to copy it)."""
    active, default = root / "config.json", root / "config.default.json"
    if active.exists() or not default.exists():
        return
    fd, tmp = tempfile.mkstemp(prefix=".config.", dir=root)
    os.close(fd)
    shutil.copyfile(default, tmp)
    os.replace(tmp, active)


class UserConfigs:
    """Each player's settings, seeded from the bundled ``config.json``."""

    def __init__(self, root: Path) -> None:
        self.path = root / "config.json"
        self._default = root / "config.default.json"
        self._store: OrderedDict[str, dict] = OrderedDict()

    def bundled(self) -> dict:
        for path in (self.path, self._default):
            try:
                with open(path, encoding="utf-8") as f:
                    return json.load(f)
            except (OSError, ValueError):
                continue
        return {}

    def get(self, sid: str) -> dict:
        if sid in self._store:
            self._store.move_to_end(sid)
            return dict(self._store[sid])
        return self.bundled()

    def put(self, sid: str, data: dict) -> None:
        self._store[sid] = dict(data)
        self._store.move_to_end(sid)
        while len(self._store) > MAX_STORED_CONFIGS:
            self._store.popitem(last=False)


class GatewayHeadersMiddleware:
    """``Referrer-Policy: same-origin``: the session id in a page's URL (the
    overflow viewer's iframe) never leaves the site in a ``Referer``.
    ``Cache-Control: no-store`` on errors: HTTP lets a browser cache a 404 or
    a 410, and a tab polling ``/api/context-map`` while its study loads would
    keep reading the "no study yet" answer after the study is there."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [*message.get("headers", []), (b"referrer-policy", b"same-origin")]
                if message["status"] >= 400 and not any(k.lower() == b"cache-control" for k, _ in headers):
                    headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


def _network_path(body: bytes) -> str:
    try:
        payload = json.loads(body or b"{}")
    except ValueError:
        payload = None
    if not isinstance(payload, dict) or not isinstance(payload.get("network_path"), str):
        raise AppHTTPException(422, "network_path is required.", CODE_VALIDATION)
    return payload["network_path"]


def default_pool(settings: GatewaySettings, run_dir: Path) -> WorkerPool:
    run_dir.mkdir(parents=True, exist_ok=True)
    root = settings.project_root
    return WorkerPool(
        lambda: ProcessWorker(run_dir, root),
        Capacity.from_env(root=root),
        warm=settings.warm,
        idle_timeout_s=settings.idle_timeout_s,
        max_players=settings.max_players,
    )


def create_app(settings: GatewaySettings | None = None, pool: WorkerPool | None = None) -> FastAPI:
    settings = settings or GatewaySettings.from_env()
    own_run_dir: Path | None = None
    run_dir: Path | None = None
    if pool is None:
        run_dir = settings.run_dir
        if run_dir is None:
            # A run directory the gateway makes itself is removed when it stops.
            run_dir = own_run_dir = Path(tempfile.mkdtemp(prefix="cs4g-"))
        pool = default_pool(settings, run_dir)
    configs = UserConfigs(settings.project_root)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        ensure_bundled_user_config(settings.project_root)
        await pool.start()
        housekeeping = asyncio.ensure_future(pool.run_housekeeping(settings.housekeeping_s))
        try:
            yield
        finally:
            housekeeping.cancel()
            await pool.stop_all()
            if own_run_dir is not None:
                shutil.rmtree(own_run_dir, ignore_errors=True)

    app = FastAPI(title="Co-Study4Grid multi-player gateway", lifespan=lifespan)
    app.state.pool = pool
    # Where the workers' sockets and overflow folders live (None: an injected pool).
    app.state.run_dir = run_dir
    install_error_handlers(app)
    app.add_middleware(GatewayHeadersMiddleware)

    @app.get("/gw/status")
    def gateway_status() -> dict:
        return pool.status()

    @app.post(SESSION_PREFIX + "/gw/heartbeat")
    def heartbeat(sid: str) -> dict:
        return {"seated": pool.touch(check_sid(sid))}

    @app.get(SESSION_PREFIX + "/gw/seats")
    def seats(sid: str, network_path: str = "") -> dict:
        """Seats left for a player about to study ``network_path`` (the Game
        Mode start screen shows it)."""
        check_sid(sid)
        return {
            "players": pool.status()["players"],
            "seats_left": pool.seats_left(sid, network_path),
            "seated": pool.is_seated(sid),
        }

    @app.post(SESSION_PREFIX + "/gw/release")
    async def release(sid: str) -> dict:
        return {"released": await pool.release(check_sid(sid))}

    @app.get(SESSION_PREFIX + "/api/user-config")
    def get_user_config(sid: str) -> dict:
        return configs.get(check_sid(sid))

    @app.post(SESSION_PREFIX + "/api/user-config")
    def save_user_config(sid: str, config: dict = Body(...)) -> dict:
        configs.put(check_sid(sid), config)
        return {"status": "success"}

    @app.get(SESSION_PREFIX + "/api/config-file-path")
    def get_config_file_path(sid: str) -> dict:
        check_sid(sid)
        return {"config_file_path": str(configs.path)}

    @app.post(SESSION_PREFIX + "/api/config-file-path")
    def set_config_file_path(sid: str) -> dict:
        raise AppHTTPException(403, LOCKED_DOWN_DETAIL, CODE_LOCKED_DOWN)

    install_game_routes(app, prefix=SESSION_PREFIX)

    @app.api_route(SESSION_PREFIX + "/{path:path}", methods=METHODS)
    async def to_worker(sid: str, path: str, request: Request) -> Response:
        check_sid(sid)
        body = await request.body()
        worker: Worker | None
        if request.method == "POST" and path == "api/config":
            try:
                worker = await pool.bind(sid, _network_path(body))
            except ServerFull as exc:
                logger.info("seat refused: %s", exc)
                raise AppHTTPException(503, SERVER_FULL_DETAIL, CODE_SERVER_FULL)
            except WorkerStartError:
                logger.exception("could not start a worker")
                raise AppHTTPException(500, "Could not start a game server process. Try again.", CODE_INTERNAL)
        else:
            worker = await pool.worker_for(sid)
            # A tab that has not loaded a study yet reads what a fresh backend
            # says ("no study loaded"), from a warm worker: GETs change nothing.
            if worker is None and request.method == "GET" and (
                    path in STATELESS_READS or not pool.has_ended(sid)):
                worker = await pool.spare()
            if worker is None:
                raise AppHTTPException(410, SESSION_EXPIRED_DETAIL, CODE_SESSION_EXPIRED)
        try:
            return await forward(worker, request, path, body)
        except WorkerGone:
            await pool.release(sid)
            raise AppHTTPException(410, SESSION_EXPIRED_DETAIL, CODE_SESSION_EXPIRED)

    @app.api_route("/api/{path:path}", methods=METHODS)
    @app.api_route("/results/{path:path}", methods=METHODS)
    def outside_session(path: str) -> Response:
        raise AppHTTPException(404, OUTSIDE_SESSION_DETAIL, CODE_NOT_FOUND)

    dist = settings.frontend_dist
    if dist is not None and (dist / "index.html").is_file():
        app.mount("/", StaticFiles(directory=str(dist), html=True), name="frontend")
    return app
