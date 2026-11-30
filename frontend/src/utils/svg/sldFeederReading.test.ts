// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { beforeEach, describe, expect, it } from 'vitest';
import { applySldFlowVisuals } from './sldFlowVisuals';
import { buildSldFeederIndex, findHoveredFeeder, readSldFeeder, type SldReadingData } from './sldFeederReading';

// A voltage level as pypowsybl draws it: each feeder is a node (symbol + name)
// beside its P / Q arrows, in a cell with a wire and a breaker. L1 is seen from
// its side ONE, the transformer T1 from its side TWO (no limit there), LOAD1
// is a load.
const feeder = (id: string, type: string, p: string, q: string) =>
    `<g class="sld-extern-cell" id="cell_${id}">`
    + `<g class="sld-wire" id="wire_${id}"><polyline points="0,0 0,10"/></g>`
    + `<g class="sld-breaker" id="brk_${id}"><path/></g>`
    + `<g class="sld-feeder-info sld-in sld-active-power" id="${id}_P"><polygon class="arrow"/>`
    + `<text class="sld-label">${p}</text></g>`
    + `<g class="sld-feeder-info sld-out sld-reactive-power" id="${id}_Q"><polygon/>`
    + `<text class="sld-label">${q}</text></g>`
    + `<g class="sld-top-feeder ${type}" id="${id}_FEEDER"><circle/><text class="sld-label">${id} name</text></g>`
    + `</g>`;

const SVG = `<svg xmlns="http://www.w3.org/2000/svg">${feeder('L1', 'sld-line', '-19', '3')}`
    + `${feeder('T1', 'sld-2wt', '210', '12')}${feeder('LOAD1', 'sld-load', '1,550', '-1')}</svg>`;

const arrows = (id: string, side?: string) => [
    { id: `${id}_P`, equipmentId: id, componentType: 'ARROW_ACTIVE', ...(side ? { side } : {}) },
    { id: `${id}_Q`, equipmentId: id, componentType: 'ARROW_REACTIVE', ...(side ? { side } : {}) },
];

const METADATA = JSON.stringify({
    nodes: [
        { id: 'L1_FEEDER', equipmentId: 'L1', componentType: 'LINE' },
        { id: 'T1_FEEDER', equipmentId: 'T1', componentType: 'TWO_WINDINGS_TRANSFORMER' },
        { id: 'LOAD1_FEEDER', equipmentId: 'LOAD1', componentType: 'LOAD' },
        { id: 'brk_L1', equipmentId: 'BRK_L1', componentType: 'BREAKER' },
    ],
    feederInfos: [...arrows('L1', 'ONE'), ...arrows('T1', 'TWO'), ...arrows('LOAD1')],
});

const DATA: SldReadingData = {
    sldMetadata: METADATA,
    vlName: 'VL_A',
    feeder_labels: {
        L1: { name: null, other_vl: 'VL_B', label: 'VL B 1', kind: 'branch' },
        T1: { name: null, other_vl: 'VL_C', label: 'VL C 1', kind: 'branch' },
        LOAD1: { name: null, other_vl: null, label: 'Charge 1', kind: 'load' },
    },
    branch_loading: { L1: [73.4, 74.9], T1: [96.2, null] },
    flow_deltas: { L1: { delta: 30.5, category: 'positive' } },
    reactive_flow_deltas: { L1: { delta: 1.2, category: 'grey' } },
    loading_deltas: { L1: { delta: 12.4, category: 'positive' } },
    asset_deltas: { LOAD1: { delta_p: -5, delta_q: 0, category: 'negative' } },
};

const NAMES: Record<string, string> = { VL_A: 'Poste A', VL_B: 'Poste B', L1: 'Ligne un' };
const displayName = (id: string) => NAMES[id] ?? id;

