// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * The action card's *Table* (`components/BranchTablePanel`), pure: which
 * branches its filters keep, in which order, and the CSV of what it shows.
 * Its payload types live here too (`types.ts` is at its size ceiling).
 */

/** A branch's connection: every end connected, none, or some only. */
export type BranchStatus = 'closed' | 'open' | 'half';

/** Every element that carries power between two places of the grid. */
export type BranchKind = 'line' | 'transformer' | 'pst' | 'transformer3' | 'tie_line' | 'dangling' | 'hvdc';

/** Each kind: its name in the Type picker, one / several in a count, its
 *  tag in the Type column and that tag's tooltip. */
export const BRANCH_KINDS: Record<BranchKind, { label: string; one: string; plural: string; tag: string; tip: string }> = {
    line: { label: 'Line', one: 'line', plural: 'lines', tag: 'Line', tip: 'AC line' },
    transformer: { label: 'Transformer', one: 'transformer', plural: 'transformers', tag: 'TR', tip: '2-winding transformer' },
    pst: { label: 'Phase shifter', one: 'phase shifter', plural: 'phase shifters', tag: 'PST', tip: 'Phase-shifting transformer' },
    transformer3: { label: '3-winding transformer', one: '3-winding transformer', plural: '3-winding transformers', tag: '3W', tip: '3-winding transformer — its third leg rides on end 2' },
    tie_line: { label: 'Tie line', one: 'tie line', plural: 'tie lines', tag: 'Tie', tip: 'Tie line — two boundary lines paired at an X-node' },
    dangling: { label: 'Boundary line', one: 'boundary line', plural: 'boundary lines', tag: 'Bnd', tip: 'Boundary (dangling) line — its end 2 is the boundary, often the border with a neighbouring grid' },
    hvdc: { label: 'HVDC line', one: 'HVDC line', plural: 'HVDC lines', tag: 'HVDC', tip: 'HVDC line between its converter stations — no current limit, so no loading' },
};

/**
 * One branch of an action's table (`/api/action-branch-table`, the card's
 * *Table*): before = the contingency state (N-1), after = the action's.
 * `p_*` is the active power at end 1 in MW, positive from end 1 to end 2;
 * `p_delta` the Impacts view's terminal-aware change (positive: the flow
 * grows in its main direction). `loading_*` is the larger end's, in % of
 * its permanent limit (null without one); `loading_delta` in points.
 */
export interface BranchTableRow {
    id: string;
    name: string;
    kind: BranchKind;
    vl1: string;
    vl2: string;
    vl1_name: string;
    vl2_name: string;
    kv1: number | null;
    kv2: number | null;
    /** RTE region of each end (the Context tab's region mesh only). */
    region1: string | null;
    region2: string | null;
    /** ISO country code of each end. */
    country1: string | null;
    country2: string | null;
    p_before: number | null;
    p_after: number | null;
    p_delta: number | null;
    loading_before: number | null;
    loading_after: number | null;
    loading_delta: number | null;
    status_before: BranchStatus;
    status_after: BranchStatus;
    /** A 3-winding transformer's third leg. */
    vl3?: string;
    vl3_name?: string;
    kv3?: number | null;
}

/** `/api/action-branch-table` — every branch of the network, N-1 → action. */
export interface BranchTableData {
    action_id: string;
    /** The contingency the N-1 state disconnects (ids). */
    contingency: string[];
    /** The Context tab's zone mesh; null without a zoning. */
    zone_mesh: 'region' | 'country' | null;
    /** ISO code → country name, for the codes the rows use. */
    countries: Record<string, string>;
    lf_converged: boolean;
    lf_status: string;
    non_convergence: string | null;
    rows: BranchTableRow[];
}

/** The figures a row gives — each column a threshold can filter. */
export type BranchValueKey =
    | 'p_before' | 'p_after' | 'p_delta'
    | 'loading_before' | 'loading_after' | 'loading_delta';

export const BRANCH_VALUE_KEYS: readonly BranchValueKey[] = [
    'p_before', 'p_after', 'p_delta', 'loading_before', 'loading_after', 'loading_delta',
];

export type BranchSortKey =
    | 'name' | 'kind' | 'kv'
    | 'vl1_name' | 'region1' | 'country1'
    | 'vl2_name' | 'region2' | 'country2'
    | BranchValueKey;

