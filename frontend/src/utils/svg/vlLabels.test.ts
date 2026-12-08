// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it, vi } from 'vitest';
import type { EdgeMeta, MetadataIndex, NodeMeta } from '../../types';
import {
    buildVlLabelItems, createNameMeasurer, isLargeNad, layoutVlLabels, readNativeVlNames, vlLabelAtPoint, VL_LABELS_MIN_VLS,
    VL_LABEL_FONT_FAMILY, VL_LABEL_HEIGHT_PX, VL_LABEL_PX, type VlLabelItem,
} from './vlLabels';

const SVG_NS = 'http://www.w3.org/2000/svg';

const node = (id: string, x = 0, y = 0): NodeMeta => ({ equipmentId: id, svgId: `n-${id}`, x, y });
const meta = (nodes: NodeMeta[], edges: EdgeMeta[] = []): MetadataIndex => {
    const edgesByNode = new Map<string, EdgeMeta[]>();
    for (const e of edges) {
        for (const end of [e.node1, e.node2]) edgesByNode.set(end, [...(edgesByNode.get(end) ?? []), e]);
    }
    return {
        nodesByEquipmentId: new Map(nodes.map(n => [n.equipmentId, n])),
        nodesBySvgId: new Map(nodes.map(n => [n.svgId, n])),
        edgesByEquipmentId: new Map(edges.map(e => [e.equipmentId, e])),
        edgesByNode,
    };
};
const edge = (id: string, a: string, b: string): EdgeMeta => ({ equipmentId: id, svgId: `e-${id}`, node1: `n-${a}`, node2: `n-${b}` });

const item = (id: string, x: number, y: number, extra: Partial<VlLabelItem> = {}): VlLabelItem => ({
    id, at: [x, y], text: `${id} 400kV`, rank: 0, important: false, ...extra,
});
// A name 60 px wide whatever its text; the view maps user units to px 1:1.
const layout = (items: VlLabelItem[], extra = {}) => layoutVlLabels(items, {
    width: 800, height: 600, project: p => p, diskPx: 5, measure: () => 54, ...extra,
});

describe('isLargeNad', () => {
    it('names a grid from the large-grid boost threshold only', () => {
        const nodes = (n: number) => Array.from({ length: n }, (_, i) => node(`VL${i}`));
        expect(isLargeNad(meta(nodes(VL_LABELS_MIN_VLS - 1)))).toBe(false);
        expect(isLargeNad(meta(nodes(VL_LABELS_MIN_VLS)))).toBe(true);
        expect(isLargeNad(null)).toBe(false);
    });
});

describe('buildVlLabelItems', () => {
    it('names the display name, else the name pypowsybl drew, else the id', () => {
        const m = meta([node('A'), node('B'), node('C')]);
        const items = buildVlLabelItems(m, {
            displayName: id => (id === 'A' ? 'ALPHA 400kV' : id),
            nativeNames: new Map([['B', 'BRAVO 225kV']]),
        });
        expect(Object.fromEntries(items.map(i => [i.id, i.text]))).toEqual({ A: 'ALPHA 400kV', B: 'BRAVO 225kV', C: 'C' });
    });

    it('leaves a PyPSA virtual bus, a voltage level the kV filter hides and one without a position unnamed', () => {
        const m = meta([node('A'), node('VL_virtual_way_1_1-225'), node('C'), { ...node('D'), x: Number.NaN }]);
        const items = buildVlLabelItems(m, { inRange: id => id !== 'C' });
        expect(items.map(i => i.id)).toEqual(['A']);
    });

    it('ranks the contingency and overload ends first, then by voltage, then by branch count', () => {
        const m = meta(
            [node('LOW'), node('HUB'), node('BIG'), node('END1'), node('END2')],
            [edge('L1', 'HUB', 'BIG'), edge('L2', 'HUB', 'LOW'), edge('CONT', 'END1', 'END2')],
        );
        const items = buildVlLabelItems(m, {
            nominalVoltages: { LOW: 225, HUB: 225, BIG: 400, END1: 63, END2: 63 },
            emphasis: ['CONT', 'UNKNOWN_BRANCH'],
        });
        const order = [...items].sort((a, b) => b.rank - a.rank).map(i => i.id);
        // The contingency's ends first (even at 63 kV), then 400 kV, then 225 kV by degree (HUB has two branches, LOW one).
        expect(order).toEqual(['END1', 'END2', 'BIG', 'HUB', 'LOW']);
        expect(items.filter(i => i.important).map(i => i.id).sort()).toEqual(['END1', 'END2']);
    });

    it('names first only the ends of a branch the diagram knows', () => {
        const m = meta([node('END1')], [edge('CONT', 'END1', 'GHOST')]);
        const items = buildVlLabelItems(m, { emphasis: ['CONT'] });
        expect(items.map(i => [i.id, i.important])).toEqual([['END1', true]]);
    });

    it('names every voltage level when nothing says otherwise: id as text, no rank', () => {
        const items = buildVlLabelItems(meta([node('A', 1, 2)]));
        expect(items).toEqual([{ id: 'A', at: [1, 2], text: 'A', rank: 0, important: false }]);
    });
});

