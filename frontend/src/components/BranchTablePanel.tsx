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
import { useDetachedWindow } from '../hooks/useDetachedWindow';
import { bringToFront, setDiagramOccluder } from '../utils/diagramOcclusion';
import {
    BRANCH_KINDS,
    DEFAULT_BRANCH_FILTERS,
    DEFAULT_BRANCH_SORT,
    activeFilterCount,
    branchTableCsv,
    defaultSortDir,
    endVoltages,
    filterBranchRows,
    kindCounts,
    kindSummary,
    parseThreshold,
    sortBranchRows,
    voltageOptions,
    zoneOptions,
    type BranchKind,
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
import DetachableTabHost from './DetachableTabHost';
import { Glyph } from './Glyph';

interface BranchTablePanelProps {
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
    /** Zoom the action's diagram on a branch — the card's own link (the
     *  table stays open beside it). */
    onLocate?: (branchId: string) => void;
    /** Open a voltage level's single-line diagram on its Action tab — the
     *  card's location chips' own gesture. */
    onOpenSld?: (voltageLevelId: string) => void;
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
    locate: 'Click the row: zoom the action\'s diagram on it',
    sld: 'Click: open its single-line diagram, after the action',
    detach: 'Open the table in a window of its own — beside the app, or on another screen',
    attach: 'Bring the table back into the app, floating over the diagrams',
    drag: 'Drag to move the table; its bottom-right corner resizes it',
    type: 'Kind of branch',
    eitherEnd: 'An end\'s filter (substation, region, country) keeps a branch when either end matches it, whichever end\'s column it is set under — end 1 / end 2 is only the branch\'s own orientation',
    text: 'Words the column must all contain (its id too) — accents aside',
};

/** Column widths: fixed, so the columns hold still while the rows in sight
 *  change — every figure in sight at 1366 px (a wider window spreads the room). */
const W = { name: 200, type: 58, kv: 66, vl: 156, region: 92, country: 58, p: 78, pDelta: 90, l: 74, lDelta: 90 };

const VALUE_COLUMNS: { key: BranchValueKey; label: string; tip: string; width: number; placeholder: string }[] = [
    { key: 'p_before', label: 'N-1', tip: TIPS.flow, width: W.p, placeholder: '≥ MW' },
    { key: 'p_after', label: 'After', tip: TIPS.flow, width: W.p, placeholder: '≥ MW' },
    { key: 'p_delta', label: 'Δ', tip: TIPS.flowDelta, width: W.pDelta, placeholder: '≥ |Δ|' },
    { key: 'loading_before', label: 'N-1', tip: TIPS.loading, width: W.l, placeholder: '≥ %' },
    { key: 'loading_after', label: 'After', tip: TIPS.loading, width: W.l, placeholder: '≥ %' },
    { key: 'loading_delta', label: 'Δ pt', tip: TIPS.loadingDelta, width: W.lDelta, placeholder: '≥ |Δ|' },
];

const SORT_LABELS: Record<BranchSortKey, string> = {
    name: 'name', kind: 'type', kv: 'voltage', vl1_name: 'end 1', region1: 'end 1 region', country1: 'end 1 country',
    vl2_name: 'end 2', region2: 'end 2 region', country2: 'end 2 country',
    p_before: '|flow| N-1', p_after: '|flow| after', p_delta: '|Δ flow|',
    loading_before: 'loading N-1', loading_after: 'loading after', loading_delta: '|Δ loading|',
};

const MINUS = '−';
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? MINUS : ''}${Math.abs(v).toFixed(1)}`;
const ELLIPSIS: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const NUM: React.CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

const kvLabel = (r: BranchTableRow): string => {
    const kv = [...new Set(endVoltages(r).map(v => String(Math.round(v))))];
    return kv.length ? kv.join('/') : '?';
};

/** The floating table's place and size (CSS px) — its size only at first:
 *  the operator resizes it from its corner. */
interface Geometry { x: number; y: number; w: number; h: number }

/** Over the diagrams, along the bottom of the window: the action feed (the
 *  sidebar, a quarter of the width) and the top of the diagram stay in
 *  sight. */
const defaultGeometry = (): Geometry => {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const x = Math.round(vw * 0.25) + 12;
    const w = Math.max(480, vw - x - 12);
    const h = Math.max(260, Math.round(vh * 0.44));
    return { x: Math.min(x, Math.max(0, vw - w)), y: Math.max(0, vh - h - 12), w, h };
};

/** Some of the title bar always stays on screen, to drag it back. */
const clampPlace = (x: number, y: number, w: number): { x: number; y: number } => ({
    x: Math.min(Math.max(x, 120 - w), (window.innerWidth || 1280) - 120),
    y: Math.min(Math.max(y, 0), (window.innerHeight || 800) - 40),
});

const isControl = (el: EventTarget | null): boolean =>
    el instanceof Element && !!el.closest('button, input, select, label, a, [role="listbox"]');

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
 * The action card's *Table*: every branch of the network — lines,
 * transformers, phase shifters, 3-winding transformers, tie / boundary
 * lines, HVDC — its flow and its loading before the action (N-1) and after
 * it, and their changes, the largest loading changes first. A floating,
 * non-modal panel over the diagrams (moved by its title bar, resized from
 * its corner), or a window of its own: the network stays in sight. It
 * shows the action on view and follows the cards; the operator closes it.
 * Each column's filter sits under its header; a row zooms the action's
 * diagram on its branch; the rows shown export as CSV.
 */
const BranchTablePanel: React.FC<BranchTablePanelProps> = ({
    actionId,
    details,
    actionScores,
    displayName,
    monitoringFactor,
    filters,
    onFiltersChange,
    onClose,
    onLocate,
    onOpenSld,
}) => {
    const isOpen = actionId != null;
    const [load, setLoad] = useState<Load>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const [sort, setSort] = useState<BranchSort>(DEFAULT_BRANCH_SORT);
    const [located, setLocated] = useState<string | null>(null);
    const [geometry, setGeometry] = useState<Geometry | null>(null);
    // Each opening starts on the largest loading changes, where the panel
    // was left; a closed table keeps no grid-sized table in memory.
    if (!isOpen && sort !== DEFAULT_BRANCH_SORT) setSort(DEFAULT_BRANCH_SORT);
    if (!isOpen && load.status !== 'loading') setLoad({ status: 'loading' });
    if (isOpen && geometry == null) setGeometry(defaultGeometry());

    // Read on opening, on each new action on view, and again when the
    // action is re-simulated (its details change): the rows on screen stay
    // until the new ones arrive.
    useEffect(() => {
        if (actionId == null) return;
        let live = true;
        api.getActionBranchTable(actionId)
            .then(data => { if (live) setLoad({ status: 'ready', data }); })
            .catch(err => {
                if (live) setLoad({ status: 'error', message: apiErrorMessage(err), unavailable: hasErrorCode(err, 'ACTION_RESULT_UNAVAILABLE') });
            });
        return () => { live = false; };
    }, [actionId, attempt, details]);

    // Logged on real transitions — the panel mounts closed.
    const openedRef = useRef<string | null>(null);
    useEffect(() => {
        const was = openedRef.current;
        openedRef.current = actionId;
        if (actionId != null && was == null) interactionLogger.record('branch_table_opened', { action_id: actionId });
        else if (actionId != null && actionId !== was) interactionLogger.record('branch_table_action_changed', { action_id: actionId });
        else if (actionId == null && was != null) interactionLogger.record('branch_table_closed', { action_id: was });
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
                kinds: filters.kinds,
                voltages: filters.voltages,
                zones: filters.zones,
                either_end: filters.eitherEnd,
                cross_border: filters.crossBorder,
                thresholds: filters.thresholds,
            });
        }, FILTER_LOG_DELAY_MS);
        return () => clearTimeout(timer);
    }, [filters, isOpen, actionId]);

    // A window of its own: closing it from the window manager closes the table.
    const popup = useDetachedWindow({ name: 'costudy4grid_branch_table', title: 'Flows & loadings', onClosedByUser: onClose });
    const detached = popup.mountNode != null;
    const { attach } = popup;
    useEffect(() => {
        if (actionId == null) attach();
    }, [actionId, attach]);

    // The rows on screen: this action's — or, while the next action's are
    // on the way, the last ones, dimmed.
    const shown = load.status === 'ready' ? load.data : null;
    const data = shown && shown.action_id === actionId ? shown : null;
    const stale = shown != null && data == null && load.status !== 'error';
    const allRows = useMemo(() => shown?.rows ?? [], [shown]);
    const visibleRows = useMemo(() => sortBranchRows(filterBranchRows(allRows, filters), sort), [allRows, filters, sort]);
    // Each picker lists its own column's values (with their counts).
    const pickOptions = useMemo(() => {
        const countryLabel = (code: string) => {
            const name = shown?.countries[code];
            return name && name !== code ? `${code} — ${name}` : code;
        };
        const zones = (key: BranchZoneKey): PickOption[] => zoneOptions(allRows, key, filters.eitherEnd).map(o => ({
            value: o.value, count: o.count, label: key.startsWith('country') ? countryLabel(o.value) : o.value,
        }));
        return {
            kind: kindCounts(allRows).map(o => ({ value: o.value, label: BRANCH_KINDS[o.value].label, count: o.count })),
            // The header says kV: the values read alone, whole in the narrow column.
            kv: voltageOptions(allRows).map(o => ({ value: String(o.value), label: String(Math.round(o.value)), count: o.count })),
            region1: zones('region1'), region2: zones('region2'), country1: zones('country1'), country2: zones('country2'),
        };
    }, [allRows, shown, filters.eitherEnd]);
    const showRegions = pickOptions.region1.length + pickOptions.region2.length > 0;
    const showCountries = new Set([...pickOptions.country1, ...pickOptions.country2].map(o => o.value)).size > 1;
    const contingency = useMemo(() => new Set(shown?.contingency ?? []), [shown]);
    const visibleKinds = useMemo(() => kindSummary(visibleRows), [visibleRows]);
    // Bars scale on the whole grid's largest change: they read alike whatever the filters.
    const maxDelta = useMemo(() => allRows.reduce((m, r) => ({
        p: Math.max(m.p, Math.abs(r.p_delta ?? 0)),
        loading: Math.max(m.loading, Math.abs(r.loading_delta ?? 0)),
    }), { p: 0, loading: 0 }), [allRows]);

    // The focus goes to the branch filter when the table opens — not when
    // it follows the cards: the operator is clicking there.
    const nameFilterRef = useRef<HTMLInputElement>(null);
    const focusPending = useRef(true);
    useEffect(() => {
        if (actionId == null) focusPending.current = true;
    }, [actionId]);
    useEffect(() => {
        if (data && focusPending.current) {
            focusPending.current = false;
            nameFilterRef.current?.focus();
        }
    }, [data]);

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
    // Re-measured when the window — the app's or the table's own — or the
    // panel itself is resized.
    useLayoutEffect(() => {
        if (!isOpen) return;
        readView();
        const el = bodyRef.current;
        const win = (el?.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
        win.addEventListener('resize', readView);
        const observer = el && win.ResizeObserver ? new win.ResizeObserver(readView) : null;
        if (el && observer) observer.observe(el);
        return () => {
            win.removeEventListener('resize', readView);
            observer?.disconnect();
        };
    }, [isOpen, readView, load.status, detached]);
    // A new filter or sort starts back at the top (`toTop` bumps it).
    const [scrollEpoch, setScrollEpoch] = useState(0);
    useLayoutEffect(() => {
        if (bodyRef.current) bodyRef.current.scrollTop = 0;
    }, [scrollEpoch]);
    const { rowH } = view;
    const viewHeight = view.height || 600; // jsdom measures nothing
    const first = Math.max(0, Math.floor(view.top / rowH) - OVERSCAN);
    const last = Math.min(visibleRows.length, Math.ceil((view.top + viewHeight) / rowH) + OVERSCAN);

    // ---- Moving the floating panel by its title bar ------------------------
    const frameRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ dx: number; dy: number; w: number } | null>(null);

    // While it floats, the diagrams' zoom on an element (a row clicked, a
    // card's line) centres it in the part of the diagram the panel leaves
    // in sight — not under the panel.
    useLayoutEffect(() => {
        const frame = frameRef.current;
        if (!isOpen || detached || !frame) {
            setDiagramOccluder(null);
            return;
        }
        const publish = () => {
            const r = frame.getBoundingClientRect();
            setDiagramOccluder({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        };
        publish();
        bringToFront('table');
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
        observer?.observe(frame);
        return () => {
            observer?.disconnect();
            setDiagramOccluder(null);
        };
    }, [isOpen, detached, geometry]);

    if (actionId == null || geometry == null) return null;

    const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
        if (detached || e.button !== 0 || isControl(e.target)) return;
        const frame = frameRef.current?.getBoundingClientRect();
        dragRef.current = { dx: e.clientX - geometry.x, dy: e.clientY - geometry.y, w: frame?.width ?? geometry.w };
        e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const drag = (e: React.PointerEvent<HTMLDivElement>) => {
        const d = dragRef.current;
        if (!d) return;
        const place = clampPlace(e.clientX - d.dx, e.clientY - d.dy, d.w);
        setGeometry(g => (g ? { ...g, ...place } : g));
    };
    const endDrag = () => { dragRef.current = null; };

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

    const locate = (branchId: string) => {
        setLocated(branchId);
        onLocate?.(branchId);
    };

    const toggleWindow = () => {
        if (detached) {
            attach();
            interactionLogger.record('branch_table_attached', { action_id: actionId });
        } else if (popup.detach()) {
            interactionLogger.record('branch_table_detached', { action_id: actionId });
        }
    };

    const exportCsv = () => {
        const blob = new Blob([branchTableCsv(visibleRows)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `branch-table_${actionId.replace(/[^\w.-]+/g, '_')}.csv`;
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
    // table, never from its cells (a wider panel spreads the room left).
    const tableWidth = W.name + W.type + W.kv + 2 * (W.vl + (showRegions ? W.region : 0) + (showCountries ? W.country : 0))
        + VALUE_COLUMNS.reduce((sum, c) => sum + c.width, 0);
    const nColumns = 3 + 2 * endSpan + VALUE_COLUMNS.length;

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
        if (v == null) {
            const why = r.kind === 'hvdc' ? 'An HVDC line has no current limit' : 'No permanent limit';
            return <td key={key} style={{ ...NUM, color: colors.textTertiary }} title={why}>—</td>;
        }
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

    // A substation's name opens its SLD on the Action tab (not the row's zoom).
    const substation = (vl: string, name: string, testId: string) => (onOpenSld && vl
        ? (
            <button key={vl} type="button" className="branch-table__vl" data-testid={testId}
                onClick={e => { e.stopPropagation(); onOpenSld(vl); }}
                title={`${name}${name !== vl ? `\n${vl}` : ''}\n${TIPS.sld}`}>
                {name}
            </button>
        )
        : <span key={vl || name} title={vl && name !== vl ? `${name}\n${vl}` : name}>{name}</span>);

    const endCells = (r: BranchTableRow, end: 1 | 2) => {
        const [vl, region, country] = end === 1 ? [r.vl1, r.region1, r.country1] : [r.vl2, r.region2, r.country2];
        // A 3-winding transformer's third leg rides on end 2; a boundary
        // line's end 2 is the boundary, no voltage level.
        const name = end === 1 ? r.vl1_name : r.vl2_name;
        const testId = `branch-row-${r.id}-vl${end}`;
        return [
            <td key={`vl${end}`} style={{ ...ELLIPSIS, ...(vl ? {} : { color: colors.textTertiary, fontStyle: 'italic' }) }}>
                {substation(vl, name, testId)}
                {end === 2 && r.vl3 && <>{' · '}{substation(r.vl3, r.vl3_name ?? r.vl3, `branch-row-${r.id}-vl3`)}</>}
            </td>,
            ...(showRegions ? [<td key={`r${end}`} style={{ ...ELLIPSIS, color: colors.textSecondary }}>{region ?? '—'}</td>] : []),
            ...(showCountries ? [
                <td key={`c${end}`} style={{ color: colors.textSecondary }} title={country ? (shown?.countries[country] ?? country) : undefined}>{country ?? '—'}</td>,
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
        <th key={key}>
            <ColumnPicker testId={`branch-table-filter-${key}`} label={what} options={options} value={value} onChange={onChange} />
        </th>
    );
    const endFilters = (end: 1 | 2) => {
        const region: BranchZoneKey = end === 1 ? 'region1' : 'region2';
        const country: BranchZoneKey = end === 1 ? 'country1' : 'country2';
        return [
            textFilter(end === 1 ? 'vl1_name' : 'vl2_name', `end ${end} substation`, 'Substation…'),
            ...(showRegions ? [picker(region, `end ${end} region`, pickOptions[region], filters.zones[region] ?? [], v => setZones(region, v))] : []),
            ...(showCountries ? [picker(country, `end ${end} country`, pickOptions[country], filters.zones[country] ?? [], v => setZones(country, v))] : []),
        ];
    };

    const row = (r: BranchTableRow, index: number) => {
        const chip = statusChip(r, contingency.has(r.id));
        const kind = BRANCH_KINDS[r.kind];
        return (
            <tr
                key={r.id}
                data-testid={`branch-row-${r.id}`}
                data-branch-row
                aria-rowindex={index + 4}
                className={`branch-table__row${r.id === located ? ' selected' : ''}`}
                onClick={onLocate ? () => locate(r.id) : undefined}
                title={onLocate ? TIPS.locate : undefined}
                style={{ height: ROW_H }}
            >
                <td style={{ ...ELLIPSIS, padding: '0 6px' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
                        {/* A button for the keyboard: its click is the row's. */}
                        <button
                            type="button"
                            className="branch-table__name"
                            data-testid={`branch-row-${r.id}-name`}
                            disabled={!onLocate}
                            title={`${r.name}${r.name !== r.id ? `\n${r.id}` : ''}${onLocate ? `\n${TIPS.locate}` : ''}`}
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
                <td data-testid={`branch-row-${r.id}-kind`} title={kind?.tip}>
                    <span className={`branch-table__kind is-${r.kind}`}>{kind?.tag ?? r.kind}</span>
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

    const subtitle = shown?.contingency.length
        ? `N-1 (${shown.contingency.map(displayName).join(' + ')}) → after the action`
        : 'N-1 → after the action';
    const filtered = visibleRows.length !== allRows.length;

    const content = (
        <div data-testid="branch-table-content" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', background: colors.surface, color: colors.textPrimary }}>
            {/* Title bar — the handle that moves the floating panel. */}
            <div
                data-testid="branch-table-titlebar"
                onPointerDown={startDrag}
                onPointerMove={drag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                title={detached ? undefined : TIPS.drag}
                style={{
                    padding: '8px 12px 8px 16px', borderBottom: `1px solid ${colors.borderSubtle}`, display: 'flex', alignItems: 'center',
                    gap: '12px', background: colors.surfaceRaised, cursor: detached ? 'default' : 'move', userSelect: 'none',
                }}
            >
                <div style={{ flex: 1, minWidth: 0 }}>
                    <h2 id="branch-table-title" style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <Glyph kind="ranked" size={16} />
                        Flows &amp; loadings
                        <span style={{ fontWeight: 500, color: colors.textSecondary, fontSize: text.sm }}>
                            <ActionName id={actionId} displayName={displayName} details={details} actionScores={actionScores} testId="branch-table-action" />
                        </span>
                    </h2>
                    <div style={{ fontSize: text.xs, color: colors.textTertiary, marginTop: '2px' }}>{subtitle}</div>
                </div>
                <button type="button" data-testid="branch-table-window" onClick={toggleWindow}
                    title={detached ? TIPS.attach : TIPS.detach} aria-label={detached ? 'Bring the table back into the app' : 'Open the table in its own window'}
                    style={{ fontSize: text.xs, padding: '4px 10px', borderRadius: radius.sm, border: `1px solid ${colors.border}`, background: colors.surface, color: colors.textSecondary, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    {detached ? '⇲ Back into the app' : '⧉ Own window'}
                </button>
                <button type="button" data-testid="branch-table-close" onClick={onClose} aria-label="Close the table" title="Close the table"
                    style={{ border: 'none', background: 'none', fontSize: '22px', lineHeight: 1, cursor: 'pointer', color: colors.textTertiary }}>&times;</button>
            </div>

            {/* What the table shows — how many rows, of which kinds — and the
                options no single column owns. */}
            <div data-testid="branch-table-toolbar" style={{ padding: '6px 16px', borderBottom: `1px solid ${colors.borderSubtle}`, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 16px', fontSize: text.xs }}>
                <span data-testid="branch-table-count" className={`branch-table__count${filtered ? ' is-filtered' : ''}`}
                    title={filtered ? 'Rows the filters keep, of every branch of the network' : 'Every branch of the network'}>
                    {shown
                        ? (filtered
                            ? <><strong>{visibleRows.length.toLocaleString('en')}</strong> of {allRows.length.toLocaleString('en')} branches</>
                            : <><strong>{allRows.length.toLocaleString('en')}</strong> branches</>)
                        : '…'}
                </span>
                {shown && <span data-testid="branch-table-kinds" style={{ color: colors.textSecondary }}>{visibleKinds || '—'}</span>}
                {shown && <span style={{ color: colors.textTertiary }}>sorted by {SORT_LABELS[sort.key]} {sort.dir === 'desc' ? '▼' : '▲'}</span>}
                <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', color: colors.textSecondary }}>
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
                    {nFilters > 0 && <span style={{ color: colors.textTertiary }}>{`${nFilters} filter${nFilters === 1 ? '' : 's'} on`}</span>}
                    <button type="button" data-testid="branch-table-reset" disabled={nFilters === 0}
                        onClick={() => changeFilters({ ...DEFAULT_BRANCH_FILTERS, eitherEnd: filters.eitherEnd })}
                        style={{ fontSize: text.xs, padding: '3px 10px', borderRadius: radius.sm, border: `1px solid ${colors.border}`, background: colors.surface, color: nFilters ? colors.textPrimary : colors.textTertiary, cursor: nFilters ? 'pointer' : 'default' }}>
                        Reset filters
                    </button>
                    <button type="button" data-testid="branch-table-export" onClick={exportCsv} disabled={!shown || visibleRows.length === 0}
                        title="Download the rows shown as CSV (flows signed from end 1 to end 2)"
                        style={{ fontSize: text.xs, padding: '3px 10px', borderRadius: radius.sm, border: `1px solid ${colors.border}`, background: colors.surface, color: colors.textSecondary, cursor: 'pointer' }}>
                        Export CSV
                    </button>
                </span>
            </div>

            {data && !data.lf_converged && (
                <div data-testid="branch-table-divergent" style={{ padding: '5px 16px', fontSize: text.xs, background: colors.warningSoft, color: colors.warningText, display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <Glyph kind="warning" size={12} />
                    The load flow did not converge after this action{data.non_convergence ? ` (${data.non_convergence})` : ''}: its flows are not reliable.
                </div>
            )}
            {stale && (
                <div data-testid="branch-table-updating" style={{ padding: '5px 16px', fontSize: text.xs, background: colors.infoSoft, color: colors.infoText }}>
                    Reading the flows of the action now on view…
                </div>
            )}

            <div ref={bodyRef} data-testid="branch-table-body" onScroll={readView}
                style={{ flex: 1, overflow: 'auto', minHeight: 0, opacity: stale ? 0.45 : 1, transition: 'opacity 0.15s ease' }}>
                {!shown && load.status !== 'error' && (
                    <div style={{ padding: '40px', textAlign: 'center', color: colors.textTertiary, fontStyle: 'italic' }}>Reading the flows of every branch…</div>
                )}
                {load.status === 'error' && (
                    <div data-testid="branch-table-error" style={{ padding: '32px', textAlign: 'center', color: colors.textSecondary, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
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
                {shown && (
                    <table className="action-table branch-table" data-testid="branch-table" aria-rowcount={visibleRows.length + 3}
                        style={{ tableLayout: 'fixed', width: tableWidth, minWidth: '100%' }}>
                        <colgroup>
                            <col style={{ width: W.name }} />
                            <col style={{ width: W.type }} />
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
                                {sortHeader('name', 'Branch', `Its name — ${TIPS.locate.toLowerCase()}`, 2)}
                                {sortHeader('kind', 'Type', TIPS.type, 2)}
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
                                {picker('kind', 'branch type', pickOptions.kind, filters.kinds, v => setFilters({ kinds: v as BranchKind[] }))}
                                {picker('kv', 'voltage', pickOptions.kv, filters.voltages.map(String), v => setFilters({ voltages: v.map(Number) }))}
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
                                    <td colSpan={nColumns} style={{ padding: '32px', textAlign: 'center', color: colors.textTertiary, fontStyle: 'italic' }}>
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
        </div>
    );

    return (
        <div
            ref={frameRef}
            data-testid="branch-table-panel"
            data-detached={detached ? 'true' : 'false'}
            role="dialog"
            aria-modal={false}
            aria-labelledby="branch-table-title"
            className="branch-table-panel"
            // Touched, it comes back above an SLD overlay opened meanwhile.
            onPointerDownCapture={() => bringToFront('table')}
            style={{
                left: geometry.x, top: geometry.y, width: geometry.w, height: geometry.h,
                // Detached: the content lives in its own window; the frame
                // stays mounted (empty) so the content is never remounted.
                display: detached ? 'none' : 'flex',
            }}
        >
            <DetachableTabHost detachedMountNode={popup.mountNode} homeStyle={{ flex: 1, position: 'relative', minHeight: 0 }}>
                {content}
            </DetachableTabHost>
        </div>
    );
};

export default BranchTablePanel;
