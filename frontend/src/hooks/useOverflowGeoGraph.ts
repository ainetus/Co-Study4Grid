// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// The overflow graph layer of the Overflow Analysis & Actions tab's Geo
// view: fetched from GET /api/overflow-graph (the file the hierarchical
// view serves), routed onto the N-1 NAD's branches and drawn over it, its
// layers / report threshold dimming parts of it. None before an analysis
// has built a graph — the view then shows the N-1 NAD and the pins only.

import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { api } from '../api';
import type { DiagramData, FlowDelta, MetadataIndex, OverflowGraph, OverflowGraphLayer, ViewBox } from '../types';
import { interactionLogger } from '../utils/interactionLogger';
import { getIdMap } from '../utils/svg/idMap';
import { readBranchGeometry } from '../utils/svg/branchLabels';
import { readPinBaseRadius } from '../utils/svg/actionPinRender';
import {
    belowThreshold, dimmedByLayers, overflowFileOf, overflowGeoFitRect, routeOverflowGraph, unplacedEdges,
} from '../utils/svg/overflowGeo';
import {
    applyOverflowGeoDimming, applyOverflowGeoLayer, OVERFLOW_GEO_LAYER_CLASS, unitsPerPx,
} from '../utils/svg/overflowGeoRender';

const EMPTY_SET: ReadonlySet<string> = new Set();

export interface OverflowGeoGraphState {
    graph: OverflowGraph | null;
    /** Why the graph could not be read (the view says so). */
    error: string | null;
    /** A graph is expected (an overflow file exists) but not read yet. */
    loading: boolean;
    tickedKeys: ReadonlySet<string>;
    toggleLayer: (layer: OverflowGraphLayer, visible: boolean) => void;
    toggleAll: (visible: boolean) => void;
    threshold: number;
    setThreshold: (mw: number) => void;
    maxReport: number;
    /** Lines of the graph the NAD does not draw. */
    unplaced: number;
    /** The graph's nodes, framed. */
    graphFit: ViewBox | null;
    /** The reports, as the "change" BranchLabelLayer writes on each branch. */
    labelDiagram: DiagramData | null;
}