export interface BranchSort {
    key: BranchSortKey;
    dir: 'asc' | 'desc';
}

/** Each opening starts on the largest loading changes, whatever their sign. */
export const DEFAULT_BRANCH_SORT: BranchSort = { key: 'loading_delta', dir: 'desc' };

/** The text columns a filter typed under their header searches. */
export type BranchTextKey = 'name' | 'vl1_name' | 'vl2_name';
/** The zone columns a value picker under their header filters. */
export type BranchZoneKey = 'region1' | 'region2' | 'country1' | 'country2';

/** Each column's filter — under its own header. */
export interface BranchTableFilters {
    /** Words the column must all contain: the branch's name or id, an end's
     *  substation name or voltage-level id. */
    text: Partial<Record<BranchTextKey, string>>;
    /** Branch kinds (the Type column); [] = all. */
    kinds: BranchKind[];
    /** Nominal voltages (kV) — the kV column lists both ends: a branch with
     *  either end at one stays; [] = all. */
    voltages: number[];
    /** The regions / countries picked under each end's column; [] = all. */
    zones: Partial<Record<BranchZoneKey, string[]>>;
    /** An end's filter (substation, region, country) keeps a branch when
     *  either end matches it, whichever end's column it is set under — the
     *  end numbering is the branch's own orientation, not a geography. */
    eitherEnd: boolean;
    /** Only the branches whose two ends are in different countries. */
    crossBorder: boolean;
    /** The threshold typed under each figure's header (see `parseThreshold`). */
    thresholds: Partial<Record<BranchValueKey, string>>;
}

export const DEFAULT_BRANCH_FILTERS: BranchTableFilters = {
    text: {}, kinds: [], voltages: [], zones: {}, eitherEnd: false, crossBorder: false, thresholds: {},
};

/** How a typed threshold compares a figure. */
export interface Threshold {
    /** `abs`: |v| ≥ value; `ge`: v ≥ value; `le`: v ≤ -value; `below`: |v| < value. */
    op: 'abs' | 'ge' | 'le' | 'below';
    value: number;
}

/**
 * A threshold as typed: `50` keeps |v| ≥ 50 (an amplitude, either sign),
 * `+5` keeps v ≥ 5 (a rise, a flow from end 1 to end 2), `-5` keeps
 * v ≤ -5, `<20` keeps |v| < 20; `≥` / `>=` are read as nothing, a decimal
 * comma as a point. `null` when empty, `'invalid'` when not a number.
 */
export const parseThreshold = (raw: string | undefined): Threshold | null | 'invalid' => {
    const text = (raw ?? '').trim().replace(/\s+/g, '').replace(',', '.').replace('−', '-');
    if (!text) return null;
    const match = /^(<|>=|≥|\+|-)?(\d+(?:\.\d*)?|\.\d+)$/.exec(text);
    if (!match) return 'invalid';
    const value = Number(match[2]);
    const op = match[1] === '+' ? 'ge' : match[1] === '-' ? 'le' : match[1] === '<' ? 'below' : 'abs';
    return { op, value };
};

const passes = (v: number | null, t: Threshold): boolean => {
    if (v == null) return false;
    switch (t.op) {
        case 'ge': return v >= t.value;
        case 'le': return v <= -t.value;
        case 'below': return Math.abs(v) < t.value;
        default: return Math.abs(v) >= t.value;
    }
};

/** Lower case, accents off: `Échalas` is found by `echalas`. */
export const foldText = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const words = (raw: string | undefined): string[] => foldText(raw ?? '').split(/\s+/).filter(Boolean);

/** What a text column's filter searches: the shown name and its id. */
const textOf = (r: BranchTableRow, key: BranchTextKey): string => foldText(
    key === 'name' ? `${r.name} ${r.id}`
        : key === 'vl1_name' ? `${r.vl1_name} ${r.vl1}`
            : `${r.vl2_name} ${r.vl2} ${r.vl3_name ?? ''} ${r.vl3 ?? ''}`);

/** The nominal voltages of a branch's ends (a 3-winding transformer's three). */
export const endVoltages = (r: BranchTableRow): number[] =>
    [r.kv1, r.kv2, r.kv3].filter((v): v is number => v != null);

