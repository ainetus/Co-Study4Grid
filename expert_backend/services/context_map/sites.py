# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

"""Production sites layer — the nuclear layer's drawing, for every type.

The Context tab draws a power station the way Carte-Front draws a nuclear
plant (``nuclear.py``): its units are dots on a small ring, filled by output
level and hollow when stopped, inside an outline — here in the colour of the
station's TYPE (wind, hydro, gas…), so the type reads from afar. This module
builds that layer for every type but nuclear, which keeps its own (real plant
sites, unit referential).

SITE. The generators of ONE type in ONE substation — a wind farm, a dam, a
gas plant: a network tags no plant outside nuclear, and what a substation
connects is what the grid sees of one. A substation that connects two types
(gas and hydro) gives two sites, drawn side by side.

CAPACITY. A site is drawn from ``min_mw`` of installed capacity — the
operator's setting (Settings → Configurations), read per request so that any
value works without reloading the study. The capacity of a site is the sum of
its units', each identified, in this order:

1. its **Pmax** (``max_p``) when the network gives one: above zero and below
   ``MAX_PLAUSIBLE_PMAX_MW``. RTE gives the injections it models of the
   neighbouring countries (foreign substations, ids ``.XXXX``: measured set
   points, ±30 000 Mvar, out of the slack distribution) a non-binding
   30 000 MW — no capacity. A Pmax of 0 with no output (a pump-only unit) is
   a known zero, not a missing Pmax;
2. for an untyped generator that the plant database (``plants.py``) matched
   plants onto: the installed capacity of the matched plants of each type —
   how a synthetic PyPSA-EUR generator, whose own Pmax says nothing of its
   plants, gets its wind and solar farms (``database``);
3. else the unit's **output**: it has at least that capacity. A site whose
   capacity rests on it is flagged (``capacity_source`` ``output``): it can
   only show once it produces.

A unit that no type tags (``genreCvg`` / ``carrier`` / ``energySource``) is
no site: the map would not know what to colour it. On the region mesh only
the home country's sites are drawn, as on Carte-Front (neighbours are
badges).
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from expert_backend.services.context_map import geography
from expert_backend.services.context_map.aggregate import (
    UNKNOWN_ZONE,
    Zoning,
    matched_fleets,
    network_filiere,
)
from expert_backend.services.context_map.nuclear import (
    GROUP_MARGIN_DEG,
    RUNNING_THRESHOLD_MW,
    output_level,
    ring_offsets,
)
from expert_backend.services.context_map.snapshot import NetworkSnapshot

#: From which installed capacity (MW) a site is drawn, unless asked otherwise.
DEFAULT_SITE_MIN_MW = 200.0
#: A Pmax at or above this (MW) is a placeholder, not a capacity (RTE's
#: foreign-grid injections: 30 000; the largest real one seen: 5 600, a
#: bus-wide aggregate of the European hour).
MAX_PLAUSIBLE_PMAX_MW = 9000.0
#: Bound on what one request draws (the largest sites first) — a threshold
#: of a few MW on a continental grid would otherwise draw tens of thousands.
MAX_SITES = 2000
#: A site of more units than this is drawn as one dot (a ring of dozens of
#: dots is a smear — and its payload).
MAX_UNIT_DOTS = 24
#: Distance (degrees of latitude) between the sites of one substation.
SITE_SPREAD_DEG = 0.14

PARTS_COLUMNS = ["vl", "filiere", "name", "output", "capacity", "pmax", "source", "estimated"]


def _typed_parts(snap: NetworkSnapshot) -> pd.DataFrame:
    """The network's own typed units, each with its capacity (see module)."""
    units = snap.units
    if units.empty:
        return pd.DataFrame(columns=PARTS_COLUMNS)
    filiere = network_filiere(units)
    keep = (filiere.notna() & (filiere != "nuclear")).to_numpy()
    units, filiere = units[keep], filiere[keep]
    if units.empty:
        return pd.DataFrame(columns=PARTS_COLUMNS)
    p = units["p"]
    # IIDM: a production is negative; a unit pumping (p > 0) produces nothing.
    output = (-p).where(p.notna(), units["target"]).clip(lower=0.0).fillna(0.0)
    pmax = units["max_p"]
    usable = pmax.notna() & (pmax > 0) & (pmax < MAX_PLAUSIBLE_PMAX_MW)
    # A Pmax of 0 (or below: RTE's pump-only units, `min_p` -7.4 / `max_p` 0) on a
    # unit that produces nothing is no missing information: no generation capacity.
    none = pmax.notna() & (pmax <= 0) & (output <= 0)
    return pd.DataFrame({
        "vl": units["vl"], "filiere": filiere, "name": units["name"], "output": output,
        "capacity": pmax.where(usable, output), "pmax": pmax.where(usable),
        "source": np.where(usable | none, "pmax", "output"), "estimated": False,
    }, index=units.index)[PARTS_COLUMNS]


