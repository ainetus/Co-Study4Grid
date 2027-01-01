# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.
"""The sessions the replay is checked on: together, every view of the app and
every kind of gesture."""
from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from http.client import HTTPConnection
from pathlib import Path
from typing import Any

from backend import ROOT
from operator_at_work import MAIN, Operator

DATA = ROOT / "data"
CONTINGENCY = "P.SAOL31RONCI"
# The window of a tab's table.
TABLE = "costudy4grid_state_table"

# The files of each grid: network, actions, layout.
SMALL = ("bare_env_small_grid_test/grid.xiidm", "action_space/reduced_model_actions_test.json", "bare_env_small_grid_test/grid_layout.json")
FRANCE = ("pypsa_eur_fr225_400/situations/2025-01-14_0800Z_opf/network.xiidm", "pypsa_eur_fr225_400/actions.json",
          "pypsa_eur_fr225_400/grid_layout.json")


@dataclass(frozen=True)
class Session:
    """What somebody does in the app, from the page it opens on."""
    play: Callable[[Operator], None]
    grid: tuple[str, str, str] = SMALL
    # Of the settings, those of its own.
    settings: dict[str, Any] = field(default_factory=dict)
    address: str = ""
    # Their machine: the language of the browser, the room its scroll bars
    # take (px), whether the system asks for fewer animations.
    language: str = "en-US"
    scroll_bars: int = 15
    fewer_animations: bool = False

    def settings_in(self, folder: Path) -> dict[str, Any]:
        """The settings the app opens with, its sessions saved in ``folder``."""
        bundled: dict[str, Any] = json.loads((ROOT / "config.default.json").read_text("utf-8"))
        network, actions, layout = (str(DATA / file) for file in self.grid)
        return {
            **bundled, "network_path": network, "action_file_path": actions, "layout_path": layout,
            "output_folder_path": str(folder),
            "min_redispatch": 0, "min_load_shedding": 0, "min_renewable_curtailment_actions": 0, **self.settings,
        }


# ----- What the sessions share


def load_study(op: Operator) -> None:
    op.pause(0.8)
    with op.until("server_answered", request="network-diagram"):
        op.click(op.page.get_by_role("button", name="Load Study"))
    op.pause(0.8)


def pick(op: Operator, contingency: str = CONTINGENCY) -> None:
    op.click(op.page.locator(".cs4g-contingency__control"))
    op.page.keyboard.type(contingency[2:9], delay=60)
    op.pause(0.6)
    op.press("Enter")


def trigger(op: Operator, contingency: str = CONTINGENCY) -> None:
    pick(op, contingency)
    op.look("the contingency picked")
    with op.until("server_answered", request="contingency-diagram-patch"):
        op.click("contingency-trigger")
    op.pause(1.0)


def analyse(op: Operator) -> None:
    with op.until("analysis_step2_completed"):
        op.click("analyze-suggest")
    op.pause(1.0)


def table_button(op: Operator, tab: str, *, window: str = MAIN) -> None:
    with op.until("server_answered", request="state-table"):
        op.click(f"tab-table-{tab}", window=window)
    op.pause(0.6)


def zoom_button(op: Operator, title: str, *, window: str = MAIN) -> None:
    op.click(op.windows()[window].locator(f'[data-testid="zoom-controls"] button[title="{title}"]:visible').first, window=window)
    op.pause(0.7)


def unzoom(op: Operator) -> None:
    op.click(op.page.locator('[data-testid="zoom-controls"] button:visible', has_text="Unzoom"))
    op.pause(0.7)


def close_sld(op: Operator) -> None:
    """Close the single-line diagram — a wide one goes past the window: moved first."""
    close = op.page.locator('[data-testid="sld-overlay"] button[title*="lose"]').first
    cross, title, window = close.bounding_box(), op.at("sld-overlay-title").bounding_box(), op.page.viewport_size
    assert cross and title and window
    beyond = cross["x"] + 40 - window["width"]
    if beyond > 0:
        op.drag((title["x"] + 5, title["y"] + 5), (title["x"] + 5 - beyond, title["y"] + 5))
    op.click(close)


def open_settings(op: Operator, tab: int) -> None:
    op.click(op.page.locator('button[title="Settings"]'))
    op.click(op.page.locator('[data-testid="settings-tabs"] button').nth(tab))


# ----- The sessions


