# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The server a replayed page talks to (``gate.py``): each answer waits for
the log, and says what the log says when the backend cannot say it again."""
from __future__ import annotations

import json
import re
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as StillWaiting
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

import gate as gates
from backend import ROOT
from gate import NOTHING_TO_SAY, SILENT, STREAMS, TOLD, Astray, Gate
from interaction_log import Entry, Segment, iso


class Backend:
    """A backend that answers what the test gives it, and keeps what it was asked."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, Any]] = []
        self.answers: dict[str, Any] = {}
        backend = self

        class Handler(BaseHTTPRequestHandler):
            def _answer(self) -> None:
                name = self.path.removeprefix("/api/").partition("?")[0]
                content = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                backend.asked.append((self.path, json.loads(content) if content else None))
                answer = backend.answers.get(name, {"of": name})
                status, answer = answer if isinstance(answer, tuple) else (200, answer)
                stream = isinstance(answer, list)
                body = "".join(json.dumps(part) + "\n" for part in answer) if stream else (
                    answer if isinstance(answer, str) else json.dumps(answer))
                self.send_response(status)
                self.send_header("Content-Type", "application/x-ndjson" if stream else "application/json")
                self.send_header("Content-Length", str(len(body.encode())))
                self.end_headers()
                self.wfile.write(body.encode())

            do_GET = do_POST = _answer

            def log_message(self, *args: Any) -> None:
                """Quiet."""

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self.address = f"127.0.0.1:{self._server.server_address[1]}"
        threading.Thread(target=self._server.serve_forever, args=(0.05,), daemon=True).start()

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


class Page:
    """The page's side: requests that wait for their answer."""

    def __init__(self, gate: Gate) -> None:
        self._address = gate.url.removeprefix("http://")
        self._pool = ThreadPoolExecutor(8)

    def ask(self, path: str, body: Any = None, n: int = 1) -> Future[tuple[int, str]]:
        def send() -> tuple[int, str]:
            connection = HTTPConnection(self._address, timeout=20)
            connection.request("POST" if body is not None else "GET", path, json.dumps(body) if body is not None else None,
                               {"x-replay-n": str(n)})
            answer = connection.getresponse()
            return answer.status, answer.read().decode()
        return self._pool.submit(send)


def answered(request: str, n: int = 1, **more: Any) -> dict[str, Any]:
    return {"request": request, "n": n, "ok": True, **more}


def log_of(*details: dict[str, Any], kind: str = "server_answered") -> list[Entry]:
    return [{"type": kind, "timestamp": iso(0), "details": each, "correlation_id": str(i)} for i, each in enumerate(details)]


Opening = Callable[..., tuple[Gate, Page]]


@pytest.fixture
def backend() -> Iterator[Backend]:
    server = Backend()
    yield server
    server.close()


@pytest.fixture
def opened(backend: Backend, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Opening]:
    """``opened(entries, **settings)``: the gate of a log, and a page on it."""
    monkeypatch.setattr(gates, "ASKED_WITHIN_S", 1.0)
    (tmp_path / "index.html").write_text("<p>the app</p>", "utf-8")
    gates_open: list[Gate] = []

    def open_gate(entries: list[Entry], relocate: dict[str, str] | None = None, **settings: Any) -> tuple[Gate, Page]:
        gate = Gate(tmp_path, backend.address, Segment("load", entries, settings), tmp_path / "scratch", relocate)
        gates_open.append(gate)
        return gate, Page(gate)

    yield open_gate
    for gate in gates_open:
        gate.close()


def test_an_answer_waits_for_its_entry(opened: Opening) -> None:
    gate, page = opened([])
    waiting = page.ask("/api/branches")
    with pytest.raises(StillWaiting):
        waiting.result(0.3)
    gate.give(answered("branches"))
    assert waiting.result(5) == (200, '{"of": "branches"}')


def test_answers_come_in_the_order_of_the_log_not_of_the_requests(opened: Opening) -> None:
    gate, page = opened([])
    first, second = page.ask("/api/n-sld", {"voltage_level_id": "A"}), page.ask("/api/n-sld", {"voltage_level_id": "B"}, n=2)
    gate.give(answered("n-sld", 2))
    assert second.result(5)[0] == 200 and not first.done()
    gate.give(answered("n-sld"))
    assert first.result(5)[0] == 200


def test_an_answer_the_app_never_asked_for_is_told(opened: Opening) -> None:
    gate, _ = opened([])
    with pytest.raises(Astray, match="did not ask for branches #1"):
        gate.give(answered("branches"))


