# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The grids of the game drawn while the image of the Space is built (``gateway/prepare.py``)."""
from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path

import httpx
import pytest

from expert_backend.gateway import prepare

BUNDLED = json.loads((prepare.PROJECT_ROOT / "config.default.json").read_text(encoding="utf-8"))


def _grid(name: str) -> dict[str, str]:
    return {"network_path": f"{name}/network.xiidm", "action_file_path": "actions.json", "layout_path": "layout.json"}


class FakeWorker:
    """A player's process: it records its requests, and answers them unless told otherwise."""

    made: list[FakeWorker] = []
    running = most_running = 0
    broken: str | None = None
    slow = 0.0

    def __init__(self, run_dir: Path, cwd: Path) -> None:
        assert run_dir.is_dir() and cwd == prepare.PROJECT_ROOT
        self.requests: list[tuple[str, dict]] = []
        self.stopped = False
        self.client = httpx.AsyncClient(transport=httpx.MockTransport(self._answer), base_url="http://worker")
        FakeWorker.made.append(self)
        FakeWorker.running += 1
        FakeWorker.most_running = max(FakeWorker.most_running, FakeWorker.running)

    async def _answer(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content or b"{}")
        self.requests.append((request.url.path, body))
        await asyncio.sleep(self.slow)
        broken = body.get("network_path") == self.broken
        return httpx.Response(400 if broken else 200, json={})

    async def wait_ready(self) -> None:
        await asyncio.sleep(0)

    async def stop(self) -> None:
        self.stopped = True
        FakeWorker.running -= 1


@pytest.fixture(autouse=True)
def workers(monkeypatch):
    monkeypatch.setattr(prepare, "ProcessWorker", FakeWorker)
    for name, value in (("made", []), ("running", 0), ("most_running", 0), ("broken", ""), ("slow", 0.0)):
        monkeypatch.setattr(FakeWorker, name, value)
    return FakeWorker.made


def test_a_grid_is_opened_by_the_requests_of_the_page_and_nothing_is_analysed(tmp_path, workers):
    asyncio.run(prepare.prepare([_grid("A")], tmp_path, 2))
    worker, = workers
    assert worker.requests == [("/api/config", {**BUNDLED, **_grid("A")}), ("/api/network-diagram", {})]
    assert worker.stopped


def test_a_process_per_grid_a_few_at_once_whatever_fails(tmp_path, workers, caplog):
    FakeWorker.broken = "B/network.xiidm"
    with caplog.at_level(logging.INFO, prepare.__name__):
        asyncio.run(prepare.prepare([_grid(name) for name in "ABCDE"], tmp_path, 2))
    assert len(workers) == 5 and FakeWorker.most_running == 2 and FakeWorker.running == 0
    assert sorted(record.getMessage()[:26] for record in caplog.records) == [
        "A/network.xiidm drawn", "B/network.xiidm not drawn:", "C/network.xiidm drawn", "D/network.xiidm drawn",
        "E/network.xiidm drawn"]


def test_the_time_is_limited(tmp_path, workers, monkeypatch, caplog):
    grids = tmp_path / "grids.json"
    grids.write_text(json.dumps([_grid(name) for name in "ABC"]))
    monkeypatch.setattr(prepare, "GRIDS", grids)
    monkeypatch.setattr(FakeWorker, "slow", 30)
    prepare.main(["--minutes", "0.002", "--processes", "1"])
    assert "stopped after 0.002 minutes" in caplog.text
    assert len(workers) == 1 and workers[0].stopped


def test_the_grids_of_the_game_are_all_there():
    """Their networks are decompressed later, their actions and layout are not."""
    for grid in json.loads(prepare.GRIDS.read_text(encoding="utf-8")):
        assert (prepare.PROJECT_ROOT / grid["action_file_path"]).is_file()
        assert (prepare.PROJECT_ROOT / grid["layout_path"]).is_file()
        assert list((prepare.PROJECT_ROOT / grid["network_path"]).parent.glob("network.xiidm*"))