def maps(op: Operator) -> None:
    """The situation map, the network as it is, its tables."""
    load_study(op)
    op.look("the situation map")
    op.rest(op.page.locator('[data-testid^="context-map-zone-"]').first)
    op.look("what a zone tells")
    op.pass_by(op.page.locator('[data-testid^="context-map-zone-"]').nth(4))
    op.look("what another one does, as the pointer goes by")
    op.stroll((560, 330), (1010, 430), (900, 700), (620, 560))
    op.look("where the pointer went over the map")
    op.click("context-map-filieres-select-all")
    op.look("every unit")
    op.wheel("context-map", -5, at=(700, 260))
    op.look("the map closer")
    box = op.at("context-map").bounding_box()
    assert box
    op.drag((box["x"] + 500, box["y"] + 400), (box["x"] + 380, box["y"] + 330))
    op.look("the map moved")
    zoom_button(op, "Zoom In")
    op.look("the map closer, by its button")
    with op.until("server_answered", request="context-map/network"):
        op.click("context-map-network-400-toggle")
    op.look("the 400 kV network")
    op.click(op.page.get_by_role("button", name="Unzoom"))
    op.look("the whole map")
    table_button(op, "context")
    op.look("the situation's injections")
    op.click(op.page.locator('[data-testid^="injection-row-"][data-testid$="-name"]').nth(3))
    op.look("an injection shown on the map")
    op.click("state-table-view-consignations")
    op.look("the consigned lines")
    op.click("state-table-close")

    op.click("tab-button-n")
    op.look("the network")
    op.wheel("n-svg-container", -4, at=(560, 380), drift=(3, 2))
    op.look("the network closer")
    op.drag((900, 500), (820, 440))
    op.look("the network moved")
    op.click(op.disk_in_sight("n"))
    op.look("a voltage level found")
    _view(op, "flow-metric-toggle-n", "Loading %")
    op.look("loadings")
    op.click("values-switch-n")
    op.click("toggle-vl-names")
    op.look("no value, no name")
    op.rest(op.disk_in_sight("n", 1))
    op.look("a name on hover")
    op.click("toggle-vl-names")
    op.click("values-switch-n")
    _view(op, "flow-metric-toggle-n", "MW")
    op.type("inspect-input-n", "ECHAL")
    op.look("typed in the middle of a name")
    op.click("inspect-input-n", count=3)
    op.page.keyboard.type("ECHAL", delay=60)
    op.pause(0.6)
    op.look("what is called ECHAL")
    op.press("Enter")
    op.look("one of them found")
    op.click("kv-filter-open")
    slider = op.at("kv-filter-min").bounding_box()
    assert slider
    middle, top, bottom = slider["x"] + 14, slider["y"], slider["y"] + slider["height"]
    op.drag((middle, bottom - 9), (middle, top + 30))
    op.look("some voltages only")
    op.click("kv-filter-close")
    zoom_button(op, "Zoom Out")
    table_button(op, "n")
    op.look("the flows")
    op.type("branch-table-filter-name", "ALBER")
    op.look("the flows of a few lines")
    op.click("state-table-close")
    op.click("header-theme-toggle")
    op.look("in the dark")
    op.click("sidebar-collapse-button")
    op.look("without the sidebar")
    op.click("sidebar-expand-button")
    op.zoom(1.25)
    op.look("the browser zoomed in")
    op.wheel("n-svg-container", 2)
    op.look("the network further, on that page")


def analysis(op: Operator) -> None:
    """A contingency, the analysis, its graph and its actions."""
    load_study(op)
    trigger(op)
    op.look("the contingency on the map")
    op.click("context-map-focus")
    op.look("the contingency closer")
    op.click("tab-button-contingency")
    op.look("the network after it")
    _view(op, "view-mode-toggle-contingency", "Impacts")
    op.look("what it changed")
    _view(op, "flow-metric-toggle-contingency", "Loading %")
    op.look("the loadings it changed")
    op.rest("sidebar-summary-overloads-bubble")
    op.look("the overloads monitored")
    op.click(op.page.locator('[data-testid^="overload-info-toggle-"]').first)
    op.look("one of them left out")
    op.click(op.page.locator('[data-testid^="overload-info-toggle-"]').first)
    op.rest("contingency-svg-container", at=(300, 500))
    op.click(op.page.locator('[data-testid="sidebar-summary-overloads"] button').first)
    op.look("an overload closer")

    analyse(op)
    op.look("the overflow graph")
    op.click("display-prioritized-actions")
    op.look("the actions found")
    op.wheel("overflow-geo-view", -3, at=(560, 380))
    op.look("the graph closer")
    op.click(op.pin(1))
    op.look("an action's card on the graph")
    op.press("Escape")
    op.click("overflow-geo-pins-toggle")
    op.look("the graph alone")
    op.click("overflow-geo-pins-toggle")
    op.click(op.page.locator('[data-testid^="overflow-geo-layer-"]').nth(2))
    op.look("a layer of the graph")
    op.click("overflow-geo-min-report", at=(40, 8))
    op.look("the main reports")

    cards = op.page.locator('[data-testid^="action-card-"][data-testid$="-loading"]')
    op.rest(cards.first)
    op.look("what a card tells")
    with op.until("server_answered", request="action-variant-diagram-patch"):
        op.click(op.card(0))
    op.pause()
    op.look("the network after an action")
    op.click(op.star(0))
    op.look("the action kept")
    op.click(op.cross(0))
    op.look("another one left out")
    op.click("show-more-suggestions")
    op.stroll((180, 860), (180, 420), (800, 480))
    op.look("more suggestions")
    op.wheel("sidebar-scroll", 6)
    op.look("further down the feed")
    op.click("compare-actions-button")
    op.look("the actions compared")
    op.click("compare-sort-max")
    op.look("the actions by loading")
    op.press("Escape")

    op.click("tab-button-overflow")
    with op.until("server_answered", request="results/pdf"):
        op.click(op.page.get_by_role("button", name="Hierarchical"))
    op.pause(1.0)
    op.look("the hierarchical graph")
    op.wheel(op.viewer().locator("#stage"), -3)
    op.look("the hierarchical graph closer")
    op.click(op.viewer().locator("g.node").nth(4))
    op.look("one of its nodes")
    op.type(op.viewer().locator("#search"), "PYM")
    op.look("the graph searched")
    op.click(op.page.get_by_role("button", name="Geo", exact=True))
    op.look("the graph on the network again")

    with op.until("server_answered", request="actions"):
        op.click(op.page.get_by_role("button", name="+ Manual Selection"))
    op.look("every action scored")
    op.type("manual-selection-search", "disco_PYM")
    op.look("the actions searched")
    op.click("manual-selection-close")


