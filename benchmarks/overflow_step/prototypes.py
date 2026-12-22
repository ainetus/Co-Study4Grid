# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""Prototypes of the gains proposed for the overflow-graph step, one function per gain.

Each one monkeypatches the installed libraries (``expert_op4grid_recommender``
0.3.4.post2, ``expertop4grid`` 0.3.4); none is imported by the app. They are the
evidence behind ``docs/performance/overflow-graph-step-audit-2026-12.md`` and a
starting point for the changes, which belong in the libraries' own code.
``bench_overflow_graph.py --compare`` times them and checks that the graphs
they build are the original ones.
"""
from __future__ import annotations

import gc
import html as html_escape
import itertools
import json
import os
import subprocess
import tempfile
import types

import networkx as nx
import numpy as np
import pandas as pd


# ---------------------------------------------------------------- recommender
def vl_tables() -> None:
    """Voltage levels (kV, names) read from the network in memory.

    Today: ``visualization.get_zone_voltage_levels`` and ``…_level_names`` each
    parse the network file again, at the first graph of the process.
    """
    import expert_op4grid_recommender.graph_analysis.visualization as viz

    from expert_backend.services.network_service import network_service

    def volts(_env_path):
        df = network_service.network.get_voltage_levels(attributes=["nominal_v"])
        return dict(zip(df.index, df.nominal_v))

    def names(_env_path):
        df = network_service.network.get_voltage_levels(attributes=["name"])
        return {str(i): str(n) for i, n in zip(df.index, df["name"])
                if n is not None and str(n) and str(n) != "nan" and str(n) != str(i)}
    viz.get_zone_voltage_levels = volts
    viz.get_zone_voltage_level_names = names


def single_lf() -> None:
    """The state after the cut solved once.

    Today ``check_simu_overloads`` solves it to know that it converges, reads a
    whole observation and drops everything; ``compute_flow_changes_and_rho``
    then solves it again. Here the check solves it on the variant the graph
    reads. A check that does not converge takes today's DC fallback, unchanged.
    """
    import pypowsybl.loadflow as lf
    from expert_op4grid_recommender.backends import PypowsyblBackend
    from expert_op4grid_recommender.pypowsybl_backend.overflow_analysis import OverflowSimulator

    variant = "flow_change_and_rho_analysis"  # the name the graph gives its own
    solved: dict[str, set[str]] = {}
    check_today = PypowsyblBackend.check_simu_overloads
    compute_today = OverflowSimulator.compute_flow_changes_and_rho
    solve_today = OverflowSimulator._solve_after_cut

    def check(self, obs, obs_defaut, action_space, timestep, lines_defaut, overloaded, maintenance):
        manager = obs._network_manager
        if maintenance or manager._default_dc:
            return check_today(self, obs, obs_defaut, action_space, timestep, lines_defaut, overloaded, maintenance)
        names = obs.name_line
        cut = [names[i] for i in overloaded]
        manager.create_variant(variant)
        manager.set_working_variant(variant)
        manager.disconnect_lines_batch([n for n, on in zip(names, obs_defaut.line_status) if not on] + cut)
        result = manager.run_load_flow(fast=self.fast_mode)
        converged = result is not None and result.status == lf.ComponentStatus.CONVERGED
        manager.set_working_variant(manager.base_variant_id)
        solved.clear()
        if converged:
            solved["cut"] = set(cut)
        else:
            manager.remove_variant(variant)
        return converged, False

    def compute(self, lines, limits):
        manager = self._nm
        self._presolved = not self._use_dc and solved.pop("cut", None) == set(lines)
        if not self._presolved:
            return compute_today(self, lines, limits)
        manager.create_variant = lambda name, from_variant=None: name  # it exists, solved
        try:
            return compute_today(self, lines, limits)
        finally:
            del manager.create_variant

    def solve(self, already_open, lines):
        if getattr(self, "_presolved", False):
            return True, self._nm.get_line_p1_array()
        return solve_today(self, already_open, lines)
    PypowsyblBackend.check_simu_overloads = check
    OverflowSimulator.compute_flow_changes_and_rho = compute
    OverflowSimulator._solve_after_cut = solve


def flow_arrays() -> None:
    """p1, i1 and i2 read in one call; the nominal voltages only DC needs, not built in AC."""
    from expert_op4grid_recommender.pypowsybl_backend.network_manager import NetworkManager
    from expert_op4grid_recommender.pypowsybl_backend.overflow_analysis import OverflowSimulator
    vnom_today = OverflowSimulator._build_vnom_or_arr
    run_today = NetworkManager.run_load_flow
    cache: dict[str, np.ndarray] = {}

    def vnom(self, names):
        return vnom_today(self, names) if self._use_dc else None

    def read(self):
        cols = ["p1", "i1", "i2"]
        return pd.concat([self.network.get_lines(attributes=cols),
                          self.network.get_2_windings_transformers(attributes=cols)]).reindex(self.name_line).to_numpy()

    def run(self, *args, **kwargs):
        cache.clear()
        return run_today(self, *args, **kwargs)

    def p1(self, nan_as_zero=True):
        table = cache["t"] = read(self)
        return np.nan_to_num(table[:, 0]) if nan_as_zero else table[:, 0]

    def currents(self):
        table = cache.pop("t", None)
        if table is None:
            table = read(self)
        return np.nan_to_num(table[:, 1]), np.nan_to_num(table[:, 2])
    OverflowSimulator._build_vnom_or_arr = vnom
    NetworkManager.run_load_flow = run
    NetworkManager.get_line_p1_array = p1
    NetworkManager.get_line_currents_array = currents


def antennas() -> None:
    """Structural antennas searched on plain adjacency sets, not on a networkx graph and its filtered views."""
    import expert_op4grid_recommender.graph_analysis.structural_antennas as sa

    class Graph:
        def __init__(self):
            self.adj = {}

        def add_nodes_from(self, nodes):
            self.adj.update((n, set()) for n in nodes if n not in self.adj)

        def add_edge(self, u, v):
            self.adj[u].add(v)
            self.adj[v].add(u)

        def __iter__(self):
            return iter(self.adj)

        def __getitem__(self, n):
            return self.adj[n]

        def number_of_nodes(self):
            return len(self.adj)

        def subgraph(self, nodes):
            return self.adj, set(nodes)

    def connected_components(sub):
        adj, left = sub
        while left:
            todo = [left.pop()]
            comp = set(todo)
            while todo:
                fresh = adj[todo.pop()] & left
                left -= fresh
                comp |= fresh
                todo.extend(fresh)
            yield comp
    sa.nx = types.SimpleNamespace(Graph=Graph, connected_components=connected_components)


def style_drawn() -> None:
    """Colours, shapes and labels set on the drawn elements only.

    Today they are set on every voltage level and line, then the gray ones —
    97 % of the European grid — are dropped before the drawing.
    """
    import expert_op4grid_recommender.pipeline as pipeline
    from alphaDeesp.core.graphs import overflow_renderer as renderer
    from alphaDeesp.core.graphs.graph_utils import is_flag_set
    from expert_op4grid_recommender.config import DRAW_ONLY_SIGNIFICANT_EDGES
    if not DRAW_ONLY_SIGNIFICANT_EDGES:
        return
    make_today = pipeline.make_overflow_graph_visualization
    whole: dict[str, nx.MultiDiGraph] = {}

    def drawn_part(g):
        """The drawn nodes and edges, sharing the attribute dicts of ``g``."""
        kept = [(u, v, k, d) for u, nbrs in g._adj.items() for v, keyed in nbrs.items() for k, d in keyed.items()
                if d.get("color") != "gray" or is_flag_set(d.get(renderer.EVACUATION_ANTENNA_FLAG))]
        alive = {n for e in kept for n in e[:2]}
        h = nx.MultiDiGraph()
        for n in g._node:
            if n in alive:
                h.add_node(n)
                h._node[n] = g._node[n]
        for u, v, k, d in kept:
            h.add_edge(u, v, key=k)
            h._succ[u][v][k] = d  # the dict _pred reads too
        return h

    def collapse_red_loops(g):
        """A node with a gray edge stays an oval: its edges are read on the whole graph."""
        source = whole.get("g", g)
        for n, attrs in g._node.items():
            if attrs.get("shape") != "oval" or attrs.get("peripheries", 0) >= 2:
                continue
            edges = [d for side in (source._pred[n], source._succ[n]) for keyed in side.values() for d in keyed.values()]
            if edges and all(d.get("color") == "coral" and d.get("style", "") not in ("dashed", "dotted") for d in edges):
                attrs["shape"] = "point"

    def make(env, sim, g_overflow, *args, **kwargs):
        whole["g"] = g = g_overflow.g
        g_overflow.g = drawn_part(g)
        try:
            return make_today(env, sim, g_overflow, *args, **kwargs)
        finally:
            g_overflow.g = g
            whole.clear()
    renderer.OverflowGraphRenderer.collapse_red_loops = staticmethod(collapse_red_loops)
    pipeline.make_overflow_graph_visualization = make


# ------------------------------------------------------------- ExpertOp4Grid
def null_flow() -> None:
    """Null-flow lines: only the gray components that hold a line of interest are built.

    Today each of the four strategies doubles the null edges, copies every gray
    component of the grid (the European one: 5,000 nodes) and, most often, finds
    no line of interest in them.
    """
    from alphaDeesp.core.graphs.null_flow_graph import NullFlowGraphMixin as Mixin
    all_today = Mixin.add_relevant_null_flow_lines_all_paths
    one_today = Mixin.add_relevant_null_flow_lines
    coloured = ("coral", "blue", "black")

    def components(self):
        """The gray components holding a line of interest, edges in the order of the graph."""
        succ, pred = self.g._succ, self.g._pred

        def grays(u, side):
            return (v for v, keyed in side[u].items() if any(d.get("color") not in coloured for d in keyed.values()))
        seen: set = set()
        found = []
        for u, v, k in self._null_flow_seeds:
            if u in seen or succ[u][v][k].get("color") in coloured:
                continue
            comp, todo = {u}, [u]
            while todo:
                n = todo.pop()
                for m in itertools.chain(grays(n, succ), grays(n, pred)):
                    if m not in comp:
                        comp.add(m)
                        todo.append(m)
            seen |= comp
            found.append(comp)
        out = []
        for comp in sorted(found, key=len):
            sub = nx.MultiDiGraph()
            sub.add_nodes_from(n for n in self.g._node if n in comp)
            for u in list(sub):
                for v, keyed in succ[u].items():
                    for k, d in keyed.items():
                        if d.get("color") not in coloured:
                            sub.add_edge(u, v, key=k, **d)
            out.append(sub)
        return out

    def add_all(self, structured_graph, non_connected_lines, non_reconnectable_lines=(), capacity_weighted=False):
        if non_connected_lines or non_reconnectable_lines:
            all_today(self, structured_graph, non_connected_lines, list(non_reconnectable_lines), capacity_weighted)

    def add_one(self, structured_graph, non_connected_lines, *args, **kwargs):
        if kwargs.get("_skip_style_setup"):
            wanted, g = set(non_connected_lines), self.g
            mine = [(u, v, k, d) for u, v, k, d in g.edges(keys=True, data=True) if d.get("name") in wanted]

            def touches_colour(n):
                return any(d.get("color") != "gray" for side in (g._succ[n], g._pred[n])
                           for keyed in side.values() for d in keyed.values())
            if not any(d.get("color") == "gray" and (touches_colour(u) or touches_colour(v)) for u, v, _k, d in mine):
                return
            self._null_flow_seeds = [e[:3] for e in mine]
        one_today(self, structured_graph, non_connected_lines, *args, **kwargs)
    Mixin.add_relevant_null_flow_lines_all_paths = add_all
    Mixin.add_relevant_null_flow_lines = add_one
    Mixin._build_gray_components = components


def colour_views() -> None:
    """Colour-filtered copies built from the edges that stay, not by copying the graph and removing the others."""
    from alphaDeesp.core.graphs import graph_consolidation, graph_utils, overflow_graph, overflow_renderer
    from alphaDeesp.core.graphs import structured_overload_graph as sog

    def delete_color_edges(g, edge_color, keep_flags=()):
        drop = {edge_color} if isinstance(edge_color, str) else set(edge_color)
        flags, kept, removed = tuple(keep_flags), [], False
        for u, nbrs in g._adj.items():
            for v, keyed in nbrs.items():
                for k, data in keyed.items():
                    if data.get("color") in drop and not any(graph_utils.is_flag_set(data.get(f)) for f in flags):
                        removed = True
                    else:
                        kept.append((u, v, k, data.copy()))
        out = g.__class__()
        out.graph.update(g.graph)
        alive = {n for e in kept for n in e[:2]} if removed else g._node
        out.add_nodes_from((n, d.copy()) for n, d in g._node.items() if n in alive)
        out.add_edges_from(kept)
        return out

    def init(self, g, possible_hubs=None, loop_path_cutoff=sog.DEFAULT_LOOP_PATH_CUTOFF):
        # What the views of this class read is coloured: a snapshot of those edges is enough.
        self.g_init = g
        self.loop_path_cutoff = loop_path_cutoff
        self._g_snapshot = delete_color_edges(g, "gray")
        self._possible_hubs = list(possible_hubs) if possible_hubs is not None else []
        self.type = ""
        self.constrained_path = self.find_constrained_path()
    for module in (graph_utils, graph_consolidation, overflow_graph, overflow_renderer, sog):
        if hasattr(module, "delete_color_edges"):
            module.delete_color_edges = delete_color_edges
    sog.Structured_Overload_Distribution_Graph.__init__ = init


def loops() -> None:
    """The nodes of the loop paths gathered in one pass.

    Today ``sum(paths, [])`` copies the growing list once per path: 175,609
    paths (one contingency of the 380-400 kV grid) take half an hour.
    """
    from alphaDeesp.core.graphs.structured_overload_graph import Structured_Overload_Distribution_Graph

    def get_dispatch_edges_nodes(self, only_loop_paths=True):
        g_red = self.g_only_red_components
        nodes = (list(set(itertools.chain.from_iterable(self.red_loops.Path))) if only_loop_paths
                 else list(g_red.nodes))
        inside = set(nodes)
        return [name for (u, v, _k), name in nx.get_edge_attributes(g_red, "name").items()
                if u in inside and v in inside], nodes
    Structured_Overload_Distribution_Graph.get_dispatch_edges_nodes = get_dispatch_edges_nodes


def one_dot() -> None:
    """HTML output: one ``dot`` run writes the SVG and the JSON; no ``.dot`` file, no PDF.

    Today ``display_geo`` lays the graph out three times — the PDF, which is
    then deleted, the SVG and the JSON.
    """
    import alphaDeesp.core.interactive_html as viewer
    import alphaDeesp.core.interactive_html.render as render
    import alphaDeesp.core.printer as printer

    def build(pydot_graph, prog="dot", title="ExpertOp4Grid — interactive overflow graph"):
        with tempfile.TemporaryDirectory() as folder:
            svg_path, json_path = os.path.join(folder, "g.svg"), os.path.join(folder, "g.json")
            command = [prog] if isinstance(prog, str) else list(prog)
            subprocess.run(command + ["-Tsvg", "-o", svg_path, "-Tjson", "-o", json_path],
                           input=pydot_graph.to_string().encode("utf-8"), check=True, capture_output=True)
            with open(svg_path, "rb") as svg_file, open(json_path, "rb") as json_file:
                svg, layout = svg_file.read(), json_file.read()
        model = render._align_edge_ids_with_svg(svg, render._model_from_dot_json(layout))
        return (render.html_template().replace("__TITLE__", html_escape.escape(title))
                .replace("__SVG__", render._inject_svg_data_attrs(svg, model))
                .replace("__MODEL_JSON__", json.dumps(model)))
    render.build_interactive_html = build
    printer.build_interactive_html = build
    viewer.build_interactive_html = build  # Co-Study4Grid's relayout imports this one
    printer.execute_command = lambda command: True
    nx.drawing.nx_pydot.write_dot = lambda g, path: None


def no_layout() -> None:
    """No ``dot`` in the step: the viewer's model comes straight from the graph.

    The Geo view reads that model only. The Hierarchical view lays the graph
    out again from it when it is opened (``overflow_relayout``), as today.
    """
    import alphaDeesp.core.printer as printer
    from alphaDeesp.core.interactive_html.helpers import _normalize_attrs
    from alphaDeesp.core.interactive_html.layers import _build_layer_index
    from alphaDeesp.core.interactive_html.template import html_template

    def build(g, title):
        nodes = [{"name": str(n), "attrs": _normalize_attrs(
            {"name": str(n), "label": "\\N", **{k: str(v) for k, v in a.items()}})} for n, a in g.nodes(data=True)]
        adjacency: dict[str, list] = {n["name"]: [] for n in nodes}
        edges = []
        for i, (u, v, _k, a) in enumerate(g.edges(keys=True, data=True), 1):
            source, target, edge_id = str(u), str(v), f"edge{i}"
            attrs = _normalize_attrs({k: str(x) for k, x in a.items()})
            label = attrs.get("label", "")
            if label.startswith("<") and label.endswith(">"):
                attrs["label"] = label[1:-1].strip()  # as dot writes an HTML label in its JSON
            edges.append({"id": edge_id, "source": source, "target": target, "attrs": attrs})
            adjacency[source].append({"node": target, "edge": edge_id})
            adjacency[target].append({"node": source, "edge": edge_id})
        model = {"nodes": nodes, "edges": edges, "adjacency": adjacency, "layers": _build_layer_index(edges, nodes)}
        return (html_template().replace("__TITLE__", html_escape.escape(title)).replace("__SVG__", "<svg></svg>")
                .replace("__MODEL_JSON__", json.dumps(model)))

    def display_geo(self, g, custom_layout=None, rescale_factor=None, fontsize=None, node_thickness=3,
                    axial_symetry=False, save=False, name=None):
        _dot, pdf = self.create_namefile("geo", name=name, type="base")
        if fontsize is not None:
            nx.set_node_attributes(g, fontsize, "fontsize")
            nx.set_node_attributes(g, 0, "margin")
        nx.set_node_attributes(g, node_thickness, "penwidth")
        out = str(pdf)[:-len(".pdf")] + ".html"
        with open(out, "w", encoding="utf-8") as f:
            f.write(build(g, os.path.basename(out)))
    printer.Printer.display_geo = display_geo


# -------------------------------------------------------------- Co-Study4Grid
def gc_freeze() -> None:
    """What the loaded study keeps alive leaves the collector's view.

    Today each full collection walks those millions of objects, several times
    per graph. The app would do it at the end of ``/api/config`` (and
    ``gc.unfreeze()`` before the next one); here, before the first analysis and
    outside the time measured.
    """
    from expert_backend.services.recommender_service import RecommenderService
    step1_today = RecommenderService.run_analysis_step1

    def run_analysis_step1(self, *args, **kwargs):
        if not getattr(self, "_frozen", False):
            gc.collect()
            gc.freeze()
            self._frozen = True
        return step1_today(self, *args, **kwargs)
    RecommenderService.run_analysis_step1 = run_analysis_step1


def extra_lf() -> None:
    """Not a gain, a control: one unrelated load flow more per graph, to see what the solver's last digits change."""
    from expert_op4grid_recommender.backends import PypowsyblBackend
    check_today = PypowsyblBackend.check_simu_overloads

    def check(self, obs, *args, **kwargs):
        result = check_today(self, obs, *args, **kwargs)
        manager = obs._network_manager
        manager.create_variant("control")
        manager.set_working_variant("control")
        manager.run_load_flow(fast=self.fast_mode)
        manager.set_working_variant(manager.base_variant_id)
        manager.remove_variant("control")
        return result
    PypowsyblBackend.check_simu_overloads = check


GAINS = ("vl_tables", "null_flow", "single_lf", "gc_freeze", "loops", "colour_views", "style_drawn", "antennas",
         "flow_arrays", "one_dot")
SETS = {
    "all": GAINS,  # the file keeps its drawing
    "all_no_layout": GAINS[:-1] + ("no_layout",),
}


def install(names: str) -> None:
    """Install a comma-separated list of prototypes, or one of ``SETS``."""
    known = (*GAINS, "no_layout", "extra_lf")
    for name in SETS.get(names) or [n for n in names.split(",") if n]:
        if name not in known:
            raise SystemExit(f"no prototype {name!r}; there are {', '.join((*SETS, *known))}")
        globals()[name]()
