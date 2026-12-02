// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { overloadsAfterAction, overloadsTooltip } from './overloadsAfter';

// The N-2 contingency overloads three lines (105.5 / 109.6 / 121.6 %).
const CONTINGENCY = ['LAINO_ALIANO', 'ALIANO_PIQUAGE', 'GARAGUSO_MATERA'];
const MF = 0.95;

describe('overloadsAfterAction', () => {
    it('lists the lines still overloaded, most loaded first, with their loading', () => {
        const out = overloadsAfterAction({
            rho_after: [1.01, 1.1, 1.2], max_rho: 1.2, max_rho_line: 'GARAGUSO_MATERA',
            lines_overloaded_after: ['LAINO_ALIANO', 'ALIANO_PIQUAGE', 'GARAGUSO_MATERA'],
        }, CONTINGENCY, MF);
        expect(out.map(o => o.line)).toEqual(['GARAGUSO_MATERA', 'ALIANO_PIQUAGE', 'LAINO_ALIANO']);
        expect(out.map(o => o.rho)).toEqual([1.2, 1.1, 1.01]);
    });

    it('leaves out a line the action solved', () => {
        const out = overloadsAfterAction({
            rho_after: [0.04, 1.1, 1.2], max_rho: 1.2, max_rho_line: 'GARAGUSO_MATERA',
            lines_overloaded_after: ['ALIANO_PIQUAGE', 'GARAGUSO_MATERA'],
        }, CONTINGENCY, MF);
        expect(out.map(o => o.line)).toEqual(['GARAGUSO_MATERA', 'ALIANO_PIQUAGE']);
    });

    it('counts a line the action newly overloads (the max, outside the contingency overloads)', () => {
        const out = overloadsAfterAction({
            rho_after: [0.04], max_rho: 1.216, max_rho_line: 'NEW_LINE',
            lines_overloaded_after: ['NEW_LINE'],
        }, ['BRUSCIANO_NOLA'], MF);
        expect(out).toEqual([{ line: 'NEW_LINE', rho: 1.216, preExisting: false }]);
    });

    it('gives the loading of the lines the action newly overloads (lines_overloaded_after_rho)', () => {
        // N-1 with ONE overload (BRUSCIANO_NOLA): the action solves it but overloads three others.
        const out = overloadsAfterAction({
            rho_after: [0.041], max_rho: 1.216, max_rho_line: 'GARAGUSO_MATERA',
            lines_overloaded_after: ['GARAGUSO_MATERA', 'LAINO_ALIANO', 'ALIANO_PIQUAGE'],
            lines_overloaded_after_rho: [1.216, 1.055, 1.096],
        }, ['BRUSCIANO_NOLA'], MF);
        expect(out).toEqual([
            { line: 'GARAGUSO_MATERA', rho: 1.216, preExisting: false },
            { line: 'ALIANO_PIQUAGE', rho: 1.096, preExisting: false },
            { line: 'LAINO_ALIANO', rho: 1.055, preExisting: false },
        ]);
    });

    it('keeps the card\'s own figure when both sources know a line, and falls back on a null', () => {
        const out = overloadsAfterAction({
            rho_after: [1.1], max_rho: 1.1, max_rho_line: 'A',
            lines_overloaded_after: ['A', 'B'], lines_overloaded_after_rho: [1.1004, null],
        }, ['A'], MF);
        expect(out).toEqual([
            { line: 'A', rho: 1.1, preExisting: false },
            { line: 'B', rho: null, preExisting: false },
        ]);
    });

    it('names a line without a figure and sorts it last', () => {
        const out = overloadsAfterAction({
            rho_after: [1.1], max_rho: 1.1, max_rho_line: 'A',
            lines_overloaded_after: ['MYSTERY', 'A'],
        }, ['A'], MF);
        expect(out).toEqual([
            { line: 'A', rho: 1.1, preExisting: false },
            { line: 'MYSTERY', rho: null, preExisting: false },
        ]);
    });

    it('rebuilds the list from the figures when the action carries no names (older session)', () => {
        const out = overloadsAfterAction({
            rho_after: [0.5, 1.1, 1.2], max_rho: 1.2, max_rho_line: 'GARAGUSO_MATERA',
        }, CONTINGENCY, MF);
        expect(out.map(o => o.line)).toEqual(['GARAGUSO_MATERA', 'ALIANO_PIQUAGE']);
    });

    it('leaves out a line open at one end: its loading is charging current', () => {
        const out = overloadsAfterAction({
            rho_after: [0.4, 1.2], max_rho: 1.2, max_rho_line: 'B',
            lines_overloaded_after: ['A', 'B'], half_open_overloads: { A: 19.9 },
        }, ['A', 'B'], MF);
        expect(out.map(o => o.line)).toEqual(['B']);
    });

    it('flags a pre-existing N overload', () => {
        const out = overloadsAfterAction({
            rho_after: [1.1], max_rho: 1.1, max_rho_line: 'A',
            lines_overloaded_after: ['A'], persistent_n_overloads: ['A'],
        }, ['A'], MF);
        expect(out[0].preExisting).toBe(true);
    });

    it('is empty when nothing stays overloaded', () => {
        expect(overloadsAfterAction({ rho_after: [0.5], max_rho: 0.6, max_rho_line: 'A', lines_overloaded_after: [] }, ['A'], MF)).toEqual([]);
        expect(overloadsAfterAction({ rho_after: null, max_rho: null, max_rho_line: '' }, [], MF)).toEqual([]);
    });
});

describe('overloadsTooltip', () => {
    it('gives the count, then one line per overload with its loading, by display name', () => {
        const text = overloadsTooltip([
            { line: 'GARAGUSO_MATERA', rho: 1.216, preExisting: false },
            { line: 'ALIANO_PIQUAGE', rho: 1.096, preExisting: true },
            { line: 'MYSTERY', rho: null, preExisting: false },
        ], id => ({ GARAGUSO_MATERA: 'SE Garaguso — Matera' } as Record<string, string>)[id] ?? id);
        expect(text.split('\n')).toEqual([
            '3 lines still overloaded after this action:',
            '121.6%  SE Garaguso — Matera',
            '109.6%  ALIANO_PIQUAGE (already overloaded in N)',
            '—  MYSTERY',
        ]);
    });
});
