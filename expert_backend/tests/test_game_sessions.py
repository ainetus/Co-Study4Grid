# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Game Mode session records — services/game_sessions.py and the
POST /api/game/session-record endpoint.

Pure file-IO layer, like the solution base: only a temp store directory via
the COSTUDY4GRID_GAME_SESSIONS_DIR environment override.
"""

import json
import uuid

import pytest
from fastapi.testclient import TestClient

from expert_backend.services import game_sessions, game_solutions

SID = "0b9f6c1e-3f4a-4c55-9d1e-2a7b8c9d0e1f"


@pytest.fixture
def store_dir(tmp_path, monkeypatch):
    """Repoint the session records at a temp directory."""
    target = tmp_path / "game_sessions"
    monkeypatch.setenv("COSTUDY4GRID_GAME_SESSIONS_DIR", str(target))
    return target


@pytest.fixture
def client():
    from expert_backend.main import app
    return TestClient(app)


def interaction_log(n_studies: int) -> list[dict]:
    log = [{"seq": 0, "timestamp": "2026-12-17T10:00:00Z", "type": "game_session_started",
            "details": {"session_name": "warmup"}}]
    for i in range(n_studies):
        log.append({"seq": len(log), "timestamp": "2026-12-17T10:01:00Z",
                    "type": "game_study_committed", "details": {"study_index": i}})
    return log


def payload(version: int = 1, n_studies: int = 1, status: str = "in_progress", **overrides) -> dict:
    base = {
        "session_id": SID,
        "player": "alice",
        "session_name": "alice — session 1",
        "version": version,
        "status": status,
        "n_studies_committed": n_studies,
        "n_studies_total": 3,
        "session_log": {"schemaVersion": "1.0", "sessionName": "alice — session 1",
                        "studies": [{"studyId": f"s{i}"} for i in range(n_studies)]},
        "interaction_log": interaction_log(n_studies),
    }
    base.update(overrides)
    return base


def stored(store_dir) -> dict:
    files = list(store_dir.glob("*/*.json"))
    assert len(files) == 1, files
    return json.loads(files[0].read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# Store
# ---------------------------------------------------------------------------

def test_first_save_writes_the_record_under_the_player(store_dir):
    res = game_sessions.save_session_record(payload())
    assert res == {"stored": True, "version": 1, "final": False,
                   "record_key": f"alice/alice_session_1__{SID}.json"}
    record = stored(store_dir)
    assert record["version"] == 1
    assert record["status"] == "in_progress" and record["final"] is False
    assert record["n_studies_committed"] == 1 and record["n_studies_total"] == 3
    assert record["interaction_log"] == interaction_log(1)
    assert record["session_log"]["studies"] == [{"studyId": "s0"}]
    assert record["created_at"] == record["updated_at"]


def test_each_next_rewrites_the_record_with_the_compiled_log(store_dir):
    game_sessions.save_session_record(payload(version=1, n_studies=1))
    first = stored(store_dir)
    game_sessions.save_session_record(payload(version=2, n_studies=2))
    record = stored(store_dir)  # still one file: the latest version only
    assert record["version"] == 2
    assert record["n_studies_committed"] == 2
    assert record["interaction_log"] == interaction_log(2)
    assert record["created_at"] == first["created_at"]


def test_results_screen_writes_the_final_version(store_dir):
    game_sessions.save_session_record(payload(version=1, n_studies=1))
    res = game_sessions.save_session_record(payload(version=2, n_studies=2, status="terminated"))
    assert res["final"] is True
    record = stored(store_dir)
    assert record["status"] == "terminated" and record["final"] is True


def test_an_older_version_never_overwrites_a_newer_one(store_dir):
    game_sessions.save_session_record(payload(version=3, n_studies=3, status="completed"))
    res = game_sessions.save_session_record(payload(version=2, n_studies=2))
    assert res["stored"] is False
    assert res["version"] == 3 and res["final"] is True
    record = stored(store_dir)
    assert record["version"] == 3 and record["status"] == "completed"
    # The same version again is a no-op too.
    assert game_sessions.save_session_record(payload(version=3, n_studies=3))["stored"] is False


def test_sessions_are_kept_apart(store_dir):
    game_sessions.save_session_record(payload())
    game_sessions.save_session_record(payload(session_id=str(uuid.uuid4())))
    game_sessions.save_session_record(payload(player="bob"))
    assert len(list(store_dir.glob("*/*.json"))) == 3


def test_an_anonymous_game_lands_under_anonymous(store_dir):
    res = game_sessions.save_session_record(payload(player="  "))
    assert res["record_key"].startswith("_anonymous/")
    assert stored(store_dir)["player"] is None


def test_names_cannot_escape_the_store(store_dir):
    res = game_sessions.save_session_record(payload(player="../../etc", session_name="../x"))
    path = (store_dir / res["record_key"]).resolve()
    assert store_dir.resolve() in path.parents


@pytest.mark.parametrize("overrides, message", [
    ({"session_id": "../../evil"}, "UUID"),
    ({"status": "paused"}, "status"),
    ({"version": 0}, "version"),
    ({"n_studies_committed": 0}, "first study"),
])
def test_malformed_saves_are_rejected(store_dir, overrides, message):
    with pytest.raises(ValueError, match=message):
        game_sessions.save_session_record(payload(**overrides))
    assert not list(store_dir.glob("**/*.json"))


def test_an_oversized_record_is_rejected(store_dir, monkeypatch):
    monkeypatch.setattr(game_sessions, "MAX_RECORD_BYTES", 1000)
    with pytest.raises(ValueError, match="too large"):
        game_sessions.save_session_record(payload(n_studies=50))


def test_an_unreadable_record_is_overwritten(store_dir):
    game_sessions.save_session_record(payload())
    path = next(store_dir.glob("*/*.json"))
    path.write_text("{ not json", encoding="utf-8")
    assert game_sessions.save_session_record(payload(version=2, n_studies=2))["stored"] is True
    assert stored(store_dir)["version"] == 2


def test_sessions_dir_env_cascade(tmp_path, monkeypatch):
    monkeypatch.delenv("COSTUDY4GRID_GAME_SESSIONS_DIR", raising=False)
    monkeypatch.setenv("COSTUDY4GRID_DATA_DIR", str(tmp_path / "data"))
    # Beside the shared solution base, on the same persistent volume.
    assert game_sessions.sessions_dir() == tmp_path / "data" / "game_sessions"
    monkeypatch.setenv("COSTUDY4GRID_GAME_SESSIONS_DIR", str(tmp_path / "explicit"))
    assert game_sessions.sessions_dir() == tmp_path / "explicit"


def test_an_unwritable_volume_falls_back_to_the_local_folder(tmp_path, monkeypatch):
    monkeypatch.setattr(game_sessions, "_PROJECT_ROOT", tmp_path)
    blocker = tmp_path / "blocker"
    blocker.write_text("x", encoding="utf-8")
    monkeypatch.setenv("COSTUDY4GRID_GAME_SESSIONS_DIR", str(blocker / "nested"))
    game_solutions._EFFECTIVE_FALLBACK_WARNED.clear()
    assert game_sessions.save_session_record(payload())["stored"] is True
    assert len(list((tmp_path / "game_sessions").glob("*/*.json"))) == 1


# ---------------------------------------------------------------------------
# Endpoint
# ---------------------------------------------------------------------------

def test_endpoint_stores_the_latest_version(store_dir, client):
    assert client.post("/api/game/session-record", json=payload()).json()["stored"] is True
    resp = client.post("/api/game/session-record", json=payload(version=2, n_studies=2, status="completed"))
    assert resp.status_code == 200
    assert resp.json()["final"] is True
    assert stored(store_dir)["interaction_log"] == interaction_log(2)


def test_endpoint_rejects_a_save_before_the_first_commit(store_dir, client):
    resp = client.post("/api/game/session-record", json=payload(n_studies_committed=0))
    assert resp.status_code == 422


def test_endpoint_rejects_a_malformed_session_id(store_dir, client):
    resp = client.post("/api/game/session-record", json=payload(session_id="not-a-uuid"))
    assert resp.status_code == 400
    assert resp.json()["code"] == "BAD_REQUEST"
