// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study. 

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { api } from '../api';
import type { AnalysisResult, CombinedAction, ActionDetail, ActionOverviewFilters } from '../types';
import { useCombinationEstimate } from '../hooks/useCombinationEstimate';
import { useTypedMw } from '../hooks/useTypedMw';
import { interactionLogger } from '../utils/interactionLogger';
import {
    DEFAULT_ACTION_OVERVIEW_FILTERS,
    matchesActionTypeFilter,
    OVERFLOW_ANALYSIS_ORIGIN,
    resolveRowSeverity,
    rowPassesActionFilters,
    rowPassesSeverityFilter,
} from '../utils/actionTypes';
import { actionTitle } from '../utils/actionLabels';
import { combinedId, combinedParts, namedRefusal, simulatedAs, simulationIn, stillHolds, topologiesOf, type SimulationFeedback } from '../utils/combinations';
import { scoredMwKind, typedMw } from '../utils/injectionActions';
import { detailOfSimulation } from '../utils/simulatedDetail';
import ComputedPairsTable, { type ComputedPairEntry } from './ComputedPairsTable';
import CombinationCard from './CombinationCard';
import ExplorePairsTab from './ExplorePairsTab';
import ActionFilterRings from './ActionFilterRings';
import { colors } from '../styles/tokens';
import FloatingWindow, { WindowToggleButton, type FloatingShell } from './FloatingWindow';
import { apiErrorMessage } from '../utils/apiError';

interface Props {
    isOpen: boolean;
    onClose: () => void;
    analysisResult: AnalysisResult | null;
    simulatedActions?: Record<string, ActionDetail>;
    /** Currently APPLIED contingency (list of element IDs). */
    disconnectedElement: string[];
    // Called when a COMBINATION is simulated (green "Simulate Combined"
    // button). Promotes it into Selected Actions.
    onSimulateCombined: (actionId: string, detail: ActionDetail, linesOverloaded: string[]) => void;
    // Called when a SINGLE action is (re-)simulated from the Explore
    // table. Updates the action in place — the action stays in its current
    // bucket (Suggested / Selected) and is not auto-promoted. `inBackground`:
    // simulated for an estimate, not to be brought on view.
    onSimulateSingleAction: (actionId: string, detail: ActionDetail, linesOverloaded: string[], inBackground?: boolean) => void;
    monitoringFactor?: number;
    linesOverloaded?: string[];
    displayName?: (id: string) => string;
}

const NONE_SELECTED: readonly string[] = [];

