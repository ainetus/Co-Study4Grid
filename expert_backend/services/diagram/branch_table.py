# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""The branch table of an action — the action card's *Table*.

Every line and 2-winding transformer of the network, with its active flow
and its loading before the action (the contingency state, N-1) and after
it, and their changes; and where its two ends are: voltage level, nominal
voltage, region and country (the Context tab's zoning).

Conventions, those of the diagrams:

- the flow is the active power at end 1, signed — positive when it runs
  from end 1 to end 2 (pypowsybl: power entering the branch at end 1);
- its change is the terminal-aware delta of the Impacts view
  (:func:`~expert_backend.services.diagram.deltas.terminal_aware_delta`):
  positive when the flow grows in its main direction, negative when it
  shrinks — a flow that reverses changes by the sum of both;
- the loading is the larger end's, in % of its permanent limit
  (:func:`~expert_backend.services.diagram.overloads.get_branch_loading`),
  ``None`` without a limit; its change is in percentage points.

The rows are read from two states (:func:`read_branch_states`) and joined
here (:func:`build_branch_rows`), pure: the mixin positions the variants.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from expert_backend.services.diagram.deltas import terminal_aware_delta
from expert_backend.services.diagram.overloads import get_branch_loading, max_loading

_STATE_COLUMNS = ["voltage_level1_id", "voltage_level2_id", "p1", "connected1", "connected2"]


@dataclass
class BranchState:
    """One state of every branch: ``{id: value}`` maps."""

    kind: dict[str, str] = field(default_factory=dict)
    vl1: dict[str, str] = field(default_factory=dict)
    vl2: dict[str, str] = field(default_factory=dict)
    p1: dict[str, float] = field(default_factory=dict)
    #: ``closed`` (both ends connected), ``open`` (neither) or ``half``.
    status: dict[str, str] = field(default_factory=dict)
    loading: dict[str, float | None] = field(default_factory=dict)


@dataclass
class BranchMeta:
    """What names and places a branch's ends — the network's, not a state's."""

    names: dict[str, str] = field(default_factory=dict)
    vl_names: dict[str, str] = field(default_factory=dict)
    nominal_kv: dict[str, float] = field(default_factory=dict)
    #: Voltage level → RTE region (only on the region mesh).
    vl_region: dict[str, str] = field(default_factory=dict)
    #: Voltage level → ISO country code.
    vl_country: dict[str, str] = field(default_factory=dict)
    #: ISO code → country name, for the codes ``vl_country`` uses.
    country_names: dict[str, str] = field(default_factory=dict)


def _status(connected1: Any, connected2: Any) -> str:
    ends = bool(connected1) + bool(connected2)
    return "closed" if ends == 2 else ("open" if ends == 0 else "half")


def read_branch_states(network: Any, limits: dict[str, dict[str, float]] | None = None) -> BranchState:
    """The branches of ``network``'s working variant: their ends, flow at
    end 1, connection and loading (``limits``: ``overloads.side_limits``)."""
    state = BranchState()
    for kind, df in (
        ("line", network.get_lines(attributes=_STATE_COLUMNS)),
        ("transformer", network.get_2_windings_transformers(attributes=_STATE_COLUMNS)),
    ):
        if df is None or len(df.index) == 0:
            continue
        ids = [str(i) for i in df.index]
        p1 = np.nan_to_num(df["p1"].to_numpy(dtype=float), nan=0.0)
        for j, (bid, vl1, vl2, c1, c2) in enumerate(zip(
            ids, df["voltage_level1_id"], df["voltage_level2_id"], df["connected1"], df["connected2"],
        )):
            state.kind[bid] = kind
            state.vl1[bid], state.vl2[bid] = str(vl1), str(vl2)
            state.p1[bid] = float(p1[j])
            state.status[bid] = _status(c1, c2)
    state.loading = {bid: max_loading(ends) for bid, ends in get_branch_loading(network, limits).items()}
    return state


def _rounded(value: float | None) -> float | None:
    return None if value is None else round(float(value), 1)


def _place(meta: BranchMeta, vl: str) -> dict[str, Any]:
    return {
        "vl_name": meta.vl_names.get(vl) or vl,
        "kv": meta.nominal_kv.get(vl),
        "region": meta.vl_region.get(vl),
        "country": meta.vl_country.get(vl),
    }


def build_branch_rows(before: BranchState, after: BranchState, meta: BranchMeta) -> list[dict]:
    """One row per branch of ``after`` (the action's state), joined with
    ``before`` (the contingency state) — see the module for the conventions.

    A branch the before state misses reads a flow of 0 and no loading.
    """
    rows: list[dict] = []
    for bid, kind in after.kind.items():
        vl1, vl2 = after.vl1[bid], after.vl2[bid]
        p_before, p_after = before.p1.get(bid, 0.0), after.p1[bid]
        delta, _ = terminal_aware_delta(p_after, p_before)
        l_before, l_after = before.loading.get(bid), after.loading.get(bid)
        end1, end2 = _place(meta, vl1), _place(meta, vl2)
        rows.append({
            "id": bid,
            "name": meta.names.get(bid) or bid,
            "kind": kind,
            "vl1": vl1, "vl2": vl2,
            "vl1_name": end1["vl_name"], "vl2_name": end2["vl_name"],
            "kv1": end1["kv"], "kv2": end2["kv"],
            "region1": end1["region"], "region2": end2["region"],
            "country1": end1["country"], "country2": end2["country"],
            "p_before": _rounded(p_before), "p_after": _rounded(p_after), "p_delta": _rounded(delta),
            "loading_before": _rounded(l_before), "loading_after": _rounded(l_after),
            "loading_delta": (_rounded(l_after - l_before)
                              if l_before is not None and l_after is not None else None),
            "status_before": before.status.get(bid, "closed"),
            "status_after": after.status[bid],
        })
    return rows


def zone_places(zoning: Any, country_name: Any) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    """``(vl_region, vl_country, country_names)`` of the Context tab's
    ``zoning`` (``context_map.aggregate.Zoning``): a voltage level's region
    when its zone is one (the RTE-region mesh), its country always —
    ``country_name``: ISO code → name, or ``None``."""
    vl_region: dict[str, str] = {}
    vl_country: dict[str, str] = {}
    for vl, zone in zoning.vl_zone.items():
        if zoning.kind(zone) == "region":
            vl_region[vl] = zone.title()
        country = zoning.zone_country.get(zone)
        if country:
            vl_country[vl] = country
    names = {code: country_name(code) or code for code in set(vl_country.values())}
    return vl_region, vl_country, names


def study_branch_meta() -> tuple[BranchMeta, str | None]:
    """The loaded study's :class:`BranchMeta` and the Context tab's zone mesh
    (``region`` / ``country``, ``None`` without a zoning). Each part is read
    on its own: one missing (no network loaded in the network service — the
    unit tests — or no Context map) leaves its columns empty, never the table."""
    import logging

    from expert_backend.services.network_service import network_service

    logger = logging.getLogger(__name__)
    meta = BranchMeta()
    mesh: str | None = None
    try:
        meta.names = network_service.get_display_names()
        meta.vl_names = network_service.voltage_level_namer().as_dict()
        meta.nominal_kv = network_service.get_nominal_voltages()
    except Exception as e:
        logger.debug("Branch table: network names unavailable: %s", e)
    try:
        from expert_backend.services.context_map import context_map_service
        from expert_backend.services.context_map.geography import load_basemap

        cmap = context_map_service.get_map()
        if cmap is not None:
            basemap = load_basemap()
            meta.vl_region, meta.vl_country, meta.country_names = zone_places(
                cmap.zoning, lambda code: (basemap.get(code) or {}).get("name"))
            mesh = cmap.zoning.mesh
    except Exception as e:
        logger.debug("Branch table: zones unavailable: %s", e)
    return meta, mesh