describe('readNativeVlNames', () => {
    const textNodes = new Map<string, NodeMeta>([['1', node('A')], ['2', node('B')]]);

    it('reads the first line of a name box carrying the id (pypowsybl up to 1.14)', () => {
        const root = document.createElement('div');
        root.innerHTML = '<div class="nad-label-box" id="1"><div>ALPHA 400kV</div><div>other</div></div>';
        expect(Object.fromEntries(readNativeVlNames(root, textNodes))).toEqual({ A: 'ALPHA 400kV' });
    });

    it('reads it from a frame carrying the id around the box (pypowsybl 1.15)', () => {
        const root = document.createElementNS(SVG_NS, 'svg');
        root.innerHTML = '<g class="nad-text-nodes"><foreignObject id="2"><div class="nad-label-box"><div>BRAVO 225kV</div></div></foreignObject></g>';
        expect(Object.fromEntries(readNativeVlNames(root, textNodes))).toEqual({ B: 'BRAVO 225kV' });
    });

    it('reads nothing without text-node metadata', () => {
        expect(readNativeVlNames(document.createElement('div'), undefined).size).toBe(0);
    });

    it('reads a box with no line of its own, and skips what is no voltage level\'s or says nothing', () => {
        const root = document.createElement('div');
        root.innerHTML = [
            '<div class="nad-label-box" id="1">BARE 400kV</div>',
            '<div class="nad-label-box" id="2"><div>   </div></div>',
            '<div class="nad-label-box" id="99"><div>STRAY 400kV</div></div>',
        ].join('');
        expect(Object.fromEntries(readNativeVlNames(root, textNodes))).toEqual({ A: 'BARE 400kV' });
    });
});

describe('createNameMeasurer', () => {
    const fakeCanvas = (width: number) => {
        const ctx = { font: '', measureText: vi.fn((text: string) => ({ width: width + text.length })) };
        return { ctx, canvas: vi.fn(() => ctx as unknown as CanvasRenderingContext2D) };
    };

    it('measures on the canvas in the names\' own font, bold for an important one, and asks for the canvas once', () => {
        const { ctx, canvas } = fakeCanvas(100);
        const measure = createNameMeasurer(canvas);
        expect(measure('ABC', false)).toBe(103);
        expect(ctx.font).toBe(`600 ${VL_LABEL_PX}px ${VL_LABEL_FONT_FAMILY}`);
        expect(measure('ABC', true)).toBe(103);
        expect(ctx.font).toBe(`700 ${VL_LABEL_PX}px ${VL_LABEL_FONT_FAMILY}`);
        expect(canvas).toHaveBeenCalledTimes(1);
    });

    it('measures a text once per weight', () => {
        const { ctx, canvas } = fakeCanvas(10);
        const measure = createNameMeasurer(canvas);
        measure('ABC', false); measure('ABC', false); measure('ABC', true); measure('ABC', true); measure('DEF', false);
        expect(ctx.measureText).toHaveBeenCalledTimes(3);
    });

    it('estimates from the length of the text where there is no canvas (jsdom), and asks only once', () => {
        const canvas = vi.fn(() => null);
        const measure = createNameMeasurer(canvas);
        expect(measure('0123456789', false)).toBeCloseTo(10 * VL_LABEL_PX * 0.62);
        expect(measure('0123', false)).toBeCloseTo(4 * VL_LABEL_PX * 0.62);
        expect(canvas).toHaveBeenCalledTimes(1);
    });
});

