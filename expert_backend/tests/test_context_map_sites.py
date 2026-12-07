# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
"""Context tab — the production sites (``services/context_map/sites.py``).

The nuclear layer's drawing for every other type: the generators of one type
in one substation, drawn from an installed capacity the operator sets. The
network is hand-built (plain pandas tables) so every capacity below can be
checked by hand — including how it is identified when the network gives no
usable Pmax (a placeholder, a synthetic untyped generator).
"""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from expert_backend.services.context_map import geography
from expert_backend.services.context_map import sites as sites_module
from expert_backend.services.context_map.builder import build_context_map
from expert_backend.services.context_map.plants import load_plant_matching
from expert_backend.services.context_map.service import ContextMapService
from expert_backend.services.context_map.sites import DEFAULT_SITE_MIN_MW, MAX_UNIT_DOTS, site_layer
from expert_backend.services.context_map.snapshot import capture_snapshot
from expert_backend.tests.test_context_map import (
    NAN,
    FakeNetwork,
    _gen,
    _plants_file,
    _untyped_network,
)

#: (lon, lat) of the substations of ``site_network`` — the position extension.
PLACES = {
    "S_HYD": (4.8, 45.7), "S_WIND": (-1.5, 47.2), "S_SMALL": (-1.4, 47.3), "S_PH": (2.3, 48.8),
    "S_NOPMAX": (3.0, 50.6), "S_UT": (5.0, 43.3), "S_BE": (4.4, 50.8), "BUGEY": (5.27, 45.79),
    "S_MANY": (0.6, 44.0),
}


def _site_network(extra_generators: dict | None = None) -> FakeNetwork:
    """French regions with one kind of site each — see the comments."""
    regions = {"S_HYD": "LYON", "S_WIND": "NANTES", "S_SMALL": "NANTES", "S_PH": "PARIS",
               "S_NOPMAX": "LILLE", "S_UT": "MARSEILLE", "BUGEY": "LYON", "S_MANY": "TOULOUSE"}
    substations = {s: {"name": "", "country": "FR", "regionCvg": r} for s, r in regions.items()}
    substations["S_HYD"]["name"] = "Barrage de Test"
    substations["S_BE"] = {"name": "Doel", "country": "BE", "regionCvg": None}
    generators = {
        # A dam of two 150 MW units — one stopped (disconnected) and still
        # counted — and a gas plant in the SAME substation: two sites.
        "HYD_1": _gen("V_HYD", -120.0, source="HYDRO", genre="TURBINAGE", max_p=150.0),
        "HYD_2": _gen("V_HYD", NAN, target=90.0, source="HYDRO", genre="TURBINAGE", max_p=150.0, connected=False),
        "GAS_1": _gen("V_HYD", -200.0, source="THERMAL", genre="GAZ", max_p=220.0),
        # A wind farm: one unit under 1 MW (stopped), none disconnected.
        "WND_1": _gen("V_WIND", -30.0, source="WIND", genre="EOLIEN", max_p=90.0),
        "WND_2": _gen("V_WIND", -0.4, source="WIND", genre="EOLIEN", max_p=90.0),
        "WND_3": _gen("V_WIND", -50.0, source="WIND", genre="EOLIEN", max_p=60.0),
        # Under the default threshold.
        "SM_1": _gen("V_SMALL", -10.0, source="WIND", genre="EOLIEN", max_p=150.0),
        # A non-binding 30 000 MW (RTE's foreign-grid injections) is not a capacity: the output stands in.
        "PH_1": _gen("V_PH", -450.0, source="THERMAL", genre="GAZ", max_p=30000.0),
        # No Pmax at all (renewables of a file that does not give it).
        "NP_1": _gen("V_NOPMAX", -120.0, source="WIND", genre="EOLIEN", max_p=0.0),
        # Untyped: the map would not know what to colour it.
        "UT_1": _gen("V_UT", -400.0, max_p=500.0),
        # Foreign (a badge on the region mesh) and nuclear (its own layer).
        "BE_1": _gen("V_BE", -800.0, source="THERMAL", genre="GAZ", max_p=900.0),
        "NUC_1": _gen("V_NUC", -900.0, source="NUCLEAR", genre="NUCLEAIRE", max_p=900.0),
        **(extra_generators or {}),
    }
    vls = {f"V_{s.removeprefix('S_')}" if s.startswith("S_") else "V_NUC": s for s in list(regions) + ["S_BE"]}
    return FakeNetwork(
        substations=substations, vls=vls, generators=generators,
        positions={s: {"latitude": lat, "longitude": lon} for s, (lon, lat) in PLACES.items()},
    )