export function useOverflowGeoGraph(
    containerRef: RefObject<HTMLDivElement | null>,
    pdfUrl: string | null | undefined,
    preparedSvg: SVGSVGElement | null,
    n1Diagram: DiagramData | null,
    n1MetaIndex: MetadataIndex | null,
    /** On screen: the graph is drawn then, its rings sized on the disks as laid out. */
    visible: boolean,
): OverflowGeoGraphState {
    const file = overflowFileOf(pdfUrl);
    const [fetched, setFetched] = useState<{ file: string; graph: OverflowGraph | null; error: string | null } | null>(null);
    const graph = file && fetched?.file === file ? fetched.graph : null;
    const error = file && fetched?.file === file ? fetched.error : null;
    const [ticked, setTicked] = useState<{ graph: OverflowGraph | null; keys: ReadonlySet<string> }>({ graph: null, keys: EMPTY_SET });
    const [threshold, setThreshold] = useState(0);

    useEffect(() => {
        if (!file) return;
        let cancelled = false;
        api.getOverflowGraph(file).then(
            g => { if (!cancelled) setFetched({ file, graph: g, error: null }); },
            (e: unknown) => {
                if (!cancelled) setFetched({ file, graph: null, error: e instanceof Error ? e.message : String(e) });
            },
        );
        return () => { cancelled = true; };
    }, [file]);

    // Every layer ticked for a new graph, as the hierarchical viewer starts.
    const tickedKeys = useMemo<ReadonlySet<string>>(
        () => (graph && ticked.graph !== graph ? new Set(graph.layers.map(l => l.key)) : ticked.keys),
        [graph, ticked],
    );
    const setTickedKeys = useCallback((keys: ReadonlySet<string>) => setTicked({ graph, keys }), [graph]);

    // Drawn on the mounted NAD once both are in hand and it is on screen
    // (each time it shows again: cheap); taken off without a graph.
    useEffect(() => {
        const container = containerRef.current;
        const svg = container?.querySelector<SVGSVGElement>(':scope > svg');
        if (!container || !svg || !n1MetaIndex) return;
        if (!graph) {
            svg.querySelectorAll(`.${OVERFLOW_GEO_LAYER_CLASS}`).forEach(e => e.remove());
            return;
        }
        if (!visible) return;
        const routed = routeOverflowGraph(graph, readBranchGeometry(container, n1MetaIndex), n1MetaIndex);
        // A disk as drawn: large grids boost them with a transform, which
        // the `r` attribute does not tell.
        const idMap = getIdMap(container);
        const u = unitsPerPx(svg);
        const diskRadiusOf = (id: string) => {
            const svgId = n1MetaIndex.nodesByEquipmentId.get(id)?.svgId;
            const disk = svgId ? idMap.get(svgId)?.querySelector('circle') : null;
            const w = disk?.getBoundingClientRect().width ?? 0;
            return u !== null && w > 0 ? (w / 2) * u : null;
        };
        applyOverflowGeoLayer(container, routed, readPinBaseRadius(svg), diskRadiusOf);
    }, [containerRef, preparedSvg, graph, n1MetaIndex, visible]);

    const dimmed = useMemo(() => {
        if (!graph) return { nodes: EMPTY_SET, edges: EMPTY_SET };
        const byLayers = dimmedByLayers(graph, tickedKeys);
        const below = belowThreshold(graph, threshold);
        return {
            nodes: new Set([...byLayers.nodes, ...below.nodes]),
            edges: new Set([...byLayers.edges, ...below.edges]),
        };
    }, [graph, tickedKeys, threshold]);
    useEffect(() => {
        if (graph) applyOverflowGeoDimming(containerRef.current, dimmed.nodes, dimmed.edges);
    }, [containerRef, dimmed, preparedSvg, graph, n1MetaIndex, visible]);

    // A dimmed line keeps its stroke, not its label.
    const labelDiagram = useMemo<DiagramData | null>(() => {
        if (!n1Diagram || !graph) return null;
        const flowDeltas: Record<string, FlowDelta> = {};
        for (const e of graph.edges) {
            if (!e.line || e.report === null || dimmed.edges.has(e.id)) continue;
            flowDeltas[e.line] = { delta: e.report, category: e.report > 0 ? 'positive' : e.report < 0 ? 'negative' : 'grey' };
        }
        return { ...n1Diagram, flow_deltas: flowDeltas, loading_deltas: undefined };
    }, [n1Diagram, graph, dimmed]);

    const toggleLayer = useCallback((layer: OverflowGraphLayer, visible: boolean) => {
        const next = new Set(tickedKeys);
        if (visible) next.add(layer.key); else next.delete(layer.key);
        setTickedKeys(next);
        interactionLogger.record('overflow_layer_toggled', { key: layer.key, label: layer.label, visible });
    }, [tickedKeys, setTickedKeys]);
    const toggleAll = useCallback((visible: boolean) => {
        setTickedKeys(new Set(visible && graph ? graph.layers.map(l => l.key) : []));
        interactionLogger.record('overflow_select_all_layers', { visible });
    }, [graph, setTickedKeys]);

    const unplaced = useMemo(() => (graph && n1MetaIndex ? unplacedEdges(graph, n1MetaIndex) : 0), [graph, n1MetaIndex]);
    const maxReport = useMemo(() => (graph ? Math.max(0, ...graph.edges.map(e => Math.abs(e.report ?? 0))) : 0), [graph]);
    const graphFit = useMemo(() => (graph && n1MetaIndex ? overflowGeoFitRect(graph, n1MetaIndex) : null), [graph, n1MetaIndex]);

    return {
        graph, error, loading: !!file && !graph && !error,
        tickedKeys, toggleLayer, toggleAll, threshold, setThreshold, maxReport, unplaced, graphFit, labelDiagram,
    };
}
