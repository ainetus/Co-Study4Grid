// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

// The SLD's drawing stays in place from one render to the next, and several
// passes paint on it (flow values, halos, edit cues, names, name buttons):
// whatever changes, it must read as if it had just been drawn.

import { act, cleanup, render } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { AnalysisResult, DiagramData, VlOverlay } from '../types';
import SldOverlay from './SldOverlay';

vi.mock('../api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../api')>();
    const edge = (line: string, report: number, color: string) => ({
        id: line, source: 'a', target: 'b', line, report, color, style: null, constrained: false, monitored: false,
    });
    const graph = { nodes: [], layers: [], edges: [edge('LINE_A', 16.4, 'coral'), edge('LINE_B', -25, 'blue')] };
    return { ...actual, api: { ...actual.api, getOverflowGraph: () => Promise.resolve(graph) } };
});

/** A feeder as pypowsybl draws it: its symbol, its P and Q arrows, its name. */
const feeder = (id: string, p: number, q: number) => `
    <g class="sld-extern-cell"><g id="${id}_symbol"><path d="M0,0 L0,9"/><circle r="4"/></g>
        <g id="${id}_P" class="sld-feeder-info sld-active-power sld-out"><path d="M0,0 L1,1"/><text class="sld-label">${p}</text></g>
        <g id="${id}_Q" class="sld-feeder-info sld-reactive-power sld-in"><path d="M0,0 L1,1"/><text class="sld-label">${q}</text></g>
        <g id="${id}_name"><text class="sld-label" x="3">${id}</text></g></g>`;
const FEEDERS = ['LINE_A', 'LINE_B', 'a_long_line_with_no_label_1', 'GEN_A', 'LOAD_A'];
const SVG = `<svg xmlns="http://www.w3.org/2000/svg">${FEEDERS.map((id, i) => feeder(id, 40 + i, i)).join('')}
    <g class="sld-intern-cell"><g id="SW_1"><rect width="9" height="9"/></g></g></svg>`;
const METADATA = JSON.stringify({
    nodes: [...FEEDERS.map(id => ({ id: `${id}_symbol`, equipmentId: id })), { id: 'SW_1', equipmentId: 'SW_1' }],
    feederInfos: FEEDERS.flatMap(id => [['P', 'ARROW_ACTIVE'], ['Q', 'ARROW_REACTIVE']].map(([power, componentType]) => ({
        id: `${id}_${power}`, equipmentId: id, componentType, ...(id.includes('LINE') || id.includes('line') ? { side: 'ONE' } : {}),
    }))),
});

type Props = ComponentProps<typeof SldOverlay>;
const branch = (delta: number, flip_arrow: boolean) => ({ delta, category: delta > 0 ? 'positive' as const : 'negative' as const, flip_arrow });
const vlOverlay: VlOverlay = {
    vlName: 'VL_1', actionId: null, svg: SVG, sldMetadata: METADATA, loading: false, error: null, tab: 'contingency',
    flow_deltas: { LINE_A: branch(12, true), LINE_B: branch(-7, false) },
    reactive_flow_deltas: { LINE_A: branch(3, false), LINE_B: branch(-2, true) },
    asset_deltas: { GEN_A: { delta_p: 5, delta_q: 1, category: 'positive' } },
    branch_loading: { LINE_A: [104, 101], LINE_B: [62, null] },
    loading_deltas: { LINE_A: branch(30, false), LINE_B: branch(-4, false) },
    switch_states: { SW_1: false },
    injections: { GEN_A: { type: 'generator', p: 43 }, LOAD_A: { type: 'load', p: 44 } } as unknown as VlOverlay['injections'],
    feeder_labels: {
        LINE_A: { name: 'A', other_vl: 'VL_2', label: 'MARSILLON 225kV 1', kind: 'branch' },
        LINE_B: { name: 'B', other_vl: 'VL_3', label: null, kind: 'branch' },
        GEN_A: { name: null, other_vl: null, label: 'MANDARINS 400kV Solar', kind: 'generator' },
    } as VlOverlay['feeder_labels'],
};
const result = {
    pdf_url: '/results/pdf/graph.html', lines_overloaded: ['LINE_A', 'LINE_B'],
    actions: {
        shed: {
            description_unitaire: 'Shed LOAD_A', rho_before: [1.04], rho_after: [1.01], max_rho: 1.01, max_rho_line: 'LINE_A',
            is_rho_reduction: true, action_topology: { switches: { SW_1: true } },
            load_shedding_details: [{ load_name: 'LOAD_A', voltage_level_id: 'VL_1', shedded_mw: 4 }],
        },
    },
} as unknown as AnalysisResult;
const base: Props = {
    vlOverlay, result, actionViewMode: 'network', selectedContingency: ['LINE_B'],
    n1Diagram: { svg: '', metadata: null, lines_overloaded: ['LINE_A'] } as DiagramData, actionDiagram: null,
    onOverlayClose: vi.fn(), onOverlaySldTabChange: vi.fn(), onSwitchClick: vi.fn(), onInjectionStage: vi.fn(), onNavigateToVl: vi.fn(),
    editMode: true,
};

