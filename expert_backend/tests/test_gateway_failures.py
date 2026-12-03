# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Multi-player gateway: what goes wrong, and the entry points.

Workers that never start, die mid-request, ignore SIGTERM or outlive their
seat; the pool's housekeeping and draining; the gateway's own settings,
run directory and SPA mount; ``python -m expert_backend.gateway`` and the
worker's entry point. The happy paths live in ``test_gateway.py``.
"""
from __future__ import annotations

import asyncio
import logging
import os
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from expert_backend.gateway import __main__ as gateway_main
from expert_backend.gateway import pool as pool_module
from expert_backend.gateway import worker as worker_entry
from expert_backend.gateway.app import GatewaySettings, create_app
from expert_backend.gateway.capacity import Capacity
from expert_backend.gateway.pool import WorkerPool
from expert_backend.gateway.workers import ProcessWorker, Worker, WorkerStartError, process_rss_mb
from expert_backend.tests.gateway_stub_worker import make_stub_app
from expert_backend.tests.test_gateway import FakeWorker, load_study, make_gateway

REPO = Path(__file__).resolve().parents[2]
STUB = "expert_backend.tests.gateway_stub_worker"


def sid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
def project_root(tmp_path: Path) -> Path:
    (tmp_path / "config.default.json").write_text("{}")
    return tmp_path


@pytest.fixture
def short_dir():
    # Unix socket paths are limited to ~108 bytes: keep the run dir short.
    path = Path(tempfile.mkdtemp(prefix="cs4g-t-"))
    yield path
    shutil.rmtree(path, ignore_errors=True)


class BreakableTransport(httpx.AsyncBaseTransport):
    """Serves the stub app until ``broken``; then every request fails as if
    the worker's process had died."""

    def __init__(self, app) -> None:
        self.inner = httpx.ASGITransport(app=app)
        self.broken = False

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if self.broken:
            raise httpx.ConnectError("worker gone", request=request)
        return await self.inner.handle_async_request(request)


class BreakableWorker(FakeWorker):
    def __init__(self) -> None:
        super().__init__()
        self.transport = BreakableTransport(make_stub_app(self.id))
        self.client = httpx.AsyncClient(transport=self.transport, base_url="http://worker")


# -- the gateway's answers when a worker fails ------------------------------------

def test_a_worker_that_cannot_start_answers_500_and_frees_the_seat(project_root):
    pool = WorkerPool(lambda: FakeWorker(ready=False), Capacity(budget_mb=100_000, headroom_mb=0),
                      warm=0, ready_timeout_s=0.3)
    client = TestClient(create_app(GatewaySettings(project_root=project_root, frontend_dist=None), pool))
    with client:
        r = load_study(client, sid())
        assert pool.status()["players"] == 0
    assert r.status_code == 500 and r.json()["code"] == "INTERNAL"


def test_a_worker_lost_mid_request_ends_the_seat_with_410(project_root):
    workers: list[BreakableWorker] = []

    def factory() -> BreakableWorker:
        workers.append(BreakableWorker())
        return workers[-1]

    pool = WorkerPool(factory, Capacity(budget_mb=100_000, headroom_mb=0), warm=0)
    client = TestClient(create_app(GatewaySettings(project_root=project_root, frontend_dist=None), pool))
    a = sid()
    with client:
        load_study(client, a)
        workers[0].transport.broken = True
        r = client.get(f"/s/{a}/api/whoami")
        assert pool.status()["players"] == 0
        assert workers[0].inflight == 0, "the failed request is not left counted in flight"
    assert r.status_code == 410 and r.json()["code"] == "SESSION_EXPIRED"


def test_unprefixed_results_point_at_the_session_prefix(project_root):
    client, _ = make_gateway(project_root)
    with client:
        r = client.get("/results/pdf/graph.html")
    assert r.status_code == 404 and r.json()["code"] == "NOT_FOUND"


def test_session_routes_reject_a_bad_session_id(project_root):
    client, _ = make_gateway(project_root)
    with client:
        for method, path in (("post", "gw/heartbeat"), ("post", "gw/release"), ("get", "gw/seats"),
                             ("get", "api/user-config"), ("get", "api/config-file-path")):
            r = getattr(client, method)(f"/s/not-a-uuid/{path}")
            assert r.status_code == 400, path


# -- the pool's housekeeping --------------------------------------------------------

