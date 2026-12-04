// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { FlowMetric, TabId, ViewMode } from '../types';
import { colors } from '../styles/tokens';

interface Option<T extends string> {
    value: T;
    label: string;
    title: string;
}

const VIEW_MODES: Option<ViewMode>[] = [
    { value: 'network', label: 'Flows', title: 'Absolute values of this network state' },
    { value: 'delta', label: 'Impacts', title: 'Change vs the reference state (N for N-1, N-1 for an action)' },
];

const METRICS: Option<FlowMetric>[] = [
    { value: 'p', label: 'MW', title: 'Active power on the branches' },
    { value: 'loading', label: 'Loading %', title: 'Loading rate of the branches, in % of their permanent limit' },
];

function Segmented<T extends string>({ options, value, onChange, testId }: {
    options: Option<T>[];
    value: T;
    onChange: (v: T) => void;
    testId: string;
}) {
    return (
        <div data-testid={testId} style={{
            display: 'flex',
            borderRadius: '6px',
            overflow: 'hidden',
            border: `1px solid ${colors.border}`,
            boxShadow: '0 2px 5px rgba(0,0,0,0.15)',
            fontSize: '12px',
            fontWeight: 600,
            backgroundColor: colors.surface,
        }}>
            {options.map((opt, i) => (
                <button
                    key={opt.value}
                    onClick={() => onChange(opt.value)}
                    title={opt.title}
                    aria-pressed={value === opt.value}
                    style={{
                        padding: '4px 12px', border: 'none', cursor: 'pointer',
                        borderLeft: i > 0 ? `1px solid ${colors.border}` : 'none',
                        backgroundColor: value === opt.value ? colors.brand : colors.surface,
                        color: value === opt.value ? colors.textOnBrand : colors.textSecondary,
                        transition: 'all 0.15s ease',
                    }}
                >
                    {opt.label}
                </button>
            ))}
        </div>
    );
}

/**
 * The value labels on the branches, on or off: a switch whose knob slides
 * right (on, brand track) or left (off, grey track). Off, no value label at
 * all — a lighter reading: the colours stay and the hover tells any branch.
 * Also under the Geo | Hierarchical toggle of Overflow Analysis & Actions.
 */
export function ValuesSwitch({ tabId, on, onChange }: {
    tabId: TabId;
    on: boolean;
    onChange: (show: boolean) => void;
}) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={on}
            data-testid={`values-switch-${tabId}`}
            onClick={() => onChange(!on)}
            title={on
                ? 'Hide the value labels on the branches (lighter reading): the colours stay, hover a branch for its values'
                : 'Show the value labels on the branches'}
            style={{
                display: 'flex', alignItems: 'center', gap: '8px',
                padding: '4px 8px 4px 12px',
                borderRadius: '6px',
                border: `1px solid ${colors.border}`,
                boxShadow: '0 2px 5px rgba(0,0,0,0.15)',
                backgroundColor: colors.surface,
                color: on ? colors.textPrimary : colors.textSecondary,
                fontSize: '12px', fontWeight: 600, cursor: 'pointer',
            }}
        >
            Values
            <span aria-hidden="true" style={{
                position: 'relative', flexShrink: 0, width: '30px', height: '16px', borderRadius: '8px',
                backgroundColor: on ? colors.brand : colors.border,
                transition: 'background-color 0.15s ease',
            }}>
                <span data-testid={`values-switch-knob-${tabId}`} style={{
                    position: 'absolute', top: '2px', left: '2px', width: '12px', height: '12px', borderRadius: '50%',
                    backgroundColor: colors.textOnBrand, boxShadow: '0 1px 2px rgba(0,0,0,0.35)',
                    transform: on ? 'translateX(14px)' : 'none',
                    transition: 'transform 0.15s ease',
                }} />
            </span>
        </button>
    );
}

/**
 * Top-right toggles of a diagram tab, one under the other: MW / Loading %
 * (active power vs loading rate), Flows / Impacts (absolute state vs
 * change) — left out where there is no reference state to compare with
 * (the N tab) — and the value labels' switch, which reads them. The first
 * two are per tab and per window — the handlers route the change; the
 * switch is one state for every tab and window.
 */
export default function FlowViewToggles({
    tabId, viewMode, onViewModeChange, metric, onMetricChange, impacts = true, values = true, onValuesChange,
}: {
    tabId: TabId;
    viewMode: ViewMode;
    onViewModeChange: (tab: TabId, mode: ViewMode) => void;
    metric: FlowMetric;
    onMetricChange: (tab: TabId, metric: FlowMetric) => void;
    /** Offer Flows / Impacts: false on the N tab, the reference state itself. */
    impacts?: boolean;
    /** The value labels on the branches; the switch shows when the change is wired. */
    values?: boolean;
    onValuesChange?: (show: boolean) => void;
}) {
    return (
        <div data-testid={`flow-view-toggles-${tabId}`} style={{
            // Clear of the kV filter strip (`--kv-filter-w`, unset in a detached window).
            position: 'absolute', top: '10px', right: 'calc(10px + var(--kv-filter-w, 0px))', zIndex: 100,
            display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px',
        }}>
            <Segmented testId={`flow-metric-toggle-${tabId}`} options={METRICS} value={metric}
                onChange={m => onMetricChange(tabId, m)} />
            {impacts && (
                <Segmented testId={`view-mode-toggle-${tabId}`} options={VIEW_MODES} value={viewMode}
                    onChange={m => onViewModeChange(tabId, m)} />
            )}
            {onValuesChange && <ValuesSwitch tabId={tabId} on={values} onChange={onValuesChange} />}
        </div>
    );
}