describe('layoutVlLabels', () => {
    it('sets a name under its disk, centred', () => {
        const [label] = layout([item('A', 100, 100)]);
        expect(label.id).toBe('A');
        expect(label.x).toBe(100);
        // disk 5 + gap 2 below the centre, half the box down.
        expect(label.y).toBeCloseTo(100 + 5 + 2 + VL_LABEL_HEIGHT_PX / 2);
        expect(label.w).toBe(54 + 6);
    });

    it('never counts a disk smaller than a few px (zoomed out they are dots)', () => {
        const [label] = layout([item('A', 100, 100)], { diskPx: 0 });
        expect(label.y).toBeCloseTo(100 + 3 + 2 + VL_LABEL_HEIGHT_PX / 2);
    });

    it('leaves out a name that would overlap one of a higher rank, and keeps the others', () => {
        const placed = layout([
            item('LOW', 110, 100, { rank: 1 }),
            item('HIGH', 100, 100, { rank: 2 }),
            item('FAR', 400, 100, { rank: 0 }),
        ]);
        expect(placed.map(l => l.id)).toEqual(['HIGH', 'FAR']);
    });

    it('breaks a tie on the id, whatever the order it comes in, so the same view is always named the same', () => {
        expect(layout([item('B', 100, 100), item('A', 100, 100)]).map(l => l.id)).toEqual(['A']);
        expect(layout([item('A', 100, 100), item('B', 100, 100)]).map(l => l.id)).toEqual(['A']);
    });

    it('skips what is out of view, and a name wholly off the layer', () => {
        const placed = layout([
            item('IN', 400, 300),
            item('FAR_OUT', 5000, 300),
            item('JUST_OUT_BELOW', 400, 600 + 100),
        ]);
        expect(placed.map(l => l.id)).toEqual(['IN']);
    });

    it('keeps a name whose disk is just outside the layer but whose text reaches in', () => {
        const placed = layout([item('EDGE', -20, 300)], { measure: () => 120 });
        expect(placed.map(l => l.id)).toEqual(['EDGE']);
    });

    it('draws at most `max` names', () => {
        const items = Array.from({ length: 50 }, (_, i) => item(`V${String(i).padStart(2, '0')}`, (i % 10) * 70, Math.floor(i / 10) * 40));
        expect(layout(items, { max: 7 })).toHaveLength(7);
    });
});

describe('vlLabelAtPoint', () => {
    it('finds the name covering a point, none elsewhere', () => {
        const placed = layout([item('A', 100, 100), item('B', 400, 100)]);
        const a = placed[0];
        expect(vlLabelAtPoint(placed, a.x, a.y)).toBe('A');
        expect(vlLabelAtPoint(placed, a.x + a.w / 2 - 1, a.y + VL_LABEL_HEIGHT_PX / 2 - 1)).toBe('A');
        expect(vlLabelAtPoint(placed, a.x + a.w / 2 + 2, a.y)).toBeNull();
        expect(vlLabelAtPoint(placed, a.x, a.y - VL_LABEL_HEIGHT_PX)).toBeNull();
        expect(vlLabelAtPoint([], 0, 0)).toBeNull();
    });
});