def combinations(op: Operator) -> None:
    """Several actions together: estimated as they are selected, then simulated."""
    one_line, other_line = "disco_BEON L31CPVAN", "disco_BEON L31P.SAO"
    merging, shedding = "node_merging_PYMONP3", "load_shedding_BEON3 TR311"
    together = f"{shedding}+{merging}+reco_GEN.PY762"

    def select(action: str) -> None:
        row = op.at("explore-pairs-scroll").locator("tr", has=op.page.get_by_test_id(f"explore-name-{action}"))
        op.click(row.locator('input[type="checkbox"]'))

    load_study(op)
    trigger(op)
    analyse(op)
    op.click("display-prioritized-actions")
    op.click(op.page.get_by_role("button", name="++ Combine"))
    op.look("the pairs the analysis estimated")
    op.click("tab-explore")
    op.look("the actions to combine")
    select(one_line)
    select(other_line)
    op.pause()
    op.look("two lines that cannot be estimated together")
    op.click(op.at(f"chip-{one_line}").locator("span").last)
    select(other_line)
    select(merging)
    with op.until("combine_pair_estimated"):
        select(shedding)
    op.pause()
    op.look("two actions estimated together")
    with op.until("combine_pair_estimated"):
        select("reco_GEN.PY762")
    op.pause()
    op.look("three of them estimated")
    op.click(f"explore-mw-{shedding}", count=3)
    with op.until("combine_pair_estimated"):
        op.page.keyboard.type("4.2", delay=60)
    op.pause()
    op.look("estimated again, with less shed")
    with op.until("combine_pair_simulated"):
        op.click("simulate-combined-button")
    op.pause(1.0)
    op.look("the three simulated")
    op.click("tab-computed")
    op.look("the pairs, those of the action changed estimated again")
    with op.until("combine_pair_simulated"):
        op.click(op.at("computed-pairs-scroll").get_by_role("button", name="Simulate", exact=True).first)
    op.pause(1.0)
    op.look("a pair of the analysis simulated")
    op.click("tab-explore")
    op.click(op.page.get_by_role("button", name="Clear All"))
    op.look("no action to combine")
    with op.until("combine_single_simulated"):
        op.click(op.at("explore-pairs-scroll").get_by_role("button", name="Simulate", exact=True).first)
    op.pause(1.0)
    op.look("an action simulated from its row")
    op.click(op.page.get_by_label("Close Combine Actions"))
    op.look("the combinations in the feed")

    op.click(f"action-card-{together}-severity")
    op.pause(1.0)
    op.click(f"edit-mw-{together}", count=3)
    op.page.keyboard.type("5", delay=60)
    op.pause()
    with op.until("server_answered", request="action-variant-diagram-patch"):
        op.click(f"resimulate-{together}")
    op.pause(1.0)
    op.look("the combination with more shed")
    unzoom(op)
    with op.until("server_answered", request="action-variant-sld"):
        op.click(op.disk("action", "PYMONP3"), count=2)
    op.pause()
    with op.until("server_answered", request="sld-topology-preview"):
        op.click(op.page.locator('[data-testid="sld-overlay-body"] .sld-breaker').first)
    op.pause()
    op.look("a maneuver on top of it")
    with op.until("sld_topology_simulated"):
        op.click("sld-edit-simulate")
    op.pause(2.0)
    op.look("the network after them all")


