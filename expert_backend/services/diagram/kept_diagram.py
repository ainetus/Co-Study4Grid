# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The N diagram of a study, kept on disk as the page receives it.

On the online Space every player works in a process of their own, fresh at each
study, and the games are played on the same few grids: their N diagram was drawn
again each time. It only depends on the files of the study, the settings and the
code, which name the file it is kept in: any difference draws it again.

Off unless ``COSTUDY4GRID_KEPT_DIAGRAMS_DIR`` names a folder. The image of the
Space draws the grids of the game in it (``expert_backend/gateway/prepare.py``).
Only the diagram is kept: an analysis is always calculated.
"""
from __future__ import annotations

import functools
import hashlib
import importlib.metadata
import importlib.util
import json
import logging
import os
from pathlib import Path
from typing import Any

from expert_op4grid_recommender import config

from expert_backend.services.atomic_io import write_bytes_atomic
from expert_backend.services.gzip_response import CompressedDiagram

logger = logging.getLogger(__name__)

FOLDER_VARIABLE = "COSTUDY4GRID_KEPT_DIAGRAMS_DIR"
#: The folder takes no more diagrams than that (0.5 to 1 MB each).
MAX_FILES = 200


def base_diagram(service: Any) -> dict | CompressedDiagram:
    """``service.get_network_diagram()``, kept — the caller holds the network lock."""
    folder = os.environ.get(FOLDER_VARIABLE)
    if not folder:
        return service.get_network_diagram()
    file = None
    try:
        file = Path(folder) / _key()
        diagram = CompressedDiagram(file.read_bytes())
    except OSError as e:
        if not isinstance(e, FileNotFoundError):
            logger.warning("[N diagram] not read back: %s", e)
        diagram = CompressedDiagram.of(service.get_network_diagram())
        if file:
            _keep(file, diagram)
    else:
        logger.info("[N diagram] read back")
        _read_n_state(service)
    return diagram


def _keep(file: Path, diagram: CompressedDiagram) -> None:
    try:
        file.parent.mkdir(parents=True, exist_ok=True)
        if len(os.listdir(file.parent)) < MAX_FILES:
            write_bytes_atomic(file, diagram)
    except OSError as e:
        logger.warning("[N diagram] not kept: %s", e)


def _read_n_state(service: Any) -> None:
    """What drawing the diagram leaves behind: the N variant, solved, and the
    currents that the overloads of the contingencies are compared with."""
    network = service._get_base_network()
    working = network.get_working_variant_id()
    network.set_working_variant(service._get_n_variant())
    try:
        service._n_state_currents = service._get_element_max_currents(network)
    finally:
        network.set_working_variant(working)


def _key() -> str:
    """The digest of all the N diagram of the study in hand is drawn from."""
    network = Path(config.ENV_PATH)
    files = {"network": network, "layout": config.LAYOUT_FILE_PATH, "monitored": config.LINES_MONITORING_FILE}
    # The library looks for the limits, the lines out of reach… beside the network
    files |= {file.name: file for suffix in ("json", "csv") for file in network.parent.glob(f"*.{suffix}")}
    settings = {name: value for name, value in vars(config).items() if name.isupper() and not isinstance(value, Path)}
    parts = {"code": _code_digest(), "settings": settings,
             "files": {name: _digest(Path(file).read_bytes()) for name, file in files.items() if file}}
    return _digest(json.dumps(parts, sort_keys=True, default=_plain).encode())


def _plain(value: Any) -> Any:
    return sorted(value) if isinstance(value, (set, frozenset)) else str(value)


def _digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


@functools.lru_cache(maxsize=1)
def _code_digest() -> str:
    """The digest of the code that solves and draws, and of the versions below it."""
    digest = hashlib.sha256()
    for package in ("expert_backend", "expert_op4grid_recommender"):
        for folder in importlib.util.find_spec(package).submodule_search_locations:
            for file in sorted(Path(folder).rglob("*.py")):
                digest.update(file.read_bytes())
    for package in ("pypowsybl", "numpy", "pandas"):
        digest.update(f"{package}=={importlib.metadata.version(package)};".encode())
    return digest.hexdigest()
