# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""The N diagram kept from one process to the next (``diagram/kept_diagram.py``)."""
from __future__ import annotations

import gzip
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

pytest.importorskip("expert_op4grid_recommender.config")

from expert_op4grid_recommender import config  # noqa: E402

from expert_backend.services.diagram import kept_diagram  # noqa: E402
from expert_backend.services.gzip_response import (  # noqa: E402
    CompressedDiagram,
    maybe_gzip_json,
    maybe_gzip_svg_text,
)


@pytest.fixture
def folder(tmp_path, monkeypatch):
    """The diagrams are kept, in a folder that does not exist yet."""
    monkeypatch.setenv(kept_diagram.FOLDER_VARIABLE, str(tmp_path / "kept"))
    return tmp_path / "kept"


@pytest.fixture
def study(tmp_path, monkeypatch):
    """The files of a study, as the library's settings name them."""
    grid = tmp_path / "grid"
    grid.mkdir()
    for name in ("network.xiidm", "grid_layout.json", "limits.csv"):
        (grid / name).write_text(name)
    monkeypatch.setattr(config, "ENV_PATH", grid / "network.xiidm", raising=False)
    monkeypatch.setattr(config, "LAYOUT_FILE_PATH", str(grid / "grid_layout.json"), raising=False)
    monkeypatch.setattr(config, "LINES_MONITORING_FILE", None, raising=False)
    monkeypatch.setattr(kept_diagram, "_code_digest", lambda: "this version")
    return grid


def _service():
    network = MagicMock()
    network.get_working_variant_id.return_value = "before"
    return SimpleNamespace(
        network=network, get_network_diagram=MagicMock(return_value={"svg": "<svg>é</svg>", "lines": ["L1"]}),
        _get_base_network=lambda: network, _get_n_variant=lambda: "N",
        _get_element_max_currents=lambda n: {"at": n.set_working_variant.call_args.args[0]})


def test_the_diagram_is_drawn_once(folder, study):
    first, second = _service(), _service()
    drawn, read = kept_diagram.base_diagram(first), kept_diagram.base_diagram(second)
    assert read == drawn and isinstance(read, CompressedDiagram)
    assert read.diagram() == {"svg": "<svg>é</svg>", "lines": ["L1"]}
    first.get_network_diagram.assert_called_once()
    second.get_network_diagram.assert_not_called()
    # What the drawing leaves behind: the N currents, the network where it was
    assert second._n_state_currents == {"at": "N"}
    second.network.set_working_variant.assert_called_with("before")


@pytest.mark.parametrize("change", [
    lambda study, patch: (study / "network.xiidm").write_text("another network"),
    lambda study, patch: (study / "grid_layout.json").write_text("moved"),
    lambda study, patch: (study / "limits.csv").write_text("another limit"),
    lambda study, patch: (study / "one_more.json").write_text("{}"),
    lambda study, patch: patch.setattr(config, "MONITORING_FACTOR_THERMAL_LIMITS", 0.5, raising=False),
    lambda study, patch: patch.setattr(kept_diagram, "_code_digest", lambda: "another version"),
])
def test_any_difference_draws_it_again(folder, study, monkeypatch, change):
    kept_diagram.base_diagram(_service())
    change(study, monkeypatch)
    service = _service()
    kept_diagram.base_diagram(service)
    service.get_network_diagram.assert_called_once()
    assert len(list(folder.iterdir())) == 2


def test_nothing_is_kept_without_a_folder(study, monkeypatch):
    monkeypatch.delenv(kept_diagram.FOLDER_VARIABLE, raising=False)
    service = _service()
    assert kept_diagram.base_diagram(service) is service.get_network_diagram.return_value


def test_a_diagram_that_cannot_be_kept_is_drawn(folder, study, monkeypatch, caplog):
    monkeypatch.setattr(kept_diagram, "MAX_FILES", 0)
    assert kept_diagram.base_diagram(_service()).diagram()["lines"] == ["L1"]
    assert list(folder.iterdir()) == []
    (study / "network.xiidm").unlink()  # no name for it
    assert kept_diagram.base_diagram(_service()).diagram()["lines"] == ["L1"]
    folder.rmdir()
    folder.write_text("not a folder")
    (study / "network.xiidm").write_text("back")
    assert kept_diagram.base_diagram(_service()).diagram()["lines"] == ["L1"]
    assert "not read back" in caplog.text and "not kept" in caplog.text


def test_the_page_receives_it_in_both_formats():
    diagram = {"lines": ["L1"], "svg": "<svg>é" + "x" * 20_000 + "</svg>"}
    for accept, read in (("gzip", gzip.decompress), ("", bytes)):
        request = SimpleNamespace(headers={"accept-encoding": accept})
        for respond in (maybe_gzip_svg_text, maybe_gzip_json):
            kept, drawn = respond(CompressedDiagram.of(diagram), request), respond(diagram, request)
            assert read(kept.body) == read(drawn.body) and kept.headers == drawn.headers


def test_the_code_counts():
    assert kept_diagram._code_digest() == kept_diagram._code_digest() and len(kept_diagram._code_digest()) == 64