def windows(op: Operator) -> None:
    """Windows of their own: tabs, tables, single-line diagrams."""
    n_window = "costudy4grid_tab_n"
    load_study(op)
    trigger(op)
    op.click("tab-button-n")
    op.click("tab-detach-n")
    op.pause(1.2)
    op.look("the network in its own window")
    op.resize(n_window, 1000, 700)
    op.look("that window smaller")
    op.move(n_window, 320, 90)
    op.look("that window elsewhere")
    op.wheel("n-svg-container", -4, window=n_window)
    op.look("the network closer in its window")
    op.click(op.disk("n", "PYMONP6", n_window), window=n_window, travel=(2, 1))
    op.look("a voltage level found there, the network a little aside")
    with op.until("server_answered", request="n-sld"):
        op.click(op.disk("n", "PYMONP6", n_window), window=n_window, count=2)
    op.pause()
    op.look("its single-line diagram there")
    op.wheel("sld-overlay-body", -2, window=n_window)
    op.look("the single-line diagram closer")
    op.click(op.windows()[n_window].locator('[data-testid="sld-overlay"] button[title*="lose"]').first, window=n_window)
    op.click("tab-detach-n")
    op.look("the network back in the app")

    op.click("tab-button-contingency")
    with op.until("server_answered", request="contingency-sld"):
        op.click(op.disk("contingency", "PYMONP3"), count=2)
    op.pause()
    op.look("a single-line diagram after the contingency")
    title = op.at("sld-overlay-title").bounding_box()
    assert title
    op.drag((title["x"] + 5, title["y"] + 5), (title["x"] + 125, title["y"] + 65))
    op.look("that diagram moved")
    op.click("sld-flow-metric-loading")
    op.look("its loadings")
    op.click("sld-tab-n")
    op.pause(0.8)
    op.look("before the contingency")
    op.click("sld-tab-contingency")
    op.pause(0.8)
    with op.until("server_answered", request="sld-topology-preview"):
        op.click(op.page.locator('[data-testid="sld-overlay-body"] .sld-breaker').first)
    op.pause()
    op.look("a breaker to operate")
    with op.until("sld_topology_simulated"):
        op.click("sld-edit-simulate")
    op.pause(2.0)
    op.look("the network after the maneuver")

    table_button(op, "n")
    op.look("the flows over the network")
    table = op.at("state-table-panel").bounding_box()
    assert table
    corner = table["x"] + table["width"] - 5, table["y"] + table["height"] - 5
    op.drag(corner, (corner[0] - 90, corner[1] - 200))
    op.look("the table smaller")
    titlebar = op.at("state-table-titlebar").bounding_box()
    assert titlebar
    op.drag((titlebar["x"] + 600, titlebar["y"] + 20), (titlebar["x"] + 530, titlebar["y"] + 90))
    op.look("the table moved")
    op.click("branch-table-sort-loading_after")
    op.look("the table sorted")
    op.wheel("branch-table-body", 5)
    op.look("further down the table")
    op.click(op.page.get_by_role("button", name="Own window"))
    op.pause(1.0)
    op.look("the table in its own window")
    op.carry(TABLE, 2, (2560, 1440))
    op.look("the table on a screen twice as dense")
    op.click("branch-table-sort-loading_after", window=TABLE)
    op.look("the table there, sorted the other way")


def sessions(op: Operator) -> None:
    """Settings, a session saved, then opened again."""
    load_study(op)
    op.open_again()
    load_study(op)
    op.click(op.page.locator('button[title="Settings"]'))
    op.look("the settings")
    op.click(op.page.locator('[data-testid="settings-tabs"] button').nth(1))
    op.look("the recommender's settings")
    op.click(op.page.locator('[data-testid="settings-tabs"] button').nth(2))
    op.look("the last settings")
    op.click(op.page.locator('[data-testid="settings-tabs"] button').nth(1))
    op.click("nInitialSuggestions", count=3)
    op.page.keyboard.type("5")
    op.pause()
    op.click(op.page.get_by_role("button", name="Apply", exact=True))
    op.look("are you sure?")
    with op.until("server_answered", request="network-diagram"):
        op.click(op.page.get_by_role("button", name="Confirm"))
    op.pause(1.0)
    op.look("the study with other settings")
    trigger(op)
    analyse(op)
    op.click("display-prioritized-actions")
    op.look("the actions found")
    op.click(op.star(0))
    with op.until("server_answered", request="save-session"):
        op.click(op.page.get_by_role("button", name="Save Results"))
    op.pause()
    op.look("the session saved")
    op.pause(6.0)
    with op.until("server_answered", request="list-sessions"):
        op.click(op.page.get_by_role("button", name="Reload Session"))
    op.look("the sessions there are")
    with op.until("session_reloaded"):
        op.click(op.page.locator('[data-testid="reload-session-list"] > *').first)
    op.pause(3.0)
    op.look("the session again")
    op.click("tab-button-overflow")
    op.pause()
    op.look("its graph")
    op.click(op.card(0))
    op.pause(2.0)
    op.look("one of its actions")


def controls(op: Operator) -> None:
    """Every kind of field: sliders, lists, numbers, boxes."""
    load_study(op)
    op.click("context-map-filieres-select-all")
    slider = op.at("context-map-min-load").bounding_box()
    assert slider
    left, middle = slider["x"], slider["y"] + slider["height"] / 2
    op.drag((left + 7, middle), (left + 70, middle))
    op.look("the most loaded units")
    op.click("notices-pill")
    op.look("the notices")
    op.click(op.page.locator('[data-testid="notices-list"] button[aria-label^="Dismiss"]').first)
    op.look("one of them put away")
    op.click("notices-pill")

    op.click(op.page.locator('button[title="Settings"]'))
    op.click(op.page.locator('[data-testid="settings-tabs"] button').nth(1))
    field = op.at("nInitialSuggestions").bounding_box()
    assert field
    op.click("nInitialSuggestions", at=(field["width"] - 8, 6))
    op.look("one suggestion more")
    op.press("Tab")
    op.press("Shift+Tab")
    op.press("Shift+Tab")
    op.look("on the field before")
    op.click("requireFirstGuess")
    op.look("a box ticked")
    op.click(op.page.locator('[data-testid="settings-footer"] button').first)
    op.look("none of it kept")

    trigger(op)
    op.click("sidebar-summary-clear")
    op.look("no contingency any more")
    trigger(op)
    with op.until("server_answered", request="actions"):
        op.click("make-first-guess-button")
    op.type("manual-selection-search", "disco_PYM")
    with op.until("manual_action_simulated"):
        op.click(op.page.locator('[data-testid="manual-selection-list"] [data-testid^="action-card-"]').first)
    op.look("a first guess")
    op.type("additional-lines-input", "CPVAN")
    op.look("the lines to add")
    op.click(op.page.locator('[data-testid="additional-lines-options"] > *').first)
    op.look("a line added")
    op.pick("analyzeRecommenderModel", "Random")
    op.click("analyze-suggest")
    op.pause(0.3)
    op.click("cancel-analysis")
    op.look("the analysis left there")
    op.pause(3.0)
    analyse(op)
    op.click("display-prioritized-actions")
    op.look("actions at random")
    op.click("sidebar-filter-threshold-input", count=3)
    op.page.keyboard.type("90", delay=60)
    op.pause(0.6)
    op.look("those under 90 %")
    op.press("ArrowUp")
    op.press("ArrowUp")
    op.click("sidebar-filter-category-orange")
    op.look("without the orange ones")
    op.click("sidebar-filter-category-green", count=2)
    op.look("the green ones alone")


