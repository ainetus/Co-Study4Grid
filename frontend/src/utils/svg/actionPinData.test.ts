// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import {
    buildCombinedActionPins,
    computeActionSeverity,
    formatPinLabel,
    formatPinTitle,
    severityFill,
    severityFillDimmed,
    severityFillHighlighted,
    type ActionPinInfo,
} from './actionPinData';
import type { ActionDetail } from '../../types';

const baseDetail = (over: Partial<ActionDetail> = {}): ActionDetail => ({
    description_unitaire: 'desc',
    max_rho: 0.5,
    max_rho_line: 'LINE_X',
    is_rho_reduction: false,
    is_islanded: false,
    non_convergence: null,
    action_topology: null,
    load_shedding_details: null,
    curtailment_details: null,
    ...over,
} as unknown as ActionDetail);

describe('computeActionSeverity', () => {
    it('returns grey for divergent actions', () => {
        expect(computeActionSeverity(baseDetail({ non_convergence: 'LF diverged' }), 0.95)).toBe('grey');
    });

    it('returns grey for islanding actions', () => {
        expect(computeActionSeverity(baseDetail({ is_islanded: true }), 0.95)).toBe('grey');
    });

    it('returns red when max_rho is missing and no reduction', () => {
        expect(computeActionSeverity(baseDetail({ max_rho: null, is_rho_reduction: false }), 0.95)).toBe('red');
    });

    it('returns green when max_rho is missing but rho is reduced', () => {
        expect(computeActionSeverity(baseDetail({ max_rho: null, is_rho_reduction: true }), 0.95)).toBe('green');
    });

    it('returns red when max_rho exceeds monitoringFactor', () => {
        expect(computeActionSeverity(baseDetail({ max_rho: 1.05 }), 0.95)).toBe('red');
    });

    it('returns orange inside the 5%-below-threshold band', () => {
        expect(computeActionSeverity(baseDetail({ max_rho: 0.92 }), 0.95)).toBe('orange');
    });

    it('returns green comfortably below the threshold', () => {
        expect(computeActionSeverity(baseDetail({ max_rho: 0.5 }), 0.95)).toBe('green');
    });
});

describe('severity palettes', () => {
    it('covers all four severities with three palettes', () => {
        (['green', 'orange', 'red', 'grey'] as const).forEach(sev => {
            expect(severityFill[sev]).toMatch(/^#[0-9a-f]{6}$/i);
            expect(severityFillDimmed[sev]).toMatch(/^#[0-9a-f]{6}$/i);
            expect(severityFillHighlighted[sev]).toMatch(/^#[0-9a-f]{6}$/i);
        });
    });
});

describe('formatPinLabel', () => {
    it('formats max_rho as an integer percentage', () => {
        expect(formatPinLabel(baseDetail({ max_rho: 0.876 }))).toBe('88%');
    });

    it('returns DIV on non-convergence', () => {
        expect(formatPinLabel(baseDetail({ max_rho: null, non_convergence: 'x' }))).toBe('DIV');
    });

    it('returns ISL on islanding', () => {
        expect(formatPinLabel(baseDetail({ max_rho: null, is_islanded: true }))).toBe('ISL');
    });

    it('returns em-dash when nothing is known', () => {
        expect(formatPinLabel(baseDetail({ max_rho: null }))).toBe('\u2014');
    });
});

describe('formatPinTitle', () => {
    it('joins id + description + loading line', () => {
        const t = formatPinTitle('act_X', baseDetail({ max_rho: 0.876, max_rho_line: 'LINE_Z' }));
        expect(t).toBe('act_X \u2014 desc \u2014 max loading 87.6% on LINE_Z');
    });

    it('omits empty max_rho fragment when missing', () => {
        const t = formatPinTitle('act_X', baseDetail({ max_rho: null, non_convergence: null, is_islanded: false }));
        expect(t).toBe('act_X \u2014 desc');
    });

    it('reports non-convergence explicitly', () => {
        const t = formatPinTitle('act_X', baseDetail({ max_rho: null, non_convergence: 'AC diverged' }));
        expect(t).toContain('load-flow divergent');
    });

    it('reports islanding explicitly', () => {
        const t = formatPinTitle('act_X', baseDetail({ max_rho: null, is_islanded: true }));
        expect(t).toContain('islanding');
    });
});

describe('buildCombinedActionPins', () => {
    const pin = (id: string, x: number, y: number): ActionPinInfo => ({
        id, x, y, severity: 'green', label: '60%', title: id,
    });
    const pins = [pin('a', 0, 0), pin('b', 100, 0), pin('c', 50, 90)];
    const actions = (id: string) => ({ [id]: baseDetail({ max_rho: 0.7 }) });

    it('puts the pin of two actions on an arc between theirs, off the straight line', () => {
        const [combined] = buildCombinedActionPins(actions('a+b'), pins, 0.95);
        expect(combined).toMatchObject({ id: 'a+b', actionIds: ['a', 'b'], x: 50, y: 15, label: '70%' });
        expect(combined.links).toEqual(['M 0 0 Q 50 30 100 0']);
    });

    it('puts the pin of three actions or more amid theirs, with a link to each', () => {
        const [combined] = buildCombinedActionPins(actions('a+b+c'), pins, 0.95);
        expect(combined.actionIds).toEqual(['a', 'b', 'c']);
        expect(combined.x).toBeCloseTo(50, 9);
        expect(combined.y).toBeCloseTo(30, 9);
        expect(combined.links).toHaveLength(3);
        combined.links.forEach((link, i) => {
            expect(link).toBe(`M ${pins[i].x} ${pins[i].y} L ${combined.x} ${combined.y}`);
        });
    });

    it('draws none when one of the actions has no pin of its own', () => {
        expect(buildCombinedActionPins(actions('a+b+ghost'), pins, 0.95)).toEqual([]);
        expect(buildCombinedActionPins(actions('a+ghost'), pins, 0.95)).toEqual([]);
        expect(buildCombinedActionPins(actions('a'), pins, 0.95)).toEqual([]);
        expect(buildCombinedActionPins(null, pins, 0.95)).toEqual([]);
    });

    it('stays drawable when the actions are at the same place', () => {
        const here = [pin('a', 42, 7), pin('b', 42, 7)];
        const [combined] = buildCombinedActionPins(actions('a+b'), here, 0.95);
        expect(combined).toMatchObject({ x: 42, y: 7 });
    });

    it('names the actions in its hover text, as its card when the view hands titles', () => {
        expect(buildCombinedActionPins(actions('a+b+c'), pins, 0.95)[0].title).toContain('a + b + c');
        expect(buildCombinedActionPins(actions('a+b+c'), pins, 0.95, id => `card of ${id}`)[0].title).toBe('card of a+b+c');
    });
});