const CombinedActionsModal: React.FC<Props> = ({
    isOpen,
    onClose,
    analysisResult,
    simulatedActions = {},
    disconnectedElement,
    onSimulateCombined,
    onSimulateSingleAction,
    monitoringFactor = 1.0,
    linesOverloaded = [],
    displayName = (id: string) => id,
}) => {
    const [activeTab, setActiveTab] = useState<'computed' | 'explore'>('computed');
    const handleTabChange = (tab: 'computed' | 'explore') => {
        if (tab !== activeTab) interactionLogger.record('combine_modal_tab_changed', { tab });
        setActiveTab(tab);
    };
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    /** The action, or combination, being simulated: one at a time. */
    const [simulatingId, setSimulatingId] = useState<string | null>(null);
    const [simulationError, setSimulationError] = useState<string | null>(null);
    // What this window simulated, each with its actions as they were then.
    const [simulations, setSimulations] = useState<Record<string, { of: string; outcome: SimulationFeedback }>>({});
    // Shared severity + action-type filter for BOTH modal tabs. Modal-
    // local (independent of the sidebar's global overviewFilters) — the
    // ActionFilterRings instance lives next to the modal title.
    const [filters, setFilters] = useState<ActionOverviewFilters>(DEFAULT_ACTION_OVERVIEW_FILTERS);

    // actionId → recommender score-type, so the parts of a combination and
    // scored rows classify by type the same way the sidebar feed does.
    const scoreTypeByActionId = useMemo(() => {
        const m = new Map<string, string>();
        const scores = analysisResult?.action_scores;
        if (!scores) return m;
        for (const [type, data] of Object.entries(scores)) {
            const s = data?.scores || {};
            for (const actionId of Object.keys(s)) {
                if (!m.has(actionId)) m.set(actionId, type);
            }
        }
        return m;
    }, [analysisResult]);

    // What the tables name each action by: its details once simulated —
    // in this modal, the feed or the analysis — else its id and score type.
    const actionDetails = useMemo(
        () => ({ ...analysisResult?.actions, ...simulatedActions }),
        [analysisResult, simulatedActions],
    );
    const nameOf = useCallback((id: string) => actionTitle(id, displayName, {
        details: actionDetails[id], actionScores: analysisResult?.action_scores, type: scoreTypeByActionId.get(id),
    })?.text ?? id, [displayName, actionDetails, analysisResult, scoreTypeByActionId]);

    // The simulation of an action, or of a combination: this window's until
    // one of its actions is simulated again, then the one its details tell of,
    // as long as they hold.
    const simulationOf = useCallback((id: string): SimulationFeedback | null => {
        const here = simulations[id];
        if (here && here.of === simulatedAs(combinedParts(id), actionDetails)) return here.outcome;
        return stillHolds(id, actionDetails) ? simulationIn(actionDetails[id]) : null;
    }, [simulations, actionDetails]);

    const handleSimulate = async (
        id: string,
        estimated: Pick<ActionDetail, 'estimated_max_rho' | 'estimated_max_rho_line'> | null | undefined,
        targetMw: number | null,
        inBackground = false,
    ) => {
        if (disconnectedElement.length === 0) return;
        const simulatedParts = combinedParts(id);
        const of = simulatedAs(simulatedParts, actionDetails);

        setSimulatingId(id);
        setSimulationError(null);
        try {
            const result = await api.simulateManualAction(
                id, disconnectedElement, topologiesOf(simulatedParts, actionDetails, analysisResult?.action_scores),
                linesOverloaded.length > 0 ? linesOverloaded : null, targetMw);
            if (simulatedParts.length > 1) {
                interactionLogger.record('combine_pair_simulated', {
                    combined_id: id,
                    action_ids: simulatedParts,
                    simulated_max_rho: result.max_rho,
                });
            } else {
                // A single action of the Explore table (its editable MW).
                interactionLogger.record('combine_single_simulated', {
                    action_id: id,
                    target_mw: targetMw,
                    simulated_max_rho: result.max_rho,
                });
            }
            setSimulations(prev => ({ ...prev, [id]: { of, outcome: result } }));

            const detail: ActionDetail = {
                ...detailOfSimulation(result),
                estimated_max_rho: estimated?.estimated_max_rho,
                estimated_max_rho_line: estimated?.estimated_max_rho_line,
                is_estimated: false,
            };

            // A single action, simulated from its row to compare before
            // combining, keeps its place: it lands in Suggested Actions, not
            // Selected. A combination is an explicit candidate of the
            // operator's: it is promoted into Selected Actions.
            //
            // In either case we deliberately DO NOT close the modal: the
            // updated action card and its action-variant diagram are
            // populated in the background so the user can keep interacting
            // with the modal (e.g. simulate more rows, compare another
            // combination) without losing their place.
            if (simulatedParts.length > 1) onSimulateCombined(id, detail, result.lines_overloaded || []);
            else onSimulateSingleAction(id, detail, result.lines_overloaded || [], inBackground);
        } catch (e: unknown) {
            setSimulationError(apiErrorMessage(e));
        } finally {
            setSimulatingId(null);
        }
    };

    const combination = useMemo(() => combinedId(selectedIds), [selectedIds]);
    const parts = useMemo(
        () => (activeTab === 'explore' && combination ? combinedParts(combination) : NONE_SELECTED),
        [activeTab, combination],
    );
    const { typed, typeMw, settleMw, clearTyped, pending } = useTypedMw({
        parts,
        mwOf: (id, text) => typedMw(scoredMwKind(id, scoreTypeByActionId.get(id) ?? ''), text),
        busy: simulatingId !== null,
        simulate: (id, mw) => handleSimulate(id, null, mw, true),
    });
    const { estimate, refusal, estimating } = useCombinationEstimate({
        parts: pending ? NONE_SELECTED : parts, contingency: disconnectedElement, analysisResult, details: actionDetails,
    });

    // Scored actions for exploration, derived from analysisResult.action_scores
    const scoredActionsList = useMemo(() => {
        if (!analysisResult?.action_scores) return [];
        const list: { actionId: string; score: number; type: string; mwStart: number | null }[] = [];
        for (const [type, data] of Object.entries(analysisResult.action_scores)) {
            const scores = data?.scores || {};
            const mwStartMap = data?.mw_start;
            for (const [actionId, score] of Object.entries(scores)) {
                // Filter out estimated-only combined actions from the exploration list
                if (actionId.includes('+')) {
                    const detail = analysisResult.actions?.[actionId];
                    if (detail?.is_estimated || !detail?.rho_after || detail.rho_after.length === 0) continue;
                }
                const mwStart = mwStartMap?.[actionId] ?? null;
                list.push({ actionId, score, type, mwStart: mwStart != null ? Number(mwStart) : null });
            }
        }
        return list.sort((a, b) => {
            if (a.type !== b.type) return a.type.localeCompare(b.type);
            return b.score - a.score;
        });
    }, [analysisResult]);

    // Explore rows after the shared filter. Severity classifies
    // off the SIMULATED max-loading (session or analysis result) when
    // available; scored-but-untested rows have no value, so they drop
    // out as soon as a severity bucket is deselected.
    const filteredScoredActionsList = useMemo(() => {
        return scoredActionsList.filter(item => {
            const simulatedDetail = simulationOf(item.actionId);
            return rowPassesActionFilters(filters, {
                actionId: item.actionId,
                scoreType: item.type,
                simulatedMaxRho: simulatedDetail?.max_rho ?? null,
                estimatedMaxRho: actionDetails[item.actionId]?.estimated_max_rho ?? null,
                isFault: !!(simulatedDetail?.is_islanded || simulatedDetail?.non_convergence),
            }, monitoringFactor);
        });
    }, [scoredActionsList, filters, simulationOf, actionDetails, monitoringFactor]);

    // The pairs the analysis estimated, and the other combinations simulated
    // since, with the estimate they were simulated on — while it holds.
    const computedPairsList = useMemo((): ComputedPairEntry[] => {
        const estimated = analysisResult?.combined_actions ?? {};
        // Not the overflow analysis's card, the lines its graph cut: no
        // combination of the operator's.
        const others = Object.entries(analysisResult?.actions ?? {}).filter(([id, detail]) => (
            id.includes('+') && !estimated[id] && detail.origin !== OVERFLOW_ANALYSIS_ORIGIN));
        return [
            ...Object.entries(estimated),
            ...others.map(([id, detail]): [string, CombinedAction] => [id, {
                action_ids: combinedParts(id),
                ...(stillHolds(id, actionDetails) && {
                    max_rho: detail.estimated_max_rho ?? undefined,
                    max_rho_line: detail.estimated_max_rho_line,
                }),
            }]),
        ]
            .sort(([, a], [, b]) => (a.max_rho ?? Infinity) - (b.max_rho ?? Infinity) || 0)
            .map(([id, data]) => {
                return {
                    id,
                    actionIds: data.action_ids,
                    betas: data.betas,
                    estimated_max_rho: data.max_rho,
                    estimated_max_rho_line: data.max_rho_line,
                    target_max_rho: data.target_max_rho,
                    target_max_rho_line: data.target_max_rho_line,
                    refusal: data.error && namedRefusal(data.error, data.action_ids, nameOf),
                    outdated: data.outdated,
                    simulation: simulationOf(id),
                };
            });
    }, [analysisResult, actionDetails, simulationOf, nameOf]);

    // Those the shared filter keeps. A combination matches the type ring when
    // ANY of its actions does; its severity is read off its simulated
    // max loading, else the estimated one.
    const filteredComputedPairsList = useMemo(() => {
        return computedPairsList.filter(p => {
            const typeOk = filters.actionType === 'all' || p.actionIds.some(id => (
                matchesActionTypeFilter(filters.actionType, id, null, scoreTypeByActionId.get(id) ?? null)));
            if (!typeOk) return false;
            const simulatedMaxRho = p.simulation?.max_rho ?? null;
            const estimatedMaxRho = p.estimated_max_rho ?? null;
            const severity = resolveRowSeverity({
                simulatedMaxRho,
                estimatedMaxRho,
                isFault: !!(p.simulation?.is_islanded || p.simulation?.non_convergence),
            }, monitoringFactor);
            if (!rowPassesSeverityFilter(severity, filters.categories)) return false;
            // Max-loading threshold — same precedence as ``rowPassesActionFilters``
            // (simulated first, estimated fallback), so the slider applies
            // consistently to unitary cards and combinations.
            const referenceRho = simulatedMaxRho ?? estimatedMaxRho;
            if (referenceRho != null && referenceRho > filters.threshold) return false;
            return true;
        });
    }, [computedPairsList, filters, scoreTypeByActionId, monitoringFactor]);

    // Log modal open/close and cleanup when modal closes. Logged on a real
    // transition only — the modal mounts closed, and StrictMode re-runs it.
    const wasOpenRef = useRef(false);
    useEffect(() => {
        const wasOpen = wasOpenRef.current;
        wasOpenRef.current = isOpen;
        if (isOpen) {
            if (!wasOpen) interactionLogger.record('combine_modal_opened');
        } else {
            if (wasOpen) interactionLogger.record('combine_modal_closed');
            setSelectedIds(new Set());
            setActiveTab('computed');
            setSimulatingId(null);
            setSimulationError(null);
            setSimulations({});
            clearTyped();
        }
    }, [isOpen, clearTyped]);

    // A table window — over the network visualisation, or a window of its
    // own on the other screen — mounted closed too: it reopens where it was left.
    const frame = (render: (shell: FloatingShell) => React.ReactNode) => (
        <FloatingWindow
            open={isOpen}
            name="costudy4grid_combine"
            title="Combine Actions"
            testId="combine-window"
            labelledBy="combine-modal-title"
            onClose={onClose}
            onWindowChange={(detached, auto) => interactionLogger.record('table_window_moved',
                { window: 'combine', detached, auto })}
        >
            {render}
        </FloatingWindow>
    );
    if (!isOpen) return frame(() => null);

    const handleToggle = (id: string) => {
        const next = new Set(selectedIds);
        const selected = !next.delete(id);
        if (selected) next.add(id);
        interactionLogger.record('combine_pair_toggled', { action_id: id, selected });
        setSelectedIds(next);
    };

    return frame(shell => (
            <div
                data-testid="combine-modal-card"
                style={{
                    // The table window's whole frame: it moves, resizes, or
                    // opens in a window of its own on the other screen.
                    position: 'absolute',
                    inset: 0,
                    background: colors.surface,
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden'
                }}
            >
                <div
                    {...shell.dragHandleProps}
                    data-testid="combine-titlebar"
                    style={{ padding: '10px 16px 10px 24px', borderBottom: `1px solid ${colors.borderSubtle}`, display: 'flex', alignItems: 'center', gap: '16px', background: colors.surfaceRaised, ...shell.dragHandleProps.style }}
                >
                    {/* Shared severity + action-type filter sits next to
                        the title so both tabs (Computed / Explore)
                        are driven by one control. */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap', flex: 1 }}>
                        <h2 id="combine-modal-title" style={{ margin: 0, fontSize: '1.25rem' }}>Combine Actions</h2>
                        <ActionFilterRings filters={filters} onFiltersChange={setFilters} logScope="combine_modal" />
                    </div>
                    <WindowToggleButton shell={shell} testId="combine-window-toggle" />
                    <button onClick={onClose} aria-label="Close Combine Actions" style={{ border: 'none', background: 'none', fontSize: '24px', cursor: 'pointer', color: colors.textTertiary }}>&times;</button>
                </div>

                <div style={{ display: 'flex', borderBottom: `1px solid ${colors.border}`, background: colors.surfaceRaised, padding: '0 24px' }}>
                    <div className={`modal-tab ${activeTab === 'computed' ? 'active' : ''}`} onClick={() => handleTabChange('computed')} data-testid="tab-computed">Computed Combinations</div>
                    <div className={`modal-tab ${activeTab === 'explore' ? 'active' : ''}`} onClick={() => handleTabChange('explore')} data-testid="tab-explore">Explore Combinations</div>
                </div>

                <div
                    data-testid="combine-modal-body"
                    style={{
                        padding: '20px 24px',
                        overflowY: 'auto',
                        // Tables inside the modal manage their own scroll;
                        // never let horizontal overflow escape to the
                        // modal level.
                        overflowX: 'hidden',
                        flex: 1,
                        display: 'flex',
                        flexDirection: 'column',
                        minWidth: 0,
                    }}
                >
                    {activeTab === 'computed' ? (
                        <ComputedPairsTable
                            computedPairsList={filteredComputedPairsList}
                            monitoringFactor={monitoringFactor}
                            simulating={simulatingId !== null}
                            onSimulate={id => handleSimulate(id, computedPairsList.find(p => p.id === id), null)}
                            displayName={displayName}
                            actionDetails={actionDetails}
                            actionScores={analysisResult?.action_scores}
                        />
                    ) : (
                        <>
                            <ExplorePairsTab
                                scoredActionsList={filteredScoredActionsList}
                                selectedIds={selectedIds}
                                onToggle={handleToggle}
                                onClearSelection={() => {
                                    interactionLogger.record('combine_selection_cleared');
                                    setSelectedIds(new Set());
                                }}
                                estimate={estimate}
                                simulationOf={simulationOf}
                                analysisResult={analysisResult}
                                simulating={simulatingId !== null}
                                monitoringFactor={monitoringFactor}
                                typed={typed}
                                onTypeMw={typeMw}
                                onSimulateSingle={async (id, targetMw) => {
                                    await handleSimulate(id, null, targetMw ?? null);
                                    settleMw(id, typed[id]);
                                }}
                                displayName={displayName}
                                actionDetails={actionDetails}
                            />
                            <CombinationCard
                                count={parts.length}
                                estimate={estimate}
                                refusal={refusal && namedRefusal(refusal, parts, nameOf)}
                                estimating={estimating || pending}
                                simulation={pending ? null : simulationOf(combination)}
                                simulating={simulatingId === combination}
                                busy={simulatingId !== null || pending}
                                monitoringFactor={monitoringFactor}
                                onSimulate={() => handleSimulate(combination,
                                    { estimated_max_rho: estimate?.max_rho, estimated_max_rho_line: estimate?.max_rho_line }, null)}
                                displayName={displayName}
                            />
                        </>
                    )}
                </div>

                <div style={{ padding: '12px 24px', borderTop: `1px solid ${colors.borderSubtle}`, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '12px', background: colors.surfaceRaised }}>
                    {simulationError && (
                        <div role="alert" data-testid="simulation-error" style={{ flex: 1, fontSize: '12px', color: colors.dangerText }}>
                            Simulation failed: {simulationError}
                        </div>
                    )}
                    <button onClick={onClose} style={{ padding: '8px 20px', background: colors.surface, border: `1px solid ${colors.border}`, borderRadius: '6px', cursor: 'pointer', fontWeight: 500, color: colors.textTertiary }}>Close</button>
                </div>

            </div>
    ));
};

export default CombinedActionsModal;
