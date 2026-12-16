// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { FlowMetric, SldTab, ViewMode } from '../types';
import { colors } from '../styles/tokens';

interface Option<T extends string> {
    value: T;
    label: string;
    title: string;
}

const METRICS: Option<FlowMetric>[] = [
    { value: 'p', label: 'MW', title: 'MW: active power on the feeders (the network views switch too)' },
    { value: 'loading', label: 'Loading %', title: 'Loading %: each branch feeder\'s loading, in % of its end\'s permanent limit (the network views switch too)' },
];

const VIEW_MODES: Option<ViewMode>[] = [
    { value: 'network', label: 'Flows', title: 'Flows: the values of this state (the network views switch too)' },
    { value: 'delta', label: 'Impacts', title: 'Impacts: the change vs the reference state — N for N-1, N-1 for an action (the network views switch too)' },
];

// The Overflow sub-tab's mode is its own: no network view shows its state.
const OVERFLOW_VIEW_MODES: Option<ViewMode>[] = [
    { value: 'network', label: 'Flows', title: 'Flows: the values once the lines the overflow graph cut are disconnected' },
    { value: 'delta', label: 'Impacts', title: 'Impacts: the change vs N-1, as the overflow graph shows it' },
];

const pill = { fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '10px' } as const;

const GRAPH_MODE_TITLE = 'Off while the overflow graph\'s reports are shown';

function HeaderSwitch<T extends string>({ testId, buttonTestId, label, options, value, onChange, disabled = false }: {
    testId: string;
    /** Each button's testid: `${buttonTestId}-${value}`. */
    buttonTestId: string;
    label: string;
    options: Option<T>[];
    value: T;
    onChange: (v: T) => void;
    /** Greyed: the overflow graph's mode reads its reports instead. */
    disabled?: boolean;
}) {
    return (
        <span data-testid={testId} role="group" aria-label={label} aria-disabled={disabled || undefined} style={{
            display: 'inline-flex', flexShrink: 0, borderRadius: '10px', overflow: 'hidden',
            border: `1px solid ${colors.border}`, fontSize: '10px', fontWeight: 700,
            opacity: disabled ? 0.45 : 1,
        }}>
            {options.map(opt => (
                <button
                    key={opt.value}
                    type="button"
                    data-testid={`${buttonTestId}-${opt.value}`}
                    aria-pressed={value === opt.value}
                    disabled={disabled}
                    title={disabled ? GRAPH_MODE_TITLE : opt.title}
                    // The header is the overlay's drag handle.
                    onMouseDown={e => e.stopPropagation()}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (value !== opt.value) onChange(opt.value);
                    }}
                    style={{
                        border: 'none', padding: '1px 6px', cursor: disabled ? 'default' : 'pointer', font: 'inherit', whiteSpace: 'nowrap',
                        background: value === opt.value ? colors.brand : colors.surfaceMuted,
                        color: value === opt.value ? colors.textOnBrand : colors.textSecondary,
                    }}
                >
                    {opt.label}
                </button>
            ))}
        </span>
    );
}

/**
 * The SLD overlay's header view: `MW | Loading %`, then `Flows | Impacts` —
 * the network views' toggles, in the overlay. The overlay reads the main
 * window's view, so switching here switches the network views too; it is
 * the way to change it from Overflow Analysis & Actions, which has neither
 * toggle. The Overflow sub-tab keeps its own Flows / Impacts (Impacts by
 * default, as the overflow graph). Without a handler each is a label. Loading % needs the voltage
 * level's `branch_loading`; Impacts have no meaning on N (their reference).
 *
 * On N-1, once the analysis has an overflow graph, `Overflow graph` switches
 * to its reports on that state — a mode of its own, which greys the two
 * others while on.
 */
export default function SldViewSwitches({ tab, view, metric, loadingAvailable, onViewModeChange, onMetricChange, overflowGraph }: {
    tab: SldTab;
    /** The view the SLD is drawn in: Flows on N, the sub-tab's own on Overflow, else the main window's. */
    view: ViewMode;
    /** The metric it is drawn in: MW when the voltage level has no loading. */
    metric: FlowMetric;
    loadingAvailable: boolean;
    onViewModeChange?: (tab: SldTab, mode: ViewMode) => void;
    onMetricChange?: (tab: SldTab, metric: FlowMetric) => void;
    /** The Overflow graph mode's switch: offered when the graph is in hand (N-1 only). */
    overflowGraph?: { on: boolean; onChange: (on: boolean) => void };
}) {
    const graphOn = !!overflowGraph?.on;
    return (
        <>
            {onMetricChange && loadingAvailable ? (
                <HeaderSwitch testId="sld-overlay-metric" buttonTestId="sld-flow-metric" label="MW or Loading %" options={METRICS} value={metric}
                    onChange={m => onMetricChange(tab, m)} disabled={graphOn} />
            ) : metric === 'loading' && (
                <span data-testid="sld-overlay-metric" style={{ ...pill, background: colors.brandSoft, color: colors.brandStrong }}>
                    Loading %
                </span>
            )}
            {onViewModeChange && tab !== 'n' ? (
                <HeaderSwitch testId="sld-overlay-view-mode" buttonTestId="sld-view-mode" label="Flows or Impacts"
                    options={tab === 'overflow' ? OVERFLOW_VIEW_MODES : VIEW_MODES} value={view}
                    onChange={m => onViewModeChange(tab, m)} disabled={graphOn} />
            ) : (
                <span data-testid="sld-overlay-view-mode"
                    title={tab === 'n' ? 'N is what the Impacts compare against: Flows only' : undefined}
                    style={{
                        ...pill, flexShrink: 0,
                        background: view === 'delta' ? colors.brandSoft : colors.surfaceMuted,
                        color: view === 'delta' ? colors.brandStrong : colors.textPrimary,
                    }}>
                    {view === 'delta' ? 'Impacts' : 'Flows'}
                </span>
            )}
            {overflowGraph && (
                <button
                    type="button"
                    data-testid="sld-overflow-graph-toggle"
                    aria-pressed={graphOn}
                    title={graphOn
                        ? 'Back to MW / Loading % and Flows / Impacts'
                        : 'The overflow graph on this N-1 state: the flow each line takes over (+) or sheds (−) when the lines the graph cut are cut, in its colours'}
                    onMouseDown={e => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); overflowGraph.onChange(!graphOn); }}
                    style={{
                        ...pill, flexShrink: 0, cursor: 'pointer', fontFamily: 'inherit', lineHeight: 'inherit',
                        whiteSpace: 'nowrap', border: `1px solid ${colors.border}`,
                        background: graphOn ? colors.brand : colors.surfaceMuted,
                        color: graphOn ? colors.textOnBrand : colors.textSecondary,
                    }}
                >
                    Overflow graph
                </button>
            )}
        </>
    );
}