def test_sweep_frees_dead_workers_and_replaces_dead_spares():
    async def scenario() -> None:
        made: list[FakeWorker] = []

        def factory() -> FakeWorker:
            made.append(FakeWorker())
            return made[-1]

        pool = WorkerPool(factory, Capacity(budget_mb=100_000, headroom_mb=0), warm=1)
        await pool.start()
        a = sid()
        seated = await pool.bind(a, "n.xiidm")
        spare = made[-1]
        seated.dead = True
        spare.dead = True
        assert await pool.sweep() == [a]
        assert pool.status() == {**pool.status(), "players": 0, "warm_workers": 1}
        assert made[-1] is not spare and made[-1].alive(), "a fresh spare replaces the dead one"
        await pool.stop_all()

    asyncio.run(scenario())


def test_housekeeping_keeps_running_after_a_failed_sweep(caplog):
    async def scenario() -> None:
        pool = WorkerPool(FakeWorker, Capacity(budget_mb=1000, headroom_mb=0), warm=0)
        calls = 0

        async def flaky_sweep() -> list[str]:
            nonlocal calls
            calls += 1
            if calls == 1:
                raise RuntimeError("boom")
            return []

        pool.sweep = flaky_sweep  # type: ignore[method-assign]
        task = asyncio.ensure_future(pool.run_housekeeping(interval_s=0.01))
        while calls < 3:
            await asyncio.sleep(0.01)
        task.cancel()

    with caplog.at_level(logging.ERROR, logger="expert_backend.gateway.pool"):
        asyncio.run(scenario())
    assert "gateway housekeeping failed" in caplog.text


def test_a_retired_worker_stops_only_once_its_requests_end():
    async def scenario() -> None:
        pool = WorkerPool(FakeWorker, Capacity(budget_mb=100_000, headroom_mb=0), warm=0)
        a = sid()
        first = await pool.bind(a, "n.xiidm")
        first.inflight = 1                      # a step-2 stream still running
        await pool.bind(a, "n.xiidm")           # the next study
        await asyncio.sleep(0.3)
        assert not first.stopped
        first.inflight = 0
        await asyncio.sleep(0.3)
        assert first.stopped
        await pool.stop_all()

    asyncio.run(scenario())


def test_a_request_waiting_on_a_worker_that_fails_to_start_gets_no_worker():
    async def scenario() -> None:
        pool = WorkerPool(lambda: FakeWorker(ready=False), Capacity(budget_mb=100_000, headroom_mb=0),
                          warm=0, ready_timeout_s=0.3)
        a = sid()
        bind, waiting = await asyncio.gather(pool.bind(a, "n.xiidm"), pool.worker_for(a),
                                             return_exceptions=True)
        assert isinstance(bind, WorkerStartError)
        assert waiting is None
        assert pool.status()["players"] == 0

    asyncio.run(scenario())


def test_ended_seats_are_remembered_within_a_bound(monkeypatch):
    monkeypatch.setattr(pool_module, "MAX_REMEMBERED_ENDED", 2)

    async def scenario() -> None:
        pool = WorkerPool(FakeWorker, Capacity(budget_mb=100_000, headroom_mb=0), warm=0)
        ids = [sid() for _ in range(3)]
        for s in ids:
            await pool.bind(s, "n.xiidm")
            assert await pool.release(s)
        assert not await pool.release(ids[0]), "releasing twice is a no-op"
        assert [pool.has_ended(s) for s in ids] == [False, True, True]
        await pool.bind(ids[1], "n.xiidm")
        assert not pool.has_ended(ids[1]), "a new study seats an ended tab again"
        await pool.stop_all()

    asyncio.run(scenario())


# -- the worker base class and the real process wrapper ------------------------------

def test_worker_defaults():
    async def scenario() -> None:
        class Bare(Worker):
            def __init__(self) -> None:
                super().__init__()
                self.id = "bare"
                self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=make_stub_app("b")),
                                                base_url="http://worker")

        w = Bare()
        assert w.alive() and w.rss_mb() is None
        await w.wait_ready(5)
        await w.stop()
        assert w.client.is_closed

    asyncio.run(scenario())


def test_a_worker_process_that_exits_while_starting(short_dir, monkeypatch):
    monkeypatch.setenv("CS4G_STUB_MODE", "exit")

    async def scenario() -> None:
        w = ProcessWorker(short_dir, REPO, python=sys.executable, module=STUB)
        with pytest.raises(WorkerStartError, match="exited while starting"):
            await w.wait_ready(30)
        assert w.rss_mb() is None
        await w.stop()

    asyncio.run(scenario())