def views(op: Operator) -> None:
    """The graph, an action and a table in windows of their own."""
    graph, action, scored = "costudy4grid_tab_overflow", "costudy4grid_tab_action", "costudy4grid_manual_selection"
    load_study(op)
    trigger(op)
    analyse(op)
    op.click("display-prioritized-actions")
    op.click("tab-detach-overflow")
    op.pause(1.2)
    op.look("the graph in its own window")
    op.wheel("overflow-geo-view", -3, window=graph, at=(500, 300))
    op.look("the graph closer")
    with op.until("server_answered", request="results/pdf"):
        op.click(op.windows()[graph].get_by_role("button", name="Hierarchical"), window=graph)
    op.pause(1.0)
    op.look("the hierarchical graph there")
    op.wheel(op.viewer(graph).locator("#stage"), -3, window=graph)
    op.click(op.viewer(graph).locator("#layer-pins, #sidebar input[type=checkbox]").first, window=graph)
    op.look("a layer left out")
    op.close(graph)
    op.look("the graph back in the app")

    with op.until("server_answered", request="action-variant-diagram-patch"):
        op.click(op.card(0))
    op.pause()
    op.click("tab-detach-action")
    op.pause(1.2)
    op.click(op.windows()[action].get_by_role("button", name="Tie"), window=action)
    op.click("tab-button-contingency")
    op.wheel("contingency-svg-container", -4)
    op.look("the action beside the contingency, moving together")
    op.click(op.windows()[action].locator('[data-testid^="flow-metric-toggle-"] button', has_text="Loading %"), window=action)
    op.look("the loadings after it")

    unzoom(op)
    with op.until("server_answered", request="contingency-sld"):
        op.click(op.disk("contingency", "PYMONP3"), count=2)
    op.pause()
    op.click("sld-overflow-graph-toggle")
    op.look("the graph on the single-line diagram")
    op.click("sld-overflow-graph-toggle")
    op.click(op.page.locator('[data-testid="sld-overlay-body"] .sld-injection-name-btn').first)
    op.look("a consumption to change")
    op.click("sld-injection-input", count=3)
    op.page.keyboard.type("4", delay=60)
    op.click("sld-injection-apply")
    op.look("the consumption changed")
    with op.until("sld_topology_simulated"):
        op.click("sld-edit-simulate")
    op.pause(2.0)
    op.look("the network with it")

    with op.until("server_answered", request="actions"):
        op.click(op.page.get_by_role("button", name="+ Manual Selection"))
    op.click("manual-selection-window-toggle")
    op.pause(1.0)
    op.look("the actions scored, in their own window")
    op.type("manual-selection-search", "disco_PYM", window=scored)
    op.look("the actions searched there")
    op.close(scored)
    op.look("that window closed")


