# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Atomic JSON writes for files that several processes may read at once.

Behind the multi-player gateway every player's worker is its own process,
and they read the same bundled data files. A plain ``open(path, "w")``
truncates the file first, so a worker loading it at that moment reads a
half-written JSON. Writing a temp file in the same directory and
``os.replace``-ing it over the target swaps the content in one step.
"""
from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any


def write_json_atomic(path: str | Path, data: Any, indent: int = 2) -> None:
    """Write ``data`` as JSON to ``path``; readers see the old or the new file, never a mix."""
    write_bytes_atomic(path, json.dumps(data, indent=indent).encode("utf-8"))


def write_bytes_atomic(path: str | Path, content: bytes) -> None:
    """Write ``content`` to ``path``; readers see the old or the new file, never a mix."""
    target = Path(path)
    fd, tmp = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(content)
        os.replace(tmp, target)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
