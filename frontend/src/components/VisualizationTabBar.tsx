// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import React from 'react';
import type { ActionOverviewFilters, TabId } from '../types';
import type { DetachedTabsMap } from '../hooks/useDetachedTabs';
import { colors } from '../styles/tokens';
import ActionFilterRings from './ActionFilterRings';

/** The tab bar's labels, in one place (the detached windows' headers use them too). */
export const OVERFLOW_TAB_LABEL = 'Overflow Analysis & Actions';
export const ACTION_TAB_LABEL = 'Remedial action';

interface VisualizationTabBarProps {
    activeTab: TabId;
    onTabChange: (tab: TabId) => void;
    /** Which tabs have something to show; the others are italic, their placeholder as tooltip. */
    available: Readonly<Record<TabId, boolean>>;
    /** No Context tab (no situation map for this network). */
    hideContext: boolean;
    contingencyTabLabel: string;
    selectedActionId: string | null;
    /** The ✕ on the selected action's chip: close it, back to Overflow Analysis & Actions. */
    onCloseAction: () => void;
    /** The N-1 diagram is ready but not yet seen (the contingency opened on Context). */
    n1Attention: boolean;
    /** An action was simulated from Overflow Analysis & Actions and not yet looked at. */
    actionAttention: boolean;
    detachedTabs: DetachedTabsMap;
    onDetachTab: (tab: TabId) => void;
    onReattachTab: (tab: TabId) => void;
    onFocusDetachedTab: (tab: TabId) => void;
    /** With the sidebar collapsed, its action-filter rings move to the left of the tabs. */
    filterRings?: { filters: ActionOverviewFilters; onFiltersChange: (next: ActionOverviewFilters) => void } | null;
}

interface TabDef {
    id: TabId;
    label: React.ReactNode;
    accentColor: string;
    placeholder: string;
}

const ATTENTION_TITLES: Partial<Record<TabId, string>> = {
    contingency: 'The N-1 diagram is ready — open it',
    action: 'An action was simulated — open it on the Remedial action tab',
};

/**
 * The visualization tabs, in reading order: Context | Network (N) |
 * Contingency (N-1) | Overflow Analysis & Actions | Remedial action. Each
 * but Context can be detached into its own window. A tab glows
 * (`.tab-attention`) when something is ready there that the operator has
 * not seen: the N-1 diagram of a contingency opened on Context, an action
 * simulated without leaving Overflow Analysis & Actions.
 */
