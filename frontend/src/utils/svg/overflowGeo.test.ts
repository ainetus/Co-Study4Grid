// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect } from 'vitest';
import type { ActionDetail, MetadataIndex, OverflowGraph, OverflowGraphEdge, OverflowGraphNode } from '../../types';
import type { BranchGeometry } from './branchLabels';
import type { OverflowPin } from './overflowPinPayload';
import {
    EDGE_MAX_PX, EDGE_MIN_PX, belowThreshold, dimmedByLayers, edgeRole, edgeWidthPx, halfWay,
    overflowFileOf, overflowGeoFitRect, overflowPinsToMapPins, routeOverflowGraph, unplacedEdges,
} from './overflowGeo';

const node = (id: string, extra: Partial<OverflowGraphNode> = {}): OverflowGraphNode => ({
    id, name: id, prod_or_load: null, value: null,
    on_constrained_path: false, in_red_loop: false, in_evacuation_antenna: false, is_hub: false, ...extra,
});
const edge = (id: string, source: string, target: string, extra: Partial<OverflowGraphEdge> = {}): OverflowGraphEdge => ({
    id, source, target, line: null, report: null, color: null, style: null,
    loading_before: null, loading_after: null, on_constrained_path: false, in_red_loop: false,
    in_evacuation_antenna: false, is_overload: false, is_monitored: false, is_extra_cut: false, ...extra,
});

/** VL_A (0,0) — VL_B (100,0) — VL_C (100,100); branch L_AB drawn A → B, L_BC drawn C → B. */
const meta = (): MetadataIndex => {
    const nodes = [
        { equipmentId: 'VL_A', svgId: 'n1', x: 0, y: 0 },
        { equipmentId: 'VL_B', svgId: 'n2', x: 100, y: 0 },
        { equipmentId: 'VL_C', svgId: 'n3', x: 100, y: 100 },
    ];
    const edges = [
        { equipmentId: 'L_AB', svgId: 'e1', node1: 'n1', node2: 'n2' },
        { equipmentId: 'L_BC', svgId: 'e2', node1: 'n3', node2: 'n2' },
    ];
    return {
        nodesByEquipmentId: new Map(nodes.map(n => [n.equipmentId, n])),
        nodesBySvgId: new Map(nodes.map(n => [n.svgId, n])),
        edgesByEquipmentId: new Map(edges.map(e => [e.equipmentId, e])),
        edgesByNode: new Map(),
        textNodesBySvgId: new Map(),
    } as unknown as MetadataIndex;
};

const geom = (id: string, nodes: [string, string], path: [number, number][], mw: [number | null, number | null] = [null, null]): BranchGeometry => ({
    id, path, mid: path[0], anchors: [null, null], arrow: 1, mw, inks: [null, null], nodes,
});

const GEOMS = [
    geom('L_AB', ['n1', 'n2'], [[0, 0], [50, 10], [100, 0]]),
    geom('L_BC', ['n3', 'n2'], [[100, 100], [100, 0]]),
];

describe('overflowFileOf', () => {
    it('reads the file name /api/overflow-graph takes', () => {
        expect(overflowFileOf('/results/pdf/Overflow_Graph_x.html')).toBe('Overflow_Graph_x.html');
        expect(overflowFileOf('/results/pdf/a%20b.html')).toBe('a b.html');
        expect(overflowFileOf(null)).toBeNull();
    });
});

