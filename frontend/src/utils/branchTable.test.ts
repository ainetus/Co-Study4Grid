// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, expect, it } from 'vitest';
import {
    DEFAULT_BRANCH_FILTERS,
    DEFAULT_BRANCH_SORT,
    activeFilterCount,
    branchTableCsv,
    defaultSortDir,
    filterBranchRows,
    parseThreshold,
    sortBranchRows,
    voltageOptions,
    zoneOptions,
    endVoltages,
    kindCounts,
    kindSummary,
    type BranchTableFilters,
    type BranchTableRow,
} from './branchTable';

const branchRow = (id: string, patch: Partial<BranchTableRow> = {}): BranchTableRow => ({
    id, name: id, kind: 'line',
    vl1: `${id}_A`, vl2: `${id}_B`, vl1_name: `${id} A`, vl2_name: `${id} B`,
    kv1: 400, kv2: 400, region1: null, region2: null, country1: null, country2: null,
    p_before: 100, p_after: 100, p_delta: 0,
    loading_before: 50, loading_after: 50, loading_delta: 0,
    status_before: 'closed', status_after: 'closed',
    ...patch,
});

const filters = (patch: Partial<BranchTableFilters>): BranchTableFilters => ({ ...DEFAULT_BRANCH_FILTERS, ...patch });
const ids = (rows: BranchTableRow[]) => rows.map(r => r.id);

describe('parseThreshold', () => {
    it('reads an amplitude, a signed bound and an upper bound', () => {
        expect(parseThreshold('50')).toEqual({ op: 'abs', value: 50 });
        expect(parseThreshold(' ≥ 12,5 ')).toEqual({ op: 'abs', value: 12.5 });
        expect(parseThreshold('>=3')).toEqual({ op: 'abs', value: 3 });
        expect(parseThreshold('+5')).toEqual({ op: 'ge', value: 5 });
        expect(parseThreshold('-5')).toEqual({ op: 'le', value: 5 });
        expect(parseThreshold('−5')).toEqual({ op: 'le', value: 5 });
        expect(parseThreshold('<20')).toEqual({ op: 'below', value: 20 });
    });

    it('is null when empty and invalid when not a number', () => {
        expect(parseThreshold('')).toBeNull();
        expect(parseThreshold(undefined)).toBeNull();
        expect(parseThreshold('abc')).toBe('invalid');
        expect(parseThreshold('5-')).toBe('invalid');
    });
});