def _matched_parts(snap: NetworkSnapshot, zoning: Zoning) -> pd.DataFrame:
    """One part per (untyped generator, type) the plant database matched:
    its installed capacity, and as output the generator's share of its zone's
    untyped production (``matched_fleets`` — the dots add up to the pie).
    Nuclear is the nuclear layer's."""
    plants, gens = snap.plants, snap.generators
    if plants is None or not plants.capacity or gens.empty:
        return pd.DataFrame(columns=PARTS_COLUMNS)
    fleets = matched_fleets(snap, zoning)
    untyped = network_filiere(gens).isna()
    rows, index = [], []
    for gen, capacities in plants.capacity.items():
        if gen not in gens.index or not untyped[gen]:
            continue
        vl = gens.at[gen, "vl"]
        fleet = fleets.get(zoning.vl_zone.get(vl, UNKNOWN_ZONE))
        scale = fleet.scale if fleet else 0.0
        for filiere, capacity in capacities.items():
            if filiere == "nuclear" or capacity <= 0:
                continue
            index.append(f"{gen}#{filiere}")
            rows.append({"vl": vl, "filiere": filiere, "name": "",
                         "output": plants.expected.get(gen, {}).get(filiere, 0.0) * scale,
                         "capacity": capacity, "pmax": capacity, "source": "database", "estimated": True})
    return pd.DataFrame(rows, index=index, columns=PARTS_COLUMNS)


def _parts(snap: NetworkSnapshot, zoning: Zoning) -> pd.DataFrame:
    """Every unit that can belong to a site, with its substation."""
    pieces = [p for p in (_typed_parts(snap), _matched_parts(snap, zoning)) if not p.empty]
    if not pieces:
        return pd.DataFrame(columns=PARTS_COLUMNS + ["substation"])
    parts = pd.concat(pieces)
    if zoning.mesh == "region":
        country = parts["vl"].map(zoning.vl_zone).map(zoning.zone_country)
        parts = parts[(country == zoning.home).to_numpy()]
    return parts.assign(substation=parts["vl"].map(snap.vl_substation).fillna(parts["vl"]))


def _site_label(snap: NetworkSnapshot, substation: str, vls: list[str]) -> str:
    """How the operator names the site's substation: its name, else its voltage level's."""
    return (snap.names.get(substation)
            or next((snap.names[vl] for vl in vls if snap.names.get(vl)), None)
            or substation)


def _anchor(vls: list[str], vl_lonlat: dict[str, tuple[float, float]]) -> tuple[float, float] | None:
    points = [vl_lonlat[vl] for vl in dict.fromkeys(vls) if vl in vl_lonlat]
    return (float(np.mean([p[0] for p in points])), float(np.mean([p[1] for p in points]))) if points else None


def _capacity_source(sources: np.ndarray) -> str:
    """The weakest way a site's capacity was identified."""
    present = set(sources)
    return "output" if "output" in present else "database" if "database" in present else "pmax"


def _unit_entry(uid: str, name: str | None, site: str, pos: tuple[float, float], lat0: float,
                output: float, pmax: float, strongest: float) -> dict:
    x, y = geography.project(*pos, lat0)
    runs = output >= RUNNING_THRESHOLD_MW
    return {
        "id": uid, "name": name or None, "plant": site, "x": x, "y": y, "running": bool(runs),
        "p": round(float(output), 1) if runs else 0.0,
        "pmax": round(float(pmax), 1) if pmax == pmax else None,
        "level": output_level(float(output), float(pmax), strongest) if runs else 0.0,
    }