/** What the operator, or an answer, changes on one diagram. */
const STATES: Record<string, Partial<Props>> = {
    'MW flows': {},
    'loading': { flowMetric: 'loading' },
    'MW impacts': { actionViewMode: 'delta' },
    'loading impacts': { actionViewMode: 'delta', flowMetric: 'loading' },
    'overflow graph': { overflowGraphMode: true },
    'another overload kept': { selectedOverloads: new Set(['LINE_B']), selectedContingency: ['GEN_A'] },
    'nothing to halo': { selectedContingency: [], n1Diagram: null, result: { ...result, lines_overloaded: [] } },
    'maneuvers staged': { pendingSwitches: { SW_1: true }, pendingInjections: { GEN_A: 12 } },
    'one of them in focus': { pendingSwitches: { SW_1: true }, pendingInjections: { GEN_A: 12 }, focusedSwitchId: 'SW_1' },
    'read only': { editMode: false },
    'after an action': { vlOverlay: { ...vlOverlay, tab: 'action', actionId: 'shed' }, flowMetric: 'loading' },
};

/** The drawing as it reads: neither the order of the attributes and classes nor empty ones count. */
const drawn = (node: Element): unknown => ({
    tag: node.tagName,
    attributes: Object.fromEntries([...node.attributes]
        .map(({ name, value }): [string, string] => [name, name === 'class' ? value.split(/\s+/).filter(Boolean).sort().join(' ') : value])
        .filter(([name, value]) => name !== 'class' || value).sort(([a], [b]) => a.localeCompare(b))),
    children: [...node.childNodes].filter(child => child.nodeType === Node.ELEMENT_NODE || child.textContent?.trim())
        .map(child => (child instanceof Element ? drawn(child) : child.textContent)),
});
const drawingOf = (container: Element) => container.querySelector('[data-testid="sld-overlay-body"] svg')!;
/** The overflow graph is read once its tab is open. */
const answered = () => act(async () => { await Promise.resolve(); });
const mount = async (state: Partial<Props>) => {
    const shown = render(<SldOverlay {...base} {...state} />);
    await answered();
    return shown;
};

describe('the drawing of the SLD, kept from one render to the next', () => {
    // jsdom lays nothing out: without a box, no name becomes a button.
    const box = { x: 1, y: 2, width: 30, height: 8 } as DOMRect;
    const proto = window.SVGElement.prototype as unknown as { getBBox?: () => DOMRect };
    beforeAll(() => { proto.getBBox = () => box; });
    afterAll(() => { delete proto.getBBox; });
    beforeEach(cleanup);

    it('every pass has something to paint', async () => {
        const { container } = await mount({ ...STATES['maneuvers staged'], flowMetric: 'loading' });
        const svg = drawingOf(container);
        for (const painted of ['.sld-loading-over', '.sld-loading-pill', '.sld-loading-hidden', '.sld-highlight-clone', '[data-feeder-relabel]',
            '[data-feeder-wrap]', '.sld-injection-name-btn', '.sld-user-toggle-open', '.sld-user-injection', '.sld-switch-editable']) {
            expect(svg.querySelector(painted), painted).not.toBeNull();
        }
    });

    it.each(Object.keys(STATES))('%s, from any other state, reads as when it is drawn first', async (to) => {
        const first = drawn(drawingOf((await mount(STATES[to])).container));
        for (const from of Object.keys(STATES)) {
            cleanup();
            const { container, rerender } = await mount(STATES[from]);
            rerender(<SldOverlay {...base} {...STATES[to]} />);
            await answered();
            expect(drawn(drawingOf(container)), `from ${from}`).toEqual(first);
        }
    });

    it('what is pressed is still there at the release, whatever came in between', async () => {
        const { container, rerender } = await mount({});
        const pressed = container.querySelector('#SW_1 rect');
        // An estimate arrives, then an action, then the view changes: the browser
        // makes a click of a press only on what is still there.
        for (const state of [{ result: { ...result } }, ...Object.values(STATES)]) {
            rerender(<SldOverlay {...base} {...state} />);
            await answered();
            expect(container.querySelector('#SW_1 rect')).toBe(pressed);
        }
        rerender(<SldOverlay {...base} vlOverlay={{ ...vlOverlay, svg: `${SVG} ` }} />);
        await answered();
        expect(container.querySelector('#SW_1 rect')).not.toBe(pressed);
    });
});