describe('edge roles and widths', () => {
    it('reads the recommender colours, an overload first', () => {
        expect(edgeRole(edge('e', 'a', 'b', { color: 'coral' }))).toBe('positive');
        expect(edgeRole(edge('e', 'a', 'b', { color: 'blue' }))).toBe('negative');
        expect(edgeRole(edge('e', 'a', 'b', { color: 'dimgray' }))).toBe('null');
        expect(edgeRole(edge('e', 'a', 'b', { color: 'darkgoldenrod' }))).toBe('antenna');
        expect(edgeRole(edge('e', 'a', 'b', { color: 'black', is_overload: true }))).toBe('overload');
        // Black without the flag: still the overloaded line.
        expect(edgeRole(edge('e', 'a', 'b', { color: 'black', report: -80 }))).toBe('overload');
        expect(edgeRole(edge('e', 'a', 'b', { report: -4 }))).toBe('negative');
    });

    it('grows as the square root of the report, in screen px', () => {
        expect(edgeWidthPx(400, 400)).toBe(EDGE_MAX_PX);
        expect(edgeWidthPx(-100, 400)).toBeCloseTo(EDGE_MIN_PX + (EDGE_MAX_PX - EDGE_MIN_PX) * 0.5);
        expect(edgeWidthPx(null, 400)).toBe(EDGE_MIN_PX);
        expect(edgeWidthPx(10, 0)).toBe(EDGE_MIN_PX);
    });

    it('finds the half-way point and direction of a polyline', () => {
        const { at, angle } = halfWay([[0, 0], [10, 0], [10, 10]]);
        expect(at).toEqual([10, 0]);
        expect(angle).toBe(0);
        expect(halfWay([[0, 0], [0, 10]]).angle).toBe(90);
    });
});