def _layer(net: FakeNetwork, min_mw: float = DEFAULT_SITE_MIN_MW, plants=None):
    snap = capture_snapshot(net)
    snap.plants = plants
    cmap = build_context_map(snap, layout={})
    assert cmap.payload["available"], cmap.payload
    return cmap, site_layer(snap, cmap.zoning, cmap.vl_lonlat, cmap.lat0, min_mw)


def _by_id(layer: dict) -> dict[str, dict]:
    return {p["id"]: p for p in layer["plants"]}


class TestCapacity:
    def test_sites_are_one_type_in_one_substation(self):
        _, layer = _layer(_site_network())
        sites = _by_id(layer)
        assert set(sites) == {"S_HYD|hydro", "S_HYD|gas", "S_WIND|wind", "S_PH|gas"}
        assert layer["total"] == 4 and layer["min_mw"] == DEFAULT_SITE_MIN_MW
        # Untyped, foreign (region mesh), nuclear and under-threshold units: no site.
        assert not {"S_UT|other", "S_BE|gas", "BUGEY|nuclear", "S_SMALL|wind"} & set(sites)

    def test_capacity_is_the_sum_of_the_pmax_stopped_units_included(self):
        _, layer = _layer(_site_network())
        dam, farm = _by_id(layer)["S_HYD|hydro"], _by_id(layer)["S_WIND|wind"]
        assert (dam["capacity"], dam["capacity_source"]) == (300.0, "pmax")
        # HYD_2 is disconnected: 150 MW of capacity that does not run.
        assert (dam["units"], dam["running"], dam["production"]) == (2, 1, 120.0)
        assert (farm["capacity"], farm["units"], farm["running"]) == (240.0, 3, 2)
        assert farm["production"] == pytest.approx(80.0)  # WND_2 is under 1 MW
        assert not dam["matched"] and dam["filiere"] == "hydro" and farm["filiere"] == "wind"

    def test_a_placeholder_pmax_is_not_a_capacity_the_output_stands_in(self):
        _, layer = _layer(_site_network())
        site = _by_id(layer)["S_PH|gas"]
        # The 30 000 MW is ignored: the site has at least what it produces.
        assert (site["capacity"], site["capacity_source"]) == (450.0, "output")
        (unit,) = [u for u in layer["units"] if u["plant"] == "S_PH|gas"]
        assert unit["pmax"] is None and unit["running"] and unit["p"] == 450.0

    def test_a_pump_only_unit_has_no_capacity_not_a_missing_pmax(self):
        # RTE's pump-only unit: min_p -7.4, max_p 0, nothing produced. Beside a 55 MW unit
        # the site's capacity is the unit's, known — not "at least what it produces".
        net = _site_network({
            "PORTI_G": _gen("V_SMALL", NAN, target=0.0, source="HYDRO", genre="TURBINAGE", max_p=55.0),
            "PORTI_HP": _gen("V_SMALL", NAN, target=0.0, source="HYDRO", genre="TURBINAGE", max_p=0.0),
        })
        _, layer = _layer(net, min_mw=50.0)
        site = _by_id(layer)["S_SMALL|hydro"]
        assert (site["capacity"], site["capacity_source"], site["units"]) == (55.0, "pmax", 2)
        # ... but a unit with no Pmax that DOES produce contradicts it: the output is a floor.
        net = _site_network({"PORTI_G": _gen("V_SMALL", NAN, target=0.0, source="HYDRO", genre="TURBINAGE", max_p=55.0),
                             "PORTI_HP": _gen("V_SMALL", -3.0, source="HYDRO", genre="TURBINAGE", max_p=0.0)})
        site = _by_id(_layer(net, min_mw=50.0)[1])["S_SMALL|hydro"]
        assert (site["capacity"], site["capacity_source"]) == (58.0, "output")

    def test_a_unit_without_pmax_only_shows_once_it_produces(self):
        net = _site_network()
        _, layer = _layer(net, min_mw=100.0)
        site = _by_id(layer)["S_NOPMAX|wind"]
        assert (site["capacity"], site["capacity_source"]) == (120.0, "output")
        # ... and at the default threshold its 120 MW does not make a site.
        assert "S_NOPMAX|wind" not in _by_id(_layer(net)[1])

    def test_the_threshold_is_the_operators_and_inclusive(self):
        net = _site_network()

        def ids(mw: float) -> set[str]:
            return set(_by_id(_layer(net, mw)[1]))

        assert ids(100.0) >= {"S_SMALL|wind", "S_NOPMAX|wind", "S_WIND|wind"}
        assert ids(220.0) == {"S_HYD|hydro", "S_HYD|gas", "S_WIND|wind", "S_PH|gas"}  # the 220 MW gas plant: in
        assert ids(240.01) == {"S_HYD|hydro", "S_PH|gas"}  # the 240 MW wind farm and the 220 MW plant: out
        assert ids(5000.0) == set()
        assert _layer(net, 5000.0)[1]["total"] == 0

    def test_a_pumping_unit_produces_nothing(self):
        # IIDM: p > 0 draws power — the unit is stopped as a producer.
        net = _site_network({"PS_1": _gen("V_HYD", 150.0, source="HYDRO", genre="POMPAGE", max_p=250.0)})
        _, layer = _layer(net)
        pump = _by_id(layer)["S_HYD|storage"]
        assert (pump["capacity"], pump["running"], pump["production"]) == (250.0, 0, 0.0)
        (unit,) = [u for u in layer["units"] if u["plant"] == "S_HYD|storage"]
        assert not unit["running"] and unit["level"] == 0.0