describe('filterBranchRows', () => {
    const rows = [
        branchRow('A', { kv1: 400, kv2: 400, region1: 'Lyon', region2: 'Lyon', country1: 'FR', country2: 'FR', loading_delta: 12, p_delta: -40 }),
        branchRow('T', { kind: 'transformer', kv1: 400, kv2: 225, region1: 'Lyon', region2: 'Lyon', country1: 'FR', country2: 'FR', loading_delta: -8 }),
        branchRow('X', { kv1: 225, kv2: 225, region1: 'Lyon', region2: null, country1: 'FR', country2: 'CH', loading_delta: 3, loading_after: null }),
        branchRow('Échalas', { vl1_name: 'ÉCHALAS 225kV', kv1: 63, kv2: 63, loading_delta: null }),
    ];

    it('keeps a branch with either end at a selected voltage', () => {
        expect(ids(filterBranchRows(rows, filters({ voltages: [225] })))).toEqual(['T', 'X']);
        expect(ids(filterBranchRows(rows, filters({ voltages: [400, 63] })))).toEqual(['A', 'T', 'Échalas']);
    });

    it('filters a zone column by its own end, or by either end when asked', () => {
        expect(ids(filterBranchRows(rows, filters({ zones: { country2: ['CH'] } })))).toEqual(['X']);
        expect(filterBranchRows(rows, filters({ zones: { country1: ['CH'] } }))).toEqual([]);
        expect(ids(filterBranchRows(rows, filters({ zones: { country1: ['CH'] }, eitherEnd: true })))).toEqual(['X']);
        expect(ids(filterBranchRows(rows, filters({ zones: { region2: ['Lyon'] } })))).toEqual(['A', 'T']);
        expect(ids(filterBranchRows(rows, filters({ zones: { region2: ['Lyon'] }, eitherEnd: true })))).toEqual(['A', 'T', 'X']);
        // Two columns' filters both apply.
        expect(ids(filterBranchRows(rows, filters({ zones: { region1: ['Lyon'], country2: ['FR'] } })))).toEqual(['A', 'T']);
        expect(ids(filterBranchRows(rows, filters({ zones: { region1: [] } })))).toHaveLength(4);
    });

    it('keeps the cross-border branches only', () => {
        expect(ids(filterBranchRows(rows, filters({ crossBorder: true })))).toEqual(['X']);
    });

    it('applies each threshold to its column, a row without the figure failing it', () => {
        expect(ids(filterBranchRows(rows, filters({ thresholds: { loading_delta: '5' } })))).toEqual(['A', 'T']);
        expect(ids(filterBranchRows(rows, filters({ thresholds: { loading_delta: '+5' } })))).toEqual(['A']);
        expect(ids(filterBranchRows(rows, filters({ thresholds: { loading_delta: '-5' } })))).toEqual(['T']);
        expect(ids(filterBranchRows(rows, filters({ thresholds: { loading_delta: '<5' } })))).toEqual(['X']);
        expect(ids(filterBranchRows(rows, filters({ thresholds: { p_delta: '30', loading_delta: '10' } })))).toEqual(['A']);
        expect(ids(filterBranchRows(rows, filters({ thresholds: { loading_after: '0' } })))).toEqual(['A', 'T', 'Échalas']);
    });

    it('ignores an invalid threshold', () => {
        expect(filterBranchRows(rows, filters({ thresholds: { loading_delta: 'abc' } }))).toHaveLength(4);
    });

    it('filters a text column by every word typed, in its name or its id, accents aside', () => {
        expect(ids(filterBranchRows(rows, filters({ text: { name: 'echalas' } })))).toEqual(['Échalas']);
        expect(ids(filterBranchRows(rows, filters({ text: { name: 't' } })))).toEqual(['T']);
        expect(ids(filterBranchRows(rows, filters({ text: { vl1_name: 'echalas 225KV' } })))).toEqual(['Échalas']);
        expect(ids(filterBranchRows(rows, filters({ text: { vl2_name: 'x_b' } })))).toEqual(['X']);
        // The branch's own name is not an end's.
        expect(filterBranchRows(rows, filters({ text: { vl2_name: 'echalas 225kv' } }))).toEqual([]);
        expect(ids(filterBranchRows(rows, filters({ text: { vl2_name: 'echalas 225kv' }, eitherEnd: true })))).toEqual(['Échalas']);
        // Either end never widens the branch-name filter.
        expect(ids(filterBranchRows(rows, filters({ text: { name: 'x_a' }, eitherEnd: true })))).toEqual([]);
    });
});

describe('sortBranchRows', () => {
    const rows = [
        branchRow('small', { loading_delta: 2, p_delta: 10 }),
        branchRow('drop', { loading_delta: -15, p_delta: -60 }),
        branchRow('none', { loading_delta: null, p_delta: 90, loading_before: null }),
        branchRow('rise', { loading_delta: 9, p_delta: 5, p_after: -300 }),
        branchRow('tie', { loading_delta: 2, p_delta: 40 }),
    ];

    it('starts on the largest loading changes, whatever their sign, then the flow change', () => {
        expect(ids(sortBranchRows(rows, DEFAULT_BRANCH_SORT))).toEqual(['drop', 'rise', 'tie', 'small', 'none']);
    });

    it('keeps the rows without the figure last in both directions', () => {
        expect(ids(sortBranchRows(rows, { key: 'loading_delta', dir: 'asc' })).at(-1)).toBe('none');
        expect(ids(sortBranchRows(rows, { key: 'loading_before', dir: 'asc' })).at(-1)).toBe('none');
    });

    it('sorts flows by their amplitude and names A → Z', () => {
        expect(ids(sortBranchRows(rows, { key: 'p_after', dir: 'desc' }))[0]).toBe('rise');
        expect(ids(sortBranchRows(rows, { key: 'name', dir: 'asc' }))).toEqual(['drop', 'none', 'rise', 'small', 'tie']);
    });

    it('opens a figure largest first and a text A → Z', () => {
        expect(defaultSortDir('p_delta')).toBe('desc');
        expect(defaultSortDir('kv')).toBe('desc');
        expect(defaultSortDir('region1')).toBe('asc');
    });
});