describe('sldFeederReading', () => {
    let container: HTMLElement;
    const index = buildSldFeederIndex(METADATA);
    beforeEach(() => {
        container = document.createElement('div');
        container.innerHTML = SVG;
    });
    const at = (selector: string) => container.querySelector(selector)!;

    describe('which feeder is hovered', () => {
        it('names the feeder from its symbol, its name and each of its arrows', () => {
            expect(findHoveredFeeder(at('#L1_FEEDER circle'), container, index)).toBe('L1');
            expect(findHoveredFeeder(at('#L1_FEEDER text'), container, index)).toBe('L1');
            expect(findHoveredFeeder(at('#L1_P polygon'), container, index)).toBe('L1');
            expect(findHoveredFeeder(at('#L1_Q'), container, index)).toBe('L1');
            expect(findHoveredFeeder(at('#LOAD1_FEEDER circle'), container, index)).toBe('LOAD1');
        });

        it('tells the feeders of the same diagram apart', () => {
            expect(findHoveredFeeder(at('#T1_P text'), container, index)).toBe('T1');
        });

        it('is not fooled by wires, switches or the empty diagram', () => {
            expect(findHoveredFeeder(at('#wire_L1 polyline'), container, index)).toBeNull();
            expect(findHoveredFeeder(at('#brk_L1 path'), container, index)).toBeNull();
            expect(findHoveredFeeder(container, container, index)).toBeNull();
            expect(findHoveredFeeder(null, container, index)).toBeNull();
        });

        it('finds a feeder whose SVG id pypowsybl sanitized (dots ↔ underscores)', () => {
            const dotted = buildSldFeederIndex(JSON.stringify({
                nodes: [{ id: 'idVL.A_FEEDER', equipmentId: 'X', componentType: 'LINE' }],
                feederInfos: [{ id: 'idVL.A_P', equipmentId: 'X', componentType: 'ARROW_ACTIVE' }],
            }));
            container.innerHTML = '<svg><g id="idVL_A_FEEDER"><circle/></g></svg>';
            expect(findHoveredFeeder(at('circle'), container, dotted)).toBe('X');
        });

        it('hovers nothing without metadata', () => {
            const none = buildSldFeederIndex(null);
            expect(findHoveredFeeder(at('#L1_FEEDER circle'), container, none)).toBeNull();
            expect(buildSldFeederIndex('not json').feederOf.size).toBe(0);
        });
    });

    describe('what it tells', () => {
        it('a branch: P and Q as printed, the loading of both ends — the one drawn first', () => {
            const r = readSldFeeder('L1', container, index, DATA, displayName);
            expect(r).toMatchObject({
                equipmentId: 'L1', name: 'Ligne un', kind: 'branch', p: -19, q: 3,
                vl: 'Poste A', farVl: 'Poste B', loading: { here: 73.4, far: 74.9 },
            });
        });

        it('a branch drawn from its side TWO reads its own end first; an end without a limit is null', () => {
            const r = readSldFeeder('T1', container, index, DATA, displayName);
            expect(r.loading).toEqual({ here: null, far: 96.2 });
            expect(r.p).toBe(210);
            expect(r.farVl).toBe('VL_C');
        });

        it('a load: P and Q (thousands grouped), no loading', () => {
            const r = readSldFeeder('LOAD1', container, index, DATA, displayName);
            expect(r).toMatchObject({ kind: 'injection', p: 1550, q: -1, loading: null, farVl: null });
        });

        it('the change vs the reference state: branches and injections', () => {
            const l1 = readSldFeeder('L1', container, index, DATA, displayName);
            expect([l1.deltaP, l1.deltaQ, l1.deltaLoading]).toEqual([30.5, 1.2, 12.4]);
            const load = readSldFeeder('LOAD1', container, index, DATA, displayName);
            expect([load.deltaP, load.deltaQ, load.deltaLoading]).toEqual([-5, 0, undefined]);
        });

        it('no change on an SLD that carries none (the N state)', () => {
            const n: SldReadingData = { ...DATA, flow_deltas: undefined, reactive_flow_deltas: undefined,
                loading_deltas: undefined, asset_deltas: undefined };
            const r = readSldFeeder('L1', container, index, n, displayName);
            expect([r.deltaP, r.deltaQ, r.deltaLoading]).toEqual([undefined, undefined, undefined]);
        });

        it('the name falls back to the feeder label, then to the id', () => {
            expect(readSldFeeder('T1', container, index, DATA, displayName).name).toBe('VL C 1');
            expect(readSldFeeder('T1', container, index, { ...DATA, feeder_labels: undefined }, displayName).name).toBe('T1');
            expect(readSldFeeder('T1', container, index, DATA).vl).toBe('VL_A');
        });

        it('a branch without a loading entry (no limit) is still a branch', () => {
            const r = readSldFeeder('L1', container, index, { ...DATA, branch_loading: {} }, displayName);
            expect(r.kind).toBe('branch');
            expect(r.loading).toBeNull();
        });

        it('reads the printed values whatever the views painted over them', () => {
            for (const [view, metric] of [['network', 'loading'], ['delta', 'loading'], ['delta', 'p']] as const) {
                container.innerHTML = SVG;
                applySldFlowVisuals(container, DATA, view, metric, 0.95);
                const r = readSldFeeder('L1', container, index, DATA, displayName);
                expect([r.p, r.q]).toEqual([-19, 3]);
                expect(readSldFeeder('LOAD1', container, index, DATA, displayName).p).toBe(1550);
            }
        });

        it('a value that is not a number reads null', () => {
            at('#L1_Q text').textContent = 'n/a';
            expect(readSldFeeder('L1', container, index, DATA, displayName).q).toBeNull();
        });
    });
});
