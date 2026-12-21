// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { ActionDetail } from '../types';
import { colors, radius, text } from '../styles/tokens';
import { interactionLogger } from '../utils/interactionLogger';
import { apiErrorMessage, hasErrorCode } from '../utils/apiError';
import { useModalKeyboard } from '../hooks/useModalKeyboard';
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
    type BranchSort,
    type BranchTableData,
    type BranchTableRow,
    type BranchSortKey,
    type BranchTableFilters,
    type BranchTextKey,
    type BranchValueKey,
    type BranchZoneKey,
} from '../utils/branchTable';
import ActionName from './ActionName';
import ColumnPicker, { type PickOption } from './ColumnPicker';
import { Glyph } from './Glyph';

interface BranchTableModalProps {
    /** The action whose table is open; null: closed. */
    actionId: string | null;
    details?: ActionDetail | null;
    actionScores?: Record<string, object> | null;
    displayName: (id: string) => string;
    monitoringFactor: number;
    /** Kept by the feed from one opening to the next: the operator going
     *  through several actions keeps the same view of the grid. */
    filters: BranchTableFilters;
    onFiltersChange: (next: BranchTableFilters) => void;
    onClose: () => void;
    /** Show a branch on the action's diagram (the table closes). */
    onLocate?: (branchId: string) => void;
}

type Load =
    | { status: 'loading' }
    | { status: 'ready'; data: BranchTableData }
    | { status: 'error'; message: string; unavailable: boolean };

/** Fixed row height: the body draws only the rows in sight (a European
 *  grid has tens of thousands of branches). */
const ROW_H = 30;
const OVERSCAN = 12;
/** A filter change is logged once the operator pauses typing. */
const FILTER_LOG_DELAY_MS = 800;

const TIPS = {
    flow: 'Active power at end 1, in MW — the arrow gives its direction: → from end 1 to end 2, ← from end 2 to end 1',
    flowDelta: 'Change of the flow in its main direction (as the diagrams\' Impacts view): positive, the flow grows; negative, it shrinks. A flow that reverses changes by the sum of both. Sorted by amplitude',
    loading: 'Loading of the more loaded end, in % of its permanent current limit — none without a limit',
    loadingDelta: 'Change of the loading, in percentage points. Sorted by amplitude',
    threshold: 'Threshold — 50: at least 50 either way (amplitude); +5: at least +5 (a rise, or a flow from end 1 to end 2); -5: at most -5; <20: under 20 either way',
    reversed: 'The action reverses this flow',
    crossBorder: 'Only the branches whose two ends are in different countries (interconnections)',
    eitherEnd: 'An end\'s filter (substation, region, country) keeps a branch when either end matches it, whichever end\'s column it is set under — end 1 / end 2 is only the branch\'s own orientation',
    text: 'Words the column must all contain (its id too) — accents aside',
};

/** Column widths: fixed, so the columns hold still while the rows in sight
 *  change — every figure in sight at 1366 px (a wider window spreads the room). */
const W = { name: 210, kv: 66, vl: 156, region: 92, country: 58, p: 78, pDelta: 90, l: 74, lDelta: 90 };

const VALUE_COLUMNS: { key: BranchValueKey; label: string; tip: string; width: number; placeholder: string }[] = [
    { key: 'p_before', label: 'N-1', tip: TIPS.flow, width: W.p, placeholder: '≥ MW' },
    { key: 'p_after', label: 'After', tip: TIPS.flow, width: W.p, placeholder: '≥ MW' },
    { key: 'p_delta', label: 'Δ', tip: TIPS.flowDelta, width: W.pDelta, placeholder: '≥ |Δ|' },
    { key: 'loading_before', label: 'N-1', tip: TIPS.loading, width: W.l, placeholder: '≥ %' },
    { key: 'loading_after', label: 'After', tip: TIPS.loading, width: W.l, placeholder: '≥ %' },
    { key: 'loading_delta', label: 'Δ pt', tip: TIPS.loadingDelta, width: W.lDelta, placeholder: '≥ |Δ|' },
];

