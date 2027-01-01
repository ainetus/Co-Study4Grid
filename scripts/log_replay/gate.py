# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""The server a replayed page talks to: the backend calculates again, and
each answer waits here until the log says the operator got it.

A request goes by its name and its rank among its kind (``x-replay-n``, set
by ``clock.js``), as ``server_answered`` tells it. What the backend cannot
say again — a path picked in a dialog, what other players had done — comes
from the log (:func:`interaction_log.told_answer`); what depends on the machine
or on chance (the seed of a model, the times shown) is put back as logged.
"""
from __future__ import annotations

import html
import http.client
import json
import re
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, TypeVar
from urllib.parse import parse_qs, quote, urlsplit

from app_server import AppServer, PageLeft, Request
from interaction_log import Segment, analyses, failures, iso, last_parts

# Requests no entry dates: they show nothing (`SILENT_CALLS` of api.ts).
SILENT = frozenset({"models", "recommender-model"})
# The log knows the answer: the backend is not asked (it would open a dialog,
# write the operator's settings, count a proposition twice).
TOLD = frozenset({"pick-path", "config-file-path", "game/lever-stats", "game/log-solution"})
NOTHING_TO_SAY: dict[str, Any] = {
    "game/player-sessions": {"player": "", "session_count": 0, "session_names": []},
    "game/session-record": {"stored": True},
}
STREAMS = frozenset({"run-analysis-step2", "simulate-and-variant-diagram"})
# The page of the hierarchical overflow viewer, a request of the browser's own.
VIEWER_PAGE = "results/pdf"

# How long the app may take to send a request the log says answered.
ASKED_WITHIN_S = 5.0
# How long the backend may take to calculate its answer again.
ANSWERED_WITHIN_S = 900.0
_BUSY = 409

T = TypeVar("T")


class Astray(Exception):
    """The replay is not where the log says it was."""


def _is_part(event: dict[str, Any], due: dict[str, Any]) -> bool:
    """Whether ``event`` of a stream is the part the log tells: its type and,
    for one of several alike, its action."""
    return event.get("type") == due["part"] and due.get("action_id") in (None, event.get("action_id"))


class Gate(AppServer):
    """The app and its backend, the answers of ``segment`` let through one by one."""

    def __init__(self, dist: Path, backend: str, segment: Segment, scratch: Path,
                 relocate: dict[str, str] | None = None) -> None:
        self._turn = threading.Condition()
        self._closed = False
        self._asked: set[tuple[str, int]] = set()
        self._due: dict[tuple[str, int], list[dict[str, Any]]] = {}
        self._given: dict[tuple[str, int], int] = {}
        # Those the backend ended before all the log says came.
        self._cut: set[tuple[str, int]] = set()
        # What other entries tell, by request and rank; the ranks asked, the last one told.
        self._told: dict[tuple[str, int], Any] = {}
        self._waiting: dict[str, int] = {}
        self._last_told: dict[str, int] = {}
        # The study the page asked for last; until the log shows its map, the page waits for it.
        self._loading: str | None = ""
        self._map_due: dict[str, Any] | None = None
        self._passing = 0
        self._failures = failures(segment.entries)
        self._analyses = analyses(segment.entries)
        self._last_parts = last_parts(segment.entries)
        self._relocate = relocate or {}
        self._scratch = scratch / "sessions"
        super().__init__(dist, backend, segment.settings, segment.config_path)

    def close(self) -> None:
        with self._turn:
            self._closed = True
            self._turn.notify_all()
        super().close()

    def start(self) -> None:
        """The log starts: what the page asked for until then does not count."""
        with self._turn:
            for noted in (self._asked, self._due, self._given, self._cut, self._told, self._waiting, self._last_told):
                noted.clear()
            self._map_due = None

    # ----- What the log says -----

    def give(self, details: dict[str, Any], *, body: Any = None, at: int = 0) -> None:
        """Let through the answer ``details`` (``server_answered``) tells, once
        the page asked for it. ``body``: what it reads, when the log knows."""
        if details["request"] == "context-map":
            self._give_map(details)
            return
        if details["request"] == VIEWER_PAGE:
            self.tell(VIEWER_PAGE, details)
            return
        key = (details["request"], details["n"])
        with self._turn:
            due = self._due.setdefault(key, [])
            due.append({**details, "body": body, "at": at})
            rank = len(due)
            self._turn.notify_all()
            if not self._turn.wait_for(lambda: key in self._asked, ASKED_WITHIN_S):
                raise Astray(f"the app did not ask for {key[0]} #{key[1]}")
            self._turn.wait_for(lambda: self._given.get(key, 0) >= rank or key in self._cut, ANSWERED_WITHIN_S)
            if self._given.get(key, 0) < rank:
                raise Astray(f"no answer to {key[0]} #{key[1]} {details.get('part', '')}".rstrip())

    def tell(self, request: str, body: Any) -> None:
        """The answer to the last ``request`` sent, which no ``server_answered``
        dates: another entry shows what it brought."""
        with self._turn:
            if not self._turn.wait_for(
                lambda: self._waiting.get(request, 0) > self._last_told.get(request, 0), ASKED_WITHIN_S):
                raise Astray(f"the app did not ask for {request}")
            rank = self._last_told[request] = self._waiting[request]
            self._told[request, rank] = body
            self._turn.notify_all()

    def holds_viewer(self) -> bool:
        """Whether the hierarchical viewer waits here for its page."""
        with self._turn:
            return self._waiting.get(VIEWER_PAGE, 0) > self._last_told.get(VIEWER_PAGE, 0)

    def quiet(self) -> bool:
        """Whether nothing the page asked for is still on its way (the held answers apart)."""
        with self._turn:
            return self._passing == 0

    def _give_map(self, details: dict[str, Any]) -> None:
        """The situation map of the study being loaded, once the backend has it."""
        with self._turn:
            if not self._turn.wait_for(lambda: any(request == "config" for request, _ in self._asked), ASKED_WITHIN_S):
                raise Astray("the app did not load a study")
        deadline = time.monotonic() + ANSWERED_WITHIN_S
        while details["ok"]:
            connection = http.client.HTTPConnection(self.backend)
            connection.request("GET", "/api/context-map")
            response = connection.getresponse()
            content = response.read()
            if response.status == 200 and json.loads(content).get("load_id") == self._loading:
                break
            if time.monotonic() > deadline:
                raise Astray("no situation map from the backend")
            time.sleep(0.05)
        with self._turn:
            self._map_due = details
            self._turn.notify_all()

    # ----- What the page asks -----

    def _wait(self, page: Request, ready: Callable[[], T | None]) -> T:
        with self._turn:
            while (found := ready()) is None:
                if self._closed or page.left():
                    raise PageLeft
                self._turn.wait(0.2)
            return found

    def _next_due(self, page: Request, key: tuple[str, int], rank: int) -> dict[str, Any]:
        return self._wait(page, lambda: self._due[key][rank] if len(self._due.get(key, [])) > rank else None)

    def _gave(self, key: tuple[str, int]) -> None:
        with self._turn:
            self._given[key] = self._given.get(key, 0) + 1
            self._turn.notify_all()

    def serve_viewer(self, page: Request) -> None:
        """The viewer's page, under the title it had: the time of the analysis names it."""
        told = self._wait_told(page, VIEWER_PAGE)
        with self._on_its_way():
            response = self.ask_backend(page, b"", plain=True)
            content = response.read()
            title = re.search(rb"<title>(.*?)</title>", content)
            if title and "title" in told:
                content = content.replace(title[1], html.escape(told["title"]).encode())
            page.answer(response.status, content, {"Content-Type": response.getheader("Content-Type", "text/html")})

    def serve_api(self, page: Request, request: str, content: bytes) -> None:
        if self.serve_settings(page, request, content):
            return
        if request in NOTHING_TO_SAY:
            page.answer_json(NOTHING_TO_SAY[request])
        elif request in SILENT:
            self.pass_on(page, content)
        elif request == "context-map":
            self._serve_map(page)
        elif request in TOLD and request.startswith("game/"):
            page.answer_json(self._wait_told(page, request))
        else:
            self._serve_held(page, request, int(page.headers.get("x-replay-n") or 1), content)

    @contextmanager
    def _on_its_way(self) -> Iterator[None]:
        with self._turn:
            self._passing += 1
        try:
            yield
        finally:
            with self._turn:
                self._passing -= 1

    def pass_on(self, page: Request, content: bytes) -> None:
        with self._on_its_way():
            super().pass_on(page, content)

    def _serve_map(self, page: Request) -> None:
        due = self._wait(page, lambda: self._map_due)
        if due["ok"]:
            self.pass_on(page, b"")
        else:
            self._fail(page, due)

    def _wait_told(self, page: Request, request: str) -> Any:
        with self._turn:
            rank = self._waiting[request] = self._waiting.get(request, 0) + 1
            self._turn.notify_all()
        return self._wait(page, lambda: self._told.get((request, rank)))

    def _serve_held(self, page: Request, request: str, n: int, content: bytes) -> None:
        key = (request, n)
        failure = self._failures.get(key)
        with self._turn:
            self._asked.add(key)
            if request == "config":
                self._loading, self._map_due = json.loads(content).get("load_id"), None
            self._turn.notify_all()
        if request in TOLD or (failure is not None and failure["status"] in (None, _BUSY, 410, 503)):
            # Never reached the study: the backend is not asked.
            due = self._next_due(page, key, 0)
            if due["ok"]:
                page.answer_json(self._with_settings(due["body"]) if request == "config-file-path" else due["body"])
            else:
                self._fail(page, due)
            self._gave(key)
        elif request in STREAMS and failure is None:
            self._serve_stream(page, key, content)
        else:
            self._serve_answer(page, key, content)

    def _fail(self, page: Request, details: dict[str, Any]) -> None:
        if details["request"] == "pick-path" and details["status"] is None:
            page.answer_json({"path": "", "error": details.get("detail", "")})
        elif details["status"] is None:
            page.drop()
        else:
            told = {name: details[name] for name in ("detail", "code") if name in details}
            page.answer_json(told, details["status"])

    def _ask(self, page: Request, request: str, content: bytes, plain: bool) -> http.client.HTTPResponse:
        """The backend's own answer — asked again while the study is busy,
        which the log says it was not."""
        path, content = self._here(page, request, content)
        deadline = time.monotonic() + ANSWERED_WITHIN_S
        while True:
            response = self.ask_backend(page, content, plain=plain, path=path)
            if response.status != _BUSY or time.monotonic() > deadline:
                return response
            response.read()
            time.sleep(0.2)

    def _serve_answer(self, page: Request, key: tuple[str, int], content: bytes) -> None:
        request, _ = key
        own = request in ("save-session", "list-sessions")
        response = self._ask(page, request, content, plain=own)
        body = response.read()
        due = self._next_due(page, key, 0)
        if not due["ok"]:
            self._fail(page, due)
        elif own and response.status == 200:
            page.answer_json(self._there(request, json.loads(body), json.loads(content or b"null"), due["at"]))
        else:
            encoding = response.getheader("Content-Encoding")
            page.answer(response.status, body, {
                "Content-Type": response.getheader("Content-Type", "application/json"),
                **({"Content-Encoding": encoding} if encoding else {}),
            })
        self._gave(key)

    def _serve_stream(self, page: Request, key: tuple[str, int], content: bytes) -> None:
        """A stream, part by part, in the order the log got them: the actions
        are assessed in parallel, so theirs differs from one run to the next."""
        request, n = key
        analysis = self._analyses.get(n, {}) if request == "run-analysis-step2" else {}
        if analysis.get("seed") is not None:
            content = json.dumps({**json.loads(content), "seed": analysis["seed"]}).encode()
        response = self._ask(page, request, content, plain=True)
        page.open_stream(response.status, response.getheader("Content-Type", "application/x-ndjson"))
        lines = (json.loads(line) for line in response if line.strip())
        ahead: list[dict[str, Any]] = []
        cards = 0
        last = self._last_parts.get(key, 0)
        for rank in range(last + 1):
            due = self._next_due(page, key, rank)
            event = next((e for e in ahead if _is_part(e, due)), None)
            while event is None:
                event = next(lines, None)
                if event is None:
                    with self._turn:
                        self._cut.add(key)
                        self._turn.notify_all()
                    raise PageLeft  # `give` says which part never came
                if not _is_part(event, due):
                    ahead.append(event)
                    event = None
            if event in ahead:
                ahead.remove(event)
            if due["part"] == "action":
                cards += 1
                event["done"] = cards
            for name, seconds in (analysis.get("times") or {}).items():
                if name in event and seconds is not None:
                    event[name] = seconds
            page.stream(json.dumps(event).encode() + b"\n")
            if rank == last and due["part"] in ("result", "error", "diagram"):
                page.stream(b"")
                self._gave(key)
                # Back to listen: the page sends its next requests on this connection.
                return
            self._gave(key)
        # The log says no more of it: the operator cancelled, or the session ended there.
        self._wait(page, lambda: None)

    # ----- The files of the operator's machine, on this one -----

    def _with_settings(self, told: dict[str, Any]) -> dict[str, Any]:
        """The settings of another file: those the study then loaded with,
        else what the file holds here."""
        if told["config"] is None:
            try:
                told = {**told, "config": json.loads(Path(self._local(told["config_file_path"])).read_text("utf-8"))}
            except (OSError, ValueError):
                told = {**told, "config": self.settings}
        return told

    def _local(self, path: str) -> str:
        for there, here in self._relocate.items():
            if path.startswith(there):
                return here + path.removeprefix(there)
        return path

    def _here(self, page: Request, request: str, content: bytes) -> tuple[str, bytes]:
        """The request, its paths read on this machine."""
        if request == "list-sessions":
            folder = parse_qs(urlsplit(page.path).query)["folder_path"][0]
            return f"/api/list-sessions?folder_path={quote(self._local(folder))}", content
        if request not in ("config", "save-session", "load-session"):
            return page.path, content
        sent = json.loads(content)
        if request == "save-session":
            sent["output_folder_path"] = str(self._scratch)
        elif request == "load-session" and (self._scratch / sent["session_name"]).is_dir():
            sent["folder_path"] = str(self._scratch)
        else:
            sent = {name: self._local(value) if isinstance(value, str) else value for name, value in sent.items()}
        return page.path, json.dumps(sent).encode()

    def _there(self, request: str, answer: dict[str, Any], sent: dict[str, Any] | None, at: int) -> dict[str, Any]:
        """The answer, as the operator's machine gave it."""
        if request == "save-session":
            folder = answer["session_folder"].replace(str(self._scratch), sent["output_folder_path"] if sent else "")
            return {**answer, "session_folder": folder}
        # The sessions saved until then, those of the replay included.
        until = iso(at)[:19].replace(":", "-")
        saved = {path.name for path in self._scratch.glob("*") if (path / "session.json").is_file()}
        names = [name for name in {*answer["sessions"], *saved} if name[-19:] <= until]
        return {"sessions": sorted(names, reverse=True)}