class TestDrawing:
    def test_units_are_dots_filled_by_their_share_of_pmax(self):
        _, layer = _layer(_site_network())
        units = {u["id"]: u for u in layer["units"]}
        assert units["HYD_1"]["level"] == pytest.approx(120.0 / 150.0)
        assert not units["HYD_2"]["running"] and units["HYD_2"]["p"] == 0.0 and units["HYD_2"]["pmax"] == 150.0
        assert units["WND_3"]["level"] == pytest.approx(50.0 / 60.0)
        # A unit without a usable Pmax is scaled on the strongest output drawn, as on Carte-Front.
        assert units["PH_1"]["level"] == pytest.approx(1.0)
        assert {u["plant"] for u in layer["units"]} == set(_by_id(layer))

    def test_a_site_is_placed_at_its_substation_and_circles_its_dots(self):
        cmap, layer = _layer(_site_network())
        farm = _by_id(layer)["S_WIND|wind"]
        x, y = geography.project(*PLACES["S_WIND"], cmap.lat0)
        assert (farm["x"], farm["y"]) == pytest.approx((x, y), abs=0.05)
        dots = [u for u in layer["units"] if u["plant"] == "S_WIND|wind"]
        assert all(((u["x"] - farm["x"]) ** 2 + (u["y"] - farm["y"]) ** 2) ** 0.5 <= farm["r"] for u in dots)

    def test_the_sites_of_one_substation_fan_out(self):
        _, layer = _layer(_site_network())
        dam, gas = _by_id(layer)["S_HYD|hydro"], _by_id(layer)["S_HYD|gas"]
        assert abs(dam["x"] - gas["x"]) + abs(dam["y"] - gas["y"]) > 0.2

    def test_the_site_is_named_by_its_substation(self):
        _, layer = _layer(_site_network())
        assert _by_id(layer)["S_HYD|hydro"]["name"] == "Barrage de Test"
        assert _by_id(layer)["S_WIND|wind"]["name"] == "S_WIND"  # nameless: its id

    def test_a_site_of_many_units_is_one_dot(self):
        many = {f"MANY_{i}": _gen("V_MANY", -5.0, source="SOLAR", genre="PHOTOVOLTAIQUE", max_p=10.0)
                for i in range(MAX_UNIT_DOTS + 1)}
        _, layer = _layer(_site_network(many))
        farm = _by_id(layer)["S_MANY|solar"]
        assert (farm["units"], farm["capacity"]) == (MAX_UNIT_DOTS + 1, 10.0 * (MAX_UNIT_DOTS + 1))
        (dot,) = [u for u in layer["units"] if u["plant"] == "S_MANY|solar"]
        assert dot["p"] == pytest.approx(5.0 * (MAX_UNIT_DOTS + 1)) and dot["pmax"] == farm["capacity"]

    def test_the_largest_sites_are_drawn_first_when_there_are_too_many(self, monkeypatch):
        monkeypatch.setattr(sites_module, "MAX_SITES", 2)
        _, layer = _layer(_site_network())
        assert layer["total"] == 4 and [p["id"] for p in layer["plants"]] == ["S_PH|gas", "S_HYD|hydro"]
        assert {u["plant"] for u in layer["units"]} == {"S_PH|gas", "S_HYD|hydro"}

    def test_no_georeference_no_site(self):
        net = _site_network()
        snap = capture_snapshot(net)
        cmap = build_context_map(snap, layout={})
        assert site_layer(snap, cmap.zoning, {}, cmap.lat0, 100.0)["plants"] == []


