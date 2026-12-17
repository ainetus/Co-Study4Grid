# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Game Mode session records — each game's compiled interaction log.

One JSON record per game session, **rewritten** (never appended to) every
time the player commits a study — Next, the timer running out, Terminate —
so the stored version is always the latest compilation of the game: the
interaction log of every study played up to that commit, and the Codabench
session log of the studies committed. Reaching the results screen writes the
final version, whose ``status`` says how the game ended (``completed``,
``terminated``, ``finished_early``). Nothing is written before the first
study is committed: until then there is no version to keep.

Records sit beside the shared solution base (``game_solutions.py``) under the
persistent data root — on the HuggingFace Space the bucket / volume mounted at
``/data`` with ``COSTUDY4GRID_DATA_DIR=/data``::

    <root>/game_sessions/<player>/<session_name>__<session_id>.json

The frontend numbers its saves (``version``, from 1). A save that reaches the
store after a newer one of the same session (requests reordered on the way)
is dropped, so a record never goes back in time. Like the solution base, the
store is a pure file-IO layer: the logs are opaque JSON here.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from expert_backend.services.atomic_io import write_json_atomic
from expert_backend.services.game_solutions import _persist_root, _safe_name, writable_dir

logger = logging.getLogger(__name__)

# Serializes the read-compare-write of a record (sync endpoint → threadpool).
_STORE_LOCK = threading.Lock()

SCHEMA_VERSION = "1.0"

#: ``status`` of a game still being played; any other status is final.
STATUS_IN_PROGRESS = "in_progress"
STATUSES = (STATUS_IN_PROGRESS, "completed", "terminated", "finished_early")

#: Ceiling on one record (serialized). A whole game's interaction log weighs
#: tens of kB per study; this only stops an anonymous visitor of the public
#: Space from filling the volume with one request.
MAX_RECORD_BYTES = 16 * 1024 * 1024

# The frontend keys a game by crypto.randomUUID(); anything else is refused,
# so the id can't steer the file name.
_SESSION_ID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

_PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent


def sessions_dir() -> Path:
    """Configured root of the session records (resolved per call so tests can
    repoint it): ``COSTUDY4GRID_GAME_SESSIONS_DIR``, else
    ``$COSTUDY4GRID_DATA_DIR/game_sessions``, else the repo-local folder."""
    explicit = os.environ.get("COSTUDY4GRID_GAME_SESSIONS_DIR")
    if explicit:
        return Path(explicit).expanduser()
    root = _persist_root()
    if root:
        return Path(root).expanduser() / "game_sessions"
    return _PROJECT_ROOT / "game_sessions"


def _effective_dir() -> Path:
    return writable_dir(sessions_dir(), _PROJECT_ROOT / "game_sessions")


def record_key(player: str | None, session_name: str, session_id: str) -> str:
    """Path of a session's record relative to the store root."""
    player_dir = _safe_name(player or "", fallback="_anonymous")
    return f"{player_dir}/{_safe_name(session_name, fallback='session')}__{session_id.lower()}.json"


def _stored_record(path: Path) -> dict:
    """The record at ``path`` (``{}`` when absent or unreadable)."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        logger.warning("Overwriting unreadable game session record %s: %s", path, exc)
        return {}
    return data if isinstance(data, dict) else {}


def save_session_record(payload: dict) -> dict:
    """Store this version of a game's record, unless a newer one is there.

    ``payload`` is the wire dict of ``POST /api/game/session-record``. Raises
    ``ValueError`` on a malformed id / status / version, a save before the
    first committed study or an oversized record (HTTP 400 at the boundary).
    """
    session_id = str(payload.get("session_id") or "").strip()
    if not _SESSION_ID_RE.match(session_id):
        raise ValueError("session_id must be a UUID")
    status = payload.get("status")
    if status not in STATUSES:
        raise ValueError(f"status must be one of {', '.join(STATUSES)}")
    version = payload.get("version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise ValueError("version must be a positive integer")
    n_committed = payload.get("n_studies_committed")
    if not isinstance(n_committed, int) or n_committed < 1:
        raise ValueError("Nothing to save before the first study is committed")

    player = (str(payload.get("player") or "")).strip() or None
    session_name = str(payload.get("session_name") or "").strip()
    key = record_key(player, session_name, session_id)
    path = _effective_dir() / key
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")

    with _STORE_LOCK:
        previous = _stored_record(path)
        stored = previous.get("version")
        stored = stored if isinstance(stored, int) else 0
        if stored >= version:
            # An older save overtaken by a newer one: keep the newer.
            return {"stored": False, "record_key": key, "version": stored,
                    "final": bool(previous.get("final"))}
        record = {
            "schema_version": SCHEMA_VERSION,
            "session_id": session_id.lower(),
            "player": player,
            "session_name": session_name,
            "version": version,
            "status": status,
            "final": status != STATUS_IN_PROGRESS,
            "n_studies_committed": n_committed,
            "n_studies_total": payload.get("n_studies_total"),
            "created_at": previous.get("created_at") or now,
            "updated_at": now,
            "session_log": payload.get("session_log") or {},
            "interaction_log": payload.get("interaction_log") or [],
        }
        size = len(json.dumps(record, indent=2).encode("utf-8"))
        if size > MAX_RECORD_BYTES:
            raise ValueError(f"Session record too large ({size} bytes > {MAX_RECORD_BYTES})")
        path.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(path, record)

    return {"stored": True, "record_key": key, "version": version,
            "final": record["final"]}
