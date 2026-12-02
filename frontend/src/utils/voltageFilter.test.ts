// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { branchInRange, vlInRangeTest } from './voltageFilter';

const KV = { VL400: 400, VL225: 225, VL63: 63 };
const VOLTAGES = [63, 225, 400];

describe('vlInRangeTest', () => {
    it('is null while it hides nothing: voltages unknown, or the range covers them all', () => {
        expect(vlInRangeTest([0, 400], [], KV)).toBeNull();
        expect(vlInRangeTest([0, 400], VOLTAGES, {})).toBeNull();
        expect(vlInRangeTest([0, 400], VOLTAGES, KV)).toBeNull();
        expect(vlInRangeTest([63, 400], VOLTAGES, KV)).toBeNull();
    });

    it('keeps the voltage levels whose nominal voltage is inside the range', () => {
        const test = vlInRangeTest([225, 400], VOLTAGES, KV)!;
        expect(test('VL400')).toBe(true);
        expect(test('VL225')).toBe(true);
        expect(test('VL63')).toBe(false);
        // No known nominal voltage: out of range.
        expect(test('MYSTERY')).toBe(false);
    });
});

describe('branchInRange', () => {
    const test = vlInRangeTest([400, 400], VOLTAGES, KV)!;

    it('keeps a branch while one of its ends is in range', () => {
        expect(branchInRange(test, 'VL400', 'VL400')).toBe(true);
        expect(branchInRange(test, 'VL400', 'VL225')).toBe(true);
        expect(branchInRange(test, 'VL225', 'VL400')).toBe(true);
    });

    it('drops it when both ends are out of range', () => {
        expect(branchInRange(test, 'VL225', 'VL63')).toBe(false);
    });

    it('counts an end the diagram does not know as in range', () => {
        expect(branchInRange(test, 'VL225', undefined)).toBe(true);
    });
});