def test_what_failed_fails_the_same_way(opened: Opening, backend: Backend) -> None:
    failed = [
        {"request": "action-variant-diagram", "n": 1, "ok": False, "status": 404, "code": "NOT_THERE", "detail": "No result."},
        {"request": "config", "n": 1, "ok": False, "status": 409, "detail": "Busy"},
        {"request": "branches", "n": 1, "ok": False, "status": None},
    ]
    gate, page = opened(log_of(*failed))
    lost, busy, gone = page.ask("/api/action-variant-diagram", {}), page.ask("/api/config", {}), page.ask("/api/branches")
    for details in failed:
        gate.give(details)
    assert lost.result(5) == (404, '{"detail": "No result.", "code": "NOT_THERE"}')
    assert busy.result(5) == (409, '{"detail": "Busy"}')
    with pytest.raises(OSError):
        gone.result(5)
    # Those that never reached the study do not reach the backend either.
    assert [path for path, _ in backend.asked] == ["/api/action-variant-diagram"]


def test_a_stream_gives_its_parts_in_the_order_and_with_the_times_of_the_log(opened: Opening, backend: Backend) -> None:
    backend.answers["run-analysis-step2"] = [
        {"type": "pdf"}, {"type": "action", "action_id": "b", "done": 1}, {"type": "action", "action_id": "a", "done": 2},
        {"type": "result", "prediction_time": 9.9}]
    parts = [answered("run-analysis-step2", part="pdf"), answered("run-analysis-step2", part="action", action_id="a"),
             answered("run-analysis-step2", part="action", action_id="b"), answered("run-analysis-step2", part="result")]
    log = log_of(*parts)
    log[:0] = [{"type": "analysis_step2_started", "timestamp": iso(0), "details": {}, "correlation_id": "s"}]
    log.append({"type": "analysis_step2_completed", "timestamp": iso(0), "correlation_id": "s",
                "details": {"seed": 5, "times": {"prediction_time": 1.5}}})
    gate, page = opened(log)
    stream = page.ask("/api/run-analysis-step2", {"selected_overloads": []})
    for details in parts:
        gate.give(details)
    assert [json.loads(line) for line in stream.result(5)[1].splitlines()] == [
        {"type": "pdf"}, {"type": "action", "action_id": "a", "done": 1}, {"type": "action", "action_id": "b", "done": 2},
        {"type": "result", "prediction_time": 1.5}]
    # What a model drew at random, it draws again.
    assert backend.asked == [("/api/run-analysis-step2", {"selected_overloads": [], "seed": 5})]


def test_a_stream_that_ended_leaves_its_connection_to_the_next_request(opened: Opening, backend: Backend) -> None:
    backend.answers["run-analysis-step2"] = [{"type": "result"}]
    result = answered("run-analysis-step2", part="result")
    gate, _ = opened(log_of(result))
    connection = HTTPConnection(gate.url.removeprefix("http://"), timeout=5)
    connection.request("POST", "/api/run-analysis-step2", "{}")
    gate.give(result)
    assert json.loads(connection.getresponse().read()) == {"type": "result"}
    connection.request("GET", "/api/branches")
    gate.give(answered("branches"))
    assert json.loads(connection.getresponse().read()) == {"of": "branches"}


def test_a_part_that_never_comes_is_told_at_once(opened: Opening, backend: Backend) -> None:
    backend.answers["simulate-and-variant-diagram"] = [{"type": "metrics", "action_id": "a"}]
    parts = [answered("simulate-and-variant-diagram", part="metrics"), answered("simulate-and-variant-diagram", part="diagram")]
    gate, page = opened(log_of(*parts))
    page.ask("/api/simulate-and-variant-diagram", {})
    gate.give(parts[0])  # the log does not name the action: the only part of its kind
    with pytest.raises(Astray, match="no answer to simulate-and-variant-diagram #1 diagram"):
        gate.give(parts[1])


def test_the_operators_dialogs_and_settings_are_not_opened_nor_written_here(opened: Opening, backend: Backend) -> None:
    gate, page = opened([], network_path="grid")
    assert json.loads(page.ask("/api/user-config").result(5)[1]) == {"network_path": "grid"}
    page.ask("/api/user-config", {"network_path": "other"}).result(5)
    assert json.loads(page.ask("/api/user-config").result(5)[1]) == {"network_path": "other"}
    picked = page.ask("/api/pick-path?type=file")
    gate.give(answered("pick-path"), body={"path": "/grid"})
    assert json.loads(picked.result(5)[1]) == {"path": "/grid"}
    assert backend.asked == []


def test_what_other_players_had_done_comes_from_the_log(opened: Opening, backend: Backend) -> None:
    gate, page = opened([])
    stats = page.ask("/api/game/lever-stats?contingency_id=c")
    gate.tell("game/lever-stats", {"levers": ["x"]})
    assert json.loads(stats.result(5)[1]) == {"levers": ["x"]}
    assert page.ask("/api/game/player-sessions").result(5)[0] == 200
    assert backend.asked == []


def test_files_of_the_operators_machine_are_read_here(opened: Opening, backend: Backend) -> None:
    gate, page = opened([], relocate={"/home/op/": "/here/"})
    loaded = page.ask("/api/config", {"network_path": "/home/op/grid.xiidm", "min_line_reconnections": 2})
    gate.give(answered("config"))
    loaded.result(5)
    assert backend.asked == [("/api/config", {"network_path": "/here/grid.xiidm", "min_line_reconnections": 2})]


