# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""A study server of one's own: another process, writing nothing among the
files of the app the operator runs."""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from http.client import HTTPConnection
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STARTS_WITHIN_S = 90.0


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


class Backend:
    """``with Backend(folder) as address``: a server at ``host:port``, its
    overflow graphs, shared solution base and output in ``folder``."""

    def __init__(self, folder: Path, python: str = sys.executable, hash_seed: int | None = None) -> None:
        """``hash_seed``: the order this process gives its sets, another one at each start by default."""
        self.folder = folder
        self.address = f"127.0.0.1:{_free_port()}"
        for name in ("overflow", "data"):
            (folder / name).mkdir(parents=True, exist_ok=True)
        with (folder / "backend.log").open("w") as output:
            self._process = subprocess.Popen(
                [python, "-m", "expert_backend.main"], cwd=ROOT, stdout=output, stderr=subprocess.STDOUT,
                env={**os.environ, "PORT": self.address.rpartition(":")[2],
                     **({} if hash_seed is None else {"PYTHONHASHSEED": str(hash_seed)}),
                     "COSTUDY4GRID_OVERFLOW_DIR": str(folder / "overflow"), "COSTUDY4GRID_DATA_DIR": str(folder / "data")})

    def __enter__(self) -> str:
        deadline = time.monotonic() + STARTS_WITHIN_S
        while not self._answers():
            if self._process.poll() is not None or time.monotonic() > deadline:
                self.close()
                raise RuntimeError(f"the study server did not start: see {self.folder / 'backend.log'}")
            time.sleep(0.2)
        return self.address

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        self._process.terminate()
        try:
            self._process.wait(10)
        except subprocess.TimeoutExpired:
            self._process.kill()

    def _answers(self) -> bool:
        connection = HTTPConnection(self.address, timeout=2)
        try:
            connection.request("GET", "/api/models")
            return connection.getresponse().status == 200
        except OSError:
            return False
        finally:
            connection.close()