def pins(op: Operator) -> None:
    """The actions pinned on the graph, its lines and its nodes, in both its views."""
    load_study(op)
    trigger(op)
    analyse(op)
    op.click("display-prioritized-actions")
    op.click(op.pin())
    op.look("an action's card on the graph")
    op.press("Escape")
    with op.until("server_answered", request="action-variant-sld"):
        op.click(op.pin(), count=2)
    op.pause()
    op.look("the substation it acts on")
    close_sld(op)
    op.click("filter-show-unsimulated")
    op.look("the actions nobody simulated")
    with op.until("manual_action_simulated"):
        op.click(op.pin(simulated=False), count=2)
    op.pause(1.0)
    op.look("one of them simulated")
    op.click("filter-show-unsimulated")
    op.click("filter-combined-only")
    op.look("the combinations alone")
    op.click("filter-combined-only")

    op.click(op.line_on_a_loop())
    op.look("the loop of a line")
    op.click("overflow-geo-loop-clear")
    zoom_button(op, "Zoom In")
    op.look("the graph closer")
    zoom_button(op, "Zoom Out")
    unzoom(op)
    op.type("overview-inspect-input", "PYMON")
    op.press("Enter")
    op.pause(0.7)
    op.look("a voltage level of the graph")
    op.click(op.page.locator('[data-testid="overview-controls"] button[title="Clear"]'))
    op.click(op.page.locator('[data-testid="overflow-geo-layers"] button', has_text="Unselect all"))
    op.look("no layer of the graph")
    op.click(op.disk("overflow", "H.PAUP7"))
    op.look("another voltage level, by a click")
    with op.until("server_answered", request="action-variant-sld"):
        op.click(op.disk("overflow", "H.PAUP7"), count=2)
    op.pause()
    op.look("its single-line diagram")
    close_sld(op)
    op.click(op.page.locator('[data-testid="overflow-geo-layers"] button', has_text="Select all").first)

    op.click("tab-button-contingency")
    op.click(op.pin(on="contingency-svg-container"))
    op.look("an action's card after the contingency")
    op.press("Escape")
    op.click("pins-switch-contingency")
    op.look("no action there")

    op.click("tab-button-overflow")
    with op.until("server_answered", request="results/pdf"):
        op.click(op.page.get_by_role("button", name="Hierarchical"))
    op.pause(1.0)
    op.stroll((180, 700), (460, 500), (1000, 620), (1000, 20), (700, 400))
    op.look("where the pointer went over the hierarchical graph")
    op.click(op.viewer_pin())
    op.look("an action's card on the hierarchical graph")
    op.click("overflow-pin-popover-close")
    with op.until("server_answered", request="action-variant-sld"):
        op.click(op.viewer_pin(), count=2)
    op.pause()
    op.look("the substation it acts on, from there")
    close_sld(op)
    with op.until("overflow_node_double_clicked"):
        op.click(op.viewer().locator("g.node").nth(4), count=2)
    op.pause(1.0)
    op.look("a node's single-line diagram")
    close_sld(op)
    op.click(op.viewer().locator("#layers-select-none"))
    op.look("no layer of the hierarchical graph")


def retouches(op: Operator) -> None:
    """Values changed, maneuvers and actions taken back."""
    table = "costudy4grid_state_table"
    load_study(op)
    trigger(op)
    analyse(op)
    op.click("display-prioritized-actions")
    op.click("show-all-suggestions")
    op.look("every suggestion")
    op.click(op.cross(2))
    op.click(op.page.get_by_role("button", name="Rejected Actions"))
    op.look("the one left out")
    op.click(op.page.get_by_role("button", name="Suggested Actions"))
    with op.until("server_answered", request="action-variant-diagram-patch"):
        op.click(op.page.locator('[data-testid^="action-card-load_shedding"][data-testid$="-severity"]').first)
    op.pause(1.0)
    op.look("the consumption shed")
    op.click(op.page.locator('[data-testid^="edit-mw-"]').first)
    op.press("ArrowDown")
    op.press("ArrowDown")
    with op.until("server_answered", request="action-variant-diagram-patch"):
        op.click(op.page.locator('[data-testid^="resimulate-"]').first)
    op.pause(1.0)
    op.look("a little less shed")
    op.click("action-tab-deselect-chip")
    op.look("no action any more")

    op.click("tab-button-contingency")
    with op.until("server_answered", request="contingency-sld"):
        op.click(op.disk("contingency", "PYMONP3"), count=2)
    op.pause()
    diagram = op.page.locator('[data-testid="sld-overlay-body"]')
    breakers = diagram.locator(".sld-breaker")
    op.click(breakers.nth(0), travel=(4, 2))
    op.look("the hand slipped: the diagram moved, no breaker did")
    op.click(breakers.nth(0))
    # The diagram changes under this press: the browser makes no click of it.
    with op.pressing(breakers.nth(1)), op.until("server_answered", request="sld-topology-preview"):
        pass
    op.look("one breaker to operate")
    with op.until("server_answered", request="sld-topology-preview"):
        op.click(breakers.nth(1))
    op.pause()
    op.look("two breakers to operate")
    maneuvers = op.at("sld-edit-panel")
    op.click(maneuvers.locator('[data-testid^="sld-edit-focus-"]').first)
    op.look("one of them")
    op.click(maneuvers.locator('[data-testid^="sld-edit-focus-"]').first)
    op.click(maneuvers.locator('[data-testid^="sld-edit-select-"]').first)
    op.click("sld-edit-remove-selected")
    op.look("that one taken back")
    op.click(maneuvers.locator('[data-testid^="sld-edit-remove-"]').first)
    op.click(diagram.locator(".sld-injection-name-btn").first)
    op.click("sld-injection-input", count=3)
    op.page.keyboard.type("4", delay=60)
    op.press("Enter")
    op.look("a consumption to change")
    op.click(maneuvers.locator('[data-testid^="sld-edit-injection-remove-"]').first)
    op.look("nothing to change")
    with op.until("sld_feeder_navigated"):
        op.click(diagram.locator("[data-feeder-nav]").first)
    op.pause(1.0)
    op.look("the other end of a line")
    close_sld(op)

    table_button(op, "n")
    with op.until("server_answered", request="state-table"):
        op.click("state-table-state-contingency")
    op.pause()
    op.look("the flows after the contingency")
    op.click(op.page.locator('[data-testid^="branch-row-"][data-testid$="-name"]').nth(2))
    op.look("one of them shown on the network")
    op.click("branch-table-export")
    op.click("state-table-window")
    op.pause(1.0)
    op.look("the table in its own window")
    op.click("state-table-window", window=table)
    op.pause(1.0)
    op.look("the table over the app again")
    op.click("state-table-close")

    op.click(op.page.locator('button[title^="Clear"]', has_text="Clear").last)
    op.look("are you sure?")
    with op.until("suggested_actions_cleared"):
        op.click(op.page.get_by_role("button", name="Confirm"))
    op.look("no suggestion any more")