class TestCountryMesh:
    """A grid spanning countries: every country's sites, foreign ones included."""

    def test_foreign_sites_are_drawn_without_a_home_country(self):
        net = FakeNetwork(
            substations={"S_FR": {"name": "", "country": "FR", "regionCvg": None},
                         "S_DE": {"name": "", "country": "DE", "regionCvg": None}},
            vls={"V_FR": "S_FR", "V_DE": "S_DE"},
            generators={"FR_1": _gen("V_FR", -100.0, source="HYDRO", genre="TURBINAGE", max_p=300.0),
                        "DE_1": _gen("V_DE", -300.0, source="WIND", genre="EOLIEN", max_p=600.0)},
            positions={"S_FR": {"latitude": 47.0, "longitude": 2.5}, "S_DE": {"latitude": 51.0, "longitude": 10.0}},
        )
        _, layer = _layer(net)
        assert set(_by_id(layer)) == {"S_FR|hydro", "S_DE|wind"}


class TestPlantDatabase:
    """An untyped, synthetic network (PyPSA-EUR bundle): the plant database gives the capacities."""

    GENERATORS = {
        "G_FR": {"capacity_mw": {"Wind Onshore": 250.0, "Wind Offshore": 100.0, "Solar": 60.0, "Nuclear": 5460.0},
                 "sites": {"Nuclear": {"name": "Gravelines", "lon": 2.1361, "lat": 51.0156,
                                       "units": [["Gravelines 1", 2730.0], ["Gravelines 2", 2730.0]]}}},
        "G_FR2": {"capacity_mw": {"Run-Of-River": 120.0, "Reservoir": 90.0}},
        # The network types G_DE (WIND): its own typing and Pmax win.
        "G_DE": {"capacity_mw": {"Lignite": 2000.0}},
    }

    @staticmethod
    def _positioned(net: FakeNetwork) -> FakeNetwork:
        # Output big enough for the estimated units to run (>= 1 MW): 400 MW per generator.
        net._gens["p"] = -400.0
        net._positions = net._positions.reindex(["S_FR", "S_FR2", "S_DE", "S_IT"])
        for sub, (lat, lon) in {"S_FR": (49.5, 2.0), "S_FR2": (45.0, 3.0), "S_DE": (51.0, 10.0), "S_IT": (45.5, 9.0)}.items():
            net._positions.loc[sub] = {"latitude": lat, "longitude": lon}
        return net

    def _layer(self, tmp_path, min_mw=DEFAULT_SITE_MIN_MW):
        net = self._positioned(_untyped_network())
        plants = load_plant_matching(_plants_file(tmp_path, self.GENERATORS))
        return _layer(net, min_mw, plants)

    def test_capacity_by_type_is_read_from_the_database(self, tmp_path):
        matching = load_plant_matching(_plants_file(tmp_path, self.GENERATORS))
        # Onshore + offshore wind are one type; the fuel types sharing a type sum.
        assert matching.capacity["G_FR"] == pytest.approx({"wind": 350.0, "solar": 60.0, "nuclear": 5460.0})
        assert matching.capacity["G_FR2"] == pytest.approx({"hydro": 210.0})

    def test_untyped_generators_get_their_sites_from_the_database(self, tmp_path):
        _, layer = self._layer(tmp_path)
        sites = _by_id(layer)
        # 350 MW of wind and 210 MW of hydro; the 60 MW solar is under the
        # threshold, and the nuclear plant is the nuclear layer's.
        assert set(sites) == {"S_FR|wind", "S_FR2|hydro"}
        wind = sites["S_FR|wind"]
        assert (wind["capacity"], wind["capacity_source"], wind["matched"]) == (350.0, "database", True)
        assert (wind["units"], wind["filiere"]) == (1, "wind")
        assert _layer(self._positioned(_untyped_network()), 50.0, load_plant_matching(
            _plants_file(tmp_path, self.GENERATORS)))[1]["total"] == 3

    def test_their_estimated_output_adds_up_to_the_zones_slice(self, tmp_path):
        cmap, layer = self._layer(tmp_path, min_mw=0.0)
        slices = next(z for z in cmap.payload["zones"] if z["id"] == "FR")["production"]
        by_type: dict[str, float] = {}
        for s in layer["plants"]:
            if s["id"].startswith("S_FR"):  # France's matched sites, not Germany's own wind
                by_type[s["filiere"]] = by_type.get(s["filiere"], 0.0) + s["production"]
        assert by_type["wind"] == pytest.approx(slices["wind"], abs=0.2)
        assert by_type["hydro"] == pytest.approx(slices["hydro"], abs=0.2)

    def test_the_networks_own_typing_wins_over_the_database(self, tmp_path):
        _, layer = self._layer(tmp_path, min_mw=0.0)
        (de,) = [s for s in layer["plants"] if s["id"].startswith("S_DE")]
        assert (de["filiere"], de["capacity"], de["capacity_source"]) == ("wind", 24.0, "pmax")
        assert de["production"] == 400.0

    def test_without_the_database_untyped_units_are_no_sites(self):
        _, layer = _layer(self._positioned(_untyped_network()), min_mw=0.0)
        assert [s["id"] for s in layer["plants"]] == ["S_DE|wind"]