def test_a_worker_process_that_ignores_sigterm_is_killed(short_dir, monkeypatch):
    ready = short_dir / "ignoring-term"
    monkeypatch.setenv("CS4G_STUB_MODE", "ignore-term")
    monkeypatch.setenv("CS4G_STUB_READY_FILE", str(ready))
    monkeypatch.setattr(ProcessWorker, "STOP_TIMEOUT_S", 0.5)

    async def scenario() -> None:
        w = ProcessWorker(short_dir, REPO, python=sys.executable, module=STUB)
        for _ in range(300):                     # until it ignores SIGTERM (≤ 30 s)
            if ready.exists():
                break
            await asyncio.sleep(0.1)
        assert w.alive() and w.pid > 0
        rss = w.rss_mb()
        assert rss is not None and rss > 1
        await w.stop()
        assert not w.alive() and w.proc.returncode == -9
        assert not w.home.exists() and not w.socket.exists()

    asyncio.run(scenario())


def test_rss_of_a_process_and_of_no_process():
    rss = process_rss_mb(os.getpid())
    assert rss is not None and rss > 10
    assert process_rss_mb(2 ** 22 + 12345) is None


# -- the gateway's settings, run directory and SPA ----------------------------------

def test_settings_from_env(tmp_path):
    s = GatewaySettings.from_env({
        "COSTUDY4GRID_GATEWAY_RUN_DIR": str(tmp_path / "run"),
        "COSTUDY4GRID_WARM_WORKERS": "2",
        "COSTUDY4GRID_IDLE_TIMEOUT_S": "90",
        "COSTUDY4GRID_MAX_PLAYERS": "6",
        "COSTUDY4GRID_FRONTEND_DIST": str(tmp_path / "dist"),
    })
    assert (s.run_dir, s.warm, s.idle_timeout_s, s.max_players, s.frontend_dist) == (
        tmp_path / "run", 2, 90.0, 6, tmp_path / "dist")
    assert GatewaySettings.from_env({}).run_dir is None


def test_a_run_directory_the_gateway_made_is_removed_when_it_stops(project_root):
    app = create_app(GatewaySettings(project_root=project_root, warm=0, frontend_dist=None))
    run_dir = app.state.run_dir
    with TestClient(app) as client:
        assert run_dir.is_dir() and run_dir.name.startswith("cs4g-")
        assert client.get("/gw/status").json()["players"] == 0
    assert not run_dir.exists()


def test_a_given_run_directory_is_kept(project_root, tmp_path):
    run_dir = tmp_path / "run"
    with TestClient(create_app(GatewaySettings(project_root=project_root, warm=0, frontend_dist=None,
                                               run_dir=run_dir))):
        assert run_dir.is_dir()
    assert run_dir.is_dir()


def test_the_gateway_serves_the_built_frontend(project_root, tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>game</html>")
    pool = WorkerPool(FakeWorker, Capacity(budget_mb=100_000, headroom_mb=0), warm=0)
    with TestClient(create_app(GatewaySettings(project_root=project_root, frontend_dist=dist), pool)) as c:
        r = c.get("/")
        assert r.status_code == 200 and "game" in r.text
        assert c.get("/gw/status").status_code == 200, "the SPA mount does not shadow the gateway"


# -- entry points ---------------------------------------------------------------------

def test_python_m_gateway_runs_uvicorn_on_the_port(monkeypatch):
    calls = {}
    monkeypatch.setattr(gateway_main, "create_app", lambda: "APP")
    monkeypatch.setattr(gateway_main.uvicorn, "run", lambda app, **kw: calls.update(app=app, **kw))
    monkeypatch.setenv("PORT", "7999")
    gateway_main.main([])
    assert calls == {"app": "APP", "host": "0.0.0.0", "port": 7999, "log_level": "info"}
    gateway_main.main(["--host", "127.0.0.1", "--port", "8123", "--log-level", "warning"])
    assert (calls["host"], calls["port"], calls["log_level"]) == ("127.0.0.1", 8123, "warning")


def test_worker_entry_point_runs_the_backend_on_its_socket(monkeypatch):
    import uvicorn

    calls = {}
    monkeypatch.setattr(worker_entry, "raise_oom_score", lambda: calls.setdefault("oom", True))
    monkeypatch.setattr(uvicorn, "run", lambda app, **kw: calls.update(app=app, **kw))
    worker_entry.main(["--uds", "/tmp/x.sock"])
    assert calls == {"oom": True, "app": "expert_backend.main:app", "uds": "/tmp/x.sock",
                     "log_level": "warning", "access_log": False}
