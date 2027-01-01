# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""What a study is calculated with, as the interaction log keeps it."""
from __future__ import annotations

import importlib.metadata

import pytest

from expert_backend.services import versions


@pytest.fixture(autouse=True)
def _read_again():
    versions.installed_versions.cache_clear()
    yield
    versions.installed_versions.cache_clear()


def test_the_packages_installed_only(monkeypatch):
    installed = {"pypowsybl": "1.2.3", "expert_op4grid_recommender": "0.3.8"}

    def version(package):
        if package not in installed:
            raise importlib.metadata.PackageNotFoundError(package)
        return installed[package]

    monkeypatch.setattr(importlib.metadata, "version", version)
    assert versions.installed_versions() == {"expert_op4grid_recommender": "0.3.8", "pypowsybl": "1.2.3"}


def test_read_once(monkeypatch):
    read = []
    monkeypatch.setattr(importlib.metadata, "version", lambda package: read.append(package) or "1")
    assert versions.installed_versions() is versions.installed_versions()
    assert read == list(versions.PACKAGES)