def site_layer(snap: NetworkSnapshot, zoning: Zoning, vl_lonlat: dict[str, tuple[float, float]],
               lat0: float, min_mw: float = DEFAULT_SITE_MIN_MW) -> dict:
    """``{"min_mw", "total", "plants": [...], "units": [...]}`` — the sites of
    ``min_mw`` MW of capacity or more, projected for the drawing frame.

    ``plants`` are the sites (``filiere`` their type, ``capacity`` their
    installed MW and ``capacity_source`` how it was identified, ``production``
    their output), ``units`` their dots — the shapes of the nuclear layer.
    ``total`` counts the sites above the threshold, ``MAX_SITES`` or not."""
    out: dict = {"min_mw": float(min_mw), "total": 0, "plants": [], "units": []}
    parts = _parts(snap, zoning)
    if parts.empty:
        return out
    parts = parts.sort_index()  # a site's units in id order
    grouped = parts.groupby(["substation", "filiere"], sort=False)
    capacity = grouped["capacity"].sum()
    above = capacity[capacity.round(3) >= min_mw]
    out["total"] = int(len(above))
    rows = grouped.indices
    ids = parts.index.to_numpy()
    col = {c: parts[c].to_numpy() for c in ("vl", "name", "output", "capacity", "pmax", "source", "estimated")}
    strongest = float(col["output"].max())
    placed: list[tuple[str, str, np.ndarray, tuple[float, float]]] = []
    for substation, filiere in above.sort_values(ascending=False, kind="stable").index:
        pos = rows[(substation, filiere)]
        anchor = _anchor(list(col["vl"][pos]), vl_lonlat)
        if anchor is not None:
            placed.append((substation, filiere, pos, anchor))
        if len(placed) >= MAX_SITES:
            break
    beside = pd.Series([substation for substation, *_ in placed], dtype=object).value_counts()
    taken: dict[str, int] = {}
    aspect = 1.0 / math.cos(math.radians(lat0))
    for substation, filiere, pos, anchor in placed:
        # The sites of one substation fan out around it, so none hides another.
        k = taken[substation] = taken.get(substation, -1) + 1
        dlon, dlat = ring_offsets(int(beside[substation]), lat0, SITE_SPREAD_DEG)[k]
        centre = (anchor[0] + dlon, anchor[1] + dlat)
        site_id = f"{substation}|{filiere}"
        output, pmax = col["output"][pos], col["pmax"][pos]
        running = output >= RUNNING_THRESHOLD_MW
        if len(pos) > MAX_UNIT_DOTS:
            sized = bool((col["source"][pos] == "pmax").all())
            dots = [(site_id, None, centre, float(output[running].sum()),
                     float(col["capacity"][pos].sum()) if sized else float("nan"))]
        else:
            dots = [(ids[i], col["name"][i], (centre[0] + dx, centre[1] + dy), float(o), float(m))
                    for i, o, m, (dx, dy) in zip(pos, output, pmax, ring_offsets(len(pos), lat0))]
        out["units"] += [_unit_entry(uid, name, site_id, at, lat0, power, size, strongest)
                         for uid, name, at, power, size in dots]
        cx = float(np.mean([at[0] for _, _, at, _, _ in dots]))
        cy = float(np.mean([at[1] for _, _, at, _, _ in dots]))
        r = max(math.hypot((at[0] - cx) / aspect, at[1] - cy) for _, _, at, _, _ in dots) + GROUP_MARGIN_DEG
        x, y = geography.project(cx, cy, lat0)
        out["plants"].append({
            "id": site_id, "name": _site_label(snap, substation, list(col["vl"][pos])),
            "filiere": filiere, "x": x, "y": y, "r": r, "units": len(pos), "running": int(running.sum()),
            "production": round(float(output[running].sum()), 1),
            "capacity": round(float(col["capacity"][pos].sum()), 1),
            "capacity_source": _capacity_source(col["source"][pos]),
            # Output estimated from the plant database, not the network's.
            "matched": bool(col["estimated"][pos].any()),
        })
    return out