const SORT_LABELS: Record<BranchSortKey, string> = {
    name: 'name', kv: 'voltage', vl1_name: 'end 1', region1: 'end 1 region', country1: 'end 1 country',
    vl2_name: 'end 2', region2: 'end 2 region', country2: 'end 2 country',
    p_before: '|flow| N-1', p_after: '|flow| after', p_delta: '|Δ flow|',
    loading_before: 'loading N-1', loading_after: 'loading after', loading_delta: '|Δ loading|',
};

const MINUS = '−';
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? MINUS : ''}${Math.abs(v).toFixed(1)}`;
const ELLIPSIS: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const NUM: React.CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

const kvLabel = (r: BranchTableRow): string => {
    const [a, b] = [r.kv1, r.kv2].map(v => (v == null ? '?' : String(Math.round(v))));
    return a === b ? a : `${a}/${b}`;
};

/** A change of state the action makes on the branch, as a chip. */
const statusChip = (r: BranchTableRow, inContingency: boolean): { label: string; tip: string; fg: string; bg: string } | null => {
    if (inContingency) return { label: 'contingency', tip: 'Disconnected by the contingency', fg: colors.textSecondary, bg: colors.surfaceMuted };
    if (r.status_before !== 'open' && r.status_after === 'open') return { label: 'opened', tip: 'The action opens this branch', fg: colors.dangerText, bg: colors.dangerSoft };
    if (r.status_before === 'open' && r.status_after !== 'open') return { label: 'closed', tip: 'The action closes this branch', fg: colors.successText, bg: colors.successSoft };
    if (r.status_after === 'half') return { label: 'open one end', tip: 'Open at one end after the action — its loading is its charging current', fg: colors.warningText, bg: colors.warningSoft };
    if (r.status_after === 'open') return { label: 'out', tip: 'Out of service, before and after the action', fg: colors.textTertiary, bg: colors.surfaceMuted };
    return null;
};

/**
 * The action card's *Table*: every branch of the network, its flow and its
 * loading before the action (N-1) and after it, and their changes — the
 * largest loading changes first. Filters by voltage, region, country,
 * name and by a threshold on any figure; a name shows the branch on the
 * action's diagram; the rows shown export as CSV.
 */
const BranchTableModal: React.FC<BranchTableModalProps> = ({
    actionId,
    details,
    actionScores,
    displayName,
    monitoringFactor,
    filters,
    onFiltersChange,
    onClose,
    onLocate,
}) => {
    const isOpen = actionId != null;
    const [load, setLoad] = useState<Load>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const [sort, setSort] = useState<BranchSort>(DEFAULT_BRANCH_SORT);
    // Each opening starts on the largest loading changes, and reads its
    // action afresh (a closed table keeps no grid-sized table in memory).
    if (!isOpen && sort !== DEFAULT_BRANCH_SORT) setSort(DEFAULT_BRANCH_SORT);
    if (!isOpen && load.status !== 'loading') setLoad({ status: 'loading' });

    useEffect(() => {
        if (actionId == null) return;
        let live = true;
        api.getActionBranchTable(actionId)
            .then(data => { if (live) setLoad({ status: 'ready', data }); })
            .catch(err => {
                if (live) setLoad({ status: 'error', message: apiErrorMessage(err), unavailable: hasErrorCode(err, 'ACTION_RESULT_UNAVAILABLE') });
            });
        return () => { live = false; };
    }, [actionId, attempt]);

    // Logged on real transitions — the modal mounts closed.
    const openedRef = useRef<string | null>(null);
    useEffect(() => {
        const was = openedRef.current;
        openedRef.current = actionId;
        if (actionId != null && actionId !== was) interactionLogger.record('branch_table_opened', { action_id: actionId });
        if (actionId == null && was != null) interactionLogger.record('branch_table_closed', { action_id: was });
    }, [actionId]);

    // A filter change is logged once the typing pauses, not per keystroke.
    const loggedFilters = useRef(filters);
    useEffect(() => {
        if (!isOpen || loggedFilters.current === filters) return;
        const timer = setTimeout(() => {
            loggedFilters.current = filters;
            interactionLogger.record('branch_table_filtered', {
                action_id: actionId,
                text: filters.text,
                voltages: filters.voltages,
                zones: filters.zones,
                either_end: filters.eitherEnd,
                cross_border: filters.crossBorder,
                thresholds: filters.thresholds,
            });
        }, FILTER_LOG_DELAY_MS);
        return () => clearTimeout(timer);
    }, [filters, isOpen, actionId]);

    const nameFilterRef = useRef<HTMLInputElement>(null);
    const { containerRef, dialogProps } = useModalKeyboard({ isOpen, onClose, initialFocusRef: nameFilterRef });

    // Only this action's table: never another's while its own is on the way.
    const data = load.status === 'ready' && load.data.action_id === actionId ? load.data : null;
    const allRows = useMemo(() => data?.rows ?? [], [data]);
    const visibleRows = useMemo(() => sortBranchRows(filterBranchRows(allRows, filters), sort), [allRows, filters, sort]);
    // Each picker lists its own column's values (with their counts).
    const pickOptions = useMemo(() => {
        const countryLabel = (code: string) => {
            const name = data?.countries[code];
            return name && name !== code ? `${code} — ${name}` : code;
        };
        const zones = (key: BranchZoneKey): PickOption[] => zoneOptions(allRows, key, filters.eitherEnd).map(o => ({
            value: o.value, count: o.count, label: key.startsWith('country') ? countryLabel(o.value) : o.value,
        }));
        return {
            // The header says kV: the values read alone, whole in the narrow column.
            kv: voltageOptions(allRows).map(o => ({ value: String(o.value), label: String(Math.round(o.value)), count: o.count })),
            region1: zones('region1'), region2: zones('region2'), country1: zones('country1'), country2: zones('country2'),
        };
    }, [allRows, data, filters.eitherEnd]);
    const showRegions = pickOptions.region1.length + pickOptions.region2.length > 0;
    const showCountries = new Set([...pickOptions.country1, ...pickOptions.country2].map(o => o.value)).size > 1;
    const contingency = useMemo(() => new Set(data?.contingency ?? []), [data]);
    // The filters live in the table's header, drawn with the rows: the focus
    // goes to the branch filter once they arrive.
    useEffect(() => {
        if (data) nameFilterRef.current?.focus();
    }, [data]);
    // Bars scale on the whole grid's largest change: they read alike whatever the filters.
    const maxDelta = useMemo(() => allRows.reduce((m, r) => ({
        p: Math.max(m.p, Math.abs(r.p_delta ?? 0)),
        loading: Math.max(m.loading, Math.abs(r.loading_delta ?? 0)),
    }), { p: 0, loading: 0 }), [allRows]);

    // ---- Windowed body ------------------------------------------------
    const bodyRef = useRef<HTMLDivElement>(null);
    // `rowH`: the rows' drawn height, read off the first one — the spacers
    // must match it to the pixel, or thousands of rows down the window drifts.
    const [view, setView] = useState({ top: 0, height: 0, rowH: ROW_H });
    const readView = useCallback(() => {
        const el = bodyRef.current;
        if (!el) return;
        const drawn = el.querySelector('tr[data-branch-row]')?.getBoundingClientRect().height;
        setView({ top: el.scrollTop, height: el.clientHeight, rowH: drawn && drawn > 0 ? drawn : ROW_H });
    }, []);
    useLayoutEffect(() => {
        if (!isOpen) return;
        readView();
        window.addEventListener('resize', readView);
        return () => window.removeEventListener('resize', readView);
    }, [isOpen, readView, load.status]);
    // A new filter or sort starts back at the top (`toTop` bumps it).
    const [scrollEpoch, setScrollEpoch] = useState(0);
    useLayoutEffect(() => {
        if (bodyRef.current) bodyRef.current.scrollTop = 0;
    }, [scrollEpoch]);
    const { rowH } = view;
    const viewHeight = view.height || 600; // jsdom measures nothing
    const first = Math.max(0, Math.floor(view.top / rowH) - OVERSCAN);
    const last = Math.min(visibleRows.length, Math.ceil((view.top + viewHeight) / rowH) + OVERSCAN);

    if (actionId == null) return null;

    const toTop = () => {
        setScrollEpoch(e => e + 1);
        setView(v => ({ ...v, top: 0 }));
    };
    const changeFilters = (next: BranchTableFilters) => { toTop(); onFiltersChange(next); };
    const setFilters = (patch: Partial<BranchTableFilters>) => changeFilters({ ...filters, ...patch });
    const setThreshold = (key: BranchValueKey, value: string) =>
        setFilters({ thresholds: { ...filters.thresholds, [key]: value } });
    const setText = (key: BranchTextKey, value: string) => setFilters({ text: { ...filters.text, [key]: value } });
    const setZones = (key: BranchZoneKey, values: string[]) => setFilters({ zones: { ...filters.zones, [key]: values } });
    const nFilters = activeFilterCount(filters);

    const sortBy = (key: BranchSortKey) => {
        const next: BranchSort = sort.key === key
            ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
            : { key, dir: defaultSortDir(key) };
        interactionLogger.record('branch_table_sorted', { column: next.key, direction: next.dir });
        toTop();
        setSort(next);
    };

    const exportCsv = () => {
        const blob = new Blob([branchTableCsv(visibleRows)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `branch-table_${(actionId ?? 'action').replace(/[^\w.-]+/g, '_')}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        interactionLogger.record('branch_table_exported', { action_id: actionId, n_rows: visibleRows.length });
    };

    // ---- Headers ------------------------------------------------------
    const sortHeader = (key: BranchSortKey, label: React.ReactNode, tip: string | undefined, rowSpan = 1, align: 'left' | 'right' = 'left') => {
        const active = sort.key === key;
        return (
            <th key={key} rowSpan={rowSpan} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} style={{ textAlign: align, whiteSpace: 'nowrap' }}>
                <button
                    type="button"
                    data-testid={`branch-table-sort-${key}`}
                    onClick={() => sortBy(key)}
                    title={`${tip ? `${tip}\n` : ''}Sort by ${SORT_LABELS[key]}`}
                    className="branch-table__sort"
                    style={{ justifyContent: align === 'right' ? 'flex-end' : 'flex-start' }}
                >
                    {label}
                    <span aria-hidden style={{ color: active ? colors.brand : colors.textTertiary, fontSize: '10px' }}>
                        {active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
                    </span>
                </button>
            </th>
        );
    };

    const endColumns = (end: 1 | 2) => [
        sortHeader(end === 1 ? 'vl1_name' : 'vl2_name', 'Substation', `Voltage level at end ${end}`),
        ...(showRegions ? [sortHeader(end === 1 ? 'region1' : 'region2', 'Region', undefined)] : []),
        ...(showCountries ? [sortHeader(end === 1 ? 'country1' : 'country2', 'Ctry', 'Country')] : []),
    ];
    const endSpan = 1 + (showRegions ? 1 : 0) + (showCountries ? 1 : 0);
    // The columns' own widths: a fixed-layout table takes its width from the
    // table, never from its cells (a wider window spreads the room left).
    const tableWidth = W.name + W.kv + 2 * (W.vl + (showRegions ? W.region : 0) + (showCountries ? W.country : 0))
        + VALUE_COLUMNS.reduce((sum, c) => sum + c.width, 0);
    const nColumns = 2 + 2 * endSpan + VALUE_COLUMNS.length;

    // ---- Cells --------------------------------------------------------
    const flowCell = (r: BranchTableRow, key: 'p_before' | 'p_after') => {
        const v = r[key];
        const open = (key === 'p_before' ? r.status_before : r.status_after) === 'open';
        if (v == null || open) return <td key={key} style={{ ...NUM, color: colors.textTertiary }}>—</td>;
        const reversed = key === 'p_after' && r.p_before != null && Math.abs(v) >= 0.5 && Math.abs(r.p_before) >= 0.5
            && Math.sign(v) !== Math.sign(r.p_before);
        return (
            <td key={key} style={NUM} data-testid={`branch-row-${r.id}-${key}`}>
                {reversed && <span title={TIPS.reversed} style={{ color: colors.warningText, marginRight: '3px', cursor: 'help' }}>⇄</span>}
                <span aria-hidden style={{ color: colors.textTertiary, marginRight: '3px' }}>{v >= 0 ? '→' : '←'}</span>
                {Math.abs(v).toFixed(1)}
            </td>
        );
    };

    const deltaCell = (r: BranchTableRow, key: 'p_delta' | 'loading_delta', max: number) => {
        const v = r[key];
        if (v == null) return <td key={key} style={{ ...NUM, color: colors.textTertiary }}>—</td>;
        const share = max > 0 ? Math.min(1, Math.abs(v) / max) : 0;
        return (
            <td key={key} style={{ ...NUM, position: 'relative' }} data-testid={`branch-row-${r.id}-${key}`}>
                {share > 0 && (
                    <span aria-hidden className={`branch-table__bar ${v > 0 ? 'is-rise' : 'is-drop'}`} style={{ width: `${share * 45}%` }} />
                )}
                <span style={{ position: 'relative', fontWeight: Math.abs(v) >= 0.1 ? 600 : 400, color: Math.abs(v) < 0.1 ? colors.textTertiary : colors.textPrimary }}>
                    {signed(v)}
                </span>
            </td>
        );
    };

    const loadingCell = (r: BranchTableRow, key: 'loading_before' | 'loading_after') => {
        const v = r[key];
        if (v == null) return <td key={key} style={{ ...NUM, color: colors.textTertiary }} title="No permanent limit">—</td>;
        const rho = v / 100;
        const [bg, fg] = rho > monitoringFactor
            ? [colors.dangerSoft, colors.dangerText]
            : rho > monitoringFactor - 0.05 ? [colors.warningSoft, colors.warningText] : ['transparent', colors.textPrimary];
        return (
            <td key={key} style={NUM} data-testid={`branch-row-${r.id}-${key}`}>
                <span style={{ background: bg, color: fg, borderRadius: '3px', padding: '1px 4px', fontWeight: bg === 'transparent' ? 400 : 700 }}>
                    {v.toFixed(1)}%
                </span>
            </td>
        );
    };

    const endCells = (r: BranchTableRow, end: 1 | 2) => {
        const [vl, name, region, country] = end === 1
            ? [r.vl1, r.vl1_name, r.region1, r.country1]
            : [r.vl2, r.vl2_name, r.region2, r.country2];
        return [
            <td key={`vl${end}`} style={ELLIPSIS} title={name === vl ? vl : `${name}\n${vl}`}>{name}</td>,
            ...(showRegions ? [<td key={`r${end}`} style={{ ...ELLIPSIS, color: colors.textSecondary }}>{region ?? '—'}</td>] : []),
            ...(showCountries ? [
                <td key={`c${end}`} style={{ color: colors.textSecondary }} title={country ? (data?.countries[country] ?? country) : undefined}>{country ?? '—'}</td>,
            ] : []),
        ];
    };

    // ---- Filter row: each column's filter under its header ---------------
    const textFilter = (key: BranchTextKey, what: string, placeholder: string, ref?: React.Ref<HTMLInputElement>) => (
        <th key={key}>
            <input
                ref={ref}
                type="search"
                data-testid={`branch-table-filter-${key}`}
                value={filters.text[key] ?? ''}
                onChange={e => setText(key, e.target.value)}
                placeholder={placeholder}
                title={TIPS.text}
                aria-label={`Filter ${what}`}
                className="branch-table__filter"
            />
        </th>
    );
    const picker = (key: string, what: string, options: PickOption[], value: string[], onChange: (v: string[]) => void) => (
        <ColumnPicker testId={`branch-table-filter-${key}`} label={what} options={options} value={value} onChange={onChange} />
    );
    const endFilters = (end: 1 | 2) => {
        const region: BranchZoneKey = end === 1 ? 'region1' : 'region2';
        const country: BranchZoneKey = end === 1 ? 'country1' : 'country2';
        return [
            textFilter(end === 1 ? 'vl1_name' : 'vl2_name', `end ${end} substation`, 'Substation…'),
            ...(showRegions ? [
                <th key={region}>{picker(region, `end ${end} region`, pickOptions[region], filters.zones[region] ?? [], v => setZones(region, v))}</th>,
            ] : []),
            ...(showCountries ? [
                <th key={country}>{picker(country, `end ${end} country`, pickOptions[country], filters.zones[country] ?? [], v => setZones(country, v))}</th>,
            ] : []),
        ];
    };

    const row = (r: BranchTableRow, index: number) => {
        const chip = statusChip(r, contingency.has(r.id));
        return (
            <tr key={r.id} data-testid={`branch-row-${r.id}`} data-branch-row aria-rowindex={index + 4} style={{ height: ROW_H }}>
                <td style={{ ...ELLIPSIS, padding: '0 6px' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
                        {r.kind === 'transformer' && (
                            <span title="Transformer" style={{ fontSize: '10px', fontWeight: 700, color: colors.textTertiary, flexShrink: 0 }}>TR</span>
                        )}
                        <button
                            type="button"
                            className="branch-table__name"
                            data-testid={`branch-row-${r.id}-name`}
                            disabled={!onLocate}
                            onClick={() => onLocate?.(r.id)}
                            title={`${r.name}${r.name !== r.id ? `\n${r.id}` : ''}${onLocate ? '\nClick: show it on the action\'s diagram' : ''}`}
                        >
                            {r.name}
                        </button>
                        {chip && (
                            <span title={chip.tip} style={{ flexShrink: 0, fontSize: '10px', fontWeight: 600, padding: '0 5px', borderRadius: radius.lg, color: chip.fg, background: chip.bg, cursor: 'help' }}>
                                {chip.label}
                            </span>
                        )}
                    </span>
                </td>
                <td style={{ ...NUM, textAlign: 'left', color: colors.textSecondary }}>{kvLabel(r)}</td>
                {endCells(r, 1)}
                {endCells(r, 2)}
                {flowCell(r, 'p_before')}
                {flowCell(r, 'p_after')}
                {deltaCell(r, 'p_delta', maxDelta.p)}
                {loadingCell(r, 'loading_before')}
                {loadingCell(r, 'loading_after')}
                {deltaCell(r, 'loading_delta', maxDelta.loading)}
            </tr>
        );
    };

    const spacer = (height: number) => (
        <tr aria-hidden style={{ height }}><td colSpan={nColumns} style={{ padding: 0, border: 'none' }} /></tr>
    );

    const subtitle = data?.contingency.length
        ? `N-1 (${data.contingency.map(displayName).join(' + ')}) → after the action`
        : 'N-1 → after the action';

    return (
        <div
            data-testid="branch-table-modal"
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            style={{
                position: 'fixed', inset: 0, zIndex: 10000, backgroundColor: 'rgba(0,0,0,0.5)',
                display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            }}
        >
            <div
                ref={containerRef}
                {...dialogProps}
                aria-labelledby="branch-table-title"
                style={{
                    background: colors.surface, borderRadius: '12px', width: 'min(1520px, 96vw)',
                    marginTop: '5vh', height: '90vh', display: 'flex', flexDirection: 'column',
                    boxShadow: '0 10px 25px rgba(0,0,0,0.25)', overflow: 'hidden', outline: 'none',
                }}
            >
                {/* Title: the action, and the two states compared. */}
                <div style={{ padding: '12px 20px', borderBottom: `1px solid ${colors.borderSubtle}`, display: 'flex', alignItems: 'flex-start', gap: '16px', background: colors.surfaceRaised }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <h2 id="branch-table-title" style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <Glyph kind="ranked" size={18} />
                            Flows &amp; loadings
                            <span style={{ fontWeight: 500, color: colors.textSecondary, fontSize: text.md }}>
                                <ActionName id={actionId} displayName={displayName} details={details} actionScores={actionScores} testId="branch-table-action" />
                            </span>
                        </h2>
                        <div style={{ fontSize: text.xs, color: colors.textTertiary, marginTop: '3px' }}>{subtitle}</div>
                    </div>
                    {/* Table-wide filter options; each column's filter sits under its header. */}
                    <div data-testid="branch-table-options" style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: text.xs, color: colors.textSecondary, alignSelf: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <label title={TIPS.eitherEnd} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
                            <input type="checkbox" data-testid="branch-table-either-end" checked={filters.eitherEnd}
                                onChange={e => setFilters({ eitherEnd: e.target.checked })} />
                            End filters match either end
                        </label>
                        {showCountries && (
                            <label title={TIPS.crossBorder} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
                                <input type="checkbox" data-testid="branch-table-cross-border" checked={filters.crossBorder}
                                    onChange={e => setFilters({ crossBorder: e.target.checked })} />
                                Cross-border only
                            </label>
                        )}
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: colors.textTertiary }}>
                            {nFilters > 0 && `${nFilters} filter${nFilters === 1 ? '' : 's'} on`}
                            <button type="button" data-testid="branch-table-reset" disabled={nFilters === 0}
                                onClick={() => changeFilters({ ...DEFAULT_BRANCH_FILTERS, eitherEnd: filters.eitherEnd })}
                                style={{ fontSize: text.xs, padding: '3px 10px', borderRadius: radius.sm, border: `1px solid ${colors.border}`, background: colors.surface, color: nFilters ? colors.textPrimary : colors.textTertiary, cursor: nFilters ? 'pointer' : 'default' }}>
                                Reset filters
                            </button>
                        </span>
                    </div>
                    <button onClick={onClose} aria-label="Close" style={{ border: 'none', background: 'none', fontSize: '24px', lineHeight: 1, cursor: 'pointer', color: colors.textTertiary }}>&times;</button>
                </div>

                {data && !data.lf_converged && (
                    <div data-testid="branch-table-divergent" style={{ padding: '6px 20px', fontSize: text.xs, background: colors.warningSoft, color: colors.warningText, display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <Glyph kind="warning" size={12} />
                        The load flow did not converge after this action{data.non_convergence ? ` (${data.non_convergence})` : ''}: its flows are not reliable.
                    </div>
                )}

                <div ref={bodyRef} data-testid="branch-table-body" onScroll={readView} style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
                    {!data && load.status !== 'error' && (
                        <div style={{ padding: '48px', textAlign: 'center', color: colors.textTertiary, fontStyle: 'italic' }}>Reading the flows of every branch…</div>
                    )}
                    {load.status === 'error' && (
                        <div data-testid="branch-table-error" style={{ padding: '40px', textAlign: 'center', color: colors.textSecondary, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
                            <span>
                                {load.unavailable
                                    ? 'The simulated state of this action is not in memory (a reloaded session?): open its card to simulate it again, then retry.'
                                    : `The table could not be read: ${load.message}`}
                            </span>
                            <button type="button" onClick={() => { setLoad({ status: 'loading' }); setAttempt(a => a + 1); }}
                                style={{ padding: '6px 16px', borderRadius: radius.sm, border: `1px solid ${colors.border}`, background: colors.surface, color: colors.textPrimary, cursor: 'pointer' }}>
                                Retry
                            </button>
                        </div>
                    )}
                    {data && (
                        <table className="action-table branch-table" data-testid="branch-table" aria-rowcount={visibleRows.length + 3}
                            style={{ tableLayout: 'fixed', width: tableWidth, minWidth: '100%' }}>
                            <colgroup>
                                <col style={{ width: W.name }} />
                                <col style={{ width: W.kv }} />
                                {[1, 2].flatMap(end => [
                                    <col key={`vl${end}`} style={{ width: W.vl }} />,
                                    ...(showRegions ? [<col key={`r${end}`} style={{ width: W.region }} />] : []),
                                    ...(showCountries ? [<col key={`c${end}`} style={{ width: W.country }} />] : []),
                                ])}
                                {VALUE_COLUMNS.map(c => <col key={c.key} style={{ width: c.width }} />)}
                            </colgroup>
                            <thead>
                                <tr>
                                    {sortHeader('name', 'Branch', 'Line or transformer — click a name to show it on the action\'s diagram', 2)}
                                    {sortHeader('kv', 'kV', 'Nominal voltage of its ends', 2)}
                                    <th colSpan={endSpan} className="branch-table__group">End 1</th>
                                    <th colSpan={endSpan} className="branch-table__group">End 2</th>
                                    <th colSpan={3} className="branch-table__group" title={TIPS.flow}>Active flow (MW)</th>
                                    <th colSpan={3} className="branch-table__group" title={TIPS.loading}>Loading</th>
                                </tr>
                                <tr>
                                    {endColumns(1)}
                                    {endColumns(2)}
                                    {VALUE_COLUMNS.map(c => sortHeader(c.key, c.label, c.tip, 1, 'right'))}
                                </tr>
                                <tr className="branch-table__filters" data-testid="branch-table-filters">
                                    {textFilter('name', 'branch name or id', 'Name or id…', nameFilterRef)}
                                    <th>{picker('kv', 'voltage', pickOptions.kv, filters.voltages.map(String), v => setFilters({ voltages: v.map(Number) }))}</th>
                                    {endFilters(1)}
                                    {endFilters(2)}
                                    {VALUE_COLUMNS.map(c => {
                                        const raw = filters.thresholds[c.key] ?? '';
                                        const invalid = parseThreshold(raw) === 'invalid';
                                        return (
                                            <th key={c.key}>
                                                <input
                                                    data-testid={`branch-table-threshold-${c.key}`}
                                                    value={raw}
                                                    onChange={e => setThreshold(c.key, e.target.value)}
                                                    placeholder={c.placeholder}
                                                    title={TIPS.threshold}
                                                    aria-label={`Threshold on ${SORT_LABELS[c.key]}`}
                                                    aria-invalid={invalid}
                                                    className="branch-table__filter is-number"
                                                    style={{ borderColor: invalid ? colors.danger : undefined }}
                                                />
                                            </th>
                                        );
                                    })}
                                </tr>
                            </thead>
                            <tbody>
                                {visibleRows.length === 0 ? (
                                    <tr>
                                        <td colSpan={nColumns} style={{ padding: '40px', textAlign: 'center', color: colors.textTertiary, fontStyle: 'italic' }}>
                                            No branch matches these filters.
                                        </td>
                                    </tr>
                                ) : (
                                    <>
                                        {first > 0 && spacer(first * rowH)}
                                        {visibleRows.slice(first, last).map((r, i) => row(r, first + i))}
                                        {last < visibleRows.length && spacer((visibleRows.length - last) * rowH)}
                                    </>
                                )}
                            </tbody>
                        </table>
                    )}
                </div>

                <div style={{ padding: '10px 20px', borderTop: `1px solid ${colors.borderSubtle}`, display: 'flex', alignItems: 'center', gap: '16px', background: colors.surfaceRaised, flexWrap: 'wrap' }}>
                    <span data-testid="branch-table-count" style={{ fontSize: text.xs, color: colors.textSecondary }}>
                        {data
                            ? `${visibleRows.length.toLocaleString('en')} of ${allRows.length.toLocaleString('en')} branches · sorted by ${SORT_LABELS[sort.key]} ${sort.dir === 'desc' ? '▼' : '▲'}`
                            : ''}
                    </span>
                    <span style={{ fontSize: text.xs, color: colors.textTertiary }}>
                        → / ← flow from end 1 to end 2 / end 2 to end 1 · ⇄ reversed by the action
                    </span>
                    <button type="button" data-testid="branch-table-export" onClick={exportCsv} disabled={!data || visibleRows.length === 0}
                        title="Download the rows shown as CSV (flows signed from end 1 to end 2)"
                        style={{ marginLeft: 'auto', padding: '7px 14px', background: colors.surface, border: `1px solid ${colors.border}`, borderRadius: '6px', cursor: 'pointer', fontWeight: 500, color: colors.textSecondary }}>
                        Export CSV
                    </button>
                    <button type="button" onClick={onClose} style={{ padding: '7px 20px', background: colors.surface, border: `1px solid ${colors.border}`, borderRadius: '6px', cursor: 'pointer', fontWeight: 500, color: colors.textTertiary }}>Close</button>
                </div>
            </div>
        </div>
    );
};

export default BranchTableModal;
