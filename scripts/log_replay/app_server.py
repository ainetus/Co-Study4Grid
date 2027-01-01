# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""The app on one address: its page, and the backend behind it.

The operator's settings are given, and kept in memory: neither a recording
nor a replay reads or writes the ``config.json`` of the machine it runs on.
"""
from __future__ import annotations

import http.client
import json
import mimetypes
import os
import select
import socket
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from backend import ROOT

# What the backend is told of a request of the page.
_FORWARDED = ("Content-Type", "Accept", "Accept-Encoding")


def build_app(dist: Path) -> None:
    """Build the app in ``dist``: on the address that serves it, its log within reach."""
    subprocess.run(
        ["npx", "vite", "build", "--outDir", str(dist), "--emptyOutDir", "--logLevel", "error"],
        cwd=ROOT / "frontend", env={**os.environ, "VITE_API_BASE_URL": "", "VITE_EXPOSE_LOGGER": "1"}, check=True)


class PageLeft(Exception):
    """The page gave the request up, or the server closes: nobody to answer."""


class Request(BaseHTTPRequestHandler):
    """One request of the page, and what answers it."""

    protocol_version = "HTTP/1.1"
    app: AppServer

    def _serve(self) -> None:
        try:
            self.app.serve(self)
        except (PageLeft, ConnectionError):
            self.drop()

    do_GET = do_POST = do_OPTIONS = _serve

    def log_message(self, *args: Any) -> None:
        """Quiet: the replay tells what matters."""

    @property
    def content(self) -> bytes:
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))

    def left(self) -> bool:
        """Whether the page closed the connection while it waited."""
        readable, _, _ = select.select([self.connection], [], [], 0)
        return bool(readable) and self.connection.recv(1, socket.MSG_PEEK) == b""

    def drop(self) -> None:
        """No answer at all."""
        self.close_connection = True
        try:
            self.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass  # closed already

    def _start(self, status: int, headers: dict[str, str]) -> None:
        self.send_response(status)
        # A replay sends its requests to several names of this address (clock.js).
        for name, value in {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", **headers}.items():
            self.send_header(name, value)
        self.end_headers()

    def answer(self, status: int, body: bytes = b"", headers: dict[str, str] | None = None) -> None:
        self._start(status, {**(headers or {}), "Content-Length": str(len(body))})
        self.wfile.write(body)

    def answer_json(self, payload: Any, status: int = 200) -> None:
        self.answer(status, json.dumps(payload).encode(), {"Content-Type": "application/json"})

    def open_stream(self, status: int, content_type: str) -> None:
        self._start(status, {"Content-Type": content_type, "Transfer-Encoding": "chunked"})

    def stream(self, part: bytes) -> None:
        """One more part of a stream; an empty one ends it."""
        self.wfile.write(b"%x\r\n%s\r\n" % (len(part), part))
        self.wfile.flush()


class AppServer:
    """Serves the built page of ``dist`` and hands its requests to ``backend`` (``host:port``)."""

    def __init__(self, dist: Path, backend: str, settings: dict[str, Any], config_path: str = "config.json") -> None:
        self._dist = dist
        self.backend = backend
        self.settings = dict(settings)
        self.config_path = config_path
        handler = type("AppRequest", (Request,), {"app": self})
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self._server.daemon_threads = True
        self.url = f"http://localhost:{self._server.server_address[1]}"
        threading.Thread(target=self._server.serve_forever, args=(0.05,), daemon=True).start()

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()

    def __enter__(self) -> AppServer:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def serve(self, page: Request) -> None:
        path = urlsplit(page.path).path
        if page.command == "OPTIONS":
            page.answer(204, headers={
                "Access-Control-Allow-Headers": "content-type, x-replay-n", "Access-Control-Max-Age": "600",
            })
        elif path.startswith("/api/"):
            self.serve_api(page, path.removeprefix("/api/"), page.content)
        elif path.startswith("/results/"):
            self.serve_viewer(page)
        else:
            self._serve_file(page, path)

    def _serve_file(self, page: Request, path: str) -> None:
        file = (self._dist / path.lstrip("/")).resolve()
        if not file.is_file() or not file.is_relative_to(self._dist.resolve()):
            file = self._dist / "index.html"
        kind = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        page.answer(200, file.read_bytes(), {"Content-Type": kind})

    def serve_viewer(self, page: Request) -> None:
        """The hierarchical overflow viewer, shown in a frame."""
        self.pass_on(page, page.content)

    def serve_api(self, page: Request, request: str, content: bytes) -> None:
        if not self.serve_settings(page, request, content):
            self.pass_on(page, content)

    def serve_settings(self, page: Request, request: str, content: bytes) -> bool:
        """The operator's configuration: whether ``request`` was about it."""
        if request == "user-config":
            if page.command == "POST":
                self.settings = json.loads(content)
            page.answer_json(self.settings)
            return True
        if request == "config-file-path" and page.command == "GET":
            page.answer_json({"config_file_path": self.config_path})
            return True
        return False

    def pause(self) -> None:
        """Before each part of a stream: none here."""

    def ask_backend(self, page: Request, content: bytes, *, plain: bool = False,
                    path: str | None = None) -> http.client.HTTPResponse:
        """The backend's answer to a request of the page — not compressed when ``plain``."""
        headers = {name: page.headers[name] for name in _FORWARDED if page.headers[name]}
        if plain:
            headers.pop("Accept-Encoding", None)
        connection = http.client.HTTPConnection(self.backend)
        connection.request(page.command, path or page.path, content or None, headers)
        return connection.getresponse()

    def pass_on(self, page: Request, content: bytes) -> None:
        """Answer what the backend answers, as it comes."""
        response = self.ask_backend(page, content)
        kind = response.getheader("Content-Type", "application/octet-stream")
        if "ndjson" in kind:
            page.open_stream(response.status, kind)
            for line in response:
                self.pause()
                page.stream(line)
            page.stream(b"")
            return
        encoding = response.getheader("Content-Encoding")
        page.answer(response.status, response.read(), {
            "Content-Type": kind, **({"Content-Encoding": encoding} if encoding else {}),
        })