class TestService:
    @pytest.fixture
    def service(self) -> ContextMapService:
        service = ContextMapService()
        service.capture(_site_network())
        return service

    def test_none_before_a_study_is_loaded(self):
        assert ContextMapService().sites(200.0) is None

    def test_sites_are_stamped_with_the_capture_and_kept_per_threshold(self, service):
        first = service.sites(200.0)
        assert first["capture_id"] == 1 and first["total"] == 4
        assert service.sites(200.0) is first
        assert service.sites(100.0)["total"] > first["total"]
        service.capture(_site_network())
        assert service.sites(200.0)["capture_id"] == 2

    def test_a_map_that_is_unavailable_has_no_site(self):
        service = ContextMapService()
        service.capture(FakeNetwork(substations={"S": {"name": "", "country": "", "regionCvg": None}},
                                    vls={"V": "S"}, generators={"G": _gen("V", -300.0, genre="GAZ", max_p=400.0)}))
        assert service.sites(0.0) == {"min_mw": 0.0, "total": 0, "plants": [], "units": [], "capture_id": 1}

    def test_only_the_last_thresholds_are_kept(self, service):
        for mw in range(10):
            service.sites(float(mw))
        assert len(service.get_map().sites) == 8


class TestRoute:
    @pytest.fixture
    def client(self, monkeypatch):
        from expert_backend import context_map_api
        from expert_backend.main import app
        service = ContextMapService()
        monkeypatch.setattr(context_map_api, "context_map_service", service)
        return TestClient(app), service

    def test_404_before_a_study_is_loaded(self, client):
        http, _ = client
        response = http.get("/api/context-map/sites")
        assert response.status_code == 404 and response.json()["code"] == "NOT_FOUND"

    def test_the_threshold_is_a_query_parameter(self, client):
        http, service = client
        service.capture(_site_network())
        default = http.get("/api/context-map/sites").json()
        assert default["min_mw"] == 200.0 and default["total"] == 4 and default["capture_id"] == 1
        wide = http.get("/api/context-map/sites", params={"min_mw": 100}).json()
        assert wide["min_mw"] == 100.0 and wide["total"] > default["total"]
        assert {"id", "name", "filiere", "x", "y", "r", "units", "running", "production", "capacity",
                "capacity_source", "matched"} <= set(wide["plants"][0])
        json.dumps(wide)  # plain JSON: no NaN, no numpy scalar

    def test_gzipped_when_the_client_accepts_it(self, client):
        http, service = client
        service.capture(_site_network())
        response = http.get("/api/context-map/sites", headers={"accept-encoding": "gzip"})
        assert response.status_code == 200

    @pytest.mark.parametrize("value", ["-1", "abc", "2000000"])
    def test_a_threshold_out_of_range_is_refused(self, client, value):
        http, service = client
        service.capture(_site_network())
        assert http.get("/api/context-map/sites", params={"min_mw": value}).status_code == 422