def test_a_session_is_saved_aside_and_read_as_saved_there(opened: Opening, backend: Backend, tmp_path: Path) -> None:
    backend.answers["save-session"] = {"session_folder": f"{tmp_path}/scratch/sessions/s1"}
    gate, page = opened([])
    saved = page.ask("/api/save-session", {"session_name": "s1", "output_folder_path": "/home/op/out"})
    gate.give(answered("save-session"))
    assert json.loads(saved.result(5)[1])["session_folder"] == "/home/op/out/s1"
    assert backend.asked[0][1]["output_folder_path"] == f"{tmp_path}/scratch/sessions"


def test_the_sessions_listed_are_those_there_were_then(opened: Opening, backend: Backend) -> None:
    backend.answers["list-sessions"] = {"sessions": ["c_2027-01-01T08-00-00", "a_2026-12-31T08-00-00", "b_2026-12-31T09-00-00"]}
    gate, page = opened([])
    listed = page.ask("/api/list-sessions?folder_path=/out")
    gate.give(answered("list-sessions"), at=1798711200000)  # 2026-12-31T10:00:00Z
    assert json.loads(listed.result(5)[1]) == {"sessions": ["b_2026-12-31T09-00-00", "a_2026-12-31T08-00-00"]}


def test_the_viewer_waits_and_shows_the_title_it_had(opened: Opening, backend: Backend) -> None:
    backend.answers["/results/pdf/graph.html"] = "<title>graph_18-40.html</title><h1>graph_18-40.html</h1>"
    gate, page = opened([])
    shown = page.ask("/results/pdf/graph.html")
    with pytest.raises(StillWaiting):
        shown.result(0.3)
    assert gate.holds_viewer()
    gate.give(answered("results/pdf", title="graph_17-25.html"))
    assert shown.result(5)[1] == "<title>graph_17-25.html</title><h1>graph_17-25.html</h1>"


def test_the_situation_map_is_the_one_of_the_study_being_loaded(opened: Opening, backend: Backend) -> None:
    backend.answers["context-map"] = {"load_id": "before"}
    gate, page = opened([])
    page.ask("/api/config", {"network_path": "grid", "load_id": "now"})
    shown = page.ask("/api/context-map")
    given = ThreadPoolExecutor(1).submit(gate.give, answered("context-map"))
    with pytest.raises(StillWaiting):
        shown.result(0.3)
    backend.answers["context-map"] = {"load_id": "now"}
    given.result(5)
    assert json.loads(shown.result(5)[1]) == {"load_id": "now"}


def test_the_map_of_a_study_the_app_did_not_load_is_not_waited_for(opened: Opening) -> None:
    gate, page = opened([])
    page.ask("/api/context-map")
    with pytest.raises(Astray, match="did not load a study"):
        gate.give(answered("context-map"))


def test_the_page_itself_is_the_one_built(opened: Opening) -> None:
    _, page = opened([])
    assert page.ask("/?game=1").result(5) == (200, "<p>the app</p>")


# ----- In step with the app


def _calls_of_the_app() -> tuple[dict[str, str], set[str], set[str]]:
    """``api.ts``: the calls the log dates and their name there, those it does not, the streams."""
    source = (ROOT / "frontend" / "src" / "api.ts").read_text("utf-8")
    logged = re.search(r"LOGGED_CALLS[^=]*= \{(.*?)\n\};", source, re.S)
    silent = re.search(r"SILENT_CALLS[^=]*= \[(.*?)\];", source, re.S)
    streams = re.search(r"const STREAMS[^=]*= new Set\(\[(.*?)\]\)", source, re.S)
    assert logged and silent and streams
    return (dict(re.findall(r"(\w+): '([^']+)'", logged[1])), set(re.findall(r"'(\w+)'", silent[1])),
            set(re.findall(r"'([^']+)'", streams[1])))


def test_every_request_of_the_app_has_its_way_through() -> None:
    logged, silent, streams = _calls_of_the_app()
    assert streams == STREAMS
    # Those no entry dates: let through, answered here, or told by another entry.
    here = {
        "getUserConfig": "user-config", "saveUserConfig": "user-config", "getConfigFilePath": "config-file-path",
        "getModels": "models", "setRecommenderModel": "recommender-model", "getContextMap": "context-map",
        "logGameSolution": "game/log-solution", "getGameLeverStats": "game/lever-stats",
        "saveGameSessionRecord": "game/session-record", "getPlayerSessions": "game/player-sessions",
        # Only of a multi-player server, which a replay is not.
        "getSeats": None,
    }
    assert silent == set(here)
    assert {here["getModels"], here["setRecommenderModel"]} == SILENT
    assert {name for name in here.values() if name and name.startswith("game/")} == \
        {name for name in TOLD if name.startswith("game/")} | set(NOTHING_TO_SAY)
    assert {name for name in TOLD if not name.startswith("game/")} <= set(logged.values())
