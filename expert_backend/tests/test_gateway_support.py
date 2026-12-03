# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""What lets one deployment run several players' workers side by side:
memory budget detection, per-worker overflow folder, atomic data-file
writes, the worker's OOM score and the bundled user config copied once."""
from __future__ import annotations

import importlib
import json
from pathlib import Path

import pytest

from expert_backend.gateway import capacity as cap
from expert_backend.gateway.app import UserConfigs, ensure_bundled_user_config
from expert_backend.gateway.worker import raise_oom_score
from expert_backend.services import paths
from expert_backend.services.atomic_io import write_json_atomic


def test_cgroup_limit_v2_v1_and_unlimited(tmp_path):
    v2, v1, unlimited = tmp_path / "v2", tmp_path / "v1", tmp_path / "max"
    v2.write_text(str(16 * 1024 ** 3))
    v1.write_text("9223372036854771712")
    unlimited.write_text("max\n")
    assert cap.read_cgroup_limit_mb((str(v2),)) == 16384
    assert cap.read_cgroup_limit_mb((str(unlimited), str(v1), str(tmp_path / "missing"))) is None
    assert cap.read_cgroup_limit_mb((str(unlimited), str(v2))) == 16384


def test_cgroup_limit_skips_unreadable_content(tmp_path):
    garbage, v2 = tmp_path / "garbage", tmp_path / "v2"
    garbage.write_text("not a number")
    v2.write_text(str(8 * 1024 ** 3))
    assert cap.read_cgroup_limit_mb((str(garbage), str(v2))) == 8192


def test_budget_is_the_smaller_of_the_cgroup_limit_and_the_ram(monkeypatch):
    monkeypatch.setattr(cap, "read_cgroup_limit_mb", lambda: 16384)
    monkeypatch.setattr(cap, "read_total_memory_mb", lambda: 12000)
    assert cap.detect_budget_mb({}) == 12000
    monkeypatch.setattr(cap, "read_cgroup_limit_mb", lambda: None)
    monkeypatch.setattr(cap, "read_total_memory_mb", lambda: None)
    assert cap.detect_budget_mb({}) == cap.FALLBACK_BUDGET_MB


def test_network_size_unreadable(monkeypatch, tmp_path):
    def broken(self):
        raise OSError("no access")

    monkeypatch.setattr(Path, "is_file", broken)
    assert cap.network_size_mb("n.xiidm", tmp_path) is None


def test_total_memory_from_meminfo(tmp_path):
    meminfo = tmp_path / "meminfo"
    meminfo.write_text("MemTotal:       32463572 kB\nMemFree: 1 kB\n")
    assert cap.read_total_memory_mb(str(meminfo)) == 31702
    assert cap.read_total_memory_mb(str(tmp_path / "missing")) is None
    (tmp_path / "no_total").write_text("MemFree: 1 kB\n")
    assert cap.read_total_memory_mb(str(tmp_path / "no_total")) is None


def test_budget_env_override_wins():
    assert cap.detect_budget_mb({"COSTUDY4GRID_MEMORY_BUDGET_MB": "12000"}) == 12000
    assert cap.detect_budget_mb({}) > 0


def test_capacity_from_env(tmp_path):
    c = cap.Capacity.from_env({"COSTUDY4GRID_MEMORY_BUDGET_MB": "16384",
                               "COSTUDY4GRID_MEMORY_HEADROOM_MB": "1000",
                               "COSTUDY4GRID_PLAYER_RESERVATION_MB": "2500"}, root=tmp_path)
    assert (c.budget_mb, c.headroom_mb, c.reservation_mb("anything")) == (16384, 1000, 2500)
    assert c.available_mb(reserved_mb=5000, spares=1) == 16384 - 1000 - cap.SPARE_WORKER_MB - 5000


def test_zipped_network_counts_decompressed(tmp_path):
    with open(tmp_path / "network.xiidm.zip", "wb") as f:
        f.truncate(2 * 1024 * 1024)
    assert cap.network_size_mb("network.xiidm", tmp_path) == pytest.approx(20.0)
    assert cap.network_size_mb("network.xiidm.zip", tmp_path) == pytest.approx(20.0)
    assert cap.network_size_mb("absent.xiidm", tmp_path) is None
    c = cap.Capacity(budget_mb=16000, root=tmp_path)
    assert c.reservation_mb("absent.xiidm") == cap.MIN_RESERVATION_MB
    assert c.reservation_mb("") == cap.MIN_RESERVATION_MB


def test_overflow_dir_follows_the_env(monkeypatch, tmp_path):
    monkeypatch.setenv("COSTUDY4GRID_OVERFLOW_DIR", str(tmp_path / "worker-1"))
    try:
        assert importlib.reload(paths).OVERFLOW_DIR == (tmp_path / "worker-1").resolve()
    finally:
        monkeypatch.delenv("COSTUDY4GRID_OVERFLOW_DIR")
        default = importlib.reload(paths).OVERFLOW_DIR
    assert default.name == "Overflow_Graph" and default.parent == Path(paths.__file__).resolve().parents[2]


def test_atomic_json_write_replaces_whole_file(tmp_path):
    target = tmp_path / "actions.json"
    target.write_text('{"old": 1}')
    write_json_atomic(target, {"disco_L1": {"description": "x"}})
    assert json.loads(target.read_text()) == {"disco_L1": {"description": "x"}}
    assert [p.name for p in tmp_path.iterdir()] == ["actions.json"], "no temp file left behind"


def test_atomic_json_write_keeps_the_old_file_on_failure(tmp_path):
    target = tmp_path / "actions.json"
    target.write_text('{"old": 1}')
    with pytest.raises(TypeError):
        write_json_atomic(target, {"bad": object()})
    assert json.loads(target.read_text()) == {"old": 1}
    assert [p.name for p in tmp_path.iterdir()] == ["actions.json"]


def test_worker_raises_its_oom_score(tmp_path):
    score = tmp_path / "oom_score_adj"
    assert raise_oom_score(str(score)) is True
    assert score.read_text() == "500"
    assert raise_oom_score(str(tmp_path / "missing" / "oom_score_adj")) is False


def test_bundled_user_config_is_copied_once(tmp_path):
    (tmp_path / "config.default.json").write_text('{"min_pst": 1.0}')
    ensure_bundled_user_config(tmp_path)
    assert json.loads((tmp_path / "config.json").read_text()) == {"min_pst": 1.0}
    (tmp_path / "config.json").write_text('{"min_pst": 2.0}')
    ensure_bundled_user_config(tmp_path)
    assert json.loads((tmp_path / "config.json").read_text()) == {"min_pst": 2.0}


def test_user_configs_store_is_bounded(tmp_path, monkeypatch):
    from expert_backend.gateway import app as gateway_app

    monkeypatch.setattr(gateway_app, "MAX_STORED_CONFIGS", 2)
    configs = UserConfigs(tmp_path)
    for i in range(3):
        configs.put(f"s{i}", {"i": i})
    assert configs.get("s0") == {}, "the oldest player's copy is dropped"
    assert configs.get("s2") == {"i": 2}