/** The same column at the branch's other end. */
const OTHER_END: Record<string, string> = {
    vl1_name: 'vl2_name', vl2_name: 'vl1_name', region1: 'region2', region2: 'region1', country1: 'country2', country2: 'country1',
};

/** The rows every filter keeps. An invalid threshold filters nothing. */
export const filterBranchRows = (rows: readonly BranchTableRow[], filters: BranchTableFilters): BranchTableRow[] => {
    const tests: ((r: BranchTableRow) => boolean)[] = [];
    for (const key of ['name', 'vl1_name', 'vl2_name'] as const) {
        const needed = words(filters.text[key]);
        if (!needed.length) continue;
        const match = (k: BranchTextKey) => (r: BranchTableRow) => { const t = textOf(r, k); return needed.every(w => t.includes(w)); };
        const own = match(key);
        const other = key === 'name' || !filters.eitherEnd ? null : match(OTHER_END[key] as BranchTextKey);
        tests.push(other ? r => own(r) || other(r) : own);
    }
    for (const key of ['region1', 'region2', 'country1', 'country2'] as const) {
        const picked = filters.zones[key] ?? [];
        if (!picked.length) continue;
        const other = OTHER_END[key] as BranchZoneKey;
        tests.push(r => (r[key] != null && picked.includes(r[key]))
            || (filters.eitherEnd && r[other] != null && picked.includes(r[other])));
    }
    if (filters.kinds.length) {
        tests.push(r => filters.kinds.includes(r.kind));
    }
    if (filters.voltages.length) {
        tests.push(r => endVoltages(r).some(v => filters.voltages.includes(v)));
    }
    if (filters.crossBorder) {
        tests.push(r => r.country1 != null && r.country2 != null && r.country1 !== r.country2);
    }
    for (const key of BRANCH_VALUE_KEYS) {
        const t = parseThreshold(filters.thresholds[key]);
        if (t && t !== 'invalid') tests.push(r => passes(r[key], t));
    }
    return rows.filter(r => tests.every(test => test(r)));
};

/** What a column sorts by: flows and changes by their amplitude (the sign
 *  is a direction), loadings by value, the rest by text. */
const sortValue = (r: BranchTableRow, key: BranchSortKey): number | string | null => {
    switch (key) {
        case 'name': return foldText(r.name);
        case 'kind': return BRANCH_KINDS[r.kind]?.label ?? r.kind;
        case 'kv': { const kv = endVoltages(r); return kv.length ? Math.max(...kv) : null; }
        case 'vl1_name': case 'vl2_name': return foldText(r[key]);
        case 'region1': case 'region2': case 'country1': case 'country2': return r[key];
        case 'loading_before': case 'loading_after': return r[key];
        default: return r[key] == null ? null : Math.abs(r[key] as number);
    }
};

/** The first click on a figure sorts the largest first, on a text A → Z. */
export const defaultSortDir = (key: BranchSortKey): 'asc' | 'desc' =>
    (BRANCH_VALUE_KEYS as readonly string[]).includes(key) || key === 'kv' ? 'desc' : 'asc';

const absOrNull = (v: number | null): number => (v == null ? -1 : Math.abs(v));

/** Sorted (a copy); rows without the figure stay last either way, the
 *  largest loading change then the largest flow change break a tie. */
export const sortBranchRows = (rows: readonly BranchTableRow[], sort: BranchSort): BranchTableRow[] => {
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
        const va = sortValue(a, sort.key);
        const vb = sortValue(b, sort.key);
        if (va == null || vb == null) {
            if (va != null) return -1;
            if (vb != null) return 1;
        } else if (va !== vb) {
            return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))) * sign;
        }
        return absOrNull(b.loading_delta) - absOrNull(a.loading_delta)
            || absOrNull(b.p_delta) - absOrNull(a.p_delta)
            || a.name.localeCompare(b.name);
    });
};

export interface FacetOption<T> {
    value: T;
    /** Branches with that value in the column. */
    count: number;
}