def changes(op: Operator) -> None:
    """Choices gone back on: a contingency, a file, some settings."""
    n_window = "costudy4grid_tab_n"
    load_study(op)
    op.click("tab-button-n")
    zoom_button(op, "Zoom In")
    op.look("the network closer")
    op.click("tab-detach-n")
    op.pause(1.2)
    op.click(op.windows()[n_window].get_by_role("button", name="Tie"), window=n_window)
    op.click(op.windows()[n_window].get_by_role("button", name="Tied"), window=n_window)
    op.look("the network in its own window")
    op.click("tab-detach-n")
    op.click("tab-button-n")

    open_settings(op, 0)
    op.click("layoutPathInput", count=3)
    op.page.keyboard.type("elsewhere.json", delay=60)
    op.pause(0.6)
    with op.until("path_picked"):
        op.click(op.at("settings-dialog").get_by_role("button", name="📄").nth(2))
    op.look("a file chosen")
    op.click("configFilePathInput", count=3)
    op.page.keyboard.type("another_config.json", delay=60)
    op.pause(0.6)
    with op.until("server_answered", request="config-file-path"):
        op.click(op.page.locator('[data-testid="settings-tabs"] button').nth(1))
    op.pick("recommenderModelSelect", "Random")
    op.click("computeOverflowGraph")
    op.look("another model")
    op.pick("recommenderModelSelect", "Expert system")
    op.click(op.page.locator('[data-testid="settings-tabs"] button').nth(2))
    op.pick("pan-zoom-mode-select", "Classic — repaint + culling")
    op.look("another way to draw")
    op.click(op.page.locator('[data-testid="settings-footer"] button').first)
    op.wheel("n-svg-container", -3, at=(560, 380))
    op.look("the network drawn that way")

    pick(op)
    op.click(op.page.locator(".cs4g-contingency__multi-value__remove"))
    op.look("no contingency picked")
    trigger(op)
    op.rest("sidebar-summary-overloads-bubble")
    op.click(op.page.locator('[data-testid^="overload-info-toggle-"]').first)
    op.click("overload-info-monitor-deselected")
    op.look("an overload watched, not solved")
    op.click(op.page.locator('[data-testid^="overload-info-toggle-"]').first)
    analyse(op)
    op.click("display-prioritized-actions")
    op.click("sidebar-summary-clear")
    op.look("are you sure?")
    op.click(op.page.get_by_role("button", name="Cancel", exact=True))
    op.look("the contingency as it was")
    op.click("sidebar-summary-clear")
    op.click(op.page.get_by_role("button", name="Confirm"))
    op.look("no contingency any more")
    trigger(op, "C.FOUL31NAVIL")
    op.look("another contingency")

    op.click("header-network-path-input", count=3)
    op.page.keyboard.type("elsewhere.xiidm", delay=60)
    op.pause(0.6)
    op.press("Tab")
    op.look("another network: are you sure?")
    op.click(op.page.get_by_role("button", name="Cancel", exact=True))
    op.look("the network as it was")
    with op.until("server_answered", request="list-sessions"):
        op.click(op.page.get_by_role("button", name="Reload Session"))
    op.look("no session there")
    op.click(op.page.get_by_role("button", name="Cancel", exact=True))

    op.click("tab-button-context")
    table_button(op, "context")
    op.click(op.page.locator('[data-testid^="injection-row-"][data-testid$="-name"]').nth(2))
    op.click("state-table-close")
    op.look("an injection marked on the map")
    op.click("context-map-located-clear")
    op.look("the map without it")


# What a server that fails says of it.
BROKEN = {"detail": "Internal Server Error", "code": "INTERNAL_ERROR"}


def failures(op: Operator) -> None:
    """What the server refuses, or never answers."""
    load_study(op)
    pick(op)
    with op.app.refusing("contingency-diagram-patch", 500, **BROKEN), op.until("server_answered", request="contingency-diagram"):
        op.click("contingency-trigger")
    op.pause(1.0)
    op.look("the contingency on the map, all the same")
    with op.app.refusing("run-analysis-step1", 409, detail="Another study operation is running", code="STUDY_BUSY"), \
            op.until("server_answered", request="run-analysis-step1"):
        op.click("analyze-suggest")
    op.pause()
    op.look("an analysis refused")
    analyse(op)
    op.click("display-prioritized-actions")
    with op.app.refusing("action-variant-diagram-patch", 500, **BROKEN), op.until("server_answered", request="action-variant-diagram"):
        op.click(op.card(0))
    op.pause()
    op.look("the network after an action, all the same")
    with op.app.refusing("state-table"):
        table_button(op, "action")
    op.look("a table that never came")
    with op.until("server_answered", request="state-table"):
        op.click(op.page.get_by_role("button", name="Retry"))
    op.pause()
    op.look("the table")
    op.click("state-table-close")
    unzoom(op)
    with op.app.refusing("action-variant-sld", 400, detail="No such voltage level", code="BAD_REQUEST"), \
            op.until("server_answered", request="action-variant-sld"):
        op.click(op.disk("action", "PYMONP3"), count=2)
    op.pause()
    op.look("a single-line diagram refused")