describe('routeOverflowGraph', () => {
    const graph: OverflowGraph = {
        nodes: [node('VL_A'), node('VL_B'), node('VL_C'), node('VL_X')],
        edges: [
            edge('e1', 'VL_A', 'VL_B', { line: 'L_AB', report: 400, color: 'coral' }),
            edge('e2', 'VL_B', 'VL_C', { line: 'L_BC', report: -100, color: 'blue' }),
            edge('e3', 'VL_A', 'VL_C', { line: 'L_virtual', report: 5 }),
            edge('e4', 'VL_A', 'VL_X', { line: 'L_gone', report: 5 }),
        ],
        layers: [],
    };

    it('follows each line along its branch, oriented along the flow', () => {
        const routed = routeOverflowGraph(graph, GEOMS, meta());
        const byId = new Map(routed.edges.map(r => [r.edge.id, r]));
        expect(byId.get('e1')?.points).toEqual([[0, 0], [50, 10], [100, 0]]);
        expect(byId.get('e1')?.onBranch).toBe(true);
        // L_BC is drawn C → B; the flow goes B → C.
        expect(byId.get('e2')?.points).toEqual([[100, 0], [100, 100]]);
        expect(byId.get('e2')?.angle).toBe(90);
        expect(byId.get('e1')?.widthPx).toBe(EDGE_MAX_PX);
    });

    it('draws a line the NAD lacks straight between its voltage levels, and counts the rest', () => {
        const routed = routeOverflowGraph(graph, GEOMS, meta());
        const straight = routed.edges.find(r => r.edge.id === 'e3');
        expect(straight?.points).toEqual([[0, 0], [100, 100]]);
        expect(straight?.onBranch).toBe(false);
        expect(routed.unplaced).toBe(1);
        expect(unplacedEdges(graph, meta())).toBe(1);
        expect(routed.nodes.map(n => n.node.id)).toEqual(['VL_A', 'VL_B', 'VL_C']);
    });

    it('orients by the printed flow when the graph ids are not the NAD ids', () => {
        const g: OverflowGraph = { nodes: [], layers: [], edges: [edge('e', 'x', 'y', { line: 'L_AB', report: 3 })] };
        const reversed = routeOverflowGraph(g, [geom('L_AB', ['n1', 'n2'], [[0, 0], [100, 0]], [-20, 20])], meta());
        expect(reversed.edges[0].points).toEqual([[100, 0], [0, 0]]);
        const forward = routeOverflowGraph(g, [geom('L_AB', ['n1', 'n2'], [[0, 0], [100, 0]], [20, -20])], meta());
        expect(forward.edges[0].points).toEqual([[0, 0], [100, 0]]);
    });

    it('frames the graph from the metadata', () => {
        expect(overflowGeoFitRect(graph, meta(), 0)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
        expect(overflowGeoFitRect({ nodes: [], edges: [], layers: [] }, meta())).toBeNull();
    });
});

describe('dimming', () => {
    const graph: OverflowGraph = {
        nodes: [node('A'), node('B'), node('C')],
        edges: [
            edge('e1', 'A', 'B', { report: 100, is_overload: false }),
            edge('e2', 'B', 'C', { report: 5 }),
            edge('e3', 'A', 'C', { report: 2, is_overload: true }),
        ],
        layers: [
            { key: 'color:coral', label: 'Positive', section: 'Flows', swatch: 'coral', nodes: ['A', 'B'], edges: ['e1'] },
            { key: 'semantic:is_overload', label: 'Overloads', section: 'Props', swatch: 'overload', nodes: ['A', 'C'], edges: ['e3'] },
        ],
    };

    it('follows the viewer: all ticked dims nothing, else what no ticked layer holds', () => {
        expect(dimmedByLayers(graph, new Set(['color:coral', 'semantic:is_overload'])).edges.size).toBe(0);
        const d = dimmedByLayers(graph, new Set(['color:coral']));
        expect([...d.edges].sort()).toEqual(['e2', 'e3']);
        expect([...d.nodes]).toEqual(['C']);
        expect(dimmedByLayers(graph, new Set()).nodes.size).toBe(3);
    });

    it('dims reports under the threshold, never an overload, and the nodes left with none', () => {
        const b = belowThreshold(graph, 10);
        expect([...b.edges]).toEqual(['e2']);
        expect(b.nodes.size).toBe(0);
        const all = belowThreshold({ ...graph, edges: graph.edges.slice(0, 2) }, 1000);
        expect([...all.nodes].sort()).toEqual(['A', 'B', 'C']);
        expect(belowThreshold(graph, 0).edges.size).toBe(0);
    });
});

describe('overflowPinsToMapPins', () => {
    const pin = (actionId: string, extra: Partial<OverflowPin> = {}): OverflowPin => ({
        actionId, substation: 'VL_B', label: '95%', severity: 'green', isSelected: false, isRejected: false, ...extra,
    });

    it('places the pins on the NAD: by voltage level / line, combined between its two', () => {
        const out = overflowPinsToMapPins([
            pin('a1', { nodeCandidates: ['VL_A'], title: 'A1' }),
            pin('a2', { substation: 'nowhere', lineNames: ['L_AB'] }),
            pin('u1', { substation: 'VL_C', unsimulated: true }),
            pin('a1+a2', { isCombined: true, action1Id: 'a1', action2Id: 'a2' }),
            pin('lost', { substation: 'nowhere' }),
        ], {}, meta());
        expect(out.pins.map(p => [p.id, p.x, p.y, p.title])).toEqual([['a1', 0, 0, 'A1'], ['a2', 50, 0, '95%']]);
        expect(out.unsimulatedPins.map(p => [p.id, p.x, p.y, p.unsimulated])).toEqual([['u1', 100, 100, true]]);
        expect(out.combinedPins).toHaveLength(1);
        expect(out.combinedPins[0]).toMatchObject({ pairId: 'a1+a2', p1: { x: 0, y: 0 }, p2: { x: 50, y: 0 } });
        expect(out.substationOf.get('a2')).toBe('nowhere');
    });

    it('puts a simulated action where the Action overview does', () => {
        const actions = { a1: { redispatch_details: [{ voltage_level_id: 'VL_C' }] } } as unknown as Record<string, ActionDetail>;
        const out = overflowPinsToMapPins([pin('a1', { nodeCandidates: ['VL_A'] })], actions, meta());
        expect([out.pins[0].x, out.pins[0].y]).toEqual([100, 100]);
    });
});