const byCount = <T extends number | string>(counts: Map<T, number>): FacetOption<T>[] =>
    [...counts.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((x, y) => (typeof x.value === 'number' && typeof y.value === 'number'
            ? y.value - x.value
            : String(x.value).localeCompare(String(y.value))));

/** The nominal voltages of the rows' ends, highest first, with how many
 *  branches have an end at each (a transformer counts at both). */
export const voltageOptions = (rows: readonly BranchTableRow[]): FacetOption<number>[] => {
    const counts = new Map<number, number>();
    for (const r of rows) {
        for (const v of new Set(endVoltages(r))) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return byCount(counts);
};

/** The values a zone column takes, A → Z, with how many branches show
 *  each — at either end with `eitherEnd` (what its filter then matches). */
export const zoneOptions = (rows: readonly BranchTableRow[], key: BranchZoneKey, eitherEnd = false): FacetOption<string>[] => {
    const other = OTHER_END[key] as BranchZoneKey;
    const counts = new Map<string, number>();
    for (const r of rows) {
        const values = eitherEnd && r[other] !== r[key] ? [r[key], r[other]] : [r[key]];
        for (const v of values) {
            if (v != null) counts.set(v, (counts.get(v) ?? 0) + 1);
        }
    }
    return byCount(counts);
};

/** The kinds the rows hold, in `BRANCH_KINDS` order, with their counts. */
export const kindCounts = (rows: readonly BranchTableRow[]): FacetOption<BranchKind>[] => {
    const counts = new Map<BranchKind, number>();
    for (const r of rows) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
    return (Object.keys(BRANCH_KINDS) as BranchKind[])
        .filter(k => counts.has(k))
        .map(k => ({ value: k, count: counts.get(k) ?? 0 }));
};

/** `9 lines · 2 transformers` — the rows by kind. */
export const kindSummary = (rows: readonly BranchTableRow[]): string =>
    kindCounts(rows).map(({ value, count }) =>
        `${count.toLocaleString('en')} ${count === 1 ? BRANCH_KINDS[value].one : BRANCH_KINDS[value].plural}`,
    ).join(' · ');

/** How many column filters are on (a threshold that parses, a picker with
 *  a value, a text with a word — one each), and Cross-border. */
export const activeFilterCount = (filters: BranchTableFilters): number =>
    Object.values(filters.text).filter(t => words(t).length > 0).length
    + (filters.kinds.length ? 1 : 0)
    + (filters.voltages.length ? 1 : 0)
    + Object.values(filters.zones).filter(z => (z ?? []).length > 0).length
    + (filters.crossBorder ? 1 : 0)
    + BRANCH_VALUE_KEYS.filter(k => { const t = parseThreshold(filters.thresholds[k]); return t && t !== 'invalid'; }).length;

const csvCell = (v: string | number | null): string => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const CSV_COLUMNS: [string, (r: BranchTableRow) => string | number | null][] = [
    ['id', r => r.id], ['name', r => r.name], ['kind', r => r.kind],
    ['end1_voltage_level', r => r.vl1], ['end1_name', r => r.vl1_name], ['end1_kv', r => r.kv1],
    ['end1_region', r => r.region1], ['end1_country', r => r.country1],
    ['end2_voltage_level', r => r.vl2], ['end2_name', r => r.vl2_name], ['end2_kv', r => r.kv2],
    ['end2_region', r => r.region2], ['end2_country', r => r.country2],
    ['end3_voltage_level', r => r.vl3 ?? null], ['end3_name', r => r.vl3_name ?? null], ['end3_kv', r => r.kv3 ?? null],
    ['p_n1_mw', r => r.p_before], ['p_after_mw', r => r.p_after], ['p_delta_mw', r => r.p_delta],
    ['loading_n1_pct', r => r.loading_before], ['loading_after_pct', r => r.loading_after],
    ['loading_delta_pt', r => r.loading_delta],
    ['status_n1', r => r.status_before], ['status_after', r => r.status_after],
];

/** The rows as CSV (RFC 4180, a point for decimals): flows signed from
 *  end 1 to end 2, as the backend gives them. */
export const branchTableCsv = (rows: readonly BranchTableRow[]): string =>
    [CSV_COLUMNS.map(([h]) => h).join(','), ...rows.map(r => CSV_COLUMNS.map(([, get]) => csvCell(get(r))).join(','))]
        .join('\n') + '\n';