# What another player used on the game's first study: a line opened, a production changed.
LINE, PRODUCTION = "action:disco_relation_9628914-225", "redispatch:G_way_118400623-225"


def _another_player(op: Operator) -> None:
    """Somebody else has solved the first study before."""
    connection = HTTPConnection(op.app.backend, timeout=60)
    connection.request("POST", "/api/game/log-solution", json.dumps({
        "player": "Another", "study_id": "s9", "network_path": "data/pypsa_eur_fr225_400/network.xiidm",
        "contingency_id": "relation_8417719_a-225", "solved": True,
        "actions": [{"action_id": lever.replace("action:", "").replace(":", "_"), "levers": [lever]} for lever in (LINE, PRODUCTION)],
    }), {"Content-Type": "application/json"})
    assert connection.getresponse().status == 200


def game(op: Operator) -> None:
    """A game of three studies, against the clock, left before the last."""
    _another_player(op)
    op.pause(0.8)
    op.type("game-player", "Replay")
    op.click("game-settings-toggle")
    op.click("game-mode-picker-toggle")
    op.click("game-mode-demo")
    op.pick(op.page.get_by_role("combobox").first, "High — French grid")
    op.click("game-studies-none")
    for study in ("s9", "s10", "s11"):
        op.click(f"game-study-pick-{study}")
    op.click("game-record-session")
    op.look("the game to come")
    with op.until("game_study_ready"):
        op.click("game-start")
    op.pause(1.0)
    op.look("the first study, and what another player did there")
    with op.until("server_answered", request="contingency-sld"):
        op.click(f"game-lever-{PRODUCTION}")
    op.pause()
    op.look("the production they changed")
    op.click(op.page.locator('[data-testid="sld-overlay"] button[title*="lose"]').first)
    with op.until("manual_action_simulated"):
        op.click(f"game-lever-{LINE}", count=2)
    op.pause(1.0)
    op.look("the line they opened, simulated")
    op.click(op.page.get_by_title("Collapse hints"))
    op.click("tab-button-contingency")
    op.look("the network after the contingency")
    analyse(op)
    op.click("display-prioritized-actions")
    op.look("the actions found")
    op.click(op.star(0))
    op.look("the action kept")
    with op.until("game_study_ready"):
        op.click(op.page.get_by_role("button", name="Next study"))
    op.pause(1.0)
    op.look("the second study")
    op.click(op.page.get_by_role("button", name="Terminate"))
    op.look("are you sure?")
    with op.until("game_session_finished"):
        op.click(op.page.get_by_role("button", name="Terminate session"))
    op.pause(1.0)
    op.look("the results")
    for download in ("JSON", "CSV", "Interaction log"):
        op.click(op.page.get_by_role("button", name=download))
    op.look("the results, kept")


def game_left(op: Operator) -> None:
    """A game with a study that does not load at first, given up."""
    op.pause(0.8)
    op.type("game-player", "Replay")
    op.click("game-settings-toggle")
    op.click("game-mode-picker-toggle")
    op.click("game-mode-demo")
    with op.until("game_study_ready"):
        op.click("game-start")
    op.pause(1.0)
    op.look("the first study")
    analyse(op)
    op.click("display-prioritized-actions")
    op.click("show-all-suggestions")
    for _ in range(4):
        op.click(op.star(0))
    op.look("one action too many")
    with op.app.refusing("config", 500, **BROKEN), op.until("game_study_load_failed"):
        op.click(op.page.get_by_role("button", name="Next study"))
    op.pause(1.0)
    op.look("a study that did not load")
    with op.until("game_study_ready"):
        op.click(op.page.get_by_role("button", name="Retry"))
    op.pause(1.0)
    op.look("the second study, all the same")
    with op.until("game_session_quit"):
        op.click(op.page.get_by_title("Quit session"))
    op.pause()
    op.look("the game given up")


def _view(op: Operator, switch: str, reading: str, *, window: str = MAIN) -> None:
    """One of the readings of a diagram: MW, Loading %, Flows, Impacts."""
    op.click(op.windows()[window].locator(f'[data-testid="{switch}"] button', has_text=reading), window=window)
    op.pause()


GAME = "/?game=1"
SESSIONS = {
    "maps": Session(maps, FRANCE),
    "analysis": Session(analysis),
    "combinations": Session(combinations, settings={"min_load_shedding": 1}),
    "windows": Session(windows),
    "sessions": Session(sessions),
    "controls": Session(controls, language="fr-FR"),
    "views": Session(views),
    "pins": Session(pins),
    "retouches": Session(retouches, settings={"min_load_shedding": 1}),
    "changes": Session(changes),
    "failures": Session(failures),
    "game": Session(game, address=GAME, scroll_bars=0),
    "game_left": Session(game_left, address=GAME, fewer_animations=True),
}
