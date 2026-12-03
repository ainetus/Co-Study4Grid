# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""How many players fit: the memory budget and each player's reservation.

A player's worker peaks at one study's footprint, which grows with the grid
(measured on 2 vCPU, ``docs/architecture/multi-player-space-design.md`` §2):
1.4–1.8 GB on the French ``pypsa_eur_fr225_400`` (5.5–6.7 MB of XIIDM) and
4.4–5.5 GB on the pan-European grid (21.8 MiB). ``RESERVATION_MB_PER_NETWORK_MB``
× the network file size, floored at ``MIN_RESERVATION_MB``, covers both with a
little room: 1.8 GB and 5.8 GB. A player is admitted only while the reservations of
everyone already playing, plus the warm spares and some headroom, fit in the
container's memory.
"""
from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

MB = 1024 * 1024
MIN_RESERVATION_MB = 1800
RESERVATION_MB_PER_NETWORK_MB = 265
# A zipped XIIDM decompresses ~10x (the European grid: 2.0 MB → 21.8 MiB).
ZIP_EXPANSION = 10
# An idle worker: imports done, no network loaded (measured 330 MB RSS).
SPARE_WORKER_MB = 400
DEFAULT_HEADROOM_MB = 1536
FALLBACK_BUDGET_MB = 16 * 1024

_CGROUP_LIMIT_FILES = (
    "/sys/fs/cgroup/memory.max",                    # cgroup v2
    "/sys/fs/cgroup/memory/memory.limit_in_bytes",  # cgroup v1
)


def read_cgroup_limit_mb(files: tuple[str, ...] = _CGROUP_LIMIT_FILES) -> int | None:
    """The container's memory limit, or None when unlimited / unreadable."""
    for name in files:
        try:
            raw = Path(name).read_text(encoding="utf-8").strip()
        except OSError:
            continue
        if raw == "max":
            continue
        try:
            value = int(raw)
        except ValueError:
            continue
        # cgroup v1 spells "unlimited" as a huge page-aligned number.
        if 0 < value < 1 << 60:
            return value // MB
    return None


def read_total_memory_mb(meminfo: str = "/proc/meminfo") -> int | None:
    try:
        with open(meminfo, encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    return int(line.split()[1]) // 1024
    except (OSError, ValueError, IndexError):
        return None
    return None


def detect_budget_mb(env: Mapping[str, str]) -> int:
    """Total memory the players may share: env override, else the cgroup limit
    capped by the machine's RAM, else 16 GB (the HuggingFace free tier)."""
    override = env.get("COSTUDY4GRID_MEMORY_BUDGET_MB", "").strip()
    if override:
        return int(override)
    known = [v for v in (read_cgroup_limit_mb(), read_total_memory_mb()) if v]
    return min(known) if known else FALLBACK_BUDGET_MB


def network_size_mb(network_path: str, root: Path) -> float | None:
    """Size of the network file in MB (a zipped one counted decompressed)."""
    path = Path(network_path)
    if not path.is_absolute():
        path = root / path
    try:
        if path.is_file():
            size = path.stat().st_size
            return size * (ZIP_EXPANSION if path.suffix == ".zip" else 1) / MB
        zipped = path.with_name(path.name + ".zip")
        if zipped.is_file():
            return zipped.stat().st_size * ZIP_EXPANSION / MB
    except OSError:
        return None
    return None


@dataclass(frozen=True)
class Capacity:
    """The memory budget and the rule that splits it between players."""

    budget_mb: int
    headroom_mb: int = DEFAULT_HEADROOM_MB
    spare_mb: int = SPARE_WORKER_MB
    fixed_reservation_mb: int | None = None
    root: Path = Path(".")

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ, root: Path = Path(".")) -> "Capacity":
        fixed = env.get("COSTUDY4GRID_PLAYER_RESERVATION_MB", "").strip()
        return cls(
            budget_mb=detect_budget_mb(env),
            headroom_mb=int(env.get("COSTUDY4GRID_MEMORY_HEADROOM_MB", DEFAULT_HEADROOM_MB)),
            fixed_reservation_mb=int(fixed) if fixed else None,
            root=root,
        )

    def reservation_mb(self, network_path: str) -> int:
        """Memory set aside for a player studying ``network_path``."""
        if self.fixed_reservation_mb is not None:
            return self.fixed_reservation_mb
        size = network_size_mb(network_path, self.root) if network_path else None
        if size is None:
            return MIN_RESERVATION_MB
        return max(MIN_RESERVATION_MB, round(size * RESERVATION_MB_PER_NETWORK_MB))

    def available_mb(self, reserved_mb: int, spares: int) -> int:
        """What is left for one more player once ``reserved_mb`` is taken."""
        return self.budget_mb - self.headroom_mb - spares * self.spare_mb - reserved_mb

    def admits(self, reserved_mb: int, new_mb: int, spares: int) -> bool:
        return new_mb <= self.available_mb(reserved_mb, spares)
