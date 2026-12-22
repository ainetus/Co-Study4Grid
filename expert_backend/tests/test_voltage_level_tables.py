# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""The recommender's voltage-level tables, filled from the network in memory
(``services/analysis/voltage_level_tables.py``)."""

import logging
import os
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pandas as pd
import pytest

from expert_backend.services.analysis.voltage_level_tables import share_voltage_levels


def _network(names, voltages=(400.0, 225.0, 63.0)):
    """A network of three voltage levels, as pypowsybl gives their table."""
    network = MagicMock()
    network.get_voltage_levels.return_value = pd.DataFrame(
        {"nominal_v": voltages, "name": names}, index=["VL1", "VL2", "VL3"])
    return network


@pytest.fixture
def library():
    """What the app reads and fills in the recommender's ``visualization`` module."""
    module = SimpleNamespace(
        _zone_voltage_levels_cache={"an earlier study": {}},
        _zone_voltage_level_names_cache={"an earlier study": {}},
        _resolve_network_file=lambda path: path,
    )
    package = SimpleNamespace(visualization=module)
    with patch.dict(sys.modules, {"expert_op4grid_recommender.graph_analysis": package}):
        yield module


@pytest.fixture
def network_file(tmp_path):
    path = tmp_path / "network.xiidm"
    path.write_text("not parsed")
    return path


class TestShareVoltageLevels:
    def test_both_tables_replace_the_earlier_study(self, library, network_file):
        network = _network(["Saucats 400kV", "Cantegrit 225kV", "Dax 63kV"])

        assert share_voltage_levels(network, network_file) is True

        key = (str(network_file), os.path.getmtime(network_file))
        assert library._zone_voltage_levels_cache == {key: {"VL1": 400.0, "VL2": 225.0, "VL3": 63.0}}
        assert library._zone_voltage_level_names_cache == {
            key: {"VL1": "Saucats 400kV", "VL2": "Cantegrit 225kV", "VL3": "Dax 63kV"}}

    @pytest.mark.parametrize("no_name", ["", None, float("nan"), "VL2"])
    def test_a_voltage_level_without_a_name_of_its_own_is_left_out(self, library, network_file, no_name):
        assert share_voltage_levels(_network(["Saucats 400kV", no_name, "Dax 63kV"]), network_file)

        (names,) = library._zone_voltage_level_names_cache.values()
        assert names == {"VL1": "Saucats 400kV", "VL3": "Dax 63kV"}

    def test_a_missing_file_leaves_the_caches_alone(self, library, tmp_path):
        assert share_voltage_levels(_network(["a", "b", "c"]), tmp_path / "gone.xiidm") is False
        assert list(library._zone_voltage_levels_cache) == ["an earlier study"]

    def test_a_network_that_cannot_be_read_leaves_the_caches_alone(self, library, network_file):
        network = MagicMock()
        network.get_voltage_levels.side_effect = RuntimeError("pypowsybl")

        assert share_voltage_levels(network, network_file) is False
        assert list(library._zone_voltage_levels_cache) == ["an earlier study"]
        assert list(library._zone_voltage_level_names_cache) == ["an earlier study"]

    def test_a_recommender_that_keeps_them_another_way_reads_the_file(self, library, network_file, caplog):
        del library._zone_voltage_level_names_cache

        with caplog.at_level(logging.WARNING):
            assert share_voltage_levels(_network(["a", "b", "c"]), network_file) is False

        assert list(library._zone_voltage_levels_cache) == ["an earlier study"]
        assert "will read the network file again" in caplog.text


class TestWithTheRealRecommender:
    """The caches are private to the library: a release that moves them must fail
    here, not quietly parse the network file twice more in every study."""

    def test_it_draws_from_the_shared_tables_without_opening_the_file(self, tmp_path):
        visualization = pytest.importorskip("expert_op4grid_recommender.graph_analysis.visualization")
        pn = pytest.importorskip("pypowsybl.network")
        network = pn.create_empty()
        network.create_substations(id=["S1", "S2"])
        network.create_voltage_levels(
            id=["VL1", "VL2", "VL3"], substation_id=["S1", "S1", "S2"], topology_kind=["BUS_BREAKER"] * 3,
            nominal_v=[400.0, 225.0, 225.0], name=["Saucats 400kV", "", "VL3"])
        path = tmp_path / "network.xiidm"
        network.save(str(path), format="XIIDM")
        loaded = pn.load(str(path))
        with patch.object(visualization, "_zone_voltage_levels_cache", {}), \
                patch.object(visualization, "_zone_voltage_level_names_cache", {}):
            in_the_file = (visualization.get_zone_voltage_levels(path),
                           visualization.get_zone_voltage_level_names(path))
            visualization._zone_voltage_levels_cache.clear()
            visualization._zone_voltage_level_names_cache.clear()

            assert share_voltage_levels(loaded, path) is True

            with patch.object(visualization.pp.network, "load", side_effect=AssertionError("file parsed again")):
                shared = (visualization.get_zone_voltage_levels(path),
                          visualization.get_zone_voltage_level_names(path))
        assert shared == in_the_file == ({"VL1": 400.0, "VL2": 225.0, "VL3": 225.0}, {"VL1": "Saucats 400kV"})