describe('the pickers\' options', () => {
    const rows = [
        branchRow('A', { kv1: 400, kv2: 400 }),
        branchRow('T', { kv1: 400, kv2: 225, country1: 'FR', country2: 'DE' }),
        branchRow('B', { kv1: 225, kv2: 225, country1: 'FR', country2: 'FR' }),
    ];

    it('lists the voltages highest first, a branch once at each of its ends\' voltages', () => {
        expect(voltageOptions(rows)).toEqual([{ value: 400, count: 2 }, { value: 225, count: 2 }]);
    });

    it('lists a zone column\'s own values A → Z', () => {
        expect(zoneOptions(rows, 'country1')).toEqual([{ value: 'FR', count: 2 }]);
        expect(zoneOptions(rows, 'country2')).toEqual([{ value: 'DE', count: 1 }, { value: 'FR', count: 1 }]);
        expect(zoneOptions(rows, 'region1')).toEqual([]);
    });

    it('lists both ends\' values when the end filters match either end', () => {
        expect(zoneOptions(rows, 'country1', true)).toEqual([{ value: 'DE', count: 1 }, { value: 'FR', count: 2 }]);
    });
});

describe('every kind of branch', () => {
    const rows = [
        branchRow('L'),
        branchRow('T', { kind: 'transformer', kv2: 225 }),
        branchRow('P', { kind: 'pst' }),
        branchRow('T3', { kind: 'transformer3', kv2: 225, kv3: 63, vl3: 'T3_C', vl3_name: 'LOW 63kV' }),
        branchRow('H', { kind: 'hvdc' }),
        branchRow('H2', { kind: 'hvdc' }),
    ];

    it('filters by kind', () => {
        expect(ids(filterBranchRows(rows, filters({ kinds: ['hvdc', 'pst'] })))).toEqual(['P', 'H', 'H2']);
    });

    it('reads a 3-winding transformer\'s third leg in the voltage and end-2 filters', () => {
        expect(endVoltages(rows[3])).toEqual([400, 225, 63]);
        expect(ids(filterBranchRows(rows, filters({ voltages: [63] })))).toEqual(['T3']);
        expect(ids(filterBranchRows(rows, filters({ text: { vl2_name: 'low 63' } })))).toEqual(['T3']);
        expect(voltageOptions(rows)).toEqual([{ value: 400, count: 6 }, { value: 225, count: 2 }, { value: 63, count: 1 }]);
    });

    it('counts the rows by kind, in the kinds\' order', () => {
        expect(kindCounts(rows).map(o => [o.value, o.count])).toEqual([
            ['line', 1], ['transformer', 1], ['pst', 1], ['transformer3', 1], ['hvdc', 2],
        ]);
        expect(kindSummary(rows)).toBe('1 line · 1 transformer · 1 phase shifter · 1 3-winding transformer · 2 HVDC lines');
        expect(kindSummary([])).toBe('');
    });

    it('sorts by kind and keeps the third leg in the CSV', () => {
        expect(ids(sortBranchRows(rows, { key: 'kind', dir: 'asc' }))[0]).toBe('T3');
        const [header, , , , t3] = branchTableCsv(rows).trim().split('\n');
        expect(header).toContain('end3_kv');
        expect(t3).toContain('LOW 63kV');
    });
});

describe('activeFilterCount', () => {
    it('counts the filters on, a threshold that parses each', () => {
        expect(activeFilterCount(DEFAULT_BRANCH_FILTERS)).toBe(0);
        expect(activeFilterCount(filters({
            text: { name: ' x ', vl1_name: '  ' }, voltages: [400], crossBorder: true, eitherEnd: true,
            zones: { region1: ['Lyon'], region2: [] },
            thresholds: { p_delta: '5', loading_delta: 'abc', loading_after: '' },
        }))).toBe(5);
    });
});

describe('branchTableCsv', () => {
    it('writes a header and one quoted-as-needed line per row', () => {
        const csv = branchTableCsv([branchRow('L1', { name: 'A, "B"', p_before: -12.5, loading_delta: null })]);
        const [header, line] = csv.trim().split('\n');
        expect(header.split(',')).toContain('loading_delta_pt');
        expect(line.startsWith('L1,"A, ""B""",line,')).toBe(true);
        expect(line).toContain(',-12.5,');
        expect(line.split(',').at(-3)).toBe(''); // no loading change
    });
});
