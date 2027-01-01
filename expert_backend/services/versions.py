# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""What a study is calculated with, for the interaction log: playing a session
again gives the same figures on the same versions only."""
from __future__ import annotations

import functools
import importlib.metadata

#: The app (absent when it runs from its sources), then what calculates and draws.
PACKAGES = ("co_study4grid", "expert_op4grid_recommender", "ExpertOp4Grid", "pypowsybl")


@functools.lru_cache(maxsize=1)
def installed_versions() -> dict[str, str]:
    versions = {}
    for package in PACKAGES:
        try:
            versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            continue
    return versions