export default function VisualizationTabBar({
    activeTab, onTabChange, available, hideContext, contingencyTabLabel, selectedActionId, onCloseAction,
    n1Attention, actionAttention, detachedTabs, onDetachTab, onReattachTab, onFocusDetachedTab, filterRings,
}: VisualizationTabBarProps) {
    const actionChip = selectedActionId && (
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', minWidth: 0 }}>
            <span style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>Remedial Action:</span>
            <span
                data-testid="action-tab-deselect-chip"
                role="button"
                tabIndex={0}
                title={`${selectedActionId} — click to close it and go back to ${OVERFLOW_TAB_LABEL}`}
                onClick={(e) => { e.stopPropagation(); onCloseAction(); }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        onCloseAction();
                    }
                }}
                style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 10px', borderRadius: 12,
                    background: 'var(--signal-action-target-soft)', color: 'var(--signal-action-target-darker)',
                    border: '1.5px solid var(--signal-action-target-strong)', cursor: 'pointer', fontWeight: 700,
                    // The chip shrinks before the "Remedial Action:" label does.
                    flex: '1 1 auto', minWidth: 0, maxWidth: '100%', overflow: 'hidden',
                }}
            >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{selectedActionId}</span>
                <span aria-hidden style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, width: 14, height: 14,
                    borderRadius: '50%', background: 'var(--signal-action-target-strong)', color: 'white', fontSize: 10, lineHeight: 1,
                }}>{'✕'}</span>
            </span>
        </span>
    );
    const tabs: TabDef[] = [
        // Leftmost: the situation map, served from the snapshot taken at
        // load — it shows up well before the N NAD.
        { id: 'context', label: 'Context', accentColor: colors.accent, placeholder: 'Load a study to see its situation map.' },
        { id: 'n', label: 'Network (N)', accentColor: colors.brand, placeholder: 'Configure a network path in Settings to load the base-case diagram.' },
        { id: 'contingency', label: contingencyTabLabel, accentColor: colors.danger, placeholder: 'Trigger a contingency from the dropdown to view the post-contingency state.' },
        { id: 'overflow', label: OVERFLOW_TAB_LABEL, accentColor: colors.success, placeholder: 'Trigger a contingency to see its overflow analysis and the remedial actions on its network.' },
        // Focused on one action: its id as a chip whose ✕ closes it (inside
        // the label so it does not collide with the diagram's top-right controls).
        { id: 'action', label: actionChip || ACTION_TAB_LABEL, accentColor: 'var(--signal-action-target)', placeholder: `Select an action — a card in the action feed, or a pin on ${OVERFLOW_TAB_LABEL} — to see the network after it.` },
    ];
    return (
        <div style={{ display: 'flex', alignItems: 'center', borderBottom: `1px solid ${colors.border}`, flexShrink: 0 }}>
            {filterRings && (
                <div data-testid="viz-panel-overview-filters" style={{ flexShrink: 0, padding: '4px 8px', borderRight: `1px solid ${colors.border}` }}>
                    <ActionFilterRings filters={filterRings.filters} onFiltersChange={filterRings.onFiltersChange} />
                </div>
            )}
            {tabs.filter(tab => tab.id !== 'context' || !hideContext).map(tab => {
                const isActive = activeTab === tab.id;
                const isDetached = !!detachedTabs[tab.id];
                const isAvailable = available[tab.id];
                const glow = !isDetached && ((tab.id === 'contingency' && n1Attention) || (tab.id === 'action' && actionAttention));
                // The selected action's chip carries its own ellipsis: the
                // button must not clip the whole label down to "Remedial Action: ...".
                const chipLabel = tab.id === 'action' && !!selectedActionId;
                return (
                    <div key={tab.id} style={{
                        flex: 1, display: 'flex', alignItems: 'stretch', minWidth: 0,
                        background: isActive && !isDetached ? colors.surfaceRaised : colors.surfaceMuted,
                        borderBottom: isActive && isAvailable && !isDetached ? `3px solid ${tab.accentColor}` : 'none',
                    }}>
                        <button
                            data-testid={`tab-button-${tab.id}`}
                            data-tab-active={isActive ? 'true' : 'false'}
                            data-attention={glow ? 'true' : undefined}
                            className={glow ? 'tab-attention' : undefined}
                            onClick={() => (isDetached ? onFocusDetachedTab(tab.id) : onTabChange(tab.id))}
                            title={isDetached ? 'Tab is open in a separate window — click to focus it'
                                : glow ? ATTENTION_TITLES[tab.id] : (isAvailable ? undefined : tab.placeholder)}
                            style={{
                                flex: 1, borderRadius: 0, border: 'none', padding: '8px 6px', cursor: 'pointer',
                                fontWeight: isActive && isAvailable && !isDetached ? 'bold' : 400,
                                fontStyle: !isAvailable || isDetached ? 'italic' : 'normal',
                                background: 'transparent',
                                color: isDetached ? colors.textTertiary : (isAvailable ? (isActive ? colors.textPrimary : colors.textSecondary) : colors.borderStrong),
                                fontSize: chipLabel ? '0.75rem' : '0.85rem',
                                overflow: 'hidden',
                                textOverflow: chipLabel ? 'clip' : 'ellipsis',
                                whiteSpace: chipLabel ? 'normal' : 'nowrap',
                                display: chipLabel ? 'flex' : undefined,
                                alignItems: chipLabel ? 'center' : undefined,
                                justifyContent: chipLabel ? 'center' : undefined,
                                minWidth: 0,
                            }}
                        >
                            {tab.label}{isDetached ? ' ⇗' : ''}
                        </button>
                        {isAvailable && tab.id !== 'context' && (
                            <button
                                data-testid={`tab-detach-${tab.id}`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (isDetached) onReattachTab(tab.id);
                                    else onDetachTab(tab.id);
                                }}
                                title={isDetached ? 'Reattach this tab to the main window' : 'Detach this tab into a separate window'}
                                style={{
                                    border: 'none', background: 'transparent', cursor: 'pointer',
                                    padding: '0 8px', color: isDetached ? tab.accentColor : colors.textTertiary,
                                    fontSize: '13px', fontWeight: 700,
                                }}
                            >
                                {isDetached ? '↩' : '⧉'}
                            </button>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
